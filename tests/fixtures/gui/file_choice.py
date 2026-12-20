"""Real GTK single-file acceptance on private X11/Wayland desktops.

The host chooser is pinned for this fixture. No accessibility DoAction or
selection handler is invoked: AT-SPI observes, XTest/Weston seat sends input.
Pending-owner close uses stdin EOF to request application-owned Window.close().
Portals are host-dependent and remain a documented capability limit.
"""
import base64
import hashlib
import json
import os
import subprocess
import time
from types import SimpleNamespace

from desktop import owned, run, weston
from window_metadata import await_value, main, named_weston
from desktop_accessibility import desktop, find, focused, budget, x11_point, x11_click, validate_input
from file_choice_receipts import SCENARIOS, validate


def focus_x11_chooser(wid, pid, title):
    def query(*args):
        return run(["xdotool", *args], capture_output=True, text=True, timeout=2).stdout.strip()

    def modal_focus():
        try:
            active = query("getactivewindow")
            if active != wid:
                return None
            focus = query("getwindowfocus")
        except subprocess.CalledProcessError:
            return None  # Openbox has not assigned focus yet.
        if active == focus == wid:
            return dict(wm_active=int(active), focus=int(focus), raw_focus=int(query("getwindowfocus", "-f")))
        return None

    observed = await_value(modal_focus, "WM activation and focus of the chooser", 8)
    assert query("getwindowpid", wid) == str(pid) and query("getwindowname", wid) == title, "X11 chooser identity changed"
    # Openbox activation may focus GTK's WM_TAKE_FOCUS proxy. x11_click
    # requires raw client focus, so set it only after observing modal focus.
    if observed["raw_focus"] != int(wid):
        run(["xdotool", "windowfocus", "--sync", wid], timeout=3)
    return observed


def find_chooser_filter(root, pid, scope):
    # Hosted GTK exposes the selected Images label. The chooser template
    # also declares Filter. Either name must identify a live scoped combo box.
    for label in ("Images", "Filter"):
        with budget(4):
            node = find(root, label, "combo box", pid=pid, within=scope)
        if node is not None:
            return label, node
    return None


def select_chooser_filter(root, pid, scope, wanted, click_target, key, showing_state):
    label, node = await_value(lambda: find_chooser_filter(root, pid, scope), "native chooser filter")
    click_target(label, node)
    def option():
        with budget(4):
            return find(root, wanted, pid=pid, within=scope, required_state=showing_state)
    # A seat acknowledgement only confirms input delivery to Weston. GTK must
    # map its popup before navigation; do not race it with a burst of keys.
    await_value(option, "mapped filter option " + wanted)
    if wanted == "Models":
        key("Home"); key("Down")
    else:
        assert wanted == "Text MIME"
        key("End")
    key("Return")
    def selected():
        with budget(4):
            return find(root, wanted, "combo box", pid=pid, within=scope)
    # Record an observed selection, rather than the filter we asked GTK for.
    await_value(selected, "selected chooser filter " + wanted)
    return wanted


def drive(binary, destination, backend, scenario):
    import pyatspi
    binary = binary.with_name("file-choice")
    directory = destination / "files"; directory.mkdir(exist_ok=True)
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=")
    for name in ["match.png", "猫 café.png"]: (directory / name).write_bytes(png)
    (directory / "model.gguf").write_text("model\n")
    (directory / "note.txt").write_text("note\n")
    title, chooser = "Nona file choice", "Nona media or model"
    assert os.environ.get("NONA_GUI_EXPECT_GC") in ["off", "on"], "explicit compiler GC row required"
    path = destination / (scenario + ".jsonl")
    expected = {"matching":"match.png", "unicode":"猫 café.png", "switch":"model.gguf", "mime":"note.txt", "reopen":"match.png"}.get(scenario)
    receipt = dict(scenario=scenario, backend=backend, scale=int(os.environ["GDK_SCALE"]),
                   compiler=json.loads((binary.parent / "compiler.json").read_text()),
                   commit=run(["git","rev-parse","HEAD"],capture_output=True,text=True).stdout.strip(),
                   binary_sha256=hashlib.sha256(binary.read_bytes()).hexdigest(), inputs=[], visible=[], hidden=[],
                   expected_gc=os.environ["NONA_GUI_EXPECT_GC"] == "on",
                   absence=[], fallback_focus=None, filter_switch=None, restored_focus=None, expected_path=str(directory / expected) if expected else None)
    root = desktop(pyatspi)
    def events():
        data = path.read_text(); assert len(data) < 65536, "event flood"
        result = []
        for line in data.splitlines():
            try: result.append(json.loads(line))
            except json.JSONDecodeError: pass
        return result
    def seen(kind, request=None):
        return next((e for e in events() if e["type"] == kind and (request is None or e.get("request") == request)), None)
    def lookup(name, role=None):
        with budget(8): return find(root, name, role, pid=app.pid)
    def key(name):
        receipt["inputs"].append(dict(key=name, transport="XTest" if backend=="x11" else "weston-seat"))
        if backend == "x11": run(["xdotool","key","--clearmodifiers",name])
        else:
            codes = {"Tab":15,"space":57,"Escape":1,"Return":28,"Down":108,"Home":102,"End":107}
            if name == "ctrl+d":
                weston("key 29 1"); weston("key 32 1"); weston("key 32 0"); weston("key 29 0")
            else: weston("key %d 1" % codes[name]); weston("key %d 0" % codes[name])
    def click(name, role=None):
        node = await_value(lambda: lookup(name, role), "native " + name)
        click_target(name, node)
    def click_target(name, node):
        bounds = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
        x, y = bounds.x + bounds.width/2, bounds.y + bounds.height/2
        assert bounds.width > 0 and bounds.height > 0
        entry = dict(click=name, bounds=[bounds.x,bounds.y,bounds.width,bounds.height])
        receipt["inputs"].append(entry)
        if backend == "x11":
            wid = await_value(lambda: xid(chooser), "chooser X11 client")
            frame_node = await_value(lambda: lookup(chooser,"dialog"), "owned chooser dialog")
            entry["modal_focus"] = focus_x11_chooser(wid, app.pid, chooser)
            frame = frame_node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
            geometry = dict(line.split("=",1) for line in run(["xdotool","getwindowgeometry","--shell",wid],capture_output=True,text=True).stdout.splitlines())
            point = x11_point(bounds,frame,SimpleNamespace(width=int(geometry["WIDTH"]),height=int(geometry["HEIGHT"])))
            validate_input(frame_node,node)
            entry["pointer"] = x11_click(wid,point,geometry,run,pid=app.pid,title=chooser)
        else:
            validate_input(node)
            weston("move-title %f %f %s" % (x,y,chooser)); weston("button 272 1"); weston("button 272 0")
    def xid(caption):
        value = subprocess.run(["xdotool","search","--onlyvisible","--all","--pid",str(app.pid),"--name","^"+caption+"$"],capture_output=True,text=True,timeout=3)
        return value.stdout.splitlines()[0] if value.returncode == 0 else None
    def focus_owner():
        if backend == "x11":
            owner = await_value(lambda: xid(title), "mapped owner")
            run(["xdotool", "windowactivate", "--sync", owner])
            return owner
        return await_value(lambda: named_weston("focus-title " + title), "mapped owner")

    def activate_invoker():
        for _ in range(4):
            with budget(1):
                selected = focused(root,"Choose file","push button",pyatspi.STATE_FOCUSED,pid=app.pid)
            if selected:
                key("space")
                return
            key("Tab")
        raise AssertionError("live invoking focus")

    def close_owner():
        if backend == "x11": run(["wmctrl","-ic",hex(int(await_value(lambda:xid(title),"owner window")))])
        else: weston("close-title " + title)
    def observe_files(visible, hidden, *, seconds=15):
        # Require an observed matching row before testing absence, so a missing
        # dialog/empty traversal cannot prove a filter rejected every file.
        for name in visible:
            await_value(lambda: lookup(name), "visible file " + name, seconds=seconds)
        time.sleep(0.15)
        class Observation:
            def tree(self, value): self.value = value
        for name in hidden:
            trace = Observation()
            with budget(8): node = find(root, name, pid=app.pid, trace=trace)
            observation = dict(trace.value, name=name)
            receipt["absence"].append(observation)
            assert node is None and observation["status"] == "target-absent" and not observation["errors"], "incomplete absence observation"
        receipt["visible"].append(visible); receipt["hidden"].append(hidden)
    with path.open("w") as stdout, (destination/(scenario+".stderr.txt")).open("w") as stderr, \
         owned([binary,scenario,directory],stdin=subprocess.PIPE if scenario == "owner-close" else subprocess.DEVNULL,stdout=stdout,stderr=stderr) as app:
        receipt["pid"] = app.pid
        try:
            ready = await_value(lambda:seen("ready"),"production ELF",35)
            original_owner = focus_owner()
            activate_invoker()
            await_value(lambda:seen("invoked",1),"file request")
            await_value(lambda:seen("progress",1),"concurrent timer Promise and I/O")
            if scenario == "reopen":
                await_value(lambda:seen("result",1),"old cancellation")
                reopened = await_value(lambda:seen("reopened"),"mapped reopened owner")
                assert reopened["pid"] == app.pid and reopened["surface"]["mapped"], "unmapped or foreign reopened owner"
                assert reopened["surface"]["session"] > ready["surface"]["session"], "reopened owner reused a session"
                new_owner = focus_owner()
                assert backend != "x11" or new_owner != original_owner, "reopened owner reused an X11 window"
                activate_invoker()
                await_value(lambda:seen("invoked",2),"new session chooser")
                await_value(lambda:seen("progress",2),"new session progress")
            if scenario == "detached":
                await_value(lambda:seen("invoker-detached"),"detached invoker")
            if scenario in ["matching","unicode","switch","mime"]:
                observe_files(["match.png","猫 café.png"],["model.gguf","note.txt"])
            if scenario in ["switch","mime"]:
                dialog = await_value(lambda: lookup(chooser, "dialog"), "owned chooser dialog")
                scope = (dialog, chooser, "dialog")
                receipt["filter_switch"] = select_chooser_filter(
                    root, app.pid, scope, "Models" if scenario=="switch" else "Text MIME",
                    click_target, key, pyatspi.STATE_SHOWING)
                # GTK can expose the new combo label before its filtered
                # directory model finishes refreshing. Keep both visibility
                # and absence assertions, with a bounded wait for this switch.
                observe_files(["model.gguf"] if scenario=="switch" else ["model.gguf","note.txt"],
                              ["match.png","猫 café.png"], seconds=30)
            if expected:
                click(expected); click("Open","push button")
            elif scenario == "owner-close":
                await_value(lambda:lookup(chooser,"dialog"),"native chooser before application close")
                receipt["inputs"].append(dict(lifecycle="Window.close",transport="stdin-eof"))
                app.stdin.close()
            elif scenario not in ["owner-dispose","cancel-request"]:
                key("ctrl+d"); key("Escape")
            await_value(lambda:seen("result",2 if scenario=="reopen" else 1),"file result")
            if scenario not in ["owner-close","owner-dispose"]:
                if scenario != "detached":
                    await_value(lambda:focused(root,"Choose file","push button",pyatspi.STATE_FOCUSED,pid=app.pid),"restored live invoker")
                    receipt["restored_focus"]="Choose file"
                else:
                    def fallback_unfocused():
                        node = lookup("Background","push button")
                        if node is None:
                            return False
                        with budget(2):
                            validate_input(node)
                            state = node.getState()
                        receipt["fallback_focus"] = dict(name="Background",pid=app.pid,focused=state.contains(pyatspi.STATE_FOCUSED))
                        return not receipt["fallback_focus"]["focused"]
                    await_value(fallback_unfocused,"live fallback without another focused action",8)
                close_owner()
            receipt["exit_code"] = app.wait(timeout=15)
        finally:
            if app.stdin and not app.stdin.closed: app.stdin.close()
            receipt["events"] = events()
            (destination/(scenario+"-receipt.json")).write_text(json.dumps(receipt,indent=2))
    validate(receipt)


if __name__ == "__main__": main(driver=drive, fixtures=SCENARIOS)
