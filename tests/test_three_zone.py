"""S5 三区工作台单测：暂存/成果 zone 操作（纯函数+HTTP API）+ 读回草稿链路。

覆盖：
  - set_deliv_zone：认可自动退回旧成果（单槽位）/退回暂存/非法值/未知条目；
  - approve_footage：按挂接批注生成 approved deliverable（kind=final）/没挂批注
    拒收/原始料拒收/同 file 同 R 幂等/换文件认可自动退旧；
  - HTTP API：/api/deliv_zone、/api/deliv_from_footage 真落盘与 400/409；
  - 读回草稿：parse_draft（合成 draft_content.json，text 轨忽略）、map_to_anns
    （登记精确/R 前缀兜底/外来素材/盘上缺失）、plan_readback（未动/整段被删/
    重拼计划）、真渲链路（imageio_ffmpeg 造 1s 彩条 → 剪映里掐两段 → 读回 mount
    进暂存区，产物时长断言；依赖缺失时 skip）。
"""
import hashlib
import json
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
sys.path.insert(0, str(ROOT / "skill" / "media" / "shoot" / "scripts"))

import shoot_server  # noqa: E402
import 读回草稿 as rb  # noqa: E402

try:
    import imageio_ffmpeg  # noqa: E402
    _FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:  # noqa: BLE001
    _FFMPEG = None


# ---------------------------------------------------------------- fixtures

def mk_state(version=4, anns=("R01", "R02"), delivs=(), footage=()):
    return {
        "version": version,
        "source_sha256": "a" * 64,
        "locked": False,
        "annotations": [
            {"id": aid, "block_hash": f"h{i}", "quote": "", "occurrence": 1,
             "kind": "manual", "shoot_hint": "", "ai_type": "", "ai_brief": "",
             "status": "open", "created": "2026-11-07T10:00:00"}
            for i, aid in enumerate(anns)],
        "plan": {"checklist_md": "", "ai_tasks_md": ""},
        "footage": list(footage),
        "editNotes": [],
        "tasks": [],
        "cutQueue": [],
        "deliverables": list(delivs),
    }


def mk_deliv(did="d01", ann="R01", file="06_小样/R01_成品段.mp4",
             kind="segment", zone=None):
    d = {"id": did, "ann_id": ann, "file": file, "kind": kind,
         "created": "2026-11-07T12:00:00", "note": ""}
    if zone is not None:
        d["zone"] = zone
    return d


# ---------------------------------------------------------------- 纯函数：zone

class TestSetDelivZone(unittest.TestCase):
    def test_认可自动退回旧成果(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01", zone="approved"),
                              mk_deliv("d02", "R01")])
        entry, revoked = shoot_server.set_deliv_zone(st, "d02", "approved")
        self.assertEqual(revoked, ["d01"])
        self.assertEqual(entry["zone"], "approved")
        zones = {d["id"]: d.get("zone") for d in st["deliverables"]}
        self.assertEqual(zones, {"d01": "staged", "d02": "approved"})  # 单槽位

    def test_退回暂存(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01", zone="approved")])
        entry, revoked = shoot_server.set_deliv_zone(st, "d01", "staged")
        self.assertEqual((entry["zone"], revoked), ("staged", []))

    def test_非法zone与未知条目(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        with self.assertRaises(ValueError):
            shoot_server.set_deliv_zone(st, "d01", "recycled")
        with self.assertRaises(ValueError):
            shoot_server.set_deliv_zone(st, "d99", "approved")

    def test_缺省zone当暂存(self):
        # agent 追加的条目没有 zone 字段 → 读端当 staged，认可照常工作
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        entry, _ = shoot_server.set_deliv_zone(st, "d01", "approved")
        self.assertEqual(entry["zone"], "approved")


class TestApproveFootage(unittest.TestCase):
    def test_没挂批注拒收(self):
        st = mk_state(footage=[{"id": "f01", "file": "04_成片/R01.mp4",
                                "ann_ids": [], "state": "selected"}])
        with self.assertRaises(ValueError) as cm:
            shoot_server.approve_footage(st, "f01")
        self.assertIn("挂批注", str(cm.exception))

    def test_原始料拒收(self):
        st = mk_state(footage=[{"id": "f01", "file": "03_实拍/a.mp4",
                                "ann_ids": ["R01"], "state": "selected",
                                "stage": "raw"}])
        with self.assertRaises(ValueError) as cm:
            shoot_server.approve_footage(st, "f01")
        self.assertIn("原始料", str(cm.exception))

    def test_按挂接批注各生成一条(self):
        st = mk_state(footage=[{"id": "f01", "file": "04_成片/R01_开头_v2.mp4",
                                "ann_ids": ["R01", "R02"], "state": "selected",
                                "stage": "final"}])
        added, revoked = shoot_server.approve_footage(st, "f01")
        self.assertEqual([a["ann_id"] for a in added], ["R01", "R02"])
        self.assertTrue(all(a["zone"] == "approved" and a["kind"] == "final"
                            for a in added))
        self.assertEqual(revoked, [])

    def test_换文件认可自动退旧_同文件幂等(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01", "04_成片/旧版.mp4",
                                       kind="final", zone="approved")],
                      footage=[{"id": "f01", "file": "04_成片/新版.mp4",
                                "ann_ids": ["R01"], "state": "selected",
                                "stage": "fine"}])
        added, revoked = shoot_server.approve_footage(st, "f01")
        self.assertEqual(len(added), 1)
        self.assertEqual(revoked, ["d01"])                    # 旧成果退回暂存
        zones = {d["id"]: d.get("zone") for d in st["deliverables"]}
        self.assertEqual(zones["d01"], "staged")
        # 再点一次（同 file 同 R）→ 幂等不堆条目
        added2, revoked2 = shoot_server.approve_footage(st, "f01")
        self.assertEqual((added2, revoked2), ([], []))
        self.assertEqual(len(st["deliverables"]), 2)


# ---------------------------------------------------------------- S5-H 提要求/移除/登记

class TestDelivReqRemoveRegister(unittest.TestCase):
    """暂存卡 ✂️提要求（存 req+自动排队）/ ✕移除（删登记不动盘）/ ＋登记成果"""

    def test_提要求存字段并自动排队(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        entry = shoot_server.set_deliv_req(st, "d01", "品牌标再遮严一点")
        self.assertEqual(entry["req"], "品牌标再遮严一点")
        self.assertEqual(st["cutQueue"], ["R01"])   # 非空自动排进待剪队列

    def test_清空要求不动队列(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")], )
        shoot_server.set_deliv_req(st, "d01", "再剪紧凑些")
        entry = shoot_server.set_deliv_req(st, "d01", "")
        self.assertNotIn("req", entry)
        self.assertEqual(st["cutQueue"], ["R01"])   # 清除只删字段，队列归面板管

    def test_要求必须是字符串_条目要存在(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        with self.assertRaises(ValueError):
            shoot_server.set_deliv_req(st, "d01", 123)
        with self.assertRaises(ValueError):
            shoot_server.set_deliv_req(st, "d99", "x")

    def test_移除删登记不碰别的(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01"),
                              mk_deliv("d02", "R02", zone="approved")])
        removed = shoot_server.remove_deliverable(st, "d01")
        self.assertEqual(removed["id"], "d01")
        self.assertEqual([d["id"] for d in st["deliverables"]], ["d02"])
        with self.assertRaises(ValueError):
            shoot_server.remove_deliverable(st, "d01")   # 已删再删=不存在

    def test_登记成果_缺文件根外未知批注非法zone全拒(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            old_root = shoot_server.CTX["project_root"]
            Path(tmp, "a.mp4").write_bytes(b"x")
            shoot_server.CTX["project_root"] = tmp
            try:
                st = mk_state()
                with self.assertRaises(ValueError):
                    shoot_server.register_deliverable(st, "R01", "a.mp4", "recycled")
                with self.assertRaises(ValueError):
                    shoot_server.register_deliverable(st, "R99", "a.mp4")
                with self.assertRaises(ValueError):
                    shoot_server.register_deliverable(st, "R01", "")
                with self.assertRaises(ValueError):
                    shoot_server.register_deliverable(st, "R01", "../外面.mp4")
                entry, revoked = shoot_server.register_deliverable(
                    st, "R01", "a.mp4")
                self.assertEqual(entry["kind"], "asset")
                self.assertEqual(entry["zone"], "staged")   # 缺省落暂存区
                self.assertEqual(revoked, [])
            finally:
                shoot_server.CTX["project_root"] = old_root

    def test_登记直接进成果区走单槽位退旧(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            old_root = shoot_server.CTX["project_root"]
            Path(tmp, "b.mp4").write_bytes(b"x")
            shoot_server.CTX["project_root"] = tmp
            try:
                st = mk_state(delivs=[mk_deliv("d01", "R01", zone="approved")])
                entry, revoked = shoot_server.register_deliverable(
                    st, "R01", "b.mp4", zone="approved")
                self.assertEqual(revoked, ["d01"])
                zones = {d["id"]: d["zone"] for d in st["deliverables"]}
                self.assertEqual(zones, {"d01": "staged", entry["id"]: "approved"})
            finally:
                shoot_server.CTX["project_root"] = old_root


# ---------------------------------------------------------------- HTTP API

class TestZoneApi(unittest.TestCase):
    """起真服务走 /api/deliv_zone、/api/deliv_from_footage（落盘/400/409）"""

    @classmethod
    def setUpClass(cls):
        cls.srv = shoot_server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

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
        # 立即 rmtree 报 OSError——重试几次让锁落地（同 test_delivery_loop 口径）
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

    def _open(self, state):
        root = Path(self._tmp.name)
        (root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        state["source_sha256"] = hashlib.sha256(
            (root / "定稿.md").read_bytes()).hexdigest()
        (root / "定稿.md.shoot.json").write_text(
            json.dumps(state, ensure_ascii=False), encoding="utf-8")
        s, _ = self._req("POST", "/api/project", {"project": str(root)})
        self.assertEqual(s, 200)
        return root

    def test_deliv_zone_roundtrip_persists(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        root = self._open(st)
        s, r = self._req("POST", "/api/deliv_zone",
                         {"deliv_id": "d01", "zone": "approved"})
        self.assertEqual(s, 200)
        self.assertEqual(r["entry"]["zone"], "approved")
        s, r = self._req("GET", "/api/state")
        self.assertEqual(r["state"]["deliverables"][0]["zone"], "approved")  # 真落盘
        _ = root

    def test_deliv_zone_bad_400(self):
        self._open(mk_state(delivs=[mk_deliv("d01", "R01")]))
        s, r = self._req("POST", "/api/deliv_zone",
                         {"deliv_id": "d99", "zone": "approved"})
        self.assertEqual(s, 400)
        self.assertIn("d99", r["error"])
        s, r = self._req("POST", "/api/deliv_zone", {"deliv_id": "d01",
                                                     "zone": "黄区"})
        self.assertEqual(s, 400)
        self.assertIn("zone", r["error"])

    def test_deliv_from_footage_roundtrip(self):
        st = mk_state(footage=[{"id": "f01", "file": "04_成片/R01_v2.mp4",
                                "ann_ids": ["R01"], "state": "selected",
                                "stage": "final"}])
        self._open(st)
        s, r = self._req("POST", "/api/deliv_from_footage", {"footage_id": "f01"})
        self.assertEqual(s, 200)
        self.assertEqual(len(r["added"]), 1)
        self.assertEqual(r["added"][0]["zone"], "approved")
        s, r = self._req("GET", "/api/state")
        self.assertEqual(r["state"]["deliverables"][0]["kind"], "final")  # 真落盘
        # 原始料 → 400
        st2 = mk_state(footage=[{"id": "f02", "file": "03_实拍/b.mp4",
                                 "ann_ids": ["R01"], "stage": "raw"}])
        self._open(st2)
        s, r = self._req("POST", "/api/deliv_from_footage", {"footage_id": "f02"})
        self.assertEqual(s, 400)
        self.assertIn("原始料", r["error"])

    def test_sha_guard_409(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        root = self._open(st)
        (root / "定稿.md").write_text("# 被外部改过\n", encoding="utf-8")
        s, r = self._req("POST", "/api/deliv_zone",
                         {"deliv_id": "d01", "zone": "approved"})
        self.assertEqual(s, 409)
        self.assertIn("外部修改", r["error"])

    def test_deliv_req_roundtrip_queues(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01")])
        self._open(st)
        s, r = self._req("POST", "/api/deliv_req",
                         {"deliv_id": "d01", "req": "品牌标再遮严一点"})
        self.assertEqual(s, 200)
        self.assertEqual(r["entry"]["req"], "品牌标再遮严一点")
        self.assertEqual(r["cutQueue"], ["R01"])               # 自动排队
        s, r = self._req("GET", "/api/state")
        self.assertEqual(r["state"]["deliverables"][0]["req"], "品牌标再遮严一点")
        s, r = self._req("POST", "/api/deliv_req",
                         {"deliv_id": "d01", "req": ""})       # 清除
        self.assertEqual(s, 200)
        self.assertNotIn("req", r["entry"])

    def test_deliv_remove_roundtrip(self):
        st = mk_state(delivs=[mk_deliv("d01", "R01"),
                              mk_deliv("d02", "R02")])
        self._open(st)
        s, r = self._req("POST", "/api/deliv_remove", {"deliv_id": "d01"})
        self.assertEqual(s, 200)
        self.assertEqual(r["removed"]["id"], "d01")
        s, r = self._req("GET", "/api/state")
        self.assertEqual([d["id"] for d in r["state"]["deliverables"]], ["d02"])
        s, r = self._req("POST", "/api/deliv_remove", {"deliv_id": "d01"})
        self.assertEqual(s, 400)

    def test_deliv_register_roundtrip(self):
        st = mk_state()
        root = self._open(st)
        (root / "c.mp4").write_bytes(b"\x00" * 16)
        s, r = self._req("POST", "/api/deliv_register",
                         {"ann_id": "R01", "file": str(root / "c.mp4"),
                          "zone": "approved"})
        self.assertEqual(s, 200)
        self.assertEqual(r["added"]["zone"], "approved")
        self.assertEqual(r["added"]["ann_id"], "R01")
        s, r = self._req("GET", "/api/state")
        self.assertEqual(r["state"]["deliverables"][0]["kind"], "asset")


# ---------------------------------------------------------------- 读回草稿

DRAFT_MIN = {
    "materials": {"videos": []},
    "tracks": [],
}


def _mk_seg(mat_id, t_start, src_start, dur):
    return {"material_id": mat_id,
            "target_timerange": {"start": t_start, "duration": dur},
            "source_timerange": {"start": src_start, "duration": dur}}


class TestParseDraft(unittest.TestCase):
    def test_视频轨按时间轴序_text轨忽略(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = dict(DRAFT_MIN)
            d["materials"]["videos"] = [{"id": "m1", "path": "X:/a.mp4"},
                                        {"id": "m2", "path": "X:/b.mp4"}]
            d["tracks"] = [
                {"type": "text", "segments": [{"material_id": "t1"}]},
                {"type": "video", "segments": [
                    _mk_seg("m2", 500_000, 0, 300_000),
                    _mk_seg("m1", 0, 100_000, 500_000)]},
            ]
            dd = Path(tmp) / "稿"
            dd.mkdir()
            (dd / "draft_content.json").write_text(
                json.dumps(d, ensure_ascii=False), encoding="utf-8")
            segs = rb.parse_draft(dd)
        self.assertEqual(len(segs), 2)                    # text 轨整条忽略
        self.assertEqual(segs[0]["path"], "X:/a.mp4")     # target 排序非数组序
        self.assertEqual((segs[0]["src_start"], segs[0]["dur"]),
                         (100_000, 500_000))

    def test_剪映零值键省略照样解析(self):
        """真机实锤：start=0 时剪映直接省略键——target 缺 start=首段不能吞，
        source 缺 start=没掐头不能误取时间轴位置"""
        with tempfile.TemporaryDirectory() as tmp:
            d = dict(DRAFT_MIN)
            d["materials"]["videos"] = [{"id": "m1", "path": "X:/a.mp4"}]
            d["tracks"] = [{"type": "video", "segments": [
                {"material_id": "m1",                                   # 首段：target 无 start
                 "target_timerange": {"duration": 500_000},
                 "source_timerange": {"start": 100_000, "duration": 500_000}},
                {"material_id": "m1",                                   # 次段：source 无 start（没掐头）
                 "target_timerange": {"start": 500_000, "duration": 300_000},
                 "source_timerange": {"duration": 300_000}},
            ]}]
            dd = Path(tmp) / "稿"
            dd.mkdir()
            (dd / "draft_content.json").write_text(
                json.dumps(d, ensure_ascii=False), encoding="utf-8")
            segs = rb.parse_draft(dd)
        self.assertEqual(len(segs), 2)                    # 两段都在（首段没被吞）
        self.assertEqual((segs[0]["t_start"], segs[0]["src_start"]),
                         (0, 100_000))
        self.assertEqual(segs[1]["src_start"], 0)         # 缺 start=0，不是 target start

    def test_缺文件人话报错(self):
        with self.assertRaises(RuntimeError) as cm:
            rb.parse_draft("哪儿有没有这个目录")
        self.assertIn("draft_content.json", str(cm.exception))

    def test_密文无dll给人话(self):
        """剪映 6+ 密文 + 找不到 DLL → 人话（JY_INSTALL_DIR/config.env 指路）"""
        import os as _os
        with tempfile.TemporaryDirectory() as tmp:
            dd = Path(tmp) / "稿"
            dd.mkdir()
            (dd / "draft_content.json").write_bytes(b"dJI0Db582a9u-not-json")
            old = rb._DLL_CACHE.get("dir")
            rb._DLL_CACHE["dir"] = None
            env = _os.environ.pop("JY_INSTALL_DIR", None)
            try:
                with self.assertRaises(RuntimeError) as cm:
                    rb.parse_draft(dd)
                msg = str(cm.exception)
                self.assertTrue("加密" in msg or "解密" in msg, msg)  # 有DLL=解密失败，无DLL=指路加密
            finally:
                if old:
                    rb._DLL_CACHE["dir"] = old
                elif "dir" in rb._DLL_CACHE:
                    del rb._DLL_CACHE["dir"]
                if env:
                    _os.environ["JY_INSTALL_DIR"] = env


class TestMapAndPlan(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        (self.root / "R01_成品段.mp4").write_bytes(b"x")
        (self.root / "R01_成品段_读回1.mp4").write_bytes(b"x")
        (self.root / "外来.mp4").write_bytes(b"x")

    def _state(self):
        return mk_state(delivs=[mk_deliv("d01", "R01", "R01_成品段.mp4",
                                         zone="approved")])

    def test_三级映射(self):
        segs = [{"path": str(self.root / "R01_成品段.mp4"),
                 "t_start": 0, "src_start": 0, "dur": 100},
                {"path": str(self.root / "R01_成品段_读回1.mp4"),
                 "t_start": 100, "src_start": 0, "dur": 50},   # 读回旧产物：前缀兜底
                {"path": str(self.root / "外来.mp4"),
                 "t_start": 200, "src_start": 0, "dur": 10},
                {"path": "C:/别处/不在项目里.mp4",
                 "t_start": 300, "src_start": 0, "dur": 10}]
        by_ann, foreign, missing = rb.map_to_anns(segs, self._state(),
                                                  str(self.root))
        self.assertEqual(sorted(by_ann), ["R01"])         # 两条都归 R01
        self.assertEqual(len(by_ann["R01"]), 2)
        self.assertEqual(len(foreign), 2)                 # 外来（含根外绝对路径）
        self.assertEqual(missing, [])

    def test_盘上缺失进missing(self):
        # 登记表里的成果文件被删 → 草稿还引用着 → 进 missing（认得出但拿不到）
        (self.root / "R01_成品段.mp4").unlink()
        segs = [{"path": str(self.root / "R01_成品段.mp4"),
                 "t_start": 0, "src_start": 0, "dur": 100}]
        _, _, missing = rb.map_to_anns(segs, self._state(), str(self.root))
        self.assertEqual(missing, [(str(self.root / "R01_成品段.mp4"), "R01")])

    def test_plan_未动不重渲(self):
        # 草稿单 chunk 全覆盖 → untouched；mount 不发生（readback 层保证）
        rebuild, untouched, deleted = rb.plan_readback(
            {"R01": [(str(self.root / "R01_成品段.mp4"), 0, 1_000_000)]},
            self._state(), str(self.root))
        self.assertEqual((rebuild, deleted), ([], []))
        self.assertEqual(untouched, ["R01"])

    def test_plan_整段被删(self):
        rebuild, untouched, deleted = rb.plan_readback(
            {}, self._state(), str(self.root))
        self.assertEqual(deleted, ["R01"])
        self.assertEqual((rebuild, untouched), ([], []))

    def test_plan_掐中段要重拼(self):
        rebuild, untouched, deleted = rb.plan_readback(
            {"R01": [(str(self.root / "R01_成品段.mp4"), 0, 400_000),
                     (str(self.root / "R01_成品段.mp4"), 600_000, 400_000)]},
            self._state(), str(self.root))
        self.assertEqual(deleted, [])
        self.assertEqual(untouched, [])
        self.assertEqual(len(rebuild), 1)
        self.assertEqual(rebuild[0]["chunks"],
                         [(0, 400_000), (600_000, 400_000)])  # 时间轴序


@unittest.skipUnless(_FFMPEG, "需要 imageio_ffmpeg")
class TestReadbackReal(unittest.TestCase):
    """真渲链路：1s 彩条 → 合成草稿掐两段 → 读回 mount 进暂存区。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name) / "proj"
        self.root.mkdir()
        (self.root / "定稿.md").write_text("# 定稿\n", encoding="utf-8")
        subprocess.run(
            [str(_FFMPEG), "-y", "-loglevel", "error",
             "-f", "lavfi", "-i", "testsrc=duration=1:size=256x256:rate=30",
             "-pix_fmt", "yuv420p", str(self.root / "R01_成品段.mp4")],
            check=True, capture_output=True)
        self.state = mk_state(
            anns=("R01",),
            delivs=[mk_deliv("d01", "R01", "R01_成品段.mp4", zone="approved")])
        self.state["source_sha256"] = hashlib.sha256(
            (self.root / "定稿.md").read_bytes()).hexdigest()
        (self.root / "定稿.md.shoot.json").write_text(
            json.dumps(self.state, ensure_ascii=False), encoding="utf-8")

    def _mk_draft(self, chunks):
        """chunks: [(src_start_us, dur_us)] → 合成草稿目录"""
        d = dict(DRAFT_MIN)
        d["materials"]["videos"] = [
            {"id": "m1", "path": str(self.root / "R01_成品段.mp4")}]
        d["tracks"] = [
            {"type": "text",
             "segments": [{"material_id": "t1",
                           "target_timerange": {"start": 0, "duration": 2_000_000}}]},
            {"type": "video",
             "segments": [_mk_seg("m1", i * dur, s, dur)
                          for i, (s, dur) in enumerate(chunks)]},
        ]
        dd = self.root / "草稿_R01"
        dd.mkdir()
        (dd / "draft_content.json").write_text(
            json.dumps(d, ensure_ascii=False), encoding="utf-8")
        return dd

    def test_掐中段读回进暂存(self):
        dd = self._mk_draft([(0, 400_000), (600_000, 400_000)])
        r = rb.readback(str(self.root), state=self.state, draft_path=str(dd))
        self.assertEqual(len(r["rebuilt"]), 1)
        self.assertEqual(r["rebuilt"][0]["ann_id"], "R01")
        self.assertEqual(r["rebuilt"][0]["chunks_count"], 2)
        self.assertEqual(r["mounted"], ["d02"])
        # 产物在盘、时长 ≈0.8s、名字带读回、绝不覆盖源成品段
        out = Path(r["rebuilt"][0]["abs"])
        self.assertTrue(out.is_file())
        self.assertIn("读回", out.name)
        self.assertNotEqual(out.name, "R01_成品段.mp4")
        self.assertAlmostEqual(rb.probe_duration(str(out)) or 0, 0.8, delta=0.15)
        # mount 落旁车：新条目无 zone（读端=staged 暂存区），note 带读回口径
        side = json.loads(
            (self.root / "定稿.md.shoot.json").read_text(encoding="utf-8"))
        d02 = next(d for d in side["deliverables"] if d["id"] == "d02")
        self.assertNotIn("zone", d02)          # agent 白名单口径：缺省即暂存
        self.assertIn("读回", d02["note"])
        self.assertEqual(
            next(d for d in side["deliverables"] if d["id"] == "d01")["zone"],
            "approved")                        # 旧成果一字不动

    def test_整段没动不制造版本(self):
        dd = self._mk_draft([(0, 1_000_000)])
        r = rb.readback(str(self.root), state=self.state, draft_path=str(dd))
        self.assertEqual(r["rebuilt"], [])
        self.assertEqual(r["untouched"], ["R01"])
        self.assertEqual(r["mounted"], [])
        side = json.loads(
            (self.root / "定稿.md.shoot.json").read_text(encoding="utf-8"))
        self.assertEqual(len(side["deliverables"]), 1)   # 不堆新条目

    def test_整段被删报告不静默(self):
        dd = self._mk_draft([])                          # video 轨空 → 全删
        r = rb.readback(str(self.root), state=self.state, draft_path=str(dd))
        self.assertEqual(r["deleted"], ["R01"])
        self.assertTrue(any("整段被删" in w for w in r["warnings"]))


if __name__ == "__main__":
    unittest.main()
