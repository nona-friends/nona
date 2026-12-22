"""Physical #692 acceptance. Never sets Nona text through AT-SPI or a test API."""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import signal
import struct
import subprocess
import sys
import time
import traceback
from types import SimpleNamespace

import desktop as shared
import desktop_lifecycle as lifecycle
import desktop_accessibility as a11y
from desktop_receipts import observed_surface
from multiline_receipts import CASES, payload, whole_log, utf16_length, validate

ROOT = Path(__file__).resolve().parents[3]
TITLE = "Nona desktop acceptance"
PEER_TITLE = "Nona clipboard peer"
URL = "https://example.invalid/Ж/🐈?q=東京%20тест"


def text_capabilities(node, gtk, coordinates):
    """Real baseline regression, not a geometry fallback or an acceptance skip.

    GTK 4.14 implements AccessibleText, but not its glyph geometry methods.
    Only this negative capability check may call GetCharacterExtents. Never
    call GetOffsetAtPoint: that version's dispatcher does not reply to it.
    """
    assert gtk[:2] >= [4, 14], "GTK 4.14 or newer required"
    result = dict(gtk=gtk, geometry="physical-caret", reference=a11y.reference(node),
                  pid=node.owned_pid, bounds=a11y.component_receipt(node, coordinates, pid=node.owned_pid))
    if gtk[:2] == [4, 14]:
        try:
            with a11y.budget(8): node.getCharacterExtents(0, coordinates)
        except a11y.ACCESS_ERRORS as error:
            assert "org.freedesktop.DBus.Error.NotSupported" in str(error), "unexpected geometry capability error: " + str(error)
            result["character_extents"] = "NotSupported"
        else:
            raise AssertionError("GTK 4.14 capability regression: expected NotSupported")
    return result


def logs(start=0, count=120):
    return "".join("log %03d: ready Ж🐈\n" % i for i in range(start, start + count))


def json_lines(path):
    result = []
    if path.exists():
        # A clipboard peer can append a multi-megabyte JSON record while we
        # poll it. Decode only newline-terminated records: the last bytes may
        # split a UTF-8 character or precede the final newline.
        for line in path.read_bytes().split(b"\n")[:-1]:
            result.append(json.loads(line.decode("utf-8")))
    return result


def dead(pid):
    try: os.kill(pid, 0)
    except ProcessLookupError: return True
    return False


def group_dead(pid):
    try: os.killpg(pid, 0)
    except ProcessLookupError: return True
    return False


class Driver:
    def __init__(self, args, app, peer):
        import pyatspi
        self.atspi, self.args, self.app, self.peer = pyatspi, args, app, peer
        self.destination = Path(args.output).resolve()
        self.root = a11y.desktop(pyatspi)
        self.trace = a11y.Trace(self.destination / "discovery.jsonl")
        self.nodes, self.references, self.errors = {}, {}, []
        self.expected = {"Question": "", "Output": logs(), "Single line": "Single line", "Clipboard peer": ""}
        self.inputs, self.cases, self.captures = [], {}, []
        self.capabilities = {}
        self.observations = []
        self.peer_path = self.destination / "peer.jsonl"
        self.events_path = self.destination / "events.jsonl"
        self.offer_request = 0

    def events(self): return json_lines(self.events_path)

    def observe(self, call, description, seconds=8):
        return a11y.wait(call, description=description, seconds=seconds, process=self.app, errors=self.errors)

    def event(self, kind, after=0, *, seconds=8, **values):
        return self.observe(lambda: next((e for e in self.events() if e["seq"] > after and e["type"] == kind
            and all(e.get(k) == v for k, v in values.items())), None), kind + " " + str(values)[:100], seconds=seconds)

    def node(self, name, role="text"):
        pid = self.peer.pid if name in [PEER_TITLE, "Clipboard peer"] else self.app.pid
        node = self.observe(lambda: a11y.find(self.root, name, role, pid=pid, errors=self.errors, trace=self.trace), "live " + name)
        ref = a11y.reference(node)
        assert self.references.setdefault(name, ref) == ref, "native control was replaced: " + name
        self.nodes[name] = node
        return node

    def state(self, name, *, caret=None, selections=None, require_focus=True):
        node = self.nodes.get(name) or self.node(name)
        pid = self.peer.pid if name == "Clipboard peer" else self.app.pid
        expected = self.expected[name]
        def read():
            result = dict(pid=pid, reference=a11y.reference(node), expected=expected, name=name)
            try:
                with a11y.budget(8), a11y.recording_queries(result):
                    state = node.validate(name, "text", result)
                    result["focused"] = bool(state and state.contains(self.atspi.STATE_FOCUSED))
                    result["editable"] = bool(state and state.contains(self.atspi.STATE_EDITABLE))
                    assert node.owned_pid == pid
                    if require_focus: assert result["focused"]
                    count = node.characterCount
                    result.update(actual=node.getText(0, count), caret=node.caretOffset,
                                  selections=[list(node.getSelection(i)) for i in range(node.getNSelections())])
                    assert count == len(expected) and result["actual"] == expected, "actual accessible buffer differs"
                    assert result["actual"] == node.getText(0, node.characterCount), "buffer changed during observation"
                    assert self.references[name] == result["reference"]
                    assert 0 <= result["caret"] <= count
                    if caret is not None: assert result["caret"] == caret, "unexpected native caret"
                    if selections is not None: assert result["selections"] == selections, "unexpected native selection"
                    self.observations.append(result)
                    return result
            except AssertionError as error:
                result["error"] = str(error)
                self.observations.append(result)
                return False
        return self.observe(read, "accessible committed state " + name)

    def activate(self, pid, title):
        if self.args.backend == "wayland":
            shared.weston("target " + title)
            shared.weston("focus")
            return None
        wid = shared.run(["xdotool", "search", "--all", "--pid", str(pid), "--name", "^" + title + "$"],
                         capture_output=True, text=True).stdout.splitlines()[-1]
        shared.run(["xdotool", "windowraise", wid])
        shared.run(["xdotool", "windowfocus", "--sync", wid])
        return wid

    def pointer(self, name, role="text", point=None):
        node = self.node(name, role)
        pid = node.owned_pid
        title = PEER_TITLE if pid == self.peer.pid else TITLE
        wid = self.activate(pid, title)
        def verified_geometry():
            receipt = a11y.component_receipt(node, self.atspi.WINDOW_COORDS, pid=pid)
            a11y.validate_input(node)
            return receipt
        raw = self.observe(verified_geometry, "live pointer geometry " + name)
        bounds = SimpleNamespace(**dict(zip(["x", "y", "width", "height"], raw["window_bounds"])))
        if point is not None:
            x, y = point
            assert 0 < x < bounds.width and 0 < y < bounds.height, "probe outside native viewport"
            bounds = SimpleNamespace(x=bounds.x + x - 0.5, y=bounds.y + y - 0.5, width=1, height=1)
        record = dict(pid=pid, transport="weston-seat" if self.args.backend == "wayland" else "XTest", pointer=name, atspi=raw,
                      control_point=list(point) if point is not None else None)
        if self.args.backend == "wayland":
            record.update(shared.wayland_click(bounds, shared.weston))
        else:
            frame = self.node(title, "frame")
            frame_bounds = frame.getExtents(self.atspi.WINDOW_COORDS)
            geometry = dict(line.split("=", 1) for line in shared.run(
                ["xdotool", "getwindowgeometry", "--shell", wid], capture_output=True, text=True).stdout.splitlines())
            point = a11y.x11_point(bounds, frame_bounds, SimpleNamespace(width=int(geometry["WIDTH"]), height=int(geometry["HEIGHT"])))
            record.update(point=point, geometry=geometry, root=a11y.x11_click(wid, point, geometry, shared.run, pid=pid, title=title))
        self.inputs.append(record)
        if role == "text": self.state(name)
        return record

    def key(self, *names, peer=False):
        shared.physical_keys(self.args.backend, list(names), shared.run, shared.weston, self.inputs)
        self.inputs[-1]["pid"] = self.peer.pid if peer else self.app.pid

    def held(self, names, pressed):
        codes = {"ctrl": 29, "shift": 42, "Return": 28}
        replies = []
        if self.args.backend == "wayland":
            for name in names: replies.append(shared.weston("key %d %d" % (codes[name], pressed)))
        else:
            for name in names: shared.run(["xdotool", "keydown" if pressed else "keyup", name])
        self.inputs.append(dict(pid=self.app.pid, transport="weston-seat" if self.args.backend == "wayland" else "XTest",
                                held=names, pressed=pressed, replies=replies))

    def wayland_clipboard_owner(self):
        return json.loads(shared.weston("clipboard-owner").removeprefix("ok "))

    def wait_for_wayland_owner(self, pid, serial):
        def owned():
            current = self.wayland_clipboard_owner()
            return current["pid"] == pid and current["serial"] != serial
        self.observe(owned, "new Wayland clipboard ownership for PID " + str(pid))

    def clipboard(self, value):
        owner = self.wayland_clipboard_owner() if self.args.backend == "wayland" else None
        if owner is not None:
            # A local GDK provider can exist even when Weston rejected its
            # stale input serial. Publish after fresh input to the peer seat.
            self.focus_peer()
            self.key("shift", peer=True)
        before = len(json_lines(self.peer_path))
        self.peer.stdin.write(json.dumps(dict(clipboard=value), ensure_ascii=False) + "\n")
        self.peer.stdin.flush()
        self.observe(lambda: any(e.get("type") == "clipboard" and e.get("text") == value
            and e.get("pid") == self.peer.pid for e in json_lines(self.peer_path)[before:]), "peer clipboard update")
        if owner is not None:
            self.wait_for_wayland_owner(self.peer.pid, owner["serial"])
            self.activate(self.app.pid, TITLE)

    def paste(self, value):
        self.clipboard(value)
        self.key("ctrl", "v")

    def paste_question(self, value):
        # GTK clipboard reads are asynchronous. A following Return must wait
        # for both the application's input event and the native insertion mark.
        after = self.events()[-1]["seq"]
        self.paste(value)
        self.expected["Question"] = value
        self.event("input", after, name="Question", text=value)
        return self.state("Question", caret=len(value), selections=[])

    def focus_peer(self):
        # A separately mapped peer may be outside the compositor output. Switch
        # keyboard focus directly; a clamped pointer click can refocus Nona.
        self.activate(self.peer.pid, PEER_TITLE)
        self.state("Clipboard peer")

    def wait_for_peer_offer(self, value):
        # Match a fresh request from the receiving GTK process. A stalled
        # asynchronous transfer must finish or cancel before a new attempt.
        large = len(value.encode("utf-8")) > 65535
        timeout_ms = 15000 if large else 3000
        seen = len(json_lines(self.peer_path))
        pending, retry_at = None, 0
        self.offer_request = getattr(self, "offer_request", 0)

        def received():
            nonlocal seen, pending, retry_at
            events = json_lines(self.peer_path)
            for event in events[seen:]:
                if (pending is not None and event["type"] == "offer"
                        and event["pid"] == self.peer.pid and event.get("request") == pending):
                    pending = None
                    if event.get("local") is False and event.get("present") is True and event.get("text") == value:
                        return event
                    retry_at = time.monotonic() + 0.15
            seen = len(events)
            if pending is None and time.monotonic() >= retry_at:
                self.offer_request += 1
                pending = self.offer_request
                self.peer.stdin.write(json.dumps(dict(readOffer=True, request=pending, timeout_ms=timeout_ms)) + '\n')
                self.peer.stdin.flush()
            return False

        return self.observe(received, "matching remote offer in GTK clipboard peer", seconds=40 if large else 8)

    def copy_to_peer(self, value):
        before = self.wayland_clipboard_owner() if self.args.backend == "wayland" else None
        self.key("ctrl", "c")
        if before is not None:
            # Wait until the compositor accepts the source's new selection
            # while it still has focus. Both copy and paste remain physical.
            self.wait_for_wayland_owner(self.app.pid, before["serial"])
        self.focus_peer()
        if before is not None:
            self.wait_for_peer_offer(value)
        self.key("ctrl", "a", peer=True)
        self.key("ctrl", "v", peer=True)
        self.expected["Clipboard peer"] = value
        actual = self.state("Clipboard peer")
        self.activate(self.app.pid, TITLE)
        return actual

    @contextlib.contextmanager
    def case(self, name, control="Question"):
        before = self.state(control)
        start = len(self.inputs)
        detail = {}
        yield detail
        self.cases[name] = dict(before=before, after=self.state(control), input_start=start, input_end=len(self.inputs), **detail)

    def capture(self, name):
        picture = self.destination / (name + ".png")
        if self.args.backend == "wayland":
            before = set(self.destination.glob("wayland-screenshot-*.png"))
            shared.run(["weston-screenshooter"], cwd=self.destination, env=dict(os.environ, XDG_PICTURES_DIR=str(self.destination)))
            pictures = set(self.destination.glob("wayland-screenshot-*.png")) - before
            assert len(pictures) == 1
            pictures.pop().rename(picture)
        else:
            wid = self.activate(self.app.pid, TITLE)
            shared.run(["import", "-window", wid, picture])
        data = picture.read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n"
        width, height = struct.unpack_from(">II", data, 16)
        colors = int(shared.run(["identify", "-format", "%k", picture], capture_output=True, text=True).stdout)
        assert colors > 8, "empty native capture"
        self.captures.append(dict(name=name, bytes=len(data), colors=colors, width=width, height=height, sha256=hashlib.sha256(data).hexdigest()))

    def visible(self, name, point=(20, 24)):
        # A physical click performs GTK's own hit test. Observe the resulting
        # native caret using the baseline's supported Text properties. This
        # deliberately changes selection, so retention is checked BEFORE this
        # probe, and each update case establishes its own selection afterwards.
        start = len(self.inputs)
        input_receipt = self.pointer(name, point=point)
        self.redraw()
        state = self.state(name, selections=[])
        offset = state["caret"]
        return dict(offset=offset, text=self.expected[name][offset:offset+16],
                    point=list(point), bounds=input_receipt["atspi"]["window_bounds"],
                    state=state, input_index=start)

    def redraw(self, *, ticks=1, seconds=8):
        target = max(e.get("ticks", 0) for e in self.events()) + ticks
        self.observe(lambda: any(e.get("ticks", 0) >= target for e in self.events()), "real sibling redraw", seconds)

    def initial_snapshot(self, frame):
        a11y.write_initial_snapshot(self.destination / "accessibility.json", frame,
                                    self.atspi.WINDOW_COORDS, pid=self.app.pid,
                                    errors=self.errors, trace=self.trace)

    def exercise(self):
        self.observe(lambda: any(e["type"] == "ready" for e in self.events()), "production sample ready", 60)
        contract = lifecycle.contract(self.args)
        lifecycle.require_ready_contract(self.events(), self.app.pid, contract)
        surface = self.observe(lambda: next((e for e in self.events() if e["type"] == "surface" and observed_surface(e, self.args.backend)), None), "mapped presented production surface")
        assert surface["scaleFactor"] == self.args.scale
        assert surface["backend"] == ("GdkX11Display" if self.args.backend == "x11" else "GdkWaylandDisplay")
        self.pointer("Question")
        self.capture("initial")
        self.initial_snapshot(self.node(TITLE, "frame"))
        self.key("ctrl", "g")
        self.observe(lambda: any(e["type"] == "redraw-enabled" for e in self.events()), "redraw shortcut delivery")
        self.redraw()
        with self.case("paste-8000") as receipt:
            text = payload()
            assert utf16_length(text) == 8000
            receipt["utf16_units"] = utf16_length(self.paste_question(text)["actual"])
        peer_ready = next(e for e in json_lines(self.peer_path) if e["type"] == "ready")
        self.capabilities = text_capabilities(self.nodes["Question"], peer_ready["gtk"], self.atspi.WINDOW_COORDS)
        with self.case("navigation") as receipt:
            self.key("ctrl", "Home"); home = self.state("Question", caret=0, selections=[])
            self.key("Down"); down = self.state("Question", caret=2, selections=[])
            self.key("Home"); self.key("End")
            end = self.state("Question", caret=text.index("\n", 2), selections=[])
            receipt["steps"] = [home, down, end]
        with self.case("keyboard-selection"):
            self.key("ctrl", "Home")
            self.key("shift", "Down"); self.key("shift", "Down")
            selection = self.state("Question")["selections"]
            assert selection and "\n" in text[slice(*selection[0])]
        with self.case("pointer-selection"):
            self.key("ctrl", "Home")
            self.redraw()
            self.pointer("Question", point=(20, 24))
            self.held(["shift"], 1)
            try: self.pointer("Question", point=(20, 80))
            finally: self.held(["shift"], 0)
            self.redraw()
            selected = self.state("Question")["selections"]
            assert selected and "\n" in text[slice(*selected[0])]
        with self.case("copy-paste") as receipt:
            self.key("ctrl", "a")
            receipt["external"] = self.copy_to_peer(text)
            self.state("Question", selections=[[0, len(text)]])
        with self.case("wrap-scroll") as receipt:
            self.key("ctrl", "End")
            self.redraw()
            receipt["bottom"] = self.visible("Question")
            self.key("ctrl", "Home")
            self.redraw()
            receipt["top"] = self.visible("Question")
            assert receipt["bottom"]["offset"] > receipt["top"]["offset"]
            # Two clicks in distinct display rows of the final long JSON word
            # must land at increasing offsets without crossing a logical line.
            self.key("ctrl", "End")
            self.redraw()
            a = self.visible("Question")
            b = self.visible("Question", (20, 52))
            assert a["offset"] < b["offset"] and "\n" not in text[a["offset"]:b["offset"]], "long word did not wrap"
            receipt.update(wrap_before=a, wrap_after=b)
            self.key("Page_Up"); self.capture("wrapped-scrolled")
        # A small buffer makes newline/IME and repeat boundaries independent of
        # large-paste and viewport assertions. The replacement is physical.
        self.key("ctrl", "a"); self.key("BackSpace")
        self.expected["Question"] = ""
        self.state("Question", caret=0, selections=[])
        with self.case("newline"):
            self.paste_question("Привет 🐈")
            self.key("Return")
            self.expected["Question"] = "Привет 🐈\n"
            self.event("input", name="Question", text=self.expected["Question"])
        with self.case("composition-commit"):
            start = self.events()[-1]["seq"]
            self.key("ctrl", "shift", "u")
            for key in ["1", "f", "4", "0", "8"]: self.key(key)
            self.redraw(); self.state("Question"); self.capture("preedit")
            assert not [e for e in self.events() if e["seq"] > start and e["type"] == "input"], "preedit leaked committed input"
            before = len([e for e in self.events() if e["type"] == "input"])
            self.key("Return")
            self.expected["Question"] += "🐈"
            self.event("input", name="Question", text=self.expected["Question"])
            assert len([e for e in self.events() if e["type"] == "input"]) == before + 1
        with self.case("composition-cancel"):
            self.key("ctrl", "shift", "u"); self.key("4")
            self.redraw(); self.state("Question")
            self.key("Escape"); self.key("x")
            self.expected["Question"] += "x"
            self.event("input", name="Question", text=self.expected["Question"])
        with self.case("composition-submit"):
            self.key("ctrl", "shift", "u")
            for key in ["4", "1"]: self.key(key)
            self.state("Question")
            self.held(["ctrl", "Return"], 1)
            try:
                self.expected["Question"] += "A"
                self.event("input", name="Question", text=self.expected["Question"])
                time.sleep(0.7)  # exercise native autorepeat with the key held
            finally: self.held(["Return", "ctrl"], 0)
            assert not [e for e in self.events() if e["type"] == "submit"], "preedit submitted"
        with self.case("focus-preedit"):
            self.key("ctrl", "shift", "u"); self.key("4")
            self.redraw(); self.state("Question")
            self.pointer("Single line"); self.state("Single line")
            self.pointer("Question"); self.key("ctrl", "End")
            self.state("Question")
        with self.case("submit"):
            self.held(["ctrl", "Return"], 1)
            try:
                self.event("submit", submissions=1, text=self.expected["Question"])
                time.sleep(0.7)
            finally: self.held(["Return", "ctrl"], 0)
            self.redraw()
            assert len([e for e in self.events() if e["type"] == "submit"]) == 1
        self.output_cases(redraw_seconds=24 if contract["mode"] == "forced-canonical" else 8)
        self.pointer("Question")
        with self.case("clipboard") as receipt:
            self.pointer("Copy URL", "push button")
            self.event("clipboard", text=URL)
            self.focus_peer()
            if self.args.backend == "wayland":
                self.wait_for_peer_offer(URL)
            self.key("ctrl", "a", peer=True); self.key("ctrl", "v", peer=True)
            self.expected["Clipboard peer"] = URL
            receipt["external"] = self.state("Clipboard peer")
            self.pointer("Question")
        self.clipboard_cases(long_write_seconds=30 if contract["mode"] == "forced-canonical" else 8)
        self.capture("final")
        self.pointer("Finish", "push button")
        self.app.wait(timeout=8)
        assert self.app.returncode == 0
        assert set(self.cases) == set(CASES)
        return dict(surface={**surface, "presented": bool(observed_surface(surface, self.args.backend))},
                    backend=self.args.backend, scale=self.args.scale, owned_pid=self.app.pid, peer_pid=self.peer.pid,
                    inputs=self.inputs, cases=self.cases, captures=self.captures,
                    capabilities=self.capabilities,
                    external=self.cases["clipboard"]["external"], clipboard=URL,
                    submissions=[e for e in self.events() if e["type"] == "submit"])

    def clipboard_cases(self, long_write_seconds):
        # Keep the original #692 cases above, including native control capacity.
        self.key("ctrl", "a"); self.key("BackSpace")
        self.expected["Question"] = ""
        self.state("Question", caret=0, selections=[])
        for name, button, action, value in [
            ("whole-log", "Copy whole log", "whole-log", whole_log()),
            ("clipboard-replacement", "Copy URL", None, URL),
            ("clipboard-empty", "Copy empty", "empty", ""),
            ("clipboard-boundary", "Copy boundary", "boundary", "界" * 1048576),
            ("clipboard-rejection", "Reject clipboard", "rejection", "界" * 1048576),
            ("clipboard-closed-writer", "Close writer", "closed-writer", whole_log()),
        ]:
            with self.case(name) as receipt:
                seq = self.events()[-1]["seq"]
                self.pointer(button, "push button")
                if action:
                    started = self.event("clipboard-start", seq, action=action)
                    seconds = 8 if action == "empty" else long_write_seconds
                    receipt["start"] = started
                    receipt["write"] = self.event("clipboard-case", started["seq"], seconds=seconds, action=action)
                else:
                    receipt["write"] = self.event("clipboard", seq, text=URL)
                if name == "whole-log":
                    self.expected["Output"] = "".join(whole_log().splitlines(keepends=True)[:40])
                    receipt["excerpt"] = self.state("Output", require_focus=False)
                receipt.update(self.paste_programmatic(name, value))
                self.pointer("Question")

    def paste_programmatic(self, name, value):
        self.focus_peer()
        offer = self.wait_for_peer_offer(value)
        witness = "clipboard witness " + name
        before = len(json_lines(self.peer_path))
        self.peer.stdin.write(json.dumps(dict(sink=witness)) + "\n")
        self.peer.stdin.flush()
        self.observe(lambda: any(e.get("type") == "sink" and e.get("pid") == self.peer.pid and e.get("text") == witness
            for e in json_lines(self.peer_path)[before:]), "fresh peer paste witness")
        self.expected["Clipboard peer"] = witness
        sink = self.state("Clipboard peer")
        self.key("ctrl", "a", peer=True)
        clear_input, prepared = None, None
        if value == "":
            # GTK 4.14 empty paste leaves a selection unchanged. Clear it
            # physically, then require both a real empty offer and native Ctrl+V.
            clear_input = len(self.inputs)
            self.key("BackSpace", peer=True)
            self.expected["Clipboard peer"] = ""
            prepared = self.state("Clipboard peer", caret=0, selections=[])
        before_paste = len(json_lines(self.peer_path))
        paste_input = len(self.inputs)
        self.key("ctrl", "v", peer=True)
        paste_key = self.observe(lambda: next((e for e in json_lines(self.peer_path)[before_paste:]
            if e.get("type") == "key" and e.get("pid") == self.peer.pid and e.get("keyval") == 118
            and e.get("modifiers", 0) & 4), None), "native peer paste key")
        self.expected["Clipboard peer"] = value
        return dict(offer=offer, sink=sink, clear_input=clear_input, prepared=prepared,
                    paste_input=paste_input, paste_key=paste_key, external=self.state("Clipboard peer"))

    def show_output(self, name, value):
        after = self.events()[-1]["seq"]
        self.pointer(name, "push button")
        # Under forced GC a preview change can finish after an ordinary input
        # deadline. Wait for that exact update before probing the new buffer.
        self.event("show", after, seconds=24, name=name)
        self.expected["Output"] = value

    def output_cases(self, *, redraw_seconds):
        values = {"Logs": logs(), "SQL": "id\tname\tvalue\n1\tПривет 🐈\tNULL\n2\t東京\t3.14159\n",
                  "Diff": "--- before.js\n+++ after.js\n@@ -1 +1 @@\n-old('Ж');\n+new('🐈');\n",
                  "Cells": "NULL\t\t0\t-12.5\ttrue\t2026-12-08\tПривет 🐈\t東京\n"}
        self.pointer("Output")
        with self.case("read-only", "Output"):
            assert self.state("Output")["editable"] is False
            self.key("x"); self.paste("must not insert\n🐈")
            self.state("Output")
        for name, value in values.items():
            self.show_output(name, value)
            self.pointer("Output")
            with self.case("copy-" + name.lower(), "Output") as receipt:
                self.key("ctrl", "a"); state = self.state("Output", selections=[[0, len(value)]])
                after_seq = self.events()[-1]["seq"]
                self.key("ctrl", "i")
                selection = self.event("selection", after_seq, action="inspect")["selection"]
                assert selection["text"] == value and selection["end"] == utf16_length(value)
                receipt.update(selection=selection, external=self.copy_to_peer(value), native=state)
        self.show_output("Logs", values["Logs"])
        self.pointer("Output"); self.key("ctrl", "Home")
        for _ in range(40): self.key("Down")
        self.key("Home"); self.key("shift", "Down"); self.key("shift", "Down")
        # GTK animates cursor scrolling. Two sample redraws include a complete
        # 500 ms timer interval before recording the physical viewport baseline.
        self.redraw(ticks=2)
        for name, shortcut in [("append", "b"), ("trim", "t"), ("follow-end", "f")]:
            visible = self.visible("Output")
            self.key("shift", "Down"); self.key("shift", "Down")
            with self.case(name, "Output") as receipt:
                before = self.state("Output")
                after_seq = self.events()[-1]["seq"]
                self.key("ctrl", shortcut)
                event = self.event("selection", after_seq, seconds=24,
                                   action={"b": "batch", "t": "trim", "f": "follow"}[shortcut])
                trim = len(logs(0, 10)) if shortcut == "t" else 0
                self.expected["Output"] = self.expected["Output"][trim:] + (logs(120, 4) if shortcut == "b" else logs(124, 4) if shortcut == "t" else "END 🐈\n")
                state = self.state("Output", caret=max(0, before["caret"]-trim),
                                   selections=[[max(0, a-trim), max(0, b-trim)] for a, b in before["selections"]])
                expected_selection = self.expected["Output"][slice(*state["selections"][0])]
                assert event["selection"]["text"] == expected_selection
                # Allow GTK line validation and deferred native restoration.
                self.redraw(ticks=2, seconds=redraw_seconds)
                # Probing the viewport below changes selection. Preserve the
                # independently observed retention evidence before that input.
                receipt.update(retained=self.state("Output", caret=state["caret"], selections=state["selections"]), trim=trim)
                if shortcut != "f":
                    retained = self.visible("Output", tuple(visible["point"]))
                    assert retained["offset"] == visible["offset"] - trim and retained["text"] == visible["text"], "viewport anchor moved"
                    receipt.update(visible_before=visible, visible_after=retained)
                else:
                    bounds = self.nodes["Output"].getExtents(self.atspi.WINDOW_COORDS)
                    end = self.visible("Output", (20, bounds.height - 8))
                    assert end["offset"] >= len(self.expected["Output"]) - len("END 🐈\n"), "followEnd marker outside viewport"
                    receipt["visible_end"] = end
                receipt["selection"] = event["selection"]
        with self.case("trim-selected", "Output"):
            self.key("ctrl", "Home"); self.key("shift", "Down")
            self.state("Output", selections=[[0, len(logs(10, 1))]])
            before = self.events()[-1]["seq"]
            self.key("ctrl", "t"); self.event("selection", before, action="trim")
            self.expected["Output"] = self.expected["Output"][len(logs(0, 10)):] + logs(124, 4)
            self.state("Output", caret=0, selections=[])
        self.pointer("Question")
        with self.case("capacity") as receipt:
            before = self.events()[-1]["seq"]
            self.pointer("Capacity", "push button")
            started = self.event("capacity-start", before)
            receipt["boundary"] = self.event("capacity", started["seq"], seconds=45)
            assert receipt["boundary"]["rejected"] == 4 and receipt["boundary"]["unchanged"] is True
            self.event("capacity-ready", receipt["boundary"]["seq"], seconds=45)
            self.expected["Question"] = self.expected["Output"] = "界" * 65535
            # Read the replacement's native caret before any pointer press can
            # reposition it. Capacity still owns keyboard focus on its button.
            receipt["native_output"] = self.state("Output", caret=0, selections=[], require_focus=False)
            self.pointer("Question"); self.key("ctrl", "End")
            self.paste("x")
            self.state("Question", caret=65535, selections=[])


def drive(args):
    destination = Path(args.output).resolve()
    app = peer = driver = None
    receipt = None
    try:
        with (destination / "events.jsonl").open("w", encoding="utf-8") as output, \
             (destination / "application.stderr.txt").open("w") as errors, \
             (destination / "peer.jsonl").open("w", encoding="utf-8") as peer_output, \
             (destination / "peer.stderr.txt").open("w") as peer_errors:
            with shared.owned([Path(args.binary).resolve()], stdout=output, stderr=errors) as app:
                (destination / "application.pid").write_text(str(app.pid))
                # The peer stays in the owned driver's process group, so outer
                # teardown also reaps it when a driver deadline interrupts us.
                peer = subprocess.Popen(["/usr/bin/python3", "-B", str(Path(__file__).with_name("clipboard_peer.py"))],
                                        stdin=subprocess.PIPE, stdout=peer_output, stderr=peer_errors, text=True, encoding="utf-8")
                (destination / "peer.pid").write_text(str(peer.pid))
                try:
                    driver = Driver(args, app, peer)
                    driver.observe(lambda: any(e["type"] == "ready" for e in json_lines(driver.peer_path)), "owned GTK peer ready")
                    receipt = driver.exercise()
                finally:
                    peer.stdin.close()
                    try: peer.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        peer.terminate()
                        try: peer.wait(timeout=2)
                        except subprocess.TimeoutExpired: peer.kill(); peer.wait(timeout=2)
        receipt["cleanup"] = dict(application=app.poll() is not None, peer=peer.poll() is not None)
        (destination / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")
    finally:
        if driver:
            for filename, value in [("observations.json", driver.observations), ("input.json", driver.inputs),
                                    ("cases.json", driver.cases), ("capabilities.json", driver.capabilities)]:
                (destination / filename).write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["launch", "drive"])
    parser.add_argument("--backend", choices=["x11", "wayland"], required=True)
    parser.add_argument("--scale", type=int, choices=[1, 2], required=True)
    parser.add_argument("--binary", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--module", default="work/gui-evidence/weston-input.so")
    args = parser.parse_args()
    args.multiline = True
    args.lifecycle_diagnostic = args.service_diagnostic = args.live_scale = args.allocation_negatives = False
    args.expect_allocation_failure = args.canonical_output = None
    args.binary = str(Path(args.binary).resolve())
    args.output = str(Path(args.output).resolve())
    destination = Path(args.output)
    assert destination.is_relative_to(ROOT / "work")
    destination.mkdir(parents=True, exist_ok=True)
    (destination / "PASS.json").unlink(missing_ok=True)
    os.umask(0o077)
    import ctypes
    if ctypes.CDLL(None, use_errno=True).prctl(36, 1, 0, 0, 0) != 0: raise OSError("subreaper unavailable")
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(TimeoutError("multiline driver terminated")))
    metadata = json.loads(Path(args.binary).with_name("compiler.json").read_text())
    source = shared.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    assert metadata["source"] == source
    assert metadata.get("clean") is True, "acceptance requires committed, clean source"
    for path, digest in metadata["sources"].items():
        assert hashlib.sha256((ROOT / path).read_bytes()).hexdigest() == digest, "fixture/source changed after build"
    image = dict(metadata["images"]["desktop"], gcStress=metadata["gcStress"], clean=metadata["clean"])
    assert hashlib.sha256(Path(args.binary).read_bytes()).hexdigest() == image["sha256"]
    (destination / "image.json").write_text(json.dumps(dict(image=image, sources=metadata["sources"]), indent=2))
    try:
        if args.mode == "drive":
            drive(args)
        else:
            shared.launch(args, driver_path=__file__)
            receipt = json.loads((destination / "receipt.json").read_text(encoding="utf-8"))
            receipt.update(source=source, image=image, gc=metadata["gcStress"])
            for key, filename in [("application", "application.pid"), ("peer", "peer.pid"), ("driver", "driver.pid"),
                                  ("display", "display.pid"), ("manager", "window-manager.pid")]:
                path = destination / filename
                receipt["cleanup"][key] = (dead(int(path.read_text())) and (key == "peer" or group_dead(int(path.read_text())))) if path.exists() else key == "manager" and args.backend == "wayland"
            (destination / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")
            validate(receipt)
            (destination / "PASS.json").write_text(json.dumps(dict(source=source, image=image, backend=args.backend,
                scale=args.scale, cases=list(CASES), cleanup=receipt["cleanup"]), indent=2))
    except BaseException:
        (destination / "FAIL.txt").write_text(traceback.format_exc())
        raise


if __name__ == "__main__": main()
