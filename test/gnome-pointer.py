"""Exercise the actual portal callbacks without a desktop session or physical input."""
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

gi = Mock()
with patch.dict("sys.modules", {"gi": gi, "gi.repository": gi.repository}):
    portal = runpy.run_path(str(Path(__file__).parents[1] / "app/gnome-portal.py"))


class SelectionTest(unittest.TestCase):
    def test_require_control_and_one_monitor(self):
        bounds = {"position": (-1280, 144), "size": (1280, 720), "source_type": 1}
        stream = (7, bounds)
        select = portal["selected_monitor"]
        self.assertEqual(select({"devices": 3, "streams": [stream]}), stream)
        for malformed in (1, "x", [[]], [(1,)], [("id", bounds)], [(7, None)],
                          [(0, bounds)], [(7, dict(bounds, position=(0,)))],
                          [(7, dict(bounds, position=("x", 10)))]):
            with self.assertRaises(RuntimeError):
                select({"devices": 3, "streams": malformed})
        for devices in (0, 1, 2):
            with self.assertRaisesRegex(RuntimeError, "Remote Interaction"):
                select({"devices": devices, "streams": [stream]})
        for streams in ([], [stream, stream], [(7, dict(bounds, source_type=2))]):
            with self.assertRaisesRegex(RuntimeError, "one display"):
                select({"devices": 3, "streams": streams})
        for size in (None, (0, 3), ("120", 800), (12, -1), (64, 32, 2)):
            with self.assertRaisesRegex(RuntimeError, "display size"):
                select({"devices": 3, "streams": [(7, {"size": size})]})


class FrameTest(unittest.TestCase):
    def setUp(self):
        self.desktop = object.__new__(portal["Desktop"])
        self.desktop.sample = None
        self.desktop.origin = (0, 0)
        self.desktop.size = (2, 1)
        self.desktop.cursor = (1, 0)

    def push(self, pixels, meta=None):
        sample = Mock()
        caps = sample.get_caps().get_structure()
        caps.get_value.side_effect = {"width": 2, "height": 1}.get
        data = sample.get_buffer()
        data.get_size.return_value = len(pixels)
        data.extract_dup.return_value = pixels
        portal["GstVideo"].buffer_get_video_region_of_interest_meta_id.return_value = meta
        self.desktop.update(sample, 3)

    def test_cursor_only_update_preserves_pixels(self):
        self.push(b"")
        self.assertIsNone(self.desktop.sample)
        self.push(b"abcdefgh")
        self.push(b"", Mock(x=1, y=0))
        self.assertEqual(self.desktop.observed, 3)
        self.assertEqual(self.desktop.frame({})[1], b"abcdefgh")
        self.push(b"12345678")
        self.assertEqual(self.desktop.frame({})[1], b"12345678")

    def test_incomplete_frame_is_rejected(self):
        self.push(b"abc")
        with self.assertRaises(RuntimeError):
            self.desktop.frame({})


class PointerTest(unittest.TestCase):
    request = {"x": 320, "y": 100, "button": "left", "count": 1}

    def setUp(self):
        self.desktop = d = object.__new__(portal["Desktop"])
        d.cursor = (320, 100)
        d.observed = 1
        d.origin = (0, 0)
        d.size = (800, 600)
        d.node = 1
        d.stopping = False
        d.notify = Mock()
        d.activity = portal["Activity"]()
        self.done, self.fail = Mock(), Mock()
        self.time = 2
        clock = patch("time.monotonic", side_effect=lambda: self.time)
        clock.start()
        self.addCleanup(clock.stop)
        d.after_move(self.request, self.done, self.fail)
        self.check = portal["GLib"].timeout_add.call_args.args[1]
        d.notify.reset_mock()

    def sample(self, x, when):
        frame = Mock()
        frame.get_caps().get_structure().get_value.side_effect = {"width":800,"height":600}.get
        meta = None if x is None else Mock(x=x, y=100)
        portal["GstVideo"].buffer_get_video_region_of_interest_meta_id.return_value = meta
        self.desktop.update(frame, when)

    def test_delayed(self):
        self.sample(320, 1.99)
        self.assertTrue(self.check())
        self.done.assert_not_called()
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.done.assert_called_once()
        self.desktop.click(self.request)
        self.assertEqual(self.desktop.notify.call_count, 2)

    def test_fractional_negative_display_uses_stream_local_logical_coordinates(self):
        d = self.desktop
        d.origin, d.size = (-1280, 144), (1280, 720)
        d.move({"x": -640, "y": 504})
        self.assertEqual(d.notify.call_args.args[-2:], (640, 360))
        frame = Mock()
        frame.get_caps().get_structure().get_value.side_effect = {"width": 1920, "height": 1080}.get
        portal["GstVideo"].buffer_get_video_region_of_interest_meta_id.return_value = Mock(x=960, y=540)
        d.update(frame, 2.1)
        self.assertTrue(d.confirmed((-640, 504)))
        d.notify.reset_mock()
        for x, y in [(0, 145), (-1281, 145), (-1, 864), (-1, 143)]:
            with self.assertRaises(RuntimeError):
                d.move({"x": x, "y": y})
        d.notify.assert_not_called()

    def test_no_metadata(self):
        self.sample(None, 2.1)
        self.time = 2.4
        self.assertFalse(self.check())
        self.fail.assert_called_once()
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_moved_after_confirmation(self):
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.sample(321, 2.2)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_stopped(self):
        self.desktop.stopping = True
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()


if __name__ == "__main__":
    unittest.main()
