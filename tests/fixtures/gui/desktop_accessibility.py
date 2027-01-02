"""Shared native desktop driver helpers; no application handlers are invoked."""
import sys
import time
import json
import ast
import re
import subprocess
import threading
from contextlib import contextmanager, closing
from contextvars import ContextVar
from collections import deque
from types import SimpleNamespace
from pathlib import Path

try:
    from gi.repository import GLib, Gio
except ImportError:  # display-free driver regressions also run on Windows
    GLib = Gio = None

ACCESS_ERRORS = (RuntimeError, LookupError) + ((GLib.Error,) if GLib else ())
_atspi = None
_deadline = ContextVar("desktop_observation_deadline", default=None)
_cache_retries = ContextVar("desktop_cache_retries", default=None)
_query_trace = ContextVar("desktop_query_trace", default=None)
_CHECKPOINT = object()
_connection = None
_connection_setup = None
# Batches, observations and reconnections share admission, including synchronous
# wire calls. Async slots remain occupied until call_finish(), even after teardown.
_gio_outstanding = set()


class _Deadline(Exception):
    pass


def remaining_ms(requests=1):
    until = _deadline.get()
    return 800 if until is None else min(800, int((until - time.monotonic()) * 1000) // requests)


def check_deadline():
    if remaining_ms() <= 0:
        raise _Deadline()


def native_timeout(milliseconds=None):
    milliseconds = max(1, remaining_ms() if milliseconds is None else milliseconds)
    if _atspi is not None:
        _atspi.setTimeout(milliseconds, milliseconds)


@contextmanager
def budget(seconds):
    until = time.monotonic() + seconds
    outer = _deadline.get()
    token = _deadline.set(min(until, outer) if outer is not None else until)
    # Share cooldowns across quick/empty find() attempts in one wait, but never
    # reuse snapshot data or suppress the first query of the next observation.
    retries_token = _cache_retries.set({}) if outer is None else None
    try:
        yield _deadline.get()
    finally:
        _deadline.reset(token)
        if retries_token is not None: _cache_retries.reset(retries_token)
        native_timeout()  # restore the enclosing wait, or the normal RPC limit


def outstanding_calls():
    # Count occupied slots, including abandoned requests awaiting call_finish.
    counts = {"total": len(_gio_outstanding)}
    for slot in _gio_outstanding:
        label = slot[0].label if isinstance(slot, tuple) else "sync"
        counts[label] = counts.get(label, 0) + 1
    return counts


@contextmanager
def recording_queries(observation, *, until=None):
    observation.update(query_count=0, queries=[])
    if until is not None:
        observation.update(deadline_monotonic_ms=round(until * 1000),
                           outstanding_before=outstanding_calls(), gio_cleanup=[])
    token = _query_trace.set(observation)
    try:
        yield
    finally:
        _query_trace.reset(token)
        if until is not None:
            observation.update(outstanding_after=outstanding_calls(),
                               remaining_ms=max(0, round((until - time.monotonic()) * 1000)))


def query(call, *args, operation=None, requests=1, endpoint=None):
    check_deadline()
    observation = _query_trace.get()
    started = time.monotonic()
    # libatspi 2.52's cache test may refresh an uncached state object even
    # after clear_cache_single(). Name/ChildCount/GetState can make two RPCs;
    # extended GetRoleName and GetChildAtIndex (two cache tests) can make three.
    # Reserve for the whole accessor, retaining the normal per-RPC cap while
    # time permits. A final late-reply check alone cannot bound that sequence.
    milliseconds = remaining_ms(requests)
    record = {"operation": operation or getattr(call, "__name__", type(call).__name__),
              "started_monotonic_ms": round(started * 1000), "timeout_ms": milliseconds,
              "request_limit": requests, "status": "ok"}
    if endpoint is not None:
        record["endpoint"] = endpoint
        if observation is not None and "gio_cleanup" in observation:
            record["outstanding"] = outstanding_calls()
    try:
        if milliseconds <= 0:
            raise _Deadline("insufficient budget for native request sequence")
        native_timeout(milliseconds)
        value = call(*args)
        check_deadline()  # a late reply cannot satisfy an acceptance observation
        return value
    except _Deadline:
        record["status"] = "deadline-exhausted"
        raise
    except Exception as error:
        record.update(status="error", error=str(error)[:400])
        if remaining_ms() <= 0:
            record["status"] = "deadline-exhausted"
            raise _Deadline(str(error)) from error
        raise
    finally:
        if observation is not None:
            record["elapsed_ms"] = round((time.monotonic() - started) * 1000)
            observation["query_count"] += 1
            observation["queries"].append(record)
            del observation["queries"][:-32]


def remember(errors, operation, error):
    if errors is not None:
        errors.append(operation + ": " + str(error))
        del errors[:-16]


def timestamp():
    return {"unix_ms": round(time.time() * 1000), "monotonic_ms": round(time.monotonic() * 1000)}


def assert_text(node, expected, observations, stage):
    # AT-SPI exposes GtkEntry (GtkEditable), not its internal GtkText. GTK 4.14's
    # editable GetText clamps -1 to zero. CharacterCount supplies Unicode
    # character offsets, independent of UTF-8 bytes and UTF-16 code units.
    with budget(8):
        text = node.queryText()
        count = text.characterCount
        result = {**timestamp(), "stage": stage, "name": node.name, "role": node.getRoleName(),
                  "character_count": count, "range": [0, count], "expected": expected,
                  "actual": text.getText(0, count)}
        observations.append(result)  # keep the actual value even when the assertion fails
        assert count == len(expected) and result["actual"] == expected, stage + ": " + repr(result)


def assert_edit_state(node, expected, observations, stage, *, pid, expected_reference, caret=None, selections=None):
    """Live GtkEditable receipt, never a cached name or a text-setting action."""
    result = {**timestamp(), "stage": stage, "owned_pid": pid, "reference": reference(node),
              "expected": expected, "expected_caret": caret, "expected_selections": selections}
    observations.append(result)  # failures retain the actual native state too
    with budget(8), recording_queries(result):
        try:
            assert isinstance(node, WireNode) and reference(node) == expected_reference, "changed entry reference"
            assert node.owned_pid == pid, "unowned entry"
            state = node.validate("Service name", "text", result)
            result["focused"] = bool(state and state.contains(_atspi.STATE_FOCUSED))
            assert result["focused"], "entry is stale, defunct or unfocused"
            def read():
                count = node.characterCount
                position = node.caretOffset
                number = node.getNSelections()
                assert type(count) is int and count >= 0, "invalid character count"
                assert type(number) is int and number in [0, 1], "invalid GtkEditable selection count"
                ranges = [list(node.getSelection(i)) for i in range(number)]
                return dict(character_count=count, range=[0, count], actual=node.getText(0, count),
                            caret_offset=position, selection_count=number, selections=ranges)
            result.update(read())
            assert type(result["caret_offset"]) is int and 0 <= result["caret_offset"] <= result["character_count"], "invalid character caret"
            for start, end in result["selections"]:
                assert type(start) is int and type(end) is int and 0 <= start < end <= result["character_count"], "invalid selection range"
                assert result["caret_offset"] in [start, end], "caret disagrees with selection"
            assert result["character_count"] == len(expected) and result["actual"] == expected, "unexpected committed text"
            if caret is not None: assert result["caret_offset"] == caret, "unexpected character caret"
            if selections is not None: assert result["selections"] == selections, "unexpected selection"
            # A change during serial reads cannot certify an append precondition.
            result["verified"] = read()
            assert all(result[k] == v for k, v in result["verified"].items()), "entry changed during observation"
            final = result["final_identity"] = {}
            state = node.validate("Service name", "text", final)
            final["focused"] = bool(state and state.contains(_atspi.STATE_FOCUSED))
            assert final["focused"], "entry focus or identity changed during observation"
            assert reference(node) == expected_reference, "changed entry reference"
            check_deadline()
            return result
        except Exception as error:
            result["error"] = str(error)
            raise


class Trace:
    """Write-through diagnostics survive a failed first lookup or driver timeout."""
    def __init__(self, path):
        self.path = path
        self.last_tree = None
        self.click_context = {}

    def emit(self, stage, **values):
        record = {**timestamp(), "stage": stage, **values}
        with self.path.open("a", encoding="utf-8") as output:
            output.write(json.dumps(record, ensure_ascii=False) + "\n")

    def tree(self, observation):
        # Discovery includes per-attempt timings, even for an unchanged tree.
        if self.click_context: observation = {**self.click_context, **observation}
        if observation != self.last_tree:
            self.last_tree = observation
            self.emit("accessibility-tree", **observation)

    @contextmanager
    def click(self, *, chooser_request=None, **details):
        # Keep file I/O out of the gap between live validation and seat input.
        started = time.monotonic()
        previous = self.click_context
        self.click_context = dict(click_started_monotonic_ms=round(started * 1000), chooser_request=chooser_request)
        details.update(self.click_context)
        phases = []
        def flush(status, **failure):
            elapsed = round((time.monotonic() - started) * 1000)
            for phase in phases:
                self.emit("click-validation", **details, **phase)
            self.emit("click", **details, status=status, elapsed_ms=elapsed, **failure)
        try:
            yield phases
        except BaseException as error:
            try:
                flush("error", error=repr(error)[:400])
            except BaseException:
                pass  # A diagnostic write failure must not replace the click failure.
            raise
        else:
            flush("ok")
        finally:
            self.click_context = previous


def bus_diagnostics(trace, pid):
    # Failure-only independent bus observation, before terminating the app.
    # The bus daemon can report an owned connection even if GTK cannot service
    # its root/cache objects. This never retries or satisfies an acceptance wait.
    until = time.monotonic() + 3
    def command(stage, *args):
        remaining = until - time.monotonic()
        if remaining <= 0:
            trace.emit("bus-probe-budget-exhausted", owned_pid=pid)
            return None
        try:
            result = subprocess.run(["gdbus", *args], capture_output=True, text=True,
                                    timeout=min(0.8, remaining))
            trace.emit(stage, owned_pid=pid, arguments=list(args), status=result.returncode,
                       stdout=result.stdout, stderr=result.stderr)
            return result.stdout if result.returncode == 0 else None
        except subprocess.TimeoutExpired as error:
            partial = {key: value.decode("utf-8", "replace") if isinstance(value, bytes) else value
                       for key, value in {"stdout": error.stdout, "stderr": error.stderr}.items()}
            trace.emit(stage, owned_pid=pid, arguments=list(args), error=str(error), **partial)
            return None
        except OSError as error:
            trace.emit(stage, owned_pid=pid, arguments=list(args), error=str(error))
            return None
    def call(stage, address, destination, path, method, *args):
        return command(stage, "call", *address, "--dest", destination,
                       "--object-path", path, "--method", method, *args)
    raw = call("a11y-bus-address", ["--session"], "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus.GetAddress")
    if raw is None: return
    try:
        address = ["--address", ast.literal_eval(raw)[0]]
        raw = call("a11y-bus-names", address, "org.freedesktop.DBus", "/org/freedesktop/DBus",
                   "org.freedesktop.DBus.ListNames")
        if raw is None: return
        names = ast.literal_eval(raw)[0]
    except (ValueError, SyntaxError, IndexError) as error:
        trace.emit("a11y-bus-parse-error", error=str(error))
        return
    owned = []
    checked = 0
    candidates = [name for name in names if name.startswith(":")]
    for name in candidates:
        if time.monotonic() >= until: break
        raw = call("a11y-service-pid", address, "org.freedesktop.DBus", "/org/freedesktop/DBus",
                   "org.freedesktop.DBus.GetConnectionUnixProcessID", name)
        if raw is None: continue
        match = re.fullmatch(r"\(uint32 (\d+),\)\s*", raw)
        if match is None:
            trace.emit("a11y-service-pid-parse-error", service=name, stdout=raw)
            continue
        checked += 1
        if int(match[1]) == pid: owned.append(name)
    trace.emit("owned-a11y-services", owned_pid=pid, services=owned, checked=checked,
               candidates=len(candidates), complete=checked == len(candidates))
    for name in owned:
        for path in ["/org/a11y/atspi/accessible/root", "/org/a11y/atspi/cache"]:
            command("a11y-service-objects", "introspect", *address, "--dest", name, "--object-path", path, "--xml")


def pump():
    # Dispatch client-side registration/cache/removal signals as well as doing
    # live RPCs. A synchronous polling client must still service its GLib context.
    if GLib is not None:
        context = GLib.MainContext.default()
        for _ in range(32):
            check_deadline()
            if not context.pending(): break
            context.iteration(False)


def wait(check, *, description, seconds=8, process=None, errors=None):
    print("awaiting " + description, file=sys.stderr, flush=True)
    with budget(seconds) as until:
        try:
            while time.monotonic() < until:
                pump()
                try:
                    value = check()
                    check_deadline()
                    if value: return value
                except ACCESS_ERRORS as error:
                    remember(errors, description, error)
                if process is not None and process.poll() is not None:
                    raise AssertionError("owned process exited while awaiting " + description + ": " + str(process.returncode))
                time.sleep(min(0.05, max(0, until - time.monotonic())))
        except _Deadline:
            pass
    raise TimeoutError("observation deadline awaiting " + description + "; recent accessibility errors: " + str(errors or []))


def children(node, errors=None, count=None, *, checkpoints=False, references=True):
    if references and isinstance(node, WireNode):
        if checkpoints: yield _CHECKPOINT
        try:
            refs = query(child_references, node, operation="GetChildren")
            for ref in refs:
                if checkpoints: yield _CHECKPOINT
                try:
                    yield node.child(ref)
                except ACCESS_ERRORS as error:
                    remember(errors, "GetChildren child reference", error)
        except ACCESS_ERRORS as error:
            remember(errors, "GetChildren", error)
        return
    # A disappearing child must not abort traversal of the remaining siblings.
    # pyatspi's sequence iterator stops at the first invalid child index.
    try:
        if count is None:
            if checkpoints: yield _CHECKPOINT
            count = query(lambda: node.childCount, operation="ChildCount", requests=1 if isinstance(node, WireNode) else 2)
    except ACCESS_ERRORS as error:
        remember(errors, "ChildCount", error)
        return
    if count < 0:
        remember(errors, "ChildCount", RuntimeError("transient negative child count: " + str(count)))
        return
    for index in range(count):
        if checkpoints: yield _CHECKPOINT
        try:
            child = query(node.getChildAtIndex, index, operation="GetChildAtIndex " + str(index), requests=1 if isinstance(node, WireNode) else 3)
        except ACCESS_ERRORS as error:
            remember(errors, "GetChildAtIndex " + str(index), error)
            continue
        if child is not None:
            yield child


def walk(node, depth=0, errors=None, child_count=None):
    if depth > 24:
        return
    check_deadline()
    yield node
    for child in children(node, errors, child_count):
        yield from walk(child, depth + 1, errors)


def desktop(pyatspi):
    # libatspi normally grants new applications a 15 s synchronous RPC grace
    # period. Keep individual queries inside the driver's observation deadline.
    global _atspi
    _atspi = pyatspi
    native_timeout()
    root = pyatspi.Registry.getDesktop(0)
    # Also set each application's mask in find(): inheritance from the desktop
    # requires a known accessible Parent, absent from a failed GetItems cache.
    root.setCacheMask(pyatspi.cache.NAME | pyatspi.cache.ROLE)
    return root


def reference(node):
    # Public Atspi.Object fields, not a widget ID or an inferred object path.
    application = getattr(node, "app", None)
    service, path = getattr(application, "bus_name", None), getattr(node, "path", None)
    return (service, path) if service and path else None


def connect_bus():
    # GLib 2.80's synchronous constructors perform an internal Hello with the
    # default timeout and NO cancellable. Bound the caller's wait, including
    # first session connection and reconnection, independently of GIO. Only GIO
    # runs in this daemon; libatspi and acceptance checks stay on the driver.
    global _connection_setup
    check_deadline()
    if _connection_setup is not None and _connection_setup.is_alive():
        raise RuntimeError("previous GIO connection setup still pending; using live tree")
    until = time.monotonic() + remaining_ms() / 1000
    ready, lock = threading.Event(), threading.Lock()
    cancellable = Gio.Cancellable.new()
    result = {"abandoned": False, "value": None, "error": None, "stage": "session bus connection"}

    def begin(stage):
        # Serialize stage admission with caller abandonment. A returning GIO
        # call can outlive cancellation, and a timed wait can finish while the
        # clock still reports budget. Neither permits starting another stage.
        # Release the lock before GIO so an uncancellable call cannot hold up
        # the caller; an admitted constructor owns any late-result cleanup.
        with lock:
            if result["abandoned"]:
                raise RuntimeError("GIO connection setup abandoned before " + stage)
            value = int((until - time.monotonic()) * 1000)
            if value <= 0:
                raise RuntimeError("GIO connection setup deadline exhausted before " + stage)
            result["stage"] = stage
            return value

    def close_late(connection):
        if connection is not None:
            connection.close(None, None, None)  # asynchronous; never close the shared session bus

    def connect():
        connection, error = None, None
        try:
            begin("session bus connection")
            session = Gio.bus_get_sync(Gio.BusType.SESSION, cancellable)
            address_timeout = begin("accessibility bus address")
            address = session.call_sync("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress",
                                        None, GLib.VariantType.new("(s)"), Gio.DBusCallFlags.NONE,
                                        address_timeout, cancellable).unpack()[0]
            begin("accessibility bus connection")
            connection = Gio.DBusConnection.new_for_address_sync(address,
                Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
                None, cancellable)
        except Exception as failure:  # propagate worker failures to the polling driver
            error = failure
        with lock:
            if result["abandoned"]:
                late = connection
            else:
                result.update(value=connection, error=error)
                late = None
            ready.set()
        close_late(late)

    _connection_setup = threading.Thread(target=connect, daemon=True, name="gui-a11y-bus-setup")
    _connection_setup.start()
    ready.wait(max(0, until - time.monotonic()))
    with lock:
        result["abandoned"] = True
        connection = result.pop("value")
        expired = not ready.is_set() or time.monotonic() >= until
    if expired:
        cancellable.cancel()
        close_late(connection)
        message = "GIO connection setup timed out during " + result["stage"] + "; using live tree"
        if remaining_ms() <= 0:
            raise _Deadline(message)
        raise RuntimeError(message)
    if result["error"] is not None:
        raise result["error"]
    return connection


def bus_call(service, path, interface, method, parameters, signature):
    global _connection
    if Gio is None:
        raise RuntimeError("GIO D-Bus unavailable")
    if len(_gio_outstanding) >= 32:
        raise RuntimeError("shared GIO outstanding operation limit exceeded")
    admission = object()
    _gio_outstanding.add(admission)
    try:
        if _connection is None or _connection.is_closed():
            _connection = None
            _connection = connect_bus()
        values = query(_connection.call_sync, service, path, interface, method, parameters,
                     GLib.VariantType.new(signature), Gio.DBusCallFlags.NONE, max(1, remaining_ms()), None,
                     operation=interface + "." + method, endpoint={"service": service, "path": path}).unpack()
        # GetSelection has TWO top-level outputs (ii), not one struct ((ii)).
        return values[0] if len(values) == 1 else values
    finally:
        _gio_outstanding.discard(admission)


def cache_items(application):
    # This protocol endpoint is specified by AT-SPI; widget paths come from the
    # reply. GTK 4.14 registers it only after the asynchronous Embed reply.
    return bus_call(reference(application)[0], "/org/a11y/atspi/cache", "org.a11y.atspi.Cache",
                    "GetItems", None, "(a((so)(so)(so)iiassusau))")


def child_references(node):
    service, path = reference(node)
    return bus_call(service, path, "org.a11y.atspi.Accessible", "GetChildren", None, "(a(so))")


def process_id(node):
    # libatspi 2.52's get_process_id() uses libdbus timeout -1, ignoring
    # setTimeout. Ask the same accessibility bus daemon with an explicit bound;
    # never fall back to that unbounded call, including for retained modals.
    service = getattr(getattr(node, "app", None), "bus_name", None)
    if not service:
        raise RuntimeError("accessible application has no bus name for ownership lookup")
    if GLib is None:
        raise RuntimeError("GIO D-Bus unavailable")
    return bus_call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                    "GetConnectionUnixProcessID", GLib.Variant("(s)", (service,)), "(u)")


def wire_node(ref, application, scope):
    # No private libatspi constructors or fabricated GTK paths. Older clients
    # without GIO retain indexed traversal, including its error diagnostics.
    if GLib is None: return None
    owner = reference(application)
    if (not isinstance(ref, (tuple, list)) or len(ref) != 2 or owner is None or
            not isinstance(ref[0], str) or
            ref[0] != owner[0] or not ref[0].startswith(":") or
            not isinstance(ref[1], str) or re.fullmatch(r"/(?:[A-Za-z0-9_]+(?:/[A-Za-z0-9_]+)*)?", ref[1]) is None or
            ref[1] in ["/null", "/org/a11y/atspi/null"]):
        raise RuntimeError("foreign or invalid application reference mismatch")
    return WireNode(tuple(ref), application, scope)


class WireState:
    def __init__(self, words):
        if (not isinstance(words, (tuple, list)) or len(words) != 2 or
                any(type(w) is not int or not 0 <= w <= 0xffffffff for w in words)):
            raise RuntimeError("invalid GetState reply")
        self.bits = words[0] | (words[1] << 32)

    def contains(self, state):
        return bool(self.bits & (1 << int(state)))


class WireNode:
    """Only the public AT-SPI operations used by these acceptance fixtures.

    Every call is one bounded wire request. No object cache, event emulation,
    private libatspi ABI or application callback is involved.
    """
    def __init__(self, ref, application, scope):
        self.app, self.path = application.app, ref[1]
        self.application, self.scope = application, scope
        self.identity = None
        self.parent_hints = ()  # bounded identities only; never live evidence

    def child(self, ref):
        node = wire_node(ref, self.application, self.scope)
        node.parent_hints = (reference(self), *self.parent_hints)[:25]
        return node

    def rpc(self, interface, method, signature, parameters=None):
        return bus_call(reference(self)[0], self.path, interface, method, parameters, signature)

    def properties(self):
        return self.rpc("org.freedesktop.DBus.Properties", "GetAll", "(a{sv})",
                        GLib.Variant("(s)", ("org.a11y.atspi.Accessible",)))

    def get_property(self, interface, name):
        return self.rpc("org.freedesktop.DBus.Properties", "Get", "(v)",
                        GLib.Variant("(ss)", ("org.a11y.atspi." + interface, name)))

    @property
    def name(self): return self.properties()["Name"]

    @property
    def parent(self):
        ref = self.get_property("Accessible", "Parent")
        if tuple(ref) == ("", "/org/a11y/atspi/null"): return None
        return wire_node(ref, self.application, self.scope)

    @property
    def childCount(self): return self.get_property("Accessible", "ChildCount")

    def getChildAtIndex(self, index):
        ref = self.rpc("org.a11y.atspi.Accessible", "GetChildAtIndex", "((so))", GLib.Variant("(i)", (index,)))
        return self.child(ref)

    def getRoleName(self):
        number = self.rpc("org.a11y.atspi.Accessible", "GetRole", "(u)")
        return wire_role(number)

    def getState(self):
        return WireState(self.rpc("org.a11y.atspi.Accessible", "GetState", "(au)"))

    def clear_cache_single(self): pass  # only path hints survive; live replies never do

    def parent_links(self):
        links, seen, child = {}, {reference(self)}, reference(self)
        for ref in self.parent_hints[:25]:
            wire_node(ref, self.application, self.scope)
            parent = tuple(ref)
            if parent in seen: raise RuntimeError("cyclic accessible ancestry hint")
            seen.add(parent)
            links[child], child = parent, parent
        return links

    def live_parents(self, first_parent, *, pipeline=True, prefetched=None):
        # Hints identify only this candidate's bounded path. Each edge still
        # comes from GetAll or a new live Parent reply, including repeat input.
        links = self.parent_links() if pipeline else {}
        wire_node(first_parent, self.application, self.scope)
        current = tuple(first_parent)
        if reference(self) in links and current != links[reference(self)]:
            raise RuntimeError("changed accessible ancestry hint")
        yield first_parent
        owner = reference(self.application)
        while current != owner:
            if prefetched is not None and current in prefetched:
                parent = prefetched[current]
                wire_node(parent, self.application, self.scope)
                parent = tuple(parent)
                if current in links and parent != links[current]:
                    raise RuntimeError("changed accessible ancestry hint")
                yield parent
                current = parent
                continue
            if current not in links:
                # Unknown identities keep the existing authoritative live path
                # and the same deadline. Never speculate beyond a missing link.
                parent = wire_node(current, self.application, self.scope).get_property("Accessible", "Parent")
                yield parent
                current = tuple(parent)
                continue
            # Discovery reserves four slots. Reuse its existing global admission
            # and cancellation owner; no extra tasks or unbounded fan-out.
            with GioCalls("ancestry", limit=4) as batch:
                planned, requests = current, []
                for _ in range(4):
                    if planned == owner or (prefetched is not None and planned in prefetched): break
                    ancestor = wire_node(planned, self.application, self.scope)
                    batch.add(planned, ancestor, "org.freedesktop.DBus.Properties", "Get",
                              GLib.Variant("(ss)", ("org.a11y.atspi.Accessible", "Parent")), "(v)")
                    requests.append(planned)
                    if planned not in links: break
                    planned = links[planned]
                for ref in requests:
                    if ref != current: raise RuntimeError("changed accessible ancestry hint")
                    parent = batch.take(ref)
                    wire_node(parent, self.application, self.scope)
                    parent = tuple(parent)
                    if ref in links and parent != links[ref]:
                        raise RuntimeError("changed accessible ancestry hint")
                    yield parent
                    current = parent

    def validate(self, name, role, record, *, pid_checked=False):
        # Every independent identity/state/attachment read is current. Keep
        # dependent Parent links live too; no discovery/cache hint proves them.
        accessible = "org.a11y.atspi.Accessible"
        state = None
        prefetched = {}
        require_modal = getattr(self.scope, "require_modal", None)
        guarded_scope = self.scope if require_modal is not None else None
        if guarded_scope is not None:
            wire_node(reference(guarded_scope), self.application, self.scope)
        if pid_checked:
            # Snapshot's explicit start/end PID checks and serial root guard
            # surround its separately batched full-tree evidence. Keep that
            # established request/cancellation lifecycle unchanged.
            props, live_role = self.properties(), self.getRoleName()
        else:
            with GioCalls("validation") as batch:
                batch.add("properties", self, "org.freedesktop.DBus.Properties", "GetAll",
                          GLib.Variant("(s)", (accessible,)), "(a{sv})")
                batch.add("role", self, accessible, "GetRole", None, "(u)")
                batch.add("state", self, accessible, "GetState", None, "(au)")
                expected_pid = getattr(self, "owned_pid", getattr(guarded_scope, "owned_pid", None))
                if expected_pid is not None:
                    daemon = SimpleNamespace(app=SimpleNamespace(bus_name="org.freedesktop.DBus"), path="/org/freedesktop/DBus")
                    batch.add("pid", daemon, "org.freedesktop.DBus", "GetConnectionUnixProcessID",
                              GLib.Variant("(s)", (reference(self)[0],)), "(u)")
                # Known references establish no evidence, but their independent
                # live Parent reads can share the metadata service turn. Respect
                # discovery's shared admission; unadmitted edges retain the
                # four-slot pipeline below. Attachment stays last.
                planned = []
                for ref in self.parent_links():
                    if ref in (reference(self), reference(self.application)): continue
                    if len(_gio_outstanding) >= 32: break
                    ancestor = wire_node(ref, self.application, self.scope)
                    batch.add(("parent", ref), ancestor, "org.freedesktop.DBus.Properties", "Get",
                              GLib.Variant("(ss)", (accessible, "Parent")), "(v)")
                    planned.append(ref)
                props, live_role = batch.take("properties"), wire_role(batch.take("role"))
                state = WireState(batch.take("state"))
                if expected_pid is not None and batch.take("pid") != expected_pid:
                    raise RuntimeError("unowned live control")
                prefetched = {ref: batch.take(("parent", ref)) for ref in planned}
        if (not isinstance(props, dict) or not isinstance(props.get("Name"), str) or "Parent" not in props):
            raise RuntimeError("invalid GetAll validation reply")
        record.update(live_name=props["Name"], live_role=live_role)
        if (name is not None and record["live_name"] != name) or (role is not None and record["live_role"] != role):
            record["validation"] = "stale"
            return False
        if state is None: state = self.getState()
        if state.contains(_atspi.STATE_DEFUNCT):
            record["validation"] = "defunct-or-unavailable"
            return False
        # Validate only Parent links, never names/roles or indexed children of
        # unrelated ancestors. All links must reach this lookup's owned root
        # through its exact window scope; then confirm current top-level visibility.
        owner, scope = reference(self.application), reference(self.scope)
        current, seen, scoped, top = reference(self), set(), False, None
        record["live_ancestry"] = []
        with closing(self.live_parents(props["Parent"], pipeline=not pid_checked, prefetched=prefetched)) as parents:
            for _ in range(25):
                scoped = scoped or current == scope
                if current == owner: break
                if current in seen: raise RuntimeError("cyclic accessible ancestry")
                seen.add(current)
                parent = next(parents)
                wire_node(parent, self.application, self.scope)  # reject null/foreign links
                parent = tuple(parent)
                record["live_ancestry"].append({"child": current, "parent": parent})
                top, current = current, parent
        if current != owner or not scoped:
            raise RuntimeError("detached or foreign accessible scope")
        if guarded_scope is not None:
            # Recheck scope identity after all descendant ancestry replies.
            # For dialogs, input also requires the late showing and modal bits.
            kind = "modal" if require_modal else "control"
            with GioCalls(kind + "-validation", limit=4) as batch:
                batch.add("properties", guarded_scope, "org.freedesktop.DBus.Properties", "GetAll",
                          GLib.Variant("(s)", (accessible,)), "(a{sv})")
                batch.add("role", guarded_scope, accessible, "GetRole", None, "(u)")
                batch.add("state", guarded_scope, accessible, "GetState", None, "(au)")
                scope_props = batch.take("properties")
                scope_role, scope_state = wire_role(batch.take("role")), WireState(batch.take("state"))
            if not isinstance(scope_props, dict) or not isinstance(scope_props.get("Name"), str) or "Parent" not in scope_props:
                raise RuntimeError("invalid " + kind + " GetAll reply")
            scope_record = record[kind + "_scope"] = dict(live_name=scope_props["Name"], live_role=scope_role,
                                                          validation="stale", defunct=scope_state.contains(_atspi.STATE_DEFUNCT))
            if require_modal:
                # GTK 4.14 reports ACTIVE only for APPLICATION, not DIALOG.
                scope_record.update(modal=scope_state.contains(_atspi.STATE_MODAL),
                                    showing=scope_state.contains(_atspi.STATE_SHOWING),
                                    active=scope_state.contains(_atspi.STATE_ACTIVE))
            if ((scope_props["Name"], scope_role) != guarded_scope.identity or scope_record["defunct"] or
                    (require_modal and (scope_role != "dialog" or not scope_record["modal"] or not scope_record["showing"]))):
                raise RuntimeError("stale or unavailable " + kind + " scope")
            # Reprove the exact scope's attachment. The earlier chain supplies
            # identities only; every tail edge starts at this late GetAll's Parent.
            tail = record["live_ancestry"][next(i for i, edge in enumerate(record["live_ancestry"]) if edge["child"] == scope):]
            guard = wire_node(scope, self.application, self.application)
            guard.parent_hints = tuple(edge["parent"] for edge in tail)
            with closing(guard.live_parents(scope_props["Parent"], pipeline=not pid_checked)) as parents:
                for edge in tail:
                    parent = next(parents)
                    wire_node(parent, self.application, self.scope)
                    if tuple(parent) != edge["parent"]:
                        raise RuntimeError("changed " + kind + " scope ancestry")
        # Check attachment after the dependent ancestry reads, so a window
        # removed during validation cannot reuse its earlier visible membership.
        attachments = child_references(self.application)
        if not isinstance(attachments, (tuple, list)): raise RuntimeError("invalid root GetChildren reply")
        for ref in attachments: wire_node(ref, self.application, self.scope)
        if top is not None and top not in [tuple(r) for r in attachments]:
            raise RuntimeError("detached accessible window")
        if guarded_scope is not None: scope_record["validation"] = "live"
        self.identity = (record["live_name"], record["live_role"])
        self.parent_hints = tuple(edge["parent"] for edge in record["live_ancestry"])
        record["validation"] = "live"
        return state

    def checked_call(self, interface, method, signature, parameters):
        with budget(8):
            name, role = self.identity or (None, None)
            if not self.validate(name, role, {}): raise RuntimeError("stale or defunct native control")
            return self.rpc(interface, method, signature, parameters)

    # Keep the existing driver actions and outcome assertions on the real GTK
    # endpoint. Unsupported operations fail at the wire; nothing is simulated.
    def queryAction(self): return self
    def queryComponent(self): return self
    def queryText(self): return self
    def queryEditableText(self): return self

    def doAction(self, index):
        return self.checked_call("org.a11y.atspi.Action", "DoAction", "(b)", GLib.Variant("(i)", (index,)))

    def getExtents(self, coordinates):
        x, y, width, height = self.checked_call("org.a11y.atspi.Component", "GetExtents", "((iiii))",
                                               GLib.Variant("(u)", (int(coordinates),)))
        return SimpleNamespace(x=x, y=y, width=width, height=height)

    @property
    def characterCount(self): return self.get_property("Text", "CharacterCount")

    @property
    def caretOffset(self): return self.get_property("Text", "CaretOffset")

    def getNSelections(self):
        return self.rpc("org.a11y.atspi.Text", "GetNSelections", "(i)")

    def getSelection(self, index):
        return self.rpc("org.a11y.atspi.Text", "GetSelection", "(ii)", GLib.Variant("(i)", (index,)))

    def getText(self, start, end):
        return self.rpc("org.a11y.atspi.Text", "GetText", "(s)", GLib.Variant("(ii)", (start, end)))

    def getCharacterExtents(self, offset, coordinates):
        return self.checked_call("org.a11y.atspi.Text", "GetCharacterExtents", "(iiii)",
                                 GLib.Variant("(iu)", (offset, int(coordinates))))

    def getOffsetAtPoint(self, x, y, coordinates):
        return self.checked_call("org.a11y.atspi.Text", "GetOffsetAtPoint", "(i)",
                                 GLib.Variant("(iiu)", (x, y, int(coordinates))))

    def setTextContents(self, text):
        return self.checked_call("org.a11y.atspi.EditableText", "SetTextContents", "(b)", GLib.Variant("(s)", (text,)))


class BulkLookup:
    """One attempt's metadata hints; never an authority for absence or actions."""
    def __init__(self, application, tree, errors, receipt):
        self.application = reference(application)
        self.source = application
        self.tree = tree
        self.errors = errors
        self.items = {}
        self.receipt = receipt
        retries = _cache_retries.get()
        schedule = {"at": 0, "delay": 0.25}
        self.retry = retries.setdefault(self.application, schedule) if retries is not None else schedule
        self.attempted = set()
        self.cache_pending = None
        receipt.update(status="unavailable", items=0, resolved_edges=0, get_children=0, indexed_children=0, metadata_reads=0,
                       cache_attempts=0, cache_queries=[])
        self.enabled = self.application is not None
        self.get_children = self.enabled
        self.refresh()
        # An unexported cache still leaves a usable GIO connection. A failed
        # connection setup must retain the original libatspi compatibility path.
        if self.enabled and _connection is not None and not _connection.is_closed():
            self.tree = wire_node(reference(tree), application, tree) or tree
        receipt["resolution"] = "owned-wire-references" if isinstance(self.tree, WireNode) else "indexed-interfaces"

    def refresh(self, batch=None):
        # GTK can export/populate its cache while the live walk is in progress.
        # Do not restart that walk, or let fast errors/partial snapshots turn it
        # into a cache-only poll. Cool down after each completed request.
        if not self.enabled: return False
        if self.cache_pending is None and time.monotonic() < self.retry["at"]:
            if not self.receipt["cache_attempts"]: self.receipt["status"] = "cache-cooldown"
            return False
        check_deadline()
        receipt = self.receipt
        if self.cache_pending is None:
            started = time.monotonic()
            attempt = {**timestamp(), "status": "querying-cache"}
            receipt["cache_queries"].append(attempt)
            del receipt["cache_queries"][:-16]
            receipt["cache_attempts"] += 1
            receipt.update(status="querying-cache", phase="Cache.GetItems")
            if batch is not None:
                key = ("cache", receipt["cache_attempts"])
                endpoint = SimpleNamespace(app=self.source.app, path="/org/a11y/atspi/cache")
                batch.add(key, endpoint, "org.a11y.atspi.Cache", "GetItems", None, "(a((so)(so)(so)iiassusau))")
                self.cache_pending = (key, started, attempt)
                return False
        else:
            key, started, attempt = self.cache_pending
            if key not in batch.replies and time.monotonic() < batch.pending[key][1]: return False
        try:
            rows = batch.take(key) if self.cache_pending is not None else query(cache_items, self.source, operation="Cache.GetItems")
            items = {}
            if not isinstance(rows, (tuple, list)): raise RuntimeError("unsupported Cache.GetItems row format")
            for row in rows:
                check_deadline()
                if (not isinstance(row, (tuple, list)) or len(row) != 10 or
                        any(not isinstance(row[i], (tuple, list)) or len(row[i]) != 2 for i in [0, 1, 2]) or
                        not isinstance(row[3], int) or not isinstance(row[4], int) or
                        not isinstance(row[6], str) or not isinstance(row[7], int)):
                    raise RuntimeError("unsupported Cache.GetItems row format")
                if any(not isinstance(part, str) for i in [0, 1, 2] for part in row[i]):
                    raise RuntimeError("unsupported Cache.GetItems reference format")
                # Flattened fields: ref, app, parent, index, count, interfaces,
                # name, numeric role, description, states. Children can be lazy.
                ref, owner = tuple(row[0]), tuple(row[1])
                if owner == self.application and ref[0] == self.application[0]:
                    items[ref] = row
            self.items = items
            receipt.update(status="snapshot", items=len(self.items))
            attempt.update(status="snapshot", items=len(self.items))
        except _Deadline as error:
            receipt.update(status="deadline-exhausted", error=str(error)[:400] or "deadline during Cache.GetItems")
            attempt.update(status="deadline-exhausted", error=receipt["error"])
            raise
        except ACCESS_ERRORS as error:
            self.items.clear()
            receipt.update(status="live-fallback", items=0, error=str(error)[:400])
            attempt.update(status="live-fallback", error=receipt["error"])
            remember(self.errors, "Cache.GetItems; using live tree", error)
        finally:
            self.cache_pending = None
            attempt["elapsed_ms"] = round((time.monotonic() - started) * 1000)
            self.retry["at"] = time.monotonic() + self.retry["delay"]
            self.retry["delay"] = min(1, self.retry["delay"] * 2)
            receipt["cache_retry_monotonic_ms"] = round(self.retry["at"] * 1000)
        return True

    def close_cache(self):
        if self.cache_pending is not None:
            _, started, attempt = self.cache_pending
            attempt.update(status="deadline-exhausted" if remaining_ms() <= 0 else "cancelled",
                           elapsed_ms=round((time.monotonic() - started) * 1000))
            self.cache_pending = None

    def metadata(self, node):
        row = self.items.get(reference(node))
        if row is None: return None
        return {"name": row[6], "role": row[7], "source": "Cache.GetItems"}

    def candidates(self, name, role):
        expected_role = role_number(role)
        scope = reference(self.tree)
        for ref, row in self.items.items():
            check_deadline()
            if row[6] != name or (role is not None and row[7] != expected_role): continue
            chain, seen, current = [], set(), ref
            while current != scope and current in self.items and current not in seen and len(chain) < 24:
                seen.add(current)
                item = self.items[current]
                chain.append((current, item[3]))
                current = tuple(item[2])
            if current != scope: continue  # foreign window, missing ancestry or cycle
            hint = (tuple(chain), row[6], row[7])
            if hint in self.attempted: continue
            self.attempted.add(hint)  # unchanged stale hints must not starve the live walk
            node = self.tree
            try:
                self.receipt["phase"] = "resolve-candidate"
                if isinstance(self.tree, WireNode):
                    node = wire_node(ref, self.source, self.tree.scope)
                    # Retain the connected row identities, including any known
                    # links above a modal scope. Missing rows end the hint only.
                    current, parents, seen = ref, [], {ref}
                    while current != self.application and current in self.items and len(parents) < 25:
                        current = tuple(self.items[current][2])
                        if current in seen: raise RuntimeError("cyclic accessible ancestry hint")
                        wire_node(current, self.source, self.tree.scope)
                        seen.add(current)
                        parents.append(current)
                    node.parent_hints = tuple(parents)
                    yield node
                    continue
                for expected, index in reversed(chain):
                    if index < 0: raise RuntimeError("transient cached index")
                    node = query(node.getChildAtIndex, index, operation="candidate GetChildAtIndex " + str(index), requests=3)
                    self.receipt["resolved_edges"] += 1
                    if node is None or reference(node) != expected:
                        raise RuntimeError("cached index reference mismatch")
                yield node
            except ACCESS_ERRORS as error:
                remember(self.errors, "bulk candidate; using live tree", error)
                self.receipt["candidate_error"] = str(error)[:400]

    def children(self, node, count=None):
        refs = None
        if self.get_children and reference(node) is not None:
            yield _CHECKPOINT
            try:
                self.receipt["phase"] = "GetChildren"
                self.receipt["get_children"] += 1
                refs = query(child_references, node, operation="GetChildren")
                if not isinstance(self.tree, WireNode): refs = [tuple(ref) for ref in refs]
                count = len(refs)
            except ACCESS_ERRORS as error:
                # UnknownMethod/UnknownObject and timeouts are observable and
                # fall back to bounded live ChildCount/GetChildAtIndex calls.
                self.get_children = False
                self.receipt["children_error"] = str(error)[:400]
                remember(self.errors, "GetChildren; using indexed live tree", error)
        if refs is not None and isinstance(self.tree, WireNode):
            for ref in refs:
                yield _CHECKPOINT
                try:
                    child = wire_node(ref, self.source, self.tree.scope)
                    self.receipt["resolved_edges"] += 1
                    yield child
                except ACCESS_ERRORS as error:
                    remember(self.errors, "GetChildren child reference", error)
            return
        for child in children(node, self.errors, count, checkpoints=True, references=False):
            if child is _CHECKPOINT:
                yield child
                continue
            self.receipt["indexed_children"] += 1
            if self.enabled and (reference(child) is None or reference(child)[0] != self.application[0]):
                remember(self.errors, "live child", RuntimeError("foreign application reference mismatch"))
                continue
            # Do not compare by enumerate position: children() tolerates holes.
            if refs is not None and reference(child) not in refs:
                remember(self.errors, "live child", RuntimeError("GetChildren reference mismatch"))
                continue
            yield child


def role_number(role):
    return getattr(_atspi, "ROLE_" + role.upper().replace(" ", "_"), None) if role else None


def live(node, name, role, record):
    if isinstance(node, WireNode): return node.validate(name, role, record)
    node.clear_cache_single()
    record["live_name"] = query(lambda: node.name, operation="live Name", requests=2)
    record["live_role"] = query(node.getRoleName, requests=3)
    if record["live_name"] != name or (role is not None and record["live_role"] != role):
        record["validation"] = "stale"
        return False
    state = query(node.getState, operation="GetState", requests=2)
    # STATES is deliberately uncached. contains() may do another GetState;
    # reset its timeout and record it independently of the preceding call.
    if _atspi is not None and query(state.contains, _atspi.STATE_DEFUNCT, operation="State.contains DEFUNCT"):
        record["validation"] = "defunct-or-unavailable"
        return False
    record["validation"] = "live"
    return state


def modal_scope(application, within, pid, errors, record):
    tree, name, role = within
    try:
        if pid is None or query(process_id, tree, operation="modal process identity") != pid:
            record["validation"] = "unowned"
            return False
        state = live(tree, name, role, record)
        if not state: return False
        owner, ref = reference(application), reference(tree)
        if owner is not None and (ref is None or ref[0] != owner[0]):
            record["validation"] = "foreign-application"
            return False
        if not query(state.contains, _atspi.STATE_MODAL, operation="State.contains MODAL"):
            record["validation"] = "not-modal"
            return False
        if isinstance(tree, WireNode):
            record["parent_query"] = "validated wire ancestry"
            return True  # validate() already checked current top-level membership
        # A retained proxy may still answer while its window is being removed.
        # Require membership in the application's CURRENT visible top levels.
        try:
            refs = query(child_references, application)
            attached = ref is not None and ref in [tuple(r) for r in refs]
            record["parent_query"] = "GetChildren"
        except ACCESS_ERRORS as error:
            remember(errors, "modal parent GetChildren; using indexed live tree", error)
            record["parent_query"] = "indexed-live-fallback"
            attached = any((ref is not None and reference(c) == ref) or (ref is None and c is tree)
                           for c in children(application, errors))
        if not attached:
            record["validation"] = "detached-window"
        return attached
    except ACCESS_ERRORS as error:
        record["error"] = str(error)
        remember(errors, "modal scope validation", error)
        return False


def search(tree, bulk, count, modal_action, name=None, role=None):
    if isinstance(tree, WireNode):
        try:
            with closing(wire_search(tree, bulk, modal_action, name, role)) as stream:
                yield from stream
        finally:
            bulk.close_cache()
        return
    # Visit siblings before descendants. Defer filesystem containers until the
    # rest of a modal dialog (including its action bar) has been examined.
    # Queue child iterators, not materialized siblings: validate child zero
    # before spending any serialized RPCs on the rest of a wide partial tree.
    queue, deferred = deque([(iter((tree,)), 0)]), deque()
    seen = set()
    file_roles = ["tree table", "table", "list", "list box", "directory pane"]
    file_roles += [role_number(r) for r in file_roles if role_number(r) is not None]
    while queue or deferred:
        check_deadline()
        if not queue:
            node, depth = deferred.popleft()
            queue.append((bulk.children(node), depth + 1))
            continue
        siblings, depth = queue[0]
        try:
            node = next(siblings)
        except StopIteration:
            queue.popleft()
            continue
        if node is _CHECKPOINT:
            yield _CHECKPOINT, None
            continue
        key = reference(node) or id(node)
        if key in seen: continue
        seen.add(key)
        record = {}
        try:
            # Snapshot absence/old metadata cannot hide a live control. Legacy
            # clients without references retain their libatspi metadata cache.
            if bulk.enabled: node.clear_cache_single()
            yield _CHECKPOINT, None
            bulk.receipt["phase"] = "live-metadata"
            bulk.receipt["metadata_reads"] += 1
            record["name"] = query(lambda: node.name, operation="Name", requests=2)
            yield _CHECKPOINT, None
            bulk.receipt["phase"] = "live-metadata"
            bulk.receipt["metadata_reads"] += 1
            record["role"] = query(node.getRoleName, requests=3)
        except ACCESS_ERRORS as error:
            record["error"] = str(error)
            remember(bulk.errors, "accessible metadata/validation", error)
        yield node, record
        if depth >= 24: continue
        if modal_action and record.get("role") in file_roles:
            deferred.append((node, depth))
        else:
            queue.append((bulk.children(node, count if node is tree else None), depth + 1))


def wire_search(tree, bulk, modal_action, name, role):
    """Lazy breadth-first discovery with bounded metadata/edge lookahead.

    Admit at most eight nodes and eight parent lists. Consume in tree order,
    and never wait on speculative work before yielding the current candidate.
    File containers remain deferred behind the modal action area.
    """
    accessible, properties = "org.a11y.atspi.Accessible", "org.freedesktop.DBus.Properties"
    sources, deferred, jobs = deque([{"nodes": iter((tree,)), "depth": 0}]), deque(), deque()
    seen, roles, sequence = set(), set(), 0
    file_roles = ["tree table", "table", "list", "list box", "directory pane"]
    # Reserve four slots for concurrent current identity/state/PID validation.
    with GioCalls("discovery", limit=28) as batch:
        def admit_roles():
            # Invalid metadata must never start a role request that no consumer
            # can use. Pipeline roles across the valid, already-ready jobs.
            for node, _, index, record in jobs:
                value, error = batch.replies.get(("metadata", index), (None, None))
                valid = record is not None or (error is None and isinstance(value, dict) and isinstance(value.get("Name"), str))
                if modal_action and index not in roles and valid:
                    bulk.receipt["metadata_reads"] += 1
                    batch.add(("role", index), node, accessible, "GetRole", None, "(u)")
                    roles.add(index)
        while sources or deferred or jobs:
            check_deadline()
            # A populated snapshot covering the whole visited path needs no
            # repeated bulk request. New live references (or a missing cache)
            # still permit refreshes; always finish an already admitted one.
            if (bulk.cache_pending is not None or not bulk.items or not seen.issubset(bulk.items)) and bulk.refresh(batch):
                for candidate in bulk.candidates(name, role):
                    yield candidate, bulk.metadata(candidate)
            if not sources and not jobs:
                sources.append(deferred.popleft())
            # Independent GetChildren requests can service several narrow
            # containers in one turn. Their replies are consumed in BFS order.
            for source in list(sources)[:8]:
                if "nodes" in source or "key" in source: continue
                if len(batch.pending) + len(batch.replies) >= 16: break
                sequence += 1
                source["key"] = key = ("children", sequence)
                bulk.receipt["get_children"] += 1
                batch.add(key, source["parent"], accessible, "GetChildren", None, "(a(so))")
            while sources and len(jobs) < 8 and len(batch.pending) + len(batch.replies) < 24:
                source = sources[0]
                if "nodes" not in source:
                    if "key" not in source: break
                    if jobs and source["key"] not in batch.replies: break
                    try:
                        refs = batch.take(source["key"])
                        if not isinstance(refs, (tuple, list)): raise RuntimeError("invalid GetChildren reply")
                        def resolved(refs=refs, parent=source["parent"]):
                            for ref in refs:
                                check_deadline()
                                try:
                                    node = parent.child(ref)
                                    bulk.receipt["resolved_edges"] += 1
                                    yield node
                                except ACCESS_ERRORS as error:
                                    remember(bulk.errors, "GetChildren child reference", error)
                        source["nodes"] = resolved()
                    except ACCESS_ERRORS as error:
                        bulk.receipt["children_error"] = str(error)[:400]
                        remember(bulk.errors, "GetChildren; using indexed live tree", error)
                        # Keep indexed fallback lazy, including wide trees.
                        source["nodes"] = children(source["parent"], bulk.errors, references=False)
                        source["indexed"] = True
                if source.get("indexed") and jobs: break
                try:
                    node = next(source["nodes"])
                except StopIteration:
                    sources.popleft()
                    continue
                ref = reference(node)
                if ref in seen: continue
                seen.add(ref)
                if len(seen) > 4096: raise RuntimeError("discovery node limit exceeded")
                sequence += 1
                key = ("metadata", sequence)
                if ref == bulk.application and role not in [None, "application"]:
                    record = {"role": role_number("application"), "source": "owned application"}
                else:
                    record = None
                    bulk.receipt["metadata_reads"] += 1
                    batch.add(key, node, properties, "GetAll", GLib.Variant("(s)", (accessible,)), "(a{sv})")
                jobs.append((node, source["depth"], sequence, record))
            admit_roles()
            if not jobs: continue
            node, depth, index, record = jobs.popleft()
            try:
                if record is None:
                    props = batch.take(("metadata", index))
                    if not isinstance(props, dict) or not isinstance(props.get("Name"), str):
                        raise RuntimeError("invalid GetAll metadata reply")
                    record = {"name": props["Name"], "source": "wire GetAll"}
                if modal_action:
                    admit_roles()
                    if index not in roles:
                        bulk.receipt["metadata_reads"] += 1
                        batch.add(("role", index), node, accessible, "GetRole", None, "(u)")
                    record["role"] = wire_role(batch.take(("role", index)))
            except ACCESS_ERRORS as error:
                if modal_action: batch.abandon(("role", index))
                record = {"error": str(error)}
                remember(bulk.errors, "accessible metadata/validation", error)
            roles.discard(index)
            yield _CHECKPOINT, None
            yield node, record
            if depth < 24:
                source = {"parent": node, "depth": depth + 1}
                (deferred if modal_action and record.get("role") in file_roles else sources).append(source)


def find(root, name, role=None, *, pid=None, errors=None, trace=None, within=None, required_state=None, hint=None):
    started = time.monotonic()
    roots = [(root, None)]
    query_errors = []
    observation = {"owned_pid": pid, "target": name, "required_role": role, "applications": [], "nodes": [], "bulk": []}
    if required_state is not None: observation["required_state"] = int(required_state)
    found = None
    visited = []
    exhausted = False
    wait_deadline = _deadline.get()
    with budget(8) as until, recording_queries(observation, until=until):
        observation.update(started_unix_ms=round(time.time() * 1000), started_monotonic_ms=round(started * 1000))
        try:
            # A previous result supplies only an object reference. Repeat every
            # live candidate check (including daemon PID and final attachment),
            # within this observation's budget. Modal discovery stays unchanged.
            if (pid is not None and within is None and isinstance(hint, WireNode) and
                    getattr(hint, "owned_pid", None) == pid and
                    reference(hint.scope) == reference(hint.application)):
                receipt = observation["hint"] = {}
                record = {"name": name, "role": role, "source": "previous-reference"}
                found = find_candidate([(hint, record)], name, role, required_state, pid,
                                       observation, visited, receipt, query_errors)
                check_deadline()
                if found is not None: roots = []
            retained_scope = (within[0] if within is not None and isinstance(within[0], WireNode) and
                              getattr(within[0], "owned_pid", None) == pid and pid is not None else None)
            if found is None and retained_scope is not None:
                # The retained scope supplies only the actual owner reference.
                # Candidate validation reproves PID, scope identity, live ancestry
                # and attachment, plus modality for dialogs.
                roots = [(retained_scope.application, None)]
            elif found is None and pid is not None:
                roots = []
                for application in children(root, query_errors):
                    identity = {}
                    observation["applications"].append(identity)
                    try:
                        # Cache metadata only. GTK 4.14.5's root cache can say
                        # zero children while its live tree already has a frame.
                        application.setCacheMask(_atspi.cache.NAME | _atspi.cache.ROLE if _atspi else 0)
                        identity["pid"] = query(process_id, application, operation="application process identity")
                        if identity["pid"] == pid:
                            roots.append((application, identity))
                    except ACCESS_ERRORS as error:
                        identity["error"] = str(error)
                        remember(query_errors, "application process identity/tree", error)
            for application, identity in roots:
                tree, count = application, None
                if within is not None:
                    tree, scope_name, scope_role = within
                    scope_record = {"name": scope_name, "role": scope_role}
                    observation["scope"] = scope_record
                    # Ordinary controls require a retained wire identity. The
                    # legacy scoped lookup remains available for modal dialogs.
                    if retained_scope is None and (scope_role != "dialog" or
                            not modal_scope(application, within, pid, query_errors, scope_record)): continue
                    if retained_scope is not None:
                        wire_node(reference(tree), application, application)
                receipt = {}
                observation["bulk"].append(receipt)
                bulk = BulkLookup(application if pid is not None else None, tree, query_errors, receipt)
                if within is not None and isinstance(bulk.tree, WireNode):
                    guard = wire_node(reference(tree), application, application)
                    guard.identity, guard.owned_pid = (scope_name, scope_role), pid
                    guard.require_modal = scope_role == "dialog"
                    guard.parent_hints = tree.parent_hints if isinstance(tree, WireNode) else ()
                    bulk.tree.parent_hints = guard.parent_hints
                    bulk.tree.scope = guard
                # Test doubles / older clients without public object references
                # retain the original libatspi-only live fallback.
                if not bulk.enabled and identity is not None and within is None:
                    count = identity["child_count"] = query(lambda: application.childCount, operation="ChildCount", requests=2)
                def nodes():
                    for node in bulk.candidates(name, role):
                        yield node, bulk.metadata(node)
                    receipt["fallback"] = "live-tree"  # snapshots never prove absence
                    modal_action = within is not None and scope_role == "dialog" and role == "push button"
                    with closing(search(bulk.tree, bulk, count, modal_action, name, role)) as stream:
                        for node, record in stream:
                            if not isinstance(bulk.tree, WireNode) and bulk.refresh():
                                for candidate in bulk.candidates(name, role):
                                    yield candidate, bulk.metadata(candidate)
                            if node is not _CHECKPOINT: yield node, record
                with closing(nodes()) as stream:
                    found = find_candidate(stream, name, role, required_state, pid, observation, visited, receipt, query_errors)
                check_deadline()
                if found is not None: break
        except _Deadline as error:
            found = None
            exhausted = True
            if str(error): remember(query_errors, "discovery deadline", error)
        except ACCESS_ERRORS as error:
            found = None
            remember(query_errors, "discovery", error)
        if found is None:
            # Live children need not exist in libatspi's cached child arrays.
            # Invalidate the interfaces actually visited, not a cached subtree.
            # These are local operations, including after budget exhaustion.
            for node in visited:
                node.clear_cache_single()
        observation["elapsed_ms"] = round((time.monotonic() - started) * 1000)
        if wait_deadline is not None:
            observation.update(wait_deadline_monotonic_ms=round(wait_deadline * 1000),
                               wait_remaining_ms=max(0, round((wait_deadline - time.monotonic()) * 1000)))
    observation["errors"] = query_errors
    if errors is not None:
        errors.extend(query_errors)
        del errors[:-16]
    observation["status"] = ("deadline-exhausted" if exhausted else
                             "found" if found is not None else
                             "accessibility-query-error" if query_errors else
                             "owned-pid-missing" if not roots else
                             "scope-unavailable" if within is not None and observation.get("scope", {}).get("validation") != "live" else
                             "owned-tree-empty" if pid is not None and len(observation["nodes"]) <= len(roots) else
                             "candidate-unavailable" if any(n.get("validation") in ["stale", "defunct-or-unavailable", "not-focused"] for n in observation["nodes"]) else
                             "name-found-role-filtered" if any(n.get("name") == name for n in observation["nodes"]) else
                             "target-absent")
    if trace is not None:
        trace.tree(observation)
    return found


def find_candidate(stream, name, role, required_state, pid, observation, visited, receipt, query_errors):
    for node, record in stream:
        visited.append(node)
        if isinstance(node, WireNode):
            record["reference"] = reference(node)
            node.owned_pid = pid
        observation["nodes"].append(record)
        try:
            expected_role = role_number(role)
            if record.get("name") == name and (role is None or record.get("role") in [role, expected_role] or
                                                (isinstance(node, WireNode) and "role" not in record)):
                # Metadata selects a candidate, never an action proxy.
                # Re-read on this exact interface before returning it.
                receipt["phase"] = "live-validation"
                state = live(node, name, role, record)
                if state:
                    for scope_key in ("modal_scope", "control_scope"):
                        if scope_key in record: observation["scope"] = record[scope_key]
                    if required_state is not None and not query(state.contains, required_state, operation="State.contains FOCUSED"):
                        record["validation"] = "not-focused"
                        continue
                    return node
        except ACCESS_ERRORS as error:
            record["error"] = str(error)
            remember(query_errors, "accessible metadata/validation", error)


def focused(root, name, role, state, **kwargs):
    # Keep focus membership in the same lookup budget and timing receipt.
    return find(root, name, role, required_state=state, **kwargs)


def describe(node, coordinates):
    result = {"name": node.name, "role": node.getRoleName()}
    parent = node.parent
    if parent is not None:
        result["parent"] = {"name": parent.name, "role": parent.getRoleName()}
    try:
        bounds = node.queryComponent().getExtents(coordinates)
        result["window_bounds"] = [bounds.x, bounds.y, bounds.width, bounds.height]
    except NotImplementedError:
        pass
    return result


def wire_role(number):
    # GTK's GetRoleName can name a different role (notably editable entries).
    if type(number) is not int: raise RuntimeError("invalid GetRole reply")
    for name, value in vars(_atspi).items():
        if name.startswith("ROLE_") and value == number:
            return name[5:].lower().replace("_", " ")
    raise RuntimeError("unknown AT-SPI numeric role: " + str(number))


class GioCalls:
    """One bounded owner of incremental GIO results on the default context.

    Results are private to this observation; callers consume in tree order,
    never callback order. Unconsumed failures cannot block an earlier target.
    Snapshot collection uses the same lifecycle but requires every result.
    Instance limits bound retained results; shared admission also counts earlier
    batches whose callbacks have not yet consumed their results.
    """
    def __init__(self, label, limit=32):
        self.label, self.limit = label, limit
        self.connection = _connection
        if self.connection is None or self.connection.is_closed():
            raise RuntimeError(label + " accessibility connection closed")
        self.context = GLib.MainContext.default()
        self.cancel = Gio.Cancellable.new()
        self.pending, self.replies, self.outstanding = {}, {}, set()
        self.collecting = True
        observation = _query_trace.get()
        self.queries = observation["queries"] if observation is not None else None
        self.cleanup = observation.get("gio_cleanup") if observation is not None else None

    def __enter__(self):
        self.context.push_thread_default()
        return self

    def retain(self, record):
        if self.queries is not None:
            self.queries.append(record)
            del self.queries[:-32]

    def finished(self, source, result, key):
        try:
            value, error = source.call_finish(result).unpack()[0], None
        except Exception as failure:
            value = None
            error = failure if isinstance(failure, ACCESS_ERRORS) else RuntimeError("invalid GIO reply: " + str(failure))
        self.outstanding.discard(key)
        _gio_outstanding.discard((self, key))
        if not self.collecting: return
        if key not in self.pending: return  # abandoned speculative result
        started, until, record = self.pending.pop(key)
        if self.cleanup is not None: record["callback_received"] = True
        record["elapsed_ms"] = round((time.monotonic() - started) * 1000)
        if remaining_ms() <= 0:
            error = _Deadline("late " + self.label + " reply")
        elif time.monotonic() >= until:
            error = RuntimeError(self.label + " RPC timed out: " + record["operation"])
        if error is not None:
            record.update(status="deadline-exhausted" if isinstance(error, _Deadline) else "error", error=str(error)[:400])
        else:
            record["status"] = "ok"
        self.replies[key] = (value, error)
        self.retain(record)

    def add(self, key, node, interface, method, parameters, signature):
        check_deadline()
        if len(self.outstanding) + len(self.replies) >= self.limit:
            raise RuntimeError("GIO outstanding operation limit exceeded")
        if len(_gio_outstanding) >= 32:
            raise RuntimeError("shared GIO outstanding operation limit exceeded")
        if key in self.pending or key in self.replies or key in self.outstanding:
            raise RuntimeError("duplicate GIO request key")
        service, path = reference(node)
        started, milliseconds = time.monotonic(), remaining_ms()
        if milliseconds <= 0: raise _Deadline(self.label + " admission deadline exhausted")
        record = {"operation": interface + "." + method, "endpoint": {"service": service, "path": path},
                  "started_monotonic_ms": round(started * 1000), "timeout_ms": milliseconds,
                  "request_limit": 1, "status": "pending"}
        self.pending[key] = (started, started + milliseconds / 1000, record)
        self.outstanding.add(key)
        _gio_outstanding.add((self, key))
        if self.cleanup is not None:
            record.update(batch=self.label, outstanding=outstanding_calls(), callback_received=False)
        observation = _query_trace.get()
        if observation is not None: observation["query_count"] += 1
        try:
            self.connection.call(service, path, interface, method, parameters, GLib.VariantType.new(signature),
                                 Gio.DBusCallFlags.NONE, milliseconds, self.cancel, self.finished, key)
        except Exception as error:
            self.outstanding.discard(key)
            _gio_outstanding.discard((self, key))
            self.pending.pop(key)
            record.update(status="error", error=str(error)[:400], elapsed_ms=round((time.monotonic() - started) * 1000))
            self.retain(record)
            self.replies[key] = (None, error)

    def step(self, until):
        check_deadline()
        if time.monotonic() >= until:
            raise RuntimeError(self.label + " RPC timed out")
        # A missing callback and continuously ready unrelated sources are both
        # bounded by the monotonic request deadline. No blocking iteration is
        # allowed without a wake source.
        wake = GLib.timeout_source_new(max(1, int((until - time.monotonic()) * 1000)))
        wake.set_callback(lambda *args: False)
        wake.attach(self.context)
        try:
            self.context.iteration(True)
        finally:
            wake.destroy()

    def take(self, key):
        while key not in self.replies:
            started, until, record = self.pending[key]
            if time.monotonic() >= until:
                record.update(status="error", error=self.label + " RPC timed out: " + record["operation"])
                self.abandon(key)
                raise RuntimeError(record["error"])
            self.step(until)
        check_deadline()
        value, error = self.replies.pop(key)
        if error is not None: raise error
        return value

    def abandon(self, key):
        self.replies.pop(key, None)
        request = self.pending.pop(key, None)
        if request is not None:
            started, _, record = request
            if record["status"] == "pending": record["status"] = "cancelled"
            record["elapsed_ms"] = round((time.monotonic() - started) * 1000)
            self.retain(record)

    def __exit__(self, *exception):
        self.collecting = False
        for started, _, record in self.pending.values():
            if record["status"] == "pending":
                record["status"] = "deadline-exhausted" if remaining_ms() <= 0 else "cancelled"
            record["elapsed_ms"] = round((time.monotonic() - started) * 1000)
            self.retain(record)
        self.pending.clear()
        self.replies.clear()
        if self.cleanup is not None:
            started = time.monotonic()
            receipt = dict(batch=self.label, started_monotonic_ms=round(started * 1000),
                           outstanding_at_cancel=len(self.outstanding))
        try:
            try:
                self.cancel.cancel()
            except BaseException as error:
                if self.cleanup is not None: receipt["cancel_error"] = repr(error)[:400]
                raise
            finally:
                # Even failed cancellation may have queued completion callbacks.
                # Attempt the same bounded drain before propagating its failure.
                if self.outstanding:
                    # Teardown is separate from the acceptance budget. Freeze all
                    # evidence first, and admit no further requests or results.
                    until = time.monotonic() + 0.1
                    wake = GLib.timeout_source_new(100)
                    wake.set_callback(lambda *args: False)
                    wake.attach(self.context)
                    try:
                        for _ in range(256):
                            if not self.outstanding or time.monotonic() >= until: break
                            self.context.iteration(True)
                    finally:
                        wake.destroy()
        finally:
            self.context.pop_thread_default()
            if self.cleanup is not None:
                receipt.update(elapsed_ms=round((time.monotonic() - started) * 1000),
                               outstanding_after_drain=len(self.outstanding))
                self.cleanup.append(receipt)
                del self.cleanup[:-16]


def snapshot_calls(calls):
    """Require every live snapshot result, pipelining at most 32 requests."""
    calls, exhausted, replies = iter(calls), False, {}
    with GioCalls("snapshot") as batch:
        while True:
            check_deadline()
            for key, (value, error) in list(batch.replies.items()):
                if error is not None: raise error
                replies[key] = batch.take(key)
            for started, until, record in batch.pending.values():
                if time.monotonic() >= until:
                    record.update(status="error", error="snapshot RPC timed out: " + record["operation"])
                    raise RuntimeError(record["error"])
            while not exhausted and len(batch.pending) + len(batch.replies) < 32:
                call = next(calls, None)
                if call is None:
                    exhausted = True
                    break
                batch.add(*call)
                if call[0] in batch.replies and batch.replies[call[0]][1] is not None:
                    raise batch.replies[call[0]][1]
            if not batch.pending and not batch.replies: return replies
            if batch.replies: continue
            batch.step(min(v[1] for v in batch.pending.values()))


def write_snapshot(path, root, coordinates, *, pid, errors=None, trace=None, metadata=None, deadline_seconds=8):
    """Complete live evidence in one budget; never an action cache.

    Establish the owned window once, then check each current child/Parent edge,
    state and metadata as we traverse it. Bounds here are passive evidence only:
    public getExtents() and actions still do their full current-identity check.
    No cached GetItems rows or best-effort walk() may certify completeness.
    """
    observation = {**(metadata or {}), **timestamp(), "owned_pid": pid, "complete": False,
                   "tree": [], "errors": []}
    started = time.monotonic()
    records = []
    try:
        with budget(deadline_seconds), recording_queries(observation):
            if not isinstance(root, WireNode):
                raise RuntimeError("complete snapshot requires owned live wire references")
            if process_id(root) != pid:
                raise RuntimeError("unowned snapshot window")
            name, role = root.identity or (None, None)
            if not root.validate(name, role, {}, pid_checked=True):
                raise RuntimeError("stale or defunct snapshot window")
            parent = wire_node(reference(root.application), root.application, root.scope)
            parent_record = {"name": parent.properties()["Name"], "role": parent.getRoleName()}
            seen = {reference(root)}
            level = [(root, reference(parent), parent_record, ())]
            operations = [
                ("properties", "org.freedesktop.DBus.Properties", "GetAll", GLib.Variant("(s)", ("org.a11y.atspi.Accessible",)), "(a{sv})"),
                ("state", "org.a11y.atspi.Accessible", "GetState", None, "(au)"),
                ("role", "org.a11y.atspi.Accessible", "GetRole", None, "(u)"),
                ("bounds", "org.a11y.atspi.Component", "GetExtents", GLib.Variant("(u)", (int(coordinates),)), "((iiii))"),
                ("children", "org.a11y.atspi.Accessible", "GetChildren", None, "(a(so))"),
            ]
            while level:
                values = snapshot_calls(((reference(node), field), node, interface, method, parameters, signature)
                                        for node, _, _, _ in level for field, interface, method, parameters, signature in operations)
                following = []
                for node, parent_ref, parent_record, order in level:
                    check_deadline()
                    ref = reference(node)
                    props, state, number, bounds, refs = (values[(ref, field)] for field, *_ in operations)
                    if tuple(props["Parent"]) != parent_ref:
                        raise RuntimeError("detached snapshot child/Parent edge")
                    if WireState(state).contains(_atspi.STATE_DEFUNCT):
                        raise RuntimeError("defunct snapshot node")
                    record = {"reference": ref, "name": props["Name"], "role": wire_role(number),
                              "parent": {"reference": parent_ref, **parent_record}, "window_bounds": list(bounds)}
                    if len(refs) != props["ChildCount"]:
                        raise RuntimeError("snapshot children changed during observation")
                    records.append((order, record))
                    if len(seen) + len(refs) > 4096:
                        raise RuntimeError("snapshot node limit exceeded")
                    for index, child_ref in enumerate(refs):
                        child = wire_node(child_ref, root.application, root.scope)
                        child_ref = reference(child)
                        if len(order) >= 24 or child_ref in seen:
                            raise RuntimeError("cyclic or over-depth snapshot tree")
                        seen.add(child_ref)
                        following.append((child, ref, {"name": record["name"], "role": record["role"]}, (*order, index)))
                level = following
            # A window removed during the observation cannot certify a full tree.
            if not root.validate(name, role, {}, pid_checked=True) or process_id(root) != pid:
                raise RuntimeError("snapshot window changed during observation")
            check_deadline()
            observation["complete"] = True
    except Exception as error:
        message = "snapshot deadline exhausted" if isinstance(error, _Deadline) else str(error)
        observation["errors"].append(message)
        remember(errors, "complete accessibility snapshot", message)
        raise RuntimeError(message) from error
    finally:
        # Reply and breadth-first query order never change the published DFS order.
        observation["tree"] = [record for _, record in sorted(records, key=lambda item: item[0])]
        observation["elapsed_ms"] = round((time.monotonic() - started) * 1000)
        path.write_text(json.dumps(observation, ensure_ascii=False, indent=2), encoding="utf-8")
        if trace is not None:
            trace.emit("accessibility-snapshot", **observation)
    return observation


def write_initial_snapshot(path, root, coordinates, *, pid, errors=None, trace=None):
    """Keep transient startup failures and require a fresh complete tree."""
    unknown_method = "org.freedesktop.DBus.Error.UnknownMethod: "
    retry_delay = 0.1
    max_attempts = 16
    with budget(8):
        for attempt in range(1, max_attempts + 1):
            try:
                return write_snapshot(path, root, coordinates, pid=pid, errors=errors, trace=trace)
            except RuntimeError as error:
                cause = str(error.__cause__)
                _, _, detail = cause.partition(unknown_method)
                detail = detail.replace("“", '"').replace("”", '"')
                vanished = detail.startswith((
                    "Object does not exist at path ",
                    'No such interface "org.a11y.atspi.Accessible" on object at path ',
                ))
                gtk_child = " on object at path /org/gtk/application/" in detail and "/a11y/" in detail
                unexported = gtk_child and detail.startswith((
                    'No such interface "org.a11y.atspi.Component" on object at path ',
                    'No such interface "org.freedesktop.DBus.Properties" on object at path ',
                ))
                timed_out = cause.startswith("snapshot RPC timed out: ")
                if not (vanished or unexported or timed_out) or attempt == max_attempts or remaining_ms() <= retry_delay*1000:
                    raise
                # GTK may transiently miss a reply while publishing its startup
                # tree. Retain the incomplete attempt and request a fresh tree
                # within the original observation and per-RPC deadlines.
                time.sleep(retry_delay)
                if remaining_ms() <= 0:
                    raise
                suffix = "" if attempt == 1 else "-" + str(attempt)
                path.replace(path.with_name(path.stem + "-before-retry" + suffix + path.suffix))
                pump()


@contextmanager
def input_phase(phases, phase):
    with budget(8) as until:
        if phases is None:
            yield None
            return
        started = time.monotonic()
        result = dict(phase=phase, started_monotonic_ms=round(started * 1000), subjects=[])
        phases.append(result)
        with recording_queries(result, until=until):
            try:
                yield result["subjects"]
                result["status"] = "ok"
            except BaseException as error:
                result.update(status="deadline-exhausted" if isinstance(error, _Deadline) else "error",
                              error=repr(error)[:400])
                raise
            finally:
                result["elapsed_ms"] = round((time.monotonic() - started) * 1000)


def validate_input(*nodes, phases=None):
    """Recheck retained coordinate subjects immediately before physical input."""
    with input_phase(phases, "validate-input") as subjects:
        for node in nodes:
            record = {}
            if subjects is not None:
                record.update(reference=reference(node), owned_pid=getattr(node, "owned_pid", None))
                subjects.append(record)
            if not isinstance(node, WireNode) or node.identity is None or not node.validate(*node.identity, record):
                raise RuntimeError("stale or defunct input coordinate subject")


def component_receipt(node, coordinates, *, pid, phases=None):
    """Fresh raw input bounds plus live identity/ancestry, never normalized."""
    with input_phase(phases, "component-receipt") as subjects:
        record = {"owned_pid": pid, "reference": reference(node)}
        if subjects is not None: subjects.append(record)
        if not isinstance(node, WireNode) or node.identity is None or not node.validate(*node.identity, record):
            raise RuntimeError("stale or defunct component receipt subject")
        if process_id(node) != pid:
            raise RuntimeError("unowned component receipt subject")
        # Identity, ancestry and PID were just checked in this same budget.
        # Read the wire once instead of repeating the whole validation walk.
        bounds = node.rpc("org.a11y.atspi.Component", "GetExtents", "((iiii))",
                          GLib.Variant("(u)", (int(coordinates),)))
        record["window_bounds"] = list(bounds)
        return record


def x11_point(bounds, frame, geometry):
    # GTK 4.14's AT-SPI SCREEN coordinate conversion returns origin (0, 0).
    # WINDOW extents are logical; XTest needs device pixels relative to the XID.
    assert frame.width > 1 and frame.height > 1, "unallocated GTK frame"
    scale = geometry.width / frame.width
    assert scale in [1, 2] and geometry.height == frame.height * scale, "inconsistent X11/GTK allocation"
    assert bounds.width > 0 and bounds.height > 0, "unallocated GTK control"
    x = bounds.x - frame.x + bounds.width / 2
    y = bounds.y - frame.y + bounds.height / 2
    assert 0 <= x < frame.width and 0 <= y < frame.height, "control outside GTK frame"
    return [round(x * scale), round(y * scale)]


def x11_click(wid, point, geometry, run, *, pid, title, action="click"):
    """One bounded XTest transaction on the fixture's private Xvfb display.

    Older xdotool --sync always waits for departure; newer versions guard it
    by comparing old ROOT coordinates/screen with unconverted inputs. Window-
    relative stationary targets can therefore hang. Use root device coordinates
    without that wait, and require current ownership, geometry and focus.
    The interaction fixture can also hold, move and release the button through
    this same verified path; each call emits only its requested button action.
    """
    assert action in ["click", "down", "move", "up"], "invalid X11 pointer action"
    until = time.monotonic() + 3
    receipt = {"stage": "identity"}

    def remaining():
        left = until - time.monotonic()
        if left <= 0:
            raise TimeoutError("X11 move/verification/click deadline exhausted")
        return left

    def invoke(*args, output=True, limit=3):
        result = run(["xdotool", *map(str, args)], timeout=min(limit, remaining()),
                     **({"capture_output": True, "text": True} if output else {}))
        remaining()  # A late successful return cannot authorize another step.
        return result.stdout.strip() if output else None

    def shell(*args, limit=3):
        return dict(line.split("=", 1) for line in invoke(*args, limit=limit).splitlines())

    def native(*args):
        result = run([sys.executable, "-B", str(Path(__file__).with_name("x11_pointer.py")), *map(str, args)],
                     timeout=min(0.8, remaining()), capture_output=True, text=True)
        remaining()
        return json.loads(result.stdout)

    def identity():
        current = shell("getwindowgeometry", "--shell", wid)
        for field in ["WINDOW", "X", "Y", "WIDTH", "HEIGHT", "SCREEN"]:
            assert int(current[field]) == int(geometry[field]), "X11 window geometry changed"
        assert int(current["WINDOW"]) == int(wid), "X11 window identity changed"
        assert int(invoke("getwindowpid", wid)) == pid, "X11 window PID changed"
        assert invoke("getwindowname", wid) == title, "X11 window title changed"
        assert int(invoke("getwindowfocus", "-f")) == int(wid), "X11 window lost focus"
        return current

    try:
        identity()
        assert len(point) == 2 and all(isinstance(v, int) for v in point), "invalid X11 device target"
        assert 0 <= point[0] < int(geometry["WIDTH"]) and 0 <= point[1] < int(geometry["HEIGHT"]), "X11 target outside window"
        receipt["stage"] = "client-origin"
        client = receipt["client_geometry"] = native("geometry", wid)
        for field in ["WINDOW", "WIDTH", "HEIGHT", "SCREEN"]:
            assert int(client[field]) == int(geometry[field]), "X11 client geometry changed"
        expected = [client[axis] + point[i] for i, axis in enumerate(["X", "Y"])]
        screen = int(geometry["SCREEN"])
        receipt["expected"] = dict(screen=screen, point=expected, window=int(wid), window_point=point)
        before = receipt["before"] = shell("getmouselocation", "--shell")
        moved = [int(before[axis]) for axis in ["X", "Y", "SCREEN"]] != [*expected, screen]
        receipt["stage"] = "motion"
        if moved:
            invoke("mousemove", "--screen", screen, *expected, output=False)
        receipt["stage"] = "identity-after-motion"
        current = identity()
        # WINDOW is xdotool's WM_STATE-derived value, not a raw pointer XID.
        # Retain it only as optional diagnostic information.
        try:
            receipt["legacy_pointer"] = shell("getmouselocation", "--shell", limit=0.1)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            receipt["legacy_pointer_error"] = str(error)
        receipt["stage"] = "pointer-path"
        pointer = receipt["pointer"] = native(screen, wid)
        assert "error" not in pointer, "X11 pointer observation failed"
        assert pointer["same_screen"] and pointer["screen"] == screen and pointer["point"] == expected, "X11 pointer did not reach requested device position"
        assert int(wid) in pointer["path"], "X11 pointer is over another window"
        assert pointer["client_geometry"] == client, "X11 client geometry changed after motion"
        assert pointer["window_point"] == list(point), "X11 pointer did not reach requested client position"
        receipt["stage"] = "focus-before-click"
        assert int(invoke("getwindowfocus", "-f")) == int(wid), "X11 window lost focus"
        receipt["stage"] = action
        if action != "move":
            invoke({"click": "click", "down": "mousedown", "up": "mouseup"}[action], "1", output=False)
        return {**receipt, "moved": moved, "verified_geometry": current,
                "verified_pid": pid, "verified_title": title, "verified_focus": str(wid)}
    except Exception as error:
        error.add_note("X11 click receipt: " + json.dumps(receipt))
        raise
