#!/usr/bin/env python3
"""shoot_server.py — 素材关联面板本地服务（纯标准库，零依赖）

仿 draft_server.py 结构：静态托管 web/ 前端 + 少量 JSON API。文件即数据库：
  - 状态全在旁车 shoot.json（<定稿md>.shoot.json），服务端本身不存任何业务状态，
    唯一内存态是「当前打开的项目」（重启即失，可用 --project 启动时带回来）
  - md 本体永远只读（定稿锁定），本服务绝不写 md

写回纪律：POST /api/footage 只接受白名单字段（footage 的 state/note/ann_ids），
先做 schema 校验 + 定稿 sha 拦截（md 被外部改动 → 409 拒写），再 tmp+os.replace 原子写。

安全边界：只绑 127.0.0.1，无鉴权（本机个人工具，与 draft_server 同红线）。

用法:
    python shoot_server.py [端口] [--project 项目根]
端口默认 8790，被占自动 +1 重试（最多 10 次）。
"""

import argparse
import hashlib
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class ShootServer(ThreadingHTTPServer):
    # 同 draft_server：Windows 的 SO_REUSEADDR 允许双绑定同端口，占用检测失效、
    # 流量随机分（僵尸服务吞写事故的根因）。关掉 reuse，爬位 +1 才能触发。
    allow_reuse_address = False
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import (  # noqa: E402 —— 复用同目录的旁车定位/匹配内核/时长探测
    find_sidecar, probe_duration, has_audio, FOOTAGE_EXTS, VIDEO_EXTS)
from shoot_validate import (  # noqa: E402 —— 工作台 2.0 素材三维枚举单一源
    MATERIAL_TYPES, MATERIAL_STAGES, MATERIAL_ROLES)
import 剪辑交接  # noqa: E402 —— S2-D：补制任务生成 + cut 输入编译（05_剪辑交接）
import 剪映草稿  # noqa: E402 —— 选用素材粗拼直出剪映草稿（jy_draft 家底懒加载）
import 读回草稿  # noqa: E402 —— S5：剪映删减结构按源路径拼回暂存区
from 粗拼小样 import next_deliverable_id  # noqa: E402 —— d 编号顺延复用

WEB_DIR = Path(__file__).resolve().parent.parent / "web"

NOTE_IMG_DIR = "07_批注图"  # 批注附图落盘目录（相对项目根，工作台 2.0）

# API 版本：前端用它识别「页面新、服务进程旧」——静态文件每请求现读盘（刷新即新），
# Python 路由却在进程启动时冻结；旧进程吃新页面就是 P8 时的 unknown endpoint。
# 加新路由/改响应结构时必须 +1，前端 MIN_API_VERSION 同步抬。
API_VERSION = 9
# 前端依赖的最低版本：<2 没有手动添加素材（/api/footage/add、/api/browse）；
# <3 没有素材预览（/media）——点了会得到人话提示，不至于裸 404；
# <5 没有待剪队列（/api/cut_queue，「✂️剪这个」交付闭环 S4）；
# <6 没有素材类型/阶段徽标与成果区（probe 不带 guessed 字段，S4 返工工作台 2.0）；
# <7 没有批注附图（/api/note_img，剪辑批注可贴截图指问题）；
# <8 没有三区（/api/deliv_zone、/api/deliv_from_footage、/api/draft_readback，
#    S5 暂存/成果+读回；旧页面点「生成剪映草稿」还是选用素材口径，结果不对）；
# <9 没有暂存卡提要求/移除/登记成果（/api/deliv_req、/api/deliv_remove、
#    /api/deliv_register，S5-H 看板版三区增删）。
MIN_API_VERSION = 9

_MEDIA_CT = {".mp4": "video/mp4", ".mov": "video/quicktime",
             ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
             ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
             ".png": "image/png", ".webp": "image/webp",
             # 纯音频口播（精剪出的 Rxx_口播.mp3 等）：面板「＋添加素材」可登记，
             # 预览走 <audio>；缺这些 MIME 时 /media 回 400「不支持的预览类型」
             ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
             ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}

VALID_FOOTAGE_STATE = ("candidate", "selected")

# 服务端唯一内存态：当前项目（LOCK 保护所有旁车读改写）
CTX = {"project_root": None, "md_path": None, "sidecar_path": None,
       "last_draft": None}  # S5 读回缺省稿：/api/jy_draft 成功时记下草稿目录
LOCK = threading.Lock()
_DUR_CACHE = {}  # (abs_path, mtime_ns, size) -> 秒 | None，进程内复用


def reset_ctx():
    """测试用：清空内存项目态。"""
    CTX["project_root"] = None
    CTX["md_path"] = None
    CTX["sidecar_path"] = None
    CTX["last_draft"] = None


# ---------------------------------------------------------------- 工具


def _sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _read_bytes(path):
    with open(path, "rb") as f:
        return f.read()


def _write_text_atomic(path, text):
    """原子写：tmp + os.replace，避免写一半崩掉毁旁车。"""
    tmp = str(path) + ".tmp"
    with open(tmp, "wb") as f:
        f.write(text.encode("utf-8"))
    os.replace(tmp, str(path))


def load_state():
    """读当前旁车 shoot.json 全量（调用方持有 LOCK 或自担竞态）。"""
    return json.loads(_read_bytes(CTX["sidecar_path"]).decode("utf-8"))


def current_md_sha256():
    """当前定稿 md 的字节 sha256（每次现算，不缓存——拦截要抓的就是外部改动）。"""
    return _sha256_bytes(_read_bytes(CTX["md_path"]))


def sha_ok():
    """定稿 md 是否仍与旁车指纹一致（旁车缺指纹时按 True 处理，只降级不拦死）。"""
    try:
        state = load_state()
    except Exception:  # noqa: BLE001
        return False
    src = str(state.get("source_sha256", ""))
    return bool(src) and current_md_sha256() == src


def project_info():
    """GET /api/project 的响应体（api_version 供前端识别旧进程）。"""
    if not CTX["project_root"]:
        return {"project_root": None, "api_version": API_VERSION}
    return {
        "api_version": API_VERSION,
        "project_root": CTX["project_root"],
        "md_path": CTX["md_path"],
        "source_sha256": _sidecar_sha(),
        "md_sha256": current_md_sha256(),
        "sha_ok": sha_ok(),
    }


def _sidecar_sha():
    try:
        return str(load_state().get("source_sha256", ""))
    except Exception:  # noqa: BLE001
        return ""


def set_project(root=None, md=None):
    """设置当前项目（校验定稿 md + 旁车存在 + schema 版本）。失败抛 ValueError。"""
    if md:
        root = Path(md).parent
    elif root:
        root = Path(root)
    else:
        raise ValueError("缺少 project（项目根）或 md（定稿路径）")
    if not root.is_dir():
        raise ValueError(f"项目根不存在: {root}")
    md_path, sidecar_path = find_sidecar(root, md or "")
    state = json.loads(_read_bytes(sidecar_path).decode("utf-8"))
    if not isinstance(state, dict) or state.get("version") not in (1, 2, 3, 4):
        raise ValueError(f"旁车不是 version 1/2/3/4 schema: {sidecar_path}")
    if not isinstance(state.get("annotations"), list):
        raise ValueError(f"旁车缺 annotations 数组: {sidecar_path}")
    CTX["project_root"] = str(root.resolve())
    CTX["md_path"] = str(md_path.resolve())
    CTX["sidecar_path"] = str(sidecar_path.resolve())
    return project_info()


def apply_updates(state, updates):
    """把批量更新应用到 state（就地修改）——纯函数，测试直接调。
    白名单：footage[].state / footage[].note / footage[].ann_ids / footage[].match（限 manual）。
    其余一律拒。校验失败抛 ValueError（消息可直接给前端）。
    """
    if not isinstance(updates, list) or not updates:
        raise ValueError("updates 必须是非空数组")
    ann_ids = [str(a.get("id", "")) for a in state.get("annotations", [])
               if a.get("id")]
    by_id = {str(f.get("id")): f for f in state.get("footage", [])}
    n = 0
    for u in updates:
        if not isinstance(u, dict):
            raise ValueError("updates 每项必须是对象")
        fid = str(u.get("footage_id", ""))
        f = by_id.get(fid)
        if f is None:
            raise ValueError(f"footage 条目不存在: {fid}")
        touched = False
        if "state" in u:
            if u["state"] not in VALID_FOOTAGE_STATE:
                raise ValueError(f"非法 state: {u['state']!r}"
                                 f"（只允许 {'/'.join(VALID_FOOTAGE_STATE)}）")
            f["state"] = u["state"]
            touched = True
        if "note" in u:
            if not isinstance(u["note"], str):
                raise ValueError("note 必须是字符串")
            f["note"] = u["note"]
            touched = True
        if "ann_ids" in u:
            v = u["ann_ids"]
            if not isinstance(v, list) or any(not isinstance(x, str) for x in v):
                raise ValueError("ann_ids 必须是批注 id 字符串数组")
            unknown = [x for x in v if x not in ann_ids]
            if unknown:
                raise ValueError(f"未知批注 id: {unknown}（annotation id 定稿后"
                                 f"永不变，不许发明新 id）")
            f["ann_ids"] = list(dict.fromkeys(v))  # 去重保序
            touched = True
        if "match" in u:
            # 面板挂接/确认 = 人拍板，match 记 manual（b-manual 徽标由此点亮）；
            # filename/ai:* 由匹配器与 AI 建议直接写旁车，不走本端点（防伪造机器来源）
            if u["match"] != "manual":
                raise ValueError("match 只允许设 manual（filename/ai:* 由匹配器写入）")
            f["match"] = u["match"]
            touched = True
        for key, allowed in (("mtype", MATERIAL_TYPES), ("stage", MATERIAL_STAGES),
                             ("role", MATERIAL_ROLES)):
            # 工作台 2.0 素材三维：面板人工改标（自动猜只在前端展示层，落盘全走人手）
            if key in u:
                if u[key] not in allowed:
                    raise ValueError(f"非法 {key}: {u[key]!r}"
                                     f"（只允许 {'/'.join(allowed)}）")
                f[key] = u[key]
                touched = True
        if not touched:
            raise ValueError(f"update 缺少可写字段（state/note/ann_ids/match/"
                             f"mtype/stage/role）: {fid}")
        n += 1
    return n


def upsert_editnote(state, footage_id, note, imgs=None):
    """剪辑批注 upsert（纯函数，就地改 state["editNotes"]，测试直接调）。

    语义：同 footage_id 覆盖（一条素材一条剪辑批注——截哪段/效果/接哪）；
    不存在则追加新条目（e 编号顺延）；历史上同 footage_id 的重复条目收敛为一条。
    imgs（工作台 2.0 批注附图）：None=不动既有附图；数组=整体替换（空数组=清空）。
    校验失败抛 ValueError（消息可直接给前端）。
    """
    if not isinstance(footage_id, str) or not footage_id:
        raise ValueError("缺少 footage_id")
    if not isinstance(note, str):
        raise ValueError("note 必须是字符串")
    if imgs is not None and (not isinstance(imgs, list)
                             or any(not isinstance(x, str) or not x for x in imgs)):
        raise ValueError("imgs 必须是非空字符串数组（批注附图相对路径）")
    if not any(str(f.get("id")) == footage_id
               for f in state.get("footage", [])):
        raise ValueError(f"footage 条目不存在: {footage_id}")
    notes = state.setdefault("editNotes", [])
    kept, entry = [], None
    for en in notes:
        if str(en.get("footage_id", "")) == footage_id:
            if entry is None:
                entry = en          # 首条占原位，就地覆盖
                kept.append(en)
            continue                # 其余重复条目丢弃（upsert 收敛成一条）
        kept.append(en)
    if entry is None:
        entry = {"id": 剪辑交接.next_id(notes, "e"),
                 "footage_id": footage_id, "note": ""}
        kept.append(entry)
    entry["note"] = note
    if imgs is not None:
        entry["imgs"] = imgs
    state["editNotes"] = kept
    return entry


def _clean_path_arg(raw):
    """防御性清路径：首尾空白 + Windows「复制文件地址」的引号（前端也清，双保险）。"""
    s = str(raw or "").strip()
    return s.strip("\"'\u201c\u201d\u2018\u2019\u300c\u300d").strip()


def add_footage(state, files, ann_ids):
    """手动添加素材（P8：不跑素材回收.py 也能在面板直接登记）。

    files: 路径字符串数组，必须真实存在于盘上；旁车 file 字段一律存**相对项目根**
    的 posix 风格（与素材回收/剪辑交接/校验器同基准）；项目根外的文件拒收——
    05_剪辑交接按项目根复制素材，根外的素材交接会找不到。
    ann_ids: 可选，登记时立即挂接的批注 id（必须是旁车已有 id，不发明新 id）。
    同一文件（按解析后的绝对路径判重）重复添加 → 跳过并给原因；素材 id 从现有
    footage 最大号顺延（f01 起，不复用）。
    返回 (added, skipped)：added 为新条目清单（match=manual, state=candidate），
    skipped 为 [{file, reason}]。结构性参数错抛 ValueError 给前端 400。
    """
    if not isinstance(files, list) or not files:
        raise ValueError("files 必须是非空路径数组")
    if ann_ids is None:
        ann_ids = []
    if not isinstance(ann_ids, list) or any(not isinstance(x, str) for x in ann_ids):
        raise ValueError("ann_ids 必须是批注 id 字符串数组")
    known = {str(a.get("id")) for a in state.get("annotations", []) if a.get("id")}
    unknown = sorted({x for x in ann_ids if x not in known})
    if unknown:
        raise ValueError(f"未知批注 id: {unknown}（annotation id 定稿后永不变，"
                         f"不许发明新 id）")
    root = Path(CTX["project_root"]).resolve()
    by_abs = {}
    for f in state.get("footage", []):
        rel = str(f.get("file", ""))
        if not rel:
            continue
        try:
            by_abs[str(Path(root, *rel.split("/")).resolve())] = str(f.get("id"))
        except OSError:
            continue
    mx = 0
    for f in state.get("footage", []):
        m = re.match(r"^f(\d+)$", str(f.get("id") or ""))
        if m:
            mx = max(mx, int(m.group(1)))
    added, skipped = [], []
    for raw in files:
        p = Path(_clean_path_arg(raw))
        if not p.is_absolute():  # 相对路径按项目根解析（与旁车 file 字段同基准）
            p = root / p
        abs_p = p.expanduser().resolve()
        if not abs_p.is_file():
            skipped.append({"file": str(raw), "reason": "文件不存在"})
            continue
        try:
            rel = abs_p.relative_to(root)
        except ValueError:
            raise ValueError(f"素材必须在项目根内（剪辑交接按项目根复制素材）: "
                             f"{raw}")
        if str(abs_p) in by_abs:
            skipped.append({"file": abs_p.name,
                            "reason": f"已在素材表（{by_abs[str(abs_p)]}）"})
            continue
        mx += 1
        entry = {"id": f"f{mx:02d}", "file": rel.as_posix(),
                 "ann_ids": list(dict.fromkeys(ann_ids)),
                 "state": "candidate", "match": "manual", "note": ""}
        state.setdefault("footage", []).append(entry)
        by_abs[str(abs_p)] = entry["id"]
        added.append(entry)
    return added, skipped


def update_cut_queue(state, action, ann_id=None):
    """待剪队列增删清（S4 交付/回收闭环，纯函数，就地改 state["cutQueue"]）。

    队列归主控面板所有（agent 只读）；add/remove 需 ann_id 且必须是旁车已有
    批注 id（annotation id 定稿后永不变，不许发明）；幂等——重复 add 不重复排，
    remove 不存在的不报错。返回操作后的队列（clear 返回 []）。
    非法 action / 未知 ann_id 抛 ValueError（消息可直接给前端 400）。
    """
    anns = {str(a.get("id")) for a in state.get("annotations", []) if a.get("id")}
    if action == "clear":
        state["cutQueue"] = []
        return []
    if not isinstance(ann_id, str) or not ann_id:
        raise ValueError("缺少 ann_id（要排队的呈现批注 id）")
    if ann_id not in anns:
        raise ValueError(f"未知批注 id: {ann_id}（annotation id 定稿后永不变，"
                         f"不许发明新 id）")
    q = [x for x in state.get("cutQueue", []) if isinstance(x, str)]
    if action == "add":
        if ann_id not in q:
            q.append(ann_id)
    elif action == "remove":
        q = [x for x in q if x != ann_id]
    else:
        raise ValueError(f"非法 action: {action!r}（只允许 add/remove/clear）")
    state["cutQueue"] = q
    return list(q)


DELIV_ZONES = ("staged", "approved")  # S5 三区：暂存区/成果区（缺省=staged）


def _approved_of(state, ann_id, exclude_id=None):
    """该 ann 当前 approved 的成果条目（单槽位，正常至多一条；取数组序最新）。"""
    found = [d for d in state.get("deliverables", [])
             if isinstance(d, dict) and d.get("zone") == "approved"
             and str(d.get("ann_id", "")) == str(ann_id)
             and d.get("id") != exclude_id]
    return found[-1] if found else None


def set_deliv_zone(state, deliv_id, zone):
    """成果区认可/退回（S5，纯函数，就地改）。

    zone="approved"：同 ann 旧 approved 自动退回 staged（槽位语义：一 R 一成果，
    旧成果不丢，回暂存区可再改再认可）。zone="staged"：直接退回。
    返回 (entry, revoked_ids)。找不到条目/非法 zone 抛 ValueError。
    """
    if zone not in DELIV_ZONES:
        raise ValueError(f"非法 zone: {zone!r}（只允许 {'/'.join(DELIV_ZONES)}）")
    entry = next((d for d in state.get("deliverables", [])
                  if isinstance(d, dict) and str(d.get("id")) == str(deliv_id)),
                 None)
    if entry is None:
        raise ValueError(f"成果条目不存在: {deliv_id}")
    revoked = []
    if zone == "approved":
        old = _approved_of(state, entry.get("ann_id"), exclude_id=entry.get("id"))
        if old is not None:
            old["zone"] = "staged"
            revoked.append(str(old.get("id")))
    entry["zone"] = zone
    return entry, revoked


def approve_footage(state, footage_id):
    """素材卡「✓进成果区」（S5，纯函数，就地改）——口播段/精简成片段直接认可。

    按素材挂接的批注各生成一条 approved deliverable（kind=final，同 file 跨 R
    草稿只落首条）；同 R 的旧 approved 自动退回（同 set_deliv_zone 槽位语义）；
    同 file 已 approved 过同一 R 的跳过（幂等，重复点不堆条目）。
    stage 软校验：raw 原始料不给进（提示先粗剪/精简）。
    返回 (added_entries, revoked_ids)。素材不存在/没挂批注抛 ValueError。
    """
    f = next((x for x in state.get("footage", [])
              if isinstance(x, dict) and str(x.get("id")) == str(footage_id)),
             None)
    if f is None:
        raise ValueError(f"素材条目不存在: {footage_id}")
    anns = [str(a) for a in (f.get("ann_ids") or [])]
    if not anns:
        raise ValueError("这段素材还没挂批注——先 +关联 挂到 R 上再进成果区")
    if f.get("stage") == "raw":
        raise ValueError("原始料不能直接进成果区——先粗剪/精简出段再认可")
    rel = str(f.get("file", ""))
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    added, revoked = [], []
    for aid in anns:
        dup = next((d for d in state.get("deliverables", [])
                    if isinstance(d, dict) and d.get("zone") == "approved"
                    and str(d.get("ann_id")) == aid
                    and str(d.get("file")) == rel), None)
        if dup is not None:
            continue  # 幂等：同 file 同 R 已认可过
        old = _approved_of(state, aid)
        if old is not None:
            old["zone"] = "staged"
            revoked.append(str(old.get("id")))
        entry = {"id": next_deliverable_id(state), "ann_id": aid,
                 "file": rel, "kind": "final", "zone": "approved",
                 "created": now,
                 "note": f"素材「{Path(rel).name}」认可进成果区"}
        state.setdefault("deliverables", []).append(entry)
        added.append(entry)
    return added, revoked


def set_deliv_req(state, deliv_id, req):
    """暂存卡「✂️提要求」（S5-H，纯函数，就地改）——用户对这一版写追加指令，
    存到该条成果的 req 字段（面板专属写）；非空时顺手把该批注排进 cutQueue
    （AI 剪这条时按「此版 + req」出下一版）。清空 req 只删字段不动队列。
    返回 entry。条目不存在/req 非字符串抛 ValueError。"""
    if not isinstance(req, str):
        raise ValueError("req 必须是字符串（对下一版的追加要求，空串=清除）")
    entry = next((d for d in state.get("deliverables", [])
                  if isinstance(d, dict) and str(d.get("id")) == str(deliv_id)),
                 None)
    if entry is None:
        raise ValueError(f"成果条目不存在: {deliv_id}")
    if req:
        entry["req"] = req
        update_cut_queue(state, "add", str(entry.get("ann_id", "")))
    else:
        entry.pop("req", None)
    return entry


def remove_deliverable(state, deliv_id):
    """暂存/成果卡「✕移除」（S5-H，纯函数，就地改）——删登记条目，盘上文件不动。
    d 编号永不复用是针对 agent 追加的纪律；面板删掉的条目无任何交叉引用
    （footage/tasks 都不引 deliverable id），复用编号无害，next_deliverable_id
    按 max+1 自然顺延。返回被删条目。不存在抛 ValueError。"""
    dels = state.get("deliverables", [])
    idx = next((i for i, d in enumerate(dels)
                if isinstance(d, dict) and str(d.get("id")) == str(deliv_id)), None)
    if idx is None:
        raise ValueError(f"成果条目不存在: {deliv_id}")
    return dels.pop(idx)


def register_deliverable(state, ann_id, file, zone="staged"):
    """区头「＋登记成果」（S5-H，纯函数，就地改）——把盘上已有文件登记成该
    批注的成果条目（kind=asset；zone 给 approved 直接进成果区并走单槽位退旧）。
    返回 (entry, revoked)。批注不存在/文件缺失/根外路径/非法 zone 抛 ValueError。"""
    if zone not in DELIV_ZONES:
        raise ValueError(f"非法 zone: {zone!r}（只允许 {'/'.join(DELIV_ZONES)}）")
    anns = {str(a.get("id")) for a in state.get("annotations", []) if a.get("id")}
    if not isinstance(file, str) or not file:
        raise ValueError("缺少 file（相对项目根的成果文件路径）")
    root = Path(CTX["project_root"] or ".")
    abs_p = Path(file) if Path(file).is_absolute() else root / file
    abs_p = Path(os.path.normpath(str(abs_p)))
    try:
        abs_p.relative_to(root)
    except ValueError:
        raise ValueError("成果文件必须在项目根内")
    if not abs_p.is_file():
        raise ValueError(f"成果文件不存在: {file}")
    if str(ann_id) not in anns:
        raise ValueError(f"未知批注 id: {ann_id}")
    old = _approved_of(state, ann_id) if zone == "approved" else None
    revoked = []
    if old is not None:
        old["zone"] = "staged"
        revoked.append(str(old.get("id")))
    entry = {"id": next_deliverable_id(state), "ann_id": str(ann_id),
             "file": Path(file).as_posix(), "kind": "asset", "zone": zone,
             "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
             "note": "面板手工登记"}
    state.setdefault("deliverables", []).append(entry)
    return entry, revoked


def browse_dir(d=None):
    """GET /api/browse 的内核：列目录下的子目录与素材文件（不递归）。
    dir 缺省用当前项目根。返回 {cur, parent, dirs, files}，文件带 size/mtime。"""
    base = Path(_clean_path_arg(d) or CTX["project_root"] or "")
    if not str(base):
        raise ValueError("未打开项目：请先在页面打开项目，或显式给 dir")
    if not base.is_dir():
        raise ValueError(f"目录不存在: {base}")
    base = base.resolve()
    dirs, files = [], []
    for e in sorted(base.iterdir(), key=lambda x: x.name.lower()):
        try:
            if e.is_dir():
                if not e.name.startswith("."):
                    dirs.append(e.name)
            elif e.suffix.lower() in FOOTAGE_EXTS:
                st = e.stat()
                files.append({"name": e.name, "size": st.st_size,
                              "mtime": int(st.st_mtime)})
        except OSError:  # 个别项探不到（权限/占用）跳过，别让整个列表挂掉
            continue
    parent = base.parent
    return {"cur": str(base),
            "parent": str(parent) if parent != base else None,
            "dirs": dirs, "files": files}


def guess_material_meta(rel, is_video, audio):
    """自动猜素材三维（纯函数，工作台 2.0）：目录名定阶段、音视频流定类型、类型定角色。

    全是启发式，只活在前端展示层（/api/probe 的 guessed 字段）——**人工改标才落盘**
    （apply_updates 的 mtype/stage/role）。猜错不算错，改一下就好。
    """
    low = rel.lower()
    if "成片" in rel or "final" in low:
        stage = "final"
    elif "粗剪" in rel or "剪辑交接" in rel or "rough" in low:
        stage = "rough"
    elif "精简" in rel or "fine" in low:
        stage = "fine"
    else:
        stage = "raw"
    if low.endswith((".jpg", ".jpeg", ".png", ".webp", ".bmp")):
        return {"mtype": "silent", "stage": stage, "role": "visual"}  # 图片=无声画面配套
    if not is_video:                      # 纯音频（wav/mp3/m4a…）= 口播声音
        mtype, role = "voiceover", "spine"
    elif audio:                           # 视频+音轨 = 录屏含口播，自含口播自成段
        mtype, role = "screen", "spine"
    else:                                 # 无声视频 = 无声画面，配套
        mtype, role = "silent", "visual"
    return {"mtype": mtype, "stage": stage, "role": role}


def missing_anns(state):
    """缺拍清单：没有任何 footage 关联的**人工拍摄**批注（拍摄口径）。

    AI 制作批注的缺口不在「缺拍」里表达——它等的是 AI 产物（补制任务），
    任务区与剪辑说明.md 的「缺口」段已覆盖，混进来会让补拍清单永远非空。
    """
    linked = set()
    for f in state.get("footage", []):
        linked.update(f.get("ann_ids", []))
    out = []
    for a in state.get("annotations", []):
        if str(a.get("kind", "manual")) != "manual":
            continue
        if str(a.get("id", "")) not in linked:
            out.append({
                "id": a.get("id", ""), "kind": a.get("kind", "manual"),
                "quote": a.get("quote", ""),
                "shoot_hint": a.get("shoot_hint", ""),
                "ai_type": a.get("ai_type", ""),
                "ai_brief": a.get("ai_brief", ""),
                "status": a.get("status", "open"),
            })
    return out


_AUD_CACHE = {}  # (abs_path, mtime_ns, size) -> bool（有无音轨），进程内复用


def probe_items():
    """素材文件在盘状态 + 时长 + 自动猜三维（工作台 2.0）。

    guessed 是纯展示层启发式（guess_material_meta），人工改标才落盘——
    音轨探测是 ffprobe 元数据查询不解码，3G 大文件也是秒回。
    """
    root = CTX["project_root"]
    state = load_state()
    items = []
    for f in state.get("footage", []):
        rel = str(f.get("file", ""))
        abs_p = os.path.join(root, rel.replace("/", os.sep))
        exists = os.path.isfile(abs_p)
        is_video = Path(abs_p).suffix.lower() in VIDEO_EXTS
        dur, audio = None, None
        if exists and is_video:
            try:
                st = os.stat(abs_p)
                key = (abs_p, st.st_mtime_ns, st.st_size)
            except OSError:
                key = (abs_p, 0, 0)
            if key in _DUR_CACHE:
                dur = _DUR_CACHE[key]
            else:
                dur = probe_duration(abs_p)  # 外部二进制只经 subprocess
                _DUR_CACHE[key] = dur
            if key in _AUD_CACHE:
                audio = _AUD_CACHE[key]
            else:
                audio = has_audio(abs_p)
                _AUD_CACHE[key] = audio
        elif exists:
            audio = True  # 非视频扩展（wav/mp3/m4a…）= 纯音频口播
        guessed = guess_material_meta(rel, is_video, bool(audio)) if exists else None
        items.append({"file": rel, "exists": exists, "duration": dur,
                      "guessed": guessed})
    return items


# ---------------------------------------------------------------- HTTP


class ShootHandler(BaseHTTPRequestHandler):
    server_version = "ShootServer/1.0"

    # —— 基础设施 ——
    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def log_message(self, fmt, *args):  # 静音逐请求日志，出错时 _json 兜底
        pass

    # —— 静态文件 ——
    # 静态别名含 /shoot.html（直拼文件名也能开，不再 unknown endpoint）；
    # 纯静态别名非 API 路由，不参与前端能力握手，API_VERSION 不动
    _STATIC = {"/": ("shoot.html", "text/html; charset=utf-8"),
               "/index.html": ("shoot.html", "text/html; charset=utf-8"),
               "/shoot.html": ("shoot.html", "text/html; charset=utf-8"),
               "/app.js": ("app.js", "application/javascript; charset=utf-8"),
               "/style.css": ("style.css", "text/css; charset=utf-8")}

    def _serve_static(self, urlpath):
        item = self._STATIC.get(urlpath)
        if item is None:
            self._json({"error": "not found"}, 404)
            return
        fname, ctype = item
        fpath = WEB_DIR / fname
        if not fpath.exists():
            self._json({"error": f"web/{fname} 缺失"}, 500)
            return
        body = fpath.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    # —— 路由 ——
    def do_GET(self):
        try:
            u = urlparse(self.path)
            if u.path in self._STATIC:
                return self._serve_static(u.path)
            if u.path == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
                return
            if u.path == "/api/project":
                with LOCK:
                    if not CTX["project_root"]:
                        return self._json({"project_root": None})
                    return self._json(project_info())
            if u.path == "/api/state":
                with LOCK:
                    if not CTX["project_root"]:
                        return self._json({"project_root": None})
                    return self._json({**project_info(), "state": load_state()})
            if u.path == "/api/missing":
                with LOCK:
                    if not CTX["project_root"]:
                        return self._json({"error": "未设置项目"}, 400)
                    state = load_state()
                    miss = missing_anns(state)
                    return self._json({
                        "missing": miss, "missing_count": len(miss),
                        "total_annotations": len(state.get("annotations", []))})
            if u.path == "/api/probe":
                with LOCK:
                    if not CTX["project_root"]:
                        return self._json({"error": "未设置项目"}, 400)
                    return self._json({"items": probe_items()})
            if u.path == "/api/tasks":
                with LOCK:
                    if not CTX["project_root"]:
                        return self._json({"error": "未设置项目"}, 400)
                    tasks = load_state().get("tasks", [])
                    return self._json({"tasks": tasks,
                                       "task_count": len(tasks)})
            if u.path == "/api/browse":
                q = parse_qs(u.query)
                return self._json(browse_dir((q.get("dir") or [""])[0]))
            if u.path == "/media":
                return self._serve_media(parse_qs(u.query))
            return self._json({"error": "unknown endpoint"}, 404)
        except Exception as e:  # noqa: BLE001 —— 兜底别让线程静默死
            return self._json({"error": f"{type(e).__name__}: {e}"}, 500)

    def do_POST(self):
        try:
            u = urlparse(self.path)
            data = self._body()
            if u.path == "/api/project":
                with LOCK:
                    info = set_project(data.get("project"),
                                       data.get("md"))
                    return self._json({**info,
                                       "state": load_state()})
            if u.path == "/api/footage":
                return self._api_footage(data)
            if u.path == "/api/footage/add":
                return self._api_footage_add(data)
            if u.path == "/api/cut_queue":
                return self._api_cut_queue(data)
            if u.path == "/api/note_img":
                return self._api_note_img(data)
            if u.path == "/api/editnote":
                return self._api_editnote(data)
            if u.path == "/api/tasks/generate":
                return self._api_tasks_generate(data)
            if u.path == "/api/jy_draft":
                return self._api_jy_draft(data)
            if u.path == "/api/deliv_zone":
                return self._api_deliv_zone(data)
            if u.path == "/api/deliv_from_footage":
                return self._api_deliv_from_footage(data)
            if u.path == "/api/deliv_req":
                return self._api_deliv_req(data)
            if u.path == "/api/deliv_remove":
                return self._api_deliv_remove(data)
            if u.path == "/api/deliv_register":
                return self._api_deliv_register(data)
            if u.path == "/api/draft_readback":
                return self._api_draft_readback(data)
            if u.path == "/api/handoff/compile":
                return self._api_handoff_compile()
            return self._json({"error": "unknown endpoint"}, 404)
        except ValueError as e:  # 项目/参数校验失败
            return self._json({"error": str(e)}, 400)
        except Exception as e:  # noqa: BLE001
            return self._json({"error": f"{type(e).__name__}: {e}"}, 500)

    def _api_footage(self, data):
        """批量确认/改状态/挂接。body: {updates:[{footage_id, state?, note?, ann_ids?}]}"""
        updates = data.get("updates")
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            # sha 拦截：定稿 md 被外部改动 → 拒写（409，同 draft_server 语义）
            src = str(state.get("source_sha256", ""))
            cur = current_md_sha256()
            if src and cur != src:
                print(f"[shoot][409] 旁车 source={src[:12]} 当前md={cur[:12]}",
                      flush=True)  # 观测：谁在面板开着时动了定稿
                return self._json({
                    "error": "定稿 md 已被外部修改，写回被拒"
                             "（先核对旁车 source_sha256 与定稿是否还配套）",
                    "md_sha256": cur}, 409)
            try:
                n = apply_updates(state, updates)
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"updated": n, "state": state,
                               "md_sha256": cur})

    # —— 以下 S2-D 新增路由（剪辑批注 / 补制任务 / cut 输入编译）——

    def _serve_media(self, q):
        """素材预览（P12）：GET /media?file=<旁车里的相对路径>。
        浏览器 <video> 拖进度条靠 Range/206——分块流式输出，3G 大文件也不爆内存。
        安全：路径必须落在项目根内（同 add_footage 的红线），根外一律 400。"""
        raw = _clean_path_arg((q.get("file") or [""])[0])
        if not CTX["project_root"]:
            return self._json({"error": "未设置项目"}, 400)
        if not raw:
            return self._json({"error": "缺 file 参数"}, 400)
        root = Path(CTX["project_root"]).resolve()
        p = Path(raw)
        if not p.is_absolute():
            p = root / p
        p = p.resolve()
        try:
            p.relative_to(root)
        except ValueError:
            return self._json({"error": "素材必须在项目根内"}, 400)
        ct = _MEDIA_CT.get(p.suffix.lower())
        if ct is None:
            return self._json({"error": f"不支持的预览类型: {p.suffix}"}, 400)
        if not p.is_file():
            return self._json({"error": f"文件不存在: {raw}"}, 404)
        size = p.stat().st_size
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        if rng:  # 例：bytes=1048576- 或 bytes=-500（尾部 500 字节）
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    if m.group(2):
                        end = min(end, int(m.group(2)))
                else:  # bytes=-N → 最后 N 字节
                    start = max(0, size - int(m.group(2)))
                if start > end or start >= size:
                    return self._json({"error": "Range 越界"}, 416)
        self.send_response(206 if rng else 200)
        self.send_header("Content-Type", ct)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with open(p, "rb") as f:  # 1MB 分块——Range 切片多大都不吃满内存
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 20, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def _api_footage_add(self, data):
        """手动添加素材（P8）。body: {files:[绝对/相对路径], ann_ids?:[批注id]}
        ——浏览弹层勾文件登记进素材表并顺手挂接，不依赖素材回收.py。
        sha 拦截照走；同文件重复添加跳过并给原因（幂等）。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                added, skipped = add_footage(state, data.get("files"),
                                             data.get("ann_ids"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            if added:
                _write_text_atomic(CTX["sidecar_path"],
                                   json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"added": added, "skipped": skipped,
                               "state": state})

    def _api_cut_queue(self, data):
        """待剪队列（S4 闭环）：「✂️剪这个」把批注排进 cutQueue（面板专属写）；
        AI 读队列执行（粗拼小样.py --queue），渲完自动挂回 deliverables 并消化。
        body: {action: add|remove|clear, ann_id?}。sha 拦截照走；返回最新队列。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                q = update_cut_queue(state, str(data.get("action") or ""),
                                     data.get("ann_id"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"cutQueue": q, "state": state})

    def _sha_guard(self, state):
        """新路由共用的定稿指纹拦截：md 被外部改动 → 409 拒写（语义同
        _api_footage）。返回 None = 放行；否则已发出 409 响应。"""
        src = str(state.get("source_sha256", ""))
        cur = current_md_sha256()
        if src and cur != src:
            print(f"[shoot][409] 旁车 source={src[:12]} 当前md={cur[:12]}",
                  flush=True)
            return self._json({
                "error": "定稿 md 已被外部修改，写回被拒"
                         "（先核对旁车 source_sha256 与定稿是否还配套）",
                "md_sha256": cur}, 409)
        return None

    def _api_editnote(self, data):
        """剪辑批注 upsert。body: {footage_id, note, imgs?}——同 footage_id 覆盖，
        截哪段/什么效果/接在哪，可带批注附图（imgs 相对路径数组，工作台 2.0）。
        sha 拦截照走，原子写旁车。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                entry = upsert_editnote(state, data.get("footage_id"),
                                        data.get("note"), data.get("imgs"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"editnote": entry, "state": state})

    def _api_note_img(self, data):
        """批注附图上传（工作台 2.0）：面板截图 Ctrl+V → base64 上传 →
        存 <项目根>/07_批注图/ → 相对路径给前端挂进 editNotes.imgs。
        只存文件不动旁车（挂接在 /api/editnote 落盘）；png/jpg/webp ≤10MB。"""
        import base64 as _b64
        if not CTX["project_root"]:
            return self._json({"error": "未设置项目"}, 400)
        ext = str(data.get("ext") or "png").lower().strip(".")
        if ext not in ("png", "jpg", "jpeg", "webp"):
            return self._json({"error": "只支持 png/jpg/jpeg/webp"}, 400)
        raw_b64 = str(data.get("data_b64") or "")
        if not raw_b64:
            return self._json({"error": "缺 data_b64（图片 base64）"}, 400)
        try:
            raw = _b64.b64decode(raw_b64, validate=True)
        except Exception:  # noqa: BLE001
            return self._json({"error": "data_b64 不是合法 base64"}, 400)
        if len(raw) > 10 * 1024 * 1024:
            return self._json({"error": "图片超过 10MB 上限"}, 400)
        if len(raw) < 8:
            return self._json({"error": "图片内容为空"}, 400)
        d = Path(CTX["project_root"]) / NOTE_IMG_DIR
        d.mkdir(parents=True, exist_ok=True)
        name = f"note_{int(time.time())}_{os.urandom(3).hex()}.{ext}"
        (d / name).write_bytes(raw)
        return self._json({"rel": f"{NOTE_IMG_DIR}/{name}"})

    def _api_tasks_generate(self, data):
        """按呈现批注幂等生成补制任务并落盘（AI 批注→对应工具任务；
        缺素材的人工批注→补拍任务）。body 可为空对象。返回新增清单。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            added, tasks = 剪辑交接.generate_tasks(state)
            if added:
                _write_text_atomic(
                    CTX["sidecar_path"],
                    json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"added": added, "added_count": len(added),
                               "tasks": tasks, "state": state})

    def _api_jy_draft(self, data):
        """成果区按 R 序直出剪映草稿（S5：纯成果区，选用素材口径已退役）。
        body 可空（{name?, dry_run?} 可选）。编排来自 deliverables zone=approved
        （指纹不对不生成，409 拦下）；成功记下草稿目录供读回缺省定位。
        友好失败（缺依赖/草稿根不存在/成果区没人）→ RuntimeError → 400。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                r = 剪映草稿.generate(
                    CTX["project_root"], state=state,
                    name=data.get("name"),
                    dry_run=bool(data.get("dry_run")))
            except RuntimeError as e:
                return self._json({"error": str(e)}, 400)
            if r.get("draft_path"):
                CTX["last_draft"] = r["draft_path"]
            return self._json(r)

    # —— 以下 S5 新增路由（三区暂存/成果 + 草稿读回）——

    def _api_deliv_zone(self, data):
        """成果区认可/退回（S5）。body: {deliv_id, zone: staged|approved}。
        认可时同 R 旧成果自动退回暂存（槽位语义）；sha 拦截照走。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                entry, revoked = set_deliv_zone(state, data.get("deliv_id"),
                                                data.get("zone"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"entry": entry, "revoked": revoked,
                               "state": state})

    def _api_deliv_from_footage(self, data):
        """素材卡「✓进成果区」（S5）：口播段/精简成片段按挂接批注各生成
        approved deliverable（kind=final）；同 R 旧成果自动退回；幂等。
        body: {footage_id}。sha 拦截照走。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                added, revoked = approve_footage(state, data.get("footage_id"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            if added:
                _write_text_atomic(CTX["sidecar_path"],
                                   json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"added": added, "revoked": revoked,
                               "state": state})

    def _api_deliv_req(self, data):
        """暂存卡「✂️提要求」（S5-H）：req 存到该条成果（面板专属写），非空顺手
        排进 cutQueue。body: {deliv_id, req}（空串=清除要求）。sha 拦截照走。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                entry = set_deliv_req(state, data.get("deliv_id"),
                                      data.get("req"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"entry": entry,
                               "cutQueue": state.get("cutQueue", []),
                               "state": state})

    def _api_deliv_remove(self, data):
        """暂存/成果卡「✕移除」（S5-H）：删登记条目，盘上文件不动。
        body: {deliv_id}。sha 拦截照走。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                removed = remove_deliverable(state, data.get("deliv_id"))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"removed": removed, "state": state})

    def _api_deliv_register(self, data):
        """区头「＋登记成果」（S5-H）：盘上已有文件登记成该批注成果条目
        （kind=asset；zone=approved 直接进成果区走单槽位退旧）。
        body: {ann_id, file, zone?}（缺省 staged）。sha 拦截照走。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                entry, revoked = register_deliverable(
                    state, data.get("ann_id"), data.get("file"),
                    data.get("zone") or "staged")
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            _write_text_atomic(CTX["sidecar_path"],
                               json.dumps(state, ensure_ascii=False, indent=2))
            return self._json({"added": entry, "revoked": revoked,
                               "state": state})

    def _api_draft_readback(self, data):
        """📖读回草稿（S5）：解析剪映删减结构，按源路径拼回各 R 新版段进暂存区。
        body: {draft_path?}（缺省用上次生成的草稿，再缺省自动扫描草稿根）；
        {dry_run?: true} 只出报告不渲染不写盘。渲渲染染持 LOCK 跑完（同
        handoff/compile 口径）。友好失败 → RuntimeError → 400。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                r = 读回草稿.readback(
                    CTX["project_root"], state=state,
                    draft_path=data.get("draft_path") or CTX["last_draft"],
                    dry_run=bool(data.get("dry_run")))
            except RuntimeError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({**r, "state": load_state()})

    def _api_handoff_compile(self):
        """cut 输入编译（实跑）：写 <项目根>/05_剪辑交接/（素材复制副本 +
        剪辑说明.md），返回说明 md 内容 + 素材清单 + 缺口数。
        编译产物全部来自批注/素材状态，指纹不对不编译（同样 409 拦下）。
        持 LOCK 跑完——大文件复制期间挡住其他写请求，换状态一致。"""
        with LOCK:
            if not CTX["project_root"]:
                return self._json({"error": "未设置项目"}, 400)
            state = load_state()
            blocked = self._sha_guard(state)
            if blocked:
                return blocked
            try:
                r = 剪辑交接.compile_handoff(CTX["project_root"],
                                             CTX["md_path"])
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
            return self._json({"ok": True, "dir": r["dir"],
                               "copied": [c["copy_name"] for c in r["copied"]],
                               "missing": r["missing"],
                               "missing_count": r["missing_count"],
                               "md": r["md"]})


# ---------------------------------------------------------------- 入口


def make_server(host, port):
    """起一个 ThreadingHTTPServer（测试用它拿 0 号端口）。"""
    return ShootServer((host, port), ShootHandler)


def main():
    if os.name == "nt":
        try:  # Windows 控制台中文不炸
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stderr.reconfigure(encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass
    ap = argparse.ArgumentParser(description="shoot 素材关联面板本地服务")
    ap.add_argument("port", nargs="?", type=int, default=8790)
    ap.add_argument("--project", default="",
                    help="启动即设置项目根（等价页面里输入路径打开）")
    args = ap.parse_args()

    port, server = args.port, None
    for attempt in range(10):
        try:
            server = ShootServer(("127.0.0.1", port), ShootHandler)
            break
        except OSError:
            print(f"[shoot] 端口 {port} 被占，试 {port + 1}", flush=True)
            port += 1
    if server is None:
        print("[shoot] 连续 10 个端口都被占，退出")
        sys.exit(1)

    if args.project:
        try:
            info = set_project(root=args.project)
            print(f"[shoot] 项目: {info['project_root']}", flush=True)
            print(f"[shoot] 定稿: {info['md_path']}", flush=True)
        except ValueError as e:
            print(f"[shoot] --project 无效: {e}", flush=True)
    else:
        print("[shoot] 未设项目——在页面顶部输入项目根（或定稿 md 路径）打开",
              flush=True)
    port = server.server_address[1]  # 实际绑定端口（爬升后与入参可能不同）
    print(f"[shoot] 素材关联面板: http://127.0.0.1:{port}/", flush=True)
    print("[shoot] Ctrl+C 退出；状态全在旁车 shoot.json，服务重启不丢数据",
          flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[shoot] bye")


if __name__ == "__main__":
    main()
