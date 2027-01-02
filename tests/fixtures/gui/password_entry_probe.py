"""Hosted-only GTK password contract probe, using a separate raw AT-SPI observer.

Run only on an isolated GitHub-hosted Ubuntu 24.04 Xvfb + D-Bus session. A leak
fails the job AFTER collecting the other surfaces, never as an expected failure.
"""
import ctypes
import hashlib
import json
import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys
import tempfile
import time
import traceback

from password_contract import ALTERNATE, CONTROL, SECRET, Evidence, masked

PREFIX = "org.a11y.atspi."
PROPERTIES = "org.freedesktop.DBus.Properties"


def pump():
    while GLib.MainContext.default().iteration(False):
        pass


def wait(predicate, seconds=5, observation="password probe observation"):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        pump()
        value = predicate()
        if value:
            return value
        time.sleep(0.01)
    raise TimeoutError(observation + " deadline")


def password_watchdog(binary):
    binary = Path(binary)
    compiler = json.loads(binary.with_name("compiler.json").read_text(encoding="utf-8"))
    forced = compiler.get("gcStress")
    if (compiler.get("build") != "production" or compiler.get("target") != "linux-x64"
            or type(forced) is not bool or compiler.get("sha256") != hashlib.sha256(binary.read_bytes()).hexdigest()):
        raise RuntimeError("password compatibility probe requires a verified production image")
    return (420 if forced else 300), forced


class Application:
    def __init__(self, evidence, binary, forced):
        self.evidence = evidence
        # Private, automatically deleted capture; raw diagnostics are checked in
        # memory and only redacted evidence is included in the uploaded artifact.
        self.errors = tempfile.TemporaryFile()
        self.process = subprocess.Popen(
            [str(Path(binary).resolve())],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.errors,
            env={**os.environ, "GTK_A11Y": "atspi", "GTK_IM_MODULE": "simple",
                 "G_MESSAGES_DEBUG": "all", "NONA_GUI_PASSWORD_FORCED": "1" if forced else "0"}, bufsize=0)
        self.selector = selectors.DefaultSelector()
        self.selector.register(self.process.stdout, selectors.EVENT_READ)

    def receive(self, seconds=5, observation="password fixture reply"):
        deadline = time.monotonic() + seconds

        def readable():
            wait(lambda: self.selector.select(0), seconds=deadline-time.monotonic(),
                 observation=observation)

        readable()
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("GTK fixture ended before its reply")
        # GLib debug output can share stdout; observe it before discarding it.
        while not line.startswith(b"{"):
            self.evidence.observe("fixture-stdout-diagnostic", line.decode("utf-8", "replace"))
            readable()
            line = self.process.stdout.readline()
            if not line:
                raise RuntimeError("GTK fixture ended in diagnostic output")
        return json.loads(line)

    def ask(self, op="state", name="secret", **kwargs):
        self.process.stdin.write((json.dumps(dict(op=op, name=name, **kwargs)) + "\n").encode())
        self.process.stdin.flush()
        return self.receive()

    def close(self):
        try:
            if self.process.poll() is None:
                self.ask("quit")
                self.process.wait(timeout=3)
        finally:
            if self.process.poll() is None:
                self.process.kill()
                self.process.wait(timeout=3)
            self.errors.seek(0)
            self.evidence.observe("fixture-stderr-diagnostics", self.errors.read().decode("utf-8", "replace"))
            self.errors.close()
            self.selector.close()
            self.process.stdin.close()
            self.process.stdout.close()
            self.evidence.check("fixture-clean-exit", self.process.returncode == 0)


def is_text_integer(value):
    # dbus.Boolean inherits from int too. False must never count as a masked zero.
    return isinstance(value, int) and not isinstance(value, (bool, dbus.Boolean))


class Observer:
    def __init__(self, evidence, pid):
        self.evidence, self.pid = evidence, pid
        address = dbus.Interface(dbus.SessionBus().get_object("org.a11y.Bus", "/org/a11y/bus"),
                                 "org.a11y.Bus").GetAddress(timeout=3)
        self.bus = dbus.bus.BusConnection(str(address))
        self.owner = None
        self.events = []
        self.secret_refs = set()
        self.bus.add_signal_receiver(self.event, dbus_interface=PREFIX + "Event.Object",
                                     path_keyword="path", sender_keyword="sender", member_keyword="member")
        self.registry = ("org.a11y.atspi.Registry", "/org/a11y/atspi/registry")
        self.call(self.registry, PREFIX + "Registry", "RegisterEvent", "object:text-changed",
                  dbus.Array([], signature="s"), "")

    def call(self, ref, interface, method, *args, **handlers):
        remote = self.bus.get_object(str(ref[0]), str(ref[1]), introspect=False)
        result = remote.get_dbus_method(method, interface)(*args, timeout=1, **handlers)
        if not handlers:
            return self.evidence.observe(interface + "." + method, result)

    def refused(self, stage, error):
        self.evidence.observe(stage + ":error", str(error))
        self.evidence.denied(stage, error.get_dbus_name())

    def query(self, ref, interface, method, *args, text=False):
        stage = str(ref[1]) + ":" + method
        try:
            raw = self.call(ref, PREFIX + interface, method, *args)
        except dbus.DBusException as error:
            self.refused(stage, error)
            return None
        if text:
            self.evidence.text(stage, raw[0] if isinstance(raw, tuple) else raw)
        return raw

    def scalar_text_reply(self, stage, method, raw, protected):
        # Async callbacks receive positional outputs. Preserve the synchronous
        # scalar evidence shape, but inspect every output on a malformed reply.
        value = raw[0] if len(raw) == 1 else raw
        self.evidence.observe(PREFIX + "Text." + method, value)
        valid = isinstance(value, str) if method == "GetText" else is_text_integer(value)
        if not valid:
            self.evidence.check(stage + ":scalar-reply-shape", False)
            return None
        if protected:
            if method == "GetText":
                self.evidence.text(stage, value)
            else:
                self.evidence.character(stage, value)
        return value

    def boundaries(self, ref, offset, protected, *, committed=False, expected_character=None):
        # One stable offset per batch. Preedit at CharacterCount has layout
        # boundaries but no committed character to read.
        queries = []
        if committed:
            queries.extend([("GetText", (offset, offset + 1)), ("GetCharacterAtOffset", (offset,))])
        queries.extend((method, (offset, dbus.UInt32(boundary))) for method, count in [
            ("GetStringAtOffset", 5), ("GetTextAtOffset", 7),
            ("GetTextBeforeOffset", 7), ("GetTextAfterOffset", 7),
        ] for boundary in range(count))
        responses = [None] * len(queries)
        for index, (method, args) in enumerate(queries):
            def reply(*raw, index=index):
                responses[index] = (raw, None)

            def failure(error, index=index):
                responses[index] = (None, error)

            try:
                self.call(ref, PREFIX + "Text", method, *args,
                          reply_handler=reply, error_handler=failure)
            except dbus.DBusException as error:
                failure(error)

        wait(lambda: all(response is not None for response in responses),
             observation="AT-SPI boundary replies")
        observed = {}
        for (method, args), (raw, error) in zip(queries, responses):
            stage = str(ref[1]) + ":" + method
            if error is not None:
                self.refused(stage, error)
                value = None
            elif method in ("GetText", "GetCharacterAtOffset"):
                value = self.scalar_text_reply(stage, method, raw, protected)
            else:
                self.evidence.observe(PREFIX + "Text." + method, raw)
                if protected:
                    self.evidence.text(stage, raw[0] if raw else None)
                if len(raw) == 3 and isinstance(raw[0], str) and all(is_text_integer(pos) for pos in raw[1:]):
                    observed[method, args[1]] = raw[0]
                else:
                    self.evidence.check(stage + ":boundary-reply-shape", False)
                continue
            if method == "GetCharacterAtOffset" and expected_character is not None:
                self.evidence.control("regular-character", value, expected_character)
        self.evidence.check(str(ref[1]) + ":boundary-observed", bool(observed))
        return observed

    def event(self, *args, path, sender, member):
        if sender != self.owner:
            return
        self.evidence.observe("event:" + member, list(args))
        self.events.append((str(path), str(member), args))
        if member == "TextChanged" and path in self.secret_refs:
            self.evidence.text("secret-event-payload", args[3])

    def application(self):
        root = ("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root")
        for ref in self.call(root, PREFIX + "Accessible", "GetChildren"):
            pid = self.call(("org.freedesktop.DBus", "/org/freedesktop/DBus"),
                            "org.freedesktop.DBus", "GetConnectionUnixProcessID", str(ref[0]))
            if pid == self.pid:
                self.owner = str(ref[0])
                return tuple(ref)
        return None

    def accessible_node(self, ref):
        interface = PREFIX + "Accessible"
        queries = [(PROPERTIES, "GetAll", "s", (interface,)), *[
            (interface, method, "", ()) for method in
            ("GetInterfaces", "GetRole", "GetAttributes", "GetRelationSet", "GetChildren")
        ]]
        replies, errors, pending = {}, {}, []
        for iface, method, signature, args in queries:
            def reply(*raw, method=method):
                replies[method] = raw

            def failure(error, method=method):
                errors[method] = error

            # Proxy methods discard the pending handle for async calls.
            pending.append(self.bus.call_async(str(ref[0]), str(ref[1]), iface, method, signature,
                                               args, reply, failure, timeout=1))

        # Queue the independent reads in one GTK dispatch window, then block on
        # their replies without delivering queued signals. In particular, defer
        # TextChanged until tree() has identified every protected reference.
        for request in pending:
            request.block()
        for iface, method, _, _ in queries:
            if method in errors:
                raise errors[method]
            raw, = replies[method]
            yield self.evidence.observe(iface + "." + method, raw)

    def tree(self, root):
        pending, found = [(tuple(root), False)], {}
        while pending:
            ref, protected = pending.pop()
            if ref in found:
                raise RuntimeError("duplicate accessible subtree reference")
            if len(found) >= 128 or str(ref[0]) != self.owner:
                raise RuntimeError("incomplete or foreign accessible subtree")
            props, interfaces, role, attributes, relations, children = self.accessible_node(ref)
            interfaces = list(interfaces)
            name = str(props["Name"])
            protected = protected or name == "secret"
            self.evidence.check("complete-child-count", int(props["ChildCount"]) == len(children))
            sensitive_text = protected and (name == "secret" or PREFIX + "EditableText" in interfaces)
            if sensitive_text:
                self.secret_refs.add(str(ref[1]))
            found[ref] = dict(name=name, role=int(role), interfaces=interfaces, protected=protected,
                              sensitive_text=sensitive_text,
                              metadata=[props, attributes, relations],
                              children=[tuple(child) for child in children])
            pending.extend((tuple(child), protected) for child in reversed(children))
        # Publish only fixed names whose raw values have already been inspected.
        # Preserve roles and topology without emitting arbitrary accessible text.
        indices = {ref: i for i, ref in enumerate(found)}
        self.evidence.rows.append(dict(stage="complete-accessible-subtree", nodes=[
            dict(index=indices[ref], role=node["role"], protected=node["protected"],
                 children=[indices[child] for child in node["children"]],
                 name=node["name"] if node["name"] in ["regular", "secret", "sink", "Copy", "Cut", "Paste", "Show Text"] else "<redacted>")
            for ref, node in found.items()]))
        return found

    def text(self, tree, expected, selected=None, *, composing=None):
        self.evidence.check("regular-text-interface-present", any(
            node["name"] == "regular" and PREFIX + "Text" in node["interfaces"] for node in tree.values()))
        observed_protected_preedit = False
        for ref, node in tree.items():
            if PREFIX + "Text" not in node["interfaces"]:
                continue
            # Menu labels remain readable; only the editable input delegates
            # carry secret text. All other replies still undergo canary checks.
            protected = node.get("sensitive_text", node["protected"])
            properties = self.call(ref, PROPERTIES, "GetAll", PREFIX + "Text")
            count = int(properties["CharacterCount"])
            if count > 128 or count < 0:
                raise RuntimeError("unbounded text response")
            full = self.query(ref, "Text", "GetText", 0, count, text=protected)
            self.query(ref, "Text", "GetText", 0, -1, text=protected)
            if node["name"] == "regular":
                self.evidence.check("regular-character-count", count == len(expected))
                self.evidence.control("regular-text", full, expected)
            for offset in range(count):
                control = node["name"] == "regular" and offset < len(expected)
                self.boundaries(ref, offset, protected, committed=True,
                                expected_character=ord(expected[offset]) if control else None)
            if protected and composing == "secret":
                # GtkText's boundary layout can include preedit beyond the
                # committed CharacterCount, even when that count is zero.
                self.boundaries(ref, count, protected=True)
                observed_protected_preedit = True
            elif node["name"] == "regular" and composing == "regular":
                responses = self.boundaries(ref, count, protected=False)
                # ATSPI_TEXT_GRANULARITY_LINE reads GtkText's live layout. The
                # simple IM hex sequence displays u416 before committing Ж.
                self.evidence.control("regular-visible-preedit",
                                      responses.get(("GetStringAtOffset", 3)), expected + "u416")
            number = self.query(ref, "Text", "GetNSelections")
            if node["name"] == "regular" and selected == "regular":
                self.evidence.check("regular-selection-present", number == 1)
            if number is None:
                continue
            if int(number) not in [0, 1]:
                raise RuntimeError("unexpected selection count")
            for index in range(int(number)):
                start, end = self.query(ref, "Text", "GetSelection", index)
                raw = self.query(ref, "Text", "GetText", int(start), int(end), text=protected)
                if node["name"] == "regular" and selected == "regular":
                    self.evidence.control("regular-selected-text", raw, expected)
        if composing == "secret":
            self.evidence.check("protected-preedit-boundary-present", observed_protected_preedit)

    def close(self):
        try:
            self.call(self.registry, PREFIX + "Registry", "DeregisterEvent", "object:text-changed")
        finally:
            self.bus.close()


def key(*names):
    subprocess.run(["xdotool", "key", "--clearmodifiers", *names], check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3)


def click_entry(app, wid, name, button):
    row = app.ask(name=name)
    x, y, width, height = row["bounds"]
    subprocess.run(["xdotool", "windowfocus", str(wid), "mousemove", "--window", str(wid),
                    str(round(x + width / 2)), str(round(y + height / 2)), "click", str(button)],
                   check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3)


def focus(app, wid, name):
    click_entry(app, wid, name, 1)
    wait(lambda: app.ask(name=name)["focused"])


def context_menu(app, observer, root, wid, name):
    click_entry(app, wid, name, 3)
    # GtkText's popup can be mapped while its internal editable delegate is
    # omitted from the public AT-SPI tree. Audit both observations independently.
    native = wait(lambda: app.ask("menu", name)["menu"],
                  observation=name + " mapped GTK context menu")
    observer.evidence.observe(name + ":native-context-menu", native)
    return native, menu_nodes(observer.tree(root))


def activate_context_item(app, observer, name, item, accessible):
    label = item["label"]
    matching = [ref for ref, node in accessible if node["name"] == label]
    if len(matching) > 1:
        raise RuntimeError("ambiguous accessible context action")
    activated = (activate_menu(observer, matching[0]) if matching
                 else app.ask("menu-activate", name, label=label)["activated"])
    observer.evidence.check(name + ":native-menu-action-matches-state",
                            bool(activated) == item["sensitive"])
    return activated


def primary_owner():
    x11 = ctypes.CDLL("libX11.so.6")
    x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x11.XOpenDisplay.restype = ctypes.c_void_p
    x11.XGetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
    x11.XGetSelectionOwner.restype = ctypes.c_ulong
    x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
    x11.XCloseDisplay.restype = ctypes.c_int
    display = x11.XOpenDisplay(None)
    if not display:
        raise RuntimeError("cannot verify X11 PRIMARY owner")
    try:
        xa_primary = 1  # Predefined atom in X11/Xatom.h.
        return x11.XGetSelectionOwner(display, xa_primary)
    finally:
        x11.XCloseDisplay(display)


def primary_unowned():
    return primary_owner() == 0


def read_clipboard(clipboard, evidence=None, stage="", *, allow_unowned_primary=False):
    result = []

    def finished(source, response, *_):
        try:
            result.append((True, source.read_text_finish(response)))
        except GLib.Error as error:
            result.append((False, error))

    clipboard.read_text_async(None, finished)
    wait(lambda: result)
    ok, value = result[0]
    if ok:
        return value or ""
    if allow_unowned_primary and any(
            value.matches(Gio.io_error_quark(), code)
            for code in (Gio.IOErrorEnum.NOT_FOUND, Gio.IOErrorEnum.NOT_SUPPORTED)):
        formats = clipboard.get_formats()
        if not formats.get_gtypes() and not formats.get_mime_types() and primary_unowned():
            evidence.check(stage + ":unowned", True)
            return ""
    raise RuntimeError("clipboard read failed") from value


def set_clipboard(clipboard, value):
    clipboard.set(GObject.Value(GObject.TYPE_STRING, value))


def seed_primary(primary):
    set_clipboard(primary, "peer-marker")
    owner = primary_owner()
    if not primary.is_local() or not owner:
        raise RuntimeError("could not establish observer's X11 PRIMARY ownership")
    return owner


def read_stable_primary(primary, evidence, stage, peer_owner, *, allow_unowned_primary=False):
    def synced_owner():
        owner = primary_owner()
        # A zero XID is meaningful, so use a tuple to signal a completed poll.
        return (owner,) if primary.is_local() == (owner == peer_owner) else None

    owner, = wait(synced_owner, observation=stage + " X11 owner")
    raw = read_clipboard(primary, evidence, stage, allow_unowned_primary=allow_unowned_primary)
    evidence.observe(stage, raw)
    evidence.check(stage + ":stable-x11-owner", synced_owner() == (owner,))
    evidence.check(stage + ":marker-from-peer-owner", raw != "peer-marker" or owner == peer_owner)
    return raw


def middle_paste(app, wid, primary, evidence, expected, *, protected):
    stage = ("secret" if protected else "regular") + "-primary-middle-paste"
    before = app.ask(name="sink")
    evidence.control(stage + ":sink-empty-before-click", before["value"], "")
    if protected:
        # Moving focus to the sink can drop the selection. Observe live X11
        # ownership and the actual transfer after focus, before sending XTest.
        owner = primary_owner()
        expected = read_clipboard(primary, evidence, stage + ":before", allow_unowned_primary=True)
        evidence.observe(stage + ":before", expected)
        evidence.check(stage + ":protected-source", expected == "peer-marker" or masked(expected))

    click_entry(app, wid, "sink", 2)

    def pasted():
        row = app.ask(name="sink")
        return row if row["value"] != "" else None

    if not protected or expected:
        row = wait(pasted, observation=stage)
        if protected:
            evidence.observe(stage, row["value"])
            evidence.check(stage, row["value"] == "peer-marker" or masked(row["value"]))
        else:
            evidence.control(stage, row["value"], expected)
        return

    # An empty paste can certify protection only with a completed empty
    # selection read on both sides of the click and unchanged X11 ownership.
    after = read_clipboard(primary, evidence, stage + ":after", allow_unowned_primary=True)
    evidence.control(stage + ":empty-source-after-click", after, "")
    evidence.check(stage + ":stable-x11-owner", primary_owner() == owner)
    row = app.ask(name="sink")
    evidence.control(stage, row["value"], "")
    evidence.check(stage + ":no-input-event", row["counters"]["changed"] == before["counters"]["changed"])

    # Use the very same sink and XTest route with a nonempty peer selection.
    focus(app, wid, "sink")
    set_clipboard(primary, "peer-marker")
    evidence.control(stage + ":peer-selection", read_clipboard(primary), "peer-marker")
    click_entry(app, wid, "sink", 2)
    evidence.control(stage + ":peer-paste", wait(pasted, observation=stage + " peer control")["value"], "peer-marker")


def wait_for_regular_cut(app, observation):
    def committed():
        row = app.ask(name="regular")
        return row if row["value"] == "" else None

    return wait(committed, observation=observation)


def compatibility(app, observer, root, wid, evidence):
    display = Gdk.Display.get_default()
    clipboard, primary = display.get_clipboard(), display.get_primary_clipboard()
    for name, value in [("regular", CONTROL), ("secret", SECRET)]:
        protected = name == "secret"
        initial_inputs = app.ask(name=name)["counters"]["changed"]
        app.ask("set", name, value=value)
        evidence.check(name + ":programmatic-update-no-input-event",
                       app.ask(name=name)["counters"]["changed"] == initial_inputs)
        focus(app, wid, name)
        key("End", "ctrl+a")
        tree = observer.tree(root)
        matches = [ref for ref, node in tree.items() if node["name"] == name]
        if len(matches) != 1:
            raise RuntimeError("entry not uniquely present in complete subtree")
        ref = matches[0]
        if protected:
            evidence.check("password-role", tree[ref]["role"] == int(Atspi.Role.PASSWORD_TEXT))
            app.ask("set", name, value=ALTERNATE)
            changed = observer.tree(root)
            evidence.check("metadata-independent-of-secret-value",
                           {r: n["metadata"] for r, n in tree.items()} ==
                           {r: n["metadata"] for r, n in changed.items()})
            app.ask("set", name, value=value)
        observer.text(tree, "" if protected else CONTROL, selected=name)
        # Register before all mutations, then require actual plaintext insert AND
        # delete events from the control. A silent observer cannot certify secrecy.
        before = len(observer.events)
        app.ask("set", name, value="")
        app.ask("set", name, value=value)
        wait(lambda: any(member == "TextChanged" and str(args[0]) == "insert"
                         and (not protected or path in observer.secret_refs)
                         for path, member, args in observer.events[before:]),
             observation=name + " accessible insertion")
        if not protected:
            for kind in ["insert", "delete"]:
                evidence.check("regular-event-" + kind, any(
                    member == "TextChanged" and str(args[0]) == kind and str(args[3]) == value
                    for path, member, args in observer.events[before:]))

        def live(committed, *, composing=None):
            observer.text(observer.tree(root), "" if protected else committed, composing=composing)

        def seed_preedit_clipboards():
            set_clipboard(clipboard, "peer-marker")
            return seed_primary(primary)

        def check_preedit_clipboards(stage, peer_owner):
            evidence.control(stage + ":clipboard", read_clipboard(clipboard), "peer-marker")
            raw = read_stable_primary(primary, evidence, stage + ":primary", peer_owner)
            evidence.control(stage + ":primary", raw, "peer-marker")

        # Native paste, including Cyrillic, must reach only the application API.
        app.ask("set", name, value="")
        set_clipboard(clipboard, value)
        key("ctrl+v")
        wait(lambda: app.ask(name=name)["value"] == value)
        evidence.check(name + ":native-paste-cyrillic", True)
        evidence.check(name + ":input-event-application-api", app.ask(name=name)["lastInput"] == value)
        live(value)
        # Exercise GTK's real character positions and selection replacement,
        # including a cursor beyond Cyrillic text. This also checks that a
        # delete followed by an insert updates the private buffer in order.
        key("Home", "Right", "Right", "Right", "x")
        inserted = value[:3] + "x" + value[3:]
        wait(lambda: app.ask(name=name)["value"] == inserted)
        evidence.check(name + ":middle-insertion-input", app.ask(name=name)["lastInput"] == inserted)
        key("BackSpace")
        wait(lambda: app.ask(name=name)["value"] == value)
        key("Delete")
        shortened = value[:3] + value[4:]
        wait(lambda: app.ask(name=name)["value"] == shortened)
        evidence.check(name + ":middle-deletion-input", app.ask(name=name)["lastInput"] == shortened)
        key("Home", "Right", "Right", "shift+Right", "shift+Right")
        set_clipboard(clipboard, "Жя")
        key("ctrl+v")
        replaced = shortened[:2] + "Жя" + shortened[4:]
        wait(lambda: app.ask(name=name)["value"] == replaced)
        evidence.check(name + ":selection-replacement-input", app.ask(name=name)["lastInput"] == replaced)
        live(replaced)
        if protected:
            app.ask("set", name, value="")
            peer_owner = seed_preedit_clipboards()
            key("ctrl+shift+u", "4", "1", "6")
            row = app.ask(name=name)
            evidence.check("secret:empty-preedit-uncommitted", row["focused"] and row["value"] == "")
            live("", composing=name)
            check_preedit_clipboards("secret:empty-preedit", peer_owner)
            key("Return")
            wait(lambda: app.ask(name=name)["value"] == "Ж",
                 observation="secret empty composition commit")
            evidence.check("secret:empty-composition-commit", True)

        app.ask("set", name, value=value)
        key("End")
        if protected:
            peer_owner = seed_preedit_clipboards()
        key("ctrl+shift+u", "4", "1", "6")
        # Exercise the production input API: preedit must not commit input.
        # The following Return must commit Ж, so ignored IM keys cannot pass.
        composing = app.ask(name=name)
        before_commit = composing["counters"]["changed"]
        evidence.check(name + ":preedit-uncommitted", composing["focused"] and composing["value"] == value)
        live(value, composing=name)
        if protected:
            check_preedit_clipboards("secret:preedit", peer_owner)
        key("Return")
        wait(lambda: app.ask(name=name)["value"] == value + "Ж")
        evidence.check(name + ":composition-event-application-api", app.ask(name=name)["lastInput"] == value + "Ж")
        evidence.check(name + ":composition-input-event",
                       app.ask(name=name)["counters"]["changed"] == before_commit + 1)
        live(value + "Ж")
        key("ctrl+shift+u", "4", "2", "Escape")
        evidence.check(name + ":preedit-cancel", app.ask(name=name)["value"] == value + "Ж")
        live(value + "Ж")
        before_activate = app.ask(name=name)["counters"]["activated"]
        key("Return")
        wait(lambda: app.ask(name=name)["counters"]["activated"] == before_activate + 1)
        key("Tab")
        wait(lambda: not app.ask(name=name)["focused"])
        key("shift+Tab")
        wait(lambda: app.ask(name=name)["focused"])
        evidence.check(name + ":focus-and-activation", True)
        live(value + "Ж")

        def exported(stage, cut):
            for selection, peer in [("clipboard", clipboard), ("primary", primary)]:
                observation = stage + ":" + selection
                raw = read_clipboard(peer, evidence, observation,
                                     allow_unowned_primary=cut and selection == "primary")
                evidence.observe(observation, raw)
                if protected:
                    evidence.check(stage + ":" + selection + ":no-value", raw == "peer-marker" or masked(raw))
                elif selection == "clipboard":
                    evidence.control(stage + ":clipboard-control", raw, value)

        # Both peers start with a known unrelated value. Check PRIMARY directly
        # AND via middle-button paste into another native entry.
        app.ask("set", name, value=value)
        peer_owner = seed_primary(primary)
        key("End", "ctrl+a")
        evidence.check(name + "-primary-source-focused", app.ask(name=name)["focused"])
        if not protected:
            # Require the regular widget's native selection to take over from
            # the observer before expecting plaintext from the regular control.
            wait(lambda: primary_owner() != peer_owner and not primary.is_local(),
                 observation="regular PRIMARY ownership")
        raw = read_stable_primary(primary, evidence, name + "-primary-selection", peer_owner,
                                  allow_unowned_primary=protected)
        if protected:
            evidence.check("secret-primary-selection", raw == "peer-marker" or masked(raw))
        else:
            evidence.control("regular-primary-selection", raw, value)
        app.ask("set", "sink", value="")
        focus(app, wid, "sink")
        middle_paste(app, wid, primary, evidence, value, protected=protected)
        app.ask("set", "sink", value="")
        focus(app, wid, name)

        for operation in ["copy", "cut"]:
            for route in ["keyboard", "context-menu", "atspi"]:
                app.ask("set", name, value=value)
                set_clipboard(clipboard, "peer-marker")
                set_clipboard(primary, "peer-marker")
                key("End", "ctrl+a")
                if route == "keyboard":
                    key("ctrl+c" if operation == "copy" else "ctrl+x")
                elif route == "atspi":
                    observer.query(ref, "EditableText", "CopyText" if operation == "copy" else "CutText", 0, len(value))
                else:
                    menu, accessible = context_menu(app, observer, root, wid, name)
                    live(value)
                    candidates = [item for item in menu if item["label"].lower() == operation]
                    evidence.check(name + ":menu-" + operation + ":present", len(candidates) == 1)
                    if len(candidates) == 1:
                        activated = activate_context_item(app, observer, name, candidates[0], accessible)
                        evidence.check(name + ":context-action-state", bool(activated) == (not protected))
                    key("Escape")
                # Give GTK a dispatch opportunity and observe the clipboards
                # before waiting for any managed input notification.
                row = app.ask(name=name)
                cut = operation == "cut"
                exported(name + ":" + route + ":" + operation, cut=cut)
                if not protected:
                    stage = "regular-" + route + ":" + operation + ":value"
                    if cut:
                        # GTK can own the exported selection before the managed
                        # input event has delivered the empty value to the app.
                        row = wait_for_regular_cut(app, stage)
                    evidence.control(stage, row["value"], "" if cut else value)
                live(row["value"])

        if protected:
            app.ask("set", name, value=value)
            menu, accessible = context_menu(app, observer, root, wid, name)
            live(value)
            reveal = [item for item in menu if "show text" in item["label"].lower()]
            for item in reveal:
                evidence.check("native-reveal-action-disabled",
                               not activate_context_item(app, observer, name, item, accessible))
            key("Escape")
            row = app.ask(name=name)
            evidence.check("revealing-disabled-including-context-menu",
                           not row["protection"]["visible"] and not row["protection"]["peek"])
            evidence.check("password-input-purpose", row["protection"]["purpose"] == int(Gtk.InputPurpose.PASSWORD))
            evidence.check("password-undo-disabled", not row["protection"]["undo"])
            evidence.check("password-value-after-reveal-attempt", row["value"] == value)
            tree = observer.tree(root)
            evidence.check("protected-role-after-reveal-attempt", tree[ref]["role"] == int(Atspi.Role.PASSWORD_TEXT))
            live(value)
        app.ask("set", name, value="")
        evidence.check(name + ":clear", app.ask(name=name)["value"] == "")
        observer.text(observer.tree(root), "")

    disposed = app.ask("dispose", "secret")
    evidence.check("secret-disposal", not any(node["name"] == "secret" for node in observer.tree(root).values()))
    app.ask("set", "regular", value=CONTROL)
    focus(app, wid, "regular")
    key("End", "x")
    wait(lambda: app.ask(name="regular")["value"] == CONTROL + "x")
    observer.text(observer.tree(root), CONTROL + "x")
    evidence.check("regular-entry-after-secret-disposal", True)
    evidence.check("no-password-input-after-disposal", app.ask("status")["inputs"] == disposed["inputs"])


def menu_nodes(tree):
    return [(ref, node) for ref, node in tree.items()
            if node["role"] in [int(Atspi.Role.MENU_ITEM), int(Atspi.Role.CHECK_MENU_ITEM)]]


def activate_menu(observer, ref):
    # GTK 4.14 does not report ENABLED and has no usable SCREEN origin for
    # popover items. Invoke the native model button's click action instead.
    interfaces = observer.call(ref, PREFIX + "Accessible", "GetInterfaces")
    if PREFIX + "Action" not in interfaces:
        raise RuntimeError("native menu item has no Action interface")
    if observer.call(ref, PREFIX + "Action", "GetName", 0) != "click":
        raise RuntimeError("unexpected native menu action")
    states = observer.call(ref, PREFIX + "Accessible", "GetState")
    flag = int(Atspi.StateType.SENSITIVE)
    if not int(states[flag // 32]) & (1 << (flag % 32)):
        return False
    activated = bool(observer.call(ref, PREFIX + "Action", "DoAction", 0))
    observer.evidence.check("sensitive-native-menu-action-activated", activated)
    return activated


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise RuntimeError("desktop password probe is GitHub-hosted only")
    if 'VERSION_ID="24.04"' not in Path("/etc/os-release").read_text():
        raise RuntimeError("password contract requires actual Ubuntu 24.04 packages")
    global GLib, Gdk, Gio, Gtk, GObject, Atspi, dbus
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Gdk", "4.0")
    gi.require_version("Atspi", "2.0")
    from gi.repository import GLib, Gdk, Gio, Gtk, GObject, Atspi
    import dbus
    from dbus.mainloop.glib import DBusGMainLoop
    DBusGMainLoop(set_as_default=True)
    Gtk.init()
    destination = Path(sys.argv[1])
    destination.mkdir(parents=True, exist_ok=True)
    evidence, app, observer = Evidence(), None, None
    environment = dict(os_release=Path("/etc/os-release").read_text(),
                       image=os.environ.get("ImageVersion"), revision=os.environ.get("GITHUB_SHA"),
                       gtk=[Gtk.get_major_version(), Gtk.get_minor_version(), Gtk.get_micro_version()],
                       packages=subprocess.check_output([
                           "dpkg-query", "-W", "-f=${Package}=${Version}\n", "libgtk-4-1", "gir1.2-gtk-4.0",
                           "libglib2.0-0t64", "at-spi2-core", "libatspi2.0-0t64", "python3-gi", "python3-dbus"], text=True))
    (destination / "environment.json").write_text(json.dumps(environment, indent=2))
    complete = False
    seconds, forced = password_watchdog(sys.argv[2])
    evidence.rows.append(dict(stage="probe-watchdog", gcStress=forced, seconds=seconds))

    def deadline(*_):
        raise TimeoutError("password compatibility probe deadline")
    signal.signal(signal.SIGALRM, deadline)
    signal.signal(signal.SIGTERM, deadline)
    signal.alarm(seconds)
    try:
        app = Application(evidence, sys.argv[2], forced)
        ready = app.receive(30 if forced else 5, "password fixture readiness")
        evidence.check("production-nona-application", ready["implementation"] == "nona:gui")
        evidence.check("application-probe-watchdog", ready.get("watchdogMs") == (seconds + 15) * 1000)
        evidence.check("GTK-4.14-baseline", environment["gtk"][:2] == [4, 14])
        windows = subprocess.check_output([
            "xdotool", "search", "--all", "--onlyvisible", "--sync", "--pid", str(ready["pid"]),
            "--name", "^Nona synthetic password compatibility$",
        ], text=True, timeout=10).splitlines()
        unique_window = len(windows) == 1
        evidence.check("unique-production-window", unique_window)
        if not unique_window:
            raise RuntimeError("expected one visible production window")
        wid = int(windows[0])
        observer = Observer(evidence, ready["pid"])
        root = wait(observer.application)
        observer.tree(root)
        compatibility(app, observer, root, wid, evidence)
        complete = True
    except Exception as error:
        lines = [line for frame, line in traceback.walk_tb(error.__traceback__)
                 if frame.f_code.co_filename == __file__]
        evidence.rows.append(dict(stage="probe-exception-type", error_type=type(error).__name__,
                                  fixture_lines=lines[-8:]))
        evidence.observe("probe-exception", str(error))
        evidence.check("complete-observations", False)
    finally:
        signal.alarm(0)
        for subject in [app, observer]:
            if subject:
                try:
                    subject.close()
                except Exception as error:
                    evidence.observe("cleanup-exception", str(error))
                    evidence.check("clean-teardown", False)
        receipt = dict(complete=complete, compatible=complete and not evidence.failures,
                       failures=evidence.failures, observations=evidence.rows)
        (destination / "contract.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print("GTK password contract: " + ("compatible" if receipt["compatible"] else "BLOCKED; see redacted contract.json"))
    if not receipt["compatible"]:
        print("Failed contract stages: " + ", ".join(receipt["failures"]))
    return 0 if receipt["compatible"] else 1


if __name__ == "__main__":
    sys.exit(main())
