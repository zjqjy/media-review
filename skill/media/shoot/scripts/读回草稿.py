#!/usr/bin/env python3
"""读回草稿.py — 剪映删减结构按源路径拼回暂存区（S5 三区闭环的回程轨）

闭环里的位置：🎬生成剪映草稿（成果区按 R 序）→ 用户在剪映里删掉不好的地方 →
跑本脚本（面板「📖读回草稿」）→ 每 R 的幸存段拼回 `{R}_成品段_读回N.mp4` 挂进
**暂存区**（zone=staged，agent 白名单外的主控侧工具）→ 用户回面板继续加工/认可
→ 重新生成草稿。认可→草稿→读回→再认可，循环到满意。

识别点约定（用户原话：「注意约定好识别点，识别的点不要让我删除了」）：
  识别**只靠源文件路径**——剪映每段都记着素材绝对路径，我们的成品段叫
  `R01_成品段.mp4`、口播段叫 `R01_开头冷开场_v2.mp4`，天然带 R 前缀。
  路径是隐形识别点，用户删段/掐段/删标签都碰不断它；草稿里的 Rxx 文字标签
  是纯导航，删了不疼。映射三级：
    ① 成果登记表精确匹配（approved 各 ann 的 file，含读回产物自身）
    ② 项目根内且文件名以已知 ann id 开头 → 兜底归该 R（覆盖暂存中的读回产物）
    ③ 其余 = 外来素材（用户在剪映里自己加的料）——只报告，不回收

解析口径（pyJianYingDraft / 剪映 draft_content.json）：
  - 只看 type=video 轨的 segments，按 target_timerange.start 排序（时间轴序）；
  - 每段经 materials.videos[id].path 拿源路径，source_timerange 给幸存的
    (起点μs, 时长μs)——用户在剪映分割后删中段，一段会碎成多段，正好逐段回收；
  - text 轨（Rxx 标签/用户字幕）整个忽略；
  - **剪映 6+ 加密草稿**（用户在剪映里保存后 draft_content.json 变密文）：
    调剪映自带的 videoeditor.dll 解密（ctypes + 隔离子进程，ABI 不匹配只会崩
    子进程不崩服务；逆向口径来自 aoguai/pyJianYingDraft 与 jy-draftc）。
    DLL 定位：环境变量 JY_INSTALL_DIR > 脚本旁 config.env > 本机常见安装位
    （%LOCALAPPDATA%\\JianyingPro\\Apps\\版本新者优先 > Program Files 扫尾）。

拼回策略：每 chunk 从源文件 -ss/-t 抽段并归一化（720p/30fps/H.264+AAC，无音轨
补静音），concat demuxer -c copy 拼装——口径与粗拼小样同源。单 chunk 且基本
覆盖全片（≥99%）判「未动」，不重渲不挂回（草稿里没删东西就别制造版本噪音）。
产出文件名带「读回N」递增，绝不覆盖盘上已有文件（原成品段可能正被草稿引用）。

用法：
    python 读回草稿.py <项目根> [--md 定稿md] [--draft 草稿目录]
                       [--draft-folder 剪映草稿根] [--no-mount] [--dry-run]
    --draft 缺省自动找：扫草稿根下引用了本项目素材的 draft_content.json，
    取 mtime 最新的一份（多个项目共用一个草稿根也不串）。
"""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import find_sidecar, has_audio, probe_duration  # noqa: E402
from 粗拼小样 import (  # noqa: E402 —— 渲染/挂回家底复用
    _ffmpeg_or_die, _run, build_concat_list, mount,
)

KEEP_RATIO = 0.99     # 单 chunk 覆盖源片 ≥99% 判「未动」
OUT_SUFFIX = "读回"   # 产出文件名中缀：R01_成品段_读回1.mp4

# —— 剪映 6+ 加密草稿：videoeditor.dll 的 C++ 修饰导出名（逆向自 lvve.EncryptUtils，
#    口径同 aoguai/pyJianYingDraft/draft_crypto.py 与 jy-draftc）——
_DEC_SYMBOL = ("?decrypt@EncryptUtils@lvve@@QEAA?AV?$basic_string@DU?$char_traits@D@std@@"
               "V?$allocator@D@2@@std@@AEBV34@0AEA_N@Z")
_DLL_CACHE = {"dir": None}   # 解析成功过一次就记，不再每次扫盘


# ---------------------------------------------------------------- 剪映加密草稿解密

def _dll_candidates():
    """videoeditor.dll 定位（顺序）：JY_INSTALL_DIR > 脚本旁 config.env >
    %LOCALAPPDATA%\\JianyingPro\\Apps\\*（版本号新者优先）> Program Files 扫尾。
    实锤：版本号新的 DLL 不一定能解（11.7.0 空输出、11.4.2 稳定）——成功过的
    目录记在 _DLL_CACHE 置顶，但保留全部候选，成功者失灵还能换人。
    返回目录清单（每个目录里应有 videoeditor.dll）。"""
    out = []

    def ok(d):
        return d.is_dir() and (d / "videoeditor.dll").is_file()

    env = os.environ.get("JY_INSTALL_DIR")
    if env and ok(Path(env)):
        out.append(Path(env))
    cfg = Path(__file__).resolve().parent / "config.env"
    if cfg.is_file():
        try:
            for line in cfg.read_text(encoding="utf-8-sig").splitlines():
                if "=" in line and line.split("=", 1)[0].strip() == "JY_INSTALL_DIR":
                    v = Path(line.split("=", 1)[1].strip().strip('"').strip("'"))
                    if ok(v):
                        out.append(v)
        except OSError:
            pass
    local = os.environ.get("LOCALAPPDATA")
    if local:
        apps = Path(local) / "JianyingPro" / "Apps"
        if apps.is_dir():
            vers = [d for d in apps.iterdir() if ok(d)]
            vers.sort(key=lambda d: [int(x) if x.isdigit() else -1
                                     for x in d.name.split(".")], reverse=True)
            out += vers
    for base in (r"C:\Program Files", r"C:\Program Files (x86)"):
        b = Path(base)
        if b.is_dir():
            for d in list(b.glob("*ianying*")) + list(b.glob("*剪映*")):
                if ok(d):
                    out.append(d)
    # 去重 + 成功者置顶（缓存记的是字符串路径）
    seen, dedup = set(), []
    for d in out:
        k = str(d)
        if k not in seen:
            seen.add(k)
            dedup.append(d)
    good = _DLL_CACHE.get("dir")
    if good and good in seen:
        dedup.remove(Path(good))
        dedup.insert(0, Path(good))
    return dedup


def _dec_child(dll_dir, in_path, out_path):
    """子进程入口：加载 videoeditor.dll 解密 in→out。

    ⚠ 只许在隔离子进程跑——C++ ABI 不匹配可能直接崩掉当前 Python 进程；
    主流程经 --dec-dll 分支调这里，崩了只损失子进程（口径同 draft_crypto.py）。"""
    import ctypes

    class _Data(ctypes.Union):
        _fields_ = [("small", ctypes.c_char * 16), ("ptr", ctypes.c_void_p)]

    class _Str(ctypes.Structure):
        _fields_ = [("data", _Data), ("size", ctypes.c_ulonglong),
                    ("capacity", ctypes.c_ulonglong)]

    def mk_arg(data):
        """bytes → MSVC std::string 布局参数（长串缓冲由调用方持有）"""
        keep = None
        s = _Str()
        s.size = len(data)
        if len(data) < 16:
            s.capacity = 15
            ctypes.memset(ctypes.addressof(s.data), 0, 16)
            if data:
                ctypes.memmove(ctypes.addressof(s.data), data, len(data))
        else:
            keep = ctypes.create_string_buffer(data)
            s.capacity = len(data)
            s.data.ptr = ctypes.cast(keep, ctypes.c_void_p).value
        return s, keep

    def take(s):
        size = int(s.size)
        if size > (1 << 32):
            raise RuntimeError(f"unexpected string size: {size}")
        if s.capacity < 16:
            return ctypes.string_at(ctypes.addressof(s.data), size)
        if not s.data.ptr:
            raise RuntimeError("heap pointer is null")
        return ctypes.string_at(s.data.ptr, size)

    dll_dir = str(dll_dir)
    flags = (0x100 | 0x200 | 0x400 | 0x800)  # LOAD_LIBRARY_SEARCH_*
    old_path = os.environ.get("PATH", "")
    old_cwd = os.getcwd()
    cookie = None
    if hasattr(os, "add_dll_directory"):
        cookie = os.add_dll_directory(dll_dir)
    os.environ["PATH"] = f"{dll_dir}{os.pathsep}{old_path}"
    try:
        os.chdir(dll_dir)   # dll 的依赖也在这目录，cwd 对齐最稳
        dll = ctypes.WinDLL(os.path.join(dll_dir, "videoeditor.dll"),
                            winmode=flags, use_last_error=True)
    finally:
        os.chdir(old_cwd)
        os.environ["PATH"] = old_path
    proto = ctypes.WINFUNCTYPE(
        ctypes.POINTER(_Str), ctypes.c_void_p, ctypes.POINTER(_Str),
        ctypes.POINTER(_Str), ctypes.POINTER(_Str),
        ctypes.POINTER(ctypes.c_bool))
    dec = proto(ctypes.cast(dll[_DEC_SYMBOL], ctypes.c_void_p).value)
    data = Path(in_path).read_bytes()
    ins, keep1 = mk_arg(data)
    prm, keep2 = mk_arg(b"{}")          # 剪映解密第二参：空 JSON 配置串
    out = _Str()
    ok = ctypes.c_bool(False)
    dec(None, ctypes.byref(out), ctypes.byref(ins), ctypes.byref(prm), ctypes.byref(ok))
    res = take(out)
    if not ok.value or not res:
        raise RuntimeError(f"decrypt failed: ok={ok.value}, len={len(res)}")
    Path(out_path).write_bytes(res)


def _decrypt_via_dll(data, hint):
    """密文 bytes → 明文 bytes（隔离子进程调 DLL）。找不到 DLL / 全部失败抛人话。"""
    dirs = _dll_candidates()
    if not dirs:
        raise RuntimeError(
            "这份草稿被剪映 6+ 加密了（读回要解密），但本机没找到剪映安装目录的 "
            "videoeditor.dll——标准安装的剪映直接重试即可；绿色版/自定目录请设"
            "环境变量 JY_INSTALL_DIR=剪映目录，或在脚本旁写 config.env"
            "（一行：JY_INSTALL_DIR=<剪映目录>）")
    import tempfile
    last = ""
    with tempfile.TemporaryDirectory(prefix="读回解密_") as td:
        fin, fout = Path(td) / "in.bin", Path(td) / "out.bin"
        fin.write_bytes(data)
        for d in dirs[:3]:
            cmd = [sys.executable, os.path.abspath(__file__), "--dec-dll",
                   str(fin), str(fout), "--jy-dir", str(d)]
            try:
                from 素材回收 import _CREATE_NO_WINDOW
                p = subprocess.run(cmd, capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", timeout=120,
                                   creationflags=_CREATE_NO_WINDOW)
            except Exception as e:  # noqa: BLE001 —— 子进程崩/超时都记下换下一个
                last = f"{type(e).__name__}: {e}"
                continue
            if p.returncode == 0 and fout.is_file() and fout.read_bytes()[:1] == b"{":
                _DLL_CACHE["dir"] = str(d)   # 能用的 DLL 置顶，下次首发命中
                return fout.read_bytes()
            last = (p.stderr or "").strip().splitlines()[-3:] or [f"exit {p.returncode}"]
            last = " ｜ ".join(last)
    raise RuntimeError(
        f"剪映草稿解密失败（试了 {len(dirs[:3])} 个 videoeditor.dll 都不行）：{last}"
        f"——{hint}；可换装官方标准版剪映后重试")


def _load_draft_json(f):
    """draft_content.json → dict：明文直解；剪映 6+ 密文走 DLL 解密再解。"""
    raw = Path(f).read_bytes()
    try:
        return json.loads(raw.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError):
        pass
    # 不是明文（或带 BOM 也解不动）——判一下是不是二进制密文再走解密
    head = raw[:8]
    looks_text = all(9 <= b < 127 for b in head) and head.lstrip()[:1] in (b"{", b"[")
    if looks_text:
        raise RuntimeError(f"草稿 JSON 解析失败（可能是损坏的明文）：{f}")
    hint = f"草稿：{f}"
    plain = _decrypt_via_dll(raw, hint)
    try:
        return json.loads(plain.decode("utf-8-sig"))
    except (ValueError, UnicodeDecodeError) as e:
        raise RuntimeError(f"解密后的草稿仍不是合法 JSON：{f}（{e}）")


# ---------------------------------------------------------------- 解析（纯函数）

def parse_draft(draft_dir):
    """draft_content.json → 时间轴序 video 段清单。

    返回 [{path, t_start, src_start, dur}]（μs；target 排序、source 给幸存范围）。
    明文直解；剪映 6+ 密文自动走 videoeditor.dll 解密（找不到 DLL 给人话）。
    结构不符/缺文件抛 RuntimeError（人话）。
    """
    f = Path(draft_dir) / "draft_content.json"
    if not f.is_file():
        raise RuntimeError(f"草稿目录里没有 draft_content.json：{draft_dir}")
    content = _load_draft_json(f)
    if not isinstance(content, dict):
        raise RuntimeError(f"草稿结构不对（顶层不是对象）：{f}")
    mats = {}
    for v in (content.get("materials") or {}).get("videos") or []:
        if isinstance(v, dict) and v.get("id") is not None and v.get("path"):
            mats[str(v["id"])] = str(v["path"])
    segs = []
    for tr in content.get("tracks") or []:
        if not isinstance(tr, dict) or str(tr.get("type", "")) != "video":
            continue  # text 轨（Rxx 标签/字幕）整个忽略
        for seg in tr.get("segments") or []:
            if not isinstance(seg, dict):
                continue
            path = mats.get(str(seg.get("material_id", "")))
            tgt = seg.get("target_timerange") or {}
            # 剪映对零值键直接省略：target.start=0（时间轴第一段）连 start 键都没有
            # ——不能当坏段跳过（真机实锤：首段整段被吞，R01 凭空"被删"）
            if not path or not isinstance(tgt, dict):
                continue
            src = seg.get("source_timerange") if isinstance(
                seg.get("source_timerange"), dict) else {}
            # 源起点=0 时同样没有 start 键——缺省必须是 0，不能拿 target start 顶
            # （那是时间轴位置，真机实锤：串成链还越过源末尾）
            segs.append({
                "path": path,
                "t_start": int(tgt.get("start", 0)),
                "src_start": int(src.get("start", 0)),
                "dur": int(src.get("duration", tgt.get("duration", 0))),
            })
    segs.sort(key=lambda s: s["t_start"])
    return segs


def map_to_anns(segs, state, project_root):
    """段清单按识别点归到批注 → (by_ann, foreign, missing)。

    by_ann  = {ann_id: [(src_path, src_start_us, dur_us), …]} 时间轴序
    foreign = [源路径]（外来素材：不在项目根或对不上任何 ann）
    missing = [(源路径, ann_id)]（登记里的成果文件在盘上没了）
    """
    root = Path(project_root).resolve()
    ann_ids = sorted({str(a.get("id")) for a in state.get("annotations", [])
                      if isinstance(a, dict) and a.get("id")}, key=len,
                     reverse=True)  # 长 id 优先前缀匹配（R01 vs R011）
    registry = {}  # posix 小写绝对路径 -> ann_id（approved 成果 + 盘上存在性后验）
    for d in state.get("deliverables", []):
        if not isinstance(d, dict) or d.get("zone") != "approved":
            continue
        p = (root / str(d.get("file", "")))
        registry[str(p).replace("\\", "/").lower()] = str(d.get("ann_id", ""))

    def classify(path):
        """→ (ann_id 或 None, 盘上是否存在)"""
        p = Path(path)
        if not p.is_absolute():
            p = root / p
        exists = p.is_file()
        key = str(p).replace("\\", "/").lower()
        if key in registry:
            return registry[key], exists
        try:
            under_root = p.resolve().is_relative_to(root)
        except (OSError, ValueError):
            under_root = str(p).lower().startswith(str(root).replace("\\", "/").lower())
        if under_root:
            stem = p.stem
            for aid in ann_ids:
                if stem == aid or stem.startswith(aid + "_") or stem.startswith(aid):
                    return aid, exists  # R 前缀兜底：读回产物自身也认得
        return None, exists

    by_ann, foreign, missing = {}, [], []
    for s in segs:
        aid, exists = classify(s["path"])
        if aid is None:
            if s["path"] not in foreign:
                foreign.append(s["path"])
            continue
        if not exists:
            if (s["path"], aid) not in missing:
                missing.append((s["path"], aid))
            continue
        by_ann.setdefault(aid, []).append(
            (s["path"], s["src_start"], s["dur"]))
    return by_ann, foreign, missing


def plan_readback(by_ann, state, project_root):
    """决定每条 R 怎么处理 → (rebuild, untouched, deleted)（纯函数，测试直接调）。

    rebuild   = [{ann_id, src, chunks:[(start_us,dur_us)], kept_us, src_us}]——
                有删减要重拼的（chunks 时间轴序）
    untouched = [ann_id]——草稿里整段没动（单 chunk 覆盖 ≥99%），不制造版本
    deleted   = [ann_id]——approved 登记里有、草稿里一段都不剩（整段被删）
    """
    root = Path(project_root).resolve()
    approved = {}
    for d in state.get("deliverables", []):
        if isinstance(d, dict) and d.get("zone") == "approved":
            approved[str(d.get("ann_id", ""))] = root / str(d.get("file", ""))
    rebuild, untouched, deleted = [], [], []
    for aid, src in approved.items():
        chunks = by_ann.get(aid) or []
        # 只统计「源=这条 approved 文件」的 chunk（读回旧版本产物不算数）
        mine = [c for c in chunks
                if str(Path(c[0]).resolve()).replace("\\", "/").lower()
                == str(src.resolve()).replace("\\", "/").lower()]
        if not mine:
            deleted.append(aid)
            continue
        src_us = round((probe_duration(str(src)) or 0) * 1e6)
        kept_us = sum(c[2] for c in mine)
        if (len(mine) == 1 and mine[0][1] == 0
                and (not src_us or kept_us >= src_us * KEEP_RATIO)):
            # 单 chunk 从头拿满（≥99%）；源片探不出时长时同样按未动处理——
            # 用户没删东西就别制造版本（真删了会走 chunks>1 或 src_start>0）
            untouched.append(aid)
            continue
        rebuild.append({"ann_id": aid, "src": str(src),
                        "chunks": [(c[1], c[2]) for c in mine],
                        "kept_us": kept_us, "src_us": src_us})
    rebuild.sort(key=lambda r: r["ann_id"])
    return rebuild, untouched, deleted


# ---------------------------------------------------------------- 渲染

def _extract_clip(ffmpeg, src, start_us, dur_us, dst):
    """从源文件抽 [start, start+dur] 归一化成拼装口径（720p/30fps/H.264+AAC）。

    -ss 放输入侧（快）、-t 放**输出**侧（实锤：输入侧 -t 对 seek 后的抽段不生效，
    产物长度=原全长，见 tests/test_three_zone 真渲断言）；无音轨补静音。
    """
    audio = has_audio(src)
    cmd = ["-ss", f"{max(start_us, 0) / 1e6:.3f}", "-i", str(src)]
    if not audio:
        cmd += ["-f", "lavfi", "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000"]
    cmd += ["-map", "0:v:0", "-map", "0:a:0" if audio else "1:a",
            "-t", f"{max(dur_us, 1) / 1e6:.3f}", "-shortest",
            "-vf", "scale=-2:720", "-r", "30",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-ac", "2",
            "-flags", "+global_header", str(dst)]
    _run(ffmpeg, cmd)


def _next_out_path(src, ann_id):
    """读回产物路径：与源成品段同目录，{ann}_成品段_读回N.mp4 递增不覆盖。"""
    stem, ext = Path(src).stem, Path(src).suffix or ".mp4"
    base = re.sub(rf"{re.escape(OUT_SUFFIX)}\d+$", "", stem)  # 读回产物再读回：剥旧中缀
    d = Path(src).parent
    for n in range(1, 100):
        cand = d / f"{base}{OUT_SUFFIX}{n}{ext}"
        if not cand.exists():
            return cand
    raise RuntimeError(f"{ann_id} 读回文件名用尽（读回1..99 都在盘）——"
                       f"清理 {d} 下的旧读回产物再试")


def rebuild_ann(ffmpeg, item, project_root):
    """重拼一条 R → 结果 dict（产物落盘；mount 由调用方统一做）。"""
    ws_root = Path(project_root).resolve()
    out_abs = _next_out_path(item["src"], item["ann_id"])
    import shutil
    import tempfile
    ws = Path(tempfile.mkdtemp(prefix="读回草稿_"))
    try:
        mids = []
        for i, (s_us, d_us) in enumerate(item["chunks"]):
            mid = ws / f"{item['ann_id']}_{i:02d}.mp4"
            _extract_clip(ffmpeg, item["src"], s_us, d_us, mid)
            mids.append(mid)
        lst = ws / "concat.txt"
        lst.write_text(build_concat_list(mids), encoding="utf-8")
        _run(ffmpeg, ["-f", "concat", "-safe", "0", "-i", str(lst),
                      "-c", "copy", "-movflags", "+faststart", str(out_abs)])
    finally:
        shutil.rmtree(ws, ignore_errors=True)
    dur = probe_duration(str(out_abs))
    rel = out_abs.resolve().relative_to(ws_root).as_posix()
    return {"ann_id": item["ann_id"], "abs": str(out_abs), "rel": rel,
            "chunks_count": len(item["chunks"]),
            "kept_s": round(item["kept_us"] / 1e6, 1),
            "src_s": round(item["src_us"] / 1e6, 1),
            "duration_s": round(dur, 1) if dur else None}


# ---------------------------------------------------------------- 自动找稿

def find_draft(project_root, state, draft_path=None, draft_folder=None):
    """定位要读的草稿目录：显式 --draft 优先，否则两级启发：

    ① 本管线生成的草稿（剪映草稿.py 命名约定 `<项目名>_粗拼*`）里取 mtime 最新
      ——用户改的就是这份（真机实锤：草稿根里混着 post 成片稿/其他项目稿，
      「引用本项目素材」的宽口径会误选，必须先按命名约定收窄）；
    ② 兜底：引用了**认可成果登记表**里的文件的草稿取最新（改动过宽口径）。
    返回草稿目录 Path；找不到抛 RuntimeError（人话）。
    """
    if draft_path:
        d = Path(draft_path)
        if (d / "draft_content.json").is_file():
            return d
        raise RuntimeError(f"--draft 指向的目录里没有 draft_content.json：{d}")
    from 剪映草稿 import _import_jy_helpers
    root = Path(draft_folder) if draft_folder else None
    jy = _import_jy_helpers()
    base = Path(jy.resolve_draft_root(str(root) if root else None))
    if not base.is_dir():
        raise RuntimeError(f"剪映草稿根不存在：{base}（--draft-folder 指定，"
                           f"或 --draft 直接给草稿目录）")
    root_posix = str(Path(project_root).resolve()).replace("\\", "/").lower()
    prefix = f"{Path(project_root).resolve().name}_粗拼"
    # 认可成果登记表（②兜底的强信号：路径精确命中才算）
    registry = set()
    for d in state.get("deliverables", []):
        if isinstance(d, dict) and d.get("zone") == "approved":
            registry.add(str((Path(project_root) / str(d.get("file", "")))
                             .resolve()).replace("\\", "/").lower())

    def scan(cands):
        best, best_mt = None, -1.0
        for child in cands:
            f = child / "draft_content.json"
            if not f.is_file():
                continue
            try:
                segs = parse_draft(child)
            except RuntimeError:
                continue  # 解不开/结构不对的稿跳过（含加密 DLL 不在的情况）
            hit = any(
                str(Path(s["path"])).replace("\\", "/").lower().startswith(root_posix)
                or str(Path(s["path"])).replace("\\", "/").lower() in registry
                for s in segs)
            if hit and f.stat().st_mtime > best_mt:
                best, best_mt = child, f.stat().st_mtime
        return best

    # ① 命名约定收窄：本项目粗拼稿（粗拼、粗拼v2…）
    mine = [c for c in base.iterdir()
            if c.is_dir() and c.name.startswith(prefix)]
    best = scan(mine)
    if best is not None:
        return best
    # ② 兜底：引用认可成果的任意稿（用户在剪映里改了名也认得）
    all_dirs = [c for c in base.iterdir() if c.is_dir()]
    best = scan(all_dirs)
    if best is not None:
        return best
    raise RuntimeError(f"草稿根 {base} 下没找到本项目的草稿（先 🎬生成剪映草稿，"
                       f"或用 --draft 直接指定草稿目录）")


# ---------------------------------------------------------------- 主入口

def readback(project_root, state=None, md_path="", draft_path=None,
             draft_folder=None, mount_back=True, dry_run=False):
    """读回主入口：解析→映射→计划→渲染→挂回。返回结果 dict（人话报告在内）。

    mount_back=False / dry_run 都不写旁车；dry_run 也不渲染（纯计划报告）。
    """
    root = Path(project_root).resolve()
    md_abs, side = find_sidecar(str(root), md_path or "")  # 挂回要真 md 路径（sha）
    if state is None:
        state = json.loads(Path(side).read_text(encoding="utf-8"))
    draft_dir = find_draft(root, state, draft_path=draft_path,
                           draft_folder=draft_folder)
    segs = parse_draft(draft_dir)
    by_ann, foreign, missing = map_to_anns(segs, state, root)
    rebuild, untouched, deleted = plan_readback(by_ann, state, root)

    report = {"ok": True, "draft": str(draft_dir),
              "segments": len(segs), "foreign": foreign, "missing": missing,
              "untouched": untouched, "deleted": deleted,
              "rebuilt": [], "mounted": [], "warnings": []}
    if not segs:
        report["warnings"].append("草稿的 video 轨是空的——下面按整段被删口径报告")
    for p, aid in missing:
        report["warnings"].append(f"{aid} 的成果在盘缺失（草稿还引用着）：{p}")
    if deleted:
        report["warnings"].append(
            "整段被删的 R：" + " ".join(deleted)
            + "——草稿里不要了；要恢复回面板重新认可，或撤销剪映里的删除")
    if foreign:
        head = [Path(p).name for p in foreign[:5]]
        report["warnings"].append(
            f"草稿里有 {len(foreign)} 段外来素材（非工作台产物），未回收："
            + " ".join(head) + ("…" if len(foreign) > 5 else ""))

    if not rebuild:
        if not report["warnings"]:
            report["warnings"].append("草稿里各 R 都没动过——不需要读回")
        return report
    if dry_run:
        report["rebuilt"] = [{**r, "out": _next_out_path(r["src"], r["ann_id"]).name}
                             for r in rebuild]
        return report

    ffmpeg = _ffmpeg_or_die()
    results = []
    for item in rebuild:
        r = rebuild_ann(ffmpeg, item, root)
        results.append({**r, "note": f"剪映读回：{r['chunks_count']} 段保留 "
                                     f"{r['kept_s']}s（原 {r['src_s']}s）"})
        report["rebuilt"].append(r)
    if mount_back:
        report["mounted"] = mount(side, md_abs, results, str(root),
                                  consume=False, kind="segment")
        report["staged_note"] = ("读回产物已进暂存区（zone=staged）——面板批注里"
                                 "检查，满意 ✓认可，旧成果自动退回")
    return report


def main(argv):
    # —— 剪映加密草稿的子进程解密入口（必须最先处理：隔离崩溃风险，见 _dec_child）——
    if "--dec-dll" in argv:
        rest = list(argv)
        jy_dir = "."
        if "--jy-dir" in rest:
            i = rest.index("--jy-dir")
            jy_dir = rest[i + 1]
            del rest[i:i + 2]
        _in, _out = rest[rest.index("--dec-dll") + 1], rest[rest.index("--dec-dll") + 2]
        try:
            _dec_child(jy_dir, _in, _out)
        except SystemExit:
            raise
        except Exception as e:  # noqa: BLE001 —— 人话给父进程当 stderr
            print(f"{type(e).__name__}: {e}", file=sys.stderr)
            return 1
        return 0

    import argparse
    ap = argparse.ArgumentParser(
        description="剪映删减结构按源路径拼回暂存区（三区闭环回程轨）")
    ap.add_argument("project_root", help="项目根（含定稿 md + shoot.json）")
    ap.add_argument("--md", default="", help="定稿 md（缺省自动找唯一旁车）")
    ap.add_argument("--draft", default=None, help="草稿目录（含 draft_content.json；"
                                                   "缺省自动找最新的本项目草稿）")
    ap.add_argument("--draft-folder", default=None, help="剪映草稿根（缺省上次位置）")
    ap.add_argument("--no-mount", action="store_true", help="只渲染不写旁车")
    ap.add_argument("--dry-run", action="store_true", help="只打印计划不渲染不写盘")
    args = ap.parse_args(argv)
    r = readback(args.project_root, md_path=args.md, draft_path=args.draft,
                 draft_folder=args.draft_folder,
                 mount_back=not args.no_mount, dry_run=args.dry_run)
    print(f"[读回草稿] 草稿：{r['draft']}（video 段 {r['segments']} 个）")
    for a in r["untouched"]:
        print(f"[读回草稿]   {a}  未动，跳过")
    for item in r["rebuilt"]:
        tail = (f" → {item.get('rel', item.get('out'))}"
                if item.get("rel") or item.get("out") else "")
        print(f"[读回草稿]   {item['ann_id']}  重拼 "
              f"{item['chunks_count']} 段保留 {item['kept_s']}s"
              f"（原 {item['src_s']}s）{tail}")
    if r["deleted"]:
        print(f"[读回草稿] ⚠ 整段被删：{' '.join(r['deleted'])}")
    if r["foreign"]:
        print(f"[读回草稿] ⚠ 外来素材 {len(r['foreign'])} 段未回收")
    for w in r["warnings"]:
        print(f"[读回草稿] ⚠ {w}")
    if r["mounted"]:
        print(f"[读回草稿] 已挂进暂存区：{' '.join(r['mounted'])}"
              f"——回面板批注里检查，满意 ✓认可")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
