"""Exact geometry acceptance, without a display or invented theme corrections."""
import copy
import json
import struct
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from contextlib import contextmanager
import tempfile
import desktop_receipts as receipts
import desktop as driver


HERE = Path(__file__).parent


class Allocations(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads((HERE / "desktop-layout.json").read_text())
        self.tree = json.loads((HERE / "allocation-tree.json").read_text())
        self.frame = self.tree[0]
        self.surface = dict(pid=4725, session=1, slot=0, surface="0:10ad7120", scaleFactor=1,
                            type="surface", mapped=True, width=760, height=650, backend="GdkX11Display")
        # Explicit hypothetical GTK query returns; the old job did NOT collect
        # these. Only the raw AT-SPI tree below comes from job 141393030411.
        self.native = dict(self.surface, controls={
            "input": dict(id=2, epoch=1, border=dict(x=16, y=186, width=260, height=36),
                          viewport=dict(x=16, y=186, width=260, height=36), contentOrigin=dict(x=25, y=187)),
            "run": dict(id=3, epoch=1, border=dict(x=284, y=186, width=150, height=36),
                        viewport=dict(x=284, y=186, width=150, height=36), contentOrigin=dict(x=301, y=191)),
        })
        for control in self.native["controls"].values():
            control["content"] = self.content_queries(control, [0, 0, 760, 650])
        self.raw = {}
        by_ref = {tuple(row["reference"]): row for row in self.tree}
        for key, name in [("input", "Service name"), ("run", "Run service")]:
            row = next(row for row in self.tree if row["name"] == name and row["role"] != "label")
            current, ancestry = row, []
            while current is not self.frame:
                ancestry.append(dict(child=current["reference"], parent=current["parent"]["reference"]))
                current = by_ref[tuple(current["parent"]["reference"])]
            self.raw[key] = dict(owned_pid=4725, reference=row["reference"], live_name=row["name"],
                                 live_role=row["role"], validation="live", live_ancestry=ancestry,
                                 window_bounds=row["window_bounds"])

    def test_allocation_probe_resumes_only_its_own_producer_on_failure(self):
        app = SimpleNamespace(pid=42)
        ready = dict(child=57)
        with (patch.object(driver.os, "pidfd_open", create=True, return_value=8) as opened,
              patch.object(driver.os, "close") as closed,
              patch.object(driver.Path, "read_text", return_value="57 (python) S 42 42"),
              patch.object(driver.signal, "SIGSTOP", 19, create=True),
              patch.object(driver.signal, "SIGCONT", 18, create=True),
              patch.object(driver.signal, "pidfd_send_signal", create=True) as send):
            with self.assertRaisesRegex(RuntimeError, "measurement failed"):
                with driver.stable_allocation_tree(app, ready):
                    raise RuntimeError("measurement failed")
            opened.assert_called_once_with(57)
            self.assertEqual([args.args for args in send.call_args_list], [(8, 19), (8, 18)])
            closed.assert_called_once_with(8)
        with (patch.object(driver.os, "pidfd_open", create=True, return_value=8),
              patch.object(driver.os, "close"),
              patch.object(driver.Path, "read_text", return_value="57 (python) S 99 99"),
              patch.object(driver.signal, "pidfd_send_signal", create=True) as send):
            with self.assertRaisesRegex(AssertionError, "unowned"):
                with driver.stable_allocation_tree(app, ready):
                    self.fail("unowned producer was stopped")
            send.assert_not_called()

    def check(self):
        self.assertTrue(hasattr(receipts, "validate_control_allocations"), "native border acceptance is missing")
        return receipts.validate_control_allocations(self.native, self.raw, self.frame, self.fixture, self.surface)

    def test_appearance_title_is_specific_to_its_own_fixture(self):
        self.frame["name"] = "Native appearance"
        with self.assertRaisesRegex(AssertionError, "wrong native window"):
            self.check()
        receipts.validate_control_allocations(self.native, self.raw, self.frame, self.fixture,
                                              self.surface, title="Native appearance")

    @staticmethod
    def content_queries(control, root):
        # Hypothetical NEW native queries, kept separate from the original raw
        # receipts. The original job never queried a semantic root or canvas.
        x, y, w, h = root
        rect = lambda values: dict(zip(["x", "y", "width", "height"], values))
        relative = lambda field: dict(control[field], x=control[field]["x"]-x, y=control[field]["y"]-y)
        return dict(root=rect(root), rootLocal=rect([0, 0, w, h]), canvas=rect([0, 0, w, h]),
                    canvasWindow=rect(root), origin=dict(x=x, y=y),
                    window=rect([0, 0, 760, 650]), surfaceToWindow=dict(x=0, y=0),
                    scaleFactor=control.get("scaleFactor", 1),
                    border=relative("border"), viewport=relative("viewport"))

    def test_original_receipts_need_semantic_content_queries_and_keep_raw_coordinates(self):
        captured = json.loads((HERE / "content-origin-ee4643e5.json").read_text())
        for backend, original in captured.items():
            self.native = copy.deepcopy(original["control-native"])
            self.raw = copy.deepcopy(original["control-atspi"])
            self.frame = original["accessibility"]["tree"][0]
            self.surface = original["layout"]["observed"]
            # Missing evidence must fail, even on the old successful X11 match.
            with self.subTest(backend=backend, missing=True), self.assertRaises(AssertionError): self.check()
            root = original["accessibility"]["tree"][1]["window_bounds"]
            for control in self.native["controls"].values():
                control["content"] = self.content_queries(control, root)
            before = copy.deepcopy((self.native, self.raw))
            with self.subTest(backend=backend):
                result = self.check()
                self.assertEqual(result["input"]["border"], [16, 186, 260, 36])
                self.assertEqual(result["run"]["viewport"], [284, 186, 150, 36])
                self.assertEqual((self.native, self.raw), before)

    def test_real_x11_scale_two_extent_keeps_direct_canvas_floats(self):
        captured = json.loads((HERE / "content-extent-7a539ba7.json").read_text())
        self.native, self.raw = captured["control-native"], captured["control-atspi"]
        self.frame, self.surface = captured["frame"], captured["surface"]
        before = copy.deepcopy(captured)
        result = self.check()
        for key in ["input", "run"]:
            for field in ["border", "viewport"]:
                actual = result[key]
                self.assertEqual(actual[field], self.fixture["logical"][key])
                self.assertEqual(actual[field + "_canvas"], [self.native["controls"][key]["content"][field][k] for k in ["x", "y", "width", "height"]])
                self.assertEqual(actual[field + "_canvas_device_edges"], actual[field + "_device_edges"])
        self.assertNotEqual(result["run"]["border_canvas"][2], result["run"]["border"][2])
        self.assertEqual(captured, before)

    def test_authoritative_translation_rejects_pixel_and_float32_displacements(self):
        baseline = copy.deepcopy(self.native)
        for scale in [1, 2]:
            self.surface["scaleFactor"] = scale
            for key in ["input", "run"]:
                for field in ["border", "viewport"]:
                    for axis in ["x", "y", "width", "height"]:
                        value = baseline["controls"][key][field][axis]
                        bits = struct.unpack("I", struct.pack("f", value))[0]
                        adjacent = [struct.unpack("f", struct.pack("I", bits + step))[0] - value for step in [-1, 1]]
                        for delta in [1, -1, 1/scale, -1/scale, *adjacent]:
                            self.native = copy.deepcopy(baseline)
                            self.native["scaleFactor"] = scale
                            for control in self.native["controls"].values(): control["content"]["scaleFactor"] = scale
                            # Move BOTH observations consistently. Device-edge
                            # corroboration must never replace exact acceptance.
                            control = self.native["controls"][key]
                            control[field][axis] += delta
                            control["content"][field][axis] += delta
                            with self.subTest(scale=scale, key=key, field=field, axis=axis, delta=delta):
                                with self.assertRaises(AssertionError) as rejected: self.check()
                                self.assertEqual(rejected.exception.args[0][:2], (key, field))

    def test_direct_canvas_query_must_corroborate_measured_device_edges(self):
        baseline = copy.deepcopy(self.native)
        for scale in [1, 2]:
            self.surface["scaleFactor"] = scale
            for key in ["input", "run"]:
                for field in ["border", "viewport"]:
                    for axis in ["x", "y", "width", "height"]:
                        for delta in [1, -1, 1/scale, -1/scale]:
                            self.native = copy.deepcopy(baseline)
                            self.native["scaleFactor"] = scale
                            for control in self.native["controls"].values(): control["content"]["scaleFactor"] = scale
                            self.native["controls"][key]["content"][field][axis] += delta
                            with self.subTest(scale=scale, key=key, field=field, axis=axis, delta=delta), self.assertRaisesRegex(AssertionError, field + " canvas device edges"):
                                self.check()

    def test_device_edge_contract_uses_far_edges_and_half_ties_toward_positive(self):
        baseline = copy.deepcopy(self.native)
        for scale in [1, 2]:
            self.surface["scaleFactor"] = self.native["scaleFactor"] = scale
            for control in self.native["controls"].values(): control["content"]["scaleFactor"] = scale
            control = self.native["controls"]["run"]
            original = copy.deepcopy(control["content"]["border"])
            # Both x and width individually round back, but their measured
            # far edge crosses a half-device-pixel boundary and must fail.
            for axis in ["x", "width"]: control["content"]["border"][axis] += 0.375/scale
            with self.assertRaisesRegex(AssertionError, "border canvas device edges"): self.check()
            control["content"]["border"] = copy.deepcopy(original)
            control["content"]["border"]["width"] += 0.5/scale
            with self.assertRaisesRegex(AssertionError, "border canvas device edges"): self.check()
            # Use the preceding float32 value below the tie.
            bits = struct.unpack("I", struct.pack("f", control["content"]["border"]["width"]))[0]
            control["content"]["border"]["width"] = struct.unpack("f", struct.pack("I", bits - 1))[0]
            self.check()
            control["content"]["border"] = copy.deepcopy(original)
            control["content"]["border"]["width"] -= 0.5/scale
            self.check()
            self.native = copy.deepcopy(baseline)

    def test_decorated_and_undecorated_both_axes_scales_and_mismatched_transforms(self):
        baseline = copy.deepcopy((self.native, self.raw))
        for offset in [(0, 0), (13, 37)]:
            for scale in [1, 2]:
                self.native, self.raw = copy.deepcopy(baseline)
                self.surface["scaleFactor"] = self.native["scaleFactor"] = scale
                for key, control in self.native["controls"].items():
                    for field in ["border", "viewport", "contentOrigin"]:
                        for axis, delta in zip(["x", "y"], offset): control[field][axis] += delta
                    for i, delta in enumerate(offset): self.raw[key]["window_bounds"][i] += delta
                    control["content"] = self.content_queries(control, [*offset, 760-offset[0], 650-offset[1]])
                    control["content"]["surfaceToWindow"] = dict(x=-14, y=-15)
                    control["content"]["scaleFactor"] = scale
                self.surface.update(width=788, height=679)
                with self.subTest(offset=offset, scale=scale): self.check()
                for key in ["input", "run"]:
                    for field, axis in [("origin", "x"), ("origin", "y"), ("root", "x"),
                                        ("canvas", "x"), ("canvas", "width"), ("canvasWindow", "y"),
                                        ("border", "width"), ("border", "x"), ("viewport", "height")]:
                        content = self.native["controls"][key]["content"]
                        content[field][axis] += 1
                        with self.subTest(key=key, field=field, axis=axis), self.assertRaises(AssertionError): self.check()
                        content[field][axis] -= 1

    def test_content_origin_is_not_mistaken_for_border_origin_for_either_control(self):
        self.assertEqual(len(self.tree), 33)
        self.check()
        self.assertEqual(self.raw["input"]["window_bounds"], [25, 187, 260, 36])
        self.assertEqual(self.raw["run"]["window_bounds"], [301, 191, 150, 36])

    def test_correct_wrapper_cannot_hide_moved_or_shrunk_actual_widget(self):
        for key in ["input", "run"]:
            for field, delta in [("x", 1), ("y", -1), ("width", -1), ("height", -1)]:
                original = copy.deepcopy(self.native)
                self.native["controls"][key]["border"][field] += delta
                with self.subTest(key=key, field=field), self.assertRaisesRegex(AssertionError, "border"):
                    self.check()
                self.native = original

    def test_deliberate_native_fault_must_reject_original_fixture_and_leave_viewport_correct(self):
        for key in ["input", "run"]:
            for fault in ["move", "shrink"]:
                original = copy.deepcopy(self.native)
                self.native["controls"][key]["border"]["x" if fault == "move" else "width"] += 1 if fault == "move" else -1
                self.native["controls"][key]["content"]["border"]["x" if fault == "move" else "width"] += 1 if fault == "move" else -1
                if fault == "move": self.native["controls"][key]["contentOrigin"]["x"] += 1
                self.raw[key]["window_bounds"][0 if fault == "move" else 2] += 1 if fault == "move" else -1
                self.assertTrue(hasattr(receipts, "validate_allocation_negative"), "native negative acceptance is missing")
                receipts.validate_allocation_negative(self.native, self.raw, self.frame, self.fixture, self.surface, key + "-" + fault)
                self.native["controls"][key]["viewport"]["x"] += 1
                with self.assertRaises(AssertionError):
                    receipts.validate_allocation_negative(self.native, self.raw, self.frame, self.fixture, self.surface, key + "-" + fault)
                self.raw[key]["window_bounds"][0 if fault == "move" else 2] -= 1 if fault == "move" else -1
                self.native = original

    def test_negative_run_cannot_accept_an_uncorrupted_or_wrongly_corrupted_widget(self):
        self.assertTrue(hasattr(receipts, "validate_allocation_negative"), "native negative acceptance is missing")
        with self.assertRaises(AssertionError):
            receipts.validate_allocation_negative(self.native, self.raw, self.frame, self.fixture, self.surface, "input-move")
        self.native["controls"]["input"]["border"]["width"] -= 1
        with self.assertRaises(AssertionError):
            receipts.validate_allocation_negative(self.native, self.raw, self.frame, self.fixture, self.surface, "input-move")

    def test_wrong_viewport_fails_even_when_actual_widget_is_correct(self):
        for key in ["input", "run"]:
            self.native["controls"][key]["viewport"]["width"] -= 1
            with self.subTest(key=key), self.assertRaisesRegex(AssertionError, "viewport"): self.check()
            self.native["controls"][key]["viewport"]["width"] += 1

    def test_coordinated_moved_shrunk_canvas_cannot_supply_its_own_matching_basis(self):
        for control in self.native["controls"].values():
            for field in ["border", "viewport", "contentOrigin"]: control[field]["x"] += 1
            for field in ["canvas", "canvasWindow"]:
                control["content"][field]["x"] += 1
                control["content"][field]["width"] -= 1
            control["content"]["origin"]["x"] += 1
        with self.assertRaisesRegex(AssertionError, "displaced or shrunk render canvas"): self.check()

    def test_controls_cannot_use_different_individually_valid_content_roots(self):
        control = self.native["controls"]["run"]
        for field in ["border", "viewport", "contentOrigin"]:
            control[field]["x"] += 13
            control[field]["y"] += 37
        control["content"] = self.content_queries(control, [13, 37, 747, 613])
        with self.assertRaisesRegex(AssertionError, "different content roots"): self.check()

    def test_clipped_surface_bad_native_transform_and_independent_native_scale_fail(self):
        for field, value in [("width", 2), ("height", 2)]:
            original = self.surface[field]
            self.surface[field] = value
            with self.subTest(field=field), self.assertRaises(AssertionError): self.check()
            self.surface[field] = original
        for control in self.native["controls"].values(): control["content"]["surfaceToWindow"]["x"] = 2
        with self.assertRaises(AssertionError): self.check()
        for control in self.native["controls"].values():
            control["content"]["surfaceToWindow"]["x"] = 0
            control["content"]["scaleFactor"] = 2
        with self.assertRaisesRegex(AssertionError, "native widget scale"): self.check()

    def test_coordinated_root_displacement_and_clipped_widget_sizes_cannot_pass(self):
        baseline = copy.deepcopy(self.native)
        for axis in ["x", "y"]:
            self.native = copy.deepcopy(baseline)
            for control in self.native["controls"].values():
                for field in ["border", "viewport", "contentOrigin"]: control[field][axis] += 1
                for field in ["root", "canvasWindow", "origin"]: control["content"][field][axis] += 1
            with self.subTest(axis=axis), self.assertRaisesRegex(AssertionError, "semantic root/window"): self.check()
        for key in ["input", "run"]:
            for dimension in ["width", "height"]:
                self.native = copy.deepcopy(baseline)
                control = self.native["controls"][key]
                control["border"][dimension] += 1
                control["content"]["border"][dimension] += 1
                with self.subTest(key=key, dimension=dimension), self.assertRaisesRegex(AssertionError, "border"): self.check()

    def test_decorated_genuine_faults_still_reject_both_controls_at_both_scales(self):
        baseline = copy.deepcopy((self.native, self.raw))
        for scale in [1, 2]:
            for key in ["input", "run"]:
                for kind in ["move", "shrink"]:
                    self.native, self.raw = copy.deepcopy(baseline)
                    self.surface["scaleFactor"] = self.native["scaleFactor"] = scale
                    for control_key, control in self.native["controls"].items():
                        for field in ["border", "viewport", "contentOrigin"]:
                            control[field]["x"] += 13
                            control[field]["y"] += 37
                        self.raw[control_key]["window_bounds"][0] += 13
                        self.raw[control_key]["window_bounds"][1] += 37
                        control["content"] = self.content_queries(control, [13, 37, 747, 613])
                        control["content"]["scaleFactor"] = scale
                    control = self.native["controls"][key]
                    field, index, delta = ("x", 0, 1) if kind == "move" else ("width", 2, -1)
                    control["border"][field] += delta
                    control["content"]["border"][field] += delta
                    if kind == "move": control["contentOrigin"]["x"] += 1
                    self.raw[key]["window_bounds"][index] += delta
                    with self.subTest(scale=scale, key=key, kind=kind):
                        receipts.validate_allocation_negative(self.native, self.raw, self.frame, self.fixture, self.surface, key+"-"+kind)

    def test_live_wire_tuple_references_join_saved_json_frame_references(self):
        for row in self.raw.values():
            row["reference"] = tuple(row["reference"])
            for edge in row["live_ancestry"]:
                edge.update(child=tuple(edge["child"]), parent=tuple(edge["parent"]))
        self.check()

    def test_both_controls_and_same_surface_identity_are_required(self):
        for field, value in [("pid", 42), ("session", 2), ("slot", 1), ("surface", "other"), ("scaleFactor", 2)]:
            original = self.native[field]
            self.native[field] = value
            with self.subTest(field=field), self.assertRaises(AssertionError): self.check()
            self.native[field] = original
        del self.native["controls"]["run"]
        with self.assertRaises(AssertionError): self.check()

    def test_native_device_conversion_uses_measured_scale_in_every_matrix_row(self):
        for backend in ["x11", "wayland"]:
            for scale in [1, 2]:
                for gc in [False, True]:
                    self.surface["scaleFactor"] = self.native["scaleFactor"] = scale
                    for control in self.native["controls"].values(): control["content"]["scaleFactor"] = scale
                    with self.subTest(backend=backend, scale=scale, gc=gc):
                        result = self.check()
                        self.assertEqual(result["input"]["border_device"], self.fixture["device"][str(scale)]["input"])
                        self.assertEqual(result["run"]["viewport_device"], self.fixture["device"][str(scale)]["run"])

    def test_raw_identity_and_live_ancestry_cannot_be_replaced_by_a_matching_panel(self):
        for key in ["input", "run"]:
            for field, value in [("owned_pid", 42), ("live_role", "panel"), ("live_name", ""),
                                 ("validation", "stale"), ("live_ancestry", []),
                                 ("window_bounds", self.fixture["logical"][key])]:
                original = self.raw[key][field]
                self.raw[key][field] = value
                with self.subTest(key=key, field=field), self.assertRaises(AssertionError): self.check()
                self.raw[key][field] = original


class NativeLaunch(unittest.TestCase):
    def test_wayland_seat_keeps_raw_window_points_and_compositor_reply_at_both_scales(self):
        for scale in [1, 2]:
            commands = []
            reply = 'ok {"geometry":[14,15,760,650],"surface":[788,679],"surface_point":[390,261]}'
            def weston(command):
                commands.append(command)
                return reply if command.startswith("move ") else "ok"
            # Original raw button WINDOW extents. Scale must not be applied to
            # a compositor logical seat command (unlike XTest device pixels).
            result = driver.wayland_click(SimpleNamespace(x=301, y=228, width=150, height=36), weston)
            self.assertEqual(commands, ["move 376.000000 246.000000", "button 272 1", "button 272 0"])
            self.assertEqual(result, dict(window_logical_point=[376, 246], compositor_seat_reply=reply))

    def test_each_negative_starts_a_fresh_compositor_after_full_production_live_scale(self):
        (driver.ROOT / "work").mkdir(exist_ok=True)
        for fail_production in [False, True]:
            displays, commands, active, scale = [], [], [], [1]
            @contextmanager
            def owned(command, **kwargs):
                if command[0] == "weston":
                    self.assertEqual(kwargs["env"].get("NONA_WESTON_LIVE_SCALE"), "1" if not displays else None,
                                     "only production live-scale owns two outputs; negatives start clean")
                    self.assertFalse(active, "the previous display must finish before another starts")
                    token = object()
                    active.append(token)
                    displays.append(token)
                    scale[0] = 1  # Fresh --scale=1 compositor
                    try: yield SimpleNamespace(pid=100 + len(displays), poll=lambda: None)
                    finally: active.remove(token)
                else:
                    commands.append(command)
                    self.assertEqual(scale[0], 1, "negative cannot inherit scale 2")
                    evidence = Path(command[command.index("--output") + 1])
                    fault = command[command.index("--expect-allocation-failure") + 1] if "--expect-allocation-failure" in command else None
                    if not fault:
                        self.assertIn("--live-scale", command)
                        scale[0] = 2  # Real production row's live output change
                    else:
                        self.assertNotIn("--live-scale", command)
                        (evidence / "REJECTED.json").write_text("{}")
                    def wait(timeout):
                        self.assertEqual(timeout, 180)
                        return 1 if fail_production and fault is None else 0
                    yield SimpleNamespace(pid=200 + len(commands), wait=wait)
            original_read = Path.read_text
            def read(path, *args, **kwargs):
                if path.as_posix().endswith("/etc/os-release"): return "controlled display-free OS"
                return original_read(path, *args, **kwargs)
            def run(command, **kwargs):
                return SimpleNamespace(stdout="ready" if kwargs.get("text") else b"ready")
            with tempfile.TemporaryDirectory(dir=driver.ROOT / "work") as directory, \
                 patch.object(driver, "owned", owned), \
                 patch.object(driver, "run", run), \
                 patch.object(driver.os, "uname", return_value=SimpleNamespace(machine="x86_64"), create=True), \
                 patch.object(Path, "read_text", read):
                args = SimpleNamespace(output=directory, backend="wayland", scale=1, binary="work/app/desktop",
                                       module="work/weston-input.so", live_scale=True, allocation_negatives=True,
                                       expect_allocation_failure=None, lifecycle_diagnostic=False)
                if fail_production:
                    with self.assertRaisesRegex(AssertionError, "desktop driver failed"): driver.launch(args)
                else: driver.launch(args)
            self.assertEqual(len(displays), 1 if fail_production else 5)
            self.assertEqual(len(commands), 1 if fail_production else 5)
            self.assertFalse(active)


if __name__ == "__main__": unittest.main()
