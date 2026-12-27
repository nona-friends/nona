"""Real pointer/key/AT-SPI acceptance; launched by desktop.py on its private display.

No accessibility action, application handler invocation or fabricated input is
accepted as physical interaction. Every failure preserves raw receipts.
"""
import argparse
import json
import os
from pathlib import Path
import signal
import time
import traceback
from types import SimpleNamespace

import pyatspi
from desktop import run, weston, physical_keys, owned
from desktop_accessibility import Trace, desktop, find, assert_text, write_snapshot, x11_point, x11_click, budget, wait as desktop_wait
from desktop_receipts import observed_surface, live_scale_transition
from interaction_receipts import assert_released_drag, captured_drag, cancelled, scroll_receipt


def observe(app, check, description, seconds=12):
    # Dispatch AT-SPI registration/cache/removal signals and share the outer
    # observation's RPC deadline instead of polling a stale client registry.
    return desktop_wait(check, description=description, seconds=seconds, process=app)


def wait_for_reopen(wait, seen, after, *, forced_gc):
    started = wait(lambda: seen("reopen-start", after=after), "reopen shortcut delivery")
    # The physical key keeps the ordinary input deadline. Rebuilding a fresh
    # Pango/GTK scene under forced GC can outlast that deadline.
    return wait(lambda: seen("reopened", after=started["seq"]), "reopened",
                seconds=30 if forced_gc else 12)


def named_peer_absent(root, name, *, pid, trace):
    # find() also returns None for incomplete discovery. Keep polling within
    # the existing wait until the owned tree proves this peer is gone.
    node = find(root, name, pid=pid, trace=trace)
    observation = trace.last_tree
    return (node is None and observation is not None and observation["owned_pid"] == pid
            and observation["target"] == name and observation["status"] == "target-absent"
            and not observation["errors"])


def scroll_clip(scroll_y, app, events, key, clipped_peers, receipts, *, forced_gc):
    description = f"scroll clip {scroll_y}"
    step = dict(type="clip-scroll", scrollY=scroll_y, pid=app.pid, forced_gc=forced_gc)
    receipts.append(step)

    def require_live():
        status = app.poll()
        if status is not None:
            raise AssertionError(f"owned process exited during {description} {stage}: {status}")

    def receive(deadline, start_seq=None):
        def check():
            return scroll_receipt(events()[offset:], after=after, pid=app.pid,
                                  scroll_y=scroll_y, start_seq=start_seq)

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError(f"deadline awaiting {description} {stage}")
        event = observe(app, check, f"{description} {stage}", seconds=remaining)
        # The shared wait can return a truthy predicate before polling the app.
        # Charge the entire read, dispatch and liveness check to this stage.
        require_live()
        now = time.monotonic()
        if now >= deadline:
            raise TimeoutError(f"late {description} {stage}")
        return event, now

    stage = "delivery"
    try:
        before = events()
        offset, after = len(before), before[-1]["seq"]
        step["after_seq"] = after
        require_live()
        sent = time.monotonic()
        step["input_monotonic_ms"] = round(sent * 1000)
        key("ctrl", "7")
        start, delivered = receive(sent + 12)
        step.update(start_seq=start["seq"], delivery_ms=round((delivered - sent) * 1000))

        stage = "completion"
        # The splitter's pointer region rules out scrollScenePacket reuse.
        # Only forced GC gets the reset/reopen scene budget after delivery.
        deadline = delivered + 30 if forced_gc else sent + 12
        completed, finished = receive(deadline, start["seq"])
        step.update(completion_seq=completed["seq"], completion_ms=round((finished - sent) * 1000),
                    update_ms=completed["updateMs"])
        stage = "clipping"
        clipped_peers(scroll_y, "scroll " + str(scroll_y))
        require_live()
        step["clipped"] = True
    except BaseException as error:
        step["failed_stage"] = stage
        try:
            step.update(failed_monotonic_ms=round(time.monotonic() * 1000), error=str(error)[:400])
        except BaseException:
            pass  # Timing and error formatting must preserve the original exception.
        raise


def matching_scene_hover(events, after, point, origin):
    x, y = point[0] - origin["x"], point[1] - origin["y"]
    return next((e for e in events if e["seq"] > after and e["type"] in ("pointerenter", "pointermove")
                 and abs(e["x"] - x) <= 3 and abs(e["y"] - y) <= 3), None)


def scene_extents(node, expected, origin, scale, observations, stage):
    # Query the actual AT-SPI Component allocation, not the scene packet or a
    # requested GTK minimum. WINDOW_COORDS are logical at either device scale.
    b = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    actual = [b.x-origin["x"], b.y-origin["y"], b.width, b.height]
    observations.append(dict(stage=stage, name=node.name, scale=scale,
                             window_extents=[b.x,b.y,b.width,b.height],
                             origin=origin, expected=expected, actual=actual))
    return actual == expected


def pointer_x11(window, point, bounds, action, inputs, *, pid):
    geometry = dict(line.split("=",1) for line in run(["xdotool","getwindowgeometry","--shell",window],capture_output=True,text=True).stdout.splitlines())
    # x11_point maps the centre of a positive logical rectangle. This tiny
    # rectangle preserves the requested point, including fractional centres.
    probe = SimpleNamespace(x=point[0]-.5,y=point[1]-.5,width=1,height=1)
    device = x11_point(probe,bounds,SimpleNamespace(width=int(geometry["WIDTH"]),height=int(geometry["HEIGHT"])))
    run(["xdotool","windowfocus","--sync",window])
    receipt = x11_click(window,device,geometry,run,pid=pid,title="Nona scene interaction",action=action)
    inputs.append(dict(transport="XTest",action=action,point=point,device=device,geometry=geometry,verification=receipt))


def drive(args):
    output = Path(args.output).resolve()
    root = desktop(pyatspi)
    trace = Trace(output / "interaction-accessibility.jsonl")
    inputs, observations, receipts = [], [], []
    failure = None

    def record_failure(_app, error):
        # Keep the first exception even if closing a log or the process fails.
        nonlocal failure
        failure = error
        try:
            (output / "FAIL.txt").write_text(traceback.format_exc())
        except BaseException:
            pass

    try:
        with (
            (output / "application.stdout.txt").open("w") as stdout,
            (output / "application.stderr.txt").open("w") as stderr,
            owned([Path(args.binary).resolve()], stdout=stdout, stderr=stderr, on_failure=record_failure) as app,
        ):
            (output / "application.pid").write_text(str(app.pid))

            def events():
                result = []
                for line in (output / "application.stdout.txt").read_text().splitlines():
                    try: result.append(json.loads(line))
                    except ValueError: pass
                return result

            def wait(check, description, seconds=12):
                return observe(app, check, description, seconds)

            def seen(kind, *, after=0, **fields):
                return next((e for e in reversed(events()) if e["type"] == kind and e["seq"] > after
                             and all(e.get(k) == v for k,v in fields.items())), None)

            def accessible(name, role=None):
                return wait(lambda: find(root,name,role,pid=app.pid,trace=trace), "AT-SPI " + (name or role))

            def absent(name):
                return named_peer_absent(root, name, pid=app.pid, trace=trace)

            ready = wait(lambda: seen("ready"), "startup", 90)
            assert ready["pid"] == app.pid and ready["deadlineMs"] == args.deadline_ms, "scene application deadline mismatch"
            wait(lambda: any(observed_surface(e,args.backend) and e["scaleFactor"] == args.scale for e in events()), "mapped scale")

            def compositor_geometry():
                try:
                    return weston("geometry")
                except AssertionError as error:
                    if str(error) != "error invalid command or unmapped main surface":
                        raise
                    return None

            if args.backend == "wayland":
                target = weston("target Nona scene interaction")
                geometry = wait(compositor_geometry, "scene compositor view")
                inputs.append(dict(transport="weston-seat", target=target, geometry=geometry,
                                   focus=weston("focus")))

            def wid():
                return run(["xdotool","search","--onlyvisible","--pid",str(app.pid),"--name","Nona scene interaction"],capture_output=True,text=True).stdout.strip().splitlines()[-1]

            def key(*names):
                if args.backend == "x11": run(["xdotool","windowfocus","--sync",wid()])
                physical_keys(args.backend,names,run,weston,inputs)

            def reset(after, description):
                def after_event(kind, seq):
                    event = seen(kind)
                    return event if event is not None and event["seq"] > seq else None
                key("ctrl", "4")
                started = wait(lambda: after_event("reset-start", after), description + " start")
                completed = wait(lambda: after_event("reset", started["seq"]), description,
                                 seconds=30 if args.forced_gc else 12)
                prior_frame = completed["priorFrame"]
                if prior_frame is not None:
                    wait(lambda: any(observed_surface(e, "wayland") and e["seq"] > completed["seq"]
                                     and e["frame"] > prior_frame for e in events()),
                         description + " presented scene")

            def pointer(point, action="move", *, splitter=False):
                frame = accessible("Nona scene interaction", "frame")
                bounds = frame.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                if args.backend == "wayland":
                    wait(compositor_geometry, "scene compositor pointer target")
                    before = events()[-1]["seq"]
                    replies = [weston("move %f %f" % tuple(point))]
                    inputs.append(dict(transport="weston-seat",action=action,point=point,replies=replies))
                    if splitter:
                        # The remapped view can be repositioned by Weston. Prove
                        # that GTK and the scene received the new physical hover
                        # before pressing, and preserve the actual seat routing.
                        replies.append(weston("pointer-state"))
                        surface = wait(measured_surface, "mapped splitter canvas")
                        wait(lambda: matching_scene_hover(events(), before, point, surface["origin"]),
                             "physical hover over splitter")
                    if action != "move": replies.append(weston("button 272 %d" % (action == "down")))
                else:
                    pointer_x11(wid(),point,bounds,action,inputs,pid=app.pid)

            def click(name):
                node = accessible(name)
                assert node.getState().contains(pyatspi.STATE_SHOWING), name
                b = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                point = [b.x+b.width/2,b.y+b.height/2]
                pointer(point,"down"); pointer(point,"up")

            def snapshot(stage):
                return write_snapshot(output/(stage+".json"),accessible("Nona scene interaction","frame"),pyatspi.WINDOW_COORDS,pid=app.pid,trace=trace)

            def passive(name, role, text=None, selected=None):
                node = accessible(name,role)
                state = node.getState()
                subject = name or role
                assert not state.contains(pyatspi.STATE_FOCUSABLE), subject + " added a Tab stop"
                if text is not None: assert_text(node,text,observations,subject)
                if selected is not None:
                    assert state.contains(pyatspi.STATE_SELECTABLE), name
                    assert state.contains(pyatspi.STATE_SELECTED) == selected, name
                observations.append(dict(name=name,role=node.getRoleName(),selected=selected))
                return node

            def measured_surface():
                return next((e for e in reversed(events()) if observed_surface(e, args.backend)
                             and e.get("origin")), None)

            def clipped_peers(scroll_y, stage):
                cases = [("Tiny multiline", [300,20,1,1], "Tiny\n尾 🐈")]
                if scroll_y < 40:
                    cases.append(("Scrolled first", [300,100,64,min(20,40-scroll_y)], "First line\nПривет 🐈\nLast"))
                if scroll_y > 20:
                    cases.append(("Scrolled second", [300,100+max(0,40-scroll_y),64,min(20,scroll_y-20)], "Second line\n第二行\nTail 🐈"))
                for name, expected, text in cases:
                    def matches():
                        surface = measured_surface()
                        node = find(root,name,pid=app.pid)
                        return surface is not None and node is not None and scene_extents(node,expected,surface["origin"],surface["scaleFactor"],observations,stage)
                    wait(matches, "clipped AT-SPI GetExtents " + name)
                    passive(name,"label",text)
                for name, hidden in [("Scrolled first",scroll_y >= 40),("Scrolled second",scroll_y <= 20)]:
                    if hidden: wait(lambda: absent(name), "fully clipped peer removed: " + name)

            def overflowing_peers(stage):
                for name, role, expected, text, selected in [
                    # GTK's GROUP is published as the AT-SPI panel role.
                    ("Overflow group", "panel", [400,160,10,10], None, None),
                    ("Group overflow", "label", [450,160,100,20], "Group overflow", None),
                    ("Overflow listbox", "list box", [380,190,10,10], None, None),
                    ("Option overflow", "option pane", [430,190,100,20], "Option overflow", True),
                ]:
                    def matches():
                        surface = measured_surface()
                        node = find(root,name,role,pid=app.pid)
                        return surface is not None and node is not None and scene_extents(node,expected,surface["origin"],surface["scaleFactor"],observations,stage)
                    wait(matches, "overflowing AT-SPI GetExtents " + name)
                    passive(name,role,text,selected)

            # GTK 4.14 suppresses the accessible name of a status. Its
            # status-bar role and Unicode Text still identify the content.
            passive("","status bar","Ready\nПривет 🐈")
            passive("Pointer panel","label","Pointer panel")
            passive("Synthetic launcher","heading","Synthetic launcher")
            passive("Profile icon","image")
            passive("Local profile","option pane","Local profile",True)
            accessible("Profiles","list box")
            initial = snapshot("initial-accessibility")
            assert sum(n["role"] == "status bar" for n in initial["tree"]) == 1, "duplicate status peer"
            # Exactly one semantic button, including its decorative image/label.
            accessible("Launch application","push button")
            assert len([n for n in initial["tree"] if n["name"] == "Launch application"]) == 1, "duplicate composite announcement"
            clipped_peers(30,"initial clip")
            overflowing_peers("initial overflow")
            for scroll_y in [39,40,0,30]:
                scroll_clip(scroll_y, app, events, key, clipped_peers, receipts, forced_gc=args.forced_gc)

            def drag():
                b = accessible("Panel splitter").queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                start = [b.x+b.width/2,b.y+b.height/2]
                after = events()[-1]["seq"]
                pointer(start,"down",splitter=True)
                wait(lambda: any(e["type"] == "pointerdown" and e["seq"] > after for e in events()),"splitter press")
                destination = [500,start[1]+50]
                pointer(destination)
                wait(lambda: any(e["type"] == "pointermove" and e["seq"] > after and e["x"] > 450 for e in events()),"outside motion")
                pointer(destination,"up")
                origin = next(e["origin"] for e in reversed(events()) if e["type"] == "surface")
                logical = [destination[0]-origin["x"],destination[1]-origin["y"]]
                released = wait(lambda: captured_drag(events(),after,logical),"captured release")
                receipts.append(released)
                after_up = events()[-1]["seq"]
                pointer([50,210])
                # A delivered shortcut fences the preceding physical move.
                reset(after_up, "reset fence")
                assert_released_drag(events(), released)

            drag()
            for number,marker in [("1","shown"),("2","detached"),("3","reopened")]:
                click_node = accessible("Panel splitter").queryComponent().getExtents(pyatspi.WINDOW_COORDS)
                point = [click_node.x+click_node.width/2,click_node.y+click_node.height/2]
                after = events()[-1]["seq"]
                pointer(point,"down",splitter=True)
                down = wait(lambda: next((e for e in events() if e["type"] == "pointerdown" and e["seq"] > after), None), "capture before " + marker)
                # A remapped window can send a fresh hover when the pointer is
                # still over the splitter. Move the held pointer beyond its
                # vertical bounds first, and prove capture follows it there.
                departure = [500, click_node.y + click_node.height + 32]
                origin = next(e["origin"] for e in reversed(events()) if e["type"] == "surface")
                logical = [departure[0]-origin["x"],departure[1]-origin["y"]]
                pointer(departure)
                wait(lambda: any(e["type"] == "pointermove" and e["seq"] > down["seq"] and
                                 abs(e["x"]-logical[0]) <= 3 and abs(e["y"]-logical[1]) <= 3
                                 for e in events()), "captured departure before " + marker)
                key("ctrl",number)
                if marker == "reopened":
                    completed = wait_for_reopen(wait, seen, down["seq"], forced_gc=args.forced_gc)
                elif marker == "detached":
                    started = wait(lambda: seen("detach-start", after=down["seq"]), "detach shortcut delivery")
                    completed = wait(lambda: seen(marker, after=started["seq"]), marker,
                                     seconds=30 if args.forced_gc else 12)
                else:
                    completed = wait(lambda: seen(marker, after=down["seq"]),marker)
                wait(lambda: any(observed_surface(e,args.backend) and e["seq"] > completed["seq"] for e in events()), "mapped after " + marker)
                outside = [530, departure[1] + 20]
                pointer(outside); pointer(outside,"up")
                reset(completed["seq"], "cancellation fence")
                receipts.append(cancelled(events(),after,marker))
                drag()  # cancellation must allow a new physical acquisition

            if args.live_scale:
                baseline = next(e for e in reversed(events()) if observed_surface(e,"wayland"))
                inputs.append(dict(action="scale",reply=weston("scale 2")))
                wait(lambda: any(observed_surface(e,"wayland") and e["seq"] > baseline["seq"] and e["scaleFactor"] == 2 for e in events()),"first scaled presentation")
                # The previous drag already restored the splitter. A new
                # physical drag changes the scene and produces another frame.
                drag()
                receipts.append(wait(lambda: live_scale_transition(events(),baseline,baseline["seq"]),"same-surface live scale 1 -> 2"))
                passive("","status bar","Ready\nПривет 🐈")
                clipped_peers(30,"live scale clip")
                overflowing_peers("live scale overflow")

            click("Launch application")
            wait(lambda: seen("activate",actions=1),"pointer activation")
            passive("","status bar","Launched\n第二行 🐈")
            clipped_peers(30,"updated scene clip")
            overflowing_peers("updated scene overflow")
            passive("Local profile inactive","option pane","Local profile",False)
            key("Return"); wait(lambda: seen("activate",actions=2) and seen("rollback"),"Return and native rollback")
            passive("","status bar","Launched\n第二行 🐈")
            rollback = snapshot("rollback-accessibility")
            assert sum(n["role"] == "status bar" for n in rollback["tree"]) == 1, "failed status candidate leaked"
            key("space"); wait(lambda: seen("activate",actions=3),"Space activation")
            # Other GTK nodes share the status bar's empty name. Its lookup
            # gates the snapshot, which checks the role across the whole frame.
            wait(lambda: find(root, "", "status bar", pid=app.pid, trace=trace) is None
                 and absent("Profiles") and absent("Local profile inactive"), "detached peers removed")
            detached = snapshot("detached-accessibility")
            assert not any(n["role"] == "status bar" or n["name"] in {"Profiles","Local profile inactive"}
                           for n in detached["tree"]), "detached peers remain in live tree"
            click("Profile name")
            for keys,name in [(('Tab',),'button'),(('Tab',),'toggle'),(('shift','Tab'),'button'),(('shift','Tab'),'entry')]:
                after = events()[-1]["seq"]; key(*keys)
                wait(lambda: seen("focus",name=name) and seen("focus",name=name)["seq"] > after,"Tab " + name)
            snapshot("updated-accessibility")
            click("Finish")
            assert app.wait(timeout=8) == 0, "application failed"
            final = events()
            assert len([e for e in final if e["type"] == "activate"]) == 3, "duplicate activation"
            # The final file can veto extra callbacks, never establish delivery.
            for kind in ("clip-scroll-start", "clip-scroll"):
                assert sum(e["type"] == kind for e in final) == 4, "unexpected count of " + kind
            with budget(8): assert find(root,"Nona scene interaction",pid=app.pid) is None, "disposed tree remains"
    except BaseException as error:
        if failure is None:
            record_failure(None, error)
        elif failure is not error:
            raise failure from None
        raise
    finally:
        for name, data in [("input.json", inputs), ("accessibility.json", observations), ("interaction.json", receipts)]:
            try:
                (output/name).write_text(json.dumps(data,ensure_ascii=False,indent=2))
            except BaseException:
                if failure is None: raise
    (output/"PASS.json").write_text(json.dumps(dict(backend=args.backend,scale=args.scale,live_scale=args.live_scale,receipt_count=len(receipts))))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode",choices=["drive"])
    parser.add_argument("--backend",choices=["x11","wayland"],required=True)
    parser.add_argument("--scale",type=int,choices=[1,2],required=True)
    parser.add_argument("--binary",required=True)
    parser.add_argument("--output",required=True)
    parser.add_argument("--live-scale",action="store_true")
    args = parser.parse_args()
    assert os.environ.get("NONA_GUI_ACCEPTANCE") == "1", "requires desktop.py owned display"
    args.deadline_ms = int(os.environ["NONA_GUI_SCENE_DEADLINE_MS"])
    assert args.deadline_ms in (180000, 480000), "unrecognized scene deadline"
    args.forced_gc = args.deadline_ms == 480000
    def timeout(*_): raise TimeoutError("interaction driver deadline")
    signal.signal(signal.SIGTERM,timeout)
    signal.signal(signal.SIGALRM,timeout)
    signal.alarm(args.deadline_ms//1000 + 60)
    drive(args)
