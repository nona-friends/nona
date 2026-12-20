"""Physical GTK activation, accessible identity and painted colors."""
import os
from pathlib import Path
import subprocess
import sys
import time

import pyatspi
from PIL import Image


binary, output = map(Path, sys.argv[1:])
output.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, LANG="C.UTF-8", GDK_BACKEND="x11", GTK_A11Y="atspi", GSK_RENDERER="cairo")
manager = subprocess.Popen(["openbox"], env=env)


def walk(node):
    yield node
    for child in node:
        yield from walk(child)


def find(pid, role, name):
    end = time.monotonic() + 15
    desktop = pyatspi.Registry.getDesktop(0)
    while time.monotonic() < end:
        for application in desktop:
            if application.get_process_id() != pid:
                continue
            for node in walk(application):
                if (node.getRoleName() == role and node.name == name
                        and node.getState().contains(pyatspi.STATE_SHOWING)):
                    return node
        time.sleep(.1)
    raise AssertionError((role, name))


def capture(filename, rgb):
    time.sleep(.3)
    path = output / filename
    subprocess.run(["scrot", "-u", "-b", "-o", str(path)], check=True)
    with Image.open(path) as image:
        count = sum(pixel == rgb for pixel in image.convert("RGB").getdata())
    assert count > 500, (rgb, count)


try:
    with (output / "events.log").open("w") as log:
        process = subprocess.Popen([str(binary.resolve())], env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            button = find(process.pid, "push button", "Save")
            wid = subprocess.check_output(["xdotool", "search", "--onlyvisible", "--pid", str(process.pid)], text=True).splitlines()[-1]
            subprocess.run(["xdotool", "windowactivate", wid], check=True)
            capture("before.png", (82, 110, 211))
            box = button.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
            subprocess.run(["xdotool", "mousemove", "--window", wid, str(box.x + box.width // 2), str(box.y + box.height // 2), "click", "1"], check=True)
            find(process.pid, "label", "Saved")
            assert find(process.pid, "push button", "Save") == button
            capture("after.png", (0, 136, 0))
            subprocess.run(["xdotool", "key", "alt+F4"], check=True)
            assert process.wait(timeout=10) == 0
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)
finally:
    manager.terminate()
    manager.wait(timeout=10)
print("PASS native appearance pixels, event, identity and close")
