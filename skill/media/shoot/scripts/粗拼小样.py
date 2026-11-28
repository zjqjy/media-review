#!/usr/bin/env python3
"""粗拼小样.py — 单个呈现批注的选用素材粗拼渲小样（S4 交付/回收闭环的执行核）

闭环里的位置：面板「✂️剪这个」把批注 id 写进 shoot.json 的 cutQueue（面板专属写）；
用户进 zcode/codex 说「剪待剪的」，AI 跑本脚本——逐个批注把它的选用素材整段硬切
拼成 720p 小样 mp4，再把成果条目**追加**进 shoot.json 的 deliverables（agent 白名单
只许追加），面板刷新即见 ▶预览。

与剪映草稿.build_plan 同源不同义（别混）：
  - 那条：全项目批注顺序一锅端，跨批注共用素材只在首条批注处落一次（草稿语义）；
  - 本条：只看指定批注，跨批注共用素材在每条引用它的小样里都出现——预览要看全，
    「这条批注选了什么」一眼可见。

渲染策略（预览够用就好）：
  - 每段先归一化（720p / 30fps / H.264 veryfast + AAC 48k，无音轨的补静音，
    图片素材按 4 秒展帧），再 concat demuxer -c copy 拼装——分辨率/参数不齐也安全；
  - ffmpeg 发现复用素材回收那套（PATH → ffprobe 同目录 → imageio_ffmpeg 兜底）；
  - 产物默认 `06_小样/Rxx_小样.mp4`（--out 可改），重渲覆盖（小样=最新态）。

挂回（--no-mount 关掉；--dry-run 从不写盘）：
  - deliverables 追加条目（id d01 起顺延，kind=rough_preview），sha 指纹对不上拒写；
  - 顺手消化 cutQueue（渲染成功的批注从队列摘除）——本脚本是主控侧工具，与面板同阵营。

用法：
    python 粗拼小样.py <项目根> [--md 定稿md] [--ann R03 R05] [--queue]
                       [--out 06_小样] [--no-mount] [--dry-run]
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import (  # noqa: E402 —— 旁车定位/时长探测/二进制发现复用
    _CREATE_NO_WINDOW, _discover_probe_bins, find_sidecar, has_audio,
    probe_duration,
)

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
IMAGE_PREVIEW_SECONDS = 4   # 图片素材在小样里展帧的时长
OUT_DIR_DEFAULT = "06_小样"


# ---------------------------------------------------------------- 编排（纯函数）

def build_ann_plan(state, project_root, ann_id):
    """单个批注的选用素材编排（纯函数，测试直接调）→ (clips, warnings)。

    clips = [{footage_id, rel, abs}]——按 footage 数组顺序（面板挂接顺序=意图顺序）；
    跨批注共用的素材**不去重**，每条引用它的小样都完整出现；缺盘文件跳过+警告。
    """
    root = Path(project_root)
    clips, warnings = [], []
    for f in state.get("footage", []):
        if not isinstance(f, dict) or f.get("state") != "selected":
            continue
        if ann_id not in (f.get("ann_ids") or []):
            continue
        abs_p = root / str(f.get("file", ""))
        if not abs_p.is_file():
            warnings.append(f"素材在盘缺失，跳过：{f.get('file')}（{f.get('id')}）"
                            f"——回面板核对或重挂")
            continue
        clips.append({"footage_id": str(f.get("id")),
                      "rel": str(f.get("file", "")), "abs": str(abs_p)})
    return clips, warnings


def queue_anns(state):
    """待剪队列 → 去重保序的 ann id 列表（队列顺序=面板点击顺序）。"""
    out, seen = [], set()
    for x in state.get("cutQueue", []):
        if isinstance(x, str) and x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


def next_deliverable_id(state):
    """下一个成果 id：已有最大 d 编号 +1，两位起（d01…）——与 shoot_io 语义对齐，
    本模块独立实现（shoot 不 import 草稿侧代码）。"""
    mx = 0
    for d in state.get("deliverables", []):
        m = re.match(r"^d(\d+)$", str(d.get("id", ""))) if isinstance(d, dict) else None
        if m:
            mx = max(mx, int(m.group(1)))
    return f"d{mx + 1:02d}"


def build_concat_list(paths):
    """concat demuxer 清单文本（单引号转义；posix 风格路径）。"""
    lines = []
    for p in paths:
        s = Path(p).resolve().as_posix().replace("'", r"'\''")
        lines.append(f"file '{s}'")
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- 渲染

def _ffmpeg_or_die():
    _, ffmpeg = _discover_probe_bins()
    if not ffmpeg:
        raise RuntimeError("找不到 ffmpeg（PATH 与 imageio_ffmpeg 都没有）——"
                           "装 ffmpeg 或 pip install imageio-ffmpeg 后重试")
    return ffmpeg


def _run(ffmpeg, args, timeout=600):
    """跑一次 ffmpeg；失败把 stderr 尾巴带进人话错误。"""
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *args]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=timeout,
                           creationflags=_CREATE_NO_WINDOW)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"ffmpeg 超时（{timeout}s）：素材可能太大/太长，"
                           f"先在面板裁掉没用的段再试")
    if p.returncode != 0:
        tail = (p.stderr or "").strip().splitlines()[-4:]
        raise RuntimeError("ffmpeg 失败：" + " ｜ ".join(tail))
    return p


def _normalize_clip(ffmpeg, src, dst, workspace_i):
    """一段素材 → 归一化中间件（720p/30fps/H.264+AAC；无音轨补静音；图片展帧）。"""
    image = Path(src).suffix.lower() in IMAGE_EXTS
    audio = has_audio(src)
    cmd = []
    if image:
        cmd += ["-loop", "1", "-t", str(IMAGE_PREVIEW_SECONDS)]
    cmd += ["-i", str(src)]
    if not audio:
        cmd += ["-f", "lavfi", "-i",
                "anullsrc=channel_layout=stereo:sample_rate=48000"]
    cmd += ["-map", "0:v:0", "-map", "0:a:0" if audio else "1:a", "-shortest"]
    cmd += ["-vf", "scale=-2:720", "-r", "30",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-ac", "2",
            "-flags", "+global_header", str(dst)]
    _run(ffmpeg, cmd)


def render_ann(project_root, ann_id, clips, out_dir=OUT_DIR_DEFAULT):
    """渲染一个批注的小样 → 结果 dict；没有可渲染段落抛 RuntimeError。"""
    if not clips:
        raise RuntimeError(f"{ann_id} 没有在盘的选用素材——先在面板确认选用再剪")
    ffmpeg = _ffmpeg_or_die()
    root = Path(project_root)
    out_dir_abs = root / out_dir
    out_dir_abs.mkdir(parents=True, exist_ok=True)
    out_abs = out_dir_abs / f"{ann_id}_小样.mp4"
    ws = Path(tempfile.mkdtemp(prefix="粗拼小样_"))
    try:
        mids = []
        for i, c in enumerate(clips):
            mid = ws / f"{ann_id}_{i:02d}.mp4"
            _normalize_clip(ffmpeg, c["abs"], mid, i)
            mids.append(mid)
        lst = ws / "concat.txt"
        lst.write_text(build_concat_list(mids), encoding="utf-8")
        _run(ffmpeg, ["-f", "concat", "-safe", "0", "-i", str(lst),
                      "-c", "copy", "-movflags", "+faststart", str(out_abs)])
    finally:
        shutil.rmtree(ws, ignore_errors=True)
    dur = probe_duration(out_abs)
    return {"ann_id": ann_id, "abs": str(out_abs),
            "rel": f"{Path(out_dir).as_posix()}/{out_abs.name}",
            "clips_count": len(clips),
            "duration_s": round(dur, 1) if dur else None}


# ---------------------------------------------------------------- 挂回（主控侧）

def _atomic_write_json(path, data):
    tmp = str(path) + ".tmp"
    with open(tmp, "wb") as f:
        f.write(json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))
    os.replace(tmp, path)


def mount(sidecar_path, md_path, results, project_root,
          consume=True, out_dir=OUT_DIR_DEFAULT, kind="rough_preview"):
    """渲染成果追加进旁车 deliverables + 消化 cutQueue。返回写入的条目 id 清单。

    kind：deliverable 种类（粗拼小样=rough_preview；剪辑加工传 segment 成品段）；
    results 条目可自带 note（加工单摘要），没带就按硬切口径生成。
    sha 指纹对不上抛 RuntimeError（拒写，渲染产物仍在盘上不浪费）；
    consume=True 时把渲染成功的 ann 从 cutQueue 摘除（主控侧权力，与面板同阵营）；
    队列里指向已不存在批注的死条目顺手清掉。
    """
    state = json.loads(Path(sidecar_path).read_text(encoding="utf-8"))
    src_sha = str(state.get("source_sha256", ""))
    if src_sha:
        import hashlib
        cur = hashlib.sha256(Path(md_path).read_bytes()).hexdigest()
        if cur != src_sha:
            raise RuntimeError(
                f"定稿 md 已被外部改动（旁车指纹 {src_sha[:12]}… ≠ 当前 "
                f"{cur[:12]}…），挂回被拒——小样文件已渲好在 {out_dir}/，"
                f"核对定稿后再跑一次（只挂回不重渲可加 --no-mount 手工登记）")
    ann_ids = {str(a.get("id")) for a in state.get("annotations", [])
               if isinstance(a, dict)}
    made = []
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    for r in results:
        entry = {"id": next_deliverable_id(state), "ann_id": r["ann_id"],
                 "file": r["rel"], "kind": kind,
                 "created": now,
                 "note": r.get("note")
                         or f"选用 {r['clips_count']} 段硬切"
                            + (f"，约 {r['duration_s']}s" if r["duration_s"] else "")}
        state.setdefault("deliverables", []).append(entry)
        made.append(entry["id"])
    if consume:
        done = {r["ann_id"] for r in results}
        state["cutQueue"] = [x for x in state.get("cutQueue", [])
                             if x in ann_ids and x not in done]
    _atomic_write_json(sidecar_path, state)
    return made


# ---------------------------------------------------------------- CLI

def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="单个呈现批注的选用素材粗拼渲小样（shoot）")
    ap.add_argument("project_root", help="项目根（含定稿 md + shoot.json）")
    ap.add_argument("--md", default="", help="定稿 md（缺省自动找唯一旁车）")
    ap.add_argument("--ann", nargs="*", default=[],
                    help="要剪的批注 id（可多个，缺省配合 --queue）")
    ap.add_argument("--queue", action="store_true",
                    help="剪 shoot.json 的 cutQueue 待剪队列")
    ap.add_argument("--out", default=OUT_DIR_DEFAULT,
                    help=f"小样输出目录（相对项目根，缺省 {OUT_DIR_DEFAULT}）")
    ap.add_argument("--no-mount", action="store_true",
                    help="只渲不写旁车（deliverables/cutQueue 都不动）")
    ap.add_argument("--dry-run", action="store_true",
                    help="只打印编排不渲染不写盘")
    args = ap.parse_args(argv)

    root = Path(args.project_root)
    if not root.is_dir():
        print(f"[粗拼小样] 项目根不存在: {root}", file=sys.stderr)
        return 1
    try:
        md_path, sidecar_path = find_sidecar(str(root), args.md)
    except ValueError as e:
        print(f"[粗拼小样] {e}", file=sys.stderr)
        return 1
    state = json.loads(Path(sidecar_path).read_text(encoding="utf-8"))
    if not isinstance(state, dict) or state.get("version") not in (1, 2, 3):
        print(f"[粗拼小样] 旁车不是 version 1/2/3 schema，拒收: {sidecar_path}",
              file=sys.stderr)
        return 1

    if args.ann:
        seen, targets = set(), []
        for a in args.ann:  # 去重保序
            if a not in seen:
                seen.add(a)
                targets.append(a)
    elif args.queue:
        targets = queue_anns(state)
        if not targets:
            print("[粗拼小样] 待剪队列是空的——面板上点「✂️剪这个」排进来再跑")
            return 0
    else:
        print("[粗拼小样] 没说剪哪个：--ann R03 R05 或 --queue（剪待剪队列）",
              file=sys.stderr)
        return 1

    plans, warns = [], []
    for aid in targets:
        clips, w = build_ann_plan(state, root, aid)
        warns.extend(w)
        plans.append((aid, clips))

    if args.dry_run:
        print(f"[粗拼小样] 编排预览（dry-run，零写盘）：{len(targets)} 个批注")
        for aid, clips in plans:
            print(f"  {aid:>4}  {len(clips)} 段："
                  + "、".join(c["footage_id"] for c in clips))
        for w in warns:
            print(f"[粗拼小样] ⚠ {w}")
        return 0

    results, skipped = [], []
    for aid, clips in plans:
        if not clips:
            skipped.append(aid)
            continue
        try:
            results.append(render_ann(root, aid, clips, out_dir=args.out))
        except RuntimeError as e:
            print(f"[粗拼小样] ✗ {aid}：{e}", file=sys.stderr)
            skipped.append(aid)
    for r in results:
        dur = f"，约 {r['duration_s']}s" if r["duration_s"] else ""
        print(f"[粗拼小样] {r['ann_id']} → {r['rel']}（{r['clips_count']} 段{dur}）")
    for w in warns:
        print(f"[粗拼小样] ⚠ {w}")

    if not results:
        print("[粗拼小样] 一个小样都没渲出来", file=sys.stderr)
        return 1

    if args.no_mount:
        print("[粗拼小样] --no-mount：旁车未动，成果登记请走面板/手工")
    else:
        try:
            made = mount(sidecar_path, md_path, results, root,
                         consume=True, out_dir=args.out)
        except RuntimeError as e:
            print(f"[粗拼小样] ⚠ 挂回被拒：{e}", file=sys.stderr)
            return 1
        print(f"[粗拼小样] 已挂回 shoot.json：{' '.join(made)}"
              f"（面板刷新即见 ▶预览；待剪队列已消化）")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
