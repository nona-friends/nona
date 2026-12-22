"""Display-free rejection tests for #692; these are not native acceptance."""
import copy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from types import SimpleNamespace

from multiline_receipts import CASES, validate, utf16_length, payload, whole_log
from multiline_desktop import Driver, json_lines, text_capabilities


class JsonLines(unittest.TestCase):
    def test_partial_utf8_peer_record_is_retried_after_newline(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "peer.jsonl"
            first = b'{"type":"ready"}\n'
            second = '{"type":"offer","text":"東京🐈"}'.encode("utf-8")
            split = second.index("東".encode("utf-8")) + 1
            path.write_bytes(first + second[:split])
            self.assertEqual(json_lines(path), [{"type": "ready"}])
            with path.open("ab") as stream:
                stream.write(second[split:])
            self.assertEqual(json_lines(path), [{"type": "ready"}])
            with path.open("ab") as stream:
                stream.write(b"\n")
            self.assertEqual(json_lines(path), [
                {"type": "ready"}, {"type": "offer", "text": "東京🐈"},
            ])

    def test_complete_malformed_record_is_not_ignored(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "peer.jsonl"
            path.write_bytes(b'{"type": "\xff"}\n')
            with self.assertRaises(UnicodeDecodeError):
                json_lines(path)


def complete():
    identity = dict(pid=101, reference=[":1.23", "/text"], focused=True, name="Question",
                    validation="live", actual="a🐈\nЖ", expected="a🐈\nЖ", caret=4, selections=[[1, 4]], editable=False)
    result = dict(
        backend="wayland", scale=2, gc=True, source="a" * 40,
        image=dict(sha256="b" * 64, source="a" * 40, build="production", gcStress=True, clean=True),
        surface=dict(backend="GdkWaylandDisplay", scaleFactor=2, mapped=True, presented=True),
        owned_pid=101, peer_pid=102,
        cases={name: dict(before=copy.deepcopy(identity), after=copy.deepcopy(identity),
                          input_start=0, input_end=1) for name in CASES},
        inputs=[dict(transport="weston-seat", keys=["Return"], pid=101)],
        external=dict(pid=102, reference=[":1.24", "/text"], validation="live", caret=0, selections=[],
                      actual="https://example.invalid/Ж/🐈?q=東京%20тест", expected="https://example.invalid/Ж/🐈?q=東京%20тест", focused=True),
        clipboard="https://example.invalid/Ж/🐈?q=東京%20тест",
        submissions=[dict(pid=101, text="a🐈\nЖ")],
        captures=[dict(sha256="c" * 64, bytes=1000, colors=100, width=800, height=600)],
        cleanup=dict(application=True, peer=True, driver=True, display=True, manager=True),
        capabilities=dict(gtk=[4, 14, 5], geometry="physical-caret", pid=101, reference=identity["reference"],
                          bounds=dict(validation="live", owned_pid=101, reference=identity["reference"]), character_extents="NotSupported"),
    )
    def text(name, value):
        result["cases"][name]["after"].update(actual=value, expected=value, caret=0, selections=[])
    text("paste-8000", payload())
    text("navigation", payload())
    result["cases"]["navigation"]["steps"] = []
    for position in [0, 2, payload().index("\n", 2)]:
        step = copy.deepcopy(result["cases"]["navigation"]["after"])
        step["caret"] = position
        result["cases"]["navigation"]["steps"].append(step)
    text("wrap-scroll", payload())
    def visible(value, offset, y=24, name="Question"):
        state = dict(identity, actual=value, expected=value, caret=offset, selections=[], name=name)
        bounds = [10, 20, 700, 140]
        index = len(result["inputs"])
        result["inputs"].append(dict(transport="weston-seat", pid=101, pointer=name, control_point=[20, y], atspi=dict(window_bounds=bounds)))
        return dict(offset=offset, text=value[offset:offset+16], point=[20, y], bounds=bounds, state=state, input_index=index)
    for name, offset, y in [("top", 0, 24), ("bottom", len(payload())-110, 24),
                            ("wrap_before", len(payload())-110, 24), ("wrap_after", len(payload())-10, 52)]:
        result["cases"]["wrap-scroll"][name] = visible(payload(), offset, y)
    text("newline", "text\n")
    for name, suffix in [("composition-commit", "🐈"), ("composition-cancel", "x"), ("composition-submit", "A")]:
        text(name, identity["actual"] + suffix)
    text("trim-selected", "remaining")
    text("capacity", "界" * 65535)
    result["cases"]["capacity"]["boundary"] = dict(length=65535, rejected=4, unchanged=True)
    result["cases"]["capacity"]["native_output"] = copy.deepcopy(result["cases"]["capacity"]["after"])
    for name in ["copy-paste", "copy-logs", "copy-sql", "copy-diff", "copy-cells", "clipboard"]:
        external = copy.deepcopy(result["external"])
        value = result["clipboard"] if name == "clipboard" else identity["actual"]
        external.update(actual=value, expected=value)
        result["cases"][name]["external"] = external
    for i, (name, action, value) in enumerate([
        ("whole-log", "whole-log", whole_log()), ("clipboard-replacement", None, result["clipboard"]),
        ("clipboard-empty", "empty", ""), ("clipboard-boundary", "boundary", "界" * 1048576),
        ("clipboard-rejection", "rejection", "界" * 1048576), ("clipboard-closed-writer", "closed-writer", whole_log()),
    ], 1):
        case = result["cases"][name]
        start = len(result["inputs"])
        result["inputs"].append(dict(transport="weston-seat", pid=102, keys=["ctrl", "a"]))
        if name == "clipboard-empty":
            result["inputs"].append(dict(transport="weston-seat", pid=102, keys=["BackSpace"]))
        paste = len(result["inputs"])
        result["inputs"].append(dict(transport="weston-seat", pid=102, keys=["ctrl", "v"]))
        external = dict(result["external"], actual=value, expected=value)
        witness = "clipboard witness " + name
        case.update(input_start=start, input_end=paste+1, paste_input=paste, external=external,
            sink=dict(result["external"], actual=witness, expected=witness),
            write=dict(type="clipboard-case" if action else "clipboard", action=action, pid=101, seq=100+i,
                rejected=5 if action == "rejection" else 0, units=utf16_length(whole_log()), lines=1500,
                text=value if not action else None, renderedUnits=utf16_length("".join(whole_log().splitlines(keepends=True)[:40]))),
            offer=dict(type="offer", pid=102, seq=i*10, request=i, local=False, present=True, text=value),
            paste_key=dict(type="key", pid=102, seq=i*10+5, keyval=118, modifiers=4))
        if name == "clipboard-empty":
            case.update(clear_input=paste-1, prepared=copy.deepcopy(external))
    excerpt = "".join(whole_log().splitlines(keepends=True)[:40])
    result["cases"]["whole-log"]["excerpt"] = dict(identity, actual=excerpt, expected=excerpt)
    for name in ["append", "trim"]:
        trim = 5 if name == "trim" else 0
        before = "gone\nretained sample line, more unchanged text\n"
        after = before[trim:] + "appended\n"
        case = result["cases"][name]
        case["before"].update(actual=before, expected=before, caret=12, selections=[[8, 12]])
        text(name, after)
        case.update(trim=trim, retained=dict(case["after"], caret=12-trim, selections=[[8-trim, 12-trim]]),
                    visible_before=visible(before, 5, name="Output"), visible_after=visible(after, 5-trim, name="Output"))
    case = result["cases"]["follow-end"]
    text("follow-end", identity["actual"] + "END 🐈\n")
    case.update(trim=0, retained=dict(case["after"], caret=identity["caret"], selections=identity["selections"]),
                visible_end=visible(case["after"]["actual"], len(case["after"]["actual"]), name="Output"))
    return result


class MultilineReceipts(unittest.TestCase):
    def test_complete_and_each_missing_case(self):
        validate(complete())
        for name in CASES:
            with self.subTest(name=name):
                receipt = complete()
                del receipt["cases"][name]
                with self.assertRaises(AssertionError): validate(receipt)

    def test_reject_missing_or_incorrect_independent_evidence(self):
        mutations = [
            lambda r: r["cases"]["whole-log"].pop("offer"),
            lambda r: r["cases"]["whole-log"].pop("write"),
            lambda r: r["cases"]["whole-log"].pop("sink"),
            lambda r: r["cases"]["whole-log"].pop("external"),
            lambda r: r["cases"]["whole-log"].pop("paste_input"),
            lambda r: r.pop("surface"),
            lambda r: r["surface"].update(backend="GdkX11Display"),
            lambda r: r["surface"].update(scaleFactor=1),
            lambda r: r["surface"].update(presented=False),
            lambda r: r["image"].update(source="d" * 40),
            lambda r: r["image"].update(build="diagnostic"),
            lambda r: r["image"].update(clean=False),
            lambda r: r["image"].update(gcStress=False),
            lambda r: r["inputs"].clear(),
            lambda r: r["inputs"][0].update(transport="atspi-action"),
            lambda r: r["inputs"][0].update(pid=999),
            lambda r: r["external"].update(pid=101),
            lambda r: r["external"].update(actual="wrong"),
            lambda r: r["external"].update(validation="cached"),
            lambda r: r["submissions"].append(dict(pid=101)),
            lambda r: r["captures"].clear(),
            lambda r: r["captures"][0].update(bytes=0),
            lambda r: r["cleanup"].update(peer=False),
            lambda r: r["cases"][CASES[0]]["after"].update(pid=999),
            lambda r: r["cases"][CASES[0]]["after"].update(reference=None),
            lambda r: r["cases"][CASES[0]]["after"].update(validation="cached"),
            lambda r: r["cases"][CASES[0]]["after"].update(focused=False),
            lambda r: r["cases"][CASES[0]]["after"].update(actual="wrong paste"),
            lambda r: r["cases"]["append"]["visible_after"].update(point=[20, 25]),
            lambda r: r["cases"]["trim"]["retained"].update(caret=12),
            lambda r: r["cases"]["append"]["retained"].update(selections=[]),
            lambda r: r["cases"]["follow-end"].pop("visible_end"),
            lambda r: r["cases"]["capacity"]["boundary"].update(rejected=3),
            lambda r: r["cases"]["capacity"]["native_output"].update(caret=1),
            lambda r: r["cases"]["read-only"]["after"].update(editable=True),
            lambda r: r["cases"]["navigation"].pop("steps"),
            lambda r: r["cases"]["navigation"]["steps"][1].update(caret=1),
            lambda r: r["cases"]["wrap-scroll"].pop("bottom"),
            lambda r: r["cases"]["wrap-scroll"]["wrap_after"].update(point=[20, 24]),
            lambda r: r["cases"]["wrap-scroll"]["bottom"].update(text="wrong visible content"),
            lambda r: r["cases"]["wrap-scroll"]["bottom"].update(input_index=0),
            lambda r: r["cases"]["wrap-scroll"]["bottom"]["state"].update(caret=0),
            lambda r: r["cases"]["wrap-scroll"]["bottom"]["state"].update(validation="cached"),
            lambda r: r["cases"]["follow-end"]["visible_end"].update(offset=0),
            lambda r: r.pop("capabilities"),
            lambda r: r["capabilities"].update(character_extents="available"),
            lambda r: r["capabilities"]["bounds"].update(validation="cached"),
            lambda r: r["cases"][CASES[0]].update(input_end=0),
        ]
        for mutation in mutations:
            with self.subTest(mutation=mutations.index(mutation)):
                receipt = complete()
                mutation(receipt)
                with self.assertRaises(AssertionError): validate(receipt)

    def test_payload_has_exact_utf16_boundary_and_real_lines(self):
        value = payload()
        self.assertEqual(utf16_length(value), 8000)
        self.assertIn("Привет", value)
        self.assertIn("🐈", value)
        self.assertGreater(value.count("\n"), 20)
        import json
        self.assertEqual(json.loads(value)["question"], "Привет 🐈")

    def test_whole_log_is_independent_and_exceeds_the_old_limit(self):
        value = whole_log()
        self.assertEqual(len(value.splitlines()), 1500)
        self.assertGreaterEqual(utf16_length(value), 142889)
        self.assertIn("Привет", value); self.assertIn("🐈", value)

    def test_reject_incomplete_whole_clipboard_evidence(self):
        mutations = [
            lambda r: r["cases"]["whole-log"]["external"].update(actual=whole_log()[:65535], expected=whole_log()[:65535]),
            lambda r: r["cases"]["whole-log"]["offer"].update(text=whole_log()[:-1]),
            lambda r: r["cases"]["whole-log"]["write"].update(lines=1499),
            lambda r: r["cases"]["whole-log"]["write"].update(pid=102),
            lambda r: r["cases"]["whole-log"]["excerpt"].update(actual=whole_log(), expected=whole_log()),
            lambda r: r["cases"]["clipboard-empty"]["offer"].update(text=None, present=False),
            lambda r: r["cases"]["clipboard-empty"]["offer"].update(present=False),
            lambda r: r["cases"]["clipboard-empty"]["offer"].update(local=True),
            lambda r: r["cases"]["clipboard-empty"]["offer"].update(pid=101),
            lambda r: r["cases"]["clipboard-empty"]["offer"].update(request=1),
            lambda r: r["cases"]["clipboard-empty"].update(paste_input=0),
            lambda r: r["cases"]["clipboard-empty"]["sink"].update(actual="", expected=""),
            lambda r: r["cases"]["clipboard-empty"].pop("prepared"),
            lambda r: r["cases"]["clipboard-empty"].update(clear_input=0),
            lambda r: r["cases"]["clipboard-empty"].pop("paste_key"),
            lambda r: r["cases"]["clipboard-empty"]["paste_key"].update(pid=101),
            lambda r: r["cases"]["clipboard-empty"]["paste_key"].update(modifiers=0),
            lambda r: r["cases"]["clipboard-empty"]["paste_key"].update(seq=1),
            lambda r: r["cases"]["clipboard-boundary"]["external"].update(actual="界"*1048575, expected="界"*1048575),
            lambda r: r["cases"]["clipboard-rejection"]["write"].update(rejected=4),
            lambda r: r["cases"]["clipboard-rejection"]["external"].update(actual="", expected=""),
            lambda r: r["cases"]["clipboard-closed-writer"]["write"].update(seq=101),
            lambda r: r["cases"]["clipboard-closed-writer"]["external"].update(pid=101),
            lambda r: r.update(source="d"*40),
            lambda r: r.update(peer_pid=None),
        ]
        for i, mutation in enumerate(mutations):
            with self.subTest(mutation=i):
                receipt = complete(); mutation(receipt)
                with self.assertRaises(AssertionError): validate(receipt)


class MultilineGeometry(unittest.TestCase):
    def test_initial_snapshot_retries_only_a_disappearing_object(self):
        unknown_method = "org.freedesktop.DBus.Error.UnknownMethod: "
        missing = unknown_method + "Object does not exist at path /child"
        unexported = unknown_method + "No such interface “org.a11y.atspi.Accessible” on object at path /child"
        unsupported = unknown_method + "No such interface “org.a11y.atspi.Text” on object at path /child"
        gtk_path = "/org/gtk/application/unknown/a11y/child"
        component_prefix = unknown_method + 'No such interface "org.a11y.atspi.Component" on object at path '
        properties_prefix = unknown_method + 'No such interface "org.freedesktop.DBus.Properties" on object at path '
        cases = [
            ([missing], True, 2),
            ([unexported], True, 2),
            ([missing, unexported], True, 3),
            ([missing, missing, unexported, component_prefix + gtk_path], True, 5),
            ([properties_prefix + gtk_path], True, 2),
            ([missing] * 16, False, 16),
            ([missing, unsupported], False, 2),
            ([unsupported], False, 1),
            ([component_prefix + "/foreign/child"], False, 1),
            ([properties_prefix + "/foreign/child"], False, 1),
        ]
        for failures, recovered, attempts in cases:
            with self.subTest(failures=failures), TemporaryDirectory() as directory:
                driver = Driver.__new__(Driver)
                driver.destination = Path(directory)
                driver.app = SimpleNamespace(pid=101)
                driver.atspi = SimpleNamespace(WINDOW_COORDS=1)
                driver.errors, driver.trace = [], None
                frame = object()
                results = iter(failures + [None])

                def snapshot(path, root, coordinates, *, pid, errors, trace):
                    self.assertIs(root, frame)
                    self.assertEqual((coordinates, pid), (1, 101))
                    failure = next(results)
                    path.write_text(failure or "complete", encoding="utf-8")
                    if failure:
                        raise RuntimeError(failure) from RuntimeError(failure)

                with (patch("multiline_desktop.a11y.write_snapshot", side_effect=snapshot) as write,
                      patch("multiline_desktop.a11y.time.sleep") as sleep):
                    if recovered:
                        driver.initial_snapshot(frame)
                        self.assertEqual((driver.destination / "accessibility.json").read_text(encoding="utf-8"), "complete")
                    else:
                        with self.assertRaisesRegex(RuntimeError, failures[-1]):
                            driver.initial_snapshot(frame)
                    self.assertEqual(write.call_count, attempts)
                    self.assertEqual(sleep.call_count, attempts - 1)
                    previous = driver.destination / "accessibility-before-retry.json"
                    self.assertEqual(previous.exists(), attempts >= 2)
                    for attempt in range(1, attempts):
                        suffix = "" if attempt == 1 else "-" + str(attempt)
                        receipt = driver.destination / ("accessibility-before-retry" + suffix + ".json")
                        self.assertEqual(receipt.read_text(encoding="utf-8"), failures[attempt-1])

    def test_empty_programmatic_paste_physically_clears_witness_first(self):
        import json
        driver = Driver.__new__(Driver)
        driver.peer_path, driver.inputs, driver.expected = None, [], {"Clipboard peer": ""}
        events, actual = [], [""]
        driver.focus_peer = lambda: None
        driver.wait_for_peer_offer = lambda value: dict(type="offer", pid=102, seq=1, local=False, present=True, request=1, text=value)
        def write(command):
            actual[0] = json.loads(command)["sink"]
            events.append(dict(type="sink", pid=102, text=actual[0]))
        driver.peer = SimpleNamespace(pid=102, stdin=SimpleNamespace(write=write, flush=lambda: None))
        def observe(call, description):
            result = call(); self.assertTrue(result); return result
        driver.observe = observe
        def state(name, **kwargs):
            self.assertEqual(actual[0], driver.expected[name], "GTK empty paste does not replace a selection")
            return dict(pid=102, actual=actual[0], expected=actual[0], focused=True)
        driver.state = state
        def key(*keys, **kwargs):
            driver.inputs.append(dict(pid=102, keys=list(keys)))
            if keys == ("BackSpace",): actual[0] = ""
            if keys == ("ctrl", "v"):
                events.append(dict(type="key", pid=102, seq=5, keyval=118, modifiers=4))
            # Real GTK 4.14 leaves the buffer unchanged on empty Ctrl+V.
        driver.key = key
        with patch("multiline_desktop.json_lines", return_value=events):
            receipt = driver.paste_programmatic("clipboard-empty", "")
        self.assertEqual([i["keys"] for i in driver.inputs], [["ctrl", "a"], ["BackSpace"], ["ctrl", "v"]])
        self.assertEqual(receipt["prepared"]["actual"], "")
        self.assertEqual(receipt["clear_input"], 1)
        self.assertEqual(receipt["paste_input"], 2)

    def test_viewport_settling_includes_a_full_redraw_interval(self):
        driver = Driver.__new__(Driver)
        driver.errors = []
        driver.app = SimpleNamespace(poll=lambda: None)
        ticks = iter([17, 17, 18, 19])
        seen = []

        def events():
            tick = next(ticks)
            seen.append(tick)
            return [dict(ticks=16), dict(ticks=tick)]

        driver.events = events
        driver.redraw(ticks=2)
        self.assertEqual(seen, [17, 17, 18, 19])

    def test_show_output_requires_a_fresh_completed_update_before_new_expected_text(self):
        driver = Driver.__new__(Driver)
        driver.expected = {"Output": "old output"}
        driver.events = lambda: [{"seq": 21, "type": "show", "name": "Logs"}]
        requests = []
        driver.pointer = lambda name, role: requests.append((name, role))

        def observe(kind, after, **detail):
            requests.append((kind, after, detail))
            self.assertEqual(driver.expected["Output"], "old output")
            raise TimeoutError("no new show acknowledgement")

        driver.event = observe
        with self.assertRaises(TimeoutError):
            driver.show_output("Logs", "new output")
        self.assertEqual(driver.expected["Output"], "old output")
        self.assertEqual(requests, [("Logs", "push button"), ("show", 21, {"name": "Logs", "seconds": 24})])
        driver.event = lambda *args, **kwargs: {"seq": 23, "type": "show", "name": "Logs"}
        driver.show_output("Logs", "new output")
        self.assertEqual(driver.expected["Output"], "new output")

    def test_pointer_rechecks_geometry_after_transient_validation_timeout(self):
        driver = Driver.__new__(Driver)
        driver.app = SimpleNamespace(pid=101, poll=lambda: None)
        driver.peer = SimpleNamespace(pid=102)
        driver.args, driver.errors = SimpleNamespace(backend="wayland"), []
        driver.atspi = SimpleNamespace(WINDOW_COORDS=1)
        driver.inputs = []
        node = SimpleNamespace(owned_pid=101)
        driver.node = lambda name, role: node
        driver.activate = lambda pid, title: None
        driver.state = lambda name: None
        first = dict(window_bounds=[10, 20, 100, 40])
        fresh = dict(window_bounds=[30, 40, 100, 40])
        with (patch("multiline_desktop.a11y.component_receipt", side_effect=[first, fresh]) as geometry,
              patch("multiline_desktop.a11y.validate_input", side_effect=[
                  RuntimeError("validation RPC timed out: org.freedesktop.DBus.Properties.GetAll"), None,
              ]) as validate_input,
              patch("multiline_desktop.shared.wayland_click", return_value={}) as click):
            receipt = driver.pointer("Output")
        self.assertEqual(receipt["atspi"], fresh)
        self.assertEqual(geometry.call_count, 2)
        self.assertEqual(validate_input.call_count, 2)
        click.assert_called_once()
        self.assertEqual(click.call_args.args[0].x, 30)

    def test_peer_keyboard_focus_is_observed_before_clipboard_shortcuts(self):
        driver = Driver.__new__(Driver)
        driver.app, driver.peer = SimpleNamespace(pid=101), SimpleNamespace(pid=102)
        driver.args = SimpleNamespace(backend="x11")
        driver.expected = {"Clipboard peer": ""}
        calls = []
        driver.key = lambda *keys, **kwargs: calls.append(("key", keys, kwargs))
        driver.activate = lambda *args: calls.append(("activate", args))
        driver.pointer = lambda *args: self.fail("an offscreen peer cannot be focused by clicking")
        def state(name):
            calls.append(("state", name, driver.expected[name]))
            return dict(focused=True, actual=driver.expected[name])
        driver.state = state
        result = driver.copy_to_peer("Привет 🐈")
        self.assertEqual(result, dict(focused=True, actual="Привет 🐈"))
        self.assertEqual(calls, [
            ("key", ("ctrl", "c"), {}),
            ("activate", (102, "Nona clipboard peer")),
            ("state", "Clipboard peer", ""),
            ("key", ("ctrl", "a"), dict(peer=True)),
            ("key", ("ctrl", "v"), dict(peer=True)),
            ("state", "Clipboard peer", "Привет 🐈"),
            ("activate", (101, "Nona desktop acceptance")),
        ])

    def test_wayland_copy_waits_for_new_source_ownership_before_moving_focus(self):
        driver = Driver.__new__(Driver)
        driver.app = SimpleNamespace(pid=101, poll=lambda: None)
        driver.peer = SimpleNamespace(pid=102)
        driver.args, driver.errors = SimpleNamespace(backend="wayland"), []
        driver.expected = {"Clipboard peer": ""}
        driver.state = lambda name: dict(focused=True, actual=driver.expected[name])
        calls = []
        driver.key = lambda *keys, **kwargs: calls.append(("key", keys))
        driver.activate = lambda pid, title: calls.append(("activate", pid))
        driver.wait_for_peer_offer = lambda value: calls.append(("offer", value))
        owners = iter([(102, 11), (102, 11), (101, 12)])
        def selection(command):
            self.assertEqual(command, "clipboard-owner")
            pid, serial = next(owners)
            calls.append(("owner", pid, serial))
            return 'ok {"pid":%d,"serial":%d}' % (pid, serial)
        with patch("multiline_desktop.shared.weston", side_effect=selection):
            self.assertEqual(driver.copy_to_peer("Ж🐈")["actual"], "Ж🐈")
        self.assertEqual(calls[:5], [
            ("owner", 102, 11), ("key", ("ctrl", "c")), ("owner", 102, 11),
            ("owner", 101, 12), ("activate", 102),
        ])
        self.assertEqual(calls[5:8], [
            ("offer", "Ж🐈"), ("key", ("ctrl", "a")), ("key", ("ctrl", "v")),
        ])

    def test_peer_offer_rejects_local_or_stale_data_before_exact_remote_text(self):
        driver = Driver.__new__(Driver)
        driver.app = SimpleNamespace(poll=lambda: None)
        driver.peer_path, driver.errors = None, []
        events = [dict(type="offer", pid=102, request=1, local=False, present=True, text="Ж🐈")]
        responses = iter([
            dict(type="offer", pid=102, request=1, local=True, present=True, text="Ж🐈"),
            dict(type="offer", pid=102, request=1, local=False, present=True, text="old"),
            dict(type="offer", pid=102, request=1, local=False, present=True, text="Ж🐈"),
        ])
        commands = []

        def write(command):
            import json
            message = json.loads(command)
            commands.append(message)
            events.append({**next(responses), "request": message["request"]})

        driver.peer = SimpleNamespace(pid=102, stdin=SimpleNamespace(write=write, flush=lambda: None))
        with patch("multiline_desktop.json_lines", return_value=events):
            driver.wait_for_peer_offer("Ж🐈")
        self.assertEqual(commands, [dict(readOffer=True, request=i, timeout_ms=3000) for i in range(1, 4)])

    def test_clipboard_retry_does_not_accept_a_reply_for_an_earlier_attempt(self):
        import json
        driver = Driver.__new__(Driver)
        driver.app = SimpleNamespace(poll=lambda: None)
        driver.peer_path, driver.errors = None, []
        events, commands = [], []

        def write(command):
            request = json.loads(command)["request"]
            commands.append(request)
            if len(commands) == 1:
                events.append(dict(type="offer", pid=102, request=request, local=False,
                                   present=False, error="cancelled"))
            else:
                events.append(dict(type="offer", pid=102, request=commands[0], local=False,
                                   present=True, text="界" * 65536))
                events.append(dict(type="offer", pid=102, request=request, local=False,
                                   present=True, text="界" * 65536))

        driver.peer = SimpleNamespace(pid=102, stdin=SimpleNamespace(write=write, flush=lambda: None))
        with patch("multiline_desktop.json_lines", return_value=events):
            result = driver.wait_for_peer_offer("界" * 65536)
        self.assertEqual(commands, [1, 2])
        self.assertIs(result, events[-1])

    def test_empty_offer_requires_present_text_and_a_fresh_correlated_request(self):
        driver = Driver.__new__(Driver)
        driver.app, driver.peer_path, driver.errors = SimpleNamespace(poll=lambda: None), None, []
        driver.offer_request = 7
        stale = dict(type="offer", pid=102, request=8, local=False, present=True, text="")
        events = [stale]
        responses = iter([
            dict(type="offer", pid=102, request=8, local=False, present=False, text=None),
            dict(type="offer", pid=102, request=8, local=False, present=False, text=""),
            dict(type="offer", pid=102, request=8, local=False, present=True, text=""),
        ])
        commands = []
        def write(command):
            import json
            message = json.loads(command)
            commands.append(message)
            events.append({**next(responses), "request": message["request"]})
        driver.peer = SimpleNamespace(pid=102, stdin=SimpleNamespace(write=write, flush=lambda: None))
        with patch("multiline_desktop.json_lines", return_value=events):
            result = driver.wait_for_peer_offer("")
        self.assertIs(result, events[-1])
        self.assertEqual(commands, [dict(readOffer=True, request=i, timeout_ms=3000) for i in range(8, 11)])

    def test_wayland_peer_claims_clipboard_with_fresh_input_before_returning_focus(self):
        driver = Driver.__new__(Driver)
        driver.app = SimpleNamespace(pid=101, poll=lambda: None)
        driver.args, driver.errors, driver.peer_path = SimpleNamespace(backend="wayland"), [], None
        calls = []
        events = []
        driver.focus_peer = lambda: calls.append("focus peer")
        driver.key = lambda *keys, **kwargs: calls.append((keys, kwargs))
        driver.activate = lambda pid, title: calls.append(("activate", pid))

        def publish(command):
            calls.append(command)
            events.append(dict(type="clipboard", pid=102, text="witness"))

        driver.peer = SimpleNamespace(pid=102, stdin=SimpleNamespace(write=publish, flush=lambda: None))
        owners = iter([(101, 5), (0, 5), (102, 6)])

        def selection(command):
            self.assertEqual(command, "clipboard-owner")
            pid, serial = next(owners)
            calls.append(("owner", pid, serial))
            return 'ok {"pid":%d,"serial":%d}' % (pid, serial)

        with (patch("multiline_desktop.shared.weston", side_effect=selection),
              patch("multiline_desktop.json_lines", return_value=events)):
            driver.clipboard("witness")
        self.assertEqual(calls, [
            ("owner", 101, 5), "focus peer", (("shift",), dict(peer=True)),
            '{"clipboard": "witness"}\n', ("owner", 0, 5), ("owner", 102, 6), ("activate", 101),
        ])

    def test_paste_commits_with_native_caret_before_newline_input(self):
        driver = Driver.__new__(Driver)
        driver.expected = {"Question": ""}
        calls = []
        driver.events = lambda: [dict(seq=12)]
        driver.paste = lambda value: calls.append(("paste", value))
        driver.event = lambda *args, **kwargs: calls.append(("event", args, kwargs))
        def state(name, **kwargs):
            self.assertEqual(driver.expected[name], "Привет 🐈")
            calls.append(("state", name, kwargs))
            return dict(actual=driver.expected[name])
        driver.state = state
        driver.paste_question("Привет 🐈")
        self.assertEqual(calls, [
            ("paste", "Привет 🐈"),
            ("event", ("input", 12), dict(name="Question", text="Привет 🐈")),
            ("state", "Question", dict(caret=len("Привет 🐈"), selections=[])),
        ])

    def test_control_points_use_logical_bounds_on_wayland_and_device_pixels_on_x11(self):
        for backend in ["x11", "wayland"]:
            for scale in [1, 2]:
                with self.subTest(backend=backend, scale=scale):
                    driver = Driver.__new__(Driver)
                    driver.args, driver.atspi = SimpleNamespace(backend=backend), SimpleNamespace(WINDOW_COORDS=1)
                    driver.app = SimpleNamespace(pid=101, poll=lambda: None)
                    driver.peer, driver.inputs, driver.errors = SimpleNamespace(pid=102), [], []
                    # Only Component geometry exists on this baseline node.
                    node = SimpleNamespace(owned_pid=101, getExtents=lambda _: SimpleNamespace(x=0, y=0, width=760, height=690))
                    driver.node, driver.activate = lambda *args: node, lambda *args: "owned-window"
                    focused = []
                    driver.state = lambda name: focused.append((name, len(driver.inputs)))
                    commands = []
                    with patch("multiline_desktop.a11y.component_receipt", side_effect=[
                            RuntimeError("transient AT-SPI timeout"), dict(window_bounds=[10, 20, 700, 140])]) as geometry, \
                         patch("multiline_desktop.a11y.validate_input"), \
                         patch("multiline_desktop.shared.weston", side_effect=lambda command: commands.append(command)), \
                         patch("multiline_desktop.shared.run", return_value=SimpleNamespace(stdout="WIDTH=%d\nHEIGHT=%d\n" % (760*scale, 690*scale))), \
                         patch("multiline_desktop.a11y.x11_click") as click:
                        record = driver.pointer("Question", point=(20, 52))
                        self.assertEqual(geometry.call_count, 2)
                        self.assertEqual(focused, [("Question", 1)])
                        self.assertEqual(record["control_point"], [20, 52])
                        if backend == "wayland":
                            self.assertEqual(record["window_logical_point"], [30, 72])
                            self.assertEqual(commands, ["move 30.000000 72.000000", "button 272 1", "button 272 0"])
                            click.assert_not_called()
                        else:
                            self.assertEqual(record["point"], [30*scale, 72*scale])
                            self.assertEqual(click.call_count, 1)

    def test_baseline_negative_check_requires_real_not_supported_error(self):
        class Node:
            owned_pid = 101
            bus_name, path = ":1.23", "/text"
            def getCharacterExtents(self, *_): raise RuntimeError("org.freedesktop.DBus.Error.NotSupported")
        node = Node()
        with patch("multiline_desktop.a11y.reference", return_value=[node.bus_name, node.path]), \
             patch("multiline_desktop.a11y.component_receipt", return_value=dict(window_bounds=[0, 0, 700, 140])):
            self.assertEqual(text_capabilities(node, [4, 14, 5], 1)["character_extents"], "NotSupported")
            for error in ["timeout", "defunct node", "foreign process"]:
                with self.subTest(error=error), patch.object(node, "getCharacterExtents", side_effect=RuntimeError(error)):
                    with self.assertRaises(AssertionError): text_capabilities(node, [4, 14, 5], 1)
            with patch.object(node, "getCharacterExtents", return_value=(0, 0, 10, 20)):
                with self.assertRaises(AssertionError): text_capabilities(node, [4, 14, 5], 1)

    def test_physical_hit_test_needs_no_text_geometry_and_observes_native_caret(self):
        driver = Driver.__new__(Driver)
        driver.inputs, driver.expected = [], {"Question": payload()}
        calls = []
        def pointer(name, point):
            calls.append((name, point))
            driver.inputs.append(dict(pointer=name))
            return dict(atspi=dict(window_bounds=[10, 20, 700, 140]))
        driver.pointer, driver.redraw = pointer, lambda: None
        # No geometry API or node is available. The caret is GTK's independent
        # hit-test result, not calculated from font metrics or expected text.
        driver.state = lambda name, selections: dict(caret=123, actual=payload(), selections=[])
        actual = driver.visible("Question", (20, 52))
        self.assertEqual(calls, [("Question", (20, 52))])
        self.assertEqual(actual["offset"], 123)
        self.assertEqual(actual["text"], payload()[123:139])
        self.assertEqual(actual["input_index"], 0)


if __name__ == "__main__": unittest.main()
