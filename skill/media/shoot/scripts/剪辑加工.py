#!/usr/bin/env python3
"""剪辑加工.py — AI 加工核：按「加工单」把批注的素材渲染成成品段（工作台 2.0 / S4 返工）

闭环位置：用户出口播主轴（工作台发起 cut 粗剪 → 剪映精简 → 导入挂 Rxx）之后，
在对话里对「✂️剪这个」排队的批注逐条加工：AI 读批注引文/提示 + 素材卡✂️批注，
**出加工单**（本模块定义的 JSON——判断在对话），本脚本**照单渲染**（执行在脚本，
确定性可复跑）：画面按挂接顺序铺上主轴、视觉强化（放大/加速）、插卡标注、
段标准件（头尾/渐变）——产出成品段 mp4，自动挂回 deliverables（kind=segment）
并消化 cutQueue。渲染规格 720p/30fps，与粗拼小样同一套 ffmpeg 家底。

加工单契约（v1，AI 出单前先想清楚）：
{
  "ann_id": "R01",                          // 必填，须是旁车已有批注
  "spine": "04_成片/R01_xxx.mp4",           // 必填，主轴段（相对项目根）——口播是骨架
  "visual": [                               // 可选，配套画面按数组顺序铺
    {"file": "03_实拍/x.mp4",               //   相对项目根
     "cut": [3.0, 7.0],                     //   取画面 3s~7s（省略=整段）
     "lay":  [0.0, 4.0]}                    //   铺到主轴 0s~4s（全幅遮盖，口播继续）
  ],
  "effects": [                              // 可选，**按序执行**，每步的秒数都是
    {"type": "speed", "from": 40.0,         //   「当前时间线」的（前一步会缩短时长，
              "to": 52.0, "factor": 4}     //    AI 出单时自己算好后续步骤的时间）
    {"type": "zoom", "from": 2.0, "to": 6.0, "scale": 1.6}   // 静态放大（居中）
  ],
  "crop": {"top": 108, "bottom": 80, "left": 0, "right": 0},
  // ^ 可选， preprocessing 裁切（主轴原始分辨率像素）——去掉浏览器壳/任务栏等「品牌壳」
  "delogo": [{"x": 700, "y": 1000, "w": 530, "h": 140,
              "from": 0.0, "to": 19.5}],
  // ^ 可选数组，区域去标（delogo 插值糊掉水印/悬浮标）；坐标同样是主轴原始分辨率，
  //   先 delogo 后 crop；from/to 可省（默认全程），是原始时间线秒
  "cards": [                                // 可选，插卡标注（最后铺，时间为最终时间线）
    {"type": "chapter", "at": 0.0, "dur": 2.5, "text": "① 冷开场"},
    {"type": "note", "at": 12.0, "dur": 3.0, "text": "30 天涨了 +38%"}
  ],
  "standard": {"intro": "本期看点", "outro": "下期见", "transition": "fade"}  // 可选
}

用法：
    python 剪辑加工.py <项目根> --ann R01 --plan 加工单.json
                       [--out 06_小样] [--no-mount] [--dry-run] [--font 字体文件]
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import (  # noqa: E402 —— 旁车定位/时长探测/ffmpeg 发现/音轨探测复用
    _CREATE_NO_WINDOW, _discover_probe_bins, find_sidecar, has_audio,
    probe_duration,
)
from 粗拼小样 import mount  # noqa: E402 —— 挂回复用（deliverables 追加+消化队列+sha 拒写）

OUT_DIR_DEFAULT = "06_小样"
CARD_STYLES = {
    # chapter=章节标题（顶部大字），note=数据/提示条（中下黑底）
    "chapter": "fontsize=56:fontcolor=white:borderw=4:bordercolor=black@0.65:"
               "x=(w-tw)/2:y=h*0.16",
    "note": "fontsize=34:fontcolor=white:box=1:boxcolor=black@0.5:boxborderw=14:"
            "x=(w-tw)/2:y=h*0.72",
}
FONT_CANDIDATES = ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/msyhbd.ttc",
                   "C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/arial.ttf"]


# ---------------------------------------------------------------- 加工单校验（纯函数）

def validate_plan(plan, project_root):
    """加工单校验 → 中文错误清单（空列表 = 合法）。文件存在性在盘上查。"""
    errs = []
    if not isinstance(plan, dict):
        return ["加工单应是 JSON 对象"]
    root = Path(project_root)

    def _exists(rel, what):
        if not isinstance(rel, str) or not rel:
            errs.append(f"{what} 缺失（相对项目根路径）")
            return False
        if not (root / rel).is_file():
            errs.append(f"{what} 在盘缺失: {rel}")
            return False
        return True

    if not isinstance(plan.get("ann_id"), str) or not plan.get("ann_id"):
        errs.append("ann_id 缺失（要加工的呈现批注 id）")
    if not _exists(plan.get("spine"), "spine（主轴段）"):
        pass
    for i, v in enumerate(plan.get("visual", []) or []):
        where = f"visual[{i}]"
        if not isinstance(v, dict):
            errs.append(f"{where} 应是对象")
            continue
        _exists(v.get("file"), f"{where}.file")
        for key in ("cut", "lay"):
            r = v.get(key)
            if r is None:
                continue
            if (not isinstance(r, list) or len(r) != 2
                    or not all(isinstance(x, (int, float)) for x in r)
                    or not 0 <= r[0] < r[1]):
                errs.append(f"{where}.{key} 应是 [起, 止] 秒数组且 起<止: {r!r}")
        if "lay" in v and "cut" not in v:
            pass  # 整段铺，合法
    for i, e in enumerate(plan.get("effects", []) or []):
        where = f"effects[{i}]"
        if not isinstance(e, dict):
            errs.append(f"{where} 应是对象")
            continue
        t = e.get("type")
        if t not in ("zoom", "speed"):
            errs.append(f"{where}.type 应是 zoom/speed: {t!r}")
            continue
        win = [(e.get("from"), "from"), (e.get("to"), "to")]
        for v_, k_ in win:
            if not isinstance(v_, (int, float)) or v_ < 0:
                errs.append(f"{where}.{k_} 应是 ≥0 秒数: {v_!r}")
        if (isinstance(e.get("from"), (int, float))
                and isinstance(e.get("to"), (int, float))
                and e["from"] >= e["to"]):
            errs.append(f"{where}.from 应小于 to")
        if t == "zoom" and not (isinstance(e.get("scale"), (int, float))
                                and 1.05 <= e["scale"] <= 4):
            errs.append(f"{where}.scale 应在 1.05~4: {e.get('scale')!r}")
        if t == "speed" and not (isinstance(e.get("factor"), (int, float))
                                 and 1.1 <= e["factor"] <= 10):
            errs.append(f"{where}.factor 应在 1.1~10: {e.get('factor')!r}")
    for i, c in enumerate(plan.get("cards", []) or []):
        where = f"cards[{i}]"
        if not isinstance(c, dict):
            errs.append(f"{where} 应是对象")
            continue
        if c.get("type") not in CARD_STYLES:
            errs.append(f"{where}.type 应是 {'/'.join(CARD_STYLES)}: {c.get('type')!r}")
        if not isinstance(c.get("text"), str) or not c.get("text"):
            errs.append(f"{where}.text 缺失（插卡文字）")
        if not isinstance(c.get("at"), (int, float)) or c.get("at", -1) < 0:
            errs.append(f"{where}.at 应是 ≥0 秒数: {c.get('at')!r}")
        if not isinstance(c.get("dur"), (int, float)) or not 0.3 <= c.get("dur", 0) <= 15:
            errs.append(f"{where}.dur 应在 0.3~15 秒: {c.get('dur')!r}")
    std = plan.get("standard")
    if std is not None and not isinstance(std, dict):
        errs.append("standard 应是对象（intro/outro/transition）")
    # —— 预处理空间修正（工作台 2.0 追加）：crop 裁品牌壳 / delogo 区域去标 ——
    c = plan.get("crop")
    if c is not None:
        if not isinstance(c, dict) or any(
                not isinstance(c.get(k), int) or c.get(k, -1) < 0
                for k in ("top", "bottom", "left", "right")):
            errs.append("crop 应是 {top/bottom/left/right: ≥0 整数像素}"
                        "（主轴原始分辨率）")
    for i, d in enumerate(plan.get("delogo", []) or []):
        where = f"delogo[{i}]"
        if not isinstance(d, dict):
            errs.append(f"{where} 应是对象")
            continue
        for k in ("x", "y", "w", "h"):
            if not isinstance(d.get(k), int) or d.get(k, 0) < 1:
                errs.append(f"{where}.{k} 应是 ≥1 整数像素: {d.get(k)!r}")
        if isinstance(d.get("w"), int) and d["w"] < 4:
            errs.append(f"{where}.w 至少 4px（太小去不干净）")
        if isinstance(d.get("h"), int) and d["h"] < 4:
            errs.append(f"{where}.h 至少 4px")
        if ("from" in d) != ("to" in d):
            errs.append(f"{where}.from/to 必须成对给（时间窗，原始时间线秒）")
        for k in ("from", "to"):
            if k in d and (not isinstance(d[k], (int, float)) or d[k] < 0):
                errs.append(f"{where}.{k} 应是 ≥0 秒数: {d[k]!r}")
        if (isinstance(d.get("from"), (int, float))
                and isinstance(d.get("to"), (int, float))
                and d["from"] >= d["to"]):
            errs.append(f"{where}.from 应小于 to")
    return errs


def plan_summary(plan):
    """人话摘要一行（挂回 note / dry-run 打印用）。"""
    n_vis = len(plan.get("visual", []) or [])
    n_eff = len(plan.get("effects", []) or [])
    n_card = len(plan.get("cards", []) or [])
    n_dl = len(plan.get("delogo", []) or [])
    std = plan.get("standard") or {}
    parts = [f"画面{n_vis}", f"效果{n_eff}", f"插卡{n_card}"]
    if n_dl:
        parts.append(f"去标{n_dl}")
    if plan.get("crop"):
        parts.append("裁壳")
    if std:
        parts.append("标准件")
    return "加工单：" + "·".join(parts)


# ---------------------------------------------------------------- 渲染核

def _run(ffmpeg, args, timeout=1800):
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *args]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=timeout,
                           creationflags=_CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"ffmpeg 超时（{timeout}s）——加工单时间范围可能超出素材长度")
    if p.returncode != 0:
        tail = (p.stderr or "").strip().splitlines()[-4:]
        raise RuntimeError("ffmpeg 失败：" + " ｜ ".join(tail))
    return p


def _find_font(explicit=None):
    if explicit:
        return explicit if Path(explicit).is_file() else None
    for c in FONT_CANDIDATES:
        if Path(c).is_file():
            return c
    return None


def _ffpath(p):
    r"""filtergraph 里的路径：冒号必须转义（C:/ → C\:/），否则 drawtext 选项
    解析在盘符冒号处断裂、引号配对全乱（本机实测踩坑）。"""
    return Path(p).as_posix().replace(":", r"\:")


def _textfile(ws, i, text):
    """插卡文字走 textfile（绕开 drawtext 冒号/引号转狱）。i 可为序号或名签。"""
    p = ws / f"card_{i}.txt"
    p.write_text(str(text), encoding="utf-8")
    return _ffpath(p)


def _fmt(x):
    return f"{float(x):.3f}".rstrip("0").rstrip(".")


def apply_visual(ffmpeg, base, items, root, ws):
    """画面按序铺上主轴：取 cut 窗口 → 全幅缩放遮盖 → overlay 在 lay 窗口启用。"""
    cur = base
    for i, v in enumerate(items):
        vis = Path(root) / v["file"]
        out = ws / f"vis_{i:02d}.mp4"
        fc = []
        trim = "[1:v]format=yuv420p"
        cut = v.get("cut")
        if cut:
            trim += f",trim=start={_fmt(cut[0])}:end={_fmt(cut[1])},setpts=PTS-STARTPTS"
        trim += ",scale=1280:720:force_original_aspect_ratio=increase," \
                "crop=1280:720,setsar=1[v1]"
        fc.append(trim)
        lay = v.get("lay") or [0, 10 ** 9]
        fc.append(f"[0:v][v1]overlay=enable='between(t,{_fmt(lay[0])},{_fmt(lay[1])})'[v]")
        _run(ffmpeg, ["-i", str(cur), "-i", str(vis),
                      "-filter_complex", ";".join(fc),
                      "-map", "[v]", "-map", "0:a?", "-c:v", "libx264",
                      "-preset", "veryfast", "-crf", "23", "-c:a", "aac",
                      str(out)])
        cur = out
    return cur


def apply_effect(ffmpeg, base, e, ws):
    """单条视觉强化：speed=三段拼接（画面 setpts+音轨 atempo 同步缩时）；zoom=居中裁切放大叠加。"""
    out = ws / ("eff_" + ("spd" if e["type"] == "speed" else "zm") + ".mp4")
    f, t = _fmt(e["from"]), _fmt(e["to"])
    if e["type"] == "speed":
        k = _fmt(float(e["factor"]))
        fc = (f"[0:v]trim=start=0:end={f},setpts=PTS-STARTPTS[a];"
              f"[0:v]trim=start={f}:end={t},setpts=(PTS-STARTPTS)/{k}[b];"
              f"[0:v]trim=start={t},setpts=PTS-STARTPTS[c];"
              f"[a][b][c]concat=n=3:v=1:a=0[v];"
              f"[0:a]atrim=start=0:end={f},asetpts=PTS-STARTPTS[x];"
              f"[0:a]atrim=start={f}:end={t},asetpts=PTS-STARTPTS,atempo={k}[y];"
              f"[0:a]atrim=start={t},asetpts=PTS-STARTPTS[z];"
              f"[x][y][z]concat=n=3:v=0:a=1[aa]")
        _run(ffmpeg, ["-i", str(base), "-filter_complex", fc,
                      "-map", "[v]", "-map", "[aa]", "-c:v", "libx264",
                      "-preset", "veryfast", "-crf", "23", "-c:a", "aac",
                      str(out)])
    else:  # zoom：裁切中心再放大铺回，时间窗口内启用
        s = _fmt(float(e["scale"]))
        fc = (f"[0:v]split[base][zz];"
              f"[zz]crop=iw/{s}:ih/{s},scale=1280:720,setsar=1[zc];"
              f"[base][zc]overlay=enable='between(t,{f},{t})'[v]")
        _run(ffmpeg, ["-i", str(base), "-filter_complex", fc,
                      "-map", "[v]", "-map", "0:a?", "-c:v", "libx264",
                      "-preset", "veryfast", "-crf", "23", "-c:a", "aac",
                      str(out)])
    return out


def apply_cards(ffmpeg, base, cards, ws, font):
    """插卡标注：textfile 免转义，enable 时间窗启用。没字体就跳过并返回提示。"""
    if not cards:
        return base, []
    if not font:
        return base, ["[警告] 找不到中文字体（msyh/simhei）——插卡跳过，"
                      "用 --font 指定字体文件重渲"]
    cur = base
    chain = []
    for i, c in enumerate(cards):
        tf = _textfile(ws, f"{i:02d}", c["text"])
        a, d = _fmt(c["at"]), _fmt(c["dur"])
        style = CARD_STYLES[c["type"]]
        chain.append(f"drawtext=fontfile='{_ffpath(font)}':textfile='{tf}':{style}"
                     f":enable='between(t,{a},{_fmt(c['at'] + c['dur'])})'")
    out = ws / "cards.mp4"
    _run(ffmpeg, ["-i", str(cur), "-vf", ",".join(chain),
                  "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                  "-c:a", "copy", str(out)])
    return out, []


def apply_standard(ffmpeg, base, std, font, duration, ws):
    """段标准件：片头大字（前 2.5s）+ 片尾字（后 2.5s）+ 首尾 0.5s 渐变。"""
    vf = []
    if std.get("transition") == "fade" and duration and duration > 1.5:
        vf.append("fade=t=in:st=0:d=0.5")
        vf.append(f"fade=t=out:st={_fmt(max(0, duration - 0.6))}:d=0.6")
    texts = []
    if std.get("intro") and font:
        texts.append(("intro", std["intro"], 0.0, 2.5))
    if std.get("outro") and font and duration:
        texts.append(("outro", std["outro"], max(0, duration - 2.5), 2.4))
    for i, (_, text, at, dur) in enumerate(texts):
        vf.append(_drawtext_direct(i, text, at, dur, font, ws,
                                   CARD_STYLES["chapter"] if at == 0
                                   else CARD_STYLES["note"]))
    if not vf:
        return base, []
    out = ws / "std.mp4"
    _run(ffmpeg, ["-i", str(base), "-vf", ",".join(vf),
                  "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                  "-c:a", "copy", str(out)])
    return out, []


def _drawtext_direct(i, text, at, dur, font, ws, style):
    tf = _textfile(ws, f"std_{i}", text)
    return (f"drawtext=fontfile='{_ffpath(font)}':textfile='{tf}':{style}"
            f":enable='between(t,{_fmt(at)},{_fmt(at + dur)})'")


def render_plan(project_root, plan, out_dir=OUT_DIR_DEFAULT, font=None):
    """加工单 → 成品段 mp4。返回结果 dict（挂回用）；没有可渲染内容抛 RuntimeError。"""
    errs = validate_plan(plan, project_root)
    if errs:
        raise RuntimeError("加工单不过：" + "；".join(errs))
    _, ffmpeg = _discover_probe_bins()
    if not ffmpeg:
        raise RuntimeError("找不到 ffmpeg（PATH 与 imageio_ffmpeg 都没有）")
    root = Path(project_root)
    out_dir_abs = root / out_dir
    out_dir_abs.mkdir(parents=True, exist_ok=True)
    out_abs = out_dir_abs / f"{plan['ann_id']}_成品段.mp4"
    spine_dur = probe_duration(root / plan["spine"])
    font_path = _find_font(font)
    ws = Path(tempfile.mkdtemp(prefix="剪辑加工_"))
    try:
        # —— 预处理：delogo（原始坐标，先糊标）→ crop（裁品牌壳）→ 等比收 720p
        # 不再用 cover 裁切固定 1280x720——裁壳后宽高比变了自己说了算，段内不变形
        cur = ws / "base.mp4"
        vf = []
        for d in plan.get("delogo", []) or []:
            seg = f"delogo=x={d['x']}:y={d['y']}:w={d['w']}:h={d['h']}"
            if "from" in d:
                seg += (f":enable='between(t,{_fmt(d['from'])},"
                        f"{_fmt(d['to'])})'")
            vf.append(seg)
        c = plan.get("crop")
        if c:
            vf.append(f"crop=iw-{c['left']}-{c['right']}:"
                      f"ih-{c['top']}-{c['bottom']}:{c['left']}:{c['top']}")
        vf.append("scale=-2:720,setsar=1")
        _run(ffmpeg, ["-i", str(root / plan["spine"]),
                      "-vf", ",".join(vf),
                      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                      "-c:a", "aac", str(cur)])
        cur = apply_visual(ffmpeg, cur, plan.get("visual", []) or [], root, ws)
        for e in plan.get("effects", []) or []:
            cur = apply_effect(ffmpeg, cur, e, ws)
        warns = []
        cur, w = apply_cards(ffmpeg, cur, plan.get("cards", []) or [], ws,
                             font_path)
        warns += w
        cur, w = apply_standard(ffmpeg, cur, plan.get("standard") or {},
                                font_path, spine_dur, ws)
        warns += w
        final = ws / "final.mp4"
        _run(ffmpeg, ["-i", str(cur), "-vf",
                      "scale=-2:720,fps=30,setsar=1",
                      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                      "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000",
                      "-movflags", "+faststart", str(final)])
        shutil.move(str(final), str(out_abs))
    finally:
        shutil.rmtree(ws, ignore_errors=True)
    dur = probe_duration(out_abs)
    return {"ann_id": plan["ann_id"], "abs": str(out_abs),
            "rel": f"{Path(out_dir).as_posix()}/{out_abs.name}",
            "clips_count": len(plan.get("visual", []) or []),
            "duration_s": round(dur, 1) if dur else None,
            "note": plan_summary(plan), "warnings": warns}


# ---------------------------------------------------------------- CLI

def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="按加工单渲染批注成品段（shoot 加工核）")
    ap.add_argument("project_root", help="项目根（含定稿 md + shoot.json）")
    ap.add_argument("--md", default="", help="定稿 md（缺省自动找唯一旁车）")
    ap.add_argument("--ann", required=True, help="要加工的呈现批注 id（如 R01）")
    ap.add_argument("--plan", required=True, help="加工单 JSON 路径（AI 出单）")
    ap.add_argument("--out", default=OUT_DIR_DEFAULT,
                    help=f"成品段输出目录（相对项目根，缺省 {OUT_DIR_DEFAULT}）")
    ap.add_argument("--font", default="", help="插卡中文字体文件（缺省自动找 msyh/simhei）")
    ap.add_argument("--no-mount", action="store_true", help="只渲不写旁车")
    ap.add_argument("--dry-run", action="store_true", help="只校验加工单不渲染")
    args = ap.parse_args(argv)

    root = Path(args.project_root)
    if not root.is_dir():
        print(f"[剪辑加工] 项目根不存在: {root}", file=sys.stderr)
        return 1
    plan_path = Path(args.plan)
    if not plan_path.is_absolute():
        plan_path = root / plan_path
    if not plan_path.is_file():
        print(f"[剪辑加工] 加工单不存在: {plan_path}（AI 出单后给路径）",
              file=sys.stderr)
        return 1
    try:
        plan = json.loads(plan_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        print(f"[剪辑加工] 加工单 JSON 解析失败: {e}", file=sys.stderr)
        return 1
    errs = validate_plan(plan, root)
    if errs:
        print("[剪辑加工] 加工单不过：\n  - " + "\n  - ".join(errs), file=sys.stderr)
        return 1
    if args.dry_run:
        print(f"[剪辑加工] 加工单校验通过（dry-run，零写盘）：{plan_summary(plan)}"
              f"｜ann={plan.get('ann_id')} spine={plan.get('spine')}")
        return 0
    if plan.get("ann_id") != args.ann:
        print(f"[剪辑加工] --ann {args.ann} 与加工单 ann_id {plan.get('ann_id')!r} "
              f"不一致", file=sys.stderr)
        return 1

    try:
        r = render_plan(root, plan, out_dir=args.out, font=args.font or None)
    except RuntimeError as e:
        print(f"[剪辑加工] ✗ {args.ann}：{e}", file=sys.stderr)
        return 1
    dur = f"，约 {r['duration_s']}s" if r["duration_s"] else ""
    print(f"[剪辑加工] {r['ann_id']} → {r['rel']}（{r['note']}{dur}）")
    for w in r["warnings"]:
        print(f"[剪辑加工] ⚠ {w}")

    if args.no_mount:
        print("[剪辑加工] --no-mount：旁车未动，成果登记请走面板/手工")
        return 0
    try:
        md_path, sidecar_path = find_sidecar(str(root), args.md)
        res = {"ann_id": r["ann_id"], "abs": r["abs"], "rel": r["rel"],
               "clips_count": r["clips_count"], "duration_s": r["duration_s"],
               "note": r["note"]}
        made = mount(sidecar_path, md_path, [res], root,
                     consume=True, out_dir=args.out, kind="segment")
    except RuntimeError as e:
        print(f"[剪辑加工] ⚠ 挂回被拒：{e}", file=sys.stderr)
        return 1
    print(f"[剪辑加工] 已挂回 shoot.json：{' '.join(made)}"
          f"（kind=segment；面板成果区刷新即见 ▶看；待剪队列已消化）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
