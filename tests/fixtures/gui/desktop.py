"""Bounded Ubuntu desktop driver. Never calls JavaScript application handlers.

launch owns the display and D-Bus process groups; drive owns the application
group (including its real stdout child). All paths are inside work/.
"""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import struct
import sys
import time
import traceback
from types import SimpleNamespace
import desktop_lifecycle as lifecycle
from service_trace import capture as service_capture
from desktop_receipts import observed_surface, reopened_progress, validate, validate_control_allocations, validate_allocation_negative, live_scale_transition
from desktop_accessibility import desktop, write_initial_snapshot, validate_input, component_receipt, find as find_accessible, focused, x11_point, x11_click, wait, assert_edit_state, reference, Trace, bus_diagnostics, budget, check_deadline, remaining_ms

ROOT = Path(__file__).resolve().parents[3]


def collect_failed_event(event_path, app, trace, description, after_seq, failed_at):
    # Only these two application waits have passive post-failure evidence.
    expected = {
        "resize to 820x700": dict(type="resize", width=820, height=700),
        "U+1F408 composition commit": dict(type="input", name="Service name", text="gateway🐈"),
    }[description]
    expected = dict(expected, pid=app.pid)
    until = failed_at + 12
    receipt = dict(description=description, owned_pid=app.pid, expected=expected,
                   after_seq=after_seq, failed_monotonic_ms=round(failed_at*1000),
                   deadline_monotonic_ms=round(until*1000), status="still-missing",
                   event=None, process_status=None)
    def in_time():
        check_deadline()  # an enclosing budget can only shorten this interval
        return time.monotonic() < until
    try:
        if in_time():
            # Read each byte once, in bounded chunks; no whole-log read, text
            # decoding or repeated parsing of the backlog. Keep split UTF-8 and
            # partial writes until newline. Relevant event records are small.
            with event_path.open("rb", buffering=0) as source:
                pending = b""
                while in_time():
                    receipt["process_status"] = app.poll()
                    if not in_time(): break
                    if receipt["process_status"] is not None:
                        receipt["status"] = "app-exit"
                        break
                    chunk = source.read(4096)
                    if not in_time(): break
                    pending += chunk
                    while b"\n" in pending and in_time():
                        line, _, pending = pending.partition(b"\n")
                        if len(line) > 65536: raise ValueError("diagnostic event line exceeds 64 KiB")
                        try: event = json.loads(line)
                        except json.JSONDecodeError:
                            if not in_time(): break
                            continue
                        # A read or parse that consumed the remaining time
                        # cannot deliver an admissible diagnostic event.
                        if not in_time(): break
                        receipt["process_status"] = app.poll()
                        if not in_time(): break
                        if receipt["process_status"] is not None:
                            receipt["status"] = "app-exit"
                            break
                        if event["seq"] > after_seq and all(event.get(k) == v for k, v in expected.items()):
                            receipt.update(status="event", event=event)
                            break
                    if receipt["status"] != "still-missing" or not in_time(): break
                    if len(pending) > 65536: raise ValueError("diagnostic event line exceeds 64 KiB")
                    # Do not use wait(): it pumps GUI work and retries predicates.
                    if not chunk:
                        time.sleep(min(0.05, max(0, until-time.monotonic()), max(0, remaining_ms()/1000)))
    except BaseException as error:
        receipt.update(status="collection-error", error=repr(error))
    ended = time.monotonic()
    trace.emit("post-failure-event", **receipt, monotonic_ms=round(ended*1000),
               elapsed_ms=round((ended-failed_at)*1000))


def observe_desktop(check, description, seconds=8, *, app, trace, observation, errors,
                    service_diagnostic=False, event_path=None, after_seq=None, timing=None):
    observation["waiting"] = description
    trace.emit("awaiting", description=description, owned_pid=app.pid, process_status=app.poll())
    try:
        # Measure the wait itself; trace writes before/after are not observation
        # time and must not manufacture a canonical deadline exceedance.
        with (timing.observing(description, seconds) if timing else contextlib.nullcontext(seconds)) as limit:
            value = wait(check, description=description, seconds=limit, process=app, errors=errors)
    except Exception as error:
        failed_at = time.monotonic()
        try:
            trace.emit("failed", description=description, owned_pid=app.pid, process_status=app.poll(), error=str(error),
                       accessibility_errors=errors, monotonic_ms=round(failed_at*1000))
            # SIGTERM also raises TimeoutError; only wait()'s own deadline qualifies.
            if (service_diagnostic and isinstance(error, TimeoutError) and after_seq is not None
                    and str(error).startswith("observation deadline awaiting " + description + ";")
                    and description in ["resize to 820x700", "U+1F408 composition commit"]):
                collect_failed_event(event_path, app, trace, description, after_seq, failed_at)
        except BaseException:
            pass  # evidence collection/writing must never replace the original failure
        raise
    observation["last_observed"] = description
    observation["waiting"] = None
    trace.emit("observed", description=description, owned_pid=app.pid)
    return value


def run(args, **kwargs):
    return subprocess.run([str(a) for a in args], check=True, timeout=kwargs.pop("timeout", 5), **kwargs)


def wait_display(readiness, environment, destination, process, *, display_number=None):
    last_error = None

    def ready():
        nonlocal last_error
        # Avoid starting Xlib's connection/fallback path before Xvfb listens.
        # This owned server's standard notification is followed by a live check.
        if display_number is not None and display_number.read_bytes() != b"94\n":
            return False
        check_deadline()
        try:
            result = run(readiness, env=environment, timeout=min(5, max(0, until-time.monotonic())),
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            check_deadline()
            (destination / "display-ready.txt").write_bytes(result.stdout)
            return True
        except subprocess.CalledProcessError as error:
            last_error = f"{readiness[0]} exit {error.returncode}", error.stderr
        except subprocess.TimeoutExpired as error:
            last_error = f"{readiness[0]} timed out after {error.timeout:.2f}s", error.stderr
        return False
    with budget(8) as until:
        try:
            wait(ready, description=environment["GDK_BACKEND"] + " display readiness",
                 seconds=max(0, until-time.monotonic()), process=process)
        except TimeoutError:
            if last_error:
                summary, stderr = last_error
                (destination / "display-ready-error.txt").write_bytes(
                    summary.encode() + b"\n" + (stderr or b"")[-4096:])
            raise


@contextlib.contextmanager
def owned(args, on_failure=None, **kwargs):
    process = subprocess.Popen([str(a) for a in args], start_new_session=True, **kwargs)
    failure = None
    try:
        yield process
    except BaseException as error:
        failure = error
        if on_failure is not None:
            try: on_failure(process, error)
            except BaseException: pass
        raise
    finally:
        cleanup_error = None
        try:
            stop_group(process.pid, process)
        except BaseException as error:
            cleanup_error = error
        try: process.wait(timeout=2)
        except BaseException as error:
            if cleanup_error is None: cleanup_error = error
        if cleanup_error is not None:
            if failure is None: raise cleanup_error
            failure.desktop_cleanup_failed = True


def stop_group(pgid, process=None):
    # A reaped D-Bus launcher can leave its Python driver alive and unwinding
    # cleanup of a separately sessioned app. Wait for the ENTIRE group, not just
    # its leader, before escalation. The outer launcher also owns the app group
    # through application.pid if a failed driver cannot finish its cleanup.
    try:
        os.killpg(pgid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if process is not None: process.poll()
        if process is None or process.returncode is not None:
            try:
                while os.waitpid(-pgid, os.WNOHANG)[0]: pass
            except ChildProcessError:
                pass
        try:
            os.killpg(pgid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.05)
    try:
        os.killpg(pgid, signal.SIGKILL)
    except ProcessLookupError:
        return
    if process is not None: process.wait(timeout=2)
    # Linux subreaper mode makes orphaned grandchildren ours to reap as well.
    until = time.monotonic() + 2
    while time.monotonic() < until:
        try:
            pid, _ = os.waitpid(-pgid, os.WNOHANG)
            if pid == 0: time.sleep(0.05)
        except ChildProcessError:
            return


def weston(command):
    client = str(Path(os.environ["XDG_RUNTIME_DIR"]) / ("input-" + str(os.getpid())))
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as connection:
        connection.settimeout(3)
        try:
            connection.bind(client)
            connection.sendto(command.encode(), os.environ["NONA_WESTON_INPUT"])
            reply = connection.recv(512).decode()
            assert reply.startswith("ok"), reply
            return reply
        finally:
            Path(client).unlink(missing_ok=True)


def wayland_click(bounds, weston):
    # AT-SPI WINDOW coordinates and the Weston command are logical. The pinned
    # compositor module adds the actual xdg window geometry, then maps to global
    # seat coordinates. Keep its raw reply; do not subtract a content/header
    # origin or multiply logical seat input by the buffer's device scale.
    point = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2]
    reply = weston("move %f %f" % tuple(point))
    weston("button 272 1"); weston("button 272 0")
    return dict(window_logical_point=point, compositor_seat_reply=reply)


def wayland_popup_move(surface, point, weston, *, pid):
    reply = weston("move-popup %d %f %f" % (surface, *point))
    receipt = json.loads(reply.removeprefix("ok "))
    assert receipt["popup"] == surface and receipt["pid"] == pid, "foreign popup pointer target"
    assert all(abs(wanted - actual) <= 0.000001 for wanted, actual in
               zip(point, receipt["surface_point"], strict=True)), "popup point was changed"
    return receipt


def wayland_popup_click(bounds, surface, weston, *, pid):
    x, y, width, height = bounds
    assert width > 0 and height > 0, "unallocated popup row"
    point = [x + width / 2, y + height / 2]
    receipt = wayland_popup_move(surface, point, weston, pid=pid)
    weston("button 272 1")
    weston("button 272 0")
    return dict(popup_logical_point=point, compositor_seat_reply=receipt)


def wayland_scrollbar_drag(bounds, surface, weston, *, pid):
    # Start on the topmost thumb after Home, then drag to the bottom of the
    # actual popup's track. Both points are logical coordinates of that surface.
    x, y, width, height = bounds
    assert width > 0 and height > 16, "unallocated scrollbar"
    start = [x + width / 2, y + 8]
    end = [start[0], y + height - 1]
    replies = [wayland_popup_move(surface, start, weston, pid=pid)]
    weston("button 272 1")
    try:
        replies.append(wayland_popup_move(surface, end, weston, pid=pid))
    finally:
        weston("button 272 0")
    return dict(popup_logical_start=start, popup_logical_end=end, compositor_seat_replies=replies)


def physical_keys(backend, names, run, weston, inputs):
    # Linux evdev codes go through the real Weston seat; X11 uses keysyms.
    keycodes = {"Tab": 15, "Return": 28, "space": 57, "Escape": 1, "ctrl": 29, "shift": 42,
                "End": 107, "Left": 105, "Right": 106, "7": 8,
                "s": 31, "l": 38, "r": 19, "u": 22, "x": 45, "1": 2, "f": 33, "4": 5, "0": 11, "8": 9,
                "Home": 102, "Up": 103, "Down": 108, "Page_Up": 104, "Page_Down": 109,
                "BackSpace": 14, "Delete": 111, "a": 30, "b": 48, "c": 46, "d": 32,
                "p": 25, "o": 24, "e": 18, "g": 34, "i": 23, "t": 20, "v": 47, "2": 3, "3": 4, "5": 6,
                "6": 7, "9": 10}
    replies = []
    if backend == "wayland":
        for name in names: replies.append(weston("key %d 1" % keycodes[name]))
        for name in reversed(names): replies.append(weston("key %d 0" % keycodes[name]))
    else:
        run(["xdotool", "key", "--clearmodifiers", "+".join(names)])
    inputs.append({"keys": names, "transport": "weston-seat" if backend == "wayland" else "XTest",
                   "compositor_replies": replies})


def prepare_append(expected, text, key, delivered):
    # Keyboard focus may select all. Establish append with a physical key,
    # then require independent live evidence; End alone is not a receipt.
    text(expected, "before physical End")
    key("End")
    delivered()
    text(expected, "after physical End", caret=len(expected), selections=[])


def prepare_suffix_replacement(expected, text, key, events, observe, *, pid):
    # GtkEntry's public delegate API sorts selection bounds, so its exported
    # caret cannot reconstruct a backwards GtkText selection. Start unselected
    # at end, move Left, then select forwards with an unambiguous end caret.
    end = len(expected)
    assert end > 0, "replacement requires a final character"
    text(expected, "before physical Left", caret=end, selections=[])
    receipts = []
    for names, keyval, caret, selections in [
            (("Left",), 65361, end - 1, []),
            (("shift", "Right"), 65363, end, [[end - 1, end]])]:
        before = events()
        after = before[-1]["seq"]
        committed = sum(e["type"] == "input" for e in before)
        key(*names)
        description = "physical " + "+".join(names) + " delivered to Service name"
        delivery = observe(lambda: next((e for e in events()
            if e["type"] == "keydown" and e.get("pid") == pid
            and e.get("name") == "Service name" and e.get("keyval") == keyval
            and e["seq"] > after), None), description)
        text(expected, "after physical " + "+".join(names), caret=caret, selections=selections)
        assert sum(e["type"] == "input" for e in events()) == committed, "selection key changed committed input"
        receipts.append(dict(keys=names, after_seq=after, keydown_seq=delivery["seq"],
                             pid=pid, name=delivery["name"], keyval=keyval))
    return receipts


@contextlib.contextmanager
def x11_window_manager(environment, destination):
    # Xvfb is only an X server. Use a standard WM on this fixture's private
    # display so normal close requests reach GTK through WM_DELETE_WINDOW.
    with (destination / "window-manager.stdout.txt").open("w") as output, \
         (destination / "window-manager.stderr.txt").open("w") as errors, \
         owned(["openbox", "--sm-disable", "--config-file", "/etc/xdg/openbox/rc.xml"],
               env=environment, stdout=output, stderr=errors) as manager:
        (destination / "window-manager.pid").write_text(str(manager.pid))
        def ready():
            try:
                result = run(["wmctrl", "-m"], env=environment, capture_output=True, text=True)
                (destination / "window-manager-ready.txt").write_text(result.stdout)
                return "Name: Openbox" in result.stdout
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                return False
        wait(ready, description="private X11 window manager readiness", process=manager)
        yield manager


def x11_parent(pid, run):
    windows = run(["xdotool", "search", "--onlyvisible", "--all", "--pid", str(pid),
                   "--name", "^Nona desktop acceptance$"], capture_output=True, text=True).stdout.splitlines()
    assert len(windows) == 1, "expected one mapped acceptance parent"
    wid = windows[0]
    assert run(["xdotool", "getwindowpid", wid], capture_output=True, text=True).stdout.strip() == str(pid), "parent PID changed"
    assert run(["xdotool", "getwindowname", wid], capture_output=True, text=True).stdout.strip() == "Nona desktop acceptance", "parent title changed"
    return wid


def close_pending_parent(backend, original_wid, pid, events, observe, run, weston, inputs, action, *, reopen_seconds=8):
    def pending():
        before = events()
        opened = next(e for e in before if e["type"] == "chooser-open" and e["request"] == 3)
        assert any(e["type"] == "chooser-progress" and e["request"] == 3 and e["progress"] for e in before), "missing modal progress"
        assert not any(e["type"] in ["close", "reopen", "dispose-pending"] or
                       (e["type"] == "chooser-result" and e["request"] == 3) for e in before), "chooser three must still be pending"
        return before, opened
    before, opened = pending()
    parent = next(e for e in before if observed_surface(e, backend))
    assert parent["pid"] == pid and parent["session"] == opened["session"], "chooser three changed original parent session"
    receipt = dict(close_parent=True, transport="wmctrl" if backend == "x11" else "weston-desktop-close",
                   window=original_wid, parent=[parent[k] for k in ["slot", "session", "surface"]],
                   ordering="cancel-before-close")
    if backend == "x11":
        assert x11_parent(pid, run) == original_wid, "original parent changed before close"
    # GTK's modal grab can suppress native parent delete events on either
    # backend. Dismiss the owned chooser before normal desktop parent close;
    # controls.mjs separately exercises public programmatic close while pending.
    before, opened = pending()
    receipt["cancel_after_seq"] = before[-1]["seq"]
    action("Cancel")
    result = observe(lambda: next((e for e in events() if e["type"] == "chooser-result" and e["request"] == 3
                     and e["seq"] > receipt["cancel_after_seq"]), None), "chooser three cancellation settled")
    assert result["folder"] is None and result["session"] == opened["session"] and result["pid"] == pid, "chooser three was not cancelled on original parent"
    settled = observe(lambda: next((e for e in events() if e["type"] == "chooser-after" and e["request"] == 3
                      and e["seq"] > result["seq"]), None), "progress after chooser three cancellation")
    assert settled["progress"] and settled["session"] == opened["session"] and settled["pid"] == pid \
        and all(settled[k] > result[k] for k in ["ticks", "jobs", "lines"]), "chooser three cancellation did not settle with progress"
    mapped = observe(lambda: next((e for e in reversed(events()) if observed_surface(e, backend)
                     and e["seq"] > settled["seq"]), None), "original parent still mapped after cancellation")
    assert all(mapped[k] == parent[k] for k in ["pid", "slot", "session", "surface"]), "original parent changed after cancellation"
    receipt.update(result_seq=result["seq"], settled_seq=settled["seq"], parent_seq=mapped["seq"])
    if backend == "x11":
        assert x11_parent(pid, run) == original_wid, "original parent changed after cancellation"
        protocols = run(["xprop", "-id", original_wid, "WM_PROTOCOLS"], capture_output=True, text=True).stdout
        assert "WM_DELETE_WINDOW" in protocols, "parent does not support normal WM close"
    before = events()
    assert not any(e["type"] in ["close", "reopen", "dispose-pending"] for e in before), "parent closed before native request"
    receipt["after_seq"] = before[-1]["seq"]
    if backend == "x11":
        run(["wmctrl", "-i", "-c", original_wid])
    else:
        receipt["compositor_reply"] = weston("close")
    inputs.append(receipt)
    closed = observe(lambda: next((e for e in events() if e["type"] == "close"
                     and e["seq"] > receipt["after_seq"]), None), "native parent close after desktop request")
    assert closed["session"] == opened["session"] and closed["pid"] == pid, "closed another parent session"
    receipt["close_seq"] = closed["seq"]
    reopened = observe(lambda: next((e for e in events() if e["type"] == "reopen" and e["seq"] > closed["seq"]), None),
                       "window reopen after chooser close", seconds=reopen_seconds)
    assert reopened["session"] == closed["session"] + 1 and reopened["pid"] == pid, "parent did not enter a new session"
    surface = observe(lambda: next((e for e in events() if observed_surface(e, backend)
                      and e["seq"] > reopened["seq"] and e["pid"] == pid and e["session"] == reopened["session"]
                      and (e["slot"], e["session"]) != (parent["slot"], parent["session"])), None),
                      "reopened mapped surface")
    receipt.update(reopen_seq=reopened["seq"], reopened=[surface[k] for k in ["slot", "session", "surface"]])
    if backend == "x11":
        receipt["reopened_window"] = x11_parent(pid, run)
        assert receipt["reopened_window"] != original_wid, "original X11 parent was not replaced"
    receipt["background"] = observe(lambda: reopened_progress(events(), closed, reopened),
                                    "reopened background timer/Promise/stdout delivery")


def launch(args, *, driver_path=None):
    destination = Path(args.output).resolve()
    assert destination.is_relative_to(ROOT / "work"), destination
    destination.mkdir(parents=True, exist_ok=True)
    if not args.lifecycle_diagnostic:
        (destination / "APPLICATION-DEADLINE.json").unlink(missing_ok=True)
    runtime = destination / "runtime"
    runtime.mkdir(mode=0o700, exist_ok=True)
    runtime.chmod(0o700)
    # Unix socket paths have a small fixed limit; use a short checkout-relative
    # path by changing cwd while keeping every artifact inside this checkout.
    selected = lifecycle.contract(args)
    if getattr(args, "interaction", False):
        force_scene = lifecycle.forced_production(args.binary, image="interaction")
        # Forced scene reconstruction, physical reacquisition and the final
        # live accessibility snapshot can exceed six minutes on hosted CI.
        scene_seconds = 480 if force_scene else 180
        selected = dict(mode="scene-interaction", deadlines_seconds=dict(action=12, ready=90,
                        application=scene_seconds, outer=scene_seconds+75))
    environment = dict(lifecycle.run_environment(args, os.environ), XDG_RUNTIME_DIR=str(runtime), GTK_A11Y="atspi",
                       GTK_IM_MODULE="gtk-im-context-simple", GSK_RENDERER="cairo",
                       LC_ALL="C.UTF-8", NONA_GUI_FOLDER=str(destination), NONA_GUI_ACCEPTANCE="1")
    for key in ["DISPLAY", "WAYLAND_DISPLAY", "GDK_SCALE", "GDK_DPI_SCALE"]:
        environment.pop(key, None)
    if getattr(args, "interaction", False):
        environment["NONA_GUI_SCENE_DEADLINE_MS"] = str(scene_seconds*1000)
    environment["GDK_BACKEND"] = args.backend
    metadata = {**selected, "requested_backend": args.backend, "requested_scale": args.scale, "requested_live_scale": args.live_scale,
                "source": run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip(),
                "architecture": os.uname().machine, "os_release": Path("/etc/os-release").read_text()}
    metadata["libraries"] = run(["dpkg-query", "-W", "libgtk-4-1", "libglib2.0-0t64", "libcairo2",
                                 "libpango-1.0-0", "libpangoft2-1.0-0", "libfontconfig1", "weston"]
                                + (["openbox", "wmctrl"] if args.backend == "x11" else []),
                                capture_output=True, text=True).stdout
    metadata["fixtures_sha256"] = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                                    for p in [ROOT / "tests/fixtures/gui/desktop-layout.json",
                                              ROOT / "tests/fixtures/gui/layout.json", ROOT / "tests/fixtures/gui/pixels.json",
                                              ROOT / "site/samples/gui-assets/pixels.png", ROOT / "site/samples/gui-assets/Abel-Regular.ttf"]}
    if selected["mode"] in ["forced-canonical", "forced-selection"]:
        metadata["compiler"] = json.loads(Path(args.binary).with_name("compiler.json").read_text())
    if getattr(args, "interaction", False):
        assert not (args.lifecycle_diagnostic or args.service_diagnostic or args.allocation_negatives or args.expect_allocation_failure), "interaction has independent acceptance receipts"
        metadata["compiler"] = json.loads(Path(args.binary).with_name("compiler.json").read_text())
        metadata["binary_sha256"] = lifecycle.sha256(Path(args.binary))
        image = metadata["compiler"]["images"]["interaction"]
        assert image["sha256"] == metadata["binary_sha256"] and image["build"] == "production" and image["allocation_fault"] is None, "interaction must run the bound production image"
        metadata["interaction_sources"] = {str(p.relative_to(ROOT)): lifecycle.sha256(p) for p in [
            ROOT / "tests/fixtures/gui/interaction.mjs", ROOT / "tests/fixtures/gui/drive-interaction.py",
            ROOT / "tests/fixtures/gui/interaction_receipts.py"]}
    if args.lifecycle_diagnostic:
        metadata["source_sha256"] = {str(p.resolve().relative_to(ROOT)): lifecycle.sha256(p) for p in [
            ROOT / "site/samples/gui.linux.mjs", Path(__file__), ROOT / "tests/fixtures/gui/desktop_lifecycle.py",
            ROOT / "tests/fixtures/gui/desktop_receipts.py", ROOT / "tests/fixtures/gui/desktop_accessibility.py"]}
        metadata["canonical_deadline"] = json.loads(Path(args.canonical_output, "APPLICATION-DEADLINE.json").read_text())
        metadata["compiler"] = json.loads(Path(args.binary).with_name("compiler.json").read_text())
    (destination / "environment.json").write_text(json.dumps(metadata, indent=2))
    with (destination / "display.stdout.txt").open("w") as output, (destination / "display.stderr.txt").open("w") as errors, contextlib.ExitStack() as startup:
        display_options, display_number = {}, None
        if args.backend == "x11":
            environment["DISPLAY"] = ":94"
            environment["GDK_SCALE"] = str(args.scale)
            # Keep the owned display stable when the readiness probe disconnects.
            command = ["Xvfb", ":94", "-screen", "0", "1920x1600x24", "-nolisten", "tcp", "-noreset"]
            display_number = destination / "display-number.txt"
            notification = startup.enter_context(display_number.open("wb"))
            command += ["-displayfd", str(notification.fileno())]
            display_options["pass_fds"] = (notification.fileno(),)
            readiness = ["xdpyinfo"]
        else:
            environment["WAYLAND_DISPLAY"] = "nona-wayland"
            environment["NONA_WESTON_INPUT"] = str(runtime / "input.sock")
            environment.pop("NONA_WESTON_LIVE_SCALE", None)
            if args.live_scale:
                assert args.scale == 1, "live Wayland transition starts at scale 1"
                environment["NONA_WESTON_LIVE_SCALE"] = "1"
            command = ["weston", "--backend=headless-backend.so", "--use-pixman", "--no-config",
                       "--socket=nona-wayland", "--width=1920", "--height=1600", "--scale=" + str(args.scale),
                       "--idle-time=0", "--modules=" + str((ROOT / args.module).resolve()),
                       "--log=" + str(destination / "weston.log")]
            readiness = ["wayland-info"]
        with owned(command, env=environment, stdout=output, stderr=errors, **display_options) as display:
            (destination / "display.pid").write_text(str(display.pid))
            wait_display(readiness, environment, destination, display, display_number=display_number)
            def drive_once(binary, evidence, fault=None):
                evidence.mkdir(parents=True, exist_ok=True)
                selected_driver = str(Path(__file__).with_name("drive-interaction.py")) if getattr(args, "interaction", False) else driver_path or __file__
                driver = ["dbus-run-session", "--", "/usr/bin/python3", selected_driver, "drive",
                          "--backend", args.backend, "--scale", str(args.scale), "--binary", str(binary),
                          "--output", str(evidence)]
                if getattr(args, "selection", False): driver.append("--selection")
                if fault: driver += ["--expect-allocation-failure", fault]
                elif args.live_scale: driver.append("--live-scale")
                if getattr(args, "scroll_acceptance", False): driver.append("--scroll-acceptance")
                if getattr(args, "service_diagnostic", False): driver.append("--service-diagnostic")
                if args.lifecycle_diagnostic:
                    driver += ["--lifecycle-diagnostic", "--canonical-output", args.canonical_output]
                canonical_outer = lifecycle.CANONICAL["outer"] if args.lifecycle_diagnostic else selected["deadlines_seconds"]["outer"]
                with (evidence / "driver.stdout.txt").open("w") as driver_out, (evidence / "driver.stderr.txt").open("w") as driver_err:
                    driver_process = None
                    driver_started = driver_wait_ended = None
                    try:
                        with owned(driver, env=environment, stdout=driver_out, stderr=driver_err) as driver_process:
                            (evidence / "driver.pid").write_text(str(driver_process.pid))
                            driver_started = time.monotonic()
                            try:
                                status = driver_process.wait(timeout=selected["deadlines_seconds"]["outer"])
                            finally:
                                driver_wait_ended = time.monotonic()
                            if driver_wait_ended > driver_started+selected["deadlines_seconds"]["outer"]:
                                raise subprocess.TimeoutExpired(driver, selected["deadlines_seconds"]["outer"])
                            if (status == 1 and not (args.lifecycle_diagnostic or getattr(args, "service_diagnostic", False) or fault)
                                    and display.poll() is None and (manager is None or manager.poll() is None)):
                                raise lifecycle.CanonicalApplicationDeadline("desktop driver failed; see artifacts")
                            assert status == 0, "desktop driver failed; see artifacts"
                    finally:
                        active_error = sys.exc_info()[1]
                        cleanup_error = None
                        pid_file = evidence / "application.pid"
                        try:
                            if pid_file.exists(): stop_group(int(pid_file.read_text()))
                        except BaseException as error:
                            cleanup_error = error
                        try:
                            if args.lifecycle_diagnostic:
                                (evidence / "driver-exit.json").write_text(json.dumps(driver_process.returncode if driver_process else None))
                            if driver_started is not None and driver_wait_ended is not None:
                                (evidence / "driver-budget.json").write_text(json.dumps(dict(
                                    **selected,
                                    description="outer driver wait", started_monotonic_ms=round(driver_started*1000),
                                    deadline_monotonic_ms=round((driver_started+selected["deadlines_seconds"]["outer"])*1000),
                                    canonical_deadline_monotonic_ms=round((driver_started+canonical_outer)*1000),
                                    **(dict(diagnostic_deadline_monotonic_ms=round((driver_started+lifecycle.DIAGNOSTIC["outer"])*1000)) if args.lifecycle_diagnostic else {}),
                                    ended_monotonic_ms=round(driver_wait_ended*1000),
                                    canonical_exceeded=driver_wait_ended > driver_started+canonical_outer,
                                    cleanup_finished_monotonic_ms=round(time.monotonic()*1000)), indent=2))
                        except BaseException as error:
                            if cleanup_error is None: cleanup_error = error
                        if cleanup_error is not None:
                            if active_error is None: raise cleanup_error
                            active_error.desktop_cleanup_failed = True
            with (x11_window_manager(environment, destination) if args.backend == "x11" else contextlib.nullcontext()) as manager:
                text_layout_only = getattr(args, "text_layout_only", False)
                if (getattr(args, "text_layout", False) or text_layout_only) and not args.expect_allocation_failure:
                    # Run before the canonical row moves a live Weston output.
                    # The same owned display/process-group cleanup covers it.
                    text_output = destination / "text-layout"
                    text_output.mkdir(exist_ok=True)
                    with (text_output / "driver.stdout.txt").open("w") as text_out, (text_output / "driver.stderr.txt").open("w") as text_err:
                        command = ["dbus-run-session", "--", "node", str(ROOT / "tests/fixtures/gui/text-layout-driver.mjs"),
                                   str(Path(args.binary).with_name("text-layout").resolve()), str(text_output), args.backend, str(args.scale)]
                        with owned(command, env=environment, stdout=text_out, stderr=text_err) as probe:
                            assert probe.wait(timeout=100) == 0, "mapped text geometry failed; see artifacts"
                    if text_layout_only: return
                drive_once(args.binary, destination, args.expect_allocation_failure)
    if args.allocation_negatives:
        # Production must pass completely, then release its display. In the
        # live-scale row Weston now has scale 2; a fresh compositor for EVERY
        # negative independently establishes the requested initial scale again.
        # Each case has separate display/app groups and can only write REJECTED.
        for fault in ["input-move", "input-shrink", "run-move", "run-shrink"]:
            negative = argparse.Namespace(**vars(args))
            negative.binary = str(Path(args.binary).with_name("desktop-" + fault))
            negative.output = str(destination / fault)
            negative.expect_allocation_failure = fault
            negative.allocation_negatives = False
            negative.live_scale = False
            launch(negative)
            assert (destination / fault / "REJECTED.json").is_file(), "missing native negative rejection"


@contextlib.contextmanager
def stable_allocation_tree(app, ready):
    """Keep the application live while reading its initial GTK accessibility tree."""
    child = ready["child"]
    assert type(child) is int and child > 0 and child != app.pid, "invalid allocation sample producer"
    descriptor = os.pidfd_open(child)
    try:
        stat = Path("/proc", str(child), "stat").read_text()
        _, parent, *_ = stat.rsplit(")", 1)[-1].split()
        assert int(parent) == app.pid, "unowned allocation sample producer"
        signal.pidfd_send_signal(descriptor, signal.SIGSTOP)
        try:
            yield
        finally:
            signal.pidfd_send_signal(descriptor, signal.SIGCONT)
    finally:
        os.close(descriptor)


def drive(args):
    import pyatspi
    selected = lifecycle.contract(args)
    environment = lifecycle.run_environment(args, os.environ)
    for key in lifecycle.MODE_TOKENS: os.environ.pop(key, None)
    os.environ.update(environment)
    desktop_root = desktop(pyatspi)
    destination = Path(args.output).resolve()
    if not args.lifecycle_diagnostic:
        (destination / "APPLICATION-DEADLINE.json").unlink(missing_ok=True)
    trace_path = destination / "events.jsonl"
    inputs = []
    captures = []
    accessibility_errors = []
    observation = {"text_observations": []}
    discovery_path = destination / "discovery.jsonl"
    discovery_path.write_text("")
    trace = Trace(discovery_path)
    app = None
    entry = None
    entry_reference = None
    failure_error = None
    timing = lifecycle.Timing() if args.lifecycle_diagnostic else None
    def events():
        result = []
        for line in trace_path.read_text().splitlines():
            try: result.append(json.loads(line))
            except json.JSONDecodeError: pass  # writer may be partway through its last line
        return result
    def seen(kind, **values):
        return any(e["type"] == kind and all(e.get(k) == v for k, v in values.items()) for e in events())
    def observe(check, description, seconds=8, *, after_seq=None):
        return observe_desktop(check, description, seconds, app=app, trace=trace, observation=observation,
                               errors=accessibility_errors, service_diagnostic=getattr(args, "service_diagnostic", False),
                               event_path=trace_path, after_seq=after_seq, timing=timing)
    def find(name, role=None, within=None):
        return find_accessible(desktop_root, name, role, pid=app.pid, errors=accessibility_errors, trace=trace, within=within)
    def accessible(name, role=None, within=None, *, seconds=8):
        return observe(lambda: find(name, role, within),
                       "accessible " + repr(name) + " role=" + str(role) + " in pid=" + str(app.pid),
                       seconds=seconds)
    def text(expected, stage, **state):
        try:
            return assert_edit_state(entry, expected, observation["text_observations"], stage,
                                     pid=app.pid, expected_reference=entry_reference, **state)
        finally:
            if observation["text_observations"]:
                trace.emit("text", observation=observation["text_observations"][-1])
    def focus(name, role):
        observe(lambda: focused(desktop_root, name, role, pyatspi.STATE_FOCUSED, pid=app.pid, errors=accessibility_errors, trace=trace)
                and seen("focus", name=name), "observed input focus on " + name)
        inputs.append({"focus": name, "role": role, "atspi_focused": True, "application_focus": True})
    def key(*names):
        physical_keys(args.backend, names, run, weston, inputs)
    def click(name, role=None, within=None, *, activate=True, lookup_seconds=8, chooser_request=None):
        with trace.click(target=name, required_role=role, owned_pid=app.pid, backend=args.backend,
                         lookup_seconds=lookup_seconds, chooser_request=chooser_request) as phases:
            node = accessible(name, role, within, seconds=lookup_seconds)
            receipt = component_receipt(node, pyatspi.WINDOW_COORDS, pid=app.pid, phases=phases)
            inputs.append({"atspi": receipt})
            bounds = SimpleNamespace(**dict(zip(["x", "y", "width", "height"], receipt["window_bounds"])))
            if args.backend == "wayland":
                if activate:
                    weston("focus")
                validate_input(node, phases=phases)
                inputs.append(wayland_click(bounds, weston))
            else:
                wid = run(["xdotool", "search", "--all", "--pid", str(app.pid), "--name", "^Nona desktop acceptance$"], capture_output=True, text=True).stdout.splitlines()[-1]
                run(["xdotool", "windowfocus", "--sync", wid])
                frame_node = accessible("Nona desktop acceptance", "frame")
                frame = frame_node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                geometry = dict(line.split("=", 1) for line in run(
                    ["xdotool", "getwindowgeometry", "--shell", wid], capture_output=True, text=True).stdout.splitlines())
                point = x11_point(bounds, frame, SimpleNamespace(width=int(geometry["WIDTH"]), height=int(geometry["HEIGHT"])))
                validate_input(frame_node, node, phases=phases)
                position = x11_click(wid, point, geometry, run, pid=app.pid, title="Nona desktop acceptance")
                inputs.append({"window_device_point": point, "x11_geometry": geometry, "observed_root_device_position": position})
            inputs.append({"pointer": name, "transport": "weston-seat" if args.backend == "wayland" else "XTest",
                           "bounds": [bounds.x, bounds.y, bounds.width, bounds.height]})
    def action(name):
        dialog = accessible("Nona workspace", "dialog")
        assert accessible(name, "push button", within=(dialog, "Nona workspace", "dialog")).queryAction().doAction(0), name
        inputs.append({"accessibility_action": name})
    def popup_mapped(surface):
        return weston("popup-mapped %d" % surface) == "ok mapped"
    def click_popup(node, geometry):
        receipt = component_receipt(node, pyatspi.WINDOW_COORDS, pid=app.pid)
        assert receipt["live_name"] == geometry["name"] and receipt["live_role"] == "option pane"
        validate_input(node)
        inputs.append(dict(pointer=geometry["name"], transport="weston-seat", atspi=receipt,
                           **wayland_popup_click(geometry["row"], geometry["surfaceId"], weston, pid=app.pid)))
    def drag_scrollbar(node, geometry):
        receipt = component_receipt(node, pyatspi.WINDOW_COORDS, pid=app.pid)
        assert receipt["live_role"] == "scroll bar"
        validate_input(node)
        inputs.append(dict(pointer="dropdown scrollbar", transport="weston-seat", atspi=receipt,
                           **wayland_scrollbar_drag(geometry["scrollbar"], geometry["surfaceId"], weston, pid=app.pid)))
    def screenshot(name):
        surface = next(e for e in reversed(events()) if observed_surface(e, args.backend))
        picture = destination / (name + ".png")
        def color_count():
            return int(run(["identify", "-format", "%k", picture], capture_output=True, text=True).stdout)
        compositor = None
        if args.backend == "wayland":
            compositor = weston("geometry")
            before = set(destination.glob("wayland-screenshot-*.png"))
            run(["weston-screenshooter"], cwd=destination, env=dict(os.environ, XDG_PICTURES_DIR=str(destination)))
            pictures = set(destination.glob("wayland-screenshot-*.png")) - before
            assert len(pictures) == 1, "missing Weston capture"
            pictures.pop().rename(picture)
            colors = color_count()
        else:
            wid = run(["xdotool", "search", "--all", "--pid", str(app.pid), "--name", "^Nona desktop acceptance$"], capture_output=True, text=True).stdout.splitlines()[-1]
            def capture():
                run(["import", "-window", wid, picture])
                colors = color_count()
                return colors if colors > 8 else False
            colors = observe(capture, "drawn X11 pixels for " + name)
        data = picture.read_bytes()
        assert data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR", "invalid screen capture"
        width, height = struct.unpack_from(">II", data, 16)
        captures.append(dict(name=name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), colors=colors,
                             width=width, height=height,
                             compositor_geometry_reply=compositor,
                             **{k: surface[k] for k in ["surface", "slot", "session", "scaleFactor"]}))
    def failure(process, error):
        nonlocal failure_error
        if timing: timing.cleanup_started = time.monotonic()
        # Retain the application failure before any teardown receipt can fail.
        failure_error = error
        if not (args.lifecycle_diagnostic or args.service_diagnostic or args.expect_allocation_failure):
            try:
                lifecycle.record_deadline(destination, args.binary, error, events(), observation, process,
                                          backend=args.backend, scale=args.scale, live_scale=args.live_scale)
            except Exception:
                pass  # admission failure can only skip the extra diagnostic
        trace.emit("driver-failed", owned_pid=process.pid, process_status=process.poll(), error=repr(error))
        if process.poll() is None: bus_diagnostics(trace, process.pid)
        trace.emit("cleanup", owned_pid=process.pid, process_status=process.poll())
    try:
        with (service_capture(destination, stem="desktop", discovery="discovery.jsonl") if getattr(args, "service_diagnostic", False) else contextlib.nullcontext()), \
             trace_path.open("w") as output, (destination / "application.stderr.txt").open("w") as errors:
            with owned([Path(args.binary).resolve()], stdout=output, stderr=errors, on_failure=failure) as process:
                app = process
                observation["owned_pid"] = app.pid
                trace.emit("launched", owned_pid=app.pid, binary=args.binary)
                (destination / "application.pid").write_text(str(app.pid))
                (destination / "image.json").write_text(json.dumps({
                    **selected,
                    "binary": str(Path(args.binary).resolve()),
                    "sha256": hashlib.sha256(Path(args.binary).read_bytes()).hexdigest(),
                    "allocation_fault": args.expect_allocation_failure,
                    "build": "service-diagnostic" if getattr(args, "service_diagnostic", False) else "production",
                }, indent=2))
                # Forced collections during synchronous module/scene setup can
                # take tens of seconds before the first ready trace exists.
                observe(lambda: seen("ready"), "application ready", seconds=60)
                ready = lifecycle.require_ready_contract(events(), app.pid, selected)
                if getattr(args, "selection", False):
                    from selection import exercise
                    exercise(destination, app, events, observe, accessible, key, click, inputs, trace,
                             popup_mapped=popup_mapped, click_popup=click_popup, drag_scrollbar=drag_scrollbar,
                             backend=args.backend, scale=args.scale,
                             overflow_seconds=selected["deadlines_seconds"]["overflow"],
                             overflow_snapshot_seconds=selected["deadlines_seconds"]["overflow_snapshot"])
                    return
                if timing:
                    # Hard cumulative driver cap, independent of a busy JS
                    # event loop's delivery of the real application watchdog.
                    timing.driver_budget_armed = time.monotonic()
                    signal.setitimer(signal.ITIMER_REAL, 240)
                observe(lambda: any(observed_surface(e, args.backend) for e in events()), "initial mapped " + args.backend + " surface")
                first = next(e for e in events() if observed_surface(e, args.backend))
                original_wid = x11_parent(app.pid, run) if args.backend == "x11" else None
                screenshot("initial")
                fixture = json.loads((ROOT / "tests/fixtures/gui/desktop-layout.json").read_text())
                converted = {}
                for name, expected in fixture["logical"].items():
                    actual = [first["bounds"][name][k] for k in ["x", "y", "width", "height"]]
                    assert actual == expected, (name, actual, expected)
                    converted[name] = [v * first["scaleFactor"] for v in actual]
                    assert converted[name] == fixture["device"][str(args.scale)][name], "measured scale conversion"
                (destination / "layout.json").write_text(json.dumps({"observed": first, "device": converted}, indent=2))
                # The live stdout producer republishes accessible peers every 100 ms.
                # Suspend that child only for the initial tree and geometry reads.
                with stable_allocation_tree(app, ready):
                    frame = accessible("Nona desktop acceptance", "frame")
                    write_initial_snapshot(destination / "accessibility.json", frame, pyatspi.WINDOW_COORDS,
                                           pid=app.pid, errors=accessibility_errors, trace=trace)
                    native = observe(lambda: next((e for e in events() if e["type"] == "control-allocation"), None),
                                     "native control border and viewport queries")
                    (destination / "control-native.json").write_text(json.dumps(native, indent=2))
                    raw = {}
                    try:
                        for name, role, logical in [("Service name", "text", "input"), ("Run service", "push button", "run")]:
                            control = accessible(name, role)
                            raw[logical] = component_receipt(control, pyatspi.WINDOW_COORDS, pid=app.pid)
                    finally:
                        (destination / "control-atspi.json").write_text(json.dumps(raw, indent=2))
                    snapshot = json.loads((destination / "accessibility.json").read_text())
                    if args.expect_allocation_failure:
                        rejected = validate_allocation_negative(native, raw, snapshot["tree"][0], fixture, first, args.expect_allocation_failure)
                        (destination / "REJECTED.json").write_text(json.dumps(rejected, indent=2))
                        return
                allocations = validate_control_allocations(native, raw, snapshot["tree"][0], fixture, first)
                (destination / "control-allocations.json").write_text(json.dumps(allocations, indent=2))
                snapshot_seq = events()[-1]["seq"]
                observe(lambda: any(e["type"] == "stdout" and e["seq"] > snapshot_seq for e in events()),
                        "resumed stdout before physical input")
                click("Run service", "push button")
                observe(lambda: seen("pointerdown", name="Run service") and seen("state", actions=1), "Run service physical pointer activation")
                focus("Run service", "push button")
                click("Service name", "text")
                # A pointer receipt is not evidence that GtkText owns keyboard
                # input yet. Require live AT-SPI state and application delivery.
                focus("Service name", "text")
                entry = accessible("Service name", "text")
                entry_reference = reference(entry)
                key("Tab")
                focus("Run service", "push button")
                key("Return"); observe(lambda: seen("state", actions=2), "Return activation")
                key("space"); observe(lambda: seen("state", actions=3), "Space activation")
                key("shift", "Tab")
                focus("Service name", "text")
                # Native IM composition commit, with real redraws during preedit.
                committed = sum(e["type"] == "input" for e in events())
                end_after = events()[-1]["seq"]
                prepare_append("gateway", text, key, lambda: observe(
                    lambda: any(e["type"] == "keydown" and e.get("name") == "Service name"
                                and e.get("keyval") == 65367 and e["seq"] > end_after for e in events()),
                    "physical End delivered to Service name"))
                assert sum(e["type"] == "input" for e in events()) == committed, "End changed committed input"
                key("ctrl", "shift", "u")
                for name in ["1", "f", "4", "0", "8"]: key(name)
                before = sum(e["type"] == "stdout" for e in events())
                observe(lambda: sum(e["type"] == "stdout" for e in events()) > before, "stdout redraw during U+1F408 preedit")
                text("gateway", "U+1F408 preedit preserves committed text", caret=7, selections=[])
                assert sum(e["type"] == "input" for e in events()) == committed, "preedit leaked into committed input"
                assert not seen("input", text="gateway🐈")
                commit_after = events()[-1]["seq"] if getattr(args, "service_diagnostic", False) else None
                key("Return"); observe(lambda: seen("input", text="gateway🐈"), "U+1F408 composition commit", after_seq=commit_after)
                text("gateway🐈", "U+1F408 committed text", caret=8, selections=[])
                assert sum(e["type"] == "input" for e in events()) == committed + 1, "unexpected composition input"
                committed = sum(e["type"] == "input" for e in events())
                key("ctrl", "shift", "u"); key("1")
                before = sum(e["type"] == "stdout" for e in events())
                observe(lambda: sum(e["type"] == "stdout" for e in events()) > before, "stdout redraw during cancelled preedit")
                text("gateway🐈", "cancelled preedit preserves committed text", caret=8, selections=[])
                assert sum(e["type"] == "input" for e in events()) == committed, "preedit leaked before Escape"
                key("Escape")
                text("gateway🐈", "after Escape before ordinary insertion", caret=8, selections=[])
                assert sum(e["type"] == "input" for e in events()) == committed, "Escape changed committed input"
                key("x")
                observe(lambda: seen("input", text="gateway🐈x"), "ordinary insertion after composition cancellation")
                text("gateway🐈x", "ordinary insertion after Escape", caret=9, selections=[])
                assert sum(e["type"] == "input" for e in events()) == committed + 1, "cancelled preedit affected later editing"
                # Separate replacement case: genuine selected text IS deleted
                # at preedit-start. Do not confuse that input edit with a leak.
                committed = sum(e["type"] == "input" for e in events())
                observation["replacement_setup"] = prepare_suffix_replacement(
                    "gateway🐈x", text, key, events, observe, pid=app.pid)
                assert sum(e["type"] == "input" for e in events()) == committed, "selection changed committed input"
                key("ctrl", "shift", "u"); key("7"); key("8")
                observe(lambda: sum(e["type"] == "input" for e in events()) == committed + 1,
                        "selected suffix deleted by native preedit")
                before = sum(e["type"] == "stdout" for e in events())
                observe(lambda: sum(e["type"] == "stdout" for e in events()) > before, "stdout redraw during selected replacement preedit")
                text("gateway🐈", "selected suffix deleted during preedit", caret=8, selections=[])
                assert [e for e in events() if e["type"] == "input"][-1]["text"] == "gateway🐈"
                assert sum(e["type"] == "input" for e in events()) == committed + 1, "selected preedit leaked hex text"
                key("Return")
                observe(lambda: sum(e["type"] == "input" for e in events()) == committed + 2,
                        "selected suffix replacement committed")
                text("gateway🐈x", "selected suffix replacement commit", caret=9, selections=[])
                assert [e for e in events() if e["type"] == "input"][-1]["text"] == "gateway🐈x"
                click("Scroll log"); observe(lambda: seen("scroll", offset=104), "scroll offset 104")
                resize_after = events()[-1]["seq"] if getattr(args, "service_diagnostic", False) else None
                key("ctrl", "r")
                # At scale 2, forced GC can finish the resize surface before
                # publishing the scene's resize event. Keep the overall
                # canonical application deadline and allow this one witness
                # a little more time to arrive.
                resize_seconds = 12 if selected["mode"] == "forced-canonical" else 8
                observe(lambda: seen("resize", width=820, height=700), "resize to 820x700",
                        seconds=resize_seconds, after_seq=resize_after)
                screenshot("services")
                before_settings = events()[-1]["seq"]
                key("ctrl", "s")
                delivered = observe(lambda: next((e for e in events() if e["type"] == "shortcut"
                                                 and e["seq"] > before_settings), None), "consumed Control+s shortcut")
                # A delivered shortcut can run a larger scene replacement
                # under forced GC. The canonical application cap still applies.
                settings_seconds = 24 if selected["mode"] == "forced-canonical" else 8
                observe(lambda: any(e["type"] == "screen" and e.get("screen") == "settings"
                                    and e["seq"] > delivered["seq"] for e in events()),
                        "settings page after Control+s", seconds=settings_seconds)
                assert accessible("Start automatically").getRoleName() == "check box"
                click("Start automatically"); observe(lambda: seen("toggle-state", checked=True), "checked Start automatically toggle")
                screenshot("settings")
                for request in range(1, 5):
                    # The reopened forced-GC Wayland window publishes a cold
                    # AT-SPI tree incrementally, after proving mapped progress.
                    # Keep individual RPC and application deadlines intact.
                    if request == 4 and args.backend == "wayland" and selected["mode"] == "forced-canonical":
                        click("Choose folder", "push button", lookup_seconds=16, chooser_request=request)
                    else:
                        click("Choose folder", chooser_request=request)
                    observe(lambda: seen("chooser-open", request=request), "chooser request " + str(request))
                    observe(lambda: seen("chooser-progress", request=request, progress=True), "modal timer/Promise/stdout progress " + str(request))
                    if request < 3:
                        action("Select" if request == 1 else "Cancel")
                    elif request == 3:
                        validate_input(accessible("Nona workspace", "dialog"))
                        # Reconstructing the full window can take longer under forced GC.
                        reopen_seconds = 16 if selected["mode"] == "forced-canonical" else 8
                        close_pending_parent(args.backend, original_wid, app.pid, events, observe,
                                             run, weston, inputs, action, reopen_seconds=reopen_seconds)
                        screenshot("reopened")
                    # Request four disposes its parent with chooser/stdout/timer work pending.
                    observe(lambda: seen("chooser-result", request=request), "chooser result " + str(request))
                    observe(lambda: seen("chooser-after", request=request, progress=True), "progress after chooser " + str(request))
                    if request == 1:
                        result = next(e for e in events() if e["type"] == "chooser-result" and e["request"] == 1)
                        lifecycle.require_first_selected_folder(result, destination)
                    if request == 2 and args.live_scale:
                        before = events()
                        first = next(e for e in reversed(before) if observed_surface(e, "wayland"))
                        assert first["scaleFactor"] == 1, "live scale must start at measured scale 1"
                        requested_at = time.monotonic_ns() // 1000
                        reply = weston("scale 2")
                        membership = json.loads(reply.removeprefix("ok "))
                        assert membership["scale"] == 2 and membership["output"] == "nona-scale-2" \
                            and membership["mask"] == 1 << membership["output_id"], reply
                        receipt = dict(scale_request=2, surface=first["surface"], session=first["session"],
                                       after_seq=before[-1]["seq"], monotonic_us=requested_at, compositor_reply=reply)
                        inputs.append(receipt)
                        receipt["presentation"] = observe(lambda: live_scale_transition(events(), first, before[-1]["seq"]),
                                                          "presented same-surface scale transition to 2")
                        screenshot("live-scale-2")
                assert app.wait(timeout=5) == 0, "abnormal application exit"
                result = validate(events(), args.backend, args.scale, args.live_scale, captures=captures)
                assert len(list(destination.glob("*.png"))) >= 2
                assert any(i.get("transport") == ("weston-seat" if args.backend == "wayland" else "XTest")
                           and "pointer" in i for i in inputs)
                if not args.lifecycle_diagnostic:
                    (destination / ("DIAGNOSTIC.json" if getattr(args, "service_diagnostic", False) else "PASS.json")).write_text(json.dumps(result, indent=2))
                if timing: timing.cleanup_started = time.monotonic()
    except BaseException as error:
        # owned() still cleans up if its callback fails; service_capture can also
        # fail while decoding/writing. Neither may replace the original error.
        if failure_error is None: failure_error = error
        if failure_error is not error:
            raise failure_error from None
        raise
    finally:
        pending = [("observations.json", observation), ("input.json", inputs), ("captures.json", captures)]
        if timing:
            signal.setitimer(signal.ITIMER_REAL, 0)
            timing.driver_budget_disarmed = time.monotonic()
            timing.ended = time.monotonic()
            pending += [("diagnostic-timing.json", dict(observations=timing.records,
                lifetime=timing.lifetime(), first_exceedance=timing.first_exceedance())),
                ("application-exit.json", app.returncode if app else None)]
        observation["accessibility_errors"] = accessibility_errors
        for name, value in pending:
            try:
                (destination / name).write_text(json.dumps(value, ensure_ascii=False, indent=2))
            except BaseException:
                if failure_error is None: raise
        if failure_error is not None:
            try: lifecycle.confirm_driver_cleanup(destination, failure_error)
            except Exception: pass  # missing positive proof cannot admit a followup


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["launch", "drive"])
    parser.add_argument("--backend", choices=["x11", "wayland"], required=True)
    parser.add_argument("--scale", type=int, choices=[1, 2], required=True)
    parser.add_argument("--binary", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--module", default="work/gui-evidence/weston-input.so")
    parser.add_argument("--live-scale", action="store_true")
    parser.add_argument("--interaction", action="store_true", help="Synthetic scene interaction/AT-SPI fixture")
    parser.add_argument("--allocation-negatives", action="store_true")
    parser.add_argument("--text-layout", action="store_true")
    parser.add_argument("--text-layout-only", action="store_true")
    parser.add_argument("--scroll-acceptance", action="store_true")
    parser.add_argument("--selection", action="store_true")
    parser.add_argument("--service-diagnostic", action="store_true")
    parser.add_argument("--lifecycle-diagnostic", action="store_true")
    parser.add_argument("--canonical-output")
    parser.add_argument("--expect-allocation-failure", choices=["input-move", "input-shrink", "run-move", "run-shrink"])
    args = parser.parse_args()
    if args.text_layout_only and (args.mode != "launch" or args.expect_allocation_failure or args.allocation_negatives
                                  or args.live_scale or args.interaction or args.scroll_acceptance
                                  or args.service_diagnostic or args.lifecycle_diagnostic):
        parser.error("--text-layout-only requires a standalone launch")
    if args.lifecycle_diagnostic:
        assert args.canonical_output, "diagnostic requires canonical deadline evidence"
        lifecycle.check_invocation(args, os.environ)
    else:
        assert not args.canonical_output, "canonical run cannot consume diagnostic options"
    # Derive modes from this invocation and its bound compiler metadata. Never
    # trust inherited switches, including a direct driver invocation.
    environment = lifecycle.run_environment(args, os.environ)
    for key in lifecycle.MODE_TOKENS: os.environ.pop(key, None)
    os.environ.update(environment)
    assert not args.service_diagnostic or not (args.allocation_negatives or args.expect_allocation_failure), "diagnostics and allocation negatives need separate runs"
    os.umask(0o077)
    # Adopt and reap descendants if an app/driver dies before waiting its child.
    # This affects only this disposable Linux test process and its descendants.
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(36, 1, 0, 0, 0) != 0:  # PR_SET_CHILD_SUBREAPER
        raise OSError(ctypes.get_errno(), "cannot enable desktop test subreaper")
    def terminated(*_): raise TimeoutError("desktop driver terminated")
    signal.signal(signal.SIGTERM, terminated)
    if args.lifecycle_diagnostic and args.mode == "drive":
        def cumulative_deadline(*_): raise TimeoutError("diagnostic cumulative 240s deadline after readiness")
        signal.signal(signal.SIGALRM, cumulative_deadline)
    completed = False
    launch_error = None
    try:
        if args.mode == "drive" and args.scroll_acceptance:
            from scroll_desktop import drive as drive_scroll
            drive_scroll(args)
        else:
            (launch if args.mode == "launch" else drive)(args)
        completed = True
    except BaseException as error:
        launch_error = repr(error)
        try:
            if (args.mode == "launch" and isinstance(error, lifecycle.CanonicalApplicationDeadline)
                    and not getattr(error, "desktop_cleanup_failed", False)):
                lifecycle.confirm_deadline(Path(args.output))
            Path(args.output).mkdir(parents=True, exist_ok=True)
            Path(args.output, "FAIL.txt").write_text(traceback.format_exc())
        except BaseException:
            pass  # failure reporting must preserve the exception/exit status
        raise
    finally:
        if args.lifecycle_diagnostic and args.mode == "launch" and Path(args.output).exists():
            try:
                result = lifecycle.write_receipt(Path(args.output), launch_error)
                if completed:
                    assert result["status"] == "completed", "failed lifecycle diagnostic; see LIFECYCLE-DIAGNOSTIC.json"
            except Exception:
                if completed: raise  # preserve an existing failed launch result


if __name__ == "__main__": main()
