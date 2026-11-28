#!/usr/bin/env python3
"""剪映草稿.py — 成果区定稿段按 R 序直出剪映草稿（shoot 链路终点，S5 三区语义）

与 cut 的 jy_draft.py 分工（两条管线，别混）：
  - cut/jy_draft：吃**转录剪切稿**——词级挖洞 + 静音细剪 + 字幕轨（AI 粗剪）
  - shoot/本模块：吃 **shoot.json 成果区（deliverables zone=approved）**——按呈现
    批注 R 序逐槽拼装（S5 三区：素材区→暂存区→✓认可→成果区；没认可的 R 缺着
    就缺着，警告列出。S2「选用素材粗拼」语义退役——粗活三区流线里已经干完）

时间轴规则：
  - 批注按 R01..R09 数值顺序，每槽 = 该 R 唯一认可的成果段（单槽位，服务端保证）
  - 口播认可产生的同 file 跨 R 条目 → 只在第一条批注处落一次（防重复）
  - 成果文件在盘缺失 → 跳过 + 警告（不炸整条时间轴）
  - 每段开头打 2 秒 Rxx 小字标签（纯导航；S5 读回识别靠**源文件路径**，删标签不疼）

复用 cut 家底（懒加载 + select 地雷防护，见 _import_jy_helpers）：
resolve_draft_root / draft_touched_by_user / register_in_root_meta / normalize_fps。
防覆盖政策同 jy_draft：同名草稿被剪映/人工改过 → 自动落 v2/v3，绝不覆盖用户成果；
没动过的管线产物可原地刷新。依赖：pip install pyJianYingDraft（懒加载，缺了给人话）。
剪映里改完要回工作台继续加工 → 跑 读回草稿.py（删减结构按源路径拼回暂存区）。

用法：
    python 剪映草稿.py <项目根> [--md 定稿md] [--name 草稿名]
                       [--draft-folder 剪映草稿目录] [--only R03 R05] [--dry-run]
    --only 给了就只编排这些批注（选择性交付，点名范围外的缺席不警告）。
"""
import json
import os
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import find_sidecar  # noqa: E402 —— 旁车定位复用

STAMP_NAME = "_media_cut_stamp.json"  # 与 jy_draft 同名戳：两管线互相认账


# ---------------------------------------------------------------- 编排（纯函数）

def _ann_sort_key(a):
    """批注排序键：R01..R09 按数值；非标准 id 排尾部按字典序。"""
    m = re.match(r"^R(\d+)", str(a.get("id", "")))
    return (int(m.group(1)) if m else 10 ** 9, str(a.get("id", "")))


def build_plan(state, project_root, only_anns=None):
    """成果区（approved deliverables）→ 时间轴编排（纯函数，测试直接调）。

    S5 三区语义：草稿只吃**用户认可的成果段**（zone=approved），选用素材表不再进
    草稿（S2 粗拼语义退役）。同 ann 多条 approved 取数组序最后一条（服务端已保证
    单槽位，这里兜底防脏数据）；口播认可产生的同 file 跨 R 条目只落首条批注。
    only_anns 给了就只编排这些批注（点名范围，其余 R 的缺席不进警告）。
    返回 (clips, warnings)：
      clips   = [{ann_id, footage_id(=deliverable id), rel, abs}]——已按 R 序排好
      warnings= [人话]——缺认可成果的 R / 成果文件缺失（跳过不出 clip）
    """
    root = Path(project_root)
    warnings = []
    anns = sorted((a for a in state.get("annotations", [])
                   if isinstance(a, dict) and a.get("id")), key=_ann_sort_key)
    if only_anns:
        want = {str(x) for x in only_anns}
        anns = [a for a in anns if str(a["id"]) in want]
    by_ann = {}  # ann_id -> [approved deliverable 按数组序]
    for d in state.get("deliverables", []):
        if not isinstance(d, dict) or d.get("zone") != "approved":
            continue
        by_ann.setdefault(str(d.get("ann_id", "")), []).append(d)
    clips, used_files = [], set()
    for a in anns:
        aid = str(a["id"])
        ds = by_ann.get(aid) or []
        if not ds:
            warnings.append(f"{aid} 还没有认可的成果——草稿缺这个槽位"
                            f"（去面板暂存区挑满意的 ✓认可）")
            continue
        d = ds[-1]                    # 单槽位兜底：同 ann 多条取最新
        rel = str(d.get("file", ""))
        abs_p = root / rel
        if not abs_p.is_file():
            warnings.append(f"{aid} 认可的成果在盘缺失，跳过：{rel}"
                            f"（{d.get('id')}）——回面板核对或重新加工")
            continue
        if rel in used_files:         # 口播认可：同 file 挂多条批注只落首条
            continue
        used_files.add(rel)
        clips.append({"ann_id": aid, "footage_id": str(d.get("id", "")),
                      "rel": rel, "abs": str(abs_p)})
    return clips, warnings


# ---------------------------------------------------------------- 生成

def _import_jy_helpers():
    """从 cut/scripts 借 jy_draft 的家底（草稿根/防覆盖/登记/fps 收敛）。

    地雷防护（problem-log P6）：cut/scripts 里的 select.py 会遮蔽标准库——
    import 期间临时摘掉所有含 select.py 的路径目录，拿到模块后原样放回
    （jy_draft 及其依赖此时已进 sys.modules 缓存，函数运行期不再吃 path）。
    """
    cut_dir = Path(__file__).resolve().parents[2] / "cut" / "scripts"
    shadow = [p for p in sys.path
              if p and os.path.isfile(os.path.join(p, "select.py"))]
    saved = sys.path[:]
    if shadow:
        sys.path[:] = [p for p in sys.path if p not in shadow]
    if str(cut_dir) not in sys.path:
        sys.path.insert(0, str(cut_dir))
    try:
        import jy_draft
        return jy_draft
    finally:
        sys.path[:] = saved


def generate(project_root, state=None, md_path=None, name=None,
             draft_folder=None, dry_run=False, only_anns=None):
    """选用素材 → 剪映草稿。返回结果 dict（dry_run 只返回编排不写盘）。

    友好失败抛 RuntimeError（缺依赖/草稿根不存在/没有选用素材），消息直接给前端。
    """
    root = Path(project_root).resolve()
    if state is None:
        _md, side = find_sidecar(str(root), md_path or "")   # 元组解包（此前
        state = json.loads(Path(side).read_text(encoding="utf-8"))  # 直塞 Path 炸）
    clips, warnings = build_plan(state, root, only_anns=only_anns)
    if not clips:
        raise RuntimeError("成果区还没有可编排的成果段——先在面板暂存区挑满意的"
                           "✓认可（或素材卡「✓进成果区」收口播段），再生成")

    if dry_run:
        return {"ok": True, "dry_run": True, "clips": clips,
                "warnings": warnings, "clips_count": len(clips)}

    # —— 依赖与家底（都在确定要真写盘之后才 import）——
    try:
        from pyJianYingDraft import (ClipSettings, DraftFolder, TextSegment,
                                     Timerange, TrackSpec, TrackType,
                                     TextStyle, VideoMaterial, VideoSegment)
    except ImportError:
        raise RuntimeError("缺依赖：pip install pyJianYingDraft")
    jy = _import_jy_helpers()

    folder = Path(jy.resolve_draft_root(draft_folder))
    if not folder.exists():
        raise RuntimeError(f"剪映草稿目录不存在：{folder}"
                           f"（剪映全局设置→草稿位置；用 --draft-folder 指定）")
    name = name or f"{root.name}_粗拼"
    # 防覆盖（政策同 jy_draft）：被剪映/人工改过的同名稿自动落 v2，绝不覆盖
    existing = folder / name / "draft_content.json"
    if existing.exists():
        stamp = folder / name / STAMP_NAME
        if jy.draft_touched_by_user(existing, stamp):
            base = name
            for n in range(2, 100):
                if not (folder / f"{base}v{n}" / "draft_content.json").exists():
                    name = f"{base}v{n}"
                    break
            else:
                raise RuntimeError(f"草稿版本名用尽：{base}v2..v99 都已存在")
            warnings.append(f"同名草稿被剪映/人工改过——自动落 v2：本次写到 "
                            f"{name}，未覆盖旧稿")

    # —— 时间线 fps 只认 30/60（jy_draft 教训：越界值剪映整条撑长）——
    first_probe = next((c for c in clips if Path(c["abs"]).is_file()), None)
    if first_probe is None:
        raise RuntimeError("选用素材没有一个真实在盘——无法建草稿")
    probe = VideoMaterial(first_probe["abs"])
    fps, coerced = jy.normalize_fps(30)
    if coerced:
        warnings.append("时间线 fps 收敛到 30（剪映只认 30/60）；高帧率素材按原速播放")

    script = DraftFolder(str(folder)).create_draft(
        name, probe.width, probe.height, fps=fps, allow_replace=True)
    script.append_track(TrackSpec(TrackType.video, name="主轨"))
    script.append_track(TrackSpec(TrackType.text, name="标注"))

    t_us = 0
    for it in clips:
        material = VideoMaterial(it["abs"])
        dur = int(material.duration)  # μs
        seg = VideoSegment(material,
                           target_timerange=Timerange(t_us, dur),
                           source_timerange=Timerange(0, dur))
        script.add_segment(seg, track="主轨")
        # Rxx 导航标签：2 秒小字挂在段首（纯导航；读回识别靠源路径，删标签不疼）
        label = it["ann_id"]
        script.add_segment(
            TextSegment(label, Timerange(t_us, min(2_000_000, dur)),
                        style=TextStyle(size=5, color=(1.0, 1.0, 1.0),
                                        align=1, bold=True),
                        clip_settings=ClipSettings(transform_x=-0.78,
                                                   transform_y=0.82)),
            track="标注")
        t_us += dur

    script.save()
    # —— 收尾三件套（照抄 jy_draft 规矩）：draft_id 随机化 / 盖戳 / 登记索引 ——
    meta_path = folder / name / "draft_meta_info.json"
    import uuid
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["draft_id"] = str(uuid.uuid4()).upper()
    meta["draft_name"] = name
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=4),
                         encoding="utf-8")
    import hashlib
    (folder / name / STAMP_NAME).write_text(json.dumps({
        "sha256": hashlib.sha256(
            (folder / name / "draft_content.json").read_bytes()).hexdigest(),
        "written_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "by": "shoot/剪映草稿",
    }, ensure_ascii=False), encoding="utf-8")
    jy.register_in_root_meta(folder, name)

    return {"ok": True, "name": name, "draft_path": str(folder / name),
            "clips": clips, "clips_count": len(clips),
            "duration_s": round(t_us / 1e6, 1),
            "warnings": warnings}


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description="选用素材粗拼直出剪映草稿（shoot）")
    ap.add_argument("project_root", help="项目根（含定稿 md + shoot.json）")
    ap.add_argument("--md", default="", help="定稿 md（缺省自动找唯一旁车）")
    ap.add_argument("--name", default="", help="草稿名（缺省 <项目根名>_粗拼）")
    ap.add_argument("--draft-folder", default=None,
                    help="剪映草稿目录（缺省：上次位置或剪映默认）")
    ap.add_argument("--only", nargs="*", default=[],
                    help="只编排这些批注（S4 选择性交付；缺省全量）")
    ap.add_argument("--dry-run", action="store_true", help="只打印编排不写盘")
    args = ap.parse_args(argv)
    r = generate(args.project_root, md_path=args.md, name=args.name or None,
                 draft_folder=args.draft_folder, dry_run=args.dry_run,
                 only_anns=args.only or None)
    if r.get("dry_run"):
        scope = f"（范围：{' '.join(args.only)}）" if args.only else ""
        print(f"[剪映草稿] 编排预览{scope}：成果区 {r['clips_count']} 段按 R 序拼装")
        for c in r["clips"]:
            print(f"  {c['ann_id']:>4}  {c['footage_id']}  {c['rel']}")
    else:
        print(f"[剪映草稿] 已生成「{r['name']}」：成果区 {r['clips_count']} 段，"
              f"约 {r['duration_s']}s → {r['draft_path']}")
        print("[剪映草稿] 打开剪映精剪；改完要回工作台继续加工 → 跑 读回草稿.py")
    for w in r["warnings"]:
        print(f"[剪映草稿] ⚠ {w}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
