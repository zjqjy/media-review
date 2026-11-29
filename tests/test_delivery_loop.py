"""S4 交付/回收闭环单测：schema v2（cutQueue/deliverables）+ 回写追加语义。

覆盖两条命脉（语义对齐 shoot_io ↔ shoot_validate，对拍同输入同结论）：
  - validate：v2 增量两节的类型/枚举/引用校验；v1 老旁车照常通过（读端兼容）；
    deliverables[].file 实况警告（shoot_validate 收紧项，draft 侧只查类型）；
  - check_writeback / check_agent_writeback：deliverables 只许追加（删/改既有条目
    拒收）；cutQueue 归主控面板所有不参与越权判定（作业期间变化不挡退出码）；
并断言 CLI（shoot_validate 全量 + --against 追加/删除）退出码与默认骨架落 v2。
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# 注意：绝不把 cut/scripts 插进 sys.path（其中的 select.py 会遮蔽标准库）
sys.path.insert(0, str(ROOT / "skill" / "media" / "draft" / "scripts"))
sys.path.insert(0, str(ROOT / "skill" / "media" / "shoot" / "scripts"))

import shoot_server  # noqa: E402
import shoot_validate  # noqa: E402
import 剪映草稿 as jys  # noqa: E402
from shoot_io import (  # noqa: E402
    check_agent_writeback as draft_check,
    default_shoot, load_shoot, next_deliverable_id, validate_shoot,
)

VALIDATE_SCRIPT = ROOT / "skill" / "media" / "shoot" / "scripts" / "shoot_validate.py"


# ---------------------------------------------------------------- fixtures

def base_data(version=2):
    """最小合法旁车：R01 人工批注 + R02 AI 批注，其余节空。"""
    return {
        "version": version,
        "source_sha256": "a" * 64,
        "locked": False,
        "annotations": [
            {"id": "R01", "block_hash": "h1", "quote": "", "occurrence": 1,
             "kind": "manual", "shoot_hint": "拍开箱", "ai_brief": "",
             "status": "open", "created": "2026-11-07T10:00:00"},
            {"id": "R02", "block_hash": "h2", "quote": "", "occurrence": 1,
             "kind": "ai", "ai_type": "card", "ai_brief": "做一张卖点卡",
             "shoot_hint": "", "status": "open", "created": "2026-11-07T10:00:00"},
        ],
        "plan": {"checklist_md": "", "ai_tasks_md": ""},
        "footage": [],
        "editNotes": [],
        "tasks": [],
        "cutQueue": [],
        "deliverables": [],
    }


def deliverable(did="d01", ann="R01", file="06_小样/R01_小样.mp4",
                kind="rough_preview"):
    return {"id": did, "ann_id": ann, "file": file, "kind": kind,
            "created": "2026-11-07T12:00:00", "note": "选用 2 段硬切"}


def both_validate(data):
    """两校验器同输入 → (shoot_validate 清单, shoot_io 清单)"""
    return shoot_validate.validate(data), validate_shoot(data)


def both_writeback(old, new):
    """两回写检查同输入 → (shoot_validate 清单, ok, shoot_io 清单)"""
    return (shoot_validate.check_writeback(old, new),) + draft_check(old, new)


def make_project(tmp):
    """真 md（内容随目录唯一）+ 指纹吻合的旁车 → (md, sidecar, 项目根)"""
    root = Path(tmp)
    md = root / "定稿.md"
    md.write_text("# 定稿\n\n正文一段。\n", encoding="utf-8")
    sha = hashlib.sha256(md.read_bytes()).hexdigest()
    data = base_data()
    data["source_sha256"] = sha
    side = root / "定稿.md.shoot.json"
    side.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return md, side, root


# ---------------------------------------------------------------- validate


class TestSchemaV2(unittest.TestCase):
    def test_v2_passes_both(self):
        d = base_data()
        d["cutQueue"] = ["R01"]
        d["deliverables"] = [deliverable()]
        sv, io = both_validate(d)
        self.assertEqual(sv, [], f"shoot_validate: {sv}")
        self.assertEqual(io, [], f"shoot_io: {io}")

    def test_v1_still_passes(self):
        d = base_data(version=1)
        d.pop("cutQueue")
        d.pop("deliverables")
        sv, io = both_validate(d)
        self.assertEqual(sv, [])
        self.assertEqual(io, [])

    def test_default_shoot_is_v4(self):
        with tempfile.TemporaryDirectory() as tmp:
            md = Path(tmp) / "定稿.md"
            md.write_text("# x", encoding="utf-8")
            d = default_shoot(str(md))
        self.assertEqual(d["version"], 4)
        self.assertEqual(d["cutQueue"], [])
        self.assertEqual(d["deliverables"], [])

    def test_v1_sidecar_fills_new_sections_on_load(self):
        with tempfile.TemporaryDirectory() as tmp:
            md = Path(tmp) / "定稿.md"
            md.write_text("# x", encoding="utf-8")
            side = md.with_suffix(".md.shoot.json")
            old = base_data(version=1)
            old.pop("cutQueue")
            old.pop("deliverables")
            side.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
            d = load_shoot(str(md))
        self.assertEqual(d["version"], 1)          # 读端兼容：不强改版本
        self.assertEqual(d["cutQueue"], [])        # 但新节补空，下游不 KeyError
        self.assertEqual(d["deliverables"], [])

    def test_version_5_rejected_by_both(self):
        d = base_data(version=5)  # v4 起合法值 = 1/2/3/4（S5 三区增量）
        sv, io = both_validate(d)
        self.assertTrue(any("version" in e for e in sv))
        self.assertTrue(any("version" in e for e in io))

    def test_unknown_top_key_still_rejected(self):
        d = base_data()
        d["cut_queue"] = ["R01"]  # 拼写变体（下划线）
        sv, io = both_validate(d)
        self.assertTrue(any("未知顶层字段" in e for e in sv))
        self.assertTrue(any("未知顶层字段" in e for e in io))

    def test_cutqueue_refs_and_dups(self):
        d = base_data()
        d["cutQueue"] = ["R99"]            # 不存在的批注
        sv, io = both_validate(d)
        self.assertTrue(any("R99" in e for e in sv))
        self.assertTrue(any("R99" in e for e in io))
        d = base_data()
        d["cutQueue"] = ["R01", "R01"]     # 重复排队
        sv, io = both_validate(d)
        self.assertTrue(any("重复" in e for e in sv))
        self.assertTrue(any("重复" in e for e in io))
        d = base_data()
        d["cutQueue"] = "R01"              # 非数组
        sv, io = both_validate(d)
        self.assertTrue(any("cutQueue" in e for e in sv))
        self.assertTrue(any("cutQueue" in e for e in io))

    def test_deliverables_field_rules(self):
        bad = deliverable(kind="mp4")      # kind 枚举外
        d = base_data()
        d["deliverables"] = [bad]
        sv, io = both_validate(d)
        self.assertTrue(any("kind" in e for e in sv))
        self.assertTrue(any("kind" in e for e in io))

        d = base_data()
        d["deliverables"] = [deliverable(ann="R77")]   # ann_id 引用不存在
        sv, io = both_validate(d)
        self.assertTrue(any("R77" in e for e in sv))
        self.assertTrue(any("R77" in e for e in io))

        d = base_data()
        d["deliverables"] = [deliverable(), deliverable()]  # id 重复
        sv, io = both_validate(d)
        self.assertTrue(any("重复" in e for e in sv))
        self.assertTrue(any("重复" in e for e in io))

        d = base_data()
        bad = deliverable()
        bad["created"] = 42
        d["deliverables"] = [bad]
        sv, io = both_validate(d)
        self.assertTrue(any("created" in e for e in sv))
        self.assertTrue(any("created" in e for e in io))


class TestDeliverableFileWarnings(unittest.TestCase):
    """shoot_validate 收紧项：登记的成果文件实况（[警告] 级，不挡退出码）"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.md = self.root / "定稿.md"
        self.md.write_text("# x", encoding="utf-8")

    def tearDown(self):
        self._tmp.cleanup()

    def _validate(self, dels):
        d = base_data()
        d["deliverables"] = dels
        return shoot_validate.validate(d, md_path=str(self.md), root=str(self.root))

    def test_existing_nonempty_file_no_warning(self):
        f = self.root / "06_小样" / "R01_小样.mp4"
        f.parent.mkdir(parents=True)
        f.write_bytes(b"\x00\xff" * 10)
        errs = self._validate([deliverable(file="06_小样/R01_小样.mp4")])
        self.assertEqual([e for e in errs if e.startswith("[警告]")], [])

    def test_missing_file_warns(self):
        errs = self._validate([deliverable(file="06_小样/没有.mp4")])
        self.assertTrue(any("不存在" in e and e.startswith("[警告]") for e in errs))

    def test_empty_file_warns(self):
        f = self.root / "空.mp4"
        f.write_bytes(b"")
        errs = self._validate([deliverable(file="空.mp4")])
        self.assertTrue(any("空文件" in e for e in errs))

    def test_abs_path_warns(self):
        errs = self._validate([deliverable(file="C:/滚/外面.mp4")])
        self.assertTrue(any("posix" in e for e in errs))


class TestNextDeliverableId(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(next_deliverable_id(base_data()), "d01")

    def test_increments_past_max(self):
        d = base_data()
        d["deliverables"] = [deliverable("d01"), deliverable("d03", ann="R02")]
        self.assertEqual(next_deliverable_id(d), "d04")


# ---------------------------------------------------------------- writeback


class TestWritebackAppendOnly(unittest.TestCase):
    def setUp(self):
        self.old = base_data()
        self.old["deliverables"] = [deliverable()]
        self.old["tasks"] = [{"id": "t01", "type": "card", "ref": "R02",
                              "state": "open", "output": ""}]

    def test_append_ok_both(self):
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["deliverables"].append(deliverable("d02", ann="R02", kind="asset",
                                               file="04_卡片/卡.html"))
        sv, ok, io = both_writeback(self.old, new)
        self.assertEqual(sv, [], f"shoot_validate: {sv}")
        self.assertTrue(ok, f"shoot_io: {io}")
        self.assertEqual(io, [])

    def test_modify_existing_rejected_both(self):
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["deliverables"][0]["note"] = "偷偷改备注"
        sv, ok, io = both_writeback(self.old, new)
        self.assertTrue(any("d01" in e for e in sv))
        self.assertFalse(ok)
        self.assertTrue(any("d01" in e for e in io))

    def test_delete_existing_rejected_both(self):
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["deliverables"] = []
        sv, ok, io = both_writeback(self.old, new)
        self.assertTrue(any("删除" in e for e in sv))
        self.assertFalse(ok)
        self.assertTrue(any("删除" in e for e in io))

    def test_append_bad_schema_rejected_both(self):
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["deliverables"].append(deliverable("d02", kind="不是kind"))
        sv, ok, io = both_writeback(self.old, new)
        self.assertTrue(any("schema 不过" in e for e in sv))
        self.assertFalse(ok)
        self.assertTrue(any("schema 不过" in e for e in io))

    def test_cutqueue_midflight_not_blocked(self):
        """面板在作业期间排队：agent diff 里 cutQueue 变了不拒收（S4 例外）"""
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["cutQueue"] = ["R01"]  # 面板排队（agent 没动它）
        new["deliverables"].append(deliverable("d02", ann="R02", kind="asset",
                                               file="04_卡片/卡.html"))
        sv, ok, io = both_writeback(self.old, new)
        hard_sv = [e for e in sv if not e.startswith("[警告]")]
        self.assertEqual(hard_sv, [], f"硬错误: {hard_sv}")
        self.assertTrue(ok, f"shoot_io: {io}")
        # shoot_validate 给提示级警告说明「队列变了归面板管」
        self.assertTrue(any("cutQueue" in e for e in sv))

    def test_readonly_zones_still_guarded(self):
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["annotations"][0]["shoot_hint"] = "越权改批注"
        sv, ok, io = both_writeback(self.old, new)
        self.assertTrue(any("annotations" in e for e in sv))
        self.assertFalse(ok)
        self.assertTrue(any("annotations" in e for e in io))

    def test_task_state_still_writable(self):
        """回归：既有白名单（tasks[].state/output）不因 S4 改动而破"""
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["tasks"][0]["state"] = "done"
        new["tasks"][0]["output"] = "04_卡片/R02_卖点卡.html"
        sv, ok, io = both_writeback(self.old, new)
        self.assertEqual([e for e in sv if not e.startswith("[警告]")], [])
        self.assertTrue(ok)
        self.assertEqual(io, [])


# ---------------------------------------------------------------- CLI


class TestValidatorCli(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.md, self.side, self.root = make_project(self._tmp.name)
        self.old = json.loads(self.side.read_text(encoding="utf-8"))

    def tearDown(self):
        self._tmp.cleanup()

    def _run(self, *extra):
        return subprocess.run(
            [sys.executable, str(VALIDATE_SCRIPT), str(self.md),
             "--root", str(self.root), *extra],
            capture_output=True, text=True, encoding="utf-8",
            env={**os.environ, "PYTHONIOENCODING": "utf-8"})

    def test_v2_full_check_passes(self):
        d = json.loads(self.side.read_text(encoding="utf-8"))
        d["deliverables"] = [deliverable()]
        self.side.write_text(json.dumps(d, ensure_ascii=False, indent=2),
                             encoding="utf-8")
        r = self._run()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_against_append_passes_with_cutqueue_note(self):
        """追加成果 + 面板排队 → 通过（0），stdout 带 cutQueue 提示级警告"""
        new = json.loads(json.dumps(self.old, ensure_ascii=False))
        new["cutQueue"] = ["R01"]
        new["deliverables"] = [deliverable()]
        snap = self.root / "快照.json"
        snap.write_text(json.dumps(self.old, ensure_ascii=False), encoding="utf-8")
        self.side.write_text(json.dumps(new, ensure_ascii=False, indent=2),
                             encoding="utf-8")
        r = self._run("--against", str(snap))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("cutQueue", r.stdout)

    def test_against_deliverable_delete_rejects(self):
        d = json.loads(self.side.read_text(encoding="utf-8"))
        d["deliverables"] = [deliverable()]
        self.side.write_text(json.dumps(d, ensure_ascii=False, indent=2),
                             encoding="utf-8")
        new = json.loads(self.side.read_text(encoding="utf-8"))
        new["deliverables"] = []  # agent 删既有成果 → 拒收
        snap = self.root / "快照.json"
        snap.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        self.side.write_text(json.dumps(new, ensure_ascii=False, indent=2),
                             encoding="utf-8")
        r = self._run("--against", str(snap))
        self.assertEqual(r.returncode, 1)
        self.assertIn("只许追加", r.stdout)


# ---------------------------------------------------------------- cut queue


class TestCutQueuePureFn(unittest.TestCase):
    """update_cut_queue：面板专属写的纯函数语义"""

    def test_add_remove_clear_idempotent(self):
        st = base_data()
        q = shoot_server.update_cut_queue(st, "add", ann_id="R01")
        self.assertEqual(q, ["R01"])
        q = shoot_server.update_cut_queue(st, "add", ann_id="R01")   # 幂等
        self.assertEqual(q, ["R01"])
        q = shoot_server.update_cut_queue(st, "add", ann_id="R02")
        self.assertEqual(q, ["R01", "R02"])
        q = shoot_server.update_cut_queue(st, "remove", ann_id="R01")
        self.assertEqual(q, ["R02"])
        q = shoot_server.update_cut_queue(st, "clear")
        self.assertEqual((q, st["cutQueue"]), ([], []))

    def test_unknown_and_bad_args_rejected(self):
        st = base_data()
        with self.assertRaises(ValueError):
            shoot_server.update_cut_queue(st, "add", ann_id="R99")   # 不存在的批注
        with self.assertRaises(ValueError):
            shoot_server.update_cut_queue(st, "add", ann_id="")      # 空 id
        with self.assertRaises(ValueError):
            shoot_server.update_cut_queue(st, "zoom", ann_id="R01")  # 非法 action

    def test_cleans_nonstring_history_entries(self):
        st = base_data()
        st["cutQueue"] = ["R01", 42, None]   # 历史脏数据防御
        q = shoot_server.update_cut_queue(st, "remove", ann_id="R01")
        self.assertEqual(q, [])


class TestCutQueueApi(unittest.TestCase):
    """HTTP API：起真服务走 /api/cut_queue 全流程（排队/落盘/清空/越界）"""

    @classmethod
    def setUpClass(cls):
        cls.srv = shoot_server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        shoot_server.reset_ctx()
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._cleanup_tmp)

    def _cleanup_tmp(self):
        # Windows 真坑：服务线程偶发还没松开刚写过的旁车/md 文件句柄，
        # 立即 rmtree 报 OSError——重试几次让锁落地（只在测试层，产品路径无此问题）
        for _ in range(6):
            try:
                self._tmp.cleanup()
                return
            except OSError:
                time.sleep(0.2)
        self._tmp.cleanup()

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

    def _open(self):
        root = Path(self._tmp.name)
        (root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        d = base_data()
        d["source_sha256"] = hashlib.sha256(
            (root / "定稿.md").read_bytes()).hexdigest()
        (root / "定稿.md.shoot.json").write_text(
            json.dumps(d, ensure_ascii=False), encoding="utf-8")
        s, r = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        return root

    def test_queue_roundtrip_persists(self):
        root = self._open()
        s, r = self._req("POST", "/api/cut_queue",
                         {"action": "add", "ann_id": "R01"})
        self.assertEqual((s, r["cutQueue"]), (200, ["R01"]))
        s, r = self._req("GET", "/api/state")
        self.assertEqual(r["state"]["cutQueue"], ["R01"])       # 真落盘
        s, r = self._req("POST", "/api/cut_queue",
                         {"action": "remove", "ann_id": "R01"})
        self.assertEqual((s, r["cutQueue"]), (200, []))
        s, r = self._req("POST", "/api/cut_queue", {"action": "clear"})
        self.assertEqual((s, r["cutQueue"]), (200, []))

    def test_bad_requests_400(self):
        self._open()
        s, r = self._req("POST", "/api/cut_queue",
                         {"action": "add", "ann_id": "R99"})
        self.assertEqual(s, 400)
        self.assertIn("R99", r["error"])
        s, r = self._req("POST", "/api/cut_queue", {})
        self.assertEqual(s, 400)                                 # 缺 action
        s, r = self._req("POST", "/api/cut_queue",
                         {"action": "add"})                      # 缺 ann_id
        self.assertEqual(s, 400)

    def test_sha_guard_409(self):
        root = self._open()
        (root / "定稿.md").write_text("# 被外部改过\n", encoding="utf-8")
        s, r = self._req("POST", "/api/cut_queue",
                         {"action": "add", "ann_id": "R01"})
        self.assertEqual(s, 409)
        self.assertIn("外部修改", r["error"])


# ---------------------------------------------------------------- jy --only


class TestJyDraftOnlyScope(unittest.TestCase):
    """剪映草稿 --only（S5 纯成果区）：选择性交付只编排点名批注"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        for name in ("a.mp4", "b.mp4"):   # build_plan 会查盘，缺了就跳
            (Path(self._tmp.name) / name).write_bytes(b"\x00" * 16)
        self.state = base_data()
        self.state["deliverables"] = [
            {"id": "d01", "ann_id": "R01", "file": "a.mp4", "kind": "segment",
             "zone": "approved", "created": "2026-11-07T00:00:00", "note": ""},
            {"id": "d02", "ann_id": "R02", "file": "b.mp4", "kind": "segment",
             "zone": "approved", "created": "2026-11-07T00:00:00", "note": ""},
        ]

    def test_full_default_all_approved(self):
        clips, warnings = jys.build_plan(self.state, self._tmp.name)
        self.assertEqual([c["ann_id"] for c in clips], ["R01", "R02"])
        self.assertEqual(warnings, [])

    def test_only_scope_narrows_without_extra_warnings(self):
        clips, warnings = jys.build_plan(self.state, self._tmp.name,
                                         only_anns=["R01"])
        self.assertEqual([c["ann_id"] for c in clips], ["R01"])
        self.assertEqual(warnings, [])   # R02 缺席是点名的，不是缺槽
        clips, warnings = jys.build_plan(self.state, self._tmp.name,
                                         only_anns=["R99"])
        self.assertEqual((clips, warnings), ([], []))     # 点名批注没认可 → 空

    def test_generate_passes_through_only(self):
        # 点名批注没认可 → 友好错误（与全量空成果区同语义），不是静默空草稿
        with self.assertRaises(RuntimeError):
            jys.generate(self._tmp.name, state=self.state, dry_run=True,
                         only_anns=["R99"])

    def test_generate_cli_without_state_finds_sidecar(self):
        """回归：generate 不传 state 时自己找旁车——find_sidecar 返回元组
        必须解包（此前 Path(元组) 直接炸，被服务端恒传 state 掩盖，真项目
        CLI dry-run 首次踩开）"""
        root = Path(self._tmp.name)
        (root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        st = base_data()
        st["source_sha256"] = hashlib.sha256(
            (root / "定稿.md").read_bytes()).hexdigest()
        (root / "定稿.md.shoot.json").write_text(
            json.dumps(st, ensure_ascii=False), encoding="utf-8")
        (root / "a.mp4").write_bytes(b"\x00" * 16)
        st["deliverables"] = [{"id": "d01", "ann_id": "R01", "file": "a.mp4",
                               "kind": "segment", "zone": "approved",
                               "created": "2026-11-07T00:00:00", "note": ""}]
        (root / "定稿.md.shoot.json").write_text(
            json.dumps(st, ensure_ascii=False), encoding="utf-8")
        r = jys.generate(str(root), dry_run=True)   # 不传 state、不传 md
        self.assertEqual(r["clips_count"], 1)
        self.assertNotIn("orphans_count", r)        # S5：纯成果区无孤儿概念


# ---------------------------------------------------------------- schema v3


class TestSchemaV3(unittest.TestCase):
    """工作台 2.0：素材三维（mtype/stage/role 可选，写了查枚举）+ 成品段 kind"""

    def test_v3_passes_with_material_meta(self):
        d = base_data(version=3)
        d["footage"] = [{"id": "f01", "file": "a.mp4", "ann_ids": ["R01"],
                         "state": "selected", "match": "manual", "note": "",
                         "mtype": "screen", "stage": "fine", "role": "spine"}]
        d["deliverables"] = [deliverable(kind="segment",
                                         file="06_小样/R01_成品段.mp4")]
        sv, io = both_validate(d)
        self.assertEqual(sv, [], sv)
        self.assertEqual(io, [], io)

    def test_v2_sidecar_still_valid(self):
        sv, io = both_validate(base_data(version=2))
        self.assertEqual((sv, io), ([], []))

    def test_bad_enum_rejected(self):
        for key, bad in (("mtype", "口播"), ("stage", "半成品"), ("role", "主角")):
            d = base_data(version=3)
            d["footage"] = [{"id": "f01", "file": "a.mp4", "ann_ids": ["R01"],
                             "state": "selected", "match": "manual", "note": "",
                             key: bad}]
            sv, io = both_validate(d)
            self.assertTrue(any(key in e for e in sv), (key, sv))
            self.assertTrue(any(key in e for e in io), (key, io))

    def test_segment_kind_in_writeback_append(self):
        old = base_data(version=3)
        new = json.loads(json.dumps(old, ensure_ascii=False))
        new["deliverables"] = [deliverable(kind="segment",
                                           file="06_小样/R01_成品段.mp4")]
        sv, ok, io = both_writeback(old, new)
        self.assertEqual([e for e in sv if not e.startswith("[警告]")], [])
        self.assertTrue(ok, f"shoot_io: {io}")


class TestSchemaV4Zones(unittest.TestCase):
    """S5 三区/提要求：deliverables[].zone 与 .req（缺省 staged、面板专属写）"""

    def test_v4_zone_and_req_pass_both(self):
        d = base_data(version=4)
        d["deliverables"] = [
            deliverable(kind="segment", file="06_小样/R01_成品段.mp4"),  # 缺省=staged
            {**deliverable(did="d02", ann="R02", kind="final",
                           file="04_成片/R02.mp4"),
             "zone": "approved", "req": "品牌标再遮严一点"},
        ]
        sv, io = both_validate(d)
        self.assertEqual(sv, [], sv)
        self.assertEqual(io, [], io)

    def test_bad_zone_rejected_both(self):
        for bad in ("暂存", "approved ", None, 1):
            d = base_data(version=4)
            d["deliverables"] = [{**deliverable(), "zone": bad}]
            sv, io = both_validate(d)
            self.assertTrue(any("zone" in e for e in sv), (bad, sv))
            self.assertTrue(any("zone" in e for e in io), (bad, io))

    def test_bad_req_rejected_both(self):
        for bad in (123, {}, [], True):
            d = base_data(version=4)
            d["deliverables"] = [{**deliverable(), "req": bad}]
            sv, io = both_validate(d)
            self.assertTrue(any("req" in e for e in sv), (bad, sv))
            self.assertTrue(any("req" in e for e in io), (bad, io))

    def test_agent_append_zone_or_req_rejected(self):
        for extra in ({"zone": "approved"}, {"req": "我自己提要求"}):
            old = base_data(version=4)
            new = json.loads(json.dumps(old, ensure_ascii=False))
            new["deliverables"] = [{**deliverable(kind="segment",
                                                  file="06_小样/R01_成品段.mp4"),
                                    **extra}]
            sv, ok, io = both_writeback(old, new)
            self.assertFalse(ok, extra)
            self.assertTrue(any("字段" in e for e in io), (extra, io))
            self.assertTrue(any("字段" in e for e in sv), (extra, sv))

    def test_agent_append_plain_still_ok(self):
        old = base_data(version=4)
        new = json.loads(json.dumps(old, ensure_ascii=False))
        new["deliverables"] = [deliverable(kind="segment",
                                           file="06_小样/R01_成品段.mp4")]
        sv, ok, io = both_writeback(old, new)
        self.assertTrue(ok, f"io: {io}")
        self.assertEqual([e for e in sv if not e.startswith("[警告]")], [])

    def test_touch_existing_zone_rejected(self):
        old = base_data(version=4)
        old["deliverables"] = [deliverable()]
        new = json.loads(json.dumps(old, ensure_ascii=False))
        new["deliverables"][0]["zone"] = "approved"    # 改既有条目 → 拒
        sv, ok, io = both_writeback(old, new)
        self.assertFalse(ok)
        self.assertTrue(any("被改动" in e for e in io))


class TestGuessMaterialMeta(unittest.TestCase):
    """自动猜三维（纯启发式，展示层用——人工改标才落盘）"""

    def test_screen_with_audio_from_raw_dir(self):
        g = shoot_server.guess_material_meta("03_实拍素材/开头B站视频.mp4",
                                             is_video=True, audio=True)
        self.assertEqual(g, {"mtype": "screen", "stage": "raw", "role": "spine"})

    def test_silent_video_is_visual(self):
        g = shoot_server.guess_material_meta("03_实拍素材/空镜.mp4",
                                             is_video=True, audio=False)
        self.assertEqual(g, {"mtype": "silent", "stage": "raw", "role": "visual"})

    def test_audio_only_is_voiceover_spine(self):
        g = shoot_server.guess_material_meta("02_内容/口播_v1.wav",
                                             is_video=False, audio=True)
        self.assertEqual(g, {"mtype": "voiceover", "stage": "raw", "role": "spine"})

    def test_image_is_silent_visual(self):
        """图片不是口播——表字卡/封面图猜无声画面·配套"""
        g = shoot_server.guess_material_meta("02_动效视频/表字/C1.png",
                                             is_video=False, audio=False)
        self.assertEqual(g, {"mtype": "silent", "stage": "raw", "role": "visual"})

    def test_stage_from_dir_keywords(self):
        for rel, stage in (("04_成片/R01_v2.mp4", "final"),
                           ("05_剪辑交接/素材/x.mp4", "rough"),
                           ("06_粗剪/x.mp4", "rough"),
                           ("07_精简/口播.wav", "fine"),
                           ("随意目录/x.mp4", "raw")):
            g = shoot_server.guess_material_meta(rel, is_video=True, audio=True)
            self.assertEqual(g["stage"], stage, rel)


class TestProbeGuessed(unittest.TestCase):
    """probe 带 guessed 三维（工作台 2.0 展示层——人工改标才落盘）"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        (self.root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        d = base_data(version=3)
        d["source_sha256"] = hashlib.sha256(
            (self.root / "定稿.md").read_bytes()).hexdigest()
        d["footage"] = [
            {"id": "f01", "file": "无声.mp4", "ann_ids": ["R01"],
             "state": "candidate", "match": "manual", "note": ""},
            {"id": "f02", "file": "口播.wav", "ann_ids": ["R01"],
             "state": "candidate", "match": "manual", "note": ""},
        ]
        (self.root / "定稿.md.shoot.json").write_text(
            json.dumps(d, ensure_ascii=False), encoding="utf-8")

    def test_probe_guessed(self):
        try:
            import imageio_ffmpeg
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:  # noqa: BLE001
            self.skipTest("需要 imageio_ffmpeg")
        subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
             "testsrc=duration=0.3:size=160x120:rate=10", "-an",
             str(self.root / "无声.mp4")], check=True, capture_output=True)
        subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
             "sine=frequency=440:duration=0.5", str(self.root / "口播.wav")],
            check=True, capture_output=True)
        shoot_server.reset_ctx()
        self.addCleanup(shoot_server.reset_ctx)
        shoot_server.set_project(root=str(self.root))
        items = {i["file"]: i for i in shoot_server.probe_items()}
        self.assertEqual(items["无声.mp4"]["guessed"],
                         {"mtype": "silent", "stage": "raw", "role": "visual"})
        self.assertEqual(items["口播.wav"]["guessed"],
                         {"mtype": "voiceover", "stage": "raw", "role": "spine"})


# ---------------------------------------------------------------- 批注附图

_PNG1PX = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhf"
           "DwAChwGA60e6kgAAAABJRU5ErkJggg==")


class TestNoteImgsSchema(unittest.TestCase):
    """剪辑批注附图（工作台 2.0）：schema 可选字段 + upsert 语义"""

    def _data(self, imgs):
        d = base_data(version=3)
        d["footage"] = [{"id": "f01", "file": "a.mp4", "ann_ids": ["R01"],
                         "state": "selected", "match": "manual", "note": ""}]
        en = {"id": "e01", "footage_id": "f01", "note": "这里还是有品牌标"}
        if imgs is not None:
            en["imgs"] = imgs
        d["editNotes"] = [en]
        return d

    def test_imgs_valid_passes_both(self):
        sv, io = both_validate(self._data(["07_批注图/x.png"]))
        self.assertEqual((sv, io), ([], []))

    def test_imgs_absent_passes(self):
        sv, io = both_validate(self._data(None))
        self.assertEqual((sv, io), ([], []))

    def test_imgs_empty_list_valid(self):
        """imgs=[] = 已清空，合法"""
        sv, io = both_validate(self._data([]))
        self.assertEqual((sv, io), ([], []))

    def test_imgs_bad_rejected_both(self):
        for bad in ("07/x.png", [""], [42]):
            d = self._data(bad)
            sv, io = both_validate(d)
            self.assertTrue(any("imgs" in e for e in sv), (bad, sv))
            self.assertTrue(any("imgs" in e for e in io), (bad, io))


class TestUpsertNoteImgs(unittest.TestCase):
    def setUp(self):
        self.st = base_data(version=3)
        self.st["footage"] = [{"id": "f01", "file": "a.mp4", "ann_ids": ["R01"],
                               "state": "selected", "match": "manual", "note": ""}]

    def test_upsert_save_keep_clear(self):
        shoot_server.upsert_editnote(self.st, "f01", "n1")
        self.assertNotIn("imgs", self.st["editNotes"][0])       # 没给 imgs 不加键
        shoot_server.upsert_editnote(self.st, "f01", "n2", ["07_批注图/a.png"])
        self.assertEqual(self.st["editNotes"][0]["imgs"], ["07_批注图/a.png"])
        shoot_server.upsert_editnote(self.st, "f01", "n3")      # 不动既有附图
        self.assertEqual(self.st["editNotes"][0]["imgs"], ["07_批注图/a.png"])
        shoot_server.upsert_editnote(self.st, "f01", "n4", [])  # 空数组=清空
        self.assertEqual(self.st["editNotes"][0]["imgs"], [])

    def test_upsert_bad_imgs_rejected(self):
        with self.assertRaises(ValueError):
            shoot_server.upsert_editnote(self.st, "f01", "n", "不是数组")
        with self.assertRaises(ValueError):
            shoot_server.upsert_editnote(self.st, "f01", "n", [""])


class TestNoteImgApi(unittest.TestCase):
    """/api/note_img 上传往返：存盘→挂进 editNotes→/media 可取"""

    @classmethod
    def setUpClass(cls):
        cls.srv = shoot_server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        shoot_server.reset_ctx()
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        (self.root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        d = base_data(version=3)
        d["source_sha256"] = hashlib.sha256(
            (self.root / "定稿.md").read_bytes()).hexdigest()
        d["footage"] = [{"id": "f01", "file": "a.mp4", "ann_ids": ["R01"],
                         "state": "selected", "match": "manual", "note": ""}]
        (self.root / "定稿.md.shoot.json").write_text(
            json.dumps(d, ensure_ascii=False), encoding="utf-8")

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

    def test_upload_roundtrip(self):
        s, _ = self._req("POST", "/api/project", {"project": str(self.root)})
        self.assertEqual(s, 200)
        s, r = self._req("POST", "/api/note_img",
                         {"data_b64": _PNG1PX, "ext": "png"})
        self.assertEqual(s, 200)
        self.assertTrue(r["rel"].startswith("07_批注图/"))
        p = self.root
        for part in r["rel"].split("/"):
            p = p / part
        self.assertTrue(p.is_file())
        # 挂进剪辑批注 → 落盘 → /media 可取
        s, r = self._req("POST", "/api/editnote",
                         {"footage_id": "f01", "note": "这里还是有品牌标",
                          "imgs": [r["rel"]]})
        self.assertEqual(s, 200)
        self.assertEqual(r["editnote"]["imgs"][0].startswith("07_批注图/"), True)
        s, st = self._req("GET", "/api/state")
        self.assertEqual(
            st["state"]["editNotes"][0]["imgs"][0].startswith("07_批注图/"), True)
        img_rel = st["state"]["editNotes"][0]["imgs"][0]
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/media?file="
            + urllib.request.quote(img_rel))
        with urllib.request.urlopen(req, timeout=10) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.read(4), b"\x89PNG")  # 图片字节流直出

    def test_upload_bad_ext_and_b64(self):
        self._req("POST", "/api/project", {"project": str(self.root)})
        s, r = self._req("POST", "/api/note_img",
                         {"data_b64": _PNG1PX, "ext": "gif"})
        self.assertEqual(s, 400)
        s, r = self._req("POST", "/api/note_img",
                         {"data_b64": "不是base64!!", "ext": "png"})
        self.assertEqual(s, 400)
        s, r = self._req("POST", "/api/note_img", {"ext": "png"})
        self.assertEqual(s, 400)


if __name__ == "__main__":
    unittest.main()
