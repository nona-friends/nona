"""Pure acceptance assertions. Environment requests are never desktop evidence."""
import math


def _rect(value, description):
    assert isinstance(value, dict), "missing " + description
    result = [value.get(k) for k in ["x", "y", "width", "height"]]
    assert all(type(v) in [int, float] and math.isfinite(v) for v in result), "nonfinite " + description
    assert result[2] > 0 and result[3] > 0, "empty " + description
    return result


def _content_space(actual, frame, surface):
    content = actual.get("content")
    assert isinstance(content, dict), "missing semantic content queries"
    root = _rect(content.get("root"), "semantic root")
    local = _rect(content.get("rootLocal"), "semantic root allocation")
    canvas = _rect(content.get("canvas"), "render canvas")
    window = _rect(content.get("window"), "real window")
    canvas_window = _rect(content.get("canvasWindow"), "canvas window bounds")
    origin, native = content["origin"], content["surfaceToWindow"]
    assert all(type(p.get(k)) in [int, float] and math.isfinite(p[k])
               for p in [origin, native] for k in ["x", "y"]), "nonfinite native transform"
    assert content.get("scaleFactor") == surface["scaleFactor"], "native widget scale mismatch"
    assert window == frame["window_bounds"], "window/content confusion"
    assert all(type(surface[k]) is int and surface[k] >= window[i+2] + abs(native[axis])
               for i, (k, axis) in enumerate([("width", "x"), ("height", "y")])), "clipped native surface/transform"
    # Production uses ordinary GtkOverlay allocation of its GtkDrawingArea child
    # (no CSS/custom transform). With native identity/parent checks in command 15,
    # these measured local/window axes and allocations establish translation only.
    # A displaced/shrunk canvas must fail; the control cannot supply its own basis.
    # Decorations may consume either axis. No header size is assumed here.
    assert local == [0, 0, *root[2:]], "semantic root local allocation"
    assert canvas == local, "displaced or shrunk render canvas"
    assert canvas_window == root, "canvas/semantic root transform mismatch"
    assert [origin["x"], origin["y"]] == root[:2], "canvas origin mismatch"
    assert root[0] >= 0 and root[1] >= 0 and [root[0]+root[2], root[1]+root[3]] == window[2:], "semantic root/window allocation"
    return content


def _device_edges(rect, scale):
    # Corroboration only: nearest device-pixel boundaries, half ties toward +inf.
    # Use measured far edges, not separately rounded origins and sizes. Exact
    # fixture equality below uses the full translated native floats, never this.
    x, y, width, height = rect
    return [math.floor(edge * scale + 0.5) for edge in [x, y, x+width, y+height]]


CONTROL_IDENTITIES = (("input", "Service name", "text"), ("run", "Run service", "push button"))


def _control_observations(native, raw, frame, fixture, surface, identities=CONTROL_IDENTITIES,
                          title="Nona desktop acceptance"):
    """Compare independently queried GTK borders and clipping viewports.

    AT-SPI WINDOW extents remain raw: GTK 4.14 uses a content origin and a
    border size. They establish live input identity, not the border position.
    No retained application geometry participates in either measurement.
    """
    for field in ["pid", "session", "slot", "surface", "scaleFactor"]:
        assert native.get(field) == surface[field], "foreign native allocation " + field
    assert observed_surface(surface, "wayland" if surface.get("backend") == "GdkWaylandDisplay" else "x11"), "allocation surface is not mapped/presented"
    scale = native["scaleFactor"]
    assert scale in [1, 2], "unmeasured native scale"
    assert frame["role"] == "frame" and frame["name"] == title, "wrong native window"
    assert frame["window_bounds"] == [0, 0, *fixture["contentSize"]], "window allocation"
    result = {}
    content_identity = None
    for key, name, role in identities:
        assert key in native["controls"] and key in raw, "missing actual control " + key
        actual, accessible = native["controls"][key], raw[key]
        assert actual["id"] > 0 and actual["epoch"] > 0, "missing native control identity"
        assert accessible["owned_pid"] == surface["pid"], "foreign accessible PID"
        assert (accessible["live_name"], accessible["live_role"], accessible["validation"]) == (name, role, "live"), "wrong live control"
        current, visited = tuple(accessible["reference"]), set()
        frame_ref = tuple(frame["reference"])
        for edge in accessible["live_ancestry"]:
            assert tuple(edge["child"]) == current and current not in visited, "broken live ancestry"
            visited.add(current)
            current = tuple(edge["parent"])
            assert current[0] == frame_ref[0], "foreign live ancestry"
            if current == frame_ref: break
        assert current == frame_ref, "control outside native window ancestry"
        content = _content_space(actual, frame, surface)
        identity = {k: v for k, v in content.items() if k not in ["border", "viewport"]}
        assert content_identity is None or identity == content_identity, "controls have different content roots"
        content_identity = identity
        observed = {}
        for field in ["border", "viewport"]:
            window_rect = _rect(actual.get(field), field + " window")
            direct = _rect(content.get(field), field + " content")
            # Window bounds are the exact native oracle in this verified ordinary
            # layout. GTK's sibling-canvas query additionally inverts/composes
            # float matrices; its bits need not equal a measured translation.
            rect = [window_rect[0]-content["origin"]["x"], window_rect[1]-content["origin"]["y"], *window_rect[2:]]
            edges, direct_edges = _device_edges(rect, scale), _device_edges(direct, scale)
            assert direct_edges == edges, field + " canvas device edges"
            assert rect[0] >= 0 and rect[1] >= 0 and rect[0]+rect[2] <= content["canvas"]["width"] and rect[1]+rect[3] <= content["canvas"]["height"], field + " outside canvas"
            device = [v * scale for v in rect]
            observed[field], observed[field + "_device"] = rect, device
            observed[field + "_canvas"] = direct
            observed[field + "_device_edges"] = edges
            observed[field + "_canvas_device_edges"] = direct_edges
            observed[field + "_window"] = window_rect
            observed[field + "_window_device"] = [v * scale for v in window_rect]
        result[key] = observed
    assert len({native["controls"][key]["id"] for key, _, _ in identities}) == len(identities), "aliased controls"
    assert len({tuple(raw[key]["reference"]) for key, _, _ in identities}) == len(identities), "aliased accessibles"
    return result


def _assert_control_fixture(observed, fixture, scale):
    for key, actual in observed.items():
        for field in ["border", "viewport"]:
            assert actual[field] == fixture["logical"][key], (key, field, actual[field], fixture["logical"][key])
            assert actual[field + "_device"] == fixture["device"][str(scale)][key], (key, field, "native scale conversion")


def _assert_raw_origins(native, raw):
    for key, actual in native["controls"].items():
        # A second native query checks GTK's specific convention, without
        # subtracting a guessed theme inset or altering any raw measurement.
        origin = actual["contentOrigin"]
        assert raw[key]["window_bounds"] == [math.floor(origin["x"]), math.floor(origin["y"]),
                                            math.ceil(actual["border"]["width"]), math.ceil(actual["border"]["height"])], "AT-SPI/content origin mismatch"


def validate_control_allocations(native, raw, frame, fixture, surface, *, identities=CONTROL_IDENTITIES,
                                 title="Nona desktop acceptance"):
    observed = _control_observations(native, raw, frame, fixture, surface, identities, title)
    _assert_control_fixture(observed, fixture, native["scaleFactor"])
    _assert_raw_origins(native, raw)
    return observed


def validate_allocation_negative(native, raw, frame, fixture, surface, fault):
    """An injected native widget fault must fail the ORIGINAL fixture exactly.

    This supplements the full production run. It can never authorize normal
    acceptance, even if the deliberately corrupted widget has useful input.
    """
    assert fault in ["input-move", "input-shrink", "run-move", "run-shrink"], "unknown native fault"
    key, kind = fault.split("-")
    observed = _control_observations(native, raw, frame, fixture, surface)
    try:
        _assert_control_fixture(observed, fixture, native["scaleFactor"])
    except AssertionError as error:
        assert error.args[0][:2] == (key, "border"), "wrong native rejection: " + str(error)
        rejection = str(error)
    else:
        raise AssertionError("native fault escaped the original fixture")
    for control, actual in observed.items():
        # Check the deliberate native defect without changing the fixture or
        # substituting expected geometry into any measurement.
        for index, (measured, expected) in enumerate(zip(actual["border"], fixture["logical"][control])):
            delta = (1 if kind == "move" else -1) if control == key and index == (0 if kind == "move" else 2) else 0
            assert measured - expected == delta, "wrong actual widget fault"
        assert actual["viewport"] == fixture["logical"][control], "fault moved/shrank viewport"
    _assert_raw_origins(native, raw)
    return {"fault": fault, "original_fixture_rejection": rejection, "observed": observed}


def observed_surface(event, backend):
    return (event["type"] == "surface" and event["mapped"] and event["width"] > 1 and event["height"] > 1
            and (backend == "x11" or (event["complete"] and event["presentationTime"] > 0)))


def reopened_progress(events, closed, reopened, before_seq=float("inf")):
    receipts = {}
    for kind, counter in [("timer", "ticks"), ("promise", "jobs"), ("stdout", "lines")]:
        delivered = next((e for e in events if e["type"] == kind
                          and reopened["seq"] < e["seq"] < before_seq
                          and e["pid"] == closed["pid"] and e["session"] == reopened["session"]
                          and e[counter] > closed[counter]), None)
        if delivered is None: return None
        receipts[kind] = delivered["seq"]
    return receipts


def validate_chooser_lifecycle(events, backend):
    def one(kind, request=None):
        matches = [e for e in events if e["type"] == kind and (request is None or e.get("request") == request)]
        assert len(matches) == 1, "expected one " + kind + " for " + str(request)
        return matches[0]
    closed, reopened, disposed = (one(kind) for kind in ["close", "reopen", "dispose-pending"])
    phases = {}
    for request in range(1, 5):
        opened, modal, result, after = (one(kind, request) for kind in
                                      ["chooser-open", "chooser-progress", "chooser-result", "chooser-after"])
        assert opened["seq"] < modal["seq"] < result["seq"] < after["seq"], "chooser phase order"
        assert (isinstance(result["folder"], str) and result["folder"].startswith("/")) if request == 1 else result["folder"] is None
        for progress, before in [(modal, opened), (after, result)]:
            assert progress["progress"] and all(progress[k] > before[k] for k in ["ticks", "jobs", "lines"]), "chooser progress"
        if request > 1:
            assert phases[request-1][3]["seq"] < opened["seq"], "overlapping chooser requests"
        phases[request] = (opened, modal, result, after)
    opened, modal, result, after = phases[3]
    # Both ordinary desktops respect GTK modality. The controls fixture retains
    # the separate public programmatic close with a pending chooser.
    assert after["seq"] < closed["seq"], "request three requires settled cancellation before native parent close"
    assert opened["session"] == closed["session"] and reopened["session"] == closed["session"] + 1, "close/reopen session mismatch"
    assert closed["seq"] < reopened["seq"] < phases[4][0]["seq"], "close/reopen order"
    for request in range(1, 5):
        expected_session = closed["session"] if request < 4 else reopened["session"]
        assert phases[request][2]["session"] == phases[request][3]["session"] == expected_session, "chooser completion session mismatch"
        assert phases[request][0]["session"] == phases[request][1]["session"] == (
            closed["session"] if request < 4 else reopened["session"]), "chooser parent session mismatch"
    opened4, modal4, result4, _ = phases[4]
    assert modal4["seq"] < disposed["seq"] < result4["seq"], "request four requires a pending parent disposal"
    assert disposed["session"] == reopened["session"], "disposal session mismatch"
    first = next(e for e in events if observed_surface(e, backend))
    # GDK may reuse an address. The native slot/generation pair establishes a
    # new lifetime even then; a late observation of the old session cannot pass.
    mapped = next((e for e in events if observed_surface(e, backend)
                   and reopened["seq"] < e["seq"] < opened4["seq"]
                   and e["pid"] == closed["pid"] and e["session"] == reopened["session"]
                   and (e["slot"], e["session"]) != (first["slot"], first["session"])), None)
    assert mapped, "reopened surface missing before request four"
    assert reopened_progress(events, closed, reopened, opened4["seq"]), "missing reopened background timer/Promise/stdout delivery"
    return first, mapped


def live_scale_transition(events, baseline, after_seq):
    """Require another actually presented frame AFTER observing live scale 2.

    GDK presentation timestamps and the driver need not share a clock origin.
    Order the same GDK frame clock's completed frames, never cross-clock times.
    """
    identity = ["pid", "slot", "session", "surface", "width", "height"]
    callback = next((e for e in events if e["type"] == "scale" and e["seq"] > after_seq
                     and e.get("pid") == baseline["pid"] and e.get("session") == baseline["session"]
                     and e.get("scaleFactor") == 2), None)
    if not callback or baseline["scaleFactor"] != 1: return None
    scaled = [e for e in events if observed_surface(e, "wayland") and e["scaleFactor"] == 2
              and e["seq"] > callback["seq"] and all(e.get(k) == baseline[k] for k in identity)
              and type(e.get("frame")) is int and e["frame"] >= baseline.get("frame", 0)]
    if not scaled: return None
    anchor = scaled[0]
    presented = next((e for e in scaled[1:] if e["frame"] > anchor["frame"]
                      and e["presentationTime"] > anchor["presentationTime"]), None)
    if presented:
        return dict(scale_seq=callback["seq"], first_scaled_seq=anchor["seq"], presented_seq=presented["seq"],
                    frame_before=anchor["frame"], frame_after=presented["frame"])
    return None


def validate(events, backend, scale, live_scale=False, captures=()):
    assert events and [e["seq"] for e in events] == list(range(1, len(events) + 1)), "unordered or incomplete trace"
    assert len({e["pid"] for e in events}) == 1, "mixed application processes"
    kinds = {e["type"] for e in events}
    required = {"ready", "timer", "promise", "stdout", "input", "state", "toggle-state", "pointerdown",
                "pointerup", "focus", "keydown", "shortcut", "scroll", "resize", "close", "reopen",
                "dispose-pending", "drain", "normal-exit", "child-reaped"}
    assert required <= kinds, "missing events: " + str(required - kinds)
    assert not kinds & {"deadline", "late-control", "child-error", "overflow"}, "failure event"
    surfaces = [e for e in events if observed_surface(e, backend)]
    expected = "GdkWaylandDisplay" if backend == "wayland" else "GdkX11Display"
    assert surfaces and all(e["backend"] == expected for e in surfaces), "mapped backend mismatch"
    assert surfaces[0]["scaleFactor"] == scale, "initial measured scale mismatch"
    first, reopened_surface = validate_chooser_lifecycle(events, backend)
    if backend == "x11":
        # Xvfb has no compositor to report actual GDK presentation timestamps.
        # Require server-read window pixels for both sessions instead of making
        # up presentation feedback or accepting a mapped surface alone.
        for surface in [first, reopened_surface]:
            assert any(all(c.get(k) == surface[k] for k in ["surface", "slot", "session", "scaleFactor"])
                       and c.get("bytes", 0) > 24 and len(c.get("sha256", "")) == 64
                       and c.get("colors", 0) > 8
                       and c.get("width", 0) >= surface["width"] * surface["scaleFactor"]
                       and c.get("height", 0) >= surface["height"] * surface["scaleFactor"]
                       for c in captures), "missing X11 window capture"
    if live_scale:
        changes = [e for e in surfaces if e["surface"] == first["surface"]
                   and (e["slot"], e["session"]) == (first["slot"], first["session"])
                   and e["scaleFactor"] == 2 and e["seq"] > first["seq"]]
        assert changes, "no same-surface scale transition"
        assert any(e["type"] == "scale" and e["scaleFactor"] == 2
                   and first["seq"] < e["seq"] <= changes[-1]["seq"] for e in events), "no scale callback"
        callback = next((e for e in events if e["type"] == "scale" and e["scaleFactor"] == 2
                         and e["pid"] == first["pid"] and e["session"] == first["session"]
                         and first["seq"] < e["seq"] <= changes[-1]["seq"]), None)
        assert callback, "no owned scale callback"
        baseline = next(e for e in reversed(surfaces) if e["surface"] == first["surface"]
                        and (e["slot"], e["session"]) == (first["slot"], first["session"])
                        and e["scaleFactor"] == 1 and e["seq"] < callback["seq"])
        assert live_scale_transition(events, baseline, baseline["seq"]), "no newly presented same-surface frame after measured scale 2"
    disposed = next(e for e in events if e["type"] == "dispose-pending")
    assert any(e["type"] == "stdout" and e.get("disposed") and e["seq"] > disposed["seq"] for e in events)
    drain = next(e for e in events if e["type"] == "drain")
    assert drain["progress"] and drain["late"] == 0 and drain["rootDisposed"] and drain["inputDisposed"]
    return {"backend": expected, "initial_scale": scale, "live_scale": live_scale,
            "surfaces": surfaces, "events": len(events)}
