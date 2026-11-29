"""剪辑交接单测（S11/M4 episode 口径）+ 面板链路纯函数与服务端用例。

覆盖：
  - compile_handoff（episode 原生）：产物目录结构 + 文件命名 {Rxx}_{footage_id}_{原名}
    + 剪辑说明.md 内容断言（episode 头/逐段/缺口/已删不拍/未锚定批注/给 cut 的输入说明）
    / 同段多段全放 / 多段共用素材只复制一份 / 删句素材不复制 / 无 selected 全走缺口 /
    选用未挂段素材提醒 / dry-run 零写盘 / 逐字稿指纹拦截 / episode 缺失与旧旁车
    工作态拒收 / CLI 自动定位；
  - generate_tasks（面板链路纯函数，吃 shoot 工作态 dict——面板迁移另行处理）：
    幂等（重跑零新增）/ ai_type=other→reshoot+note 映射 / 缺拍 manual→reshoot；
  - editnote upsert 覆盖语义（同 footage_id 收敛一条）；
  - HTTP API：editnote / tasks 生成与查询照旧；/api/handoff/compile 已随 S11/M4
    数据源切换退役（410，面板端点不再代编译）。

不测真实视频（夹具是小字节文件，复制语义与字节数无关）。
"""
import hashlib
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

# ——先把标准库 select 钉进 sys.modules（必须在 import shoot_server 之前）——
# 地雷说明同 test_shoot_match.py：cut/scripts/select.py 与标准库 select 同名，
# 同进程先跑的 test_jy_draft 会把 cut/scripts 插进 sys.path，随后 import
# http.server→socket→selectors→select 拿到假 select，HTTP 测试全体超时。
import pathlib  # noqa: E402

_shadow_dirs = [p for p in sys.path
                if p and os.path.isfile(os.path.join(p, "select.py"))]
if _shadow_dirs:
    sys.path[:] = [p for p in sys.path if p not in _shadow_dirs]
import select  # noqa: E402 —— 真·标准库
assert hasattr(select, "select"), "标准库 select 被 cut/scripts/select.py 遮蔽"
sys.path.extend(_shadow_dirs)  # 原样放回，别影响其他测试的导入环境

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "skill" / "media" / "shoot" / "scripts"))

import 剪辑交接 as handoff  # noqa: E402
import shoot_server  # noqa: E402

MD_TEXT = "逐字稿定稿文本\n"


# ================================================================ episode 夹具（S11/M4 口径）


def _vh(voice):
    """句锚 hash：与插件 script_md.js voiceHashOf 同源（sha256 前 12 位 hex）。"""
    return hashlib.sha256(voice.encode("utf-8")).hexdigest()[:12]


def _mk_row(no, voice, visual="", section="主体"):
    return {"no": no, "section": section, "voice": voice,
            "visual": visual, "storyboard": ""}


def _mk_w3c(aid, typ="评", value="", start=1, exact="", resolved=False,
            artifact_id=""):
    """按 W3C 形状造一条 episode 批注（target+body+resolved）。"""
    return {"id": aid,
            "target": {"artifactId": artifact_id,
                       "selector": {"start": start, "exact": exact,
                                    "prefix": "", "suffix": ""}},
            "body": {"type": typ, "value": value,
                     "created": "2026-11-28T00:00:00.000Z",
                     "creator": "human"},
            "resolved": resolved}


def _mk_artifact(aid, kind="transcript", title="逐字稿 v1",
                 rel="01_素材/逐字稿.md", derived=None):
    d = {"id": aid, "kind": kind, "title": title, "rel": rel, "turn": "t1",
         "origin": {"nodeId": "ai1", "session": "s1"},
         "createdAt": "2026-11-28T00:00:00.000Z"}
    if derived:
        d["derivedFrom"] = derived
    return d


def _mk_footage(fid, file, ann_ids, state="candidate"):
    return {"id": fid, "file": file, "ann_ids": ann_ids, "state": state,
            "match": "filename", "note": ""}


def make_episode_project(tmp, files=(), rows=None, annotations=None,
                         artifacts=None, shoot_state=None, md_text=None):
    """造 episode 一期项目：逐字稿 md（字节写防换行翻译动指纹）
    + .studio/episode.json（指纹配套）+ 可选 .studio/shoot.json 工作态 + 素材文件。
    返回项目根 Path。"""
    root = Path(tmp)
    text = md_text if md_text is not None else MD_TEXT
    (root / "逐字稿.md").write_bytes(text.encode("utf-8"))
    sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
    episode = {
        "version": 1, "rev": 1, "title": "一期标题",
        "script": {"mdPath": "逐字稿.md", "sha256": sha,
                   "rows": rows if rows is not None else [
                       _mk_row("R01", "开机仰角拍产品", "仰拍"),
                       _mk_row("R02", "数据卡片说话", "卡片"),
                       _mk_row("R03", "候选不算选用"),
                       _mk_row("R04", "转场动效"),
                       _mk_row("R05", "这句已经删掉"),
                   ]},
        "cards": {}, "annotations": annotations or [],
        "stages": {"script": "active"},
        "promptTemplate": "给 R{no} 做画面设计",
    }
    if artifacts:
        episode["artifacts"] = artifacts
    (root / ".studio").mkdir(exist_ok=True)
    (root / ".studio" / "episode.json").write_text(
        json.dumps(episode, ensure_ascii=False, indent=2), encoding="utf-8")
    if shoot_state is not None:
        (root / ".studio" / "shoot.json").write_text(
            json.dumps(shoot_state, ensure_ascii=False, indent=2),
            encoding="utf-8")
    for rel in files:
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"fake-bytes:" + rel.encode("utf-8"))
    return root


def read_shoot_state(root):
    return json.loads((root / ".studio" / "shoot.json").read_text(
        encoding="utf-8"))


def write_shoot_state(root, state):
    (root / ".studio" / "shoot.json").write_text(
        json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


# ================================================================ 面板链路纯函数（工作态 dict 直测）


def _sc_ann(aid, kind="manual", quote="", hint="", ai_type="", ai_brief=""):
    """面板口径的呈现批注（generate_tasks 吃的是工作态 dict 里的这个形状）。"""
    return {"id": aid, "quote": quote, "kind": kind, "shoot_hint": hint,
            "ai_type": ai_type, "ai_brief": ai_brief}


class TestGenerateTasks(unittest.TestCase):
    """补制任务生成：显式、幂等、类型路由（面板链路纯函数，S10 随面板迁移）。"""

    def test_ai批注按ai_type开任务(self):
        state = {"annotations": [
            _sc_ann("R01", "ai", ai_type="card", ai_brief="数据卡"),
            _sc_ann("R02", "ai", ai_type="motion", ai_brief="转场"),
            _sc_ann("R03", "ai", ai_type="aigen", ai_brief="生图"),
        ], "footage": [], "tasks": []}
        added, tasks = handoff.generate_tasks(state)
        self.assertEqual([(t["id"], t["type"], t["ref"]) for t in added],
                         [("t01", "card", "R01"), ("t02", "motion", "R02"),
                          ("t03", "aigen", "R03")])
        self.assertTrue(all(t["state"] == "open" and t["output"] == ""
                            for t in added))
        self.assertEqual(added, tasks)  # 全是新增

    def test_other映射为reshoot并说明需人工定工具(self):
        state = {"annotations": [
            _sc_ann("R01", "ai", ai_type="other", ai_brief="特殊效果")],
            "footage": [], "tasks": []}
        added, _ = handoff.generate_tasks(state)
        self.assertEqual(len(added), 1)
        self.assertEqual(added[0]["type"], "reshoot")
        self.assertEqual(added[0]["note"], "other 需人工定工具")

    def test_缺拍manual开补拍任务_有关联素材不开(self):
        state = {"annotations": [
            _sc_ann("R01", quote="有素材"), _sc_ann("R02", quote="缺拍")],
            "footage": [_mk_footage("f01", "a/R01_x.mp4", ["R01"])],
            "tasks": []}
        added, _ = handoff.generate_tasks(state)
        # R01 有素材关联（哪怕还是候选）→ 不开任务；R02 零关联 → 补拍
        self.assertEqual([(t["type"], t["ref"]) for t in added],
                         [("reshoot", "R02")])
        self.assertNotIn("note", added[0])

    def test_幂等_跑两遍同样结果(self):
        state = {"annotations": [
            _sc_ann("R01", "ai", ai_type="card"),
            _sc_ann("R02", quote="缺拍"),
            _sc_ann("R03", "ai", ai_type="other")],
            "footage": [], "tasks": []}
        added1, tasks1 = handoff.generate_tasks(state)
        snapshot = json.loads(json.dumps(tasks1))  # 深拷贝对照
        added2, tasks2 = handoff.generate_tasks(state)
        self.assertEqual(len(added1), 3)
        self.assertEqual(added2, [])          # 第二遍零新增
        self.assertEqual(tasks2, snapshot)    # 任务清单原样（含 note 字段）

    def test_已有ref不重复生成且不动已有任务(self):
        tasks = [{"id": "t01", "type": "card", "ref": "R01",
                  "state": "doing", "output": "05_AI产出/r01.png"}]
        state = {"annotations": [_sc_ann("R01", "ai", ai_type="card")],
                 "footage": [], "tasks": tasks}
        added, all_tasks = handoff.generate_tasks(state)
        self.assertEqual(added, [])
        self.assertEqual(all_tasks, tasks)    # 状态/产物一个字不动

    def test_手动批注已有素材但未选用不开任务(self):
        """「无任何 footage 关联」才开补拍——有候选素材挂着不算缺拍。"""
        state = {"annotations": [_sc_ann("R01", quote="有候选")],
                 "footage": [_mk_footage("f01", "a/R01_x.mp4", ["R01"])],
                 "tasks": []}
        added, _ = handoff.generate_tasks(state)
        self.assertEqual(added, [])


class TestUpsertEditnote(unittest.TestCase):
    """剪辑批注 upsert（面板链路纯函数）：同 footage_id 覆盖、收敛、校验。"""

    def setUp(self):
        self.state = {"footage": [_mk_footage("f01", "a.mp4", ["R01"]),
                                  _mk_footage("f02", "b.mp4", ["R02"])],
                      "editNotes": [], "tasks": []}

    def test_新增再覆盖_不涨条目(self):
        e1 = shoot_server.upsert_editnote(self.state, "f01", "截 0:03-0:07")
        self.assertEqual(self.state["editNotes"],
                         [{"id": "e01", "footage_id": "f01",
                           "note": "截 0:03-0:07"}])
        e2 = shoot_server.upsert_editnote(self.state, "f01", "改成 0:05-0:09")
        self.assertIs(e2, e1)                     # 同条目就地覆盖
        self.assertEqual(len(self.state["editNotes"]), 1)
        self.assertEqual(self.state["editNotes"][0]["note"], "改成 0:05-0:09")

    def test_多素材各一条_id顺延不缩号(self):
        shoot_server.upsert_editnote(self.state, "f02", "乙")
        shoot_server.upsert_editnote(self.state, "f01", "甲")
        self.assertEqual([n["id"] for n in self.state["editNotes"]],
                         ["e01", "e02"])          # 先到先编号

    def test_历史重复条目收敛为一条(self):
        self.state["editNotes"] = [
            {"id": "e01", "footage_id": "f01", "note": "旧一"},
            {"id": "e02", "footage_id": "f01", "note": "旧二"}]
        shoot_server.upsert_editnote(self.state, "f01", "新批注")
        self.assertEqual(self.state["editNotes"],
                         [{"id": "e01", "footage_id": "f01",
                           "note": "新批注"}])

    def test_非法输入一律拒(self):
        for fid, note in [("f99", "x"), ("", "x"), (None, "x"),
                          ("f01", 123), ("f01", None)]:
            with self.assertRaises(ValueError, msg=(fid, note)):
                shoot_server.upsert_editnote(self.state, fid, note)


# ================================================================ cut 输入编译（episode 口径）


class TestCompileHandoff(unittest.TestCase):
    """cut 输入编译：目录结构、命名、剪辑说明.md 内容、幂等副作用为零。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)

    @staticmethod
    def _full_project(tmp):
        """标准夹具（episode 口径）：R01 两段选用（其一有剪辑批注，评语已消化）；
        R02 选用（换稿未消化）+ card 任务；R03 只有候选；R04 高亮零素材；
        R05 已删不拍（选用素材在册但不复制）。含 transcript 谱系 v1→v2 与
        一条挂错产物（image）的未锚定批注。"""
        rows = [
            _mk_row("R01", "开机仰角拍产品", "仰拍", section="冷开场"),
            _mk_row("R02", "数据卡片说话", "卡片"),
            _mk_row("R03", "候选不算选用"),
            _mk_row("R04", "转场动效", section="收尾"),
            _mk_row("R05", "这句已经删掉", section="收尾"),
        ]
        annotations = [
            _mk_w3c("a1", "评", "三脚架仰拍", start=1,
                    exact=_vh("开机仰角拍产品"), resolved=True),
            _mk_w3c("a2", "换", "留存数据卡上大屏", start=2,
                    exact=_vh("数据卡片说话"), resolved=False),
            _mk_w3c("a3", "亮", "", start=4, exact=_vh("转场动效"),
                    resolved=True),
            _mk_w3c("a4", "删", "", start=5, exact=_vh("这句已经删掉"),
                    resolved=True),
            _mk_w3c("a5", "评", "挂在图片产物上的批注", start=1,
                    artifact_id="img1", resolved=False),
        ]
        artifacts = [
            _mk_artifact("t_v1", "transcript", "逐字稿 v1", "01_素材/v1.md"),
            _mk_artifact("t_v2", "transcript", "逐字稿 v2", "01_素材/v2.md",
                         derived="t_v1"),
            _mk_artifact("img1", "image", "封面配图", "01_素材/封面.png"),
        ]
        shoot_state = {
            "version": 1,
            "footage": [
                _mk_footage("f01", "03_实拍/R01_a.mp4", ["R01"], "selected"),
                _mk_footage("f02", "03_实拍/R01_b.mp4", ["R01"], "selected"),
                _mk_footage("f03", "03_实拍/R02_c.mp4", ["R02"], "selected"),
                _mk_footage("f04", "03_实拍/R03_d.mp4", ["R03"]),
                _mk_footage("f05", "03_实拍/R05_e.mp4", ["R05"], "selected"),
            ],
            "editNotes": [{"id": "e01", "footage_id": "f01",
                           "note": "截 0:03-0:07，接 R02 段后"}],
            "tasks": [{"id": "t01", "type": "card", "ref": "R02",
                       "state": "open", "output": ""}],
            "cutQueue": [], "deliverables": [],
        }
        files = ["03_实拍/R01_a.mp4", "03_实拍/R01_b.mp4",
                 "03_实拍/R02_c.mp4", "03_实拍/R03_d.mp4",
                 "03_实拍/R05_e.mp4"]
        return make_episode_project(tmp, rows=rows, annotations=annotations,
                                    artifacts=artifacts,
                                    shoot_state=shoot_state, files=files)

    def test_目录结构与文件命名_复制非硬链接(self):
        root = self._full_project(self._tmp.name)
        r = handoff.compile_handoff(root)
        base = root / "05_剪辑交接"
        self.assertTrue((base / "素材").is_dir())
        self.assertTrue((base / "剪辑说明.md").is_file())
        # 删句段（R05）的选用素材不复制进交接
        self.assertEqual(sorted(os.listdir(base / "素材")),
                         ["R01_f01_R01_a.mp4", "R01_f02_R01_b.mp4",
                          "R02_f03_R02_c.mp4"])
        # 复制不是硬链接：内容相等、不同 inode、素材本体原位未动
        src = root / "03_实拍" / "R01_a.mp4"
        dst = base / "素材" / "R01_f01_R01_a.mp4"
        self.assertEqual(src.read_bytes(), dst.read_bytes())
        self.assertFalse(os.path.samefile(src, dst))
        self.assertTrue(src.is_file())
        self.assertEqual(r["dir"], str(base))

    def test_说明md_头部与逐段清单(self):
        root = self._full_project(self._tmp.name)
        md = handoff.compile_handoff(root)["md"]
        self.assertTrue(md.startswith("# 剪辑说明"))
        self.assertIn("一期：一期标题", md)
        self.assertIn("定稿：逐字稿 `逐字稿.md`（指纹一致）", md)
        self.assertIn("定稿产物谱系最新版：`逐字稿 v2（01_素材/v2.md）`", md)
        self.assertIn("生成时间：", md)
        self.assertIn("## 逐段清单", md)
        # 段标题：Rxx · 句N「口播摘句」
        self.assertIn("### R01 · 句1「开机仰角拍产品」", md)
        # 拍什么/怎么拍（评语映射）+ 批注状态（已消化）
        self.assertIn("怎么拍：三脚架仰拍", md)
        self.assertIn("批注状态：已消化", md)
        # 换稿映射 + 未消化
        self.assertIn("拍什么（换稿）：留存数据卡上大屏", md)
        self.assertIn("批注状态：未消化 1 条", md)
        self.assertIn("- 素材 `R01_f01_R01_a.mp4`（源：03_实拍/R01_a.mp4）", md)
        self.assertIn("剪辑批注：截 0:03-0:07，接 R02 段后", md)  # note 原文
        self.assertIn("剪辑批注：（未写", md)            # f02/f03 没写批注
        # 同段多段全放，且按 footage 顺序
        self.assertLess(md.index("R01_f01_R01_a.mp4"),
                        md.index("R01_f02_R01_b.mp4"))
        # 段顺序：R01 段在 R02 段前
        self.assertLess(md.index("### R01"), md.index("### R02"))
        # 逐段清单不收缺口段（R03 有候选但没选用；R04 零素材）与删句段（R05）
        self.assertNotIn("### R03", md)
        self.assertNotIn("### R04", md)
        self.assertNotIn("### R05", md)

    def test_说明md_任务引用type_state_output(self):
        root = self._full_project(self._tmp.name)
        # 给 R02 的任务回填产物 + 置 done，验证 md 引用跟着走
        state = read_shoot_state(root)
        state["tasks"][0]["state"] = "done"
        state["tasks"][0]["output"] = "05_AI产出/r02_card.png"
        write_shoot_state(root, state)
        md = handoff.compile_handoff(root)["md"]
        self.assertIn("补制任务 t01 · card · done · 产物：05_AI产出/r02_card.png",
                      md)

    def test_说明md_缺口段(self):
        root = self._full_project(self._tmp.name)
        r = handoff.compile_handoff(root)
        md = r["md"]
        self.assertEqual(r["missing"], ["R03", "R04"])  # 按段顺序
        self.assertEqual(r["missing_count"], 2)
        gap = md.split("## 缺口", 1)[1].split("## 已删不拍", 1)[0]
        self.assertIn("R03 · 句3「候选不算选用」", gap)
        self.assertIn("R04 · 句4「转场动效」", gap)
        self.assertIn("拍什么：口播「候选不算选用」", gap)

    def test_说明md_已删不拍段(self):
        root = self._full_project(self._tmp.name)
        r = handoff.compile_handoff(root)
        md = r["md"]
        self.assertEqual(r["deleted"], ["R05"])
        self.assertIn("汇总：逐段 2 · 缺口 2 · 已删不拍 1", md)
        cut_seg = md.split("## 已删不拍", 1)[1].split("## 未锚定批注", 1)[0]
        self.assertIn("R05 · 句5「这句已经删掉」", cut_seg)
        self.assertIn("已删不拍", cut_seg)
        # 删句段挂了选用素材 → 提示人工确认去留
        self.assertIn("03_实拍/R05_e.mp4", cut_seg)
        self.assertIn("去留请人工确认", cut_seg)
        self.assertNotIn("R05_f05_R05_e.mp4", md)  # 删句素材不复制进交接

    def test_说明md_未锚定批注段(self):
        root = self._full_project(self._tmp.name)
        r = handoff.compile_handoff(root)
        self.assertEqual(r["unanchored_count"], 1)
        md = r["md"]
        tail = md.split("## 未锚定批注", 1)[1].split(
            "## 给 cut 的输入说明", 1)[0]
        self.assertIn("a5（挂在 img1）评：挂在图片产物上的批注", tail)
        self.assertIn("非逐字稿", tail)

    def test_说明md_给cut的输入说明(self):
        root = self._full_project(self._tmp.name)
        md = handoff.compile_handoff(root)["md"]
        tail = md.split("## 给 cut 的输入说明", 1)[1]
        self.assertIn(str((root / "05_剪辑交接" / "素材").resolve()), tail)
        self.assertIn("本清单用法", tail)
        self.assertIn("不回读 episode 与 shoot 工作态", tail)

    def test_多段共用素材只复制一份_两段都列(self):
        rows = [_mk_row("R01", "甲"), _mk_row("R03", "乙")]
        shoot_state = {"version": 1, "footage": [
            _mk_footage("f01", "a/R01R03双命中.mp4", ["R01", "R03"],
                        "selected")],
            "editNotes": [], "tasks": [], "cutQueue": [], "deliverables": []}
        root = make_episode_project(self._tmp.name, rows=rows,
                                    shoot_state=shoot_state,
                                    files=["a/R01R03双命中.mp4"])
        r = handoff.compile_handoff(root)
        # owner = 段顺序最前者 → 命名用 R01；只复制一份
        self.assertEqual([c["copy_name"] for c in r["copied"]],
                         ["R01_f01_R01R03双命中.mp4"])
        md = r["md"]
        r01 = md.split("### R01", 1)[1].split("### R03", 1)[0]
        r03 = md.split("### R03", 1)[1].split("## 缺口", 1)[0]
        self.assertIn("R01_f01_R01R03双命中.mp4", r01)
        self.assertIn("R01_f01_R01R03双命中.mp4", r03)   # 两段清单都引用

    def test_无selected全走缺口_素材目录空(self):
        shoot_state = {"version": 1, "footage": [
            _mk_footage("f01", "a/R01_x.mp4", ["R01"])],
            "editNotes": [], "tasks": [], "cutQueue": [], "deliverables": []}
        root = make_episode_project(
            self._tmp.name,
            rows=[_mk_row("R01", "只有候选")],
            shoot_state=shoot_state, files=["a/R01_x.mp4"])
        r = handoff.compile_handoff(root)
        self.assertEqual(r["missing"], ["R01"])
        self.assertEqual(r["copied"], [])
        self.assertEqual(os.listdir(root / "05_剪辑交接" / "素材"), [])
        md = r["md"]
        self.assertIn("缺口 1", md)
        self.assertIn("R01 · 句1「只有候选」", md.split("## 缺口", 1)[1])
        self.assertNotIn("- 素材 `", md)               # 一段素材都没进逐段

    def test_选用但未挂段的素材_不复制_尾部提醒(self):
        shoot_state = {"version": 1, "footage": [
            _mk_footage("f01", "a/R01_x.mp4", ["R01"], "selected"),
            _mk_footage("f02", "a/未挂.mp4", [], "selected")],
            "editNotes": [], "tasks": [], "cutQueue": [], "deliverables": []}
        root = make_episode_project(
            self._tmp.name, rows=[_mk_row("R01", "正常")],
            shoot_state=shoot_state, files=["a/R01_x.mp4", "a/未挂.mp4"])
        r = handoff.compile_handoff(root)
        self.assertEqual(r["loose"], ["f02"])
        self.assertEqual([c["copy_name"] for c in r["copied"]],
                         ["R01_f01_R01_x.mp4"])          # 未挂段的不复制
        self.assertIn("1 段选用素材未挂任何 Rxx 段", r["md"])

    def test_源文件缺失_标记不复制_其余照常(self):
        root = self._full_project(self._tmp.name)
        (root / "03_实拍" / "R01_a.mp4").unlink()  # 拍完又清理掉了一段
        r = handoff.compile_handoff(root)
        by_name = {c["copy_name"]: c for c in r["copied"]}
        self.assertFalse(by_name["R01_f01_R01_a.mp4"]["exists"])
        self.assertTrue(by_name["R01_f02_R01_b.mp4"]["exists"])
        self.assertIn("源文件缺失，未复制", r["md"])

    def test_dry_run零写盘(self):
        root = self._full_project(self._tmp.name)
        ep_before = (root / ".studio" / "episode.json").read_bytes()
        st_before = (root / ".studio" / "shoot.json").read_bytes()
        md_before = (root / "逐字稿.md").read_bytes()
        r = handoff.compile_handoff(root, dry_run=True)
        self.assertTrue(r["dry_run"])
        self.assertFalse((root / "05_剪辑交接").exists())   # 目录都没建
        self.assertEqual((root / ".studio" / "episode.json").read_bytes(),
                         ep_before)
        self.assertEqual((root / ".studio" / "shoot.json").read_bytes(),
                         st_before)
        self.assertEqual((root / "逐字稿.md").read_bytes(), md_before)
        self.assertEqual(len(r["copied"]), 3)               # 内容照常返回
        self.assertIn("## 逐段清单", r["md"])

    def test_指纹不符拒编译(self):
        root = self._full_project(self._tmp.name)
        (root / "逐字稿.md").write_bytes((MD_TEXT + "外部改动\n").encode("utf-8"))
        with self.assertRaises(ValueError):
            handoff.compile_handoff(root)
        self.assertFalse((root / "05_剪辑交接").exists())   # 一个字没写

    def test_episode缺失拒编译(self):
        root = Path(self._tmp.name)
        root.mkdir(exist_ok=True)
        with self.assertRaises(ValueError):
            handoff.compile_handoff(root)

    def test_旧旁车工作态拒收_零兼容(self):
        # draft 时代旁车混进工作态位置 → 明确拒收（不做格式翻译）
        root = make_episode_project(self._tmp.name, rows=[_mk_row("R01", "甲")])
        (root / ".studio" / "shoot.json").write_text(json.dumps({
            "version": 1, "source_sha256": "x" * 64, "annotations": [],
            "footage": []}), encoding="utf-8")
        with self.assertRaises(ValueError):
            handoff.compile_handoff(root)


class TestCli(unittest.TestCase):
    """CLI 入口：自动定位 episode、退出码。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)

    def test_run_自动定位episode并产出(self):
        root = TestCompileHandoff._full_project(self._tmp.name)
        self.assertEqual(handoff.run(str(root)), 0)
        self.assertTrue((root / "05_剪辑交接" / "剪辑说明.md").is_file())

    def test_run_缺episode退1(self):
        root = Path(self._tmp.name)
        root.mkdir(exist_ok=True)
        self.assertEqual(handoff.run(str(root)), 1)

    def test_run_指纹不符退1且不落盘(self):
        root = TestCompileHandoff._full_project(self._tmp.name)
        (root / "逐字稿.md").write_bytes((MD_TEXT + "改动\n").encode("utf-8"))
        self.assertEqual(handoff.run(str(root)), 1)
        self.assertFalse((root / "05_剪辑交接").exists())


# ================================================================ 面板服务端（旧旁车链路，S10 收官批迁移）


def _sc_sidecar_ann(aid, kind="manual", quote="", ai_type="", ai_brief=""):
    """旁车呈现批注（面板服务端测试用）。"""
    return {"id": aid, "block_hash": "ab12cd34ef"[:10], "quote": quote,
            "occurrence": 1, "kind": kind, "shoot_hint": "",
            "ai_type": ai_type, "ai_brief": ai_brief, "status": "open",
            "created": "2026-11-05T10:00:00"}


def make_sidecar_project(tmp, files=(), footage=None):
    """造假旁车项目：定稿 md + 旁车 shoot.json（指纹配套）+ 素材文件。
    仅供面板服务端测试（S11/M4 起面板链路待迁移）。返回项目根 Path。"""
    root = Path(tmp)
    (root / "定稿.md").write_bytes(MD_TEXT.encode("utf-8"))
    sha = hashlib.sha256(MD_TEXT.encode("utf-8")).hexdigest()
    state = {
        "version": 1, "source_sha256": sha, "locked": True,
        "annotations": [
            _sc_sidecar_ann("R01", quote="开机仰角拍产品"),
            _sc_sidecar_ann("R02", "ai", quote="数据卡片", ai_type="card",
                            ai_brief="数据卡"),
        ],
        "plan": {"checklist_md": "", "ai_tasks_md": ""},
        "footage": footage if footage is not None else [],
        "editNotes": [], "tasks": [],
    }
    (root / "定稿.md.shoot.json").write_text(
        json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    for rel in files:
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"fake-bytes:" + rel.encode("utf-8"))
    return root


def read_state(root):
    return json.loads((root / "定稿.md.shoot.json").read_text(encoding="utf-8"))


class TestServerCutApi(unittest.TestCase):
    """HTTP API（真服务随机端口）：剪辑批注 / 任务生成照旧；compile 端点已退役。"""

    @classmethod
    def setUpClass(cls):
        cls.srv = shoot_server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever,
                                      daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        shoot_server.reset_ctx()
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)

    def _req(self, method, path, body=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            url, data=data, method=method,
            headers={"Content-Type": "application/json"} if data else {})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def _open(self, root):
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        return d

    def _basic_project(self):
        return make_sidecar_project(
            self._tmp.name, files=["a/R01_x.mp4"],
            footage=[_mk_footage("f01", "a/R01_x.mp4", ["R01"], "selected")])

    def test_editnote_upsert与落盘(self):
        root = self._basic_project()
        self._open(root)
        s, d = self._req("POST", "/api/editnote",
                         {"footage_id": "f01", "note": "截 0:03-0:07"})
        self.assertEqual(s, 200)
        self.assertEqual(d["editnote"]["id"], "e01")
        s, d = self._req("POST", "/api/editnote",
                         {"footage_id": "f01", "note": "改成 0:05-0:09"})
        self.assertEqual(s, 200)
        notes = read_state(root)["editNotes"]
        self.assertEqual(len(notes), 1)               # upsert：同素材覆盖
        self.assertEqual(notes[0]["note"], "改成 0:05-0:09")
        # 未知素材 → 400；note 非字符串 → 400
        s, d = self._req("POST", "/api/editnote",
                         {"footage_id": "f99", "note": "x"})
        self.assertEqual(s, 400)
        s, d = self._req("POST", "/api/editnote", {"footage_id": "f01"})
        self.assertEqual(s, 400)

    def test_editnote_sha拦截(self):
        root = self._basic_project()
        self._open(root)
        (root / "定稿.md").write_bytes((MD_TEXT + "外部改动\n").encode("utf-8"))
        s, d = self._req("POST", "/api/editnote",
                         {"footage_id": "f01", "note": "x"})
        self.assertEqual(s, 409)
        self.assertEqual(read_state(root)["editNotes"], [])  # 一个字没写

    def test_任务生成幂等与查询(self):
        root = self._basic_project()
        self._open(root)
        s, d = self._req("POST", "/api/tasks/generate", {})
        self.assertEqual(s, 200)
        self.assertEqual(d["added_count"], 1)   # R01 有关联不开；R02 AI→card
        self.assertEqual([t["type"] for t in d["added"]], ["card"])
        self.assertEqual(d["added"][0]["ref"], "R02")
        self.assertEqual(read_state(root)["tasks"], d["tasks"])
        s, d = self._req("GET", "/api/tasks")
        self.assertEqual(s, 200)
        self.assertEqual(d["task_count"], 1)
        self.assertEqual(d["tasks"][0]["type"], "card")
        s, d = self._req("POST", "/api/tasks/generate", {})  # 重跑幂等
        self.assertEqual(s, 200)
        self.assertEqual(d["added_count"], 0)
        self.assertEqual(len(d["tasks"]), 1)

    def test_handoff_compile端点退役_episode口径(self):
        """S11/M4：剪辑交接编译切 episode 口径，面板 compile 端点干净退役（410）
        ——不再拿旁车数据源代编译，避免半迁移态静默出错；CLI 是唯一编译入口。"""
        root = self._basic_project()
        self._open(root)
        s, d = self._req("POST", "/api/handoff/compile", {})
        self.assertEqual(s, 410)
        self.assertIn("episode", d["error"])
        self.assertIn("剪辑交接.py", d["error"])
        self.assertFalse((root / "05_剪辑交接").exists())  # 面板端点不代编译

    def test_未设项目新路由全400(self):
        for method, path, body in [
                ("POST", "/api/editnote", {"footage_id": "f01", "note": "x"}),
                ("POST", "/api/tasks/generate", {}),
                ("POST", "/api/handoff/compile", {}),
                ("GET", "/api/tasks", None)]:
            s, d = self._req(method, path, body)
            self.assertEqual(s, 400, path)
            self.assertIn("未设置项目", d["error"])


if __name__ == "__main__":
    unittest.main()
