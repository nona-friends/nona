"""Real XTest and AT-SPI acceptance on the workflow's private Xvfb display."""
from contextlib import closing
import json
import os
from pathlib import Path
import subprocess
import sys

import pyatspi
from PIL import Image, ImageColor
from Xlib import X, display

import desktop_accessibility as a11y
from desktop_receipts import validate_control_allocations
from x11_pointer import geometry


TITLE = "Native appearance"
# Independent content-space fixture. GTK reports AT-SPI content origins with
# border sizes, so those origins cannot serve as screenshot crop coordinates.
CONTROLS = {
    "name": ("Name", "text", [24, 24, 424, 52]),
    "save": ("Save", "push button", [24, 92, 200, 52]),
    "locked": ("Locked", "push button", [248, 92, 200, 52]),
    "notify": ("Notify", "check box", [24, 160, 200, 52]),
    "mode": ("Mode", "combo box", [248, 160, 200, 52]),
    "details": ("Details", "push button", [24, 228, 200, 52]),
    "themed": ("Theme preview", "push button", [248, 228, 200, 52]),
}
EDITORS = {
    "password": ("Passphrase", "password text", [24, 24, 424, 52]),
    "notes": ("Notes", "text", [24, 92, 200, 120]),
    "priorities": ("Priority", "list box", [248, 92, 200, 120]),
    "themed": CONTROLS["themed"],
}
LOGICAL = {key: rect for key, (_, _, rect) in (CONTROLS | EDITORS).items()}
FIXTURE = dict(contentSize=[480, 360], logical=LOGICAL, device={"1": LOGICAL})


def crop(image, key):
    x, y, w, h = LOGICAL[key]
    return image.crop((x, y, x + w, y + h))


def pixels(image, region, color, minimum):
    area = image.crop(region)
    count = list(area.getdata()).count(ImageColor.getrgb(color))
    assert count >= minimum, (region, color, count, minimum)


def button(image, color):
    # Check each edge, corner cutout and both sides of the bold centered label.
    pixels(image, (12, 16, 48, 36), color, 680)
    pixels(image, (152, 16, 188, 36), color, 680)
    pixels(image, (66, 14, 134, 38), "#ffffff", 60)
    for edge in [(24, 0, 176, 3), (24, 49, 176, 52), (0, 16, 3, 36), (197, 16, 200, 36)]:
        pixels(image, edge, "#ffcc44", (edge[2]-edge[0]) * (edge[3]-edge[1]) * .8)
    assert image.getpixel((1, 1)) not in [ImageColor.getrgb(c) for c in [color, "#ffcc44"]]


def toggle(image, checked):
    pixels(image, (132, 14, 186, 38), "#146437" if checked else "#394654", 1200)
    # Only the inner check indicator can contribute this border inside the box.
    pixels(image, (5, 9, 35, 43), "#adff72" if checked else "#8fb6ed", 35)
    if checked:
        pixels(image, (7, 13, 31, 39), "#ffffff", 3)


def overlay(image, color):
    pixels(image, (0, 0, 48, 52), color, 48 * 52)
    pixels(image, (48, 12, 60, 40), "#234f72", 320)


def dropdown(image):
    pixels(image, (14, 10, 182, 42), "#593853", 3600)
    pixels(image, (10, 10, 150, 42), "#ffffff", 15)
    pixels(image, (164, 10, 199, 42), "#ffffff", 2)  # native arrow


def translucent(image):
    # One #ff000080 layer over #edf1f6, allowing a unit of Cairo rounding.
    # Sample clear space in the top padding and inside the text surface.
    for region in [(140, 4, 176, 7), (140, 16, 176, 36)]:
        area = image.crop(region)
        count = sum(all(abs(v - expected) <= 1 for v, expected in zip(rgb, (246, 120, 123)))
                    for rgb in area.getdata())
        assert count >= area.width * area.height * .95, (region, count, area.getcolors())


def exercise(app, connection, output, root):
    errors = []
    log = output / "events.log"
    trace = a11y.Trace(output / "observations.jsonl")

    def lines(prefix=""):
        # A large geometry report can span more than one stdout write.
        complete = log.read_bytes().rpartition(b"\n")[0].decode("utf-8")
        return [s for s in complete.splitlines() if s.startswith(prefix)]

    def wait(check, description, seconds=10):
        trace.emit("awaiting", description=description)
        return a11y.wait(check, description=description, seconds=seconds, process=app, errors=errors)

    def event(label, count=1):
        wait(lambda: lines().count(label) == count, f"{label} x {count}")

    def accessible(name, role, within=None):
        return wait(lambda: a11y.find(root, name, role, pid=app.pid, within=within, errors=errors),
                    role + " " + name)

    def key(value):
        trace.emit("key", value=value)
        subprocess.run(["xdotool", "key", "--clearmodifiers", value], check=True, timeout=4)

    def discover(group=CONTROLS):
        return {k: accessible(n, r) for k, (n, r, _) in group.items()}

    wait(lambda: "ready" in lines(), "startup", 60)
    frame = accessible(TITLE, "frame")
    nodes = discover()
    wid, = subprocess.check_output(["xdotool", "search", "--all", "--onlyvisible", "--pid",
                                    str(app.pid), "--name", "^" + TITLE + "$"], text=True, timeout=4).splitlines()
    subprocess.run(["xdotool", "windowactivate", "--sync", wid], check=True, timeout=4)

    geom = dict(line.split("=", 1) for line in subprocess.check_output(
        ["xdotool", "getwindowgeometry", "--shell", wid], text=True, timeout=4).splitlines())
    client = geometry(connection, int(wid))
    assert [client["WIDTH"], client["HEIGHT"]] == FIXTURE["contentSize"]

    def allocations(group=CONTROLS):
        before = len(lines("geometry "))
        key("ctrl+g")
        wait(lambda: len(lines("geometry ")) == before + 1, "native GTK geometry")
        report = json.loads(lines("geometry ")[-1].split(" ", 1)[1])
        surface = dict(report["surface"], pid=report["pid"], type="surface")
        assert surface["pid"] == app.pid and surface["backend"] == "GdkX11Display"
        assert surface["scaleFactor"] == 1 and surface["session"] > 0 and surface["surface"] != "0:0"
        native = dict(surface, controls=report["controls"])
        raw = {k: a11y.component_receipt(n, pyatspi.WINDOW_COORDS, pid=app.pid) for k, n in nodes.items()}
        top = a11y.component_receipt(frame, pyatspi.WINDOW_COORDS, pid=app.pid)
        trace.emit("geometry", surface=surface, raw=raw, frame=top)
        validate_control_allocations(native, raw, dict(top, name=top["live_name"], role=top["live_role"]),
                                     FIXTURE, surface, title=TITLE,
                                     identities=[(k, n, r) for k, (n, r, _) in group.items()])
        return raw

    def pointer(target, action="click", offset=None):
        x, y, w, h = LOGICAL[target]
        point = [x + (w // 2 if offset is None else offset), y + h // 2]
        a11y.validate_input(frame, nodes[target])
        send_pointer(target, point, action)

    def send_pointer(target, point, action):
        receipt = a11y.x11_client_pointer(wid, point, geom, pid=app.pid, title=TITLE,
                                          action=action, wait=wait, trace=trace)
        trace.emit("pointer", target=target, action=action, receipt=receipt)

    def state(target, flag, enabled=True):
        wait(lambda: nodes[target].getState().contains(flag) == enabled, f"{target} {flag}={enabled}")

    def focus(target):
        state(target, pyatspi.STATE_FOCUSED)
        wait(lambda: lines("focus ")[-1:] == ["focus " + target], "application focus " + target)

    def capture(stage, target, verify):
        # Poll actual pixels, including the pressed frame while the mouse is
        # held. Preserve the last observed mismatch if a transition times out.
        mismatch = None

        def observed():
            nonlocal mismatch
            image = screenshot(connection, client)
            try:
                verify(image if stage == "popup" else crop(image, target))
                if stage != "popup":
                    assert crop(image, "themed").tobytes() == theme.tobytes(), "style leaked to theme preview"
            except AssertionError as error:
                mismatch = (image, str(error))
                return False
            image.save(output / (stage + ".png"))
            return True

        try:
            wait(observed, stage + " pixels")
        except TimeoutError:
            if mismatch:
                mismatch[0].save(output / (stage + "-failed.png"))
                trace.emit("pixel-failure", name=stage, mismatch=mismatch[1])
            raise
        current = a11y.component_receipt(nodes[target], pyatspi.WINDOW_COORDS, pid=app.pid)
        trace.emit("bounds", name=stage, component=current)
        if stage == "reset":
            assert current["window_bounds"][2:] == LOGICAL[target][2:]
        else:
            assert current["window_bounds"] == initial[target]["window_bounds"], stage

    def preview():
        box = crop(screenshot(connection, client), "themed")
        return box if len(box.getcolors(65536)) > 10 else None

    pointer("name")
    focus("name")
    initial = allocations()
    theme = wait(preview, "painted system button")
    for color in ["#364caa", "#657184", "#ffcc44", "#593853"]:
        assert ImageColor.getrgb(color) not in theme.getdata(), "initial style leakage"
    capture("normal", "save", lambda box: button(box, "#364caa"))
    capture("unchecked", "notify", lambda box: toggle(box, False))
    capture("trigger", "mode", dropdown)
    capture("occluded", "details", lambda box: overlay(box, "#eb7734"))
    state("locked", pyatspi.STATE_ENABLED, False)
    pointer("locked")
    capture("disabled", "locked", lambda box: pixels(box, (12, 14, 57, 38), "#657184", 960))
    pointer("name")
    focus("name")
    key("Tab")
    focus("save")
    capture("focus", "save", lambda box: button(box, "#7039a0"))
    key("Return")
    event("saved")
    key("shift+Tab")
    focus("name")
    capture("replaced", "save", lambda box: button(box, "#087545"))

    entry = nodes["name"].queryText()

    def edit(expected, ranges):
        def matches():
            count = entry.characterCount
            return (count == len(expected) and entry.getText(0, count) == expected
                    and [list(entry.getSelection(i)) for i in range(entry.getNSelections())] == ranges)
        wait(matches, f"entry {expected!r} selection {ranges}")
        focus("name")
        trace.emit("text", text=expected, selection=ranges, reference=a11y.reference(entry))

    key("End")
    edit("Ada", [])
    capture("editable", "name", lambda box: pixels(box, (8, 10, 58, 42), "#ffffff", 12))
    # Start just inside the entry's text area. The right edge of the badge
    # lies beyond the last glyph. Selection must change while still held.
    pointer("name", "down", offset=10)
    try:
        wait(lambda: entry.caretOffset == 0 and entry.getNSelections() == 0, "entry drag anchor")
        pointer("details", "move", offset=46)
        edit("Ada", [[0, 3]])
    finally:
        pointer("details", "up", offset=46)
    edit("Ada", [[0, 3]])
    key("End")
    edit("Ada", [])
    assert "badge" not in lines(), "badge stole the entry release"
    key("ctrl+a")
    edit("Ada", [[0, 3]])
    # The highlight must cover the glyph cells, not just the caret.
    def highlight(box):
        area = box.crop((14, 19, 39, 32))
        assert list(area.getdata()).count(ImageColor.getrgb("#24334a")) < 30, "missing selection paint"

    capture("highlight", "name", highlight)
    key("BackSpace")
    edit("", [])
    event("input ")
    before = lines("input ")
    key("ctrl+shift+u")
    for digit in "1f408":
        key(digit)
    capture("preedit", "name", lambda box: pixels(box, (12, 10, 110, 42), "#ffffff", 20))
    edit("", [])
    assert lines("input ") == before, "preedit leaked into input"

    def tinted_preedit(box):
        translucent(box)
        pixels(box, (20, 10, 110, 42), "#17243b", 20)

    key("F6")
    event("tinted")
    capture("preedit-replaced", "name", tinted_preedit)
    edit("", [])
    assert lines("input ") == before, "appearance replacement committed preedit"
    key("Return")
    event("input 🐈")
    edit("🐈", [])
    assert lines("input ") == before + ["input 🐈"]
    key("x")
    edit("🐈x", [])
    key("shift+Left")
    edit("🐈x", [[1, 2]])
    key("F6")
    event("restored")
    edit("🐈x", [[1, 2]])
    capture("selection", "name", lambda box: pixels(box, (120, 14, 390, 38), "#24334a", 6300))
    assert lines().count("saved") == 1, "duplicate Return or IME activation"

    key("Tab")
    focus("save")
    key("space")
    event("saved", 2)
    key("Tab")
    focus("notify")  # skips Locked
    pointer("notify")
    event("checked true")
    state("notify", pyatspi.STATE_CHECKED)
    capture("checked", "notify", lambda box: toggle(box, True))
    assert lines().count("saved") == 2, "duplicate Space activation"
    pointer("save", "move")
    capture("hover", "save", lambda box: button(box, "#007885"))
    pointer("save", "down")
    try:
        event("pointer save")
        capture("pressed", "save", lambda box: button(box, "#9b344d"))
        assert lines().count("saved") == 2
    finally:
        pointer("save", "up")
    event("saved", 3)
    focus("save")
    # Details starts at x=24. Cross the badge edge (x=72) by four pixels
    # without leaving the button's bounds or starting a separate click.
    pointer("details", "down", offset=50)
    try:
        event("pointer details")
        pointer("details", "move", offset=46)
    finally:
        pointer("details", "up", offset=46)
    event("details")
    assert "badge" not in lines(), "badge stole the Details release"
    capture("crossed", "details", lambda box: overlay(box, "#eb7734"))
    pointer("details", offset=20)
    event("badge")
    capture("pass-through", "details", lambda box: overlay(box, "#efb923"))
    assert lines().count("pointer details") == lines().count("details") == 1
    pointer("details", offset=20)
    event("pointer details", 2)
    event("details", 2)
    assert lines().count("saved") == 3, "duplicate pointer activation"
    assert nodes["save"].queryAction().doAction(0)
    event("saved", 4)

    def navigate():
        pointer("mode")
        state("mode", pyatspi.STATE_EXPANDED)
        key("Home")
        key("Down")
        menu = accessible("", "list box", within=(nodes["mode"], "Mode", "combo box"))
        row = accessible("Weekly", "option pane", within=(menu, "", "list box"))
        wait(lambda: row.getState().contains(pyatspi.STATE_FOCUSED), "Weekly focused")
        bounds = row.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
        assert bounds.width > 50 and bounds.height >= 20
        trace.emit("option", reference=a11y.reference(row), width=bounds.width, height=bounds.height)
        assert not lines("mode "), "navigation committed a choice"

    def popup(image):
        # Popovers own a separate X11 surface. The two short options fit
        # above or below the trigger. Only the selected row uses this pink.
        x, y, w, h = LOGICAL["mode"]
        regions = [(x, y - 144, x + w, y), (x, y + h, x + w, y + h + 144)]
        assert any(list(image.crop(r).getdata()).count((160, 41, 105)) >= 600 for r in regions), "selected row"

    navigate()
    capture("popup", "mode", popup)
    key("Escape")
    state("mode", pyatspi.STATE_EXPANDED, False)
    navigate()
    key("Return")
    event("mode weekly")
    state("mode", pyatspi.STATE_EXPANDED, False)
    pointer("name")
    focus("name")
    capture("accepted", "mode", dropdown)
    key("ctrl+a")
    edit("🐈x", [[0, 2]])
    key("ctrl+r")
    event("reset")

    def reset(box):
        assert box.tobytes() == theme.tobytes(), "reset differs from unstyled twin"

    capture("reset", "save", reset)
    edit("🐈x", [[0, 2]])
    nodes = discover()
    final = allocations()
    for k in nodes:
        assert final[k]["reference"] == initial[k]["reference"]
    state("notify", pyatspi.STATE_CHECKED)
    capture("retained", "notify", lambda box: toggle(box, True))

    key("ctrl+e")
    event("editors")
    nodes = discover(EDITORS)
    pointer("password")
    focus("password")
    initial = allocations(EDITORS)
    assert initial["themed"]["reference"] == final["themed"]["reference"]
    key("a")
    event("password edited")
    capture("password", "password", translucent)

    def multiline(box):
        translucent(box)
        pixels(box, (8, 8, 132, 30), "#17243b", 20)
        pixels(box, (8, 30, 132, 54), "#17243b", 20)

    pointer("notes")
    focus("notes")
    capture("multiline", "notes", multiline)
    key("ctrl+a")
    notes = nodes["notes"].queryText()
    expected = "First line\nSecond line"
    wait(lambda: notes.getText(0, notes.characterCount) == expected
         and notes.getNSelections() == 1 and list(notes.getSelection(0)) == [0, len(expected)],
         "multiline selection")

    def priority(label, selected_y, other_y):
        row = accessible(label, "option pane", within=(nodes["priorities"], "Priority", "list box"))
        wait(lambda: row.getState().contains(pyatspi.STATE_SELECTED), "selected " + label)

        def selected(box):
            pixels(box, (120, selected_y, 180, selected_y + 12), "#146437", 650)
            pixels(box, (120, other_y, 180, other_y + 12), "#234f72", 650)
            pixels(box, (4, selected_y - 6, 112, selected_y + 20), "#ffffff", 10)

        capture("priority-" + label, "priorities", selected)

    priority("Low", 16, 58)
    pointer("priorities")
    event("priority high")
    priority("High", 58, 16)

    # The lower half of the thumb track is covered by an interactive drawing.
    send_pointer("thumb", [119, 238], "down")
    try:
        send_pointer("thumb", [119, 263], "move")
        wait(lambda: lines("scroll ")[-1:] == ["scroll 100"], "thumb rebuilt the scene")
        send_pointer("cover", [119, 288], "move")
        wait(lambda: lines("scroll ")[-1:] == ["scroll 200"], "thumb crossed overlay")
    finally:
        send_pointer("cover", [119, 288], "up")
    send_pointer("cover", [119, 288], "click")
    wait(lambda: len(lines("cover ")) >= 2, "overlay responds after drag")
    nodes = discover(EDITORS)
    final = allocations(EDITORS)
    for k in nodes:
        assert final[k]["reference"] == initial[k]["reference"]
    key("alt+F4")
    assert app.wait(timeout=10) == 0
    assert lines().count("saved") == 4 and lines().count("pointer save") == 1
    assert lines("input ") == ["input ", "input 🐈", "input 🐈x"]
    assert lines().count("badge") == 1
    assert lines().count("details") == lines().count("pointer details") == 2
    assert lines("mode ") == ["mode weekly"] and lines("checked ") == ["checked true"]
    assert lines("priority ") == ["priority high"]
    assert lines("cover ") == ["cover down", "cover up"]
    assert not set(lines()).intersection({"locked", "focus locked", "preview"})


def screenshot(connection, client=None):
    # Read the composited root so a native popover and every Cairo layer
    # appear in the same frame. Xvfb is pinned to 24-bit TrueColor.
    screen = connection.screen()
    if client:
        rect = [client[k] for k in ("X", "Y", "WIDTH", "HEIGHT")]
    else:
        rect = [0, 0, screen.width_in_pixels, screen.height_in_pixels]
    data = screen.root.get_image(*rect, X.ZPixmap, 0xffffffff)
    assert data.depth == 24
    return Image.frombytes("RGB", tuple(rect[2:]), data.data, "raw", "BGRX")


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


if __name__ == "__main__":
    assert os.environ.get("NONA_GUI_APPEARANCE_DESKTOP") == "1", "requires isolated Xvfb"
    binary, output = map(Path, sys.argv[1:])
    output.mkdir(parents=True, exist_ok=True)
    with closing(display.Display()) as connection, (output / "events.log").open("w") as log:
        root = a11y.desktop(pyatspi)
        manager = subprocess.Popen(["openbox", "--sm-disable", "--config-file", "/etc/xdg/openbox/rc.xml"])
        try:
            a11y.wait(lambda: subprocess.run(["xdotool", "get_desktop"], capture_output=True,
                                            timeout=2).returncode == 0, description="Openbox", process=manager)
            app = subprocess.Popen([str(binary.resolve())], stdout=log, stderr=subprocess.STDOUT)
            try:
                exercise(app, connection, output, root)
            except BaseException:
                screenshot(connection).save(output / "failure.png")
                raise
            finally:
                stop(app)
        finally:
            stop(manager)
    print("PASS native appearance, geometry, AT-SPI, pointer, keyboard and editing")
