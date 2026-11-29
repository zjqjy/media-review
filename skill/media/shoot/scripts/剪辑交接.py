#!/usr/bin/env python3
"""剪辑交接.py — 补制任务引用 + cut 输入编译器（S11/M4 episode 原生口径；纯标准库 CLI，零依赖）

职责边界（头脑风暴难点5选定方案）：**只做编排 + 输入准备**，把 shoot 链路里
人工确认过的成果编译成 cut 认的输入；剪辑本体一律走 cut 现有规程，本模块绝不
碰 cut 脚本、不改 episode/逐字稿、不改素材本体（复制副本，shutil.copy2——素材
可能被用户继续整理，不能用硬链接绑死原件）。

S11/M4 起数据源切换（零兼容层，draft 旁车 .md.shoot.json 不再读取、不做格式翻译）：
  - 定稿来源 = 项目 `.studio/episode.json`：script.rows（Rxx 段槽位）+ annotations
    （W3C 删/换/评/亮，经素材回收.build_row_views 映射成「拍什么/怎么拍/注意事项」，
    resolved 即批注消化状态）+ artifacts（定稿产物谱系最新版，说明头部展示）。
  - 拍摄工作态 = `.studio/shoot.json`（素材回收.py 维护的 shoot 自有五节）：
    footage 选用状态、editNotes 剪辑批注、tasks 补制任务、deliverables 成果。

两件事：
  1. generate_tasks(state)  → 面板链路共用纯函数（吃 shoot 工作态 dict，五节
     条目同形；shoot_server /api/tasks/generate 在用，随面板迁移另行处理）：
        - kind=ai 且 tasks 无同 ref 条目 → type=ai_type 原样（card/motion/aigen；
          other 映射为 reshoot，note 写「other 需人工定工具」）
        - kind=manual 且无任何 footage 关联 → type=reshoot（缺拍回摄任务）
        - 已存在的 ref 不重复生成；返回 (新增清单, 全部任务)
  2. compile_handoff(...)   → cut 输入编译：`<项目根>/05_剪辑交接/`
       - `素材/` 放 selected 素材的**复制**，命名 {Rxx}_{footage_id}_{原文件名}
         （同段多段全放；一段素材挂多个 Rxx 时只复制一份，owner=活跃段顺序最前者，
         纯删句段不占 owner、其素材不复制进交接——「已删不拍」段只提示确认去留）
       - `剪辑说明.md`：episode 头（一期/定稿指纹/定稿产物谱系最新版）→
         「## 逐段清单」按 Rxx 句序逐条（拍什么/怎么拍 → 批注消化状态 → 已选素材+
         剪辑批注原文 → 补制任务引用）；无选用素材的活跃段归「## 缺口」；删句归
         「## 已删不拍」；锚不上的批注归「## 未锚定批注」；尾部「## 给 cut 的输入说明」

指纹纪律与素材回收一致：episode.script.sha256 与盘上逐字稿 md 对不上就拒编译
（--dry-run 只看不动，放行）；episode 缺指纹只警告不拦死。

用法：
    python 剪辑交接.py <项目根> [--episode 期目录或episode.json] [--dry-run]
"""

import argparse
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from 素材回收 import (  # noqa: E402 —— episode 定位/指纹/呈现批注映射/工作态读取
    build_row_views, check_script_fingerprint, load_episode,
    load_shoot_state, latest_transcripts)

# 交接目录约定（cut 只吃这个目录，不回读 episode 与 shoot 工作态）
HANDOFF_DIRNAME = "05_剪辑交接"
FOOTAGE_SUBDIR = "素材"
HANDOFF_MD_NAME = "剪辑说明.md"

TASK_ICON = {"reshoot": "🎥", "card": "🃏", "motion": "✨", "aigen": "🖼"}
KNOWN_AI_TYPES = ("card", "motion", "aigen")
OTHER_NOTE = "other 需人工定工具"

_ID_PAT = {"t": re.compile(r"^t(\d+)$"), "e": re.compile(r"^e(\d+)$")}


# ---------------------------------------------------------------- 面板链路共用纯函数
# 以下三个函数吃 shoot 工作态 dict（五节条目同形，旧旁车项目同样适用）：
# shoot_server 的 /api/tasks/generate、editnote upsert 都从这取实现——面板自身
# 尚未迁移 episode 口径（S10 收官批处理），本模块不为它做任何格式翻译。


def next_id(items, prefix="t"):
    """下一个 {prefix}XX 编号 id（t01、e01…；已占用的编号往后顺延，不缩号不复用）。

    任务 id（t）与剪辑批注 id（e）共用这套顺延规则（shoot_server 的
    editnote upsert 也从这里拿 e 编号，保证两处语义一致）。
    """
    pat = _ID_PAT[prefix]
    mx = 0
    for it in items:
        m = pat.match(str(it.get("id", "")))
        if m:
            mx = max(mx, int(m.group(1)))
    return "%s%02d" % (prefix, mx + 1)


def _ai_task_type(ann):
    """AI 批注 → 任务 (type, note)。ai_type 原样透传；other/未知兜成 reshoot。"""
    ai_type = str(ann.get("ai_type", "") or "")
    if ai_type in KNOWN_AI_TYPES:
        return ai_type, ""
    return "reshoot", OTHER_NOTE


def generate_tasks(state):
    """按呈现批注幂等生成补制任务（就地追加进 state["tasks"]）。

    返回 (新增清单, 全部任务)。幂等：任一批注的 ref 已在 tasks 里就跳过——
    重跑一遍结果不变，绝不重复开单。
    """
    anns = state.get("annotations", [])
    tasks = state.setdefault("tasks", [])
    existing_refs = {str(t.get("ref", "")) for t in tasks}
    linked_anns = set()
    for f in state.get("footage", []):
        linked_anns.update(f.get("ann_ids", []) or [])

    added = []
    for a in anns:
        aid = str(a.get("id", ""))
        if not aid or aid in existing_refs:
            continue  # 已有任务（或没有 id）——幂等跳过
        if a.get("kind") == "ai":
            ttype, note = _ai_task_type(a)
        elif a.get("kind") == "manual" and aid not in linked_anns:
            ttype, note = "reshoot", ""  # 缺拍：回摄任务
        else:
            continue  # manual 且已有素材关联 → 不需要任务
        task = {"id": next_id(tasks + added, "t"), "type": ttype, "ref": aid,
                "state": "open", "output": ""}
        if note:
            task["note"] = note
        tasks.append(task)
        added.append(task)
    return added, tasks


def note_for_footage(state, footage_id):
    """某段素材的剪辑批注原文（同 footage_id 多条时取第一条；没有 → 空串）。"""
    for en in state.get("editNotes", []):
        if str(en.get("footage_id", "")) == str(footage_id):
            return str(en.get("note", ""))
    return ""


# ---------------------------------------------------------------- cut 输入编译


def _voice_brief(voice, n=20):
    """口播摘句（段标题用）：超 n 字截断加省略号。"""
    s = str(voice or "").strip()
    return s if len(s) <= n else s[:n] + "…"


def _seg_title(view):
    """段标题一行：Rxx · 句N「口播摘句」——Rxx 是文件名/交接命名的主干。"""
    return f"{view['id']} · 句{view['line']}「{_voice_brief(view['voice'])}」"


def _task_line(task):
    """补制任务引用一行：类型图标 + id · type · state · 产物。"""
    if not task:
        return ""
    out = str(task.get("output", "") or "") or "（产物未回填）"
    line = (f"{TASK_ICON.get(task.get('type', ''), '❓')} "
            f"补制任务 {task.get('id')} · {task.get('type')} · "
            f"{task.get('state', 'open')} · 产物：{out}")
    if task.get("note"):
        line += f"（{task['note']}）"
    return line


def build_handoff_md(episode, views, unanchored, sel_by_ann, copied_by_fid,
                     tasks_by_ref, loose, missing_ids, mat_dir_abs,
                     fingerprint, now_str):
    """编译剪辑说明.md 全文（纯函数，dry-run 与实跑共用同一份内容）。

    tasks_by_ref: {Rxx → 任务dict}，逐段清单与缺口里引用补制任务用。
    """
    n_copied = sum(1 for c in copied_by_fid.values() if c["exists"])
    n_lost = len(copied_by_fid) - n_copied
    active = [v for v in views if not v["skip"]]
    deleted = [v for v in views if v["skip"]]

    L = ["# 剪辑说明", "",
         f"- 一期：{episode.get('title', '')}"
         f"（episode rev {episode.get('rev', '?')}）"
         "——数据源 episode 原生（S11/M4 起，不再读 draft 旁车）",
         f"- 定稿：逐字稿 `{(episode.get('script') or {}).get('mdPath', '')}`"
         f"（指纹{'一致' if fingerprint == 'ok' else '未核对'}）"]
    tips = latest_transcripts(episode)
    if tips:
        shown = "、".join(f"`{a.get('title', '')}（{a.get('rel', '')}）`"
                          for a in tips[:3])
        more = f" 等 {len(tips)} 条" if len(tips) > 3 else ""
        L.append(f"- 定稿产物谱系最新版：{shown}{more}")
    L += [f"- 生成时间：{now_str}",
          f"- 汇总：逐段 {len(active) - len(missing_ids)} · "
          f"缺口 {len(missing_ids)} · 已删不拍 {len(deleted)} · "
          f"已复制素材 {n_copied} 段"
          + (f"（另有 {n_lost} 段选用素材源文件缺失，未复制）" if n_lost else ""),
          ""]

    # —— 逐段清单：按 Rxx 句序，只放有选用素材的活跃段 ——
    L += ["## 逐段清单", ""]
    for v in active:
        aid = v["id"]
        if aid in missing_ids:
            continue
        L.append(f"### {_seg_title(v)}")
        L.append("")
        L.append(f"- 拍什么/怎么拍：{v['shoot']}")
        if v["marks"]:
            n_unres = sum(1 for m in v["marks"] if not m["resolved"])
            L.append(f"- 批注状态：{'已消化' if n_unres == 0
                     else f'未消化 {n_unres} 条'}")
        for f in sel_by_ann[aid]:
            c = copied_by_fid[str(f.get("id"))]
            src = c["src_rel"]
            if c["exists"]:
                L.append(f"- 素材 `{c['copy_name']}`（源：{src}）")
            else:
                L.append(f"- ⚠ 素材 `{c['copy_name']}`（源：{src}）——"
                         "源文件缺失，未复制")
            note = c["note"]
            L.append(f"  - 剪辑批注：{note if note else '（未写——截哪段/效果/接哪待补）'}")
        tl = _task_line(tasks_by_ref.get(aid))
        if tl:
            L.append(f"- {tl}")
        L.append("")

    # —— 缺口：没有选用素材的活跃段 ——
    L += ["## 缺口", ""]
    if missing_ids:
        L.append(f"（以下 {len(missing_ids)} 段没有选用素材——"
                 "等补拍/补制完成后，回素材面板确认选用并重跑编译）")
        L.append("")
        for v in active:
            if v["id"] not in missing_ids:
                continue
            row = f"- {_seg_title(v)}"
            tl = _task_line(tasks_by_ref.get(v["id"]))
            if tl:
                row += f" · {tl}"
            L.append(row)
            L.append(f"  - 拍什么/怎么拍：{v['shoot']}")
        L.append("")
    else:
        L.append("（无——每个活跃段都有选用素材）")
        L.append("")

    # —— 已删不拍：删句批注定的段（不入正片）——
    L += ["## 已删不拍", ""]
    if deleted:
        L.append(f"（以下 {len(deleted)} 段批注「删」已定：不入正片；"
                 "已回收素材的去留请人工确认）")
        L.append("")
        for v in deleted:
            L.append(f"- {_seg_title(v)}")
            L.append(f"  - {v['shoot']}")
            linked = sel_by_ann.get(v["id"]) or []
            if linked:
                files = "、".join(f"`{f.get('file', '')}`" for f in linked)
                L.append(f"  - ⚠ 回收素材 {files}——该句已删，去留请人工确认")
        L.append("")
    else:
        L.append("（无——没有删句批注）")
        L.append("")

    # —— 未锚定批注：锚不上 Rxx 的呈现批注（信息不丢，人工核对）——
    if unanchored:
        L += ["## 未锚定批注", "",
              f"（以下 {len(unanchored)} 条呈现批注锚不上 Rxx 段——未纳入本清单，"
              "请在 DSH 画布核对批注目标后重编译）", ""]
        for u in unanchored:
            L.append(f"- {u['ann_id']}（挂在 {u['artifact_id'] or '逐字稿'}）"
                     f"{u['type']}：{u['value'] or '（无内容）'}——{u['reason']}")
        L.append("")

    # —— 给 cut 的输入说明 ——
    L += ["## 给 cut 的输入说明", "",
          f"- 素材目录：`{mat_dir_abs}`"
          f"（{n_copied} 段选用素材的复制副本，文件名 = Rxx_素材id_原名）"]
    if loose:
        L.append(f"- 注意：另有 {len(loose)} 段选用素材未挂任何 Rxx 段，"
                 "未纳入本清单（回素材面板挂接后重编译）")
    L += ["- 本清单用法：按「逐段清单」的 R 序组织段落；每段下的素材文件即该段"
          "唯一输入，「拍什么/怎么拍」来自 episode 呈现批注（删/换/评/亮 语义映射），"
          "「剪辑批注」写明截哪段/什么效果/接在哪；「批注状态」未消化的段说明稿子"
          "意见还没消化完，先按现状剪；「补制任务」行标出产物到位情况"
          "（open/doing 的先留位或跳过）。",
          "- 「缺口」里的段本清单不提供素材——对应段先用占位或等回补后重跑 "
          "`python 剪辑交接.py <项目根>` 重编译；「已删不拍」段的素材不进正片。",
          "- cut 只吃本目录（素材/ + 本说明），不回读 episode 与 shoot 工作态。"]
    return "\n".join(L) + "\n"


def compile_handoff(project_root, episode_hint="", dry_run=False, out=sys.stdout):
    """cut 输入编译（episode 原生口径）。返回 dict：
      {dir, md, copied:[{copy_name,src_rel,rxx,exists}], loose, missing:[Rxx],
       missing_count, deleted:[Rxx], unanchored_count, title, dry_run}

    dry_run=True 只返回内容不写盘（连 05_剪辑交接 目录都不建）。
    写盘一律复制（shutil.copy2），素材本体不动；episode/工作态/逐字稿不写。
    episode 缺失 / 工作态放错 / 指纹对不上抛 ValueError（--dry-run 放行，只看不动）。
    """
    root = Path(project_root)
    episode, ep_path = load_episode(root, episode_hint)
    fingerprint = check_script_fingerprint(root, episode, dry_run=dry_run,
                                           out=out, tag="[剪辑交接]")
    views, unanchored = build_row_views(episode)
    state = load_shoot_state(root)

    order = {v["id"]: i for i, v in enumerate(views)}
    active_ids = {v["id"] for v in views if not v["skip"]}

    # 每个段的选用素材（保持 footage 顺序；一段素材挂多个段时各段都列）
    sel_by_ann = {v["id"]: [] for v in views}
    loose = []  # 选用但没挂任何段 → 不进逐段清单，只在尾部提醒
    for f in state.get("footage", []):
        if f.get("state") != "selected":
            continue
        ids = [x for x in (f.get("ann_ids") or []) if x in order]
        if not ids:
            loose.append(f)
            continue
        for aid in ids:
            sel_by_ann[aid].append(f)

    # 复制副本：一段素材只复制一份，owner=活跃段顺序最前者（防重复占盘；
    # 纯删句段的素材不复制——删句不入正片，只进「已删不拍」提示）
    mat_dir = root / HANDOFF_DIRNAME / FOOTAGE_SUBDIR
    copied_by_fid = {}
    if not dry_run:
        mat_dir.mkdir(parents=True, exist_ok=True)
    for f in state.get("footage", []):
        if f.get("state") != "selected":
            continue
        ids = [x for x in (f.get("ann_ids") or []) if x in order]
        active = [x for x in ids if x in active_ids]
        if not active:
            continue
        owner = min(active, key=order.__getitem__)
        rel = str(f.get("file", ""))
        src = root / rel.replace("/", os.sep)
        copy_name = f"{owner}_{f.get('id')}_{Path(rel).name}"
        exists = src.is_file()
        if exists and not dry_run:
            shutil.copy2(src, mat_dir / copy_name)  # 复制不移动，素材本体不动
        copied_by_fid[str(f.get("id"))] = {
            "copy_name": copy_name, "src_rel": rel, "rxx": owner,
            "exists": exists,
            "note": note_for_footage(state, f.get("id"))}

    missing_ids = [v["id"] for v in views
                   if not v["skip"] and not sel_by_ann[v["id"]]]

    tasks_by_ref = {}
    for t in state.get("tasks", []):
        tasks_by_ref.setdefault(str(t.get("ref", "")), t)
    md_text = build_handoff_md(
        episode, views, unanchored, sel_by_ann, copied_by_fid, tasks_by_ref,
        loose, missing_ids, str(mat_dir.resolve()), fingerprint,
        datetime.now().strftime("%Y-%m-%d %H:%M:%S"))

    n_copied = sum(1 for c in copied_by_fid.values() if c["exists"])
    n_deleted = sum(1 for v in views if v["skip"])
    if not dry_run:
        md_path_out = root / HANDOFF_DIRNAME / HANDOFF_MD_NAME
        with open(md_path_out, "wb") as fh:
            fh.write(md_text.encode("utf-8"))
        print(f"[剪辑交接] episode: {ep_path}", file=out)
        print(f"[剪辑交接] 素材: 复制 {n_copied} 段"
              f"（缺口 {len(missing_ids)} 条，已删不拍 {n_deleted} 段"
              + (f"，缺失源文件 {len(copied_by_fid) - n_copied} 段"
                 if any(not c["exists"] for c in copied_by_fid.values()) else "")
              + f"）→ {mat_dir}", file=out)
        print(f"[剪辑交接] 说明: {root / HANDOFF_DIRNAME / HANDOFF_MD_NAME}",
              file=out)
        if unanchored:
            print(f"[剪辑交接] 注意: {len(unanchored)} 条呈现批注锚不上 Rxx 段，"
                  "已列进说明尾段待人工核对", file=out)
    else:
        print(f"[剪辑交接] --dry-run：逐段 {len(active_ids) - len(missing_ids)}"
              f" · 缺口 {len(missing_ids)} · 已删不拍 {n_deleted} · 将复制 "
              f"{n_copied} 段（未写任何文件）", file=out)

    return {"dir": str(root / HANDOFF_DIRNAME),
            "md": md_text,
            "copied": list(copied_by_fid.values()),
            "loose": [str(f.get("id")) for f in loose],
            "missing": missing_ids,
            "missing_count": len(missing_ids),
            "deleted": [v["id"] for v in views if v["skip"]],
            "unanchored_count": len(unanchored),
            "title": str(episode.get("title", "")),
            "dry_run": dry_run}


# ---------------------------------------------------------------- 入口


def run(root, episode_hint="", dry_run=False, out=sys.stdout):
    """跑一遍编译。返回退出码（0 成功 / 1 失败）。"""
    root = Path(root)
    if not root.is_dir():
        print(f"[剪辑交接] 项目根不存在: {root}", file=sys.stderr)
        return 1
    try:
        result = compile_handoff(root, episode_hint=episode_hint,
                                 dry_run=dry_run, out=out)
    except ValueError as e:
        print(f"[剪辑交接] {e}", file=sys.stderr)
        return 1
    if dry_run:
        print(result["md"], file=out)
    return 0


def main(argv=None):
    if os.name == "nt":
        try:  # Windows 控制台中文不炸
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stderr.reconfigure(encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass
    ap = argparse.ArgumentParser(
        description="剪辑交接：cut 输入编译（05_剪辑交接/，episode 原生口径）")
    ap.add_argument("项目根", help="一期工作目录（含 .studio/episode.json）")
    ap.add_argument("--episode", default="",
                    help="多个一期时指定期目录或 episode.json 消歧")
    ap.add_argument("--dry-run", action="store_true",
                    help="只打印剪辑说明内容，不写盘")
    args = ap.parse_args(argv)
    return run(args.项目根, args.episode, args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
