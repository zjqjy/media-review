#!/usr/bin/env python3
"""素材回收.py — 拍摄素材回收匹配器（纯标准库 CLI，零依赖；ffmpeg/ffprobe 只经 subprocess 调外部二进制）

S11/M4 起数据源切换：episode 原生（零兼容层，draft 旁车不再读取、不做格式翻译）——
  - 批注真源 = 项目 `.studio/episode.json`（DSH studio 插件写）：script.rows（Rxx
    句行，段槽位）+ annotations（W3C Web Annotation 形状）+ artifacts（定稿产物
    谱系，derivedFrom 追加式）。draft 时代的 `<定稿md>.shoot.json` / `.review.json`
    旁车读取逻辑已整体移除。
  - 批注锚定：target.artifactId 空 = 挂在本期逐字稿句上，selector.start（句号，
    1 起）→ script.rows[start-1] 的 Rxx；artifactId 非空 = 挂在产物上，只认
    transcript（逐字稿谱系）类。位置+引文双 selector 抗稿子编辑：exact 为句锚
    hash（sha256(voice) 前 12 位，与插件 script_md.js voiceHashOf 同源）时与行
    口播 hash 对账，对不上按句号采信；exact 为引文文本（旧批注迁移形状）时按
    包含关系回落；句号越界/回落失败归「未锚定批注」进报告。
  - 呈现批注语义映射（episode body.type 删/换/评/亮 → shoot 链路「拍什么/怎么拍/
    注意事项」，映射表详见 build_row_views 文档注释）：删=已删不拍、换=拍什么
    （换稿）、评=怎么拍、亮=重点句画面给足；无批注=拍什么（口播/画面基本盘）。
  - 命中挂接：文件名含 Rxx（script.rows[].no）精确匹配 → shoot 自有工作态
    `.studio/shoot.json` 的 footage（match="filename"、state="candidate"、
    ann_ids=[命中的 Rxx...]；ann_ids 沿用 shoot 链路词汇，语义=挂接的段 id）。
    工作态只存 shoot 五节（footage/editNotes/tasks/cutQueue/deliverables），
    批注与定稿指纹不落这里——episode 是唯一真源。
  - 一条素材文件名含多个 Rxx → ann_ids 挂多个（多对多）；一条 Rxx 命中多个文件
    → 全部挂为候选；未命中的文件 → Markdown 报告「未匹配素材」表（建议列留给 AI 填）。
  - 幂等：同相对路径的素材已在 footage 里就跳过，重跑不重复挂接。

匹配宽容度：大小写不敏感 + 全半角等价（unicodedata NFKC，Ｒ０３ ≡ R03）；
后随 ASCII 数字不算命中（防 R01 吃进 R010），前随字符不设限（R01R03双命中.mp4 两头都命中）。

用法：
    python 素材回收.py <项目根> [--footage-dir 相对目录] [--dry-run] [--episode 期目录或episode.json]
参数：
    项目根         一期工作目录（含 .studio/episode.json），素材都在这棵目录树下
    --footage-dir  只扫这个相对目录（缺省扫整个项目根，跳隐藏目录）
    --dry-run      只打印报告，不写工作态、不落报告文件
    --episode      项目根下有多个一期（多个 .studio）时用它指定期目录或 episode.json 消歧

红线：素材本体文件绝不移动/重命名——只把相对路径记进工作态；episode 与逐字稿
md 只读；写盘目标只有 `.studio/shoot.json` 工作态与回收报告。
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from datetime import datetime
from pathlib import Path

# 素材扩展名（小写比较）：视频 + 图片
VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
FOOTAGE_EXTS = VIDEO_EXTS | IMAGE_EXTS

# 递归扫描时跳过的目录（隐藏目录一律跳过）
SKIP_DIRS = {"__pycache__", "node_modules", ".git"}

REPORT_NAME = "素材回收报告.md"

# shoot 自有工作态：与 episode 同侧（.studio/），五节语义见 default_shoot_state。
# 这是 S11/M4 起素材回收/剪辑交接的唯一写目标——不是 draft 旁车，没有 annotations 节。
SHOOT_STATE_REL = ".studio/shoot.json"
SHOOT_STATE_VERSION = 1

# episode 批注 body.type 四类（W3C Web Annotation + 中文 body.type，与插件 episode.js 对齐）
ANN_TYPES = ("删", "换", "评", "亮")


# ---------------------------------------------------------------- 匹配内核


def norm(s):
    """匹配归一化：NFKC 折叠全半角（Ｒ０３→R03、＿→_）+ casefold 大小写。"""
    return unicodedata.normalize("NFKC", s).casefold()


def id_in_name(ann_id, filename):
    """批注 id 是否命中文件名。规则：
    - 双方都过 norm()（大小写 + 全半角宽容）
    - 命中位置的下一个字符不是 ASCII 数字（防 R01 匹配进 R010_a.mp4）
    - 命中位置的前一个字符不设限（R01R03双命中.mp4 → R01、R03 都命中）
    """
    hay = norm(filename)
    needle = norm(ann_id)
    if not needle:
        return False
    start = 0
    while True:
        i = hay.find(needle, start)
        if i < 0:
            return False
        end = i + len(needle)
        nxt = hay[end] if end < len(hay) else ""
        if not (nxt.isascii() and nxt.isdigit()):
            return True
        start = i + 1  # 这个位置被数字挡住，从下一位再找
    return False


def match_file_to_anns(filename, ann_ids):
    """一个文件名对全部段 id 求命中（保持 views 的 Rxx 顺序）。"""
    return [aid for aid in ann_ids if id_in_name(aid, filename)]


# ---------------------------------------------------------------- episode 真源（定位 / 加载 / 指纹 / 谱系）


def episode_path(root, hint=""):
    """定位 episode.json：<项目根>/.studio/episode.json 优先；缺了递归找全树唯一
    <子目录>/.studio/episode.json（一期工作目录 = 含 .studio 的目录）。
    hint 可给期目录或 episode.json 文件路径（相对项目根或绝对均可）。
    找到多个 → 抛 ValueError 让用户用 --episode 消歧；找不到 → 抛 ValueError
    提示先用 DSH studio 初始化一期项目。"""
    root = Path(root)
    if hint:
        p = Path(hint)
        if not p.is_absolute():
            p = root / hint
        if p.is_dir():
            p = p / ".studio" / "episode.json"
        if not p.is_file():
            raise ValueError(f"episode.json 不存在: {p}")
        return p

    top = root / ".studio" / "episode.json"
    if top.is_file():
        return top

    # 顶层没有 → 递归找（只剪依赖目录，保留隐藏目录——.studio 自己就是隐藏名）
    deep = []
    for dirpath, dirnames, _filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        cand = Path(dirpath) / ".studio" / "episode.json"
        if cand.is_file():
            deep.append(cand)
    if not deep:
        raise ValueError(
            f"项目根下找不到 .studio/episode.json（先在 DSH studio 里初始化这一期）: {root}")
    if len(deep) > 1:
        raise ValueError(
            "项目根下有多个一期项目（多个 .studio/episode.json），"
            "用 --episode 指定期目录或 episode.json 消歧:\n  "
            + "\n  ".join(str(p) for p in sorted(deep)))
    return deep[0]


def _is_int(x):
    """严格整数（bool 是 int 子类，True 会被当 1——必须排除）"""
    return isinstance(x, int) and not isinstance(x, bool)


def _is_str(x):
    return isinstance(x, str)


def _validate_episode(ep):
    """episode 最小校验 → 中文错误清单。只严查本模块消费的形状（完整 schema
    归插件 episode.js 管，这里不重复造轮子）；坏数据宁可拒收也不带病跑。"""
    errs = []
    if ep.get("version") != 1:
        errs.append(f"version 必须是 1（DSH studio episode schema），得到 {ep.get('version')!r}")
    if not _is_str(ep.get("title", "")):
        errs.append("title 必须是文本")

    script = ep.get("script")
    if not isinstance(script, dict):
        errs.append("script 必须是对象")
        script = {}
    if not _is_str(script.get("mdPath", "")):
        errs.append("script.mdPath 必须是文本")
    if not _is_str(script.get("sha256", "")):
        errs.append("script.sha256 必须是文本")
    rows = script.get("rows")
    if not isinstance(rows, list):
        errs.append("script.rows 必须是数组")
        rows = []
    seen_nos = set()
    for i, r in enumerate(rows):
        if not isinstance(r, dict):
            errs.append(f"script.rows[{i}] 必须是对象")
            continue
        no = r.get("no")
        if not _is_str(no) or not no.strip():
            errs.append(f"script.rows[{i}].no 不能为空（Rxx 段 id）")
        elif no in seen_nos:
            errs.append(f"script.rows[{i}].no 重复: {no}")
        else:
            seen_nos.add(no)

    anns = ep.get("annotations")
    if anns is None:
        anns = []
    if not isinstance(anns, list):
        errs.append("annotations 必须是数组")
        anns = []
    for i, a in enumerate(anns):
        at = f"annotations[{i}]"
        if not isinstance(a, dict):
            errs.append(f"{at} 必须是对象")
            continue
        if not _is_str(a.get("id", "")) or not a.get("id", "").strip():
            errs.append(f"{at}.id 不能为空")
        target = a.get("target")
        if not isinstance(target, dict):
            errs.append(f"{at}.target 必须是对象")
            target = {}
        if not _is_str(target.get("artifactId", "")):
            errs.append(f"{at}.target.artifactId 必须是文本")
        selector = target.get("selector")
        if not isinstance(selector, dict):
            errs.append(f"{at}.target.selector 必须是对象")
        else:
            if not _is_int(selector.get("start")) or selector.get("start", 0) < 1:
                errs.append(f"{at}.target.selector.start 必须是正整数（句号）")
            for k in ("exact", "prefix", "suffix"):
                if not _is_str(selector.get(k, "")):
                    errs.append(f"{at}.target.selector.{k} 必须是文本")
        body = a.get("body")
        if not isinstance(body, dict):
            errs.append(f"{at}.body 必须是对象")
            body = {}
        if body.get("type") not in ANN_TYPES:
            errs.append(f"{at}.body.type 必须是 {'/'.join(ANN_TYPES)} 之一")
        if not _is_str(body.get("value", "")):
            errs.append(f"{at}.body.value 必须是文本")
        if not isinstance(a.get("resolved"), bool):
            errs.append(f"{at}.resolved 必须是布尔值")

    arts = ep.get("artifacts")
    if arts is None:
        arts = []
    if not isinstance(arts, list):
        errs.append("artifacts 必须是数组")
        arts = []
    art_ids = set()
    for i, a in enumerate(arts):
        at = f"artifacts[{i}]"
        if not isinstance(a, dict):
            errs.append(f"{at} 必须是对象")
            continue
        aid = a.get("id")
        if not _is_str(aid) or not aid.strip():
            errs.append(f"{at}.id 不能为空")
        elif aid in art_ids:
            errs.append(f"{at}.id 重复: {aid}")
        else:
            art_ids.add(aid)
        if not _is_str(a.get("kind", "")) or not a.get("kind", "").strip():
            errs.append(f"{at}.kind 不能为空")
        if not _is_str(a.get("rel", "")) or not a.get("rel", "").strip():
            errs.append(f"{at}.rel 不能为空")
        if "derivedFrom" in a and (not _is_str(a.get("derivedFrom"))
                                   or not a.get("derivedFrom", "").strip()):
            errs.append(f"{at}.derivedFrom 必须是文本")
    return errs


def load_episode(root, hint="", out=sys.stdout):
    """读 episode.json → (episode dict, episode.json 路径)。

    JSON 损坏 / 最小校验不过 → ValueError（中文原因清单）。episode 只读不写。
    """
    ep_path = episode_path(root, hint)
    try:
        raw = Path(ep_path).read_text(encoding="utf-8")
    except OSError as e:
        raise ValueError(f"读不了 episode.json（{ep_path}）：{e}") from e
    try:
        ep = json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"episode.json 不是有效 JSON（{ep_path}）：{e}") from e
    if not isinstance(ep, dict):
        raise ValueError(f"episode.json 内容应是 JSON 对象（{ep_path}）")
    errs = _validate_episode(ep)
    if errs:
        raise ValueError("episode.json 校验失败：\n" + "\n".join(errs))
    return ep, ep_path


def check_script_fingerprint(root, episode, dry_run=False, out=sys.stdout,
                             tag="[素材回收]"):
    """逐字稿 md 指纹纪律：episode.script.sha256 ↔ 盘上 md 实际指纹（与旧旁车
    source_sha256 拦截同语义——稿子被外部改动而 episode 未重新导入即拒写）。

    返回 "ok"（实跑且一致）/ "skip"（缺 mdPath/缺指纹只警告不拦死，或 --dry-run
    只看不动未实际比对）；不符 → ValueError。报告/说明按 ok→「指纹一致」、
    skip→「指纹未核对」显示。
    """
    script = episode.get("script") or {}
    md_ref = str(script.get("mdPath", "") or "")
    claimed = str(script.get("sha256", "") or "")
    if not md_ref:
        print(f"{tag} 警告：episode 缺 script.mdPath，跳过逐字稿指纹校验",
              file=out)
        return "skip"
    md = Path(md_ref)
    if not md.is_absolute():
        md = Path(root) / md_ref
    if not md.is_file():
        if dry_run:
            print(f"{tag} 警告：--dry-run 预览放行，但 episode 记录的逐字稿不存在: {md}",
                  file=out)
            return "skip"
        raise ValueError(f"episode 记录的逐字稿不存在: {md}")
    if not claimed:
        print(f"{tag} 警告：episode 缺 script.sha256，跳过指纹校验",
              file=out)
        return "skip"
    if dry_run:
        return "skip"  # --dry-run 只看不动、不实际比对——报告按「未核对」显示
    cur = sha256_file(md)
    if cur != claimed:
        raise ValueError(
            "逐字稿 md 与 episode 指纹不符（稿子可能被外部改动，episode 未重新导入），拒写。\n"
            f"  episode script.sha256 = {claimed}\n"
            f"  当前 md sha256        = {cur}")
    return "ok"


def artifacts_by_id(episode):
    """artifacts 按 id 建索引（条目异常形状的过滤交给 _validate_episode）。"""
    return {a["id"]: a for a in (episode.get("artifacts") or [])
            if isinstance(a, dict) and a.get("id")}


def latest_transcripts(episode):
    """定稿产物谱系最新版：derivedFrom 追加式谱系的「末端」= 没有后继的那条
    （append-only：新版本指向上一版，末端即最新）。只回 transcript（逐字稿）类，
    供报告/剪辑说明头部展示定稿版本。"""
    arts = [a for a in (episode.get("artifacts") or [])
            if isinstance(a, dict) and a.get("id")]
    by_id = {a["id"]: a for a in arts}
    has_child = {a["derivedFrom"] for a in arts
                 if isinstance(a.get("derivedFrom"), str) and a["derivedFrom"] in by_id}
    return [a for a in arts
            if a.get("kind") == "transcript" and a["id"] not in has_child]


# ---------------------------------------------------------------- 批注锚定与呈现批注语义映射


def _voice_hash(voice):
    """句锚 hash：sha256(voice) 前 12 位 hex——与插件 script_md.js 的 voiceHashOf
    同源，批注 selector.exact 常态就是它（稿子改了就对不上，触发回落）。"""
    return hashlib.sha256(str(voice or "").encode("utf-8")).hexdigest()[:12]


def _is_hash12(s):
    """是否 12 位小写 hex（句锚 hash 形状；否则按引文文本处理——旧批注迁移时
    exact 里放的是引文原文）。"""
    return bool(re.fullmatch(r"[0-9a-f]{12}", str(s or "")))


def anchor_annotation(ann, rows, artifacts):
    """单条 W3C 批注锚定到 Rxx 段 → (rxx 或 None, 命中说明)。

    锚定优先级（位置+引文双 selector，锚不上走引文验证回落）：
      1. target.artifactId 非空 → 只认 transcript（逐字稿谱系）类产物；
         缺失/其他类型产物 → 未锚定（产物批注暂不映射 Rxx）。
      2. selector.start（句号，1 起）落在 rows 范围 → 候选行 = rows[start-1]。
      3. exact 引文凭据核验：
         - 句锚 hash：与候选行口播 hash 对账，过 → 句号锚；不过 → 全行找 hash
           唯一命中（hash 回落）；仍不行但句号在范围 → 按句号采信（句子被整句
           改写的实况，位置仍是最好的证据，命中说明里如实标注）。
         - 引文文本：与候选行口播互相包含即过；不过 → 全行找唯一包含句（引文回落）；
           仍不行但句号在范围 → 按句号采信。
         - 空：句号在范围直接采纳。
      4. 句号越界且回落失败 → 未锚定（进报告，人工确认）。
    """
    target = ann.get("target") or {}
    selector = target.get("selector") or {}
    start = selector.get("start")
    exact = str(selector.get("exact", "") or "")
    aid = str(target.get("artifactId", "") or "")
    if aid:
        art = artifacts.get(aid)
        if art is None:
            return None, f"批注目标产物 {aid} 不在 episode.artifacts"
        if str(art.get("kind", "")) != "transcript":
            return None, (f"批注挂在 {art.get('kind') or '?'} 产物上（非逐字稿），"
                          "不映射 Rxx")
    start = start if _is_int(start) else 0
    cand = start - 1 if 1 <= start <= len(rows) else None
    if _is_hash12(exact):
        if cand is not None and _voice_hash(rows[cand].get("voice", "")) == exact:
            return str(rows[cand]["no"]), "句号锚"
        hits = [i for i, r in enumerate(rows)
                if _voice_hash(r.get("voice", "")) == exact]
        if len(hits) == 1:
            return str(rows[hits[0]]["no"]), "hash回落"
        if cand is not None:
            return str(rows[cand]["no"]), "句号锚（hash 对不上——句子已改写，按句号采信）"
        return None, "句号越界且引文 hash 回落不上"
    if exact:  # 引文文本形状（旧批注迁移：exact=引文原文）
        if cand is not None:
            voice = str(rows[cand].get("voice", "") or "")
            if voice and (exact in voice or voice in exact):
                return str(rows[cand]["no"]), "句号锚"
        hits = [i for i, r in enumerate(rows)
                if str(r.get("voice", "") or "")
                and (exact in r["voice"] or r["voice"] in exact)]
        if len(hits) == 1:
            return str(rows[hits[0]]["no"]), "引文回落"
        if cand is not None:
            return str(rows[cand]["no"]), "句号锚（引文对不上，按句号采信）"
        return None, "句号越界且引文回落不上"
    if cand is not None:
        return str(rows[cand]["no"]), "句号锚"
    return None, "句号越界且批注无引文凭据"


def _compose_shoot(view):
    """按语义映射表把该句的批注合成一句「拍什么/怎么拍/注意事项」提示。
    映射顺序固定 删→换→评→亮：删句最先亮牌，换稿改拍什么，评语定怎么拍，亮标强调。"""
    if not view["marks"]:
        base = f"拍什么：口播「{view['voice']}」"
        if view["visual"]:
            base += f"；画面：{view['visual']}"
        return base
    parts = []
    for m in sorted(view["marks"],
                    key=lambda m: ("删换评亮".index(m["type"]), m["ann_id"])):
        t, val = m["type"], m["value"]
        if t == "删":
            parts.append("已删不拍")
        elif t == "换":
            parts.append(f"拍什么（换稿）：{val or '（批注未写新文案）'}")
        elif t == "评":
            parts.append(f"怎么拍：{val or '（评语未写内容）'}")
        elif t == "亮":
            parts.append(f"重点句：画面给足强调（{val}）" if val
                         else "重点句：画面给足强调")
    return "；".join(parts)


def build_row_views(episode):
    """script.rows + annotations → 逐句呈现批注视图。返回 (views, unanchored)。

    ── 呈现批注语义映射表（episode 批注 body.type → shoot 链路呈现批注语义）──
    episode 的批注是稿子审阅四件套（删/换/评/亮，W3C Web Annotation 形状）；
    shoot 链路要的是每句「拍什么 / 怎么拍 / 注意事项」。映射：

      删 → 注意事项「已删不拍」：该句口播已删，不需要素材——缺拍/缺口排除，
           剪辑交接归「已删不拍」段；已回收的素材在报告里标注请人工确认去留。
      换 → 拍什么（换稿）：body.value 是替换后的口播/文案，按新内容重拍该句画面。
      评 → 怎么拍：body.value 是导演评语/执行意见，即拍摄注意事项
           （对位 shoot 旧链路 kind=manual 的 shoot_hint）。
      亮 → 拍什么（强调）：高亮重点句，画面给足给强（重点呈现优先保质量）。
      无批注 → 拍什么（默认）：该句 voice/visual（口播/画面列）是拍摄内容基本盘。

    resolved：该句全部批注 resolved=true → 已消化；有未消化批注 → 剪辑说明
    标「未消化 N 条」供 cut/拍摄参考（无批注的句不标批注状态）。

    视图条目形状（shoot 自有语义，非 draft 格式）：
      {id: Rxx, line: 句号(1 起), section, voice, visual,
       marks: [{ann_id, type, value, resolved, creator, hit}],   # hit=锚定方式
       shoot: 合成后的拍什么/怎么拍/注意事项一句话,
       skip: 是否删句（type=删 在场即 True）, resolved: 是否全部批注已消化}
    """
    rows = (episode.get("script") or {}).get("rows") or []
    arts = artifacts_by_id(episode)
    views = []
    for idx, r in enumerate(rows):
        views.append({"id": str(r.get("no", "")), "line": idx + 1,
                      "section": str(r.get("section", "") or ""),
                      "voice": str(r.get("voice", "") or ""),
                      "visual": str(r.get("visual", "") or ""),
                      "marks": [], "shoot": "", "skip": False,
                      "resolved": True})
    unanchored = []
    for a in episode.get("annotations") or []:
        rxx, hit = anchor_annotation(a, rows, arts)
        body = a.get("body") or {}
        if rxx is None:
            unanchored.append({
                "ann_id": str(a.get("id", "")),
                "artifact_id": str((a.get("target") or {}).get("artifactId", "") or ""),
                "type": str(body.get("type", "") or ""),
                "value": str(body.get("value", "") or ""),
                "reason": hit})
            continue
        view = next(v for v in views if v["id"] == rxx)
        view["marks"].append({
            "ann_id": str(a.get("id", "")),
            "type": str(body.get("type", "")),
            "value": str(body.get("value", "") or ""),
            "resolved": a.get("resolved") is True,
            "creator": str(body.get("creator", "") or ""),
            "hit": hit})
    for v in views:
        v["shoot"] = _compose_shoot(v)
        v["skip"] = any(m["type"] == "删" for m in v["marks"])
        v["resolved"] = (not v["marks"]) or all(m["resolved"] for m in v["marks"])
    return views, unanchored


# ---------------------------------------------------------------- shoot 工作态（.studio/shoot.json）


def shoot_state_path(root):
    """工作态路径：<项目根>/.studio/shoot.json（与 episode 同侧）。"""
    return Path(root) / ".studio" / "shoot.json"


def default_shoot_state():
    """shoot 自有工作态骨架：五节沿用 shoot 链路词汇——
      footage（素材表：候选/选用+挂接段 id）、editNotes（剪辑批注：截哪段/接哪）、
      tasks（补制任务）、cutQueue（待剪队列）、deliverables（成果登记）。
    批注与定稿指纹不在这里：episode 是唯一真源（S11/M4）。"""
    return {"version": SHOOT_STATE_VERSION, "footage": [], "editNotes": [],
            "tasks": [], "cutQueue": [], "deliverables": []}


def load_shoot_state(root):
    """读 shoot 工作态；不存在 → 默认骨架。放错文件（draft 时代旁车混入）→
    ValueError 拒收——零兼容层，不做格式翻译。"""
    p = shoot_state_path(root)
    if not p.is_file():
        return default_shoot_state()
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise ValueError(f"shoot 工作态 JSON 解析失败（{p.name}）：{e}") from e
    if not isinstance(data, dict):
        raise ValueError(f"shoot 工作态应是 JSON 对象（{p}）")
    draft_marks = sorted(k for k in ("source_sha256", "annotations", "locked", "plan")
                         if k in data)
    if draft_marks:
        raise ValueError(
            f"{p} 是 draft 时代的旁车格式（含 {'、'.join(draft_marks)}）——"
            "S11/M4 起旁车退役、episode 是唯一真源（零兼容层，不做格式翻译）；"
            "shoot 工作态只存 footage/editNotes/tasks/cutQueue/deliverables 五节")
    if data.get("version") != SHOOT_STATE_VERSION:
        raise ValueError(f"shoot 工作态 version 必须是 {SHOOT_STATE_VERSION}，"
                         f"得到 {data.get('version')!r}")
    for k in ("footage", "editNotes", "tasks", "cutQueue", "deliverables"):
        data.setdefault(k, [])
    return data


def write_shoot_state(root, state):
    """原子写工作态（tmp + os.replace，写一半崩了不毁文件）。"""
    write_json_atomic(shoot_state_path(root), state)


# ---------------------------------------------------------------- 旧链路共用基础设施（退役中，S10 收官批摘除）
# find_sidecar 与 ffmpeg 探测家族原本只服务素材回收/剪辑交接自身；S11/M4 起这两个
# CLI 已改读 episode（上方），不再走旁车路径。find_sidecar 保留只为尚未迁移的
# 面板链路脚本（shoot_server / 剪映草稿 / 粗拼小样 / 剪辑加工 / 读回草稿）继续
# 可用——它们的退役迁移归 S10 收官批，本模块不为其做任何 episode→旁车翻译。


def find_sidecar(root, md_hint=""):
    """定位 draft 时代旁车 <定稿md同名>.shoot.json（仅旧面板链路脚本在用）。
    优先级：--md 指定 > 项目根顶层唯一的 *.shoot.json > 递归找到的唯一一个。
    找到多个 → 抛 ValueError 列出清单让用户用 --md 消歧。
    返回 (md_path, sidecar_path)，均为 Path；找不到抛 ValueError。
    """
    root = Path(root)
    if md_hint:
        md = Path(md_hint)
        if not md.is_absolute():
            md = root / md
        if not md.is_file():
            raise ValueError(f"--md 指定的定稿不存在: {md}")
        side = Path(str(md) + ".shoot.json")
        if not side.is_file():
            raise ValueError(f"定稿旁车不存在: {side}")
        return md, side

    tops = sorted(root.glob("*.shoot.json"))
    if len(tops) == 1:
        side = tops[0]
        return Path(str(side)[: -len(".shoot.json")]), side
    if len(tops) > 1:
        raise ValueError(
            "项目根顶层有多份 shoot.json 旁车，用 --md 指定定稿消歧:\n  "
            + "\n  ".join(str(p) for p in tops))

    # 顶层没有 → 递归找（跳隐藏目录），找到唯一才认
    deep = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames
                       if not d.startswith(".") and d not in SKIP_DIRS]
        for name in filenames:
            if name.endswith(".shoot.json"):
                deep.append(Path(dirpath) / name)
    if not deep:
        raise ValueError(f"项目根下找不到 *.shoot.json 旁车: {root}")
    if len(deep) > 1:
        raise ValueError(
            "找到多份 shoot.json 旁车，用 --md 指定定稿消歧:\n  "
            + "\n  ".join(str(p) for p in sorted(deep)))
    side = deep[0]
    return Path(str(side)[: -len(".shoot.json")]), side


# ---------------------------------------------------------------- 通用小件（指纹 / 原子写 / 编号）


def sha256_file(path):
    """文件字节级 sha256（hex）——逐字稿 md 指纹核对用。"""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def write_json_atomic(path, obj):
    """原子写 JSON：tmp + os.replace，避免写一半崩掉毁文件。"""
    tmp = str(path) + ".tmp"
    with open(tmp, "wb") as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8"))
    os.replace(tmp, str(path))


def next_footage_id(state):
    """下一个 footage 条目 id（f01、f02…；已占用的编号往后顺延）。"""
    mx = 0
    for f in state.get("footage", []):
        m = re.fullmatch(r"f(\d+)", str(f.get("id", "")))
        if m:
            mx = max(mx, int(m.group(1)))
    return "f%02d" % (mx + 1)


# ---------------------------------------------------------------- 扫描


def scan_footage(root, footage_dir=""):
    """扫描素材文件，返回相对项目根的 posix 路径列表（排序稳定）。
    footage_dir 为空扫整个项目根；给相对目录则只扫它（目录不存在抛 ValueError）。
    """
    root = Path(root).resolve()
    base = (root / footage_dir) if footage_dir else root
    if not base.is_dir():
        raise ValueError(f"素材目录不存在: {base}")
    if root not in base.resolve().parents and base.resolve() != root:
        raise ValueError(f"素材目录必须落在项目根内: {base}")
    out = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames
                       if not d.startswith(".") and d not in SKIP_DIRS]
        for name in filenames:
            if Path(name).suffix.lower() in FOOTAGE_EXTS:
                rel = (Path(dirpath) / name).relative_to(root)
                out.append(rel.as_posix())  # 工作态里一律 posix 分隔，跨 agent 可读
    out.sort()
    return out


def reconcile(state, files, rxx_ids):
    """把扫描结果挂进 state["footage"]（就地修改）。
    rxx_ids = episode script.rows 的段 id（Rxx，呈现批注视图顺序）——文件名 Rxx
    约定匹配的匹配池（这是文件名约定，不是 draft 格式）。
    幂等：同相对路径已存在的条目跳过（大小写按平台：Windows 不分大小写）。
    只挂「文件名命中 Rxx」的文件；未匹配的进报告，不进 footage。
    返回 (新增条目列表, 跳过数, 未匹配相对路径列表)。
    """
    footage = state.setdefault("footage", [])
    seen = set()
    for f in footage:
        key = str(f.get("file", ""))
        seen.add(key.casefold() if os.name == "nt" else key)
    added, skipped, unmatched = [], 0, []
    for rel in files:  # files 已排序 → 新条目顺序稳定
        key = rel.casefold() if os.name == "nt" else rel
        if key in seen:
            skipped += 1
            continue
        hits = match_file_to_anns(Path(rel).name, rxx_ids)
        if not hits:
            unmatched.append(rel)  # 未匹配：不挂接，留给报告
            continue
        entry = {"id": next_footage_id({"footage": footage + added}),
                 "file": rel, "ann_ids": hits,
                 "state": "candidate", "match": "filename", "note": ""}
        footage.append(entry)
        added.append(entry)
        seen.add(key)
    return added, skipped, unmatched


# ---------------------------------------------------------------- 时长探测
# ffprobe 可得则用 ffprobe；否则退回解析 `ffmpeg -i` 的 stderr（imageio_ffmpeg
# 自带的二进制只有 ffmpeg 没有 ffprobe——剪辑机器常见配置，见 silence_trim.py）。


def parse_ffmpeg_duration(stderr_text):
    """从 `ffmpeg -i` 输出里抠 Duration: HH:MM:SS.ms → 秒（float）；解析失败 None。"""
    m = re.search(r"Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)", stderr_text)
    if not m:
        return None
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


_PROBE_BIN = None  # (ffprobe路径 或 None, ffmpeg路径 或 None)，进程内只发现一次

# 无窗口父进程（pythonw 常驻服务）派生控制台子程序（ffmpeg/ffprobe）时，Windows 会
# 给每次调用发一个新控制台窗口——面板一刷新就闪一排黑框。CREATE_NO_WINDOW 压掉。
_CREATE_NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def _discover_probe_bins():
    global _PROBE_BIN
    if _PROBE_BIN is not None:
        return _PROBE_BIN
    ffprobe = shutil.which("ffprobe")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        try:  # imageio_ffmpeg 兜底（与 cut/scripts/silence_trim.py 同模式）
            import imageio_ffmpeg
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:  # noqa: BLE001 —— 没装也行，时长列留空而已
            ffmpeg = None
    if not ffprobe and ffmpeg:
        cand = Path(ffmpeg).with_name(
            "ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.is_file():
            ffprobe = str(cand)
    _PROBE_BIN = (ffprobe, ffmpeg)
    return _PROBE_BIN


def probe_duration(path):
    """视频时长（秒）；图片/探测失败/无 ffmpeg 返回 None。外部二进制只经 subprocess。"""
    ffprobe, ffmpeg = _discover_probe_bins()
    if not (ffprobe or ffmpeg):
        return None
    try:
        if ffprobe:
            p = subprocess.run(
                [ffprobe, "-v", "error", "-show_entries", "format=duration",
                 "-of", "default=nw=1:nk=1", str(path)],
                capture_output=True, text=True, encoding="utf-8",
                errors="replace", timeout=15,
                creationflags=_CREATE_NO_WINDOW)
            if p.returncode == 0:
                try:
                    return float(p.stdout.strip())
                except ValueError:
                    return None
            return None
        p = subprocess.run([ffmpeg, "-i", str(path)], capture_output=True,
                           text=True, encoding="utf-8", errors="replace",
                           timeout=15, creationflags=_CREATE_NO_WINDOW)
        return parse_ffmpeg_duration(p.stderr)
    except Exception:  # noqa: BLE001 —— 时长是锦上添花，任何失败都静默降级
        return None


def has_audio(path):
    """素材有没有音轨（ffprobe 优先，退回解析 `ffmpeg -i` stderr 的 Audio: 行）。
    二进制都探测不到 → False（按无声处理——调用方据此保输出流结构一致）。"""
    ffprobe, ffmpeg = _discover_probe_bins()
    try:
        if ffprobe:
            p = subprocess.run(
                [ffprobe, "-v", "error", "-select_streams", "a",
                 "-show_entries", "stream=index", "-of", "csv=p=0", str(path)],
                capture_output=True, text=True, encoding="utf-8",
                errors="replace", timeout=30,
                creationflags=_CREATE_NO_WINDOW)
            return bool(p.stdout.strip())
        if ffmpeg:
            p = subprocess.run([ffmpeg, "-hide_banner", "-i", str(path)],
                               capture_output=True, text=True, encoding="utf-8",
                               errors="replace", timeout=30,
                               creationflags=_CREATE_NO_WINDOW)
            return "Audio:" in p.stderr
    except Exception:  # noqa: BLE001 —— 探测失败按无声，调用方不该因此崩
        pass
    return False


# ---------------------------------------------------------------- 报告


def fmt_size(n):
    if n >= 1 << 20:
        return f"{n / (1 << 20):.1f} MB"
    if n >= 1 << 10:
        return f"{n / (1 << 10):.1f} KB"
    return f"{n} B"


def build_report(root, episode, views, unanchored, files, added, skipped,
                 unmatched, fingerprint="ok", dry_run=False):
    """Markdown 回收报告：episode 头（一期/定稿指纹/定稿产物谱系最新版）
    + 已挂接（删句标注）+ 未匹配素材表（建议列留给 AI 填）+ 未锚定批注清单。"""
    skip_ids = {v["id"] for v in views if v["skip"]}
    lines = []
    lines.append("# 素材回收报告")
    lines.append("")
    lines.append(f"- 项目根：`{Path(root).resolve()}`")
    lines.append(f"- 一期：{episode.get('title', '')}"
                 f"（episode rev {episode.get('rev', '?')}）"
                 "——数据源 episode 原生（S11/M4 起，不再读 draft 旁车）")
    script = episode.get("script") or {}
    lines.append(f"- 定稿：逐字稿 `{script.get('mdPath', '')}`（指纹"
                 f"{'一致' if fingerprint == 'ok' else '未核对'}）")
    tips = latest_transcripts(episode)
    if tips:
        shown = "、".join(f"`{a.get('title', '')}（{a.get('rel', '')}）`"
                          for a in tips[:3])
        more = f" 等 {len(tips)} 条" if len(tips) > 3 else ""
        lines.append(f"- 定稿产物谱系最新版：{shown}{more}")
    lines.append(f"- 时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}"
                 + ("（--dry-run 预览，未写任何文件）" if dry_run else ""))
    lines.append(f"- 汇总：素材 {len(files)} 个"
                 f"（新挂接 {len(added)} · 已存在跳过 {skipped}"
                 f" · 未匹配 {len(unmatched)}）；呈现批注"
                 f" {len(episode.get('annotations') or [])} 条"
                 f"（未锚定 {len(unanchored)}）")
    lines.append("")
    if added:
        lines.append("## 本次已挂接（文件名精确匹配 → Rxx 段）")
        lines.append("")
        lines.append("| 段 | 素材 | 匹配 |")
        lines.append("| --- | --- | --- |")
        for e in added:
            cell = "、".join(e["ann_ids"])
            if any(x in skip_ids for x in e["ann_ids"]):
                cell += " ⚠含已删句——素材去留请人工确认"
            lines.append(f"| {cell} | `{e['file']}` | {e['match']} |")
        lines.append("")
    if unmatched:
        lines.append("## 未匹配素材（「建议」列留给 AI 填：抽帧看画面/读 transcripts"
                     "对口播后写 `建议文件名→Rxx，ai:置信度`）")
        lines.append("")
        lines.append("| 素材 | 大小 | 时长 | 建议 |")
        lines.append("| --- | --- | --- | --- |")
        for rel in unmatched:
            fp = Path(root) / rel
            try:
                size = fmt_size(fp.stat().st_size)
            except OSError:
                size = "-"
            dur = "-"
            if Path(rel).suffix.lower() in VIDEO_EXTS:
                secs = probe_duration(fp)
                if secs is not None:
                    dur = f"{secs:.1f}s"
            lines.append(f"| `{rel}` | {size} | {dur} |  |")
        lines.append("")
    else:
        lines.append("## 未匹配素材")
        lines.append("")
        lines.append("（无——所有素材都按文件名挂上了 Rxx 段）")
        lines.append("")
    lines.append("## 未锚定批注")
    lines.append("")
    if unanchored:
        lines.append("（以下批注锚不上任何 Rxx 段——句号越界或挂在非逐字稿产物上，"
                     "请在 DSH 画布核对批注目标后重跑）")
        lines.append("")
        lines.append("| 批注 | 挂在 | 类型 | 内容 | 原因 |")
        lines.append("| --- | --- | --- | --- | --- |")
        for u in unanchored:
            lines.append(f"| {u['ann_id']} | {u['artifact_id'] or '逐字稿'} "
                         f"| {u['type']} | {u['value'] or '（无内容）'} "
                         f"| {u['reason']} |")
        lines.append("")
    else:
        lines.append("（无——呈现批注全部锚定到 Rxx 段）")
        lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------- 入口


def run(root, footage_dir="", dry_run=False, episode_hint="", out=sys.stdout):
    """跑一遍回收匹配。返回退出码（0 成功 / 1 失败）。"""
    root = Path(root)
    if not root.is_dir():
        print(f"[素材回收] 项目根不存在: {root}", file=sys.stderr)
        return 1
    try:
        episode, ep_path = load_episode(root, episode_hint)
        fingerprint = check_script_fingerprint(root, episode, dry_run=dry_run,
                                               out=out)
        views, unanchored = build_row_views(episode)
        files = scan_footage(root, footage_dir)
        state = load_shoot_state(root)
    except ValueError as e:
        print(f"[素材回收] {e}", file=sys.stderr)
        return 1
    rxx_ids = [v["id"] for v in views]
    added, skipped, unmatched = reconcile(state, files, rxx_ids)

    report = build_report(root, episode, views, unanchored, files, added,
                          skipped, unmatched, fingerprint, dry_run)

    print(f"[素材回收] episode: {ep_path}", file=out)
    print(f"[素材回收] 扫描素材 {len(files)} 个"
          f"（目录: {footage_dir or '整个项目根'}）"
          f"→ 新挂接 {len(added)} · 跳过 {skipped} · 未匹配 {len(unmatched)}",
          file=out)

    if dry_run:
        print(report, file=out)
        print("[素材回收] --dry-run 结束（未写任何文件）", file=out)
        return 0

    if added:
        write_shoot_state(root, state)
        print(f"[素材回收] 工作态: {shoot_state_path(root)}"
              f"（+{len(added)} 条 footage）", file=out)
    report_path = root / REPORT_NAME
    with open(report_path, "wb") as f:
        f.write(report.encode("utf-8"))
    print(f"[素材回收] 报告: {report_path}", file=out)
    return 0


def main(argv=None):
    if os.name == "nt":
        try:  # Windows 控制台中文不炸
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stderr.reconfigure(encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass
    ap = argparse.ArgumentParser(
        description="拍摄素材回收匹配器（文件名 Rxx 约定 → episode 呈现批注 → 工作态 footage）")
    ap.add_argument("项目根", help="一期工作目录（含 .studio/episode.json）")
    ap.add_argument("--footage-dir", default="",
                    help="只扫这个相对目录（缺省扫整个项目根）")
    ap.add_argument("--dry-run", action="store_true",
                    help="只打印报告，不写工作态、不落报告文件")
    ap.add_argument("--episode", default="",
                    help="多个一期时指定期目录或 episode.json 消歧")
    args = ap.parse_args(argv)
    return run(args.项目根, args.footage_dir, args.dry_run, args.episode)


if __name__ == "__main__":
    sys.exit(main())
