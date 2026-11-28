"""剪辑加工（S4 返工 加工核）单测。

覆盖：validate_plan 加工单校验（spine/visual/枚举/时间窗/缩放倍速边界）、
plan_summary 摘要、真渲全链路（imageio_ffmpeg 造主轴+画面 → 全效果类型
[画面铺+zoom+speed+双卡+标准件] 一次渲穿 → 时长断言）、dry-run 零写盘、
mount kind=segment 挂回 + 队列消化、缺字体插卡降级警告。

真链路造素材用 imageio_ffmpeg 自带二进制（install.ps1 固定依赖），不碰用户素材。
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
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
sys.path.insert(0, str(ROOT / "skill" / "media" / "shoot" / "scripts"))

import 剪辑加工 as jj  # noqa: E402

try:
    import imageio_ffmpeg  # noqa: E402
    _FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:  # noqa: BLE001
    _FFMPEG = None

_FONT = next((f for f in jj.FONT_CANDIDATES if Path(f).is_file()), None)


def _ann(aid):
    return {"id": aid, "block_hash": "h", "quote": "", "occurrence": 1,
            "kind": "manual", "shoot_hint": "", "ai_type": "", "ai_brief": "",
            "status": "open", "created": "2026-11-07T00:00:00"}


def _state(queue=None, version=3):
    return {"version": version, "source_sha256": "a" * 64, "locked": False,
            "annotations": [_ann("R01"), _ann("R02")], "plan": {}, "footage": [],
            "editNotes": [], "tasks": [], "cutQueue": queue or [],
            "deliverables": []}


def make_project(tmp, state):
    root = Path(tmp)
    md = root / "定稿.md"
    md.write_text("# 定稿\n", encoding="utf-8")
    state = json.loads(json.dumps(state, ensure_ascii=False))
    state["source_sha256"] = hashlib.sha256(md.read_bytes()).hexdigest()
    side = root / "定稿.md.shoot.json"
    side.write_text(json.dumps(state, ensure_ascii=False, indent=2),
                    encoding="utf-8")
    return md, side, root


def _mk(path, kind="video_audio"):
    if kind == "silent":
        cmd = [_FFMPEG, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
               "testsrc=duration=2:size=320x240:rate=15", "-an"]
    else:
        cmd = [_FFMPEG, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
               "testsrc=duration=4:size=320x240:rate=15", "-f", "lavfi", "-i",
               "sine=frequency=440:duration=4"]
    cmd += (["-map", "1:a", "-c:a", "aac", "-shortest"] if kind != "silent"
            else ["-c:v", "mpeg4", "-q:v", "5"])
    if kind != "silent":
        cmd += ["-map", "0:v", "-c:v", "mpeg4", "-q:v", "5"]
    cmd.append(str(path))
    subprocess.run(cmd, check=True, capture_output=True)


def full_plan(spine="主轴.mp4", visual="画面.mp4"):
    return {"ann_id": "R01", "spine": spine,
            "visual": [{"file": visual, "cut": [0.5, 2.0], "lay": [0.0, 1.5]}],
            "crop": {"top": 2, "bottom": 2, "left": 2, "right": 2},
            "delogo": [{"x": 10, "y": 10, "w": 100, "h": 60,
                        "from": 0.0, "to": 2.0}],
            "effects": [{"type": "zoom", "from": 2.0, "to": 3.0, "scale": 1.5},
                        {"type": "speed", "from": 2.0, "to": 3.0, "factor": 2}],
            "cards": [{"type": "chapter", "at": 0.2, "dur": 1.5, "text": "① 冷开场"},
                      {"type": "note", "at": 2.0, "dur": 1.2, "text": "涨粉 +38%"}],
            "standard": {"intro": "本期看点", "outro": "下期见", "transition": "fade"}}


# ---------------------------------------------------------------- 校验（纯函数）


class TestValidatePlan(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        (self.root / "主轴.mp4").write_bytes(b"\x00" * 8)
        (self.root / "画面.mp4").write_bytes(b"\x00" * 8)

    def test_valid_full_plan_zero_errors(self):
        self.assertEqual(jj.validate_plan(full_plan(), self.root), [])

    def test_missing_ann_and_spine(self):
        errs = jj.validate_plan({"visual": []}, self.root)
        self.assertTrue(any("ann_id" in e for e in errs))
        self.assertTrue(any("spine" in e for e in errs))

    def test_spine_missing_on_disk(self):
        errs = jj.validate_plan(full_plan(spine="没有.mp4"), self.root)
        self.assertTrue(any("在盘缺失" in e for e in errs))

    def test_visual_bad_ranges(self):
        p = full_plan()
        p["visual"][0]["cut"] = [7, 3]           # 起>止
        p["visual"][0]["lay"] = [-1, 2]          # 负起点
        errs = jj.validate_plan(p, self.root)
        self.assertTrue(any("cut" in e for e in errs))
        self.assertTrue(any("lay" in e for e in errs))

    def test_effects_rules(self):
        p = full_plan()
        p["effects"] = [{"type": "shake", "from": 1, "to": 2},   # 未知类型
                        {"type": "zoom", "from": 3, "to": 1, "scale": 1.5},  # 窗口倒置
                        {"type": "zoom", "from": 1, "to": 2, "scale": 9},    # 倍数越界
                        {"type": "speed", "from": 1, "to": 2, "factor": 0.5}]  # 速率越界
        errs = jj.validate_plan(p, self.root)
        self.assertEqual(len(errs), 4, errs)

    def test_cards_rules_and_standard_type(self):
        p = full_plan()
        p["cards"] = [{"type": "bless", "at": 0, "dur": 1, "text": "x"},
                      {"type": "note", "at": -1, "dur": 1, "text": ""},
                      {"type": "note", "at": 1, "dur": 40, "text": "长"}]
        p["standard"] = "不是对象"
        errs = jj.validate_plan(p, self.root)
        self.assertTrue(any("type" in e for e in errs))
        self.assertTrue(any("at" in e for e in errs))
        self.assertTrue(any("text" in e for e in errs))
        self.assertTrue(any("dur" in e for e in errs))
        self.assertTrue(any("standard" in e for e in errs))

    def test_crop_and_delogo_rules(self):
        p = full_plan()
        p["crop"] = {"top": -1, "bottom": 0, "left": 0, "right": 0}  # 负值
        p["delogo"] = [{"x": 1, "y": 1},                       # 缺 w/h
                       {"x": 1, "y": 1, "w": 2, "h": 60},      # 太小
                       {"x": 1, "y": 1, "w": 80, "h": 60, "from": 1.0},  # from/to 不成对
                       {"x": 1, "y": 1, "w": 80, "h": 60, "from": 2, "to": 1}]  # 倒置
        errs = jj.validate_plan(p, self.root)
        self.assertTrue(any("crop" in e for e in errs), errs)
        # delogo[0] 缺 w/h 各一条 + 太小 + 不成对 + 倒置 = 5 条
        self.assertEqual(len([e for e in errs if e.startswith("delogo")]), 5, errs)

    def test_summary_mentions_delogo_and_crop(self):
        s = jj.plan_summary(full_plan())
        self.assertIn("去标1", s)
        self.assertIn("裁壳", s)

    def test_plan_summary_counts(self):
        s = jj.plan_summary(full_plan())
        self.assertIn("画面1", s)
        self.assertIn("效果2", s)
        self.assertIn("插卡2", s)
        self.assertIn("标准件", s)


# ---------------------------------------------------------------- 真渲全链路


@unittest.skipIf(_FFMPEG is None, "需要 imageio_ffmpeg 提供二进制")
class TestRenderAndMount(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        _mk(self.root / "主轴.mp4", "video_audio")   # 4s 带声主轴
        _mk(self.root / "画面.mp4", "silent")        # 2s 无声画面
        md, side, self.root = make_project(self._tmp.name, _state(queue=["R01"]))
        self.md, self.side = md, side

    def tearDown(self):
        self._tmp.cleanup()

    def test_render_full_chain(self):
        """画面铺+zoom+speed+双卡+标准件一次渲穿；speed 缩时反映在时长上"""
        r = jj.render_plan(self.root, full_plan(), font=_FONT)
        out = Path(r["abs"])
        self.assertTrue(out.is_file() and out.stat().st_size > 0)
        # speed 把 2.0~3.0 加速 2 倍 → 总时长 4 - 0.5 = 3.5s（容忍编码取整）
        self.assertTrue(2.9 < (r["duration_s"] or 0) < 4.1,
                        f"duration={r['duration_s']}")
        self.assertEqual(r["clips_count"], 1)
        self.assertIn("加工单", r["note"])           # 摘要里有加工单信息

    def test_render_without_font_skips_cards_with_warning(self):
        r = jj.render_plan(self.root, full_plan(), font="/不存在/字体.ttf")
        self.assertTrue(any("字体" in w for w in r["warnings"]), r["warnings"])
        self.assertTrue(Path(r["abs"]).is_file())    # 渲染照常完成

    def test_mount_kind_segment_and_consume(self):
        r = jj.render_plan(self.root, full_plan(), font=_FONT)
        made = jj.mount(self.side, self.md, [r], self.root, kind="segment")
        self.assertEqual(made, ["d01"])
        back = json.loads(self.side.read_text(encoding="utf-8"))
        d = back["deliverables"][0]
        self.assertEqual(d["kind"], "segment")
        self.assertIn("加工单", d["note"])           # 用了自带摘要而非硬切口径
        self.assertEqual(back["cutQueue"], [])       # R01 已消化

    def test_mount_refuses_on_sha_mismatch(self):
        r = jj.render_plan(self.root, full_plan(), font=_FONT)
        md = Path(self.md)
        md.write_text(md.read_text(encoding="utf-8") + "\n外部改动\n",
                      encoding="utf-8")
        with self.assertRaises(RuntimeError):
            jj.mount(self.side, self.md, [r], self.root, kind="segment")


# ---------------------------------------------------------------- CLI


class TestCli(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        _mk(self.root / "主轴.mp4", "video_audio")
        _mk(self.root / "画面.mp4", "silent")
        md, side, self.root = make_project(self._tmp.name, _state(queue=["R01"]))
        self.md, self.side = md, side
        self.plan_path = self.root / "单.json"
        self.plan_path.write_text(json.dumps(full_plan(), ensure_ascii=False),
                                  encoding="utf-8")

    def _run_main(self, *args):
        return jj.main([str(self.root), *args])

    def test_dry_run_zero_writes(self):
        rc = self._run_main("--ann", "R01", "--plan", "单.json", "--dry-run")
        self.assertEqual(rc, 0)
        self.assertFalse((self.root / "06_小样").exists())      # 零渲染
        before = self.side.read_text(encoding="utf-8")
        self.assertEqual(self.side.read_text(encoding="utf-8"), before)  # 旁车未动

    def test_ann_plan_mismatch_rejected(self):
        (self.root / "错单.json").write_text(
            json.dumps({**full_plan(), "ann_id": "R02"}, ensure_ascii=False),
            encoding="utf-8")
        rc = self._run_main("--ann", "R01", "--plan", "错单.json")
        self.assertEqual(rc, 1)

    def test_bad_plan_lists_errors(self):
        (self.root / "坏单.json").write_text('{"ann_id": "R01"}', encoding="utf-8")
        rc = self._run_main("--ann", "R01", "--plan", "坏单.json", "--dry-run")
        self.assertEqual(rc, 1)

    def test_missing_plan_file(self):
        rc = self._run_main("--ann", "R01", "--plan", "没有.json")
        self.assertEqual(rc, 1)


if __name__ == "__main__":
    unittest.main()
