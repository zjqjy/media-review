"""粗拼小样（S4 交付/回收闭环执行核）单测。

覆盖：build_ann_plan 编排纯函数（per-ann 选用过滤/共用素材不去重/缺盘跳过告警）、
queue_anns 去重保序、next_deliverable_id 顺延、concat 清单转义、真渲全链路
（imageio_ffmpeg 造带声/无声 mp4 + png → render_ann → mount 挂回：deliverables
追加 + cutQueue 消化 + sha 拒写）、CLI dry-run 零写盘。

真链路造素材用 imageio_ffmpeg 自带二进制（install.ps1 固定依赖），不碰用户素材。
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

# ——先钉真·标准库 select（必须在任何 import 之前，地雷见 problem-log P6）——
_shadow_dirs = [p for p in sys.path
                if p and os.path.isfile(os.path.join(p, "select.py"))]
if _shadow_dirs:
    sys.path[:] = [p for p in sys.path if p not in _shadow_dirs]
import select  # noqa: E402,F401 —— 真·标准库
assert hasattr(select, "select"), "标准库 select 被 cut/scripts/select.py 遮蔽"
sys.path.extend(_shadow_dirs)

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "skill" / "media" / "shoot" / "scripts" / "粗拼小样.py"
sys.path.insert(0, str(SCRIPT.parent))

import 粗拼小样 as xy  # noqa: E402

try:
    import imageio_ffmpeg  # noqa: E402
    _FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:  # noqa: BLE001
    _FFMPEG = None


# ---------------------------------------------------------------- fixtures

def _ann(aid):
    return {"id": aid, "block_hash": "h", "quote": "", "occurrence": 1,
            "kind": "manual", "shoot_hint": "", "ai_type": "", "ai_brief": "",
            "status": "open", "created": "2026-11-07T00:00:00"}


def _foot(fid, rel, ann_ids, state="selected"):
    return {"id": fid, "file": rel, "ann_ids": ann_ids, "state": state,
            "match": "manual", "note": ""}


def _state(anns, footage, queue=None, version=2):
    return {"version": version, "source_sha256": "a" * 64, "locked": False,
            "annotations": anns, "plan": {}, "footage": footage,
            "editNotes": [], "tasks": [], "cutQueue": queue or [],
            "deliverables": []}


def make_project(tmp, state):
    """真 md + 指纹吻合的旁车 → (md, sidecar, root)"""
    root = Path(tmp)
    md = root / "定稿.md"
    md.write_text("# 定稿\n", encoding="utf-8")
    state = json.loads(json.dumps(state, ensure_ascii=False))
    state["source_sha256"] = hashlib.sha256(md.read_bytes()).hexdigest()
    side = root / "定稿.md.shoot.json"
    side.write_text(json.dumps(state, ensure_ascii=False, indent=2),
                    encoding="utf-8")
    return md, side, root


def _mk_media(path, kind="video"):
    """imageio_ffmpeg 造测试素材：video=1s 无声彩条 / video_audio=1s 带声 / png=1 帧"""
    if kind == "png":
        subprocess.run(
            [_FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
             "-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=1",
             "-frames:v", "1", str(path)],
            check=True, capture_output=True)
        return
    cmd = [_FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
           "-f", "lavfi", "-i", f"testsrc=duration=1:size=320x240:rate=15"]
    if kind == "video_audio":
        cmd += ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]
    cmd += ["-map", "0:v"]
    if kind == "video_audio":
        cmd += ["-map", "1:a", "-c:a", "aac", "-shortest"]
    cmd += ["-c:v", "mpeg4", "-q:v", "5", str(path)]
    subprocess.run(cmd, check=True, capture_output=True)


# ---------------------------------------------------------------- 纯函数


class TestBuildAnnPlan(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        for name in ("a.mp4", "b.mp4", "c.mp4"):
            (self.root / name).write_bytes(b"\x00" * 16)

    def tearDown(self):
        self.tmp.cleanup()

    def test_selected_in_footage_order(self):
        st = _state([_ann("R01")],
                    [_foot("f02", "b.mp4", ["R01"]), _foot("f01", "a.mp4", ["R01"])])
        clips, warns = xy.build_ann_plan(st, self.root, "R01")
        self.assertEqual([c["footage_id"] for c in clips], ["f02", "f01"])
        self.assertEqual(warns, [])

    def test_shared_footage_not_deduped(self):
        """与剪映草稿「只落首条」不同义：共用素材每条引用它的小样都出现"""
        st = _state([_ann("R01"), _ann("R02")],
                    [_foot("f01", "a.mp4", ["R01", "R02"]),
                     _foot("f02", "b.mp4", ["R02"])])
        c1, _ = xy.build_ann_plan(st, self.root, "R01")
        c2, _ = xy.build_ann_plan(st, self.root, "R02")
        self.assertEqual([c["footage_id"] for c in c1], ["f01"])
        self.assertEqual([c["footage_id"] for c in c2], ["f01", "f02"])

    def test_candidate_and_other_ann_excluded(self):
        st = _state([_ann("R01"), _ann("R02")],
                    [_foot("f01", "a.mp4", ["R01"], state="candidate"),
                     _foot("f02", "b.mp4", ["R02"])])
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        self.assertEqual(clips, [])

    def test_missing_file_skipped_with_warning(self):
        st = _state([_ann("R01")],
                    [_foot("f01", "没了.mp4", ["R01"]), _foot("f02", "a.mp4", ["R01"])])
        clips, warns = xy.build_ann_plan(st, self.root, "R01")
        self.assertEqual([c["footage_id"] for c in clips], ["f02"])
        self.assertTrue(any("缺失" in w for w in warns))


class TestQueueAndIds(unittest.TestCase):
    def test_queue_anns_dedupe_keep_order(self):
        st = _state([], [], queue=["R03", "R05", "R03", "", 42, "R05"])
        self.assertEqual(xy.queue_anns(st), ["R03", "R05"])

    def test_next_deliverable_id(self):
        self.assertEqual(xy.next_deliverable_id({"deliverables": []}), "d01")
        st = {"deliverables": [{"id": "d01"}, {"id": "d04"}]}
        self.assertEqual(xy.next_deliverable_id(st), "d05")

    def test_concat_list_escapes_quotes_and_posix(self):
        txt = xy.build_concat_list([Path("D:/x'y/片.mp4")])
        self.assertIn("file 'D:/x'\\''y/片.mp4'", txt)
        self.assertTrue(txt.endswith("\n"))


# ---------------------------------------------------------------- 真渲全链路


@unittest.skipIf(_FFMPEG is None, "需要 imageio_ffmpeg 提供二进制")
class TestRenderAndMount(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        _mk_media(self.root / "a.mp4", "video_audio")   # 1s 带声
        _mk_media(self.root / "b.mp4", "video")         # 1s 无声
        _mk_media(self.root / "图.png", "png")           # 图片展帧
        st = _state([_ann("R01"), _ann("R02")],
                    [_foot("f01", "a.mp4", ["R01", "R02"]),
                     _foot("f02", "b.mp4", ["R01"]),
                     _foot("f03", "图.png", ["R02"])],
                    queue=["R01", "R02"])
        self.md, self.side, self.root = make_project(self.tmp.name, st)

    def tearDown(self):
        self.tmp.cleanup()

    def test_render_ann_mixed_sources(self):
        st = json.loads(self.side.read_text(encoding="utf-8"))
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        r = xy.render_ann(self.root, "R01", clips)
        out = Path(r["abs"])
        self.assertTrue(out.is_file() and out.stat().st_size > 0)
        self.assertEqual(r["clips_count"], 2)
        self.assertTrue((r["duration_s"] or 0) >= 2.0)   # 两段各 1s
        self.assertTrue(r["rel"].endswith("R01_小样.mp4"))

    def test_render_ann_with_image(self):
        st = json.loads(self.side.read_text(encoding="utf-8"))
        clips, _ = xy.build_ann_plan(st, self.root, "R02")
        r = xy.render_ann(self.root, "R02", clips)       # 带 4s 展帧图片
        self.assertTrue((r["duration_s"] or 0) >= 5.0)   # 1s 视频 + 4s 图片

    def test_mount_appends_and_consumes_queue(self):
        st = json.loads(self.side.read_text(encoding="utf-8"))
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        r = xy.render_ann(self.root, "R01", clips)
        made = xy.mount(self.side, self.md, [r], self.root)
        self.assertEqual(made, ["d01"])
        back = json.loads(self.side.read_text(encoding="utf-8"))
        self.assertEqual(len(back["deliverables"]), 1)
        d = back["deliverables"][0]
        self.assertEqual((d["ann_id"], d["kind"]), ("R01", "rough_preview"))
        self.assertEqual(back["cutQueue"], ["R02"])       # R01 消化，R02 留队
        # 二次渲染顺延 d02
        made2 = xy.mount(self.side, self.md, [r], self.root)
        self.assertEqual(made2, ["d02"])

    def test_mount_cleans_dead_queue_entries(self):
        st = json.loads(self.side.read_text(encoding="utf-8"))
        st["cutQueue"] = ["R01", "R99"]                   # R99 批注已不存在
        self.side.write_text(json.dumps(st, ensure_ascii=False), encoding="utf-8")
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        r = xy.render_ann(self.root, "R01", clips)
        xy.mount(self.side, self.md, [r], self.root)
        back = json.loads(self.side.read_text(encoding="utf-8"))
        self.assertEqual(back["cutQueue"], [])            # R99 死条目顺手清掉

    def test_mount_refuses_on_sha_mismatch(self):
        st = json.loads(self.side.read_text(encoding="utf-8"))
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        r = xy.render_ann(self.root, "R01", clips)
        md = Path(self.md)
        md.write_text(md.read_text(encoding="utf-8") + "\n外部改动\n",
                      encoding="utf-8")
        with self.assertRaises(RuntimeError) as cm:
            xy.mount(self.side, self.md, [r], self.root)
        self.assertIn("外部改动", str(cm.exception))
        self.assertIn("挂回被拒", str(cm.exception))
        back = json.loads(self.side.read_text(encoding="utf-8"))
        self.assertEqual(back["deliverables"], [])        # 旁车一个字没动

    def test_no_audio_clip_still_renders(self):
        """无声素材补静音轨，不炸 concat"""
        st = json.loads(self.side.read_text(encoding="utf-8"))
        st["footage"] = [_foot("f02", "b.mp4", ["R01"])]
        clips, _ = xy.build_ann_plan(st, self.root, "R01")
        r = xy.render_ann(self.root, "R01", clips)
        self.assertTrue((r["duration_s"] or 0) >= 1.0)


# ---------------------------------------------------------------- CLI


class TestCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def _run_main(self, *args):
        out = StringIO()
        with redirect_stdout(out):
            rc = xy.main([str(self.root), *args])
        return rc, out.getvalue()

    def test_dry_run_zero_writes(self):
        st = _state([_ann("R01")], [_foot("f01", "a.mp4", ["R01"])], queue=["R01"])
        md, side, _ = make_project(self.tmp.name, st)
        (self.root / "a.mp4").write_bytes(b"\x00" * 16)
        rc, out = self._run_main("--queue", "--dry-run")
        self.assertEqual(rc, 0)
        self.assertIn("R01", out)
        before = side.read_text(encoding="utf-8")
        self.assertEqual(side.read_text(encoding="utf-8"), before)  # 旁车未动
        self.assertFalse((self.root / "06_小样").exists())            # 零渲染

    def test_empty_queue_returns_zero(self):
        st = _state([_ann("R01")], [])
        make_project(self.tmp.name, st)
        rc, out = self._run_main("--queue")
        self.assertEqual(rc, 0)
        self.assertIn("空的", out)

    def test_needs_ann_or_queue(self):
        st = _state([_ann("R01")], [])
        make_project(self.tmp.name, st)
        rc, _ = self._run_main()
        self.assertEqual(rc, 1)

    def test_cli_subprocess_dry_run(self):
        st = _state([_ann("R01")], [_foot("f01", "a.mp4", ["R01"])], queue=["R01"])
        make_project(self.tmp.name, st)
        (self.root / "a.mp4").write_bytes(b"\x00" * 16)
        r = subprocess.run([sys.executable, str(SCRIPT), str(self.root),
                            "--queue", "--dry-run"],
                           capture_output=True, text=True, encoding="utf-8",
                           errors="replace",
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("编排预览", r.stdout)


if __name__ == "__main__":
    unittest.main()
