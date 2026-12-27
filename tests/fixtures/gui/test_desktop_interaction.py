import unittest
import runpy
import sys
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, mock_open, patch
import desktop
import desktop_accessibility as access
import test_desktop_accessibility as access_tests
from desktop import physical_keys
from interaction_receipts import assert_released_drag, captured_drag, cancelled


class ScrollShortcut(unittest.TestCase):
    start = dict(type="clip-scroll-start", seq=11, pid=42, scrollY=30)
    done = dict(type="clip-scroll", seq=13, pid=42, scrollY=30, updateMs=750.5)

    @classmethod
    def setUpClass(cls):
        with patch.dict(sys.modules, {"pyatspi": Mock()}):
            cls.driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))

    def exercise(self, schedule, *, forced=True, send_seconds=0, exit_at=None, stall=None, clip_error=None):
        # Run the shared accessibility wait on a fake monotonic clock. Even a
        # matching pair already present at key-down cannot satisfy this step.
        self.now = 0
        self.keys, self.receipts = [], []
        self.clip = Mock(side_effect=clip_error)
        history = [dict(self.start, seq=8), dict(self.done, seq=9), dict(type="surface", seq=10)]

        def advance(seconds):
            self.now = round(self.now + seconds, 6)

        def key(*names):
            self.keys.append(names)
            advance(send_seconds)

        def events():
            if not self.keys:
                return history
            batch = [event for at, event in schedule if at <= self.now]
            if stall == ("read", self.now):
                advance(1)
            return history + batch

        def poll():
            if stall == ("poll", self.now):
                advance(1)
            return 0 if exit_at is not None and self.now >= exit_at else None

        app = SimpleNamespace(pid=42, poll=poll, returncode=0)
        with patch.object(access.time, "monotonic", lambda: self.now), patch.object(access.time, "sleep", advance), \
             patch.object(access, "GLib", None), patch.object(sys, "stderr", StringIO()):
            self.driver["scroll_clip"](30, app, events, key, self.clip, self.receipts, forced_gc=forced)

    def check_failure(self, stage):
        self.assertEqual(self.keys, [("ctrl", "7")])
        self.assertEqual(len(self.receipts), 1)
        step = self.receipts[0]
        self.assertEqual(step["failed_stage"], stage)
        self.assertNotIn("clipped", step)
        if stage != "clipping":
            self.clip.assert_not_called()
            self.assertNotIn("completion_seq", step)
        if stage == "delivery":
            self.assertNotIn("start_seq", step)
        else:
            self.assertEqual(step["start_seq"], 11)

    def test_live_ordered_pair_precedes_clipping_and_only_forced_gc_gets_scene_time(self):
        for forced, start, done in [(False, 1, 1), (False, 10, 11), (True, 10, 39)]:
            with self.subTest(forced=forced, done=done):
                self.exercise([(start, self.start), (start, dict(type="surface", seq=12)),
                               (done, self.done)], forced=forced)
                self.assertEqual(self.keys, [("ctrl", "7")])
                self.clip.assert_called_once_with(30, "scroll 30")
                self.assertEqual(self.receipts, [dict(type="clip-scroll", scrollY=30, pid=42,
                    forced_gc=forced, after_seq=10, input_monotonic_ms=0, start_seq=11,
                    delivery_ms=start*1000, completion_seq=13, completion_ms=done*1000,
                    update_ms=750.5, clipped=True)])

    def test_delivery_and_completion_deadlines_include_transport_and_never_retry(self):
        for forced, send, schedule, stage, end in [
            (True, 0, [], "delivery", 12),
            (True, 0, [(13, self.start), (14, self.done)], "delivery", 12),
            (True, 12, [(1, self.start), (2, self.done)], "delivery", 12),
            (True, 4, [(12, self.start)], "delivery", 12),
            (False, 0, [(10, self.start), (13, self.done)], "completion", 12),
            (True, 0, [(1, self.start)], "completion", 31),
            (True, 0, [(1, self.start), (31, self.done)], "completion", 31),
        ]:
            with self.subTest(schedule=schedule, forced=forced, send=send):
                with self.assertRaisesRegex(TimeoutError, stage):
                    self.exercise(schedule, forced=forced, send_seconds=send)
                self.check_failure(stage)
                self.assertEqual(self.receipts[0]["failed_monotonic_ms"], end * 1000)

    def test_crossing_deadline_in_read_or_final_process_poll_rejects_visible_event(self):
        for operation in ["read", "poll"]:
            for stage, at, start in [("delivery", 11, 11), ("completion", 30, 1)]:
                with self.subTest(operation=operation, stage=stage):
                    with self.assertRaisesRegex(TimeoutError, stage):
                        self.exercise([(start, self.start), (at, self.done)], stall=(operation, at))
                    self.check_failure(stage)

    def test_exited_process_cannot_supply_either_receipt(self):
        for at, stage in [(1, "delivery"), (2, "completion")]:
            with self.subTest(stage=stage):
                with self.assertRaisesRegex(AssertionError, "exited"):
                    self.exercise([(1, self.start), (2, self.done)], exit_at=at)
                self.check_failure(stage)

    def test_invalid_receipts_cannot_be_skipped_in_favour_of_a_later_match(self):
        start, done = self.start, self.done
        for stage, batch in [
            ("delivery", [done, start]),
            ("delivery", [dict(start, seq=10), done]),
            ("delivery", [dict(start, pid=99), start, done]),
            ("delivery", [dict(start, scrollY=0), done]),
            ("completion", [start, dict(start, seq=12), done]),
            ("completion", [start, done, dict(done, seq=14)]),
            ("completion", [start, dict(done, seq=11)]),
            ("completion", [start, dict(done, seq=10)]),
            ("completion", [start, dict(done, pid=99), done]),
            ("completion", [start, dict(done, scrollY=39)]),
            ("completion", [start, dict(done, updateMs=-1)]),
            ("completion", [start, dict(done, updateMs=float("nan"))]),
        ]:
            with self.subTest(batch=batch):
                with self.assertRaises(AssertionError):
                    self.exercise([(1, event) for event in batch])
                self.check_failure(stage)

    def test_clipping_failure_retains_completed_pair_and_original_exception(self):
        failure = AssertionError("wrong extents " + "x" * 500)
        with self.assertRaises(AssertionError) as raised:
            self.exercise([(1, self.start), (2, self.done)], clip_error=failure)
        self.assertIs(raised.exception, failure)
        self.check_failure("clipping")
        self.assertEqual(self.receipts[0]["completion_seq"], 13)
        self.assertLessEqual(len(self.receipts[0]["error"]), 400)

    def test_clipped_peer_removal_requires_complete_owned_discovery(self):
        absent = self.driver["named_peer_absent"]
        trace = access.Trace(None)
        trace.emit = Mock()
        visible = access_tests.Accessible(name="Tiny multiline")
        for name in ("Scrolled first", "Scrolled second"):
            peer = access_tests.Accessible(name=name)
            stale = access_tests.Accessible(name=name)
            stale.clear_cache_single = lambda: setattr(stale, "name", "renamed")
            for status, pid, children in [
                ("target-absent", 42, [visible]),
                ("owned-pid-missing", 99, [visible]),
                ("owned-tree-empty", 42, []),
                ("accessibility-query-error", 42, [visible, LookupError("lost child")]),
                ("deadline-exhausted", 42, [visible]),
                ("candidate-unavailable", 42, [visible, stale]),
                ("found", 42, [visible, peer]),
            ]:
                with self.subTest(name=name, status=status):
                    owner = access_tests.Accessible(*children, role="application")
                    owner.setCacheMask = Mock()
                    root = access_tests.Accessible(owner)
                    with patch.object(access, "process_id", return_value=pid), \
                         access.budget(0 if status == "deadline-exhausted" else 8):
                        removed = absent(root, name, pid=42, trace=trace)
                    self.assertEqual(trace.last_tree["status"], status)
                    self.assertEqual(removed, status == "target-absent")

    def test_driver_preserves_failure_when_diagnostics_and_cleanup_fail(self):
        drive = self.driver["drive"]
        primary = TimeoutError("original observation")
        app = Mock(pid=42)
        streams = mock_open()
        streams.return_value.__exit__.side_effect = OSError("stream cleanup")
        writes = []

        def write(path, data):
            writes.append(path.name)
            if path.name != "application.pid":
                raise OSError("evidence unavailable")

        with patch.object(Path, "open", streams), \
             patch.dict(drive.__globals__, desktop=Mock(), observe=Mock(side_effect=primary)), \
             patch.object(desktop.subprocess, "Popen", return_value=app), \
             patch.object(desktop, "stop_group", side_effect=OSError("cleanup")) as stop, \
             patch.object(Path, "write_text", write):
            with self.assertRaises(TimeoutError) as raised:
                drive(SimpleNamespace(output=Path(__file__).parent, binary=__file__))
        self.assertIs(raised.exception, primary)
        stop.assert_called_once_with(app.pid, app)
        app.wait.assert_called_once()
        self.assertEqual(writes, ["application.pid", "FAIL.txt", "input.json", "accessibility.json", "interaction.json"])


class InteractionReceipts(unittest.TestCase):
    def test_scene_extents_require_exact_logical_clip_at_both_scales(self):
        with patch.dict(sys.modules, {"pyatspi": SimpleNamespace(WINDOW_COORDS=1)}):
            driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))
        origin = dict(x=7, y=31)
        for scale in [1, 2]:
            for expected in [[300, 20, 1, 1], [300, 100, 64, 10], [300, 110, 64, 10]]:
                with self.subTest(scale=scale, clip=expected):
                    x, y, width, height = expected
                    bounds = SimpleNamespace(x=x+origin["x"], y=y+origin["y"], width=width, height=height)
                    component = SimpleNamespace(getExtents=Mock(return_value=bounds))
                    node = SimpleNamespace(name="Clipped text", queryComponent=lambda: component)
                    observations = []
                    check = lambda: driver["scene_extents"](node, expected, origin, scale, observations, "clip")
                    self.assertTrue(check())
                    component.getExtents.assert_called_once_with(1)
                    self.assertEqual(observations[-1]["actual"], expected)
                    self.assertEqual(observations[-1]["scale"], scale)
                    for field in ["x", "y", "width", "height"]:
                        before = getattr(bounds, field)
                        setattr(bounds, field, before + 1)
                        self.assertFalse(check(), field + " drift accepted")
                        setattr(bounds, field, before)
                    # Reproduce GtkLabel's intrinsic multiline height winning
                    # over a tiny minimum request, retaining the failing receipt.
                    bounds.height = 48
                    self.assertFalse(check())
                    self.assertEqual(observations[-1]["actual"][3], 48)

    def test_x11_held_drag_converts_point_and_skips_stationary_motion_at_both_scales(self):
        with patch.dict(sys.modules, {"pyatspi": Mock()}):
            driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))
        pointer = driver["pointer_x11"]
        for scale in [1, 2]:
            fixture = access_tests.X11ClickDriver()
            fixture.setUp()
            fixture.title = "Nona scene interaction"
            fixture.geometry.update(WIDTH=str(400*scale),HEIGHT=str(340*scale))
            fixture.client_geometry = {k:int(v) for k,v in fixture.geometry.items()}
            fixture.position.update(X=str(80+171*scale),Y=str(60+31*scale))
            def run(command, **kwargs):
                kwargs.setdefault("timeout",3)
                return fixture.command(command, **kwargs)
            inputs = []
            with patch.dict(pointer.__globals__,run=run), patch.object(access.time,"monotonic",lambda:fixture.now):
                frame = SimpleNamespace(x=0,y=0,width=400,height=340)
                for point,action in [([171,31],"down"),([200,80],"move"),([200,80],"up")]:
                    pointer("42",point,frame,action,inputs,pid=1234)
            self.assertEqual([c for c in fixture.commands if c[1] in ["mousedown","mouseup","click"]],
                             [["xdotool","mousedown","1"],["xdotool","mouseup","1"]])
            self.assertEqual([c for c in fixture.commands if c[1] == "mousemove"],
                             [["xdotool","mousemove","--screen","0",str(80+200*scale),str(60+80*scale)]])
            self.assertEqual([r["device"] for r in inputs],[[171*scale,31*scale],[200*scale,80*scale],[200*scale,80*scale]])

    def test_interaction_wait_dispatches_accessibility_registration_and_removal(self):
        with patch.dict(sys.modules, {"pyatspi": Mock()}):
            driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))
        # Like AT-SPI registration/removal, completion arrives only when the
        # GLib context dispatches it. A polling-only driver times out forever.
        pending = [True]
        context = SimpleNamespace(pending=lambda: pending[0],
                                  iteration=lambda _: pending.__setitem__(0, False))
        glib = SimpleNamespace(MainContext=SimpleNamespace(default=lambda: context))
        app = SimpleNamespace(poll=lambda: None)
        with patch.object(access, "GLib", glib):
            self.assertTrue(driver["observe"](app, lambda: not pending[0], "AT-SPI removal", .01))

    def test_reopen_slower_than_input_requires_a_fresh_shortcut(self):
        with patch.dict(sys.modules, {"pyatspi": Mock()}):
            driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))
        for forced, delivered, failure in [(True, 1, None), (False, 1, "reopened"),
                                           (True, 13, "reopen shortcut delivery")]:
            with self.subTest(forced=forced, delivered=delivered):
                now = 0
                events = [("reopen-start", 8, 0), ("reopened", 9, 0),
                          ("reopen-start", 11, delivered), ("reopened", 12, delivered+15)]

                def seen(kind, *, after):
                    return next((dict(seq=seq) for event, seq, arrival in events
                                 if event == kind and seq > after and arrival <= now), None)

                def wait(check, description, seconds=12):
                    nonlocal now
                    deadline = now + seconds
                    while now <= deadline:
                        receipt = check()
                        if receipt:
                            return receipt
                        now += 1
                    raise TimeoutError(description)

                reopen = driver["wait_for_reopen"]
                if failure:
                    with self.assertRaisesRegex(TimeoutError, failure):
                        reopen(wait, seen, 10, forced_gc=forced)
                else:
                    self.assertEqual(reopen(wait, seen, 10, forced_gc=forced), dict(seq=12))

    def test_remapped_splitter_needs_fresh_hover_at_its_canvas_point(self):
        with patch.dict(sys.modules, {"pyatspi": Mock()}):
            driver = runpy.run_path(str(Path(__file__).with_name("drive-interaction.py")))
        match = driver["matching_scene_hover"]
        events = [
            dict(type="pointerenter", seq=85, x=228, y=135),
            dict(type="pointermove", seq=98, x=530, y=267),
            dict(type="pointerup", seq=99, x=228, y=135),
        ]
        point, origin = [228, 172], {"x": 0, "y": 37}
        self.assertIsNone(match(events, 97, point, origin))
        fresh = dict(type="pointerenter", seq=100, x=228, y=135)
        self.assertEqual(match(events + [fresh], 97, point, origin), fresh)

    def test_scene_shortcuts_use_real_evdev_press_and_release_codes(self):
        for key,code in [("1",2),("2",3),("3",4),("4",5),("7",8)]:
            commands, inputs = [], []
            run = Mock()
            physical_keys("wayland",["ctrl",key],run,lambda c: commands.append(c) or "ok",inputs)
            self.assertEqual(commands,["key 29 1",f"key {code} 1",f"key {code} 0","key 29 0"])
            run.assert_not_called()
            self.assertEqual(inputs[0]["transport"],"weston-seat")

    def test_drag_requires_actual_motion_and_release_outside_original_bounds(self):
        events = [dict(type="pointerdown",seq=1,pid=42,x=220,y=80),
                  dict(type="pointermove",seq=2,pid=42,x=500,y=150),
                  dict(type="pointerup",seq=3,pid=42,x=500,y=150)]
        self.assertEqual(captured_drag(events,0,[500,150])["up"],3)
        self.assertIsNone(captured_drag(events[:2],0,[500,150]))
        self.assertIsNone(captured_drag([events[0],events[2]],0,[500,150]))
        with self.assertRaisesRegex(AssertionError,"outside"):
            captured_drag(events,0,[220,80])
        events[1]["pid"] = 43
        with self.assertRaisesRegex(AssertionError,"foreign"):
            captured_drag(events,0,[500,150])

    def test_release_allows_stationary_reentry_but_not_the_new_outside_motion(self):
        receipt = dict(up=153, destination=[500, 185])
        events = [
            dict(type="pointermove", seq=151, x=500, y=185),
            dict(type="pointerenter", seq=155, x=500, y=185),
            dict(type="pointermove", seq=156, x=500, y=185),
            dict(type="pointerleave", seq=158, x=50, y=173),
        ]
        assert_released_drag(events, receipt)
        events[3] = dict(type="pointermove", seq=158, x=50, y=173)
        with self.assertRaisesRegex(AssertionError, "capture survived mouse-up"):
            assert_released_drag(events, receipt)

    def test_hide_detach_and_close_must_cancel_before_subsequent_input(self):
        for marker in ["shown","detached","reopened"]:
            events = [dict(type="pointerdown",seq=1,pid=42),dict(type=marker,seq=2,pid=42)]
            self.assertEqual(cancelled(events,0,marker)["reason"],marker)
            for kind in ["pointermove","pointerup"]:
                with self.assertRaisesRegex(AssertionError,"survived"):
                    cancelled(events+[dict(type=kind,seq=3,pid=42)],0,marker)
            with self.assertRaisesRegex(AssertionError,"acquired"):
                cancelled(events[1:],0,marker)


if __name__ == "__main__": unittest.main()
