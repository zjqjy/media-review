"""素材回收匹配（S11/M4 episode 口径）+ shoot 面板服务端单测。

素材回收侧：episode 原生数据源——
  - episode.json 夹具（script.rows + W3C annotations + artifacts 谱系）手工构造；
  - 文件名 Rxx 约定匹配（大小写/全半角宽容、后随数字防误吃）、双 id 挂接、
    unmatched 报告、幂等重跑、--dry-run、逐字稿指纹拦截、写 .studio/shoot.json 工作态；
  - 呈现批注语义映射（删/换/评/亮 → 拍什么/怎么拍/注意事项）与锚定回落单测；
  - draft 时代 `<定稿md>.shoot.json` 旁车已退役：素材回收不再读取（零兼容层）。
面板服务端侧（旧旁车链路，S10 收官批迁移）：文件名匹配器不再喂旁车，相关用例
改为预置 footage 夹具直测 API；find_sidecar 定位测试保留（未迁移的面板链路脚本
shoot_server/剪映草稿/粗拼小样/剪辑加工/读回草稿 仍在用）。

不测真实视频时长（夹具是空文件，ffmpeg 探不到），只测 Duration 解析纯函数。
"""
import os
import sys

# ——先把标准库 select 钉进 sys.modules（必须在 import urllib / shoot_server 之前）——
# 地雷：cut/scripts/select.py（素材初选 CLI）与标准库 select 同名。同进程里先跑的
# test_jy_draft / test_silence_trim 会把 cut/scripts 插到 sys.path 前列，本文件随后
# import urllib→socket→selectors→import select 时拿到的是那个假 select，导致
# ThreadingHTTPServer 的 serve_forever 线程 AttributeError，全部 HTTP 测试超时。
# 解法：临时摘掉所有含 select.py 的路径目录，import 真 select，再原样放回。
import pathlib  # noqa: E402

_shadow_dirs = [p for p in sys.path
                if p and os.path.isfile(os.path.join(p, "select.py"))]
if _shadow_dirs:
    sys.path[:] = [p for p in sys.path if p not in _shadow_dirs]
import select  # noqa: E402 —— 真·标准库
assert hasattr(select, "select"), "标准库 select 被 cut/scripts/select.py 遮蔽"
sys.path.extend(_shadow_dirs)  # 原样放回，别影响其他测试的导入环境

import hashlib
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "skill" / "media" / "shoot" / "scripts"))

import 素材回收 as recycle  # noqa: E402
import shoot_server  # noqa: E402

MD_TEXT = "逐字稿定稿文本\n"


# ================================================================ episode 夹具（S11/M4 口径）


def _vh(voice):
    """句锚 hash：与插件 script_md.js voiceHashOf 同源（sha256 前 12 位 hex）。"""
    return hashlib.sha256(voice.encode("utf-8")).hexdigest()[:12]


def _mk_row(no, voice, visual="", section="冷开场"):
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


DEFAULT_ROWS = [
    _mk_row("R01", "开机仰角拍产品", "仰拍"),
    _mk_row("R02", "数据卡片说话", "卡片"),
    _mk_row("R03", "关机特写", "特写"),
    _mk_row("R04", "桌面全景", "俯拍"),
    _mk_row("R05", "转场动效", ""),
]


def make_episode_project(tmp, files=(), rows=None, annotations=None,
                         artifacts=None, shoot_state=None, md_text=None,
                         md_path="逐字稿.md", multi_episode=()):
    """造 episode 一期项目：逐字稿 md（字节写防换行翻译动指纹）
    + .studio/episode.json（指纹配套）+ 可选 .studio/shoot.json 工作态 + 素材空文件。
    multi_episode：额外的一期子目录名（测多期消歧）。返回项目根 Path。"""
    root = Path(tmp)
    text = md_text if md_text is not None else MD_TEXT
    (root / md_path).write_bytes(text.encode("utf-8"))
    sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
    episode = {
        "version": 1, "rev": 1, "title": "一期标题",
        "script": {"mdPath": md_path, "sha256": sha,
                   "rows": rows if rows is not None else DEFAULT_ROWS},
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
        p.write_bytes(b"")  # 空文件足够——匹配只看文件名
    for sub in multi_episode:
        d = root / sub / ".studio"
        d.mkdir(parents=True, exist_ok=True)
        (d / "episode.json").write_text(
            json.dumps(episode, ensure_ascii=False, indent=2),
            encoding="utf-8")
    return root


def read_shoot_state(root):
    return json.loads((root / ".studio" / "shoot.json").read_text(
        encoding="utf-8"))


# ================================================================ 匹配内核


class TestIdInName(unittest.TestCase):
    """匹配内核：宽容度与防误吃（文件名 Rxx 约定，S11/M4 起保留不变）。"""

    def test_大小写与全半角宽容(self):
        self.assertTrue(recycle.id_in_name("R03", "R03_开机仰角.mp4"))
        self.assertTrue(recycle.id_in_name("R03", "r03_开机仰角.MP4"))
        self.assertTrue(recycle.id_in_name("R05", "Ｒ０５_全角.mp4"))
        self.assertTrue(recycle.id_in_name("R04", "r04_小写.JPG"))

    def test_后随数字不命中(self):
        # R01 不能吃进 R010；R1 不能吃进 R12
        self.assertFalse(recycle.id_in_name("R01", "R010_混淆.mp4"))
        self.assertFalse(recycle.id_in_name("R1", "R12_混淆.mp4"))

    def test_前随字符不设限_双命中文件两头命中(self):
        self.assertTrue(recycle.id_in_name("R01", "R01R03双命中.mp4"))
        self.assertTrue(recycle.id_in_name("R03", "R01R03双命中.mp4"))

    def test_多命中按段顺序(self):
        hits = recycle.match_file_to_anns(
            "R01R03双命中.mp4", ["R01", "R02", "R03"])
        self.assertEqual(hits, ["R01", "R03"])


# ================================================================ 呈现批注语义映射与锚定


class TestRowViews(unittest.TestCase):
    """episode 批注 → 拍什么/怎么拍/注意事项 的映射与锚定回落。"""

    def test_无批注默认拍什么(self):
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": []}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(unanchored, [])
        v3 = views[2]
        self.assertEqual(v3["id"], "R03")
        self.assertEqual(v3["line"], 3)
        self.assertIn("拍什么：口播「关机特写」", v3["shoot"])
        self.assertIn("画面：特写", v3["shoot"])
        self.assertFalse(v3["skip"])
        self.assertTrue(v3["resolved"])

    def test_删换评亮四类映射(self):
        anns = [
            _mk_w3c("a2", "换", "留存数据卡上大屏", start=2,
                    exact=_vh("数据卡片说话"), resolved=False),
            _mk_w3c("a1", "评", "三脚架仰拍", start=1,
                    exact=_vh("开机仰角拍产品"), resolved=True),
            _mk_w3c("a3", "亮", "给足特写", start=4,
                    exact=_vh("桌面全景"), resolved=True),
            _mk_w3c("a4", "删", "", start=5,
                    exact=_vh("转场动效"), resolved=True),
        ]
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": anns}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(unanchored, [])
        # 换 → 拍什么（换稿）
        self.assertIn("拍什么（换稿）：留存数据卡上大屏", views[1]["shoot"])
        self.assertFalse(views[1]["resolved"])
        # 评 → 怎么拍（旧链路 shoot_hint 同位）
        self.assertIn("怎么拍：三脚架仰拍", views[0]["shoot"])
        self.assertTrue(views[0]["resolved"])
        # 亮 → 重点句强调
        self.assertIn("重点句：画面给足强调（给足特写）", views[3]["shoot"])
        # 删 → 已删不拍 + skip
        self.assertIn("已删不拍", views[4]["shoot"])
        self.assertTrue(views[4]["skip"])
        self.assertEqual([v["id"] for v in views if v["skip"]], ["R05"])

    def test_句号锚与hash回落(self):
        # 句号越界 → 句锚 hash 在全部行里唯一命中 → 回落成功
        anns = [_mk_w3c("a1", "评", "x", start=99, exact=_vh("关机特写"))]
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": anns}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(unanchored, [])
        self.assertEqual(views[2]["marks"][0]["hit"], "hash回落")
        # 句号在范围内但 hash 对不上（句子被整句改写）→ 按句号采信并如实标注
        anns = [_mk_w3c("a1", "评", "x", start=1, exact=_vh("别的句子"))]
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": anns}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(views[0]["marks"][0]["hit"],
                         "句号锚（hash 对不上——句子已改写，按句号采信）")

    def test_引文文本回落_旧迁移形状(self):
        # exact 是引文文本（非 12 hex）：句号越界 → 全行找唯一包含句
        anns = [_mk_w3c("a1", "评", "x", start=99, exact="关机特写")]
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": anns}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(unanchored, [])
        self.assertEqual(views[2]["marks"][0]["hit"], "引文回落")
        # 全无引文凭据且句号越界 → 未锚定
        anns = [_mk_w3c("a1", "评", "x", start=99, exact="")]
        ep = {"script": {"rows": DEFAULT_ROWS}, "annotations": anns}
        _, unanchored = recycle.build_row_views(ep)
        self.assertEqual(len(unanchored), 1)
        self.assertIn("句号越界", unanchored[0]["reason"])

    def test_产物批注只认transcript_其余未锚定(self):
        arts = [_mk_artifact("t1", "transcript", "逐字稿 v1", "a.md"),
                _mk_artifact("i1", "image", "封面", "b.png")]
        ep = {"script": {"rows": DEFAULT_ROWS}, "artifacts": arts,
              "annotations": [
                  _mk_w3c("a1", "评", "挂逐字稿", start=2,
                          exact=_vh("数据卡片说话"), artifact_id="t1"),
                  _mk_w3c("a2", "评", "挂图片", start=1, artifact_id="i1"),
                  _mk_w3c("a3", "评", "挂不存在的产物", start=1,
                          artifact_id="ghost")]}
        views, unanchored = recycle.build_row_views(ep)
        self.assertEqual(views[1]["marks"][0]["hit"], "句号锚")
        self.assertEqual([u["ann_id"] for u in unanchored], ["a2", "a3"])

    def test_定稿谱系最新版(self):
        ep = {"artifacts": [
            _mk_artifact("t_v1", "transcript", "逐字稿 v1", "v1.md"),
            _mk_artifact("t_v2", "transcript", "逐字稿 v2", "v2.md",
                         derived="t_v1"),
            _mk_artifact("i1", "image", "封面", "b.png")]}
        latest = recycle.latest_transcripts(ep)
        self.assertEqual([a["id"] for a in latest], ["t_v2"])  # 末端=最新版


# ================================================================ CLI 全链路


class TestMatchCli(unittest.TestCase):
    """CLI 全链路（episode 口径）：匹配 → 挂接工作态 → 报告 → 幂等。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)

    def test_精确匹配挂候选(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/R01_a.mp4", "拍摄素材/R02_b.mp4"])
        self.assertEqual(recycle.run(str(root)), 0)
        st = read_shoot_state(root)
        self.assertEqual(len(st["footage"]), 2)
        f1 = next(f for f in st["footage"] if f["file"].endswith("R01_a.mp4"))
        self.assertEqual(f1["ann_ids"], ["R01"])
        self.assertEqual(f1["state"], "candidate")
        self.assertEqual(f1["match"], "filename")
        self.assertEqual(f1["id"], "f01")
        # 相对路径用 posix 分隔，且相对项目根
        self.assertEqual(f1["file"], "拍摄素材/R01_a.mp4")

    def test_双命中与一条id多文件(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/R01_a.mp4", "拍摄素材/R01R03双命中.mp4"])
        self.assertEqual(recycle.run(str(root)), 0)
        st = read_shoot_state(root)
        dbl = next(f for f in st["footage"] if "双命中" in f["file"])
        self.assertEqual(dbl["ann_ids"], ["R01", "R03"])
        # R01 命中两个文件 → 全部挂候选
        r01 = [f for f in st["footage"] if "R01" in f["ann_ids"]]
        self.assertEqual(len(r01), 2)
        self.assertTrue(all(f["state"] == "candidate" for f in r01))

    def test_大小写全角命中_后随数字不命中(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/r04_小写.JPG", "拍摄素材/Ｒ０５_全角.mp4",
            "拍摄素材/R010_混淆.mp4"])
        self.assertEqual(recycle.run(str(root)), 0)
        st = read_shoot_state(root)
        by_ann = {}
        for f in st["footage"]:
            for aid in f["ann_ids"]:
                by_ann.setdefault(aid, []).append(f["file"])
        self.assertEqual(by_ann.get("R04"), ["拍摄素材/r04_小写.JPG"])
        self.assertEqual(by_ann.get("R05"), ["拍摄素材/Ｒ０５_全角.mp4"])
        # R010_混淆.mp4 不该挂到 R01 → 不进 footage，只进报告
        self.assertNotIn("R01", by_ann)
        report = (root / "素材回收报告.md").read_text(encoding="utf-8")
        self.assertIn("R010_混淆.mp4", report)

    def test_未匹配进报告_建议列留空(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/random1.mp4", "拍摄素材/random2.png"])
        self.assertEqual(recycle.run(str(root)), 0)
        # 没命中就不挂接——零挂接时工作态压根不落盘（保持缺省骨架语义）
        self.assertFalse((root / ".studio" / "shoot.json").exists())
        report = (root / "素材回收报告.md").read_text(encoding="utf-8")
        self.assertIn("random1.mp4", report)
        self.assertIn("random2.png", report)
        self.assertIn("建议", report)          # 建议列表头在，列内容留给 AI 填
        self.assertIn("未匹配 2", report)

    def test_删句命中报告标注请人工确认(self):
        # R05 挂「删」批注 → 该句不拍；文件名命中的素材照常挂候选，但报告标注
        anns = [_mk_w3c("a1", "删", "", start=5, exact=_vh("转场动效"))]
        root = make_episode_project(self._tmp.name, annotations=anns,
                                    files=["拍摄素材/R05_e.mp4"])
        self.assertEqual(recycle.run(str(root)), 0)
        st = read_shoot_state(root)
        self.assertEqual([f["ann_ids"] for f in st["footage"]], [["R05"]])
        report = (root / "素材回收报告.md").read_text(encoding="utf-8")
        self.assertIn("已删句", report)

    def test_幂等重跑不重复挂接(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/R01_a.mp4", "拍摄素材/random1.mp4"])
        self.assertEqual(recycle.run(str(root)), 0)
        first = read_shoot_state(root)
        self.assertEqual(len(first["footage"]), 1)
        self.assertEqual(recycle.run(str(root)), 0)  # 第二遍
        second = read_shoot_state(root)
        self.assertEqual(second["footage"], first["footage"])  # 原样，无重复
        # 已选用状态不被重跑冲掉
        second["footage"][0]["state"] = "selected"
        (root / ".studio" / "shoot.json").write_text(
            json.dumps(second, ensure_ascii=False, indent=2), encoding="utf-8")
        self.assertEqual(recycle.run(str(root)), 0)
        self.assertEqual(read_shoot_state(root)["footage"][0]["state"],
                         "selected")

    def test_dry_run不写盘(self):
        root = make_episode_project(self._tmp.name,
                                    files=["拍摄素材/R01_a.mp4"])
        self.assertEqual(recycle.run(str(root), dry_run=True), 0)
        self.assertFalse((root / ".studio" / "shoot.json").exists())  # 工作态没建
        self.assertFalse((root / "素材回收报告.md").exists())        # 报告没落

    def test_指纹不符拒写(self):
        root = make_episode_project(self._tmp.name,
                                    files=["拍摄素材/R01_a.mp4"])
        (root / "逐字稿.md").write_bytes((MD_TEXT + "外部改动\n").encode("utf-8"))
        self.assertEqual(recycle.run(str(root)), 1)
        self.assertFalse((root / ".studio" / "shoot.json").exists())  # 一个字没写

    def test_缺episode报错(self):
        root = Path(self._tmp.name)
        root.mkdir(exist_ok=True)
        self.assertEqual(recycle.run(str(root)), 1)

    def test_旧旁车工作态拒收_零兼容(self):
        # draft 时代旁车混进工作态位置 → 明确拒收（不做格式翻译）
        root = make_episode_project(self._tmp.name)
        (root / ".studio" / "shoot.json").write_text(json.dumps({
            "version": 1, "source_sha256": "x" * 64, "annotations": [],
            "footage": []}), encoding="utf-8")
        self.assertEqual(recycle.run(str(root)), 1)

    def test_footage_dir限定扫描范围(self):
        root = make_episode_project(self._tmp.name, files=[
            "拍摄素材/R01_a.mp4", "不要扫/R02_b.mp4"])
        self.assertEqual(recycle.run(str(root), footage_dir="拍摄素材"), 0)
        st = read_shoot_state(root)
        self.assertEqual([f["file"] for f in st["footage"]],
                         ["拍摄素材/R01_a.mp4"])

    def test_footage_dir逃出项目根被拒(self):
        root = make_episode_project(self._tmp.name,
                                    files=["拍摄素材/R01_a.mp4"])
        self.assertEqual(recycle.run(str(root), footage_dir="../外面"), 1)
        self.assertFalse((root / ".studio" / "shoot.json").exists())

    def test_多期项目报错需消歧_hint可定位(self):
        root = make_episode_project(
            self._tmp.name, files=["拍摄素材/R01_a.mp4"],
            multi_episode=("第二期",))
        # 顶层 episode + 子目录一期并存 → 顶层优先命中，不报错
        self.assertEqual(recycle.run(str(root)), 0)
        # 只留子目录一期 → 递归唯一也认
        (root / ".studio" / "episode.json").unlink()
        self.assertEqual(recycle.run(str(root)), 0)
        # 两期并存且顶层没有 → 报错让用户 --episode 消歧
        (root / "第三期" / ".studio").mkdir(parents=True)
        (root / "第三期" / ".studio" / "episode.json").write_text(
            (root / "第二期" / ".studio" / "episode.json").read_text(
                encoding="utf-8"), encoding="utf-8")
        self.assertEqual(recycle.run(str(root)), 1)
        # --episode 给期目录 → 正常跑通
        self.assertEqual(
            recycle.run(str(root), episode_hint="第二期"), 0)
        # --episode 给 episode.json 文件 → 同样可用
        self.assertEqual(
            recycle.run(str(root),
                        episode_hint=str(root / "第二期" / ".studio"
                                         / "episode.json")), 0)


class TestReportAndInfra(unittest.TestCase):
    """报告辅助 + 定位基础设施。"""

    def test_解析ffmpeg时长(self):
        self.assertEqual(
            recycle.parse_ffmpeg_duration("Duration: 00:01:02.34, start: 0"),
            62.34)
        self.assertEqual(recycle.parse_ffmpeg_duration("没有 Duration"),
                         None)

    # ——以下 find_sidecar 三例：S11/M4 起素材回收/剪辑交接 CLI 已不走旁车，
    # 保留测试只为未迁移的面板链路脚本（shoot_server/剪映草稿/粗拼小样/
    # 剪辑加工/读回草稿）共用定位基建不回退；随 S10 收官批一并退役。——

    def test_旁车定位_唯一顶层(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_sidecar_project(tmp)
            md, side = recycle.find_sidecar(root)
            self.assertEqual(side.name, "定稿.md.shoot.json")
            self.assertEqual(md.name, "定稿.md")

    def test_旁车定位_多份要消歧(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_sidecar_project(tmp)
            (root / "定稿2.md").write_text(MD_TEXT, encoding="utf-8")
            (root / "定稿2.md.shoot.json").write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):
                recycle.find_sidecar(root)
            md, side = recycle.find_sidecar(root, "定稿2.md")  # --md 消歧
            self.assertEqual(side.name, "定稿2.md.shoot.json")

    def test_旁车定位_递归兜底(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sub = root / "项目A"
            sub.mkdir()
            (sub / "定稿.md").write_text(MD_TEXT, encoding="utf-8")
            (sub / "定稿.md.shoot.json").write_text("{}", encoding="utf-8")
            md, side = recycle.find_sidecar(root)
            self.assertEqual(side.parent, sub)


# ================================================================ 面板服务端（旧旁车链路，S10 收官批迁移）


def _mk_ann(aid, kind="manual", quote="", hint="", ai_type="", ai_brief=""):
    """按冻结 schema v1 造一条旁车呈现批注（仅面板服务端测试在用）。"""
    return {"id": aid, "block_hash": "ab12cd34ef"[:10], "quote": quote,
            "occurrence": 1, "kind": kind, "shoot_hint": hint,
            "ai_type": ai_type, "ai_brief": ai_brief, "status": "open",
            "created": "2026-11-05T10:00:00"}


def _mk_footage(fid, file, ann_ids, state="candidate"):
    return {"id": fid, "file": file, "ann_ids": ann_ids, "state": state,
            "match": "filename", "note": ""}


def make_sidecar_project(tmp, files=(), footage=None, anns=None):
    """造假旁车项目：定稿 md + 旁车 shoot.json（指纹配套）+ 素材空文件。
    仅供面板服务端测试（S11/M4 起面板链路待迁移）。返回项目根 Path。"""
    root = Path(tmp)
    # md 用字节写：write_text 在 Windows 会把 \n 翻译成 \r\n，指纹就对不上了
    (root / "定稿.md").write_bytes(MD_TEXT.encode("utf-8"))
    sha = hashlib.sha256(MD_TEXT.encode("utf-8")).hexdigest()
    state = {
        "version": 1, "source_sha256": sha, "locked": True,
        "annotations": anns if anns is not None else [
            _mk_ann("R01", "manual", quote="开机仰角拍产品", hint="三脚架仰拍"),
            _mk_ann("R02", "ai", quote="数据卡片", ai_type="card",
                    ai_brief="做一张留存数据卡"),
            _mk_ann("R03", "manual", quote="关机特写", hint="手拧开关特写"),
            _mk_ann("R04", "manual", quote="桌面全景", hint="俯拍桌面"),
            _mk_ann("R05", "ai", quote="转场动效", ai_type="motion",
                    ai_brief="logo 转场"),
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
        p.write_bytes(b"")  # 空文件足够——匹配只看文件名
    return root


def read_state(root):
    return json.loads((root / "定稿.md.shoot.json").read_text(encoding="utf-8"))


def _fixture_state():
    return {
        "version": 1, "source_sha256": "x" * 64, "locked": True,
        "annotations": [_mk_ann("R01"), _mk_ann("R02"), _mk_ann("R03")],
        "plan": {"checklist_md": "", "ai_tasks_md": ""},
        "footage": [
            {"id": "f01", "file": "a/R01_a.mp4", "ann_ids": ["R01"],
             "state": "candidate", "match": "filename", "note": ""},
        ],
        "editNotes": [], "tasks": [],
    }


class TestApplyUpdates(unittest.TestCase):
    """批量更新白名单校验（纯函数）。"""

    def test_合法状态与备注(self):
        st = _fixture_state()
        n = shoot_server.apply_updates(st, [
            {"footage_id": "f01", "state": "selected"},
            {"footage_id": "f01", "note": "截 0:03-0:07"},
        ])
        self.assertEqual(n, 2)
        self.assertEqual(st["footage"][0]["state"], "selected")
        self.assertEqual(st["footage"][0]["note"], "截 0:03-0:07")

    def test_挂接去重保序(self):
        st = _fixture_state()
        shoot_server.apply_updates(
            st, [{"footage_id": "f01",
                  "ann_ids": ["R03", "R01", "R03"]}])
        self.assertEqual(st["footage"][0]["ann_ids"], ["R03", "R01"])

    def test_非法写一律拒(self):
        st = _fixture_state()
        for bad in [
            {"footage_id": "f99", "state": "selected"},        # 条目不存在
            {"footage_id": "f01", "state": "selected2"},       # 非法枚举
            {"footage_id": "f01", "note": 123},                # note 非字符串
            {"footage_id": "f01", "ann_ids": ["R09"]},         # 未知批注 id
            {"footage_id": "f01", "ann_ids": "R01"},           # ann_ids 非数组
            {"footage_id": "f01", "match": "ai:0.9"},          # match 限 manual（机器来源不许伪造）
            {"footage_id": "f01"},                             # 啥都没改
        ]:
            with self.assertRaises(ValueError, msg=bad):
                shoot_server.apply_updates(st, [bad])
        with self.assertRaises(ValueError):                    # 空 updates
            shoot_server.apply_updates(st, [])


class TestServerApi(unittest.TestCase):
    """HTTP API：起真服务（127.0.0.1 随机端口）走一遍。"""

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

    def test_手动添加素材(self):
        """P8：面板不跑 CLI 也能登记素材——/api/footage/add + /api/browse。"""
        root = make_sidecar_project(self._tmp.name,
                                    files=["拍摄素材/R01_a.mp4", "随手拍_IMG.mp4"])
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        # 浏览：项目根列出子目录与素材文件
        s, d = self._req("GET", "/api/browse")
        self.assertEqual(s, 200)
        self.assertEqual(d["dirs"], ["拍摄素材"])
        names = {f["name"] for f in d["files"]}
        self.assertEqual(names, {"随手拍_IMG.mp4"})   # 根下只有这一个素材文件
        # 添加：根外素材拒收（400）
        outside = Path(self._tmp.name).parent / "在项目根外面.mp4"
        outside.write_bytes(b"")
        self.addCleanup(outside.unlink, missing_ok=True)
        s, d = self._req("POST", "/api/footage/add",
                         {"files": [str(outside)], "ann_ids": ["R01"]})
        self.assertEqual(s, 400)
        self.assertIn("项目根内", d["error"])
        # 添加：正常登记 + 顺手挂 R01，id 从 f01 顺延（素材表当前为空）
        f1 = root / "拍摄素材" / "R01_a.mp4"
        s, d = self._req("POST", "/api/footage/add",
                         {"files": [str(f1), str(root / "随手拍_IMG.mp4")],
                          "ann_ids": ["R01"]})
        self.assertEqual(s, 200)
        self.assertEqual(len(d["added"]), 2)
        self.assertEqual(d["added"][0]["id"], "f01")
        self.assertEqual(d["added"][0]["file"], "拍摄素材/R01_a.mp4")
        self.assertEqual(d["added"][0]["match"], "manual")
        self.assertEqual(d["added"][0]["state"], "candidate")
        self.assertEqual(d["added"][0]["ann_ids"], ["R01"])
        self.assertEqual(d["added"][1]["ann_ids"], ["R01"])  # 两个都挂上
        self.assertEqual(d["skipped"], [])
        self.assertEqual(read_state(root)["footage"][-2:],
                         d["added"])                      # 落盘一致
        # 幂等：同一文件再添加 → 跳过并给原因；id 继续顺延不复用
        s, d = self._req("POST", "/api/footage/add",
                         {"files": [str(f1)], "ann_ids": []})
        self.assertEqual(s, 200)
        self.assertEqual(d["added"], [])
        self.assertEqual(d["skipped"][0]["reason"], "已在素材表（f01）")
        # 不存在的文件 → 跳过给原因，不炸整批
        s, d = self._req("POST", "/api/footage/add",
                         {"files": ["没有这个文件.mp4"], "ann_ids": ["R01"]})
        self.assertEqual(s, 200)
        self.assertEqual(d["added"], [])
        self.assertEqual(d["skipped"][0]["reason"], "文件不存在")
        # 未知批注 id → 400
        s, d = self._req("POST", "/api/footage/add",
                         {"files": [str(f1)], "ann_ids": ["R99"]})
        self.assertEqual(s, 400)
        self.assertIn("R99", d["error"])
        # files 缺失/空 → 400
        s, d = self._req("POST", "/api/footage/add", {"files": []})
        self.assertEqual(s, 400)

    def test_手动添加_id顺延_相对路径_带引号净化(self):
        """id 不与已有 footage 冲突；相对路径按项目根解析；引号路径净化。"""
        root = make_sidecar_project(self._tmp.name,
                                    files=["03_实拍/R01_x.mp4"],
                                    footage=[{"id": "f01",
                                              "file": "03_实拍/R01_x.mp4",
                                              "ann_ids": ["R01"],
                                              "state": "candidate",
                                              "match": "filename",
                                              "note": ""}])
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        newp = root / "03_实拍" / "R02_y.mp4"
        newp.write_bytes(b"")
        # 带引号的 Windows「复制文件地址」风格路径也能进
        s, d = self._req("POST", "/api/footage/add",
                         {"files": [f'"{newp}"'], "ann_ids": ["R02"]})
        self.assertEqual(s, 200)
        self.assertEqual(len(d["added"]), 1)
        self.assertEqual(d["added"][0]["id"], "f02")        # f01 已占，顺延
        self.assertEqual(d["added"][0]["file"], "03_实拍/R02_y.mp4")
        # 纯相对路径（相对项目根）等价
        s, d = self._req("POST", "/api/footage/add",
                         {"files": ["03_实拍/R02_y.mp4"], "ann_ids": []})
        self.assertEqual(s, 200)
        self.assertEqual(d["added"], [])
        self.assertIn("已在素材表（f02）", d["skipped"][0]["reason"])

    def test_素材预览media(self):
        """P12：GET /media 直连素材字节——200 全量 / 206 Range 切片 / 根外 400 / 缺失 404。"""
        root = make_sidecar_project(self._tmp.name,
                                    files=["拍摄素材/R01_a.mp4"])
        blob = b"0123456789abcdef"
        (root / "拍摄素材" / "R01_a.mp4").write_bytes(blob)
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)

        def get_media(rel, extra_range=None):
            req = urllib.request.Request(
                f"http://127.0.0.1:{self.port}/media?file="
                + urllib.request.quote(rel),
                headers={"Range": extra_range} if extra_range else {})
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    return (r.status, r.read(),
                            r.headers.get("Content-Type"),
                            r.headers.get("Content-Range"))
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8")), None, None

        st, body, ct, cr = get_media("拍摄素材/R01_a.mp4")
        self.assertEqual(st, 200)
        self.assertEqual(body, blob)
        self.assertEqual(ct, "video/mp4")
        # Range 切片：bytes=2-5 → 第 2..5 字节
        st, body, ct, cr = get_media("拍摄素材/R01_a.mp4", "bytes=2-5")
        self.assertEqual(st, 206)
        self.assertEqual(body, b"2345")
        self.assertEqual(cr, f"bytes 2-5/{len(blob)}")
        # 尾部 N 字节：bytes=-4
        st, body, _, cr = get_media("拍摄素材/R01_a.mp4", "bytes=-4")
        self.assertEqual(st, 206)
        self.assertEqual(body, b"cdef")
        self.assertEqual(cr, f"bytes 12-15/{len(blob)}")
        # 越界 → 416
        st, d, _, _ = get_media("拍摄素材/R01_a.mp4", "bytes=999-1001")
        self.assertEqual(st, 416)
        # 根外 → 400
        outside = Path(self._tmp.name).parent / "根外.mp4"
        outside.write_bytes(b"x")
        self.addCleanup(outside.unlink, missing_ok=True)
        st, d, _, _ = get_media(str(outside))
        self.assertEqual(st, 400)
        # 不存在 → 404
        st, d, _, _ = get_media("拍摄素材/没有.mp4")
        self.assertEqual(st, 404)

    def test_项目校验与state与批量写回(self):
        # S11/M4 起匹配器不再喂旁车——footage 夹具直接预置进旁车
        root = make_sidecar_project(
            self._tmp.name, files=["拍摄素材/R01_a.mp4"],
            footage=[_mk_footage("f01", "拍摄素材/R01_a.mp4", ["R01"])])
        # 未设项目时读 state → 拒
        s, d = self._req("GET", "/api/state")
        self.assertEqual(s, 200)
        self.assertIsNone(d["project_root"])
        # 打开项目（校验定稿 + 旁车）
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        self.assertEqual(d["project_root"], str(Path(root).resolve()))
        self.assertTrue(d["sha_ok"])
        self.assertIn("annotations", d["state"])
        # GET /api/state 全量
        s, d = self._req("GET", "/api/state")
        self.assertEqual(s, 200)
        self.assertEqual(len(d["state"]["annotations"]), 5)
        # 批量写回：候选 → 选用
        fid = d["state"]["footage"][0]["id"]
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "state": "selected"}]})
        self.assertEqual(s, 200)
        self.assertEqual(d["updated"], 1)
        self.assertEqual(read_state(root)["footage"][0]["state"], "selected")
        # 非法更新 → 400
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "state": "done"}]})
        self.assertEqual(s, 400)
        self.assertIn("state", d["error"])

    def test_缺拍清单(self):
        # 只有 R01 有素材（预置挂接）
        root = make_sidecar_project(
            self._tmp.name, files=["拍摄素材/R01_a.mp4"],
            footage=[_mk_footage("f01", "拍摄素材/R01_a.mp4", ["R01"])])
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        s, d = self._req("GET", "/api/missing")
        self.assertEqual(s, 200)
        # 拍摄口径：只算人工拍摄批注——AI 批注（R02/R05）的缺口在补制任务里表达，
        # 混进来会让补拍清单永远非空
        self.assertEqual(d["missing_count"], 2)
        self.assertEqual([m["id"] for m in d["missing"]], ["R03", "R04"])
        r03 = d["missing"][0]
        self.assertEqual(r03["kind"], "manual")
        self.assertEqual(r03["shoot_hint"], "手拧开关特写")

    def test_match_manual白名单(self):
        """面板挂接=人拍板 → match 记 manual；机器来源（filename/ai:*）不许走 API 伪造。"""
        root = make_sidecar_project(
            self._tmp.name, files=["拍摄素材/R01_a.mp4"],
            footage=[_mk_footage("f01", "拍摄素材/R01_a.mp4", ["R01"])])
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        fid = d["state"]["footage"][0]["id"]
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "match": "manual"}]})
        self.assertEqual(s, 200)
        self.assertEqual(read_state(root)["footage"][0]["match"], "manual")
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "match": "ai:0.9"}]})
        self.assertEqual(s, 400)
        self.assertIn("manual", d["error"])

    def test_sha拦截_定稿被外部改动(self):
        root = make_sidecar_project(
            self._tmp.name, files=["拍摄素材/R01_a.mp4"],
            footage=[_mk_footage("f01", "拍摄素材/R01_a.mp4", ["R01"])])
        s, d = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        fid = d["state"]["footage"][0]["id"]
        (root / "定稿.md").write_bytes((MD_TEXT + "外部改动\n").encode("utf-8"))
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "state": "selected"}]})
        self.assertEqual(s, 409)                       # 拦截
        self.assertEqual(read_state(root)["footage"][0]["state"],
                         "candidate")                  # 一个字没写
        # 修好指纹（旁车重算）后放行——模拟「定稿重锁」流程
        st = read_state(root)
        st["source_sha256"] = hashlib.sha256(
            (MD_TEXT + "外部改动\n").encode("utf-8")).hexdigest()
        (root / "定稿.md.shoot.json").write_text(
            json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")
        s, d = self._req("POST", "/api/footage",
                         {"updates": [{"footage_id": fid, "state": "selected"}]})
        self.assertEqual(s, 200)

    def test_项目不存在_400(self):
        s, d = self._req("POST", "/api/project",
                         {"project": os.path.join(self._tmp.name, "没有")})
        self.assertEqual(s, 400)


if __name__ == "__main__":
    unittest.main()
