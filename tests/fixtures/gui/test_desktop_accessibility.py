"""Driver regressions run without GTK or a display."""
from types import SimpleNamespace
import unittest
import tempfile
import json
import threading
import time
import heapq
import runpy
import sys
from pathlib import Path
from unittest.mock import patch
import desktop_accessibility as access
from desktop_accessibility import desktop, find, walk, x11_point


def rect(x, y, width, height):
    return SimpleNamespace(x=x, y=y, width=width, height=height)


class SnapshotContext:
    """Deterministic GIO callback/timeout scheduling without GI or a display."""
    def __init__(self, driver):
        self.driver, self.events, self.sequence, self.depth = driver, [], 0, 0

    def schedule(self, delay, callback):
        source = SimpleNamespace(destroyed=False)
        source.destroy = lambda: setattr(source, "destroyed", True)
        self.sequence += 1
        heapq.heappush(self.events, (self.driver.now + delay, self.sequence, source, callback))
        return source

    def timeout(self, milliseconds):
        source = SimpleNamespace()
        source.set_callback = lambda callback: setattr(source, "callback", callback)
        source.attach = lambda context: setattr(source, "event", context.schedule(milliseconds / 1000, source.callback))
        source.destroy = lambda: source.event.destroy()
        return source

    def pending(self):
        return any(not source.destroyed and due <= self.driver.now for due, _, source, _ in self.events)

    def iteration(self, block):
        while self.events:
            due, _, source, callback = self.events[0]
            if source.destroyed:
                heapq.heappop(self.events)
                continue
            if not block and due > self.driver.now: return False
            heapq.heappop(self.events)
            self.driver.now = max(self.driver.now, due)
            callback()
            return True
        if block: raise AssertionError("unbounded callback wait without a timeout source")
        return False

    def push_thread_default(self): self.depth += 1
    def pop_thread_default(self): self.depth -= 1


class SnapshotBus:
    """Only the GIO boundary is substituted; the collector and wire checks run."""
    def __init__(self, driver, connection):
        self.driver, self.connection = driver, connection
        self.context = SnapshotContext(driver)
        self.started, self.cancellables = [], []
        self.active = self.peak = 0
        self.finished = 0
        self.cancel_delay = 0
        self.latency = lambda path, method: driver.delay
        self.drop = lambda path, method: False
        self.ignore_limits = False

    def cancellable(self):
        token = SimpleNamespace(cancelled=False, callbacks=[])
        def cancel():
            token.cancelled = True
            for callback in token.callbacks: callback()
        token.cancel = cancel
        self.cancellables.append(token)
        return token

    def call(self, service, path, interface, method, parameters, signature, flags, timeout, cancel, callback, data=None):
        self.started.append((service, path, method, timeout))
        self.active += 1
        self.peak = max(self.peak, self.active)
        done = False
        def finish(cancelled=False):
            nonlocal done
            if done: return
            done = True
            self.active -= 1
            before, delay = self.driver.now, self.driver.delay
            try:
                self.driver.delay = 0
                if cancelled: raise RuntimeError("GIO cancelled")
                if latency > timeout / 1000 and not self.ignore_limits: raise RuntimeError("GIO timeout")
                result = self.connection.call_sync(service, path, interface, method, parameters, signature, flags, timeout, cancel)
            except Exception as error:
                result = error
            finally:
                self.driver.now, self.driver.delay = before, delay
            callback(self.connection, result, data)
        latency = self.latency(path, method)
        if not self.drop(path, method):
            self.context.schedule(latency if self.ignore_limits else min(latency, timeout / 1000), finish)
        if not self.ignore_limits:
            def cancelled():
                if not done: self.context.schedule(self.cancel_delay, lambda: finish(True))
            cancel.callbacks.append(cancelled)

    def call_finish(self, result):
        self.finished += 1
        if isinstance(result, Exception): raise result
        return result


class Accessible:
    """AT-SPI can lose one child while a page/chooser is being replaced."""
    def __init__(self, *children, name="", role="panel"):
        self.children = children
        self.childCount = len(children)
        self.name = name
        self.role = role

    def getRoleName(self):
        return self.role

    def __getitem__(self, index):
        child = self.children[index]
        if isinstance(child, Exception):
            raise child
        return child

    getChildAtIndex = __getitem__

    def clear_cache_single(self):
        pass

    def getState(self):
        return SimpleNamespace(contains=lambda state: False)


class Driver(unittest.TestCase):
    def setUp(self):
        api = SimpleNamespace(cache=SimpleNamespace(NONE=0, NAME=8, ROLE=16),
                              STATE_DEFUNCT=6, setTimeout=lambda *args: None)
        self.api_patch = patch.object(access, "_atspi", api)
        self.api_patch.start()
        self.addCleanup(self.api_patch.stop)
        # These cases exercise the libatspi compatibility path. WireDriver
        # below exercises the real reference adapter against a bounded bus.
        wire_patch = patch.object(access, "wire_node", return_value=None, create=True)
        wire_patch.start()
        self.addCleanup(wire_patch.stop)
        # Existing display-free trees supply local process identities. Wire
        # deadline tests below restore the real helper and fake only GIO.
        # Allow these regressions to run on the old driver too: they must fail
        # on elapsed time/acceptance, rather than on a missing helper at setup.
        self.native_process_id = getattr(access, "process_id", lambda node: node.get_process_id())
        identity_patch = patch.object(access, "process_id", side_effect=lambda node: node.get_process_id(), create=True)
        identity_patch.start()
        self.addCleanup(identity_patch.stop)
        for number, role in enumerate(["application", "panel", "frame", "dialog", "push button", "text", "label", "table row", "tree table"]):
            setattr(api, "ROLE_" + role.upper().replace(" ", "_"), number + 100)

    def bulk_tree(self):
        """A real reference/index graph, independent of the snapshot contents."""
        app = Accessible(role="application")
        app.path = "/application"
        app.app = SimpleNamespace(bus_name=":1.42")
        app.get_process_id = lambda: 42
        app.setCacheMask = lambda mask: None
        nodes = [app]
        def add(parent, name="", role="panel"):
            node = Accessible(name=name, role=role)
            node.path = "/object_" + str(len(nodes))
            node.app = app.app
            node.get_process_id = app.get_process_id
            parent.children += (node,)
            parent.childCount += 1
            nodes.append(node)
            return node
        def items():
            parents = {id(c): (p, i) for p in nodes for i, c in enumerate(p.children)}
            return [(access.reference(n), access.reference(app),
                     access.reference(parents[id(n)][0]) if n is not app else ("", "/null"),
                     parents[id(n)][1] if n is not app else -1,
                     n.childCount if n is not app else 0, [], n.name, access.role_number(n.role), "", [0, 0]) for n in nodes]
        return app, add, items

    def test_bulk_snapshot_bypasses_large_tree_but_activates_the_native_candidate(self):
        app, add, items = self.bulk_tree()
        listing = add(app)
        for i in range(300): add(listing, "file " + str(i), "table row")
        button = add(app, "Select", "push button")
        activated = []
        button.queryAction = lambda: SimpleNamespace(doAction=lambda i: activated.append(button) or True)
        listing.getChildAtIndex = lambda i: self.fail("lookup entered the filesystem")
        receipt = []
        with patch.object(access, "cache_items", return_value=items()):
            node = find(Accessible(app), "Select", "push button", pid=42,
                        trace=SimpleNamespace(tree=receipt.append))
        self.assertIs(node, button)
        self.assertTrue(node.queryAction().doAction(0))
        self.assertEqual(activated, [button])
        self.assertEqual(receipt[-1]["bulk"][0]["resolved_edges"], 1)

    def test_partial_bulk_snapshot_uses_live_children_instead_of_cached_zero(self):
        app, add, items = self.bulk_tree()
        entry = add(add(app), "Service name", "text")
        partial = items()[:1]  # GTK's root row always reports zero children.
        calls = []
        def live(node):
            calls.append(node)
            return [access.reference(c) for c in node.children]
        with patch.object(access, "cache_items", return_value=partial), \
             patch.object(access, "child_references", side_effect=live):
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42), entry)
        self.assertIn(app, calls)

    def test_partial_snapshot_wide_tree_validates_first_child_before_fetching_siblings(self):
        for scope in ["application", "dialog", "deferred"]:
            for supported in [True, False]:
                with self.subTest(scope=scope, get_children=supported):
                    app, add, items = self.bulk_tree()
                    tree = app if scope == "application" else add(app, "Owned chooser", "dialog")
                    parent = add(tree, role="list") if scope == "deferred" else tree
                    button = add(parent, "Select", "push button")
                    for i in range(300): add(parent, "file " + str(i), "table row")
                    partial = items()[:1]  # No target or sibling hints, root count zero.
                    access._atspi.STATE_MODAL = 99
                    tree.getState = lambda: SimpleNamespace(contains=lambda state: state == 99)
                    within = None if tree is app else (tree, "Owned chooser", "dialog")
                    now, indexed, snapshots = 0, [], []
                    def rpc():
                        nonlocal now
                        now += min(0.05, max(0, access.remaining_ms()) / 1000)
                    def child_refs(node):
                        rpc()
                        if not supported: raise RuntimeError("UnknownMethod")
                        return [access.reference(c) for c in node.children]
                    for node in list(walk(app)):
                        def child(index, node=node):
                            rpc()
                            indexed.append((node, index))
                            return node.children[index]
                        node.getChildAtIndex = child
                    with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                         patch.object(access, "cache_items", return_value=partial), \
                         patch.object(access, "child_references", side_effect=child_refs), access.budget(0.6):
                        found = find(Accessible(app), "Select", "push button", pid=42, within=within,
                                     trace=SimpleNamespace(tree=snapshots.append))
                    self.assertIs(found, button)
                    self.assertEqual([i for node, i in indexed if node is parent], [0])
                    self.assertLess(now, 0.6)
                    self.assertEqual(snapshots[-1]["status"], "found")

    def test_bulk_lookup_spends_gc_service_turns_on_the_target_path_only(self):
        app, add, items = self.bulk_tree()
        parent = app
        for _ in range(7): parent = add(parent)
        entry = add(parent, "Service name", "text")
        snapshot = items()
        now, turns = 0, []
        def rpc(operation, result):
            nonlocal now
            turns.append(operation)
            now += 0.4  # JS/redraw/GC between main-thread D-Bus dispatches
            return result
        for node in list(walk(app)):
            children = node.children
            node.getChildAtIndex = lambda i, children=children: rpc("child", children[i])
            if node is not entry:
                node.getRoleName = lambda: self.fail("read unrelated live metadata")
        entry.getRoleName = lambda: rpc("role", "text")
        entry.getState = lambda: rpc("state", SimpleNamespace(contains=lambda state: False))
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access, "cache_items", side_effect=lambda app: rpc("GetItems", snapshot)):
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42), entry)
        self.assertLess(now, 8)
        self.assertEqual(turns.count("GetItems"), 1)
        self.assertEqual(turns.count("child"), 8)

    def test_cache_exported_during_slow_fallback_can_supply_the_native_target(self):
        # A one-shot GetItems followed by this live walk cannot reach the entry
        # in 8 s. Later export is observable only by requerying DURING the walk.
        # At 300 ms/turn the old full walk plus validation costs 8.4 s (missing
        # cache), or 8.1 s (partial root hint), even with instantaneous Name/PID.
        for initial in ["unavailable", "partial"]:
            with self.subTest(initial=initial):
                app, add, items = self.bulk_tree()
                parent = add(app, "Owned frame", "frame")
                for _ in range(6): parent = add(parent)
                entry = add(parent, "Service name", "text")
                snapshot = items()
                now, cache_calls, indexed, at_export, observations, activated = 0, [], [], [], [], []
                def rpc():
                    nonlocal now
                    now += min(0.3, max(0, access.remaining_ms()) / 1000)
                for node in list(walk(app)):
                    def child(index, node=node):
                        rpc()
                        indexed.append(node)
                        return node.children[index]
                    node.getChildAtIndex = child
                    node.getRoleName = lambda node=node: (rpc(), node.role)[1]
                entry.getState = lambda: (rpc(), SimpleNamespace(contains=lambda state: False))[1]
                entry.queryAction = lambda: SimpleNamespace(doAction=lambda i: activated.append((entry, i)) or True)
                def cache(application):
                    cache_calls.append(now)
                    rpc()
                    if now >= 1.0:
                        at_export.extend(indexed)
                        return snapshot
                    if initial == "unavailable": raise RuntimeError("UnknownMethod: Object does not exist")
                    return snapshot[:1]
                def child_refs(node):
                    rpc()
                    return [access.reference(c) for c in node.children]
                with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                     patch.object(access, "cache_items", side_effect=cache), \
                     patch.object(access, "child_references", side_effect=child_refs):
                    found = find(Accessible(app), "Service name", "text", pid=42,
                                 trace=SimpleNamespace(tree=observations.append))
                self.assertIs(found, entry)
                self.assertLess(now, 8)
                self.assertGreater(len(cache_calls), 1)
                self.assertIn(app, at_export, "live traversal must advance before the later snapshot")
                self.assertTrue(found.queryAction().doAction(0))
                self.assertEqual(activated, [(entry, 0)])
                self.assertEqual(observations[-1]["nodes"][-1]["validation"], "live")

    def test_cache_rechecks_preserve_live_progress_when_cache_never_completes(self):
        for mode in ["unavailable", "partial", "stale"]:
            with self.subTest(mode=mode):
                app, add, items = self.bulk_tree()
                parent = app
                for _ in range(8): parent = add(parent)
                entry = add(parent, "Old caption", "text")
                snapshot = items() if mode == "stale" else items()[:1]
                entry.name = "Service name"
                now, cache_calls, edges = 0, [], []
                def rpc():
                    nonlocal now
                    now += min(0.1, max(0, access.remaining_ms()) / 1000)
                for node in list(walk(app)):
                    def child(index, node=node):
                        rpc()
                        edges.append((node, index))
                        return node.children[index]
                    node.getChildAtIndex = child
                    node.getRoleName = lambda node=node: (rpc(), node.role)[1]
                def cache(application):
                    cache_calls.append(now)
                    if mode == "unavailable": raise RuntimeError("UnknownMethod: Object does not exist")
                    return snapshot
                with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                     patch.object(access, "cache_items", side_effect=cache), \
                     patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")), access.budget(3):
                    self.assertIs(find(Accessible(app), "Service name", "text", pid=42), entry)
                self.assertGreater(len(cache_calls), 1)
                self.assertEqual(len(edges), 9)
                self.assertEqual(len(set(edges)), 9, "cache retries must not restart the live walk")
                self.assertTrue(all(b - a >= 0.24 for a, b in zip(cache_calls, cache_calls[1:])),
                                "permanent errors and incomplete snapshots must not hammer the bus")

    def test_empty_walk_retries_share_cache_cooldown_until_export(self):
        app, add, items = self.bulk_tree()
        entry = add(app, "Service name", "text")
        snapshot = items()
        app.children, app.childCount = (), 0
        now, calls = 0, []
        def sleep(seconds):
            nonlocal now
            now += seconds
        def cache(application):
            calls.append(now)
            if now < 0.4: raise RuntimeError("UnknownMethod: Object does not exist")
            app.children, app.childCount = (entry,), 1
            return snapshot
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access.time, "sleep", side_effect=sleep), \
             patch.object(access, "cache_items", side_effect=cache), \
             patch.object(access, "child_references", side_effect=lambda n: [access.reference(c) for c in n.children]):
            self.assertIs(access.wait(lambda: find(Accessible(app), "Service name", "text", pid=42),
                                      description="entry after export", seconds=1.5), entry)
            self.assertLessEqual(len(calls), 4)
            self.assertTrue(all(b - a >= 0.24 for a, b in zip(calls, calls[1:])))
            # The next independent observation must get its own first snapshot.
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42), entry)
        self.assertEqual(calls[-1], now)
        self.assertGreaterEqual(len(calls), 3)

    def test_unchanged_stale_candidate_does_not_starve_live_replacement(self):
        app, add, items = self.bulk_tree()
        parent = app
        for _ in range(4): parent = add(parent)
        stale = add(parent, "Service name", "text")
        snapshot = items()
        stale.name = "Old caption"
        entry = add(parent, "Service name", "text")
        now, validations, observations = 0, [], []
        def rpc():
            nonlocal now
            now += min(0.1, max(0, access.remaining_ms()) / 1000)
        for node in list(walk(app)):
            def child(index, node=node):
                rpc()
                return node.children[index]
            node.getChildAtIndex = child
            node.getRoleName = lambda node=node: (rpc(), node.role)[1]
        stale.clear_cache_single = lambda: validations.append(stale)
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access, "cache_items", return_value=snapshot), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")), access.budget(2.5):
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42,
                               trace=SimpleNamespace(tree=observations.append)), entry)
        receipt = observations[-1]
        self.assertEqual([n["validation"] for n in receipt["nodes"] if "validation" in n], ["stale", "live"])
        self.assertEqual(len(validations), 2, "validate the hint once, then read the real fallback node")
        self.assertGreater(receipt["bulk"][0]["cache_attempts"], 1)

    def test_cache_recheck_between_disappearing_children_keeps_the_shared_deadline_and_receipt(self):
        app, add, items = self.bulk_tree()
        parent = add(app)
        entry = add(parent, "Service name", "text")
        snapshot = items()
        # Many transient holes can keep next(children) busy without yielding a
        # node. Recheck between RPCs, rather than waiting for a whole node/slice.
        app.children = (LookupError("not exported"),) * 40 + (parent,)
        app.childCount = 41
        snapshot[1] = (*snapshot[1][:3], 40, *snapshot[1][4:])
        now, latency, observations = 0, 0.1, []
        def child(index):
            nonlocal now
            now += min(latency, max(0, access.remaining_ms()) / 1000)
            return Accessible.__getitem__(app, index)
        app.getChildAtIndex = child
        def cache(application):
            if now < 0.3: raise RuntimeError("UnknownMethod: Object does not exist")
            return snapshot
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access, "cache_items", side_effect=cache), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")), access.budget(1):
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42), entry)
        # A failed lookup keeps the original cache failure independently of the
        # bounded recent RPC tail, without opening a second acceptance budget.
        now, latency = 0, 0.01
        app.children, app.childCount = (LookupError("not exported"),) * 100, 100
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access, "cache_items", side_effect=RuntimeError("UnknownMethod: Object does not exist")), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")), access.budget(0.5):
            self.assertIsNone(find(Accessible(app), "Absent", "text", pid=42,
                                   trace=SimpleNamespace(tree=observations.append)))
        receipt = observations[-1]
        self.assertEqual(receipt["status"], "deadline-exhausted")
        self.assertLessEqual(receipt["elapsed_ms"], 500)
        self.assertGreater(receipt["query_count"], 32)
        self.assertEqual(len(receipt["queries"]), 32)
        self.assertTrue(any(q["status"] == "error" for q in receipt["queries"]))
        self.assertIn("UnknownMethod", receipt["bulk"][0]["cache_queries"][0]["error"])
        self.assertTrue(all(q["elapsed_ms"] >= 0 and q["timeout_ms"] <= 500 for q in receipt["queries"]))

    def test_unsupported_bulk_format_keeps_a_concise_live_fallback_receipt(self):
        app, add, items = self.bulk_tree()
        entry = add(app, "Service name", "text")
        snapshots = []
        with patch.object(access, "cache_items", return_value=[("old wire format",)]), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")):
            self.assertIs(find(Accessible(app), "Service name", "text", pid=42,
                               trace=SimpleNamespace(tree=snapshots.append)), entry)
        receipt = snapshots[-1]["bulk"][0]
        self.assertEqual(receipt["status"], "live-fallback")
        self.assertIn("row format", receipt["error"])
        self.assertIn("UnknownMethod", receipt["children_error"])

    def test_owned_modal_scope_ignores_main_window_and_large_deep_listing(self):
        app, add, items = self.bulk_tree()
        add(add(app, "Main", "frame"), "Select", "push button")
        dialog = add(app, "Nona folder selection", "dialog")
        listing = add(dialog, role="tree table")
        for i in range(300): add(add(listing), "file " + str(i), "table row")
        button = add(add(dialog), "Select", "push button")
        dialog.getState = lambda: SimpleNamespace(contains=lambda state: state == 99)
        access._atspi.STATE_MODAL = 99
        # Even with unavailable Cache, breadth first lookup must reach the real
        # action bar before descending into a large file list.
        listing.children[0].getChildAtIndex = lambda i: self.fail("walked file rows before action bar")
        with patch.object(access, "cache_items", side_effect=RuntimeError("UnknownMethod")), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")):
            self.assertIs(find(Accessible(app), "Select", "push button", pid=42,
                               within=(dialog, "Nona folder selection", "dialog")), button)
        with patch.object(access, "cache_items", return_value=items()):
            self.assertIs(find(Accessible(app), "Select", "push button", pid=42,
                               within=(dialog, "Nona folder selection", "dialog")), button)
        dialog.getState = lambda: SimpleNamespace(contains=lambda state: False)
        self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42,
                               within=(dialog, "Nona folder selection", "dialog")))

    def test_reused_modal_scope_must_still_be_owned_live_and_match_its_name_and_role(self):
        app, add, items = self.bulk_tree()
        dialog = add(app, "Nona folder selection", "dialog")
        add(dialog, "Select", "push button")
        access._atspi.STATE_MODAL = 99
        scope = (dialog, "Nona folder selection", "dialog")
        for name, role, pid, service, states in [
            ("Old dialog", "dialog", 42, ":1.42", [99]),
            ("Nona folder selection", "frame", 42, ":1.42", [99]),
            ("Nona folder selection", "dialog", 41, ":1.42", [99]),
            ("Nona folder selection", "dialog", 42, ":1.41", [99]),
            ("Nona folder selection", "dialog", 42, ":1.42", [6, 99]),
        ]:
            dialog.name, dialog.role = name, role
            dialog.app = SimpleNamespace(bus_name=service)
            dialog.get_process_id = lambda: pid
            dialog.getState = lambda: SimpleNamespace(contains=lambda state: state in states)
            self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42, within=scope))
        dialog.name, dialog.role = "Nona folder selection", "dialog"
        dialog.app = app.app
        dialog.get_process_id = lambda: 42
        dialog.getState = lambda: SimpleNamespace(contains=lambda state: state == 99)
        app.children, app.childCount = (), 0
        with patch.object(access, "child_references", return_value=[]):
            self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42, within=scope))

    def test_gio_bulk_calls_use_flattened_signature_and_remaining_deadline(self):
        calls = []
        connection = SimpleNamespace(is_closed=lambda: False,
                                     call_sync=lambda *args: calls.append(args) or SimpleNamespace(unpack=lambda: ([],)))
        gio = SimpleNamespace(DBusCallFlags=SimpleNamespace(NONE=0))
        glib = SimpleNamespace(VariantType=SimpleNamespace(new=lambda signature: signature))
        app, add, items = self.bulk_tree()
        with patch.object(access, "_connection", connection), patch.object(access, "Gio", gio), \
             patch.object(access, "GLib", glib), access.budget(0.3):
            access.cache_items(app)
            access.child_references(app)
        self.assertEqual(calls[0][5], "(a((so)(so)(so)iiassusau))")
        self.assertEqual(calls[1][5], "(a(so))")
        for call in calls:
            self.assertGreater(call[7], 0)
            self.assertLessEqual(call[7], 300)

    def test_stalled_application_and_modal_pid_queries_share_the_lookup_deadline(self):
        for scope in ["application", "modal"]:
            with self.subTest(scope=scope):
                app, add, items = self.bulk_tree()
                dialog = add(app, "Owned chooser", "dialog")
                add(dialog, "Select", "push button")
                now, calls, snapshots = 0, [], []
                def unbounded_pid():
                    nonlocal now
                    now += 25  # libatspi's libdbus timeout -1 ignores setTimeout.
                    return 42
                app.get_process_id = dialog.get_process_id = unbounded_pid
                def call(*args):
                    nonlocal now
                    calls.append(args)
                    self.assertEqual(args[:4], ("org.freedesktop.DBus", "/org/freedesktop/DBus",
                                               "org.freedesktop.DBus", "GetConnectionUnixProcessID"))
                    self.assertEqual(args[4:6], (("(s)", (":1.42",)), "(u)"))
                    self.assertGreater(args[7], 0)
                    self.assertLessEqual(args[7], int((0.25 - now) * 1000))
                    if scope == "modal" and len(calls) == 1:
                        now += 0.0625
                        return SimpleNamespace(unpack=lambda: (42,))
                    now += args[7] / 1000
                    raise RuntimeError("PID lookup timed out")
                connection = SimpleNamespace(is_closed=lambda: False, call_sync=call)
                gio = SimpleNamespace(DBusCallFlags=SimpleNamespace(NONE=0))
                glib = SimpleNamespace(Variant=lambda signature, value: (signature, value),
                                       VariantType=SimpleNamespace(new=lambda signature: signature))
                with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                     patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
                     patch.object(access, "_connection", connection), \
                     patch.object(access, "process_id", self.native_process_id), access.budget(0.25):
                    self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42,
                                           within=(dialog, "Owned chooser", "dialog") if scope == "modal" else None,
                                           trace=SimpleNamespace(tree=snapshots.append)))
                self.assertLessEqual(now, 0.25)
                self.assertEqual(len(calls), 2 if scope == "modal" else 1)
                receipt = snapshots[-1]
                self.assertEqual(receipt["status"], "deadline-exhausted")
                self.assertLessEqual(receipt["elapsed_ms"], 250)
                rpc = [q for q in receipt["queries"] if q["operation"].endswith(".GetConnectionUnixProcessID")][-1]
                self.assertIn("PID lookup timed out", rpc["error"])
                self.assertEqual(rpc["status"], "deadline-exhausted")

    def test_bounded_pid_lookup_validates_the_live_modal_service_before_action(self):
        for owner_pid in [42, 41]:
            with self.subTest(owner_pid=owner_pid):
                app, add, items = self.bulk_tree()
                dialog = add(app, "Owned chooser", "dialog")
                button = add(dialog, "Select", "push button")
                snapshot = items()
                # The retained modal proxy may now point to another connection.
                dialog.app = SimpleNamespace(bus_name=":1.41" if owner_pid == 41 else ":1.42")
                access._atspi.STATE_MODAL = 99
                dialog.getState = lambda: SimpleNamespace(contains=lambda state: state == 99)
                app.get_process_id = dialog.get_process_id = lambda: self.fail("unbounded PID query")
                calls, activated, snapshots = [], [], []
                button.queryAction = lambda: SimpleNamespace(doAction=lambda index: activated.append((button, index)) or True)
                def call(*args):
                    calls.append(args)
                    service = args[4][1][0]
                    return SimpleNamespace(unpack=lambda: (42 if service == ":1.42" else 41,))
                connection = SimpleNamespace(is_closed=lambda: False, call_sync=call)
                gio = SimpleNamespace(DBusCallFlags=SimpleNamespace(NONE=0))
                glib = SimpleNamespace(Variant=lambda signature, value: (signature, value),
                                       VariantType=SimpleNamespace(new=lambda signature: signature))
                with patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
                     patch.object(access, "_connection", connection), \
                     patch.object(access, "process_id", self.native_process_id), \
                     patch.object(access, "cache_items", return_value=snapshot), \
                     patch.object(access, "child_references", return_value=[access.reference(dialog)]):
                    found = find(Accessible(app), "Select", "push button", pid=42,
                                 within=(dialog, "Owned chooser", "dialog"), trace=SimpleNamespace(tree=snapshots.append))
                self.assertEqual([c[4][1][0] for c in calls], [":1.42", dialog.app.bus_name])
                if owner_pid == 42:
                    self.assertIs(found, button)
                    self.assertTrue(found.queryAction().doAction(0))
                    self.assertEqual(activated, [(button, 0)])
                    self.assertEqual(snapshots[-1]["nodes"][-1]["validation"], "live")
                else:
                    self.assertIsNone(found)
                    self.assertEqual(activated, [])
                    self.assertEqual(snapshots[-1]["scope"]["validation"], "unowned")

    def test_state_membership_rpc_uses_remaining_budget_and_records_late_replies(self):
        for membership, value in [("DEFUNCT", 6), ("MODAL", 99), ("FOCUSED", 12)]:
            for response in ["reply", "error"]:
                with self.subTest(membership=membership, response=response):
                    app, add, items = self.bulk_tree()
                    dialog = add(app, "Owned chooser", "dialog")
                    entry = add(dialog, "Service name", "text")
                    access._atspi.STATE_MODAL = 99
                    now, timeout, starts, snapshots = 0, 800, [], []
                    def set_timeout(milliseconds, startup):
                        nonlocal timeout
                        timeout = milliseconds
                    def contains(state):
                        nonlocal now
                        if state == value:
                            starts.append((now, timeout))
                            now += timeout / 1000
                            if response == "error": raise RuntimeError("membership GetState timed out")
                            return state != 6  # late positive MODAL/FOCUSED must not be accepted
                        now += 0.0625
                        return False
                    def state():
                        nonlocal now
                        now += 0.0625  # getState itself leaves less time for contains().
                        return SimpleNamespace(contains=contains)
                    target = dialog if membership == "MODAL" else entry
                    target.getState = state
                    with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                         patch.object(access._atspi, "setTimeout", side_effect=set_timeout), \
                         patch.object(access, "cache_items", return_value=items()), access.budget(0.25):
                        kwargs = dict(pid=42, trace=SimpleNamespace(tree=snapshots.append))
                        if membership == "FOCUSED":
                            found = access.focused(Accessible(app), "Service name", "text", value, **kwargs)
                        else:
                            found = find(Accessible(app), "Service name", "text",
                                         within=(dialog, "Owned chooser", "dialog") if membership == "MODAL" else None,
                                         **kwargs)
                    self.assertIsNone(found)
                    self.assertLessEqual(now, 0.25)
                    self.assertEqual(len(starts), 1)
                    self.assertLessEqual(starts[0][1], int((0.25 - starts[0][0]) * 1000))
                    receipt = snapshots[-1]
                    self.assertEqual(receipt["status"], "deadline-exhausted")
                    rpc = [q for q in receipt["queries"] if q["operation"] == "State.contains " + membership][-1]
                    self.assertEqual(rpc["status"], "deadline-exhausted")
                    self.assertGreater(rpc["elapsed_ms"], 0)
                    self.assertLessEqual(receipt["elapsed_ms"], 250)
                    if response == "error": self.assertIn("membership GetState timed out", rpc["error"])

    def test_nested_native_requests_share_one_accessor_budget(self):
        # libatspi 2.52's cache test can refresh states before the main RPC.
        # Extended roles add GetRoleName; indexed children test the cache twice.
        # Wrap the ACCESSOR once: separately wrapped RPCs would miss this bug.
        for operation, phase, requests in [
            ("Name", "search", 2), ("Role", "search", 3),
            ("Name", "validation", 2), ("Role", "validation", 3),
            ("GetState", "validation", 2), ("ChildCount", "search", 2),
            ("GetChildAtIndex", "search", 3), ("GetChildAtIndex", "candidate", 3),
        ]:
            # The longer fake budget also catches accidentally dividing the
            # normal 800 ms cap instead of dividing the total remaining time.
            for seconds, latency in [(0.2, 0.01), (0.2, 0.19), (5, 0.6)]:
                with self.subTest(operation=operation, phase=phase, seconds=seconds, latency=latency):
                    now, timeout, reads, starts, snapshots, activated = 0, 800, {}, [], [], []
                    def set_timeout(milliseconds, startup):
                        nonlocal timeout
                        self.assertEqual(milliseconds, startup)
                        timeout = milliseconds
                    def accessor(name, value):
                        nonlocal now
                        reads[name] = reads.get(name, 0) + 1
                        if name != operation or (phase == "validation" and name != "GetState" and reads[name] == 1):
                            return value
                        for index in range(requests):
                            starts.append((now, timeout))
                            now += min(latency, timeout / 1000)
                            # An implicit refresh ignores its error and the
                            # accessor still issues its main request afterward.
                            if latency > timeout / 1000 and index == requests - 1:
                                raise RuntimeError("nested native request timed out")
                        return value
                    class Native(Accessible):
                        @property
                        def name(self): return accessor("Name", self._name)
                        @name.setter
                        def name(self, value): self._name = value
                        @property
                        def childCount(self): return accessor("ChildCount", len(self.children))
                        @childCount.setter
                        def childCount(self, value): pass
                        def getRoleName(self): return accessor("Role", self.role)
                        def getState(self): return accessor("GetState", super().getState())
                        def getChildAtIndex(self, index): return accessor("GetChildAtIndex", self.children[index])
                    entry = Accessible(name="Service name", role="text")
                    if phase == "candidate":
                        app, add, items = self.bulk_tree()
                        entry = add(app, "Service name", "text")
                        snapshot = items()
                        app.getChildAtIndex = lambda index: accessor("GetChildAtIndex", entry)
                        root, expected, kwargs = Accessible(app), entry, {"pid": 42}
                    elif operation in ["ChildCount", "GetChildAtIndex"]:
                        root, expected, kwargs, snapshot = Native(entry), entry, {}, []
                    else:
                        root = Native(name="Service name", role="text")
                        expected, kwargs, snapshot = root, {}, []
                    expected.queryAction = lambda: SimpleNamespace(doAction=lambda index: activated.append((expected, index)) or True)
                    with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                         patch.object(access._atspi, "setTimeout", side_effect=set_timeout), \
                         patch.object(access, "cache_items", return_value=snapshot), \
                         patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")), access.budget(seconds):
                        found = find(root, "Service name", "text", trace=SimpleNamespace(tree=snapshots.append), **kwargs)
                    # The former single-timeout wrapper takes 380/570 ms here,
                    # even though its final check correctly rejects the reply.
                    self.assertLessEqual(now, seconds)
                    self.assertTrue(starts)
                    self.assertTrue(all(start + requests * milliseconds / 1000 <= seconds + 1e-9
                                        for start, milliseconds in starts[::requests]))
                    receipt = snapshots[-1]
                    self.assertLessEqual(receipt["elapsed_ms"], seconds * 1000)
                    if latency == 0.19:
                        self.assertIsNone(found)
                        self.assertEqual(activated, [])
                        self.assertTrue(any("nested native request timed out" in q.get("error", "")
                                            for q in receipt["queries"]))
                    else:
                        self.assertIs(found, expected)
                        self.assertEqual(receipt["nodes"][-1]["validation"], "live")
                        self.assertTrue(found.queryAction().doAction(0))
                        self.assertEqual(activated, [(expected, 0)])

    def gio_setup(self, connection):
        cancelled = threading.Event()
        cancellable = SimpleNamespace(cancel=cancelled.set)
        calls = []
        def address(*args):
            calls.append(("GetAddress", args))
            return SimpleNamespace(unpack=lambda: ("unix:path=/test",))
        session = SimpleNamespace(call_sync=address)
        def session_bus(*args):
            calls.append(("session", args))
            return session
        def accessibility_bus(*args):
            calls.append(("connect", args))
            return connection
        gio = SimpleNamespace(bus_get_sync=session_bus, BusType=SimpleNamespace(SESSION=1),
                              Cancellable=SimpleNamespace(new=lambda: cancellable),
                              DBusCallFlags=SimpleNamespace(NONE=0),
                              DBusConnectionFlags=SimpleNamespace(AUTHENTICATION_CLIENT=1, MESSAGE_BUS_CONNECTION=2),
                              DBusConnection=SimpleNamespace(new_for_address_sync=accessibility_bus))
        glib = SimpleNamespace(VariantType=SimpleNamespace(new=lambda signature: signature))
        return gio, glib, session, calls, cancelled

    def test_first_gio_connection_and_reconnection_bound_uncancellable_setup(self):
        app, add, items = self.bulk_tree()
        for reconnect in [False, True]:
            for stage in ["session", "address", "connect"]:
                with self.subTest(reconnect=reconnect, stage=stage):
                    closed, entered, release = [], threading.Event(), threading.Event()
                    connection = SimpleNamespace(close=lambda *args: closed.append(connection))
                    gio, glib, session, calls, cancelled = self.gio_setup(connection)
                    owner, method = {"session": (gio, "bus_get_sync"), "address": (session, "call_sync"),
                                     "connect": (gio.DBusConnection, "new_for_address_sync")}[stage]
                    original = getattr(owner, method)
                    def stalled(*args):
                        entered.set()
                        release.wait(1)  # Hello can ignore cancellation; bound test cleanup too.
                        return original(*args)
                    previous = SimpleNamespace(is_closed=lambda: True) if reconnect else None
                    with patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
                         patch.object(access, "_connection", previous), patch.object(access, "_connection_setup", None):
                        with patch.object(owner, method, side_effect=stalled):
                            try:
                                started = time.monotonic()
                                with access.budget(0.05), self.assertRaises((RuntimeError, access._Deadline)) as failure:
                                    access.cache_items(app)
                                self.assertLess(time.monotonic() - started, 0.5)
                                self.assertIn("GIO connection setup", str(failure.exception))
                                self.assertTrue(entered.is_set())
                                self.assertTrue(cancelled.is_set())
                                self.assertIsNone(access._connection)
                                worker = access._connection_setup
                                with access.budget(0.05), self.assertRaisesRegex(RuntimeError, "still pending"):
                                    access.cache_items(app)
                                self.assertIs(access._connection_setup, worker, "retries must not multiply stuck constructors")
                            finally:
                                release.set()
                                if access._connection_setup is not None:
                                    access._connection_setup.join(0.5)
                        self.assertFalse(access._connection_setup.is_alive())
                        self.assertEqual(closed, [connection] if stage == "connect" else [])
                        self.assertIsNone(access._connection, "a late constructor must never publish its result")
                        # After the old constructor finishes, a fresh setup can recover.
                        fresh = SimpleNamespace(is_closed=lambda: False,
                                                call_sync=lambda *args: SimpleNamespace(unpack=lambda: ([],)))
                        gio.DBusConnection.new_for_address_sync = lambda *args: fresh
                        with access.budget(0.2):
                            self.assertEqual(access.cache_items(app), [])
                        self.assertIs(access._connection, fresh)

    def test_abandoned_gio_setup_cannot_start_another_stage_with_time_remaining(self):
        # A timed wait can finish before the worker's next rounded clock check
        # expires. Abandonment, not just milliseconds(), must stop the next
        # stage. Force that ordering without relying on scheduler latency.
        app, add, items = self.bulk_tree()
        caller, native_wait = threading.current_thread(), threading.Event.wait
        for reconnect in [False, True]:
            for stage in ["session", "address", "connect"]:
                with self.subTest(reconnect=reconnect, stage=stage):
                    closed, entered, release = [], threading.Event(), threading.Event()
                    connection = SimpleNamespace(close=lambda *args: closed.append(connection))
                    gio, glib, session, calls, cancelled = self.gio_setup(connection)
                    owner, method = {"session": (gio, "bus_get_sync"), "address": (session, "call_sync"),
                                     "connect": (gio.DBusConnection, "new_for_address_sync")}[stage]
                    original = getattr(owner, method)
                    def stalled(*args):
                        entered.set()
                        if not native_wait(release, 1):
                            raise RuntimeError("test did not release GIO setup")
                        return original(*args)
                    def early_wait(event, timeout=None):
                        if threading.current_thread() is caller and timeout is not None:
                            self.assertTrue(native_wait(entered, 0.5))
                            return False  # caller abandons while its clock still has budget
                        return native_wait(event, timeout)
                    previous = SimpleNamespace(is_closed=lambda: True) if reconnect else None
                    with patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
                         patch.object(access, "_connection", previous), patch.object(access, "_connection_setup", None), \
                         patch.object(access.time, "monotonic", return_value=10), \
                         patch.object(threading.Event, "wait", new=early_wait), \
                         patch.object(owner, method, side_effect=stalled):
                        try:
                            with access.budget(0.05), self.assertRaisesRegex(RuntimeError, "setup timed out"):
                                access.cache_items(app)
                            self.assertTrue(cancelled.is_set())
                            self.assertIsNone(access._connection)
                        finally:
                            release.set()
                            if access._connection_setup is not None: access._connection_setup.join(0.5)
                        self.assertFalse(access._connection_setup.is_alive())
                        expected = {"session": ["session"], "address": ["session", "GetAddress"],
                                    "connect": ["session", "GetAddress", "connect"]}[stage]
                        self.assertEqual([operation for operation, args in calls], expected,
                                         "no new stage may start after the caller abandons setup")
                        self.assertEqual(closed, [connection] if stage == "connect" else [])
                        self.assertIsNone(access._connection, "a late result must never be published")

    def test_successful_first_gio_connection_and_reconnection_reuse_bounded_calls(self):
        app, add, items = self.bulk_tree()
        for reconnect in [False, True]:
            with self.subTest(reconnect=reconnect):
                remote = []
                connection = SimpleNamespace(is_closed=lambda: False,
                                             call_sync=lambda *args: remote.append(args) or SimpleNamespace(unpack=lambda: ([],)))
                gio, glib, session, calls, cancelled = self.gio_setup(connection)
                previous = SimpleNamespace(is_closed=lambda: True) if reconnect else None
                with patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
                     patch.object(access, "_connection", previous), patch.object(access, "_connection_setup", None):
                    try:
                        with access.budget(0.2):
                            self.assertEqual(access.cache_items(app), [])
                            self.assertEqual(access.child_references(app), [])
                        self.assertIs(access._connection, connection)
                    finally:
                        if access._connection_setup is not None: access._connection_setup.join(0.5)
                self.assertEqual([operation for operation, args in calls], ["session", "GetAddress", "connect"])
                self.assertIs(calls[0][1][-1], calls[2][1][-1])
                self.assertIsNotNone(calls[0][1][-1], "constructors must receive a cancellable")
                self.assertFalse(cancelled.is_set())
                for args in [calls[1][1], *remote]:
                    self.assertGreater(args[-2], 0)
                    self.assertLessEqual(args[-2], 200)

    def test_connection_setup_error_keeps_the_live_fallback_receipt(self):
        app, add, items = self.bulk_tree()
        entry = add(app, "Service name", "text")
        gio, glib, session, calls, cancelled = self.gio_setup(None)
        snapshots = []
        with patch.object(access, "Gio", gio), patch.object(access, "GLib", glib), \
             patch.object(access, "_connection", None), patch.object(access, "_connection_setup", None), \
             patch.object(gio, "bus_get_sync", side_effect=RuntimeError("session bus unavailable")), \
             patch.object(access, "child_references", side_effect=RuntimeError("UnknownMethod")):
            try:
                with access.budget(0.2):
                    self.assertIs(find(Accessible(app), "Service name", "text", pid=42,
                                       trace=SimpleNamespace(tree=snapshots.append)), entry)
            finally:
                if access._connection_setup is not None: access._connection_setup.join(0.5)
        receipt = snapshots[-1]["bulk"][0]
        self.assertEqual(receipt["status"], "live-fallback")
        self.assertIn("session bus unavailable", receipt["error"])
        self.assertEqual(receipt["fallback"], "live-tree")
        self.assertIn("UnknownMethod", receipt["children_error"])

    def test_bulk_indexes_and_metadata_cannot_redirect_to_stale_or_foreign_objects(self):
        app, add, items = self.bulk_tree()
        button = add(app, "Select", "push button")
        snapshot = items()
        # A same-name replacement at the recorded index is not the snapshot's
        # object. Reacquisition must compare the unique bus name AND path.
        foreign = Accessible(name="Select", role="push button")
        foreign.path, foreign.app = button.path, SimpleNamespace(bus_name=":1.41")
        app.children = (foreign,)
        errors = []
        with patch.object(access, "cache_items", return_value=snapshot), \
             patch.object(access, "child_references", return_value=[access.reference(button)]):
            self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42, errors=errors))
        self.assertIn("reference mismatch", str(errors))
        app.children = (button,)
        for mutation in [lambda: setattr(button, "name", "Old caption"),
                         lambda: setattr(button, "role", "label"),
                         lambda: setattr(button, "getState", lambda: SimpleNamespace(contains=lambda s: s == 6))]:
            button.name, button.role = "Select", "push button"
            mutation()
            with patch.object(access, "cache_items", return_value=snapshot):
                self.assertIsNone(find(Accessible(app), "Select", "push button", pid=42))

    def test_cached_metadata_keeps_live_children_and_returns_the_exact_native_control(self):
        # GTK's GetItems can know names/roles but report no root children.
        # With all caching disabled each metadata read instead waits for GTK.
        now = 0
        mask = 0
        timeout = 800
        calls = []
        def rpc(operation):
            nonlocal now
            calls.append(operation)
            now += min(0.8, timeout / 1000)
        class Native(Accessible):
            def __init__(self, *children, **kwargs):
                super().__init__(*children, **kwargs)
                self.cached = True
            @property
            def name(self):
                if not (mask & 8 and self.cached): rpc("name")
                return self._name
            @name.setter
            def name(self, value): self._name = value
            @property
            def childCount(self):
                # CHILDREN is deliberately excluded, at every depth.
                return 0 if mask & 2 else len(self.children)
            @childCount.setter
            def childCount(self, value): pass
            def getRoleName(self):
                if not (mask & 16 and self.cached): rpc("numeric role")
                return self.role
            def clear_cache_single(self): self.cached = False
            def getState(self):
                rpc("live state")
                return super().getState()
            def setCacheMask(self, value):
                nonlocal mask
                mask = value
        entry = Native(name="Service name", role="text")
        entry.queryAction = lambda: SimpleNamespace(doAction=lambda index: calls.append((entry, index)) or True)
        app = Native(Native(*(Native(name="panel " + str(i)) for i in range(6)), entry), role="application")
        app.get_process_id = lambda: 42
        root = Native(app)
        def set_timeout(value, startup):
            nonlocal timeout
            self.assertEqual(value, startup)
            timeout = value
        def sleep(seconds):
            nonlocal now
            now += seconds
        api = SimpleNamespace(Registry=SimpleNamespace(getDesktop=lambda index: root),
                              cache=SimpleNamespace(NONE=0, NAME=8, ROLE=16), STATE_DEFUNCT=6,
                              setTimeout=set_timeout)
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access.time, "sleep", side_effect=sleep):
            node = access.wait(lambda: find(desktop(api), "Service name", "text", pid=42),
                               description="entry under forced GC")
        self.assertIs(node, entry)
        self.assertLess(now, 8)
        self.assertEqual(calls, ["name", "numeric role", "live state"])
        self.assertTrue(node.queryAction().doAction(0))
        self.assertEqual(calls[-1], (entry, 0))

    def test_discovery_retries_negative_and_partial_native_trees(self):
        entry = Accessible(name="Service name", role="text")
        counts = iter([-1, 1, 2])
        pids = iter([41, 42, 42, 42])
        class Starting(Accessible):
            @property
            def childCount(self): return next(counts)
            @childCount.setter
            def childCount(self, value): pass
        app = Starting(LookupError("child not exported yet"), entry, role="application")
        app.setCacheMask = lambda mask: None
        app.get_process_id = lambda: next(pids)
        snapshots, errors = [], []
        with patch.object(access.time, "sleep"):
            node = access.wait(lambda: find(Accessible(app), "Service name", "text", pid=42,
                                           errors=errors, trace=SimpleNamespace(tree=snapshots.append)),
                               description="entry after root startup", errors=errors)
        self.assertIs(node, entry)
        self.assertEqual([s["applications"][0].get("child_count") for s in snapshots], [None, -1, 1, 2])
        self.assertIn("child not exported yet", str(errors))

    def test_one_stalled_traversal_uses_the_remaining_observation_budget(self):
        now, timeout = 0, 800
        starts, snapshots, errors = [], [], []
        class Stalled(Accessible):
            @property
            def name(self):
                nonlocal now
                starts.append((now, timeout))
                now += timeout / 1000
                raise RuntimeError("native Name timed out")
            @name.setter
            def name(self, value): pass
        def set_timeout(value, startup):
            nonlocal timeout
            self.assertEqual(value, startup)
            timeout = value
        def sleep(seconds):
            nonlocal now
            now += seconds
        root = Accessible(Accessible(name="first panel"), *(Stalled() for _ in range(20)))
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access.time, "sleep", side_effect=sleep), \
             patch.object(access._atspi, "setTimeout", side_effect=set_timeout), \
             self.assertRaisesRegex(TimeoutError, "entry under stalled GTK"):
            access.wait(lambda: find(root, "Service name", "text", errors=errors,
                                     trace=SimpleNamespace(tree=snapshots.append)),
                        description="entry under stalled GTK", seconds=1.1, errors=errors)
        self.assertLessEqual(now, 1.1)
        self.assertGreaterEqual(len(starts), 2)
        self.assertLessEqual(starts[-1][1], 300)
        self.assertEqual(snapshots[-1]["status"], "deadline-exhausted")
        self.assertEqual(snapshots[-1]["nodes"][2]["error"], "native Name timed out")
        self.assertLessEqual(snapshots[-1]["elapsed_ms"], 1100)
        self.assertIn("native Name timed out", str(errors))

    def test_stale_or_disposed_matching_interfaces_cannot_satisfy_discovery(self):
        class Renamed(Accessible):
            def clear_cache_single(self): self.name = "old caption"
        stale = Renamed(name="Service name", role="text")
        disposed = Accessible(name="Service name", role="text")
        disposed.getState = lambda: SimpleNamespace(contains=lambda state: state == 6)
        entry = Accessible(name="Service name", role="text")
        app = Accessible(stale, disposed, entry, role="application")
        app.setCacheMask = lambda mask: None
        app.get_process_id = lambda: 42
        snapshots = []
        self.assertIs(find(Accessible(app), "Service name", "text", pid=42,
                           trace=SimpleNamespace(tree=snapshots.append)), entry)
        self.assertEqual(snapshots[-1]["nodes"][1]["validation"], "stale")
        self.assertEqual(snapshots[-1]["nodes"][2]["validation"], "defunct-or-unavailable")
        replacement = Accessible(name="Service name", role="text")
        app.children = (replacement,)
        app.childCount = 1
        self.assertIs(find(Accessible(app), "Service name", "text", pid=42), replacement)

    def test_late_native_reply_cannot_satisfy_an_observation(self):
        now = 0
        def check():
            nonlocal now
            now = 0.2
            return True
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             self.assertRaisesRegex(TimeoutError, "late native reply"):
            access.wait(check, description="late native reply", seconds=0.1)

    def test_missed_name_change_refreshes_metadata_on_the_next_attempt(self):
        entry = Accessible(name="Previous page", role="text")
        app = Accessible(entry, role="application")
        app.setCacheMask = lambda mask: None
        app.get_process_id = lambda: 42
        # The live child is absent from the root's cached child array: clearing
        # the cached subtree would never reach its stale NAME property.
        entry.clear_cache_single = lambda: setattr(entry, "name", "Service name")
        now = 0
        def sleep(seconds):
            nonlocal now
            now += seconds
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access.time, "sleep", side_effect=sleep):
            self.assertIs(access.wait(lambda: find(Accessible(app), "Service name", "text", pid=42),
                                      description="entry after page change", seconds=0.2), entry)

    def test_discovery_diagnostics_distinguish_missing_pid_empty_tree_and_role_filter(self):
        app = Accessible(role="application")
        app.setCacheMask = lambda mask: None
        app.get_process_id = lambda: 41
        snapshots = []
        trace = SimpleNamespace(tree=snapshots.append)
        root = Accessible(app)
        self.assertIsNone(find(root, "Service name", "text", pid=42, trace=trace))
        self.assertEqual(snapshots[-1]["status"], "owned-pid-missing")
        self.assertEqual(snapshots[-1]["applications"], [{"pid": 41}])
        app.get_process_id = lambda: 42
        self.assertIsNone(find(root, "Service name", "text", pid=42, trace=trace))
        self.assertEqual(snapshots[-1]["status"], "owned-tree-empty")
        app.children = (Accessible(name="Service name", role="label"),)
        app.childCount = 1
        self.assertIsNone(find(root, "Service name", "text", pid=42, trace=trace))
        self.assertEqual(snapshots[-1]["status"], "name-found-role-filtered")
        app.children[0].role = "text"
        self.assertIs(find(root, "Service name", "text", pid=42, trace=trace), app.children[0])
        self.assertEqual(snapshots[-1]["status"], "found")
        app.children = (LookupError("child disappeared"),)
        self.assertIsNone(find(root, "Service name", "text", pid=42, trace=trace))
        self.assertEqual(snapshots[-1]["status"], "accessibility-query-error")
        self.assertIn("child disappeared", str(snapshots[-1]["errors"]))

    def test_first_discovery_timeout_keeps_timestamped_tree_on_disk(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "discovery.jsonl"
            trace = access.Trace(path)
            # Drive the actual wait/traversal with a controlled clock. Failure
            # precedes any successful application/control snapshot or receipt.
            now = 0
            def sleep(seconds):
                nonlocal now
                now += seconds
            with patch.object(access.time, "monotonic", side_effect=lambda: now), \
                 patch.object(access.time, "sleep", side_effect=sleep), self.assertRaises(TimeoutError):
                trace.emit("launched", owned_pid=42)
                access.wait(lambda: find(Accessible(), "Service name", "text", pid=42, trace=trace),
                            description="first entry", seconds=0.1)
            records = [json.loads(line) for line in path.read_text().splitlines()]
            self.assertEqual(records[-1]["status"], "owned-pid-missing")
            self.assertEqual(records[-1]["nodes"], [])
            self.assertGreaterEqual(records[-1]["monotonic_ms"], records[0]["monotonic_ms"])
            self.assertGreater(records[-1]["unix_ms"], 0)

    def test_bus_probe_uses_daemon_pid_before_querying_only_owned_root_and_cache(self):
        records = []
        trace = SimpleNamespace(emit=lambda stage, **values: records.append({"stage": stage, **values}))
        replies = iter(["('unix:path=/test',)", "([':1.1', ':1.2'],)", "(uint32 41,)", "(uint32 42,)",
                        '<node><interface name="org.a11y.atspi.Accessible"/></node>', ""])
        commands = []
        def run(args, **kwargs):
            commands.append(args)
            return SimpleNamespace(returncode=0, stdout=next(replies), stderr="")
        with patch.object(access.subprocess, "run", side_effect=run):
            access.bus_diagnostics(trace, 42)
        self.assertEqual(records[-3]["services"], [":1.2"])
        for args in commands[-2:]:
            self.assertEqual(args[args.index("--dest") + 1], ":1.2")
        self.assertIn("/org/a11y/atspi/accessible/root", commands[-2])
        self.assertIn("/org/a11y/atspi/cache", commands[-1])

    def test_text_reads_use_observed_unicode_character_offsets_and_retain_actual_values(self):
        # GtkEntry's editable GetText clamps a negative end to zero in GTK 4.14.
        # Python len counts characters: these literals need neither UTF-8 byte
        # lengths nor UTF-16 code units (the combining mark is its own offset).
        for text, count in [("", 0), ("🐈x", 2), ("日本語 e\u0301 🐈", 8)]:
            node = Accessible(name="Service name", role="text")
            def get_text(start, end):
                self.assertEqual((start, end), (0, count))
                return text[:max(0, end)]
            node.queryText = lambda: SimpleNamespace(characterCount=count, getText=get_text)
            observations = []
            access.assert_text(node, text, observations, "committed edit")
            self.assertEqual(observations[-1]["actual"], text)
            self.assertEqual(observations[-1]["character_count"], count)
        node.queryText = lambda: SimpleNamespace(characterCount=2, getText=lambda *args: "")
        with self.assertRaisesRegex(AssertionError, "committed edit.*character_count.*actual"):
            access.assert_text(node, "🐈x", observations, "committed edit")
        self.assertEqual(observations[-1]["actual"], "")
        self.assertEqual(observations[-1]["expected"], "🐈x")

    def test_bus_probe_deadline_marks_incomplete_pid_enumeration(self):
        now = 0
        records = []
        trace = SimpleNamespace(emit=lambda stage, **values: records.append({"stage": stage, **values}))
        replies = iter(["('unix:path=/test',)", "([':1.1', ':1.2'],)"])
        def run(args, **kwargs):
            nonlocal now
            self.assertLessEqual(kwargs["timeout"], 0.8)
            now += 1
            if now == 3:
                raise access.subprocess.TimeoutExpired(args, kwargs["timeout"], output=b"partial reply", stderr=b"still waiting")
            return SimpleNamespace(returncode=0, stdout=next(replies), stderr="")
        with patch.object(access.time, "monotonic", side_effect=lambda: now), \
             patch.object(access.subprocess, "run", side_effect=run):
            access.bus_diagnostics(trace, 42)
        self.assertEqual(records[-1]["stage"], "owned-a11y-services")
        self.assertFalse(records[-1]["complete"], "an incomplete probe cannot establish absence of an owned bus connection")
        self.assertEqual(records[-1]["checked"], 0)
        self.assertEqual(records[-2]["stdout"], "partial reply")
        self.assertEqual(records[-2]["stderr"], "still waiting")

    def test_application_child_cache_is_disabled_before_traversing_the_owned_process(self):
        old = Accessible(Accessible(name="Service name", role="text"), role="application")
        entry = Accessible(name="Service name", role="text")
        current = Accessible(entry, role="application")
        current.childCount = 0  # incomplete GetItems cache before Parent is known
        current.setCacheMask = lambda mask: setattr(current, "childCount", 0 if mask & 2 else 1)
        old.setCacheMask = lambda mask: None
        old.get_process_id = lambda: 41
        current.get_process_id = lambda: 42
        self.assertIs(find(Accessible(old, current), "Service name", "text", pid=42), entry)

    def test_glib_error_during_traversal_does_not_hide_the_owned_entry(self):
        class AtspiError(Exception): pass  # GLib.Error is not a RuntimeError
        entry = Accessible(name="Service name", role="text")
        errors = []
        with patch.object(access, "ACCESS_ERRORS", (RuntimeError, LookupError, AtspiError), create=True):
            self.assertIs(find(Accessible(AtspiError("object disappeared"), entry),
                               "Service name", "text", errors=errors), entry)
        self.assertIn("object disappeared", str(errors))

    def test_focus_is_observed_on_a_fresh_accessible_before_keyboard_input(self):
        entry = Accessible(name="Service name", role="text")
        focused = False
        entry.getState = lambda: SimpleNamespace(contains=lambda state: focused and state == 12)
        root = Accessible(entry)
        self.assertIsNone(access.focused(root, "Service name", "text", 12))
        focused = True
        self.assertIs(access.focused(root, "Service name", "text", 12), entry)
        replacement = Accessible(name="Service name", role="text")
        replacement.getState = entry.getState
        self.assertIs(access.focused(Accessible(replacement), "Service name", "text", 12), replacement)

    def test_wait_reports_exact_observation_and_last_accessibility_error(self):
        with self.assertRaisesRegex(TimeoutError, "entry focus before Tab.*object disappeared"):
            access.wait(lambda: False, description="entry focus before Tab", seconds=0,
                        errors=["object disappeared"])

    def test_wait_dispatches_registration_signals_before_querying_accessibility(self):
        registered = False
        def dispatch(_blocking):
            nonlocal registered
            registered = True
        context = SimpleNamespace(pending=lambda: not registered, iteration=dispatch)
        with patch.object(access, "GLib", SimpleNamespace(MainContext=SimpleNamespace(default=lambda: context))):
            self.assertTrue(access.wait(lambda: registered, description="owned app registration"))

    def test_wait_bounds_client_dispatch_even_with_a_continuously_ready_source(self):
        turns = 0
        def dispatch(_blocking):
            nonlocal turns
            turns += 1
        context = SimpleNamespace(pending=lambda: True, iteration=dispatch)
        with patch.object(access, "GLib", SimpleNamespace(MainContext=SimpleNamespace(default=lambda: context))):
            self.assertTrue(access.wait(lambda: turns > 0, description="entry despite busy client context"))
        self.assertLess(turns, 100, "client dispatch must return to the bounded observation")

    def test_wait_retries_transient_state_query_errors_and_retains_diagnostics(self):
        checks = iter([LookupError("state proxy disappeared"), True])
        def check():
            value = next(checks)
            if isinstance(value, Exception): raise value
            return value
        errors = []
        with patch.object(access.time, "sleep"):
            self.assertTrue(access.wait(check, description="entry focus before Tab", errors=errors))
        self.assertIn("state proxy disappeared", str(errors))

    def test_live_desktop_lookup_finds_controls_beyond_a_partial_cached_tree(self):
        entry = Accessible(name="Service name", role="text")
        button = Accessible(name="Run service", role="push button")
        root = Accessible(entry, button)
        root.childCount = 1
        def set_cache_mask(mask):
            if not mask & 2:
                root.childCount = 2
        root.setCacheMask = set_cache_mask
        api = SimpleNamespace(Registry=SimpleNamespace(getDesktop=lambda index: root),
                              cache=SimpleNamespace(NONE=0, NAME=8, ROLE=16), STATE_DEFUNCT=6,
                              setTimeout=lambda *args: None)
        self.assertIs(find(desktop(api), "Run service", "push button"), button)

    def test_named_label_cannot_satisfy_a_required_button_role(self):
        label = Accessible(name="Run service", role="label")
        button = Accessible(name="Run service", role="push button")
        self.assertIs(find(Accessible(label, button), "Run service", "push button"), button)

    def test_defunct_child_does_not_hide_later_controls(self):
        button = Accessible()
        frame = Accessible(Accessible(), LookupError("defunct"), button)
        self.assertEqual(list(walk(frame)), [frame, frame.children[0], button])

    def test_x11_pointer_uses_window_coordinates_and_observed_device_scale(self):
        # GTK 4.14 screen extents have origin (0, 0), even for the toggle.
        # The correct window-local toggle is (12, 100), at scales one and two.
        for device, expected in [(rect(80, 60, 400, 340), [102, 118]),
                                 (rect(80, 60, 800, 680), [204, 236])]:
            with self.subTest(width=device.width):
                self.assertEqual(x11_point(rect(12, 100, 180, 36),
                                           rect(0, 0, 400, 340), device), expected)

    def test_invalid_or_unallocated_native_geometry_cannot_be_clicked(self):
        for bounds, frame, geometry in [
            (rect(0, 0, 0, 36), rect(0, 0, 400, 340), rect(0, 0, 400, 340)),
            (rect(12, 100, 180, 36), rect(0, 0, 0, 0), rect(0, 0, 400, 340)),
            (rect(12, 100, 180, 36), rect(0, 0, 400, 340), rect(0, 0, 800, 340)),
        ]:
            with self.subTest(bounds=bounds), self.assertRaises(AssertionError):
                x11_point(bounds, frame, geometry)


class X11ClickDriver(unittest.TestCase):
    """Deadline/fault injection only; xtest_click.py checks actual X11 delivery."""
    def setUp(self):
        self.now, self.delay, self.commands = 0.0, 0.01, []
        self.geometry = dict(WINDOW="42", X="80", Y="60", WIDTH="400", HEIGHT="340", SCREEN="0")
        self.client_geometry = {k: int(v) for k, v in self.geometry.items()}
        self.position = dict(X="251", Y="91", SCREEN="0", WINDOW="42")
        self.pointer_path = [1, 42, 43]
        self.pid, self.title, self.focus = "1234", "Nona controls probe", "42"
        self.after_motion = lambda: None
        self.after_position = lambda: None

    def command(self, command, **kwargs):
        self.commands.append(command)
        left = kwargs["timeout"]
        if left < self.delay:
            self.now += left
            raise TimeoutError("remaining click budget")
        self.now += self.delay
        operation = command[1]
        value = ""
        if command[0] != "xdotool":
            self.assertEqual(command[1], "-B")
            self.assertEqual(Path(command[2]).name, "x11_pointer.py")
            self.assertLessEqual(left, 0.8)
            if command[3] == "geometry":
                self.assertEqual(command[4], "42")
                return SimpleNamespace(stdout=json.dumps(self.client_geometry))
            self.assertEqual(command[3], "0")
            return SimpleNamespace(stdout=json.dumps(dict(
                screen=int(self.position["SCREEN"]), point=[int(self.position[k]) for k in ["X", "Y"]],
                root=self.pointer_path[0], child=self.pointer_path[1], path=self.pointer_path,
                client_geometry=self.client_geometry,
                window_point=[int(self.position[k]) - self.client_geometry[k] for k in ["X", "Y"]],
                same_screen=self.position["SCREEN"] == "0")))
        if operation == "getwindowgeometry": value = self.geometry
        elif operation == "getwindowpid": value = self.pid
        elif operation == "getwindowname": value = self.title
        elif operation == "getwindowfocus": value = self.focus
        elif operation == "getmouselocation":
            value = dict(self.position)
            self.after_position()
        elif operation == "mousemove":
            self.assertEqual(command[2:4], ["--screen", "0"])
            self.position.update(X=command[4], Y=command[5], SCREEN="0", WINDOW="42")
            self.after_motion()
        if isinstance(value, dict): value = "\n".join(k + "=" + v for k, v in value.items())
        return SimpleNamespace(stdout=value)

    def click(self, run=None):
        with patch.object(access.time, "monotonic", lambda: self.now):
            return access.x11_click("42", [171, 31], dict(self.geometry), run or self.command,
                                    pid=1234, title="Nona controls probe")

    def assert_no_click(self):
        self.assertFalse(any(command[1] == "click" for command in self.commands))

    def test_stationary_and_moving_clicks_use_root_device_position_and_one_button(self):
        for start in [dict(self.position), dict(X="1", Y="2", SCREEN="1", WINDOW="9")]:
            self.position, self.commands = start, []
            result = self.click()
            self.assertEqual(result["pointer"]["point"], [251, 91])
            self.assertEqual(result["pointer"]["screen"], 0)
            self.assertEqual(result["pointer"]["path"], [1, 42, 43])
            self.assertEqual([c for c in self.commands if c[1] == "click"], [["xdotool", "click", "1"]])
            self.assertEqual(len([c for c in self.commands if c[1] == "mousemove"]), int(result["moved"]))

    def test_one_absolute_three_second_budget(self):
        self.delay = 2.9
        with self.assertRaises(TimeoutError): self.click()
        self.assertLessEqual(self.now, 3)
        self.assert_no_click()

    def test_reparented_client_origin_is_translated_before_motion_at_both_scales(self):
        # Model the old xdotool error: it adds the client's parent offset twice.
        for scale in [1, 2]:
            self.setUp()
            self.geometry.update(X="581", Y="502", WIDTH=str(760*scale), HEIGHT=str(650*scale))
            self.client_geometry = {**{k: int(v) for k, v in self.geometry.items()}, "X": 580, "Y": 482}
            self.pointer_path = [1, 9, 42]
            point = [376*scale, 209*scale]
            with patch.object(access.time, "monotonic", lambda: self.now):
                result = access.x11_click("42", point, self.geometry, self.command,
                                         pid=1234, title=self.title)
            self.assertEqual(result["expected"]["point"], [580+point[0], 482+point[1]])
            self.assertEqual(result["pointer"]["window_point"], point)
            self.assertEqual(result["pointer"]["client_geometry"], self.client_geometry)
            self.assertEqual([c for c in self.commands if c[1] == "click"], [["xdotool", "click", "1"]])

    def test_native_geometry_translates_client_zero_instead_of_parent_relative_offset(self):
        # Load the helper without requiring a local Xlib installation/server.
        # Its native calls are exercised with real GTK in the hosted XTest job.
        with patch.dict(sys.modules, {"Xlib": SimpleNamespace(X=None, display=None)}):
            helper = runpy.run_path(str(Path(__file__).with_name("x11_pointer.py")))
        calls = []
        root = SimpleNamespace(id=1)
        client = SimpleNamespace(get_geometry=lambda: SimpleNamespace(
            root=root, x=1, y=20, width=760, height=650))
        def translate(source, x, y):
            self.assertIs(source, client)
            calls.append((x, y))
            return SimpleNamespace(same_screen=True, x=580+x, y=482+y)
        root.translate_coords = translate
        connection = SimpleNamespace(create_resource_object=lambda kind, wid: client,
                                     screen_count=lambda: 2,
                                     screen=lambda i: SimpleNamespace(root=root if i == 1 else SimpleNamespace(id=2)))
        result = helper["geometry"](connection, 42)
        self.assertEqual(calls, [(0, 0)])
        self.assertEqual(result, dict(WINDOW=42, X=580, Y=482, WIDTH=760, HEIGHT=650, SCREEN=1))

    def test_motion_and_position_verification_share_the_remaining_budget(self):
        self.position["X"] = "1"
        def expensive(command, **kwargs):
            self.delay = 2.9 if command[1] in ["mousemove", "getmouselocation"] else 0
            # The initial pointer read is cheap; motion and final verification
            # reproduce the old 2.9 + 2.9 + 2.9-second authorization bug.
            if command[1] == "getmouselocation" and not any(c[1] == "mousemove" for c in self.commands):
                self.delay = 0
            return self.command(command, **kwargs)
        with self.assertRaises(TimeoutError): self.click(expensive)
        self.assertLessEqual(self.now, 3)
        self.assert_no_click()

    def test_stationary_foreign_window_is_rejected_without_motion_or_button(self):
        self.pointer_path = [1, 99]
        with self.assertRaisesRegex(AssertionError, "another window") as caught: self.click()
        report = json.loads(caught.exception.__notes__[-1].split(": ", 1)[1])
        self.assertEqual(report["expected"], dict(screen=0, point=[251, 91], window=42, window_point=[171, 31]))
        self.assertEqual(report["pointer"], dict(screen=0, point=[251, 91], root=1, child=99,
                                               path=[1, 99], same_screen=True, client_geometry=self.client_geometry,
                                               window_point=[171, 31]))
        self.assertEqual(report["legacy_pointer"]["WINDOW"], "42")
        self.assert_no_click()
        self.assertFalse(any(c[1] == "mousemove" for c in self.commands))

    def test_target_on_pointer_path_accepts_ambiguous_legacy_window(self):
        # The server path reaches the target and its mapped child even when
        # xdotool's WM_STATE resolution reports a different window (or none).
        for legacy_window in ["99", "0", None]:
            self.commands = []
            if legacy_window is None: self.position.pop("WINDOW")
            else: self.position["WINDOW"] = legacy_window
            with self.subTest(legacy_window=legacy_window):
                result = self.click()
                self.assertEqual(result["pointer"], dict(screen=0, point=[251, 91], root=1, child=42,
                                                       path=[1, 42, 43], same_screen=True, client_geometry=self.client_geometry,
                                                       window_point=[171, 31]))
                self.assertEqual(result["legacy_pointer"].get("WINDOW"), legacy_window)
                self.assertEqual([c for c in self.commands if c[1] == "click"], [["xdotool", "click", "1"]])
                self.assertEqual(len([c for c in self.commands if c[0] != "xdotool"]), 2)

    def test_late_success_and_deadline_after_move_do_not_authorize_click(self):
        for at in [1, 4, 5, 6, 10, 11, 12, 13]:
            self.setUp()
            self.position["X"] = "1"
            def late(command, **kwargs):
                result = self.command(command, **kwargs)
                if len(self.commands) == at: self.now = 3.01
                return result
            with self.subTest(at=at), self.assertRaises(TimeoutError): self.click(late)
            self.assert_no_click()

    def test_pointer_subprocess_has_a_short_timeout_within_the_click_budget(self):
        def slow_pointer(command, **kwargs):
            self.delay = 0.9 if command[0] != "xdotool" else 0.01
            return self.command(command, **kwargs)
        with self.assertRaises(TimeoutError): self.click(slow_pointer)
        self.assertLessEqual(self.now, 3)
        self.assert_no_click()

    def test_wrong_position_screen_and_foreign_window_are_rejected(self):
        for field, value in [("X", "250"), ("SCREEN", "1"), ("path", [1, 99])]:
            self.setUp()
            self.position["X"] = "1"
            def disrupt():
                if field == "path": self.pointer_path = value
                else: self.position[field] = value
            self.after_motion = disrupt
            with self.subTest(field=field), self.assertRaisesRegex(AssertionError, "X11 pointer"):
                self.click()
            self.assert_no_click()

    def test_geometry_identity_and_focus_are_checked_again_after_motion(self):
        for field in ["origin", "size", "window", "pid", "title", "focus"]:
            self.setUp()
            self.position["X"] = "1"
            def steal():
                if field == "origin": self.geometry["X"] = "81"
                elif field == "size": self.geometry["WIDTH"] = "401"
                elif field == "window": self.geometry["WINDOW"] = "99"
                elif field == "pid": self.pid = "9999"
                elif field == "title": self.title = "replacement"
                else: self.focus = "99"
            self.after_motion = steal
            with self.subTest(field=field), self.assertRaisesRegex(AssertionError, "X11 window"):
                self.click()
            self.assert_no_click()

    def test_focus_theft_after_final_position_is_rejected(self):
        queries = [0]
        def steal():
            queries[0] += 1
            if queries[0] == 2: self.focus = "99"
        self.after_position = steal
        with self.assertRaisesRegex(AssertionError, "focus"): self.click()
        self.assert_no_click()

    def test_command_failure_never_retries_or_clicks(self):
        def fail(command, **kwargs):
            result = self.command(command, **kwargs)
            if command[1] == "getwindowname": raise RuntimeError("BadWindow")
            return result
        with self.assertRaisesRegex(RuntimeError, "BadWindow"): self.click(fail)
        self.assert_no_click()


class WireDriver(unittest.TestCase):
    """GTK-shaped lazy exports; libatspi never resolves an owned child."""
    def setUp(self):
        self.now, self.delay, self.calls, self.actions = 0, 0.3, [], []
        self.service = ":1.42"
        self.app = Accessible(role="application")
        self.app.path, self.app.app = "/root", SimpleNamespace(bus_name=self.service)
        self.app.setCacheMask = lambda mask: None
        self.app.getChildAtIndex = self.null_index
        self.nodes = {
            "/root": ["", 100, None, ["/frame"]],
            "/frame": ["Owned frame", 102, "/root", ["/box"]],
            "/box": ["", 101, "/frame", ["/entry", "/button"]],
            "/entry": ["Service name", 105, "/box", []],
            "/button": ["Select", 104, "/box", []],
        }
        self.exported = {"/root", "/frame", "/box"}
        self.states, self.text = {}, "initial"
        self.caret, self.selections = 7, []
        api = SimpleNamespace(cache=SimpleNamespace(NAME=8, ROLE=16), STATE_DEFUNCT=6,
                              STATE_FOCUSED=12, STATE_MODAL=16, STATE_ACTIVE=1, STATE_SHOWING=25,
                              setTimeout=lambda *args: None)
        for number, role in enumerate(["application", "panel", "frame", "dialog", "push button", "text", "label"]):
            setattr(api, "ROLE_" + role.upper().replace(" ", "_"), number + 100)
        glib = SimpleNamespace(Variant=lambda signature, value: SimpleNamespace(value=value, signature=signature),
                               VariantType=SimpleNamespace(new=lambda signature: signature))
        gio = SimpleNamespace(DBusCallFlags=SimpleNamespace(NONE=0))
        connection = SimpleNamespace(is_closed=lambda: False, call_sync=self.reply)
        self.bus = SnapshotBus(self, connection)
        connection.call, connection.call_finish = self.bus.call, self.bus.call_finish
        gio.Cancellable = SimpleNamespace(new=self.bus.cancellable)
        glib.MainContext = SimpleNamespace(default=lambda: self.bus.context)
        glib.timeout_source_new = self.bus.context.timeout
        # Isolate process-wide admission between independent simulated buses,
        # never between batches or repeated observations on the same bus.
        for name, value in [("_atspi", api), ("GLib", glib), ("Gio", gio), ("_connection", connection),
                            ("_gio_outstanding", set())]:
            change = patch.object(access, name, value, create=True)
            change.start()
            self.addCleanup(change.stop)
        change = patch.object(access.time, "monotonic", side_effect=lambda: self.now)
        change.start()
        self.addCleanup(change.stop)

    def null_index(self, index):
        self.now += 0.8  # the retained run spent 801/609 ms here, then got null
        return None

    def ref(self, path):
        return (self.service, path) if path else ("", "/org/a11y/atspi/null")

    def rows(self):
        return [(self.ref(path), self.ref(self.app.path), self.ref(parent),
                 self.nodes[parent][3].index(path) if parent and path in self.nodes[parent][3] else -1,
                 len(children) if parent else 0, ["org.a11y.atspi.Accessible"], name, role, "", [0, 0])
                for path, (name, role, parent, children) in self.nodes.items() if path in self.exported]

    def reply(self, service, path, interface, method, parameters, signature, flags, timeout, cancel):
        self.assertGreater(timeout, 0)
        self.assertLessEqual(timeout, 800)
        replies = {"GetConnectionUnixProcessID": "(u)", "GetItems": "(a((so)(so)(so)iiassusau))",
                   "GetChildren": "(a(so))", "GetAll": "(a{sv})", "Get": "(v)",
                   "GetChildAtIndex": "((so))", "GetRole": "(u)", "GetState": "(au)",
                   "GetExtents": "((iiii))", "SetTextContents": "(b)", "GetText": "(s)", "DoAction": "(b)",
                   "GetNSelections": "(i)", "GetSelection": "(ii)"}
        arguments = {"GetConnectionUnixProcessID": "(s)", "GetAll": "(s)", "Get": "(ss)",
                     "GetChildAtIndex": "(i)", "GetExtents": "(u)", "SetTextContents": "(s)",
                     "GetText": "(ii)", "DoAction": "(i)", "GetSelection": "(i)"}
        self.assertEqual(signature, replies[method])
        self.assertEqual(parameters.signature if parameters else None, arguments.get(method))
        self.calls.append((path, interface, method, timeout))
        self.now += min(self.delay, timeout / 1000)
        if self.delay > timeout / 1000: raise RuntimeError("wire timeout")
        args = parameters.value if parameters is not None else ()
        if method == "GetConnectionUnixProcessID": value = getattr(self, "pid", 42)
        elif method == "GetItems": value = self.rows()
        else:
            self.assertEqual(service, self.service)
            if path not in self.nodes: raise LookupError("UnknownObject")
            name, role, parent, children = self.nodes[path]
            if method == "GetChildren":
                self.exported.update(children)  # the request realizes immediate children
                value = [self.ref(child) for child in children]
            elif method == "GetAll":
                self.assertEqual(args, ("org.a11y.atspi.Accessible",))
                value = {"Name": name, "Parent": self.ref(parent), "ChildCount": len(children),
                         "Description": "", "Locale": "C", "AccessibleId": ""}
            elif method == "Get":
                value = {"Parent": self.ref(parent), "CharacterCount": len(self.text), "ChildCount": len(children),
                         "CaretOffset": self.caret}[args[1]]
                if args[1] in ["CharacterCount", "CaretOffset"]:
                    self.assertEqual(args[0], "org.a11y.atspi.Text")
            elif method == "GetChildAtIndex":
                value = self.ref(children[args[0]])
            elif method == "GetRole": value = role
            elif method == "GetState":
                bits = self.states.get(path, 0)
                value = [bits & 0xffffffff, bits >> 32]
            elif method == "GetExtents":
                self.assertEqual(args, (1,))
                value = getattr(self, "bounds", {}).get(path, (12, 13, 300, 36))
            elif method == "SetTextContents":
                self.text, value = args[0], True
            elif method == "GetText": value = self.text[args[0]:args[1]]
            elif method == "GetNSelections": value = len(self.selections)
            elif method == "GetSelection":
                self.assertEqual(interface, "org.a11y.atspi.Text")
                value = self.selections[args[0]]
                return SimpleNamespace(unpack=lambda: tuple(value))
            elif method == "DoAction":
                self.actions.append((path, args))
                value = True
            else: self.fail("unexpected wire method " + method)
        return SimpleNamespace(unpack=lambda: (value,))

    def lookup(self, name="Service name", role="text", **kwargs):
        return find(Accessible(self.app), name, role, pid=getattr(self, "pid", 42), **kwargs)

    def test_repeat_reference_lookup_keeps_live_checks_without_rediscovery(self):
        self.delay = 0
        node = self.lookup()
        self.calls.clear()
        observations = []
        found = self.lookup(hint=node, trace=SimpleNamespace(tree=observations.append))
        self.assertEqual(access.reference(found), self.ref("/entry"))
        calls = [(path, method) for path, _, method, _ in self.calls]
        self.assertEqual(calls.count(("/org/freedesktop/DBus", "GetConnectionUnixProcessID")), 1)
        self.assertIn(("/entry", "GetAll"), calls)
        self.assertIn(("/entry", "GetRole"), calls)
        self.assertIn(("/entry", "GetState"), calls)
        self.assertIn(("/box", "Get"), calls)
        self.assertIn(("/frame", "Get"), calls)
        self.assertIn(("/root", "GetChildren"), calls)
        self.assertFalse(any(method == "GetItems" for _, method in calls))
        self.assertEqual(observations[-1]["nodes"][0]["source"], "previous-reference")
        self.assertEqual(observations[-1]["nodes"][0]["validation"], "live")
        # Retaining a lookup result must not bypass the later pre-input check.
        self.nodes["/root"][3] = []
        with self.assertRaisesRegex(RuntimeError, "detached"):
            found.setTextContents("must not be delivered")
        self.assertEqual(self.text, "initial")

    def test_known_parent_reads_overlap_identity_but_attachment_follows_ancestry(self):
        self.delay = 0
        self.captured_tree()
        node = self.lookup()
        self.assertIsNotNone(node)
        self.calls.clear()
        self.bus.latency = lambda path, method: 0.05
        before = self.now
        observation = {}
        with access.budget(8), access.recording_queries(observation):
            self.assertTrue(node.validate("Service name", "text", {}))
        elapsed = self.now - before
        parents = [q for q in observation["queries"] if q["operation"].endswith("Properties.Get")]
        identity = next(q for q in observation["queries"] if q["operation"].endswith("Properties.GetAll"))
        attachment = next(q for q in observation["queries"] if q["operation"].endswith("GetChildren"))
        self.assertEqual(len(parents), len(node.parent_hints) - 1)
        self.assertTrue(all(q["started_monotonic_ms"] == identity["started_monotonic_ms"] for q in parents))
        self.assertGreaterEqual(attachment["started_monotonic_ms"], max(q["started_monotonic_ms"] + q["elapsed_ms"] for q in parents))
        self.assertLessEqual(elapsed, 0.100001)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(len(access._gio_outstanding), 0)

    def test_controls_startup_uses_complete_snapshot_for_presence_and_only_retains_hints(self):
        import ast
        self.delay = 0
        expected, frame = self.captured_tree()
        source = ast.parse(Path(__file__).with_name("drive-controls.py").read_text(encoding="utf-8"))
        selected = [item for item in source.body if isinstance(item, ast.FunctionDef) and item.name == "initial_controls"]
        self.assertTrue(selected, "startup must share its complete independently live snapshot")
        with tempfile.TemporaryDirectory() as directory:
            lookups = []
            def accessible(name, role):
                lookups.append((name, role))
                self.assertEqual((name, role), (frame.identity[0], "frame"))
                return frame
            context = dict(accessible=accessible, write_snapshot=access.write_snapshot,
                           tree_path=Path(directory) / "tree.json", pyatspi=SimpleNamespace(WINDOW_COORDS=1),
                           app=SimpleNamespace(pid=42), accessibility_errors=[], trace=None, environment={},
                           lookup_hints={}, wire_node=access.wire_node, reference=access.reference,
                           wait=lambda check, description: self.assertTrue(check()))
            exec(compile(ast.Module(body=selected, type_ignores=[]), "drive-controls.py", "exec"), context)
            context["initial_controls"]()
            self.assertEqual(lookups, [(frame.identity[0], "frame")])
            snapshot = json.loads(context["tree_path"].read_text())
        self.assertEqual(snapshot["tree"], expected)
        self.assertTrue(snapshot["complete"])
        self.assertEqual(snapshot["query_count"], 157)
        hints = context["lookup_hints"]
        self.assertEqual(set(hints), {("Service name", "text"), ("Run service", "push button"),
                                     ("Enabled", "check box"), ("Choose folder", "push button")})
        node = hints[("Service name", "text")]
        self.assertEqual(len(node.parent_hints), 7)
        self.calls.clear()
        self.assertIsNotNone(self.lookup(hint=node))
        self.assertFalse(any(method == "GetItems" for _, _, method, _ in self.calls))
        self.nodes[node.path][0] = "Renamed after snapshot"
        with self.assertRaisesRegex(RuntimeError, "stale"):
            node.setTextContents("must not edit")
        self.assertEqual(self.text, "initial")

    def test_controls_startup_waits_for_required_names_in_complete_live_snapshots(self):
        import ast
        self.delay = 0
        expected, frame = self.captured_tree()
        entry = next(row["reference"][1] for row in expected if row["name"] == "Service name")
        self.nodes[entry][0] = ""
        parsed = ast.parse(Path(__file__).with_name("drive-controls.py").read_text(encoding="utf-8"))
        selected = [item for item in parsed.body if isinstance(item, ast.FunctionDef) and item.name == "initial_controls"]
        snapshots, hints = [], {}
        def snapshot(*args, **kwargs):
            result = access.write_snapshot(*args, **kwargs)
            snapshots.append(result)
            self.nodes[entry][0] = "Service name"
            return result
        def waiting(check, description):
            with access.budget(8):
                self.assertFalse(check(), "a complete early tree is not proof of required names")
                self.assertEqual(hints, {}, "do not publish partial startup hints")
                self.assertTrue(check())
        with tempfile.TemporaryDirectory() as directory:
            context = dict(accessible=lambda *args: frame, write_snapshot=snapshot,
                           tree_path=Path(directory) / "tree.json", pyatspi=SimpleNamespace(WINDOW_COORDS=1),
                           app=SimpleNamespace(pid=42), accessibility_errors=[], trace=None, environment={},
                           lookup_hints=hints, wire_node=access.wire_node, reference=access.reference, wait=waiting)
            exec(compile(ast.Module(body=selected, type_ignores=[]), "drive-controls.py", "exec"), context)
            context["initial_controls"]()
        self.assertEqual(len(snapshots), 2)
        self.assertTrue(all(row["complete"] and len(row["tree"]) == 29 for row in snapshots))
        self.assertEqual(json.loads(json.dumps(snapshots[-1]["tree"])), expected)
        self.assertEqual(hints[("Service name", "text")].identity, ("Service name", "text"))

    def test_controls_startup_keeps_one_deadline_and_never_retries_failed_snapshots(self):
        import ast
        self.delay = 0
        expected, frame = self.captured_tree()
        entry = next(row["reference"][1] for row in expected if row["name"] == "Service name")
        self.nodes[entry][0] = ""
        parsed = ast.parse(Path(__file__).with_name("drive-controls.py").read_text(encoding="utf-8"))
        selected = [item for item in parsed.body if isinstance(item, ast.FunctionDef) and item.name == "initial_controls"]
        with tempfile.TemporaryDirectory() as directory:
            context = dict(accessible=lambda *args: frame, write_snapshot=access.write_snapshot,
                           tree_path=Path(directory) / "tree.json", pyatspi=SimpleNamespace(WINDOW_COORDS=1),
                           app=SimpleNamespace(pid=42), accessibility_errors=[], trace=None, environment={},
                           lookup_hints={}, wire_node=access.wire_node, reference=access.reference,
                           wait=lambda check, description: access.wait(check, description=description))
            exec(compile(ast.Module(body=selected, type_ignores=[]), "drive-controls.py", "exec"), context)
            def advance(seconds): self.now += seconds
            with patch.object(access, "pump"), patch.object(access.time, "sleep", side_effect=advance), access.budget(0.2):
                with self.assertRaisesRegex(TimeoutError, "complete initial controls snapshot"):
                    context["initial_controls"]()
            self.assertAlmostEqual(self.now, 0.2)
            self.assertEqual(context["lookup_hints"], {})
            self.assertTrue(all(timeout <= 200 for _, _, _, timeout in self.calls))
            with patch.dict(context, write_snapshot=lambda *a, **k: (_ for _ in ()).throw(RuntimeError("failed snapshot retained"))):
                with self.assertRaisesRegex(AssertionError, "failed snapshot retained"):
                    context["initial_controls"]()
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(len(access._gio_outstanding), 0)

    def test_repeat_reference_failures_are_traced_and_discover_live_replacements(self):
        self.delay = 0
        original = {p: [n, r, parent, list(children)] for p, (n, r, parent, children) in self.nodes.items()}
        for fault in ["name", "role", "defunct", "detached", "missing", "parent"]:
            with self.subTest(fault=fault):
                self.nodes = {p: [n, r, parent, list(children)] for p, (n, r, parent, children) in original.items()}
                self.states = {}
                node = self.lookup()
                if fault == "name": self.nodes["/entry"][0] = "Old entry"
                if fault == "role": self.nodes["/entry"][1] = 106
                if fault == "defunct": self.states["/entry"] = 1 << 6
                if fault == "detached":
                    self.nodes["/root"][3] = ["/newframe"]
                    self.nodes["/newframe"] = ["Replacement frame", 102, "/root", ["/replacement"]]
                    parent = "/newframe"
                else:
                    parent = "/box"
                    self.nodes["/box"][3] = ["/replacement", "/button"]
                if fault == "missing": del self.nodes["/entry"]
                if fault == "parent": self.nodes["/entry"][2] = "/entry"
                self.nodes["/replacement"] = ["Service name", 105, parent, []]
                observations = []
                found = self.lookup(hint=node, trace=SimpleNamespace(tree=observations.append))
                self.assertEqual(access.reference(found), self.ref("/replacement"))
                rejected = observations[-1]["nodes"][0]
                self.assertEqual(rejected["source"], "previous-reference")
                self.assertTrue(rejected.get("error") or rejected.get("validation") != "live")
                self.assertEqual(observations[-1]["nodes"][-1]["validation"], "live")
                self.assertEqual(self.actions, [])

    def test_repeat_reference_rechecks_pid_focus_and_original_deadline(self):
        self.delay = 0
        node = self.lookup()
        observations = []
        self.pid = 99
        self.assertIsNone(find(Accessible(self.app), "Service name", "text", pid=42, hint=node,
                               trace=SimpleNamespace(tree=observations.append)))
        self.assertIn("unowned", str(observations[-1]["errors"]))
        self.pid = 42
        self.assertIsNone(access.focused(Accessible(self.app), "Service name", "text", 12, pid=42, hint=node))
        self.states["/entry"] = 1 << 12
        self.assertIsNotNone(access.focused(Accessible(self.app), "Service name", "text", 12, pid=42, hint=node))
        self.bus.ignore_limits = True
        self.bus.latency = lambda path, method: 0.5
        before = self.now
        with access.budget(0.1):
            self.assertIsNone(self.lookup(hint=node, trace=SimpleNamespace(tree=observations.append)))
        # Existing GIO cancellation has its own bounded 100 ms drain after
        # acceptance expires. It must never turn a late reply into success.
        self.assertLessEqual(self.now - before, 0.2 + 1e-9)
        self.assertEqual(observations[-1]["status"], "deadline-exhausted")
        self.assertTrue(all(timeout <= 100 for _, _, _, timeout in self.bus.started[-4:]))
        self.assertTrue(all(q["started_monotonic_ms"] < observations[-1]["deadline_monotonic_ms"]
                            for q in observations[-1]["queries"]))
        self.now += 0.5
        while self.bus.context.pending(): self.bus.context.iteration(False)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(len(access._gio_outstanding), 0)

    def test_controls_driver_retains_main_window_references_but_not_modal_results(self):
        import ast
        self.delay = 0
        source = ast.parse(Path(__file__).with_name("drive-controls.py").read_text(encoding="utf-8"))
        selected = [item for item in source.body if
                    isinstance(item, ast.FunctionDef) and item.name in ["find", "focus"] or
                    isinstance(item, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "lookup_hints" for t in item.targets)]
        context = dict(desktop_root=Accessible(self.app), app=SimpleNamespace(pid=42),
                       accessibility_errors=[], trace=None, find_accessible=find,
                       pyatspi=SimpleNamespace(STATE_FOCUSED=12), logged=lambda text: True,
                       wait=lambda check, description: self.assertTrue(check()), input_receipt={"steps": []})
        exec(compile(ast.Module(body=selected, type_ignores=[]), "drive-controls.py", "exec"), context)
        lookup = context["find"]
        self.assertIsNotNone(lookup("Service name", "text"))
        self.calls.clear()
        self.assertIsNotNone(lookup("Service name", "text"))
        self.assertFalse(any(method == "GetItems" for _, _, method, _ in self.calls))
        self.states["/entry"] = 1 << 12
        self.calls.clear()
        context["focus"]("Service name", "text", "entry")
        self.assertFalse(any(method == "GetItems" for _, _, method, _ in self.calls))
        self.assertEqual(context["input_receipt"]["steps"][0]["atspi_focused"], True)
        self.nodes["/entry"][0] = "Gone"
        self.assertIsNone(lookup("Service name", "text"))
        self.assertNotIn(("Service name", "text"), context["lookup_hints"])
        self.nodes["/entry"][0] = "Service name"
        self.assertIsNotNone(lookup("Service name", "text"))
        self.nodes["/entry"][0] = "Old entry"
        self.nodes["/replacement"] = ["Service name", 105, "/box", []]
        self.nodes["/box"][3] = ["/replacement", "/button"]
        self.states["/replacement"] = 1 << 12
        context["focus"]("Service name", "text", "entry")
        self.assertEqual(access.reference(context["lookup_hints"][("Service name", "text")]), self.ref("/replacement"))
        self.calls.clear()
        context["focus"]("Service name", "text", "entry")
        self.assertFalse(any(method == "GetItems" for _, _, method, _ in self.calls))
        self.nodes["/replacement"][0] = "Gone"
        def rejected_focus(check, description):
            self.assertFalse(check())
            raise TimeoutError(description)
        context["wait"] = rejected_focus
        with self.assertRaises(TimeoutError): context["focus"]("Service name", "text", "entry")
        self.assertNotIn(("Service name", "text"), context["lookup_hints"])
        self.nodes["/root"][3].append("/dialog")
        self.nodes["/dialog"] = ["Owned chooser", 103, "/root", ["/select"]]
        self.nodes["/select"] = ["Select", 104, "/dialog", []]
        self.states["/dialog"] = (1 << 16) | (1 << 25)
        dialog = lookup("Owned chooser", "dialog")
        self.assertNotIn(("Owned chooser", "dialog"), context["lookup_hints"])
        self.assertIsNotNone(lookup("Select", "push button", (dialog, "Owned chooser", "dialog")))
        self.assertNotIn(("Select", "push button"), context["lookup_hints"])

    def edit_state(self, node, expected, observations, **kwargs):
        return access.assert_edit_state(node, expected, observations, "append receipt", pid=42,
                                        expected_reference=(self.service, "/entry"), **kwargs)

    def test_selected_gateway_is_not_append_ready_even_with_end_caret(self):
        # Synthetic selection precondition supported by GTK source; the original
        # artifact did not measure its selection. Text/caret alone are insufficient.
        self.delay = 0
        node = self.lookup()
        self.states["/entry"] = 1 << 12
        self.text, self.caret, self.selections = "gateway", 7, [(0, 7)]
        with self.assertRaisesRegex(AssertionError, "unexpected selection"):
            self.edit_state(node, "gateway", [], caret=7, selections=[])

    def test_append_receipt_requires_live_unselected_unicode_end_and_preserves_selected_state(self):
        self.delay = 0
        node = self.lookup()
        self.states["/entry"] = 1 << 12
        for text in ["gateway", "gateway🐈", "gateway🐈x", "日本語 e\u0301 🐈", ""]:
            self.text, self.caret, self.selections = text, len(text), []
            observations = []
            self.edit_state(node, text, observations, caret=len(text), selections=[])
            self.assertEqual(observations[-1]["caret_offset"], len(text))
            self.assertEqual(observations[-1]["selections"], [])
            self.assertTrue(observations[-1]["focused"])
            self.assertEqual(observations[-1]["reference"], (self.service, "/entry"))
        self.text, self.caret, self.selections = "gateway", 7, [(0, 7)]
        self.edit_state(node, "gateway", observations)
        self.assertEqual(observations[-1]["selections"], [[0, 7]])
        with self.assertRaises(AssertionError):
            self.edit_state(node, "gateway", observations, caret=7, selections=[])
        # A real selection-deletion receipt is valid as empty; never valid as append.
        self.text, self.caret, self.selections = "", 0, []
        self.edit_state(node, "", observations, caret=0, selections=[])
        with self.assertRaises(AssertionError): self.edit_state(node, "gateway", observations)
        self.assertEqual(observations[-1]["actual"], "")

    def test_append_receipt_rejects_bad_caret_ranges_focus_and_identity(self):
        self.delay = 0
        node = self.lookup()
        for text, caret, selections in [("gateway", 0, []), ("gateway", 7, [(0, 7)]),
                ("gateway🐈", 11, []), ("gateway🐈", 9, []), ("gateway", 7, [(0, 8)]),
                ("gateway", 7, [(7, 0)]), ("gateway", 3, [(0, 7)]),
                ("gateway", 7, [(0, 0)]), ("changed", 7, []), ("", 0, [])]:
            with self.subTest(text=text, caret=caret, selections=selections):
                self.text, self.caret, self.selections = text, caret, selections
                self.states["/entry"] = 1 << 12
                observations = []
                with self.assertRaises(AssertionError):
                    self.edit_state(node, "gateway", observations, caret=7, selections=[])
                self.assertEqual(observations[-1]["caret_offset"], caret)
        self.text, self.caret, self.selections = "gateway", 7, []
        for change in ["focus", "name", "parent", "defunct", "pid", "reference"]:
            with self.subTest(change=change):
                self.states["/entry"] = 1 << 12
                self.nodes["/entry"][:3] = ["Service name", 105, "/box"]
                self.pid = 42
                node.path = "/entry"
                if change == "focus": self.states["/entry"] = 0
                if change == "name": self.nodes["/entry"][0] = "Other entry"
                if change == "parent": self.nodes["/entry"][2] = None
                if change == "defunct": self.states["/entry"] |= 1 << 6
                if change == "pid": self.pid = 99
                if change == "reference": node.path = "/button"
                with self.assertRaises((AssertionError, RuntimeError)):
                    self.edit_state(node, "gateway", [], caret=7, selections=[])

    def test_edit_receipt_rechecks_identity_after_reads_and_rejects_late_reply(self):
        self.delay = 0
        node = self.lookup()
        self.text, self.caret = "gateway", 7
        self.states["/entry"] = 1 << 12
        original = self.reply
        def changed(service, path, interface, method, *args):
            result = original(service, path, interface, method, *args)
            if method == "GetText": self.states["/entry"] = 0
            return result
        with patch.object(access._connection, "call_sync", side_effect=changed):
            with self.assertRaises(AssertionError): self.edit_state(node, "gateway", [])
        self.states["/entry"] = 1 << 12
        self.delay = 0.3
        with access.budget(0.4):
            with self.assertRaises((access._Deadline, RuntimeError)):
                self.edit_state(node, "gateway", [])

    def test_physical_end_requires_independent_live_receipt_for_both_backends(self):
        from desktop import prepare_append, physical_keys
        self.delay = 0
        node = self.lookup()
        for backend in ["x11", "wayland"]:
            for initially_selected in [False, True]:
                for effect in ["append", "selected", "caret", "text", "focus"]:
                    with self.subTest(backend=backend, selected=initially_selected, effect=effect):
                        self.states["/entry"] = 1 << 12
                        self.text, self.caret = "gateway", 7
                        self.selections = [(0, 7)] if initially_selected else []
                        receipts, observations = [], []
                        def native_end(*args):
                            self.caret, self.selections = 7, []
                            if effect == "selected": self.selections = [(0, 7)]
                            if effect == "caret": self.caret = 3
                            if effect == "text": self.text = ""
                            if effect == "focus": self.states["/entry"] = 0
                            return "ok"
                        def seat(command):
                            if command == "key 107 0": return native_end()
                            return "ok"
                        def read(expected, stage, **kwargs):
                            self.edit_state(node, expected, observations, **kwargs)
                        def key(*names): physical_keys(backend, names, native_end, seat, receipts)
                        if effect == "append":
                            prepare_append("gateway", read, key, lambda: None)
                            self.assertEqual(observations[0]["selections"], [[0, 7]] if initially_selected else [])
                            self.assertEqual(observations[-1]["caret_offset"], 7)
                        else:
                            with self.assertRaises(AssertionError):
                                prepare_append("gateway", read, key, lambda: None)
                        self.assertEqual(receipts[-1]["keys"], ("End",))

    def test_receipt_rejects_text_or_selection_changes_during_serial_reads(self):
        self.delay = 0
        node = self.lookup()
        original = self.reply
        for changed_field in ["text", "caret", "selections"]:
            self.text, self.caret, self.selections = "gateway", 7, []
            self.states["/entry"] = 1 << 12
            changed_once = False
            def changed(service, path, interface, method, *args):
                nonlocal changed_once
                result = original(service, path, interface, method, *args)
                if method == "GetText" and not changed_once:
                    changed_once = True
                    if changed_field == "text": self.text = "changed"
                    if changed_field == "caret": self.caret = 3
                    if changed_field == "selections": self.selections = [(0, 7)]
                return result
            with patch.object(access._connection, "call_sync", side_effect=changed):
                with self.assertRaisesRegex(AssertionError, "changed during observation"):
                    self.edit_state(node, "gateway", [])

    def suffix_setup(self, backend, *, fault=None, failed_step=None, expected="gateway🐈x"):
        import desktop
        self.assertTrue(callable(getattr(desktop, "prepare_suffix_replacement", None)),
                        "desktop replacement must establish Left then forward Shift+Right")
        self.delay = 0
        self.pid = 42
        self.nodes["/entry"][:3] = ["Service name", 105, "/box"]
        self.states["/entry"] = 1 << 12
        self.text, self.caret, self.selections = expected, len(expected), []
        node = self.lookup()
        # Old, otherwise matching events must never certify either physical key.
        events = [dict(seq=1, type="keydown", name="Service name", keyval=65361, pid=42),
                  dict(seq=2, type="keydown", name="Service name", keyval=65363, pid=42)]
        observations, inputs, deliveries = [], [], []
        step = 0
        def native(names):
            nonlocal step
            step += 1
            active = fault if step == failed_step else None
            if names == ("Left",):
                self.caret, self.selections = len(expected) - 1, []
            elif names == ("shift", "Right"):
                self.caret, self.selections = len(expected), [(len(expected) - 1, len(expected))]
            elif names == ("shift", "Left"):
                # Actual GtkEntry public delegate API sorts the raw GtkText range.
                self.caret, self.selections = len(expected), [(len(expected) - 1, len(expected))]
            else: self.fail("unexpected physical selection key " + repr(names))
            if active == "caret": self.caret = 0
            if active == "range": self.selections = [(0, len(expected))]
            if active == "text": self.text = "changed"
            if active == "focus": self.states["/entry"] = 0
            if active == "defunct": self.states["/entry"] |= 1 << 6
            if active == "pid": self.pid = 99
            if active == "reference": node.path = "/button"
            if active == "parent": self.nodes["/entry"][2] = None
            if active == "input":
                events.append(dict(seq=len(events) + 1, type="input", text=expected, pid=42))
            if active != "stale":
                events.append(dict(seq=len(events) + 1, type="keydown",
                    name="Other" if active == "key-name" else "Service name",
                    keyval=0 if active == "keyval" else 65361 if names[-1] == "Left" else 65363,
                    pid=99 if active == "key-pid" else 42))
            return "ok"
        def key(*names):
            def seat(command):
                if command == ("key 105 0" if names == ("Left",) else "key 42 0"):
                    return native(names)
                return "ok"
            desktop.physical_keys(backend, names, lambda command: native(names), seat, inputs)
        def read(value, stage, **kwargs):
            return access.assert_edit_state(node, value, observations, stage, pid=42,
                expected_reference=(self.service, "/entry"), **kwargs)
        def observe(check, description):
            delivery = check()
            if not delivery: raise TimeoutError(description)
            deliveries.append(delivery)
            return delivery
        result = desktop.prepare_suffix_replacement(expected, read, key, lambda: events,
                                                     observe, pid=42)
        return observations, inputs, deliveries, result

    def test_suffix_setup_checks_before_left_after_left_and_forward_selection_on_both_backends(self):
        for backend in ["x11", "wayland"]:
            for expected, carets, ranges in [("gateway🐈x", [9, 8, 9], [[], [], [[8, 9]]]),
                                             ("gateway🐈", [8, 7, 8], [[], [], [[7, 8]]])]:
                with self.subTest(backend=backend, text=expected):
                    observations, inputs, deliveries, result = self.suffix_setup(backend, expected=expected)
                    self.assertEqual([i["keys"] for i in inputs], [("Left",), ("shift", "Right")])
                    self.assertEqual([s["actual"] for s in observations], [expected] * 3)
                    self.assertEqual([s["caret_offset"] for s in observations], carets)
                    self.assertEqual([s["selections"] for s in observations], ranges)
                    self.assertEqual([d["seq"] for d in deliveries], [3, 4])
                    self.assertEqual([(r["after_seq"], r["keydown_seq"]) for r in result], [(2, 3), (3, 4)])
                    for state in observations:
                        self.assertTrue(state["focused"] and state["final_identity"]["focused"])
                        self.assertEqual(state["reference"], (self.service, "/entry"))
                        self.assertEqual(state["owned_pid"], 42)
                        self.assertEqual(state["verified"]["actual"], expected)

    def test_each_suffix_key_rejects_stale_mismatched_mutating_or_unowned_state(self):
        for backend in ["x11", "wayland"]:
            for step in [1, 2]:
                for fault in ["stale", "key-name", "key-pid", "keyval", "caret", "range", "text", "input",
                              "focus", "defunct", "pid", "reference", "parent"]:
                    with self.subTest(backend=backend, step=step, fault=fault):
                        with self.assertRaises((AssertionError, RuntimeError, TimeoutError)):
                            self.suffix_setup(backend, fault=fault, failed_step=step)

    def test_suffix_setup_requires_fresh_end_unselected_state_before_sending_left(self):
        from desktop import prepare_suffix_replacement
        self.delay = 0
        node = self.lookup()
        for actual, caret, selections in [("gateway🐈x", 8, []), ("gateway🐈x", 9, [(8, 9)]),
                                          ("gateway🐈x", 9, [(0, 9)]), ("different", 9, [])]:
            with self.subTest(actual=actual, caret=caret, selections=selections):
                self.states["/entry"] = 1 << 12
                self.text, self.caret, self.selections = actual, caret, selections
                keys = []
                def read(expected, stage, **kwargs):
                    return self.edit_state(node, expected, [], **kwargs)
                with self.assertRaises(AssertionError):
                    prepare_suffix_replacement("gateway🐈x", read, lambda *names: keys.append(names),
                        lambda: [dict(seq=1, type="ready", pid=42)],
                        lambda *args: dict(seq=2, name="Service name"), pid=42)
                self.assertEqual(keys, [])

    def test_original_gtkentry_suffix_receipt_exposes_end_not_internal_direction(self):
        original = json.loads(Path(__file__).with_name("selected-suffix-5b0dc435.json").read_text(encoding="utf-8"))
        state = original["text_observations"][-1]
        self.assertEqual((state["actual"], state["character_count"], state["caret_offset"], state["selections"]),
                         ("gateway🐈x", 9, 9, [[8, 9]]))
        self.assertEqual((state["expected_caret"], state["error"]), (8, "unexpected character caret"))
        self.assertEqual(original["events"][-1]["seq"], 196)
        self.assertEqual(original["events"][-1]["keyval"], 65361)
        self.assertEqual(original["keys"][-1], ["shift", "Left"])
        self.delay = 0
        node = self.lookup()
        self.states["/entry"] = 1 << 12
        self.text, self.caret, self.selections = state["actual"], state["caret_offset"], state["selections"]
        with self.assertRaisesRegex(AssertionError, "unexpected character caret"):
            self.edit_state(node, "gateway🐈x", [], caret=8, selections=[[8, 9]])
        self.edit_state(node, "gateway🐈x", [], caret=9, selections=[[8, 9]])

    def test_three_row_lazy_cache_uses_returned_refs_when_indexed_children_are_null(self):
        observations = []
        found = self.lookup(trace=SimpleNamespace(tree=observations.append))
        self.assertIsNotNone(found)
        self.assertEqual(access.reference(found), (":1.42", "/entry"))
        self.assertLess(self.now, 8)
        self.assertEqual(observations[-1]["status"], "found")
        self.assertEqual(observations[-1]["nodes"][-1]["validation"], "live")
        self.assertTrue(any(p == "/box" and m == "GetChildren" for p, _, m, _ in self.calls))
        self.assertFalse(any(m == "GetChildAtIndex" for _, _, m, _ in self.calls))
        self.assertEqual(observations[-1]["bulk"][0]["indexed_children"], 0)
        self.assertEqual(observations[-1]["bulk"][0]["resolution"], "owned-wire-references")
        self.assertEqual(observations[-1]["nodes"][-1]["live_ancestry"], [
            {"child": (":1.42", "/entry"), "parent": (":1.42", "/box")},
            {"child": (":1.42", "/box"), "parent": (":1.42", "/frame")},
            {"child": (":1.42", "/frame"), "parent": (":1.42", "/root")},
        ])
        self.assertLessEqual(len(self.calls), 22)
        self.assertFalse(any(p in ["/root", "/frame", "/box"] and m == "GetRole" for p, _, m, _ in self.calls))

    def test_wire_controls_keep_actual_text_state_bounds_and_action_outcomes(self):
        for latency in [0, 0.3]:
            with self.subTest(latency=latency):
                self.delay = latency
                node = self.lookup()
                self.assertIsNotNone(node)
                self.assertTrue(node.queryEditableText().setTextContents("日本語 e\u0301 🐈"))
                observations = []
                access.assert_text(node, "日本語 e\u0301 🐈", observations, "wire text")
                self.assertEqual(observations[-1]["actual"], "日本語 e\u0301 🐈")
                bounds = node.queryComponent().getExtents(1)
                self.assertEqual((bounds.x, bounds.y, bounds.width, bounds.height), (12, 13, 300, 36))
                self.states["/entry"] = (1 << 12) | (1 << 40)
                self.assertTrue(node.getState().contains(12))
                self.assertTrue(node.getState().contains(40))
                button = self.lookup("Select", "push button")
                self.assertTrue(button.queryAction().doAction(0))
                self.assertEqual(self.actions[-1], ("/button", (0,)))

    def snapshot(self, **kwargs):
        frame = self.lookup("Owned frame", "frame")
        self.assertIsNotNone(frame)
        self.calls.clear()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "accessibility.json"
            result = access.write_snapshot(path, frame, 1, pid=42, **kwargs)
            self.assertEqual(json.loads(path.read_text())["complete"], True)
            return frame, result

    def test_complete_snapshot_reads_live_edges_roles_parents_and_bounds_once_per_node(self):
        self.delay = 0.01
        frame, result = self.snapshot()
        self.assertEqual([r["reference"][1] for r in result["tree"]], ["/frame", "/box", "/entry", "/button"])
        entry = result["tree"][2]
        self.assertEqual((entry["name"], entry["role"], entry["parent"]["role"]), ("Service name", "text", "panel"))
        self.assertEqual(entry["window_bounds"], [12, 13, 300, 36])
        self.assertFalse(any(method == "Get" for _, _, method, _ in self.calls), "no per-node ancestor walks")
        self.assertEqual(sum(method == "GetExtents" for _, _, method, _ in self.calls), 4)
        self.assertEqual(sum(path == "/box" and method == "GetAll" for path, _, method, _ in self.calls), 1)
        self.assertEqual(sum(path == "/box" and method == "GetRole" for path, _, method, _ in self.calls), 1)
        self.assertIsNotNone(frame.identity)

    def test_large_complete_snapshot_honors_explicit_and_inherited_deadlines(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        assert frame is not None
        for offset in range(548):
            path = "/row" + str(offset)
            self.nodes[path] = [path, 105, "/box", []]
            self.nodes["/box"][3].append(path)
            self.exported.add(path)
        # At 280 ms per batch, 552 nodes need more than the ordinary bound.
        self.bus.latency = lambda path, method: 0.28
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tree.json"
            with self.assertRaisesRegex(RuntimeError, "snapshot deadline exhausted"):
                access.write_snapshot(path, frame, 1, pid=42)
            self.assertFalse(json.loads(path.read_text())["complete"])
            with access.budget(8), self.assertRaisesRegex(RuntimeError, "snapshot deadline exhausted"):
                access.write_snapshot(path, frame, 1, pid=42, deadline_seconds=40)
            result = access.write_snapshot(path, frame, 1, pid=42, deadline_seconds=40)
            self.assertTrue(result["complete"])
            self.assertEqual(len(result["tree"]), 552)
            self.assertLess(result["elapsed_ms"], 40_000)

    def captured_tree(self, fixture="snapshot-tree.json"):
        """Full, unpruned production trees and their original WINDOW bounds."""
        tree = json.loads(Path(__file__).with_name(fixture).read_text(encoding="utf-8"))
        if isinstance(tree, dict): tree = tree["tree"]
        self.service, app_path = tree[0]["parent"]["reference"]
        self.app.path, self.app.app.bus_name = app_path, self.service
        self.nodes = {app_path: [tree[0]["parent"]["name"], 100, None, [tree[0]["reference"][1]]]}
        self.bounds = {}
        for row in tree:
            role = row["role"]
            constant = "ROLE_" + role.upper().replace(" ", "_")
            if not hasattr(access._atspi, constant): setattr(access._atspi, constant, 200 + len(self.nodes))
            path, parent = row["reference"][1], row["parent"]["reference"][1]
            self.nodes[path] = [row["name"], getattr(access._atspi, constant), parent, []]
            if parent != app_path: self.nodes[parent][3].append(path)
            self.bounds[path] = tuple(row["window_bounds"])
        self.exported = set(self.nodes)
        frame = access.wire_node(tree[0]["reference"], self.app, self.app)
        frame.identity = (tree[0]["name"], "frame")
        return tree, frame

    def test_initial_and_repeat_discovery_on_captured_tree_with_partial_cache_service_intervals(self):
        capture = json.loads(Path(__file__).with_name("discovery-tree.json").read_text(encoding="utf-8"))
        tree, _ = self.captured_tree("discovery-tree.json")
        self.assertEqual(len(tree), 29)
        self.assertEqual(capture["stress_lookup"]["owned_pid"], 3975)
        self.pid = capture["stress_lookup"]["owned_pid"]
        self.assertEqual(len(capture["stress_lookup"]["nodes"]), 19)
        self.assertEqual(capture["ordinary_lookup"]["elapsed_ms"], 401)
        # Replay the full tree, not just the 19 nodes reached by the failure.
        # Request service is single-threaded: replies arrive on 60 ms service
        # opportunities after the observed 59..505 ms intervals. This model
        # does not claim these opportunities were measured GLib dispatches.
        intervals = [q["elapsed_ms"] / 1000 for q in capture["stress_lookup"]["queries"]
                     if q.get("endpoint") and q["status"] == "ok" and q["elapsed_ms"] >= 59]
        turns = []
        def latency(path, method):
            delay = (capture["stress_lookup"]["bulk"][0]["cache_queries"][min(len(cache_counts), 5)]["elapsed_ms"] / 1000
                     if method == "GetItems" else intervals[len(turns) % len(intervals)])
            turns.append((path, method))
            return ((int((self.now + delay) / 0.06) + 1) * 0.06) - self.now
        self.bus.latency = latency
        # The synchronous boundary uses the same clock/service intervals. The
        # original serial implementation must miss the unchanged 8 s budget.
        original = self.reply
        cache_counts, replies = [], [None, 3, 5, 10, 14, 17]
        # Cache exports grow in discovery/realization order, not the saved
        # snapshot's DFS output order. In the actual failure 17 rows still did
        # not include Service name; ordinary discovery reached it at node 21.
        discovery_order = [tuple(n["reference"]) for n in capture["ordinary_lookup"]["nodes"]]
        all_rows = sorted(self.rows(), key=lambda row: discovery_order.index(row[0]) if row[0] in discovery_order else len(discovery_order))
        self.assertFalse(any(row[6] == "Service name" for row in all_rows[:17]))
        def reply(service, path, interface, method, *args):
            if method == "GetItems":
                count = replies[min(len(cache_counts), len(replies) - 1)]
                cache_counts.append(count)
                if count is None: raise RuntimeError("cache not exported")
                return SimpleNamespace(unpack=lambda: (all_rows[:count],))
            return original(service, path, interface, method, *args)
        def sync(*args):
            delay = self.delay
            service_delay = latency(args[1], args[3])
            self.now += min(service_delay, args[-2] / 1000)
            self.delay = 0
            try:
                if service_delay > args[-2] / 1000: raise RuntimeError("wire timeout")
                return reply(*args)
            finally: self.delay = delay
        # Async completions must not recursively charge synchronous latency.
        self.bus.connection = SimpleNamespace(call_sync=reply, call_finish=self.bus.call_finish)
        observations = []
        with patch.object(access._connection, "call_sync", side_effect=sync), \
             patch.object(access.time, "time", side_effect=lambda: capture["stress_awaiting"]["unix_ms"] / 1000 + self.now):
            for attempt in range(2):
                self.delay = 0
                before = self.now
                with access.budget(8):
                    if attempt == 0:
                        # Preserve the budget spent waiting for registration
                        # after ready; the owned-tree attempt began 911 ms later.
                        self.now += (capture["stress_lookup"]["started_monotonic_ms"] -
                                     (capture["stress_lookup"]["deadline_monotonic_ms"] - 8000)) / 1000
                    found = self.lookup(trace=SimpleNamespace(tree=observations.append))
                self.assertIsNotNone(found)
                self.assertEqual(found.identity, ("Service name", "text"))
                self.assertEqual(observations[-1]["owned_pid"], 3975)
                self.assertEqual(observations[-1]["nodes"][-1]["validation"], "live")
                self.assertEqual(json.loads(json.dumps(observations[-1]["nodes"][-1]["live_ancestry"])),
                                 capture["ordinary_lookup"]["nodes"][-1]["live_ancestry"])
                self.assertLess(self.now - before, 8)
                self.assertEqual(observations[-1]["status"], "found")
        self.assertGreater(self.bus.peak, 1)
        self.assertLessEqual(self.bus.peak, 32)
        self.assertEqual(cache_counts[:6], replies)
        self.assertTrue(any(a.get("items", 0) > 0 for r in observations for a in r["bulk"][0]["cache_queries"]))
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(self.bus.context.depth, 0)
        self.assertEqual(self.bus.finished, len(self.bus.started))

    def test_parent_pipeline_uses_captured_service_windows_with_the_original_deadline(self):
        capture = json.loads(Path(__file__).with_name("parent-read-windows.json").read_text(encoding="utf-8"))
        for saved in capture["captures"]:
            for origin in ["cache", "live-tree"]:
                with self.subTest(mode=saved["mode"], origin=origin):
                    self.now, self.delay = 0, 0
                    self.captured_tree("discovery-tree.json")  # full 29-node tree, never pruned
                    self.pid = saved["owned_pid"]
                    self.exported = set(self.nodes) if origin == "cache" else {self.app.path}
                    initial_hints, validate = [], access.WireNode.validate
                    def first_validation(candidate, *args, **kwargs):
                        initial_hints.append(tuple(getattr(candidate, "parent_hints", ())))
                        return validate(candidate, *args, **kwargs)
                    with patch.object(access.WireNode, "validate", new=first_validation):
                        if origin == "cache":
                            node = self.lookup()
                        else:
                            with patch.object(access, "cache_items", return_value=[]):
                                node = self.lookup()
                    self.assertIsNotNone(node)
                    chain, current = [], access.reference(node)
                    while current != access.reference(self.app):
                        parent = self.ref(self.nodes[current[1]][2])
                        chain.append({"child": current, "parent": parent})
                        current = parent
                    self.assertEqual(len(chain), 7)
                    self.assertEqual(initial_hints, [tuple(edge["parent"] for edge in chain)],
                                     "first validation must already have cache/tree identities")
                    queries = saved["queries"]
                    start = queries[0]["started_monotonic_ms"] / 1000
                    deadline = saved["deadline_monotonic_ms"] / 1000
                    parents = [q for q in queries if q["operation"].endswith("Properties.Get")]
                    self.assertEqual([q["status"] for q in parents], ["ok"] * 3 + ["deadline-exhausted"])
                    # Only three successful windows were measured. The fourth is
                    # censored by timeout: model its earliest possible reply just
                    # AFTER the recorded deadline, never claim a measured turn.
                    windows = [(q["started_monotonic_ms"] + q["elapsed_ms"]) / 1000 for q in parents[:3]]
                    windows.append(deadline + 0.001)
                    metadata = queries[1]["elapsed_ms"] / 1000
                    original = self.reply
                    receipts = []
                    # Reuse the exact found node for a subsequent input operation;
                    # every action must perform new live reads, not reuse replies.
                    for action in [False, True]:
                        self.now = deadline - 8
                        serial, admitted, per_window = [], [], {}
                        def latency(path, method):
                            admitted.append((path, method, self.now, len(access._gio_outstanding)))
                            if method == "GetConnectionUnixProcessID": return 0
                            if method in ["GetAll", "GetRole", "GetState"]: return metadata
                            if method == "GetExtents": return 0.001
                            window = next(t for t in windows if t > self.now)
                            # A single GTK thread services queued requests at each
                            # opportunity, with 1 ms of simulated work per reply.
                            # No worker threads or zero-cost parallel server here.
                            index = per_window.get(window, 0)
                            per_window[window] = index + 1
                            return window + index * 0.001 - self.now
                        def sync(*args):
                            serial.append((args[1], args[3]))
                            elapsed = latency(args[1], args[3])
                            self.now += min(elapsed, args[-2] / 1000)
                            if elapsed > args[-2] / 1000: raise RuntimeError("wire timeout")
                            return original(*args)
                        self.bus.latency = latency
                        self.bus.connection = SimpleNamespace(call_sync=original, call_finish=self.bus.call_finish)
                        observation = {}
                        # Discovery can occupy its full 28-slot share. Validation
                        # must use only the four reserved slots, across all batches.
                        occupied = {object() for _ in range(28)}
                        access._gio_outstanding.update(occupied)
                        try:
                            with patch.object(access._connection, "call_sync", side_effect=sync), \
                                 access.budget(8), access.recording_queries(observation):
                                self.now = start  # preserve ALL previously spent lookup time
                                if action:
                                    self.assertEqual(node.getExtents(1).width, self.bounds[node.path][2])
                                else:
                                    receipt = {}
                                    self.assertTrue(node.validate("Service name", "text", receipt))
                                    self.assertEqual(receipt["live_ancestry"], chain)
                                self.assertLess(self.now, deadline)
                        finally:
                            access._gio_outstanding.difference_update(occupied)
                        parent_queries = [q for q in observation["queries"] if q["operation"].endswith("Properties.Get")]
                        self.assertEqual(len(parent_queries), 6)
                        self.assertEqual(len({q["started_monotonic_ms"] for q in parent_queries}), 2)
                        self.assertFalse(any(method == "Get" for _, method in serial))
                        attachment = next(q for q in observation["queries"] if q["operation"].endswith("GetChildren"))
                        self.assertGreaterEqual(attachment["started_monotonic_ms"],
                                                max(q["started_monotonic_ms"] + q["elapsed_ms"] for q in parent_queries))
                        self.assertLessEqual(max(n for _, _, _, n in admitted), 32)
                        self.assertEqual(len(access._gio_outstanding), 0)
                        self.assertEqual(self.bus.active, 0)
                        self.assertEqual(self.bus.context.depth, 0)
                        receipts.append(round((self.now - start) * 1000))
                    print("Parent service-window model", saved["mode"], origin, receipts)
                    # Restore the ordinary boundary before the next captured case.
                    access._connection.call_sync = self.reply
                    self.bus.latency = lambda path, method: self.delay
                    self.states[node.path] = 1 << 12
                    issued, focused = len(self.bus.started), []
                    self.assertIsNotNone(access.focused(Accessible(self.app), "Service name", "text", 12,
                                                        pid=self.pid, trace=SimpleNamespace(tree=focused.append)))
                    self.assertEqual(focused[-1]["nodes"][-1]["live_ancestry"], chain)
                    self.assertEqual(sum(method == "Get" for _, _, method, _ in self.bus.started[issued:]), 6,
                                     "repeat focus lookup must pipeline fresh Parent calls too")

    def test_parent_hints_never_replace_live_links_or_final_attachment(self):
        self.delay = 0
        self.exported.update(self.nodes)
        baseline = {p: [n, r, parent, list(children)] for p, (n, r, parent, children) in self.nodes.items()}
        for fault in ["missing-hints", "partial-hints", "changed", "foreign-hint", "cycle-hint",
                      "missing-object", "foreign-reply", "cycle-reply", "detached-after-read", "not-focused"]:
            with self.subTest(fault=fault):
                self.actions.clear()
                self.nodes = {p: [n, r, parent, list(children)] for p, (n, r, parent, children) in baseline.items()}
                node = self.lookup()
                self.assertIsNotNone(node)
                self.states["/entry"] = 1 << 12
                if fault == "missing-hints": node.parent_hints = ()
                if fault == "partial-hints": node.parent_hints = (self.ref("/box"),)
                if fault == "changed":
                    self.nodes["/alternate"] = ["", 101, "/frame", ["/box"]]
                    self.nodes["/box"][2] = "/alternate"  # valid new live path, stale old hint
                if fault == "foreign-hint": node.parent_hints = (self.ref("/box"), (":1.99", "/foreign"))
                if fault == "cycle-hint": node.parent_hints = (self.ref("/box"), self.ref("/entry"))
                if fault == "missing-object": del self.nodes["/box"]
                if fault == "cycle-reply": self.nodes["/box"][2] = "/entry"
                if fault == "not-focused": self.states["/entry"] = 0
                original = self.reply
                def reply(service, path, interface, method, *args):
                    value = original(service, path, interface, method, *args)
                    if method == "Get" and path == "/box":
                        if fault == "foreign-reply": return SimpleNamespace(unpack=lambda: ((":1.99", "/foreign"),))
                        if fault == "detached-after-read": self.nodes["/root"][3] = []
                    return value
                issued = len(self.bus.started)
                with patch.object(access._connection, "call_sync", side_effect=reply), access.budget(0.2):
                    if fault in ["missing-hints", "partial-hints", "not-focused"]:
                        state = node.validate("Service name", "text", {})
                        self.assertTrue(state)
                        self.assertEqual(state.contains(12), fault != "not-focused")
                    else:
                        with self.assertRaises((RuntimeError, LookupError)):
                            node.doAction(0)
                self.assertFalse(any(service == ":1.99" for service, _, _, _ in self.bus.started[issued:]))
                self.assertEqual(self.actions, [])
                self.assertEqual(self.bus.active, 0)
                self.assertEqual(len(access._gio_outstanding), 0)
                self.assertEqual(self.bus.context.depth, 0)

    def test_parent_pipeline_hung_late_and_cancelled_replies_keep_shared_admission(self):
        self.delay = 0
        self.exported.update(self.nodes)
        node = self.lookup()
        self.assertIsNotNone(node)
        self.bus.latency = lambda path, method: 0.001
        for fault in ["hung", "late", "cancelled"]:
            with self.subTest(fault=fault):
                self.bus.drop = lambda path, method: path == "/box" and method == "Get" and fault != "late"
                self.bus.ignore_limits = fault == "late"
                self.bus.cancel_delay = 100 if fault == "cancelled" else 0
                self.bus.latency = lambda path, method: 0.25 if path == "/box" and method == "Get" else 0.001
                observation, before = {}, self.now
                with access.budget(0.05), access.recording_queries(observation):
                    with self.assertRaises((RuntimeError, access._Deadline)):
                        node.doAction(0)
                self.assertLessEqual(self.now - before, 0.150001)
                self.assertEqual(self.actions, [])
                self.assertEqual(self.bus.context.depth, 0)
                self.assertLessEqual(self.bus.peak, 32)
                if fault in ["late", "cancelled"]:
                    self.assertGreater(len(access._gio_outstanding), 0)
                    frozen, issued = json.dumps(observation), len(self.bus.started)
                    occupied = {object() for _ in range(32 - len(access._gio_outstanding))}
                    access._gio_outstanding.update(occupied)
                    try:
                        with self.assertRaisesRegex(RuntimeError, "shared GIO outstanding"):
                            node.doAction(0)
                        self.assertEqual(len(self.bus.started), issued)
                    finally: access._gio_outstanding.difference_update(occupied)
                    # Check production teardown BEFORE delivering late callbacks.
                    while any(not source.destroyed for _, _, source, _ in self.bus.context.events):
                        self.bus.context.iteration(True)
                    self.assertEqual(json.dumps(observation), frozen)
                self.assertEqual(self.bus.active, 0)
                self.assertEqual(len(access._gio_outstanding), 0)
        self.bus.ignore_limits = False
        self.bus.drop = lambda path, method: False
        self.bus.latency = lambda path, method: 0.001
        self.assertTrue(node.validate("Service name", "text", {}))

    def test_parent_pipeline_keeps_rpc_and_path_caps(self):
        self.delay = 0
        self.exported.update(self.nodes)
        node = self.lookup()
        self.bus.latency = lambda path, method: 0.801 if method == "Get" else 0
        before = self.now
        with access.budget(8):
            with self.assertRaises(RuntimeError): node.doAction(0)
        self.assertLessEqual(self.now - before, 0.900001)
        self.assertTrue(all(timeout <= 800 for _, _, _, timeout in self.bus.started))
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(len(access._gio_outstanding), 0)
        self.bus.latency = lambda path, method: 0
        # More than the established 25-edge ancestry cap cannot authorize input
        # or create speculative work for the rest of the (otherwise valid) path.
        path = ["/entry"] + ["/deep" + str(i) for i in range(28)] + ["/frame", "/root"]
        for index, current in enumerate(path[:-2]):
            self.nodes[current] = ["Service name" if index == 0 else "", 105 if index == 0 else 101,
                                   path[index + 1], []]
        node.parent_hints = tuple(self.ref(p) for p in path[1:26])
        issued = len(self.bus.started)
        with access.budget(1):
            with self.assertRaisesRegex(RuntimeError, "detached or foreign"):
                node.doAction(0)
        parents = [p for _, p, method, _ in self.bus.started[issued:] if method == "Get"]
        self.assertLessEqual(len(parents), 25)
        self.assertFalse(set(parents) & set(path[26:]))
        self.assertEqual(self.actions, [])
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(len(access._gio_outstanding), 0)
        self.assertEqual(self.bus.context.depth, 0)

    def test_complete_33_node_desktop_tree_preserves_original_content_origin_mismatch(self):
        expected, frame = self.captured_tree("allocation-tree.json")
        self.bus.latency = lambda path, method: 0.197 if method == "GetExtents" else 0.051
        with tempfile.TemporaryDirectory() as directory:
            result = access.write_snapshot(Path(directory) / "tree.json", frame, 1, pid=42)
        self.assertTrue(result["complete"])
        self.assertEqual(json.loads(json.dumps(result["tree"])), expected)
        self.assertEqual(len(result["tree"]), 33)
        self.assertEqual(result["query_count"], 177)
        self.assertLess(result["elapsed_ms"], 8000)
        self.assertLessEqual(self.bus.peak, 32)
        # Neither the actual interactive node nor its shifted origin disappears.
        entry = next(r for r in result["tree"] if r["name"] == "Service name")
        self.assertEqual(entry["window_bounds"], [25, 187, 260, 36])

    def test_component_receipt_rechecks_pid_identity_ancestry_and_raw_input_bounds(self):
        self.delay = 0
        node = self.lookup("Select", "push button")
        observed = access.component_receipt(node, 1, pid=42)
        self.assertEqual(observed["live_name"], "Select")
        self.assertEqual(observed["live_role"], "push button")
        self.assertEqual(observed["validation"], "live")
        self.assertTrue(observed["live_ancestry"])
        self.assertEqual(observed["window_bounds"], [12, 13, 300, 36])
        with self.assertRaisesRegex(RuntimeError, "unowned"):
            access.component_receipt(node, 1, pid=99)
        self.nodes["/button"][0] = "Replaced"
        with self.assertRaisesRegex(RuntimeError, "stale"):
            access.component_receipt(node, 1, pid=42)

    def reopened_chooser(self, cancel_delay, *, preceding=0, after_lookup=None, on_focus=None):
        import ast
        import desktop

        # Only the new frame and root are exported. Live GetChildren exposes
        # the button and a full lookahead of seven unrelated, silent siblings.
        self.delay = 0.01
        self.nodes["/root"][3] = ["/reopened"]
        self.nodes["/reopened"] = ["Owned frame", 102, "/root", ["/box"]]
        earlier = ["/earlier" + str(i) for i in range(preceding)]
        siblings = ["/other" + str(i) for i in range(7)]
        self.nodes["/box"] = ["", 101, "/reopened", [*earlier, "/button", *siblings]]
        for path in earlier + siblings: self.nodes[path] = ["", 101, "/box", []]
        self.nodes["/button"][0] = "Choose folder"
        self.exported = {"/root", "/reopened"}
        self.bus.ignore_limits = False
        self.bus.latency = lambda path, method: self.delay
        self.bus.cancel_delay = cancel_delay
        self.bus.drop = lambda path, method: path in siblings and method == "GetAll"
        self.seat = []
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.trace = access.Trace(Path(directory.name) / "discovery.jsonl")

        def accessible(name, role, within, *, seconds):
            self.assertEqual((name, role, within, seconds), ("Choose folder", "push button", None, 16))
            with access.budget(seconds):
                node = self.lookup(name, role, trace=self.trace)
            self.assertEqual(access.reference(node), self.ref("/button"))
            # Discovery cancellation is already scheduled. Keep validation
            # cleanup independent of the delay chosen for the siblings.
            self.bus.cancel_delay = 0
            if after_lookup: after_lookup()
            return node

        def weston(command):
            self.seat.append(command)
            if command == "focus" and on_focus: on_focus()

        # Exercise the actual component -> focus -> validation -> seat order.
        source = ast.parse(Path(desktop.__file__).read_text(encoding="utf-8"))
        click = next(n for n in ast.walk(source) if isinstance(n, ast.FunctionDef) and n.name == "click")
        context = dict(vars(desktop), accessible=accessible, weston=weston, inputs=[], trace=self.trace,
                       args=SimpleNamespace(backend="wayland"), pyatspi=SimpleNamespace(WINDOW_COORDS=1),
                       app=SimpleNamespace(pid=42))
        exec(compile(ast.Module(body=[click], type_ignores=[]), "desktop.py", "exec"), context)
        context["click"]("Choose folder", "push button", lookup_seconds=16, chooser_request=4)

    def click_records(self):
        return [json.loads(line) for line in self.trace.path.read_text(encoding="utf-8").splitlines()]

    def test_reopened_chooser_delayed_discovery_does_not_block_live_input(self):
        # The wider variant matches the reported count, not the unknown hosted tree.
        for preceding, delay in [(0, 0), (0, 0.115), (79, 0), (79, 0.115)]:
            with self.subTest(preceding=preceding, cancel_delay=delay):
                pending = 7 if delay else 0
                self.reopened_chooser(delay, preceding=preceding)
                lookup, component, final, click = self.click_records()
                self.assertEqual((lookup["status"], lookup["bulk"][0]["items"]), ("found", 2))
                self.assertEqual(lookup["query_count"], 112 if preceding else 26)
                self.assertEqual(len(lookup["queries"]), min(32, lookup["query_count"]))
                self.assertEqual(lookup["chooser_request"], 4)
                self.assertEqual(lookup["click_started_monotonic_ms"], component["click_started_monotonic_ms"])
                cleanup = lookup["gio_cleanup"][-1]
                self.assertEqual((cleanup["batch"], cleanup["outstanding_at_cancel"],
                                  cleanup["outstanding_after_drain"]), ("discovery", 7, pending))
                self.assertEqual(cleanup["elapsed_ms"], 100 if pending else 0)
                self.assertEqual(lookup["wait_remaining_ms"], 16000 - lookup["elapsed_ms"])
                self.assertEqual(lookup["remaining_ms"], 8000 - lookup["elapsed_ms"])
                self.assertEqual(lookup["outstanding_after"], component["outstanding_before"])
                self.assertEqual(component["outstanding_before"].get("discovery", 0), pending)
                self.assertEqual(component["elapsed_ms"], 40)
                self.assertEqual(component["remaining_ms"], 7960)
                self.assertEqual(component["subjects"][0]["window_bounds"], [12, 13, 300, 36])
                self.assertEqual((component["phase"], final["phase"]), ("component-receipt", "validate-input"))
                for phase in [component, final]:
                    self.assertEqual((phase["stage"], phase["status"], phase["chooser_request"]),
                                     ("click-validation", "ok", 4))
                    self.assertEqual(phase["deadline_monotonic_ms"] - phase["started_monotonic_ms"], 8000)
                    self.assertEqual(phase["subjects"][0]["validation"], "live")
                    methods = [q["operation"].split(".")[-1] for q in phase["queries"]]
                    self.assertEqual(methods[:7], ["GetAll", "GetRole", "GetState", "GetConnectionUnixProcessID",
                                                   "Get", "Get", "GetChildren"])
                self.assertEqual(final["outstanding_after"], {"total": 0})
                self.assertEqual(click["status"], "ok")
                self.assertEqual(self.seat, ["focus", "move 162.000000 31.000000", "button 272 1", "button 272 0"])
                self.assertEqual(self.bus.finished, len(self.bus.started))
                self.assertLessEqual(self.bus.peak, 32)

    def test_reopened_chooser_missing_or_late_component_getall_freezes_failure(self):
        for delay in [0, 0.115]:
            for late in [False, True]:
                with self.subTest(cancel_delay=delay, late=late):
                    def slow_component():
                        self.bus.ignore_limits = late
                        self.bus.drop = lambda p, m: not late and (p, m) == ("/button", "GetAll")
                        self.bus.latency = lambda p, m: 0.95 if (p, m) == ("/button", "GetAll") else 0.01
                    with patch.object(access.Trace, "emit", autospec=True, side_effect=access.Trace.emit) as emit:
                        with self.assertRaisesRegex(RuntimeError, "validation RPC timed out: .*GetAll"):
                            self.reopened_chooser(delay, preceding=79, after_lookup=slow_component)
                    lookup, failure, click = self.click_records()
                    self.assertEqual((lookup["status"], failure["phase"], click["status"]),
                                     ("found", "component-receipt", "error"))
                    self.assertEqual(self.seat, [])
                    getall, = [q for q in failure["queries"] if q["operation"].endswith(".GetAll")]
                    self.assertEqual((getall["status"], getall["timeout_ms"], getall["elapsed_ms"]), ("error", 800, 800))
                    self.assertEqual(getall["endpoint"]["path"], "/button")
                    self.assertEqual(getall["outstanding"].get("discovery", 0), 7 if delay else 0)
                    self.assertEqual(getall["outstanding"]["validation"], 1)
                    self.assertFalse(getall["callback_received"])
                    self.assertEqual(failure["gio_cleanup"][0]["outstanding_at_cancel"], 1)
                    pending = int(late)
                    self.assertEqual(failure["outstanding_after"].get("validation", 0), pending)
                    self.assertEqual(len(access._gio_outstanding), pending)
                    self.assertEqual(self.bus.context.depth, 0)
                    self.assertEqual(failure["elapsed_ms"], 900 if late else 800)
                    self.assertEqual(failure["remaining_ms"], 8000 - failure["elapsed_ms"])
                    self.assertFalse(any(q["operation"].endswith(".GetExtents") for q in failure["queries"]))
                    # Check the actual in-memory receipts, not just serialized copies.
                    receipts = [call.kwargs for call in emit.call_args_list]
                    frozen = json.dumps(receipts)
                    if pending: self.bus.context.iteration(True)
                    self.assertEqual(json.dumps(receipts), frozen)
                    self.assertEqual(self.bus.finished, len(self.bus.started))
                    self.assertFalse(access._gio_outstanding)

    def test_reopened_chooser_rejects_changes_after_bounds_before_seat_input(self):
        for fault in ["name", "role", "defunct", "pid", "ancestry", "detached", "late"]:
            with self.subTest(fault=fault):
                self.pid, self.states, self.nodes["/button"][1:3] = 42, {}, [104, "/box"]
                def replace():
                    if fault == "name": self.nodes["/button"][0] = "Replaced"
                    if fault == "role": self.nodes["/button"][1] = 106
                    if fault == "defunct": self.states["/button"] = 1 << access._atspi.STATE_DEFUNCT
                    if fault == "pid": self.pid = 99
                    if fault == "ancestry": self.nodes["/button"][2] = "/frame"
                    if fault == "detached": self.nodes["/root"][3] = []
                    if fault == "late":
                        # A real reply dispatched exactly at the cap is too late.
                        self.bus.latency = lambda p, m: 0.8 if (p, m) == ("/button", "GetAll") else 0.01
                with self.assertRaises(RuntimeError):
                    self.reopened_chooser(0, on_focus=replace)
                _, component, final, click = self.click_records()
                self.assertEqual((component["status"], final["phase"], final["status"], click["status"]),
                                 ("ok", "validate-input", "error", "error"))
                self.assertEqual(self.seat, ["focus"])
                self.assertFalse(access._gio_outstanding)
                if fault == "late":
                    self.assertIn("validation RPC timed out: org.freedesktop.DBus.Properties.GetAll", final["error"])
                    getall, = [q for q in final["queries"] if q["operation"].endswith(".GetAll")]
                    self.assertTrue(getall["callback_received"])
                    self.assertEqual((getall["status"], getall["elapsed_ms"]), ("error", 800))

    def test_click_trace_write_failure_preserves_original_exception(self):
        trace = access.Trace(None)
        original = RuntimeError("validation failed")
        with patch.object(trace, "emit", side_effect=OSError("disk full")), self.assertRaises(RuntimeError) as failure:
            with trace.click():
                raise original
        self.assertIs(failure.exception, original)
        self.assertEqual(trace.click_context, {})

    def test_snapshot_25_request_wave_services_ready_sources_without_accepting_late_replies(self):
        # Separate ee1b diagnostic: 25 launches within ~2 ms, first live GetAll
        # failed at 929 ms, then 24 cancelled siblings. A busy client source must
        # neither starve a serviceable reply nor turn that failure into a pass.
        for late in [False, True]:
            with self.subTest(late=late):
                tree, frame = self.captured_tree()
                self.delay = 0
                self.bus.latency = lambda path, method: 0.929 if late else 0.720
                self.bus.ignore_limits = late
                launched, finished, before = len(self.bus.started), self.bus.finished, self.now
                noise = []
                def ready():
                    self.now += 0.001
                    noise.append(self.bus.context.schedule(0, ready))
                noise.append(self.bus.context.schedule(0, ready))
                accessible = "org.a11y.atspi.Accessible"
                requests = []
                for row in tree[:5]:
                    node = access.wire_node(row["reference"], self.app, self.app)
                    for field, interface, method, params, signature in [
                        ("props", "org.freedesktop.DBus.Properties", "GetAll", access.GLib.Variant("(s)", (accessible,)), "(a{sv})"),
                        ("role", accessible, "GetRole", None, "(u)"),
                        ("state", accessible, "GetState", None, "(au)"),
                        ("children", accessible, "GetChildren", None, "(a(so))"),
                        ("bounds", "org.a11y.atspi.Component", "GetExtents", access.GLib.Variant("(u)", (1,)), "((iiii))"),
                    ]:
                        requests.append(((node.path, field), node, interface, method, params, signature))
                observation = {}
                with access.budget(8), access.recording_queries(observation):
                    if late:
                        with self.assertRaisesRegex(RuntimeError, "snapshot RPC timed out"):
                            access.snapshot_calls(requests)
                    else:
                        result = access.snapshot_calls(requests)
                        self.assertEqual(len(result), 25)
                        self.assertEqual(result[(frame.path, "props")]["Name"], "Nona controls probe")
                self.assertEqual(len(self.bus.started) - launched, 25)
                self.assertLessEqual(self.now - before, 0.902001)  # request + teardown + two 1 ms source callbacks
                for source in noise: source.destroy()
                frozen = json.dumps(observation)
                while any(not source.destroyed for _, _, source, _ in self.bus.context.events):
                    self.bus.context.iteration(True)
                self.assertEqual(json.dumps(observation), frozen)
                self.assertEqual(self.bus.finished - finished, 25)
                self.assertEqual(len(access._gio_outstanding), 0)
                self.assertEqual(self.bus.context.depth, 0)
                if late: self.assertTrue(any(q["status"] != "ok" for q in observation["queries"]))

    def test_snapshot_pipelines_the_full_captured_tree_under_gc_service_latency(self):
        expected, frame = self.captured_tree()
        # Shape from the failed receipt: successful requests take 1..358 ms,
        # including repeated 190/197/357/358 ms service turns. Serial traversal
        # cannot finish 157 requests within eight seconds.
        delays = [0.197, 0.190, 0.357, 0.051, 0.062, 0.017, 0.097, 0.197, 0.190, 0.358]
        self.delay = 0.190
        self.bus.latency = lambda path, method: delays[len(self.bus.started) % len(delays)]
        with tempfile.TemporaryDirectory() as directory:
            result = access.write_snapshot(Path(directory) / "tree.json", frame, 1, pid=42)
        self.assertTrue(result["complete"])
        self.assertEqual(json.loads(json.dumps(result["tree"])), expected)
        self.assertEqual(result["query_count"], 157)
        self.assertLess(result["elapsed_ms"], 8000)
        self.assertGreater(self.bus.peak, 1)
        self.assertLessEqual(self.bus.peak, 32)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(self.bus.context.depth, 0)

    def test_snapshot_order_and_full_proof_survive_reordered_358ms_replies(self):
        expected, frame = self.captured_tree()
        self.delay = 0.358
        self.bus.latency = lambda path, method: 0.190 if method in ["GetChildren", "GetRole"] else 0.358
        with tempfile.TemporaryDirectory() as directory:
            result = access.write_snapshot(Path(directory) / "tree.json", frame, 1, pid=42)
        self.assertEqual(json.loads(json.dumps(result["tree"])), expected)
        self.assertEqual(result["query_count"], 157)
        self.assertLess(result["elapsed_ms"], 8000)

    def test_snapshot_bounds_breadth_and_reads_new_data_on_the_next_observation(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.calls.clear()
        self.nodes["/box"][3] = ["/leaf" + str(i) for i in range(80)]
        for path in self.nodes["/box"][3]: self.nodes[path] = [path, 106, "/box", []]
        self.bus.latency = lambda path, method: 0.01
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tree.json"
            first = access.write_snapshot(path, frame, 1, pid=42)
            self.assertEqual([r["name"] for r in first["tree"][2:]], ["/leaf" + str(i) for i in range(80)])
            self.assertEqual(first["query_count"], 422)
            self.assertEqual(self.bus.peak, 32)
            self.nodes["/leaf0"][0], self.nodes["/leaf0"][1] = "Fresh", 104
            self.nodes["/box"][3] = ["/leaf0"]
            self.bounds = {"/leaf0": (10, 20, 30, 40)}
            before = len(self.bus.started)
            second = access.write_snapshot(path, frame, 1, pid=42)
        self.assertEqual(len(second["tree"]), 3)
        self.assertEqual(second["tree"][-1]["name"], "Fresh")
        self.assertEqual(second["tree"][-1]["role"], "push button")
        self.assertEqual(second["tree"][-1]["window_bounds"], [10, 20, 30, 40])
        self.assertEqual(len(self.bus.started) - before, 15)
        self.assertFalse(any(method == "GetItems" for _, _, method, _ in self.calls))

    def test_snapshot_rechecks_root_identity_and_ownership_after_the_last_node(self):
        for fault in ["initial-pid", "end-pid", "name", "role", "defunct", "removed"]:
            with self.subTest(fault=fault):
                self.delay = 0
                frame = self.lookup("Owned frame", "frame")
                original = self.reply
                ownership = []
                def reply(service, path, interface, method, *args):
                    if method == "GetConnectionUnixProcessID":
                        ownership.append(path)
                        if fault == "initial-pid" or (fault == "end-pid" and len(ownership) == 2):
                            return SimpleNamespace(unpack=lambda: (99,))
                    if path == "/button" and method == "GetChildren":
                        if fault == "name": self.nodes["/frame"][0] = "Replacement"
                        if fault == "role": self.nodes["/frame"][1] = 103
                        if fault == "defunct": self.states["/frame"] = 1 << 6
                        if fault == "removed": self.nodes["/root"][3] = []
                    return original(service, path, interface, method, *args)
                try:
                    with tempfile.TemporaryDirectory() as directory, patch.object(access._connection, "call_sync", side_effect=reply):
                        path = Path(directory) / "tree.json"
                        before = len(self.bus.started)
                        with self.assertRaisesRegex(RuntimeError, "unowned snapshot|snapshot window changed|detached accessible"):
                            access.write_snapshot(path, frame, 1, pid=42)
                        self.assertFalse(json.loads(path.read_text())["complete"])
                        if fault == "initial-pid": self.assertEqual(len(self.bus.started), before)
                        if fault == "end-pid": self.assertEqual(len(ownership), 2)
                finally:
                    self.nodes["/frame"][0:2], self.nodes["/root"][3], self.states = ["Owned frame", 102], ["/frame"], {}

    def test_snapshot_rejects_cycles_duplicates_depth_and_node_overflow_before_querying_them(self):
        for fault in ["cycle", "duplicate", "depth", "nodes"]:
            with self.subTest(fault=fault):
                self.delay = 0
                frame = self.lookup("Owned frame", "frame")
                original_nodes = self.nodes.copy()
                original_children = self.nodes["/box"][3]
                if fault == "cycle": self.nodes["/box"][3] = ["/frame"]
                if fault == "duplicate": self.nodes["/box"][3] = ["/entry", "/entry"]
                if fault == "nodes": self.nodes["/box"][3] = ["/overflow" + str(i) for i in range(4096)]
                if fault == "depth":
                    self.nodes["/box"][3] = ["/deep2"]
                    for i in range(2, 26):
                        self.nodes["/deep" + str(i)] = ["", 101, "/box" if i == 2 else "/deep" + str(i - 1),
                                                        [] if i == 25 else ["/deep" + str(i + 1)]]
                self.bus.started.clear()
                try:
                    with tempfile.TemporaryDirectory() as directory:
                        path = Path(directory) / "tree.json"
                        with self.assertRaisesRegex(RuntimeError, "cyclic or over-depth|node limit"):
                            access.write_snapshot(path, frame, 1, pid=42)
                        self.assertFalse(json.loads(path.read_text())["complete"])
                    self.assertFalse(any(path.startswith("/overflow") or path == "/deep25"
                                         for _, path, _, _ in self.bus.started))
                    self.assertLessEqual(sum(path == "/frame" for _, path, _, _ in self.bus.started), 5)
                finally:
                    self.nodes = original_nodes
                    self.nodes["/box"][3] = original_children

    def test_snapshot_waits_for_every_reply_and_cancels_without_accepting_late_data(self):
        for fault in ["missing", "late", "error", "absolute"]:
            with self.subTest(fault=fault):
                self.delay = 0
                self.bus.latency = lambda path, method: 0
                self.bus.drop = lambda path, method: False
                self.bus.ignore_limits = False
                frame = self.lookup("Owned frame", "frame")
                before = self.now
                finished = self.bus.finished
                self.bus.started.clear()
                self.bus.ignore_limits = fault == "late"
                self.bus.drop = lambda path, method: fault == "missing" and method == "GetExtents"
                self.bus.latency = lambda path, method: 0.801 if fault == "late" else 0.2
                original = self.reply
                def reply(service, path, interface, method, *args):
                    if fault == "error" and method == "GetRole" and path == "/box":
                        raise RuntimeError("role reply failed")
                    return original(service, path, interface, method, *args)
                errors, receipts = [], []
                with tempfile.TemporaryDirectory() as directory, patch.object(access._connection, "call_sync", side_effect=reply):
                    path = Path(directory) / "tree.json"
                    with access.budget(0.35 if fault == "absolute" else 8):
                        with self.assertRaises(RuntimeError):
                            access.write_snapshot(path, frame, 1, pid=42, errors=errors,
                                                  trace=SimpleNamespace(emit=lambda *a, **v: receipts.append(v)))
                    saved = path.read_bytes()
                    self.assertFalse(json.loads(saved)["complete"])
                    self.assertTrue(errors)
                    self.assertTrue(any(q["status"] != "ok" for q in receipts[-1]["queries"]))
                    limit = 0.35 if fault == "absolute" else 0.8
                    self.assertLessEqual(self.now - before, limit + 0.1)
                    self.assertTrue(all(q["elapsed_ms"] <= round(limit * 1000) for q in receipts[-1]["queries"]))
                    self.assertTrue(self.bus.cancellables[-1].cancelled)
                    self.assertEqual(self.bus.active, 0, "production must dispatch cancellation callbacks")
                    self.assertEqual(self.bus.finished - finished, len(self.bus.started), "every result needs call_finish")
                    self.assertEqual(json.loads(json.dumps(receipts[-1])), json.loads(saved))
                    self.assertEqual(self.bus.context.depth, 0)

    def test_snapshot_retains_an_early_missing_rpc_after_later_requests_finish(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.nodes["/box"][3] = ["/leaf" + str(i) for i in range(80)]
        for path in self.nodes["/box"][3]: self.nodes[path] = [path, 106, "/box", []]
        self.bus.latency = lambda path, method: 0.01
        self.bus.drop = lambda path, method: path == "/leaf0" and method == "GetExtents"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tree.json"
            with self.assertRaisesRegex(RuntimeError, "snapshot RPC timed out"):
                access.write_snapshot(path, frame, 1, pid=42)
            result = json.loads(path.read_text())
        self.assertFalse(result["complete"])
        self.assertEqual(result["query_count"], 417)  # all nodes requested, no final root validation
        self.assertLessEqual(len(result["queries"]), 32)
        self.assertTrue(any(q["endpoint"]["path"] == "/leaf0" and
                            q["operation"] == "org.a11y.atspi.Component.GetExtents" and
                            q["status"] == "error" and q["elapsed_ms"] >= 800
                            for q in result["queries"]))
        self.assertEqual(self.bus.active, 0)

    def test_snapshot_cleanup_waits_for_delayed_cancellation_after_the_acceptance_deadline(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.bus.cancel_delay = 0.02
        self.bus.drop = lambda path, method: True
        before = self.now
        with tempfile.TemporaryDirectory() as directory, access.budget(0.35):
            path = Path(directory) / "failed.json"
            with self.assertRaisesRegex(RuntimeError, "snapshot deadline exhausted"):
                access.write_snapshot(path, frame, 1, pid=42)
            result = json.loads(path.read_text())
        self.assertFalse(result["complete"])
        self.assertTrue(all(q["elapsed_ms"] <= 350 for q in result["queries"]))
        self.assertTrue(any(q["status"] == "deadline-exhausted" for q in result["queries"]))
        self.assertAlmostEqual(self.now - before, 0.37)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(self.bus.finished, len(self.bus.started))
        self.assertEqual(self.bus.context.depth, 0)

    def test_snapshot_cleanup_is_bounded_even_when_cancellation_does_not_reply(self):
        for busy in [False, True]:
            with self.subTest(unrelated_ready_source=busy):
                self.delay = 0
                self.bus.latency = lambda path, method: 0
                self.bus.drop = lambda path, method: False
                self.bus.ignore_limits = False
                frame = self.lookup("Owned frame", "frame")
                finished = self.bus.finished
                self.bus.ignore_limits = True
                self.bus.drop = lambda path, method: True
                before = self.now
                unrelated = []
                def ready():
                    unrelated.append(self.bus.context.schedule(0, ready))
                if busy: self.bus.context.schedule(0.8, ready)
                with tempfile.TemporaryDirectory() as directory:
                    path = Path(directory) / "failed.json"
                    with self.assertRaisesRegex(RuntimeError, "snapshot RPC timed out"):
                        access.write_snapshot(path, frame, 1, pid=42)
                    result = json.loads(path.read_text())
                self.assertFalse(result["complete"])
                self.assertLessEqual(self.now - before, 0.900001)
                self.assertLessEqual(len(unrelated), 257)  # one collection dispatch plus bounded cleanup
                for source in unrelated: source.destroy()
                self.assertEqual(self.bus.finished, finished)
                self.assertEqual(self.bus.context.depth, 0)
                self.assertFalse(any(not source.destroyed for _, _, source, _ in self.bus.context.events))

    def test_late_failed_snapshot_callbacks_cannot_supply_the_next_snapshot(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.bus.ignore_limits = True
        self.bus.latency = lambda path, method: 0.95
        receipts = []
        with tempfile.TemporaryDirectory() as directory:
            failed_path = Path(directory) / "failed.json"
            with self.assertRaisesRegex(RuntimeError, "snapshot RPC timed out"):
                access.write_snapshot(failed_path, frame, 1, pid=42,
                                      trace=SimpleNamespace(emit=lambda *a, **v: receipts.append(v)))
            self.assertLessEqual(self.now, 0.9)
            self.assertEqual(self.bus.active, 5, "replies beyond bounded teardown remain unaccepted")
            self.assertEqual(self.bus.context.depth, 0)
            saved = failed_path.read_bytes()
            frozen = json.dumps(receipts)
            self.nodes["/entry"][0] = "New caption"
            self.bus.ignore_limits = False
            self.bus.latency = lambda path, method: 0.1
            current = access.write_snapshot(Path(directory) / "current.json", frame, 1, pid=42)
            self.assertTrue(current["complete"])
            self.assertEqual(current["tree"][2]["name"], "New caption")
            self.assertEqual(current["query_count"], 32)
            self.assertEqual(failed_path.read_bytes(), saved)
            self.assertEqual(json.dumps(receipts), frozen)
            self.assertEqual(self.bus.active, 0)
            self.assertEqual(self.bus.finished, len(self.bus.started))
            self.assertEqual(self.bus.context.depth, 0)

    def test_initial_snapshot_retries_one_transient_getall_timeout(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.bus.ignore_limits = True
        delayed = False

        def latency(path, method):
            nonlocal delayed
            if path == "/entry" and method == "GetAll" and not delayed:
                delayed = True
                return 0.95
            return 0.001

        self.bus.latency = latency
        with tempfile.TemporaryDirectory() as directory, patch.object(
            access.time, "sleep", side_effect=lambda seconds: setattr(self, "now", self.now + seconds)
        ):
            path = Path(directory) / "accessibility.json"
            result = access.write_initial_snapshot(path, frame, 1, pid=42)
            failed = json.loads(path.with_name("accessibility-before-retry.json").read_text())
            self.assertFalse(failed["complete"])
            self.assertIn("snapshot RPC timed out", failed["errors"][0])
            self.assertTrue(result["complete"])
            self.assertEqual([node["reference"][1] for node in result["tree"]], ["/frame", "/box", "/entry", "/button"])
            self.assertEqual(json.loads(path.read_text()), json.loads(json.dumps(result)))
        self.assertTrue(delayed)
        self.assertLess(self.now, 8)
        self.assertTrue(all(timeout <= 800 for _, _, _, timeout in self.bus.started))
        self.assertEqual(self.bus.active, 0)

    def test_initial_snapshot_persistent_timeout_cannot_extend_outer_deadline(self):
        self.delay = 0
        frame = self.lookup("Owned frame", "frame")
        self.bus.ignore_limits = True
        self.bus.latency = lambda path, method: 0.95
        before = self.now
        with tempfile.TemporaryDirectory() as directory, patch.object(
            access.time, "sleep", side_effect=lambda seconds: setattr(self, "now", self.now + seconds)
        ):
            path = Path(directory) / "accessibility.json"
            with access.budget(1.8), self.assertRaises(RuntimeError):
                access.write_initial_snapshot(path, frame, 1, pid=42)
            self.assertFalse(json.loads(path.read_text())["complete"])
            self.assertTrue(path.with_name("accessibility-before-retry.json").exists())
        self.assertLessEqual(self.now - before, 1.900001)
        self.assertTrue(all(timeout <= 800 for _, _, _, timeout in self.bus.started))

    def test_unknown_wire_role_fails_instead_of_substituting_a_gtk_role_string(self):
        self.delay = 0
        node = access.wire_node(self.ref("/entry"), self.app, self.app)
        self.nodes["/entry"][1] = 0xffff
        with self.assertRaisesRegex(RuntimeError, "unknown AT-SPI numeric role"):
            node.getRoleName()
        self.assertFalse(any(method == "GetRoleName" for _, _, method, _ in self.calls))

    def test_snapshot_failures_are_bounded_and_never_publish_a_partial_tree_as_complete(self):
        for fault in ["timeout", "foreign", "detached", "defunct", "children", "role", "bounds", "removed", "count", "unknown-role", "invalid-state"]:
            with self.subTest(fault=fault):
                self.delay = 0
                frame = self.lookup("Owned frame", "frame")
                errors, receipts = [], []
                before = self.now
                def reply(service, path, interface, method, *args):
                    if path == "/entry":
                        if fault == "timeout":
                            self.now += args[-2] / 1000
                            raise RuntimeError("wire timeout retained")
                        if fault == "detached" and method == "GetAll":
                            return SimpleNamespace(unpack=lambda: ({"Name":"Service name", "Parent":self.ref("/frame"), "ChildCount":0},))
                        if fault == "count" and method == "GetAll":
                            return SimpleNamespace(unpack=lambda: ({"Name":"Service name", "Parent":self.ref("/box"), "ChildCount":1},))
                        if fault == "unknown-role" and method == "GetRole":
                            return SimpleNamespace(unpack=lambda: (0xffff,))
                        if fault == "invalid-state" and method == "GetState":
                            return SimpleNamespace(unpack=lambda: ([0],))
                        if fault == "defunct" and method == "GetState":
                            return SimpleNamespace(unpack=lambda: ([1 << 6, 0],))
                        if fault == "children" and method == "GetChildren":
                            raise RuntimeError("GetChildren failed")
                        if fault == "role" and method == "GetRole":
                            raise RuntimeError("GetRole failed")
                        if fault == "bounds" and method == "GetExtents":
                            raise RuntimeError("GetExtents failed")
                        if fault == "removed": self.nodes["/root"][3] = []
                    if fault == "foreign" and path == "/box" and method == "GetChildren":
                        return SimpleNamespace(unpack=lambda: ([(":1.99", "/entry")],))
                    return self.reply(service, path, interface, method, *args)
                with tempfile.TemporaryDirectory() as directory, patch.object(access._connection, "call_sync", side_effect=reply):
                    path = Path(directory) / "accessibility.json"
                    if fault == "timeout": self.delay = 0.8
                    try:
                        with self.assertRaises(RuntimeError):
                            access.write_snapshot(path, frame, 1, pid=42, errors=errors,
                                                  trace=SimpleNamespace(emit=lambda *a, **v: receipts.append(v)))
                        result = json.loads(path.read_text())
                        self.assertFalse(result["complete"])
                        self.assertTrue(result["errors"])
                        self.assertTrue(errors)
                        self.assertFalse(receipts[-1]["complete"])
                        self.assertLessEqual(self.now - before, 8)
                    finally:
                        self.nodes["/root"][3] = ["/frame"]

    def test_passive_snapshot_never_licenses_later_actions_or_input_coordinates(self):
        self.delay = 0
        frame, _ = self.snapshot()
        for fault in ["renamed", "role", "defunct", "detached", "foreign"]:
            with self.subTest(fault=fault):
                node = self.lookup("Select", "push button")
                before = len(self.actions)
                original = self.nodes["/button"][:]
                if fault == "renamed": self.nodes["/button"][0] = "Other"
                if fault == "role": self.nodes["/button"][1] = 106
                if fault == "defunct": self.states["/button"] = 1 << 6
                if fault == "detached": self.nodes["/root"][3] = []
                if fault == "foreign": self.nodes["/button"][2] = "/foreign"
                try:
                    with self.assertRaises((RuntimeError, LookupError)): node.doAction(0)
                    with self.assertRaises((RuntimeError, LookupError)): node.getExtents(1)
                    with self.assertRaises((RuntimeError, LookupError)): access.validate_input(frame, node)
                    self.assertEqual(len(self.actions), before)
                finally:
                    self.nodes["/button"] = original
                    self.nodes["/root"][3] = ["/frame"]
                    self.states.clear()

    def test_stale_foreign_detached_and_defunct_wire_candidates_cannot_be_used(self):
        for fault in ["renamed", "role", "defunct", "foreign", "cycle", "detached", "replacement"]:
            with self.subTest(fault=fault):
                original = {p: [n, r, parent, list(children)] for p, (n, r, parent, children) in self.nodes.items()}
                node = self.lookup("Select", "push button")
                self.assertIsNotNone(node)
                if fault == "renamed": self.nodes["/button"][0] = "Old caption"
                if fault == "role": self.nodes["/button"][1] = 106
                if fault == "defunct": self.states["/button"] = 1 << 6
                if fault == "foreign": self.nodes["/button"][2] = "/foreign"
                if fault == "cycle": self.nodes["/box"][2] = "/button"
                if fault == "detached": self.nodes["/root"][3] = []
                if fault == "replacement":
                    self.nodes["/replacement"] = self.nodes.pop("/button")
                    self.nodes["/box"][3] = ["/entry", "/replacement"]
                before = len(self.actions)
                with self.assertRaises((RuntimeError, LookupError)):
                    node.queryAction().doAction(0)
                self.assertEqual(len(self.actions), before)
                self.nodes, self.states = original, {}

    def test_wire_timeout_and_absent_target_keep_the_absolute_observation_deadline(self):
        for delay, name, role in [(1.4, "Service name", "text"), (0.03, "Missing", "text"),
                                  (0, "Service name", "push button")]:
            with self.subTest(delay=delay, name=name, role=role):
                self.now, self.delay = 0, delay
                observations = []
                with access.budget(1.2):
                    self.assertIsNone(self.lookup(name, role, trace=SimpleNamespace(tree=observations.append)))
                self.assertLessEqual(self.now, 1.2)
                self.assertNotEqual(observations[-1]["status"], "found")
                self.assertEqual(self.actions, [])

    def test_stale_cache_cannot_hide_a_renamed_live_wire_control(self):
        self.exported.update(self.nodes)
        self.nodes["/entry"][0] = "Old caption"
        snapshot = self.rows()
        self.nodes["/entry"][0] = "Service name"
        with patch.object(access, "cache_items", return_value=snapshot):
            found = self.lookup()
        self.assertIsNotNone(found)
        self.assertEqual(access.reference(found), (":1.42", "/entry"))

    def test_foreign_child_reference_is_rejected_without_sending_it_a_request(self):
        original = self.reply
        def foreign(service, path, interface, method, *args):
            result = original(service, path, interface, method, *args)
            if path == "/box" and method == "GetChildren":
                return SimpleNamespace(unpack=lambda: ([(":1.99", "/foreign"), None,
                                                        ("", "/org/a11y/atspi/null"), self.ref("/entry")],))
            return result
        errors = []
        with patch.object(access._connection, "call_sync", side_effect=foreign):
            found = self.lookup(errors=errors)
        self.assertIsNotNone(found)
        self.assertIn("reference mismatch", str(errors))
        self.assertFalse(any(path == "/foreign" for path, _, _, _ in self.calls))

    def test_unsupported_wire_get_children_uses_one_bounded_indexed_fallback(self):
        original = self.reply
        def unsupported(service, path, interface, method, *args):
            if path == "/box" and method == "GetChildren": raise RuntimeError("UnknownMethod")
            return original(service, path, interface, method, *args)
        with patch.object(access._connection, "call_sync", side_effect=unsupported):
            found = self.lookup()
        self.assertIsNotNone(found)
        self.assertEqual(access.reference(found), (":1.42", "/entry"))
        self.assertTrue(any(path == "/box" and method == "GetChildAtIndex" for path, _, method, _ in self.calls))

    def modal_replay(self, fixture="snapshot-tree.json"):
        # ee1b45f8, job 142132016301, archive 15419945448: both real
        # chooser lookups visited these nine nodes in BFS order. Normalize only
        # their UUID paths. The target's five live edges are 8/7 -> 5 -> 3 ->
        # 1 -> 0 -> root. Keep the complete captured main window alongside it.
        tree, _ = self.captured_tree(fixture)
        self.nodes[self.app.path][3].append("/dialog")
        self.nodes.update({
            "/dialog": ["Nona folder selection", 103, self.app.path, ["/d1"]],
            "/d1": ["", 101, "/dialog", ["/d2", "/d3"]],
            "/d2": ["", 101, "/d1", ["/d4"]],
            "/d3": ["", 101, "/d1", ["/d5"]],
            "/d4": ["", 101, "/d2", ["/d6"]],
            "/d5": ["", 101, "/d3", ["/cancel", "/select"]],
            "/d6": ["", 101, "/d4", []],
            "/cancel": ["Cancel", 104, "/d5", []],
            "/select": ["Select", 104, "/d5", []],
        })
        # Same-name buttons on the other window cannot satisfy a scoped lookup.
        main = tree[0]["reference"][1]
        self.nodes[main][3] += ["/mainSelect", "/mainCancel"]
        self.nodes["/mainSelect"] = ["Select", 104, main, []]
        self.nodes["/mainCancel"] = ["Cancel", 104, main, []]
        self.states["/dialog"] = (1 << 16) | (1 << 25)
        self.exported.update(self.nodes)
        self.delay = 0
        self.actions.clear()
        dialog = self.lookup("Nona folder selection", "dialog")
        self.assertIsNotNone(dialog)
        # Count LAUNCHES, including cancelled speculation, at the GIO boundary.
        # Async replay completions use the original responder, not the metered
        # synchronous entry point. Neither accessor wrappers nor callbacks count.
        operations = []
        original = self.reply
        self.cache_reply = None
        def reply(service, path, interface, method, *args):
            if method == "GetItems" and self.cache_reply is not None:
                if isinstance(self.cache_reply, Exception): raise self.cache_reply
                return SimpleNamespace(unpack=lambda: (self.cache_reply,))
            return original(service, path, interface, method, *args)
        self.bus.connection = SimpleNamespace(call_sync=reply, call_finish=self.bus.call_finish)
        def sync(service, path, interface, method, parameters, *args):
            operations.append((path, method, parameters.value if parameters else None))
            return reply(service, path, interface, method, parameters, *args)
        def asynchronous(service, path, interface, method, parameters, *args):
            operations.append((path, method, parameters.value if parameters else None))
            return self.bus.call(service, path, interface, method, parameters, *args)
        access._connection.call_sync, access._connection.call = sync, asynchronous
        return dialog, operations

    def test_modal_replay_reduces_wire_work_and_revalidates_the_real_action(self):
        for fixture in ["snapshot-tree.json", "allocation-tree.json"]:
            for name, path in [("Select", "/select"), ("Cancel", "/cancel")]:
                with self.subTest(fixture=fixture, name=name):
                    dialog, operations = self.modal_replay(fixture)
                    # A populated but stale cache does not name the live target.
                    # Every object is present; repeating this snapshot adds no
                    # discovery evidence. The complete live traversal must run.
                    stale = self.rows()
                    stale = [(*row[:6], "Old caption", *row[7:]) if row[0][1] == path else row for row in stale]
                    self.cache_reply = stale
                    # Replay demanding service turns from the genuine forced
                    # traces, rather than adding elapsed time in assertions.
                    self.delay = 0.060
                    self.bus.latency = lambda endpoint, method: 0.001 if method == "GetConnectionUnixProcessID" else 0.125
                    observations = []
                    before = self.now
                    button = self.lookup(name, "push button", within=(dialog, "Nona folder selection", "dialog"),
                                         trace=SimpleNamespace(tree=observations.append))
                    self.assertIsNotNone(button)
                    self.assertEqual(access.reference(button), self.ref(path))
                    calls = [(p, m) for p, m, _ in operations]
                    print("Modal replay", fixture, name, "lookup RPCs", len(calls), "ms", round((self.now - before) * 1000))
                    # Same boundary replay before the repair: 50/48 launches.
                    self.assertEqual(len(calls), 39 if name == "Select" else 37)
                    self.assertEqual([n["name"] for n in observations[-1]["nodes"]],
                                     ["Nona folder selection", "", "", "", "", "", "", "Cancel"] + (["Select"] if name == "Select" else []))
                    self.assertEqual(calls.count(("/dialog", "GetAll")), 2)  # traversal + late scope validation
                    self.assertEqual(sum(m == "GetConnectionUnixProcessID" for _, m in calls), 1)
                    self.assertEqual(sum(m == "GetItems" for _, m in calls), 1)
                    self.assertEqual(observations[-1]["bulk"][0]["cache_attempts"], 1)
                    scope = observations[-1]["scope"]
                    self.assertEqual((scope["live_name"], scope["live_role"], scope["modal"], scope["showing"], scope["active"]),
                                     ("Nona folder selection", "dialog", True, True, False))
                    queries = observations[-1]["queries"]
                    identity = [q for q in queries if q.get("endpoint", {}).get("path") in [path, "/dialog"] and
                                q["operation"].endswith("GetAll")]
                    parents = [q for q in queries if q["operation"].endswith("Properties.Get")]
                    self.assertGreaterEqual(identity[-1]["started_monotonic_ms"], max(q["started_monotonic_ms"] + q["elapsed_ms"] for q in parents))
                    attachment = next(q for q in queries if q.get("endpoint", {}).get("path") == self.app.path and
                                      q["operation"].endswith("GetChildren"))
                    self.assertGreaterEqual(attachment["started_monotonic_ms"], max(q["started_monotonic_ms"] + q["elapsed_ms"] for q in parents))
                    self.assertFalse(any(p in ["/mainSelect", "/mainCancel"] for p, _ in calls))
                    operations.clear()
                    self.assertTrue(button.doAction(0))
                    calls = [(p, m) for p, m, _ in operations]
                    self.assertEqual(len(calls), 13)
                    self.assertEqual(calls[-1], (path, "DoAction"))
                    self.assertEqual(operations[-1][2], (0,))
                    self.assertEqual(self.actions[-1], (path, (0,)))
                    self.assertEqual(calls.count(("/dialog", "GetAll")), 1)
                    self.assertEqual(calls.count((self.app.path, "GetChildren")), 1)
                    self.assertEqual(sum(m == "GetConnectionUnixProcessID" for _, m in calls), 1)
                    self.assertLessEqual(self.bus.peak, 32)
                    self.assertEqual(len(access._gio_outstanding), 0)

    def test_modal_validation_uses_only_the_four_reserved_discovery_slots_when_busy(self):
        dialog, operations = self.modal_replay()
        button = self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog"))
        self.assertIsNotNone(button)
        self.bus.latency = lambda path, method: 0.05
        self.bus.peak = 0
        operations.clear()
        occupied = {object() for _ in range(28)}
        access._gio_outstanding.update(occupied)
        try:
            with access.budget(0.35): self.assertTrue(button.doAction(0))
            self.assertLessEqual(self.bus.peak, 4)
            self.assertEqual(self.actions, [("/select", (0,))])
            self.assertEqual(len(operations), 13)
            self.assertEqual(access._gio_outstanding, occupied)
        finally:
            access._gio_outstanding.difference_update(occupied)

    def test_modal_replay_keeps_live_fallback_for_missing_malformed_and_partial_cache(self):
        for cache in [RuntimeError("UnknownObject"), [["unsupported"]], []]:
            with self.subTest(cache=str(cache)):
                dialog, operations = self.modal_replay()
                self.cache_reply = cache
                self.bus.latency = lambda path, method: 0.02
                button = self.lookup("Cancel", "push button", within=(dialog, "Nona folder selection", "dialog"))
                self.assertEqual(access.reference(button), self.ref("/cancel"))
                self.assertTrue(button.doAction(0))
                self.assertEqual(self.actions, [("/cancel", (0,))])
                self.assertFalse(any(p in ["/mainSelect", "/mainCancel"] for p, _, _ in operations))
                self.assertEqual(len(access._gio_outstanding), 0)

    def test_nested_modal_replay_requires_the_exact_scope_and_final_top_level_attachment(self):
        dialog, operations = self.modal_replay()
        self.nodes[self.app.path][3].remove("/dialog")
        self.nodes[self.app.path][3].append("/outer")
        self.nodes["/outer"] = ["Outer chooser", 103, self.app.path, ["/dialog"]]
        self.nodes["/dialog"][2] = "/outer"
        self.exported.add("/outer")
        button = self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog"))
        self.assertIsNotNone(button)
        self.assertTrue(button.doAction(0))
        self.assertEqual(self.actions, [("/select", (0,))])
        self.assertIn(("/outer", "Get", ("org.a11y.atspi.Accessible", "Parent")), operations)
        # The inner window still answers with all states while its top-level
        # ancestor disappears during the live Parent queries.
        original = self.bus.connection.call_sync
        def removed(service, path, interface, method, *args):
            if path == "/outer" and method == "Get" and "/outer" in self.nodes[self.app.path][3]:
                self.nodes[self.app.path][3].remove("/outer")
            return original(service, path, interface, method, *args)
        operations.clear()
        with patch.object(self.bus.connection, "call_sync", side_effect=removed):
            with self.assertRaisesRegex(RuntimeError, "detached accessible window"): button.doAction(0)
        self.assertFalse(any(m == "DoAction" for _, m, _ in operations))
        self.assertEqual(self.actions, [("/select", (0,))])

    def test_modal_replay_foreign_scope_and_other_window_buttons_never_authorize_action(self):
        for fault in ["foreign-scope", "other-dialog", "stale-cache"]:
            with self.subTest(fault=fault):
                dialog, operations = self.modal_replay()
                snapshot = self.rows()
                if fault == "foreign-scope": dialog.app = SimpleNamespace(bus_name=":1.99")
                if fault == "other-dialog":
                    self.nodes["/other"] = ["Nona folder selection", 103, self.app.path, ["/select"]]
                    self.nodes[self.app.path][3].append("/other")
                    self.nodes["/select"][2] = "/other"
                if fault == "stale-cache": self.nodes["/select"][0] = "Replaced"
                self.cache_reply = snapshot
                self.assertIsNone(self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog")))
                self.assertEqual(self.actions, [])
                self.assertFalse(any(service == ":1.99" for service, _, _, _ in self.bus.started))

    def test_modal_action_rejects_modal_state_lost_during_live_button_ancestry(self):
        dialog, operations = self.modal_replay()
        button = self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog"))
        self.assertIsNotNone(button)
        original = self.bus.connection.call_sync
        def changed(service, path, interface, method, *args):
            if path == "/d5" and method == "Get": self.states["/dialog"] &= ~(1 << 16)
            return original(service, path, interface, method, *args)
        operations.clear()
        with patch.object(self.bus.connection, "call_sync", side_effect=changed):
            with self.assertRaisesRegex(RuntimeError, "modal scope"): button.doAction(0)
        self.assertFalse(any(m == "DoAction" for _, m, _ in operations))
        self.assertEqual(self.actions, [])
        self.assertEqual(len(access._gio_outstanding), 0)

    def test_modal_action_rejects_inner_scope_detached_during_live_button_ancestry(self):
        dialog, operations = self.modal_replay()
        self.nodes[self.app.path][3].remove("/dialog")
        self.nodes[self.app.path][3].append("/outer")
        self.nodes["/outer"] = ["Outer chooser", 103, self.app.path, ["/dialog"]]
        self.nodes["/dialog"][2] = "/outer"
        self.exported.add("/outer")
        button = self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog"))
        self.assertIsNotNone(button)
        original = self.bus.connection.call_sync
        def detached(service, path, interface, method, *args):
            if path == "/d5" and method == "Get":
                self.nodes["/outer"][3].remove("/dialog")
                self.nodes["/dialog"][2] = None
            return original(service, path, interface, method, *args)
        operations.clear()
        with patch.object(self.bus.connection, "call_sync", side_effect=detached):
            with self.assertRaisesRegex(RuntimeError, "ancestry|scope|reference"): button.doAction(0)
        self.assertEqual(self.nodes[self.app.path][3][-1], "/outer")
        self.assertFalse(any(m == "DoAction" for _, m, _ in operations))
        self.assertEqual(self.actions, [])
        self.assertEqual(len(access._gio_outstanding), 0)

    def test_modal_replay_rejects_changes_between_discovery_and_native_action(self):
        for fault in ["name", "role", "modal", "showing", "defunct", "pid", "detached",
                      "reparented", "foreign-parent", "replaced-button", "renamed-button", "role-button", "defunct-button"]:
            with self.subTest(fault=fault):
                dialog, operations = self.modal_replay()
                button = self.lookup("Select", "push button", within=(dialog, "Nona folder selection", "dialog"))
                self.assertIsNotNone(button)
                if fault == "name": self.nodes["/dialog"][0] = "Replacement"
                if fault == "role": self.nodes["/dialog"][1] = 102
                if fault in ["modal", "showing", "defunct"]:
                    self.states["/dialog"] ^= 1 << {"modal": 16, "showing": 25, "defunct": 6}[fault]
                if fault == "pid": self.pid = 99  # action retains the originally proven PID
                if fault == "detached": self.nodes[self.app.path][3].remove("/dialog")
                if fault == "reparented": self.nodes["/d5"][2] = self.nodes["/mainSelect"][2]
                if fault == "foreign-parent": self.nodes["/d3"][2] = "/missing"
                if fault == "replaced-button": self.nodes["/replacement"] = self.nodes.pop("/select")
                if fault == "renamed-button": self.nodes["/select"][0] = "Other"
                if fault == "role-button": self.nodes["/select"][1] = 106
                if fault == "defunct-button": self.states["/select"] = 1 << 6
                operations.clear()
                with self.assertRaises((RuntimeError, LookupError)): button.doAction(0)
                self.assertFalse(any(m == "DoAction" for _, m, _ in operations))
                self.assertEqual(self.actions, [])
                self.pid, self.states = 42, {}

    def test_scoped_list_row_requires_live_control_identity_and_ancestry(self):
        self.delay = 0
        access._atspi.ROLE_LIST_BOX = 207
        access._atspi.ROLE_LIST_ITEM = 208
        self.nodes["/box"][3].extend(["/list", "/other"])
        self.nodes["/list"] = ["Branch", 207, "/box", ["/row"]]
        self.nodes["/row"] = ["Бета", 208, "/list", []]
        self.nodes["/other"] = ["Бета", 208, "/box", []]
        self.exported.update(self.nodes)
        branch = self.lookup("Branch", "list box")
        self.assertIsNotNone(branch)
        scope = (branch, "Branch", "list box")

        row = self.lookup("Бета", "list item", within=scope)
        self.assertIsNotNone(row)
        self.assertEqual(access.reference(row), self.ref("/row"))
        access.validate_input(row)

        for index, value in [(0, "Unrelated"), (1, 101)]:
            with self.subTest(changed_field=index):
                original = self.nodes["/list"][index]
                self.nodes["/list"][index] = value
                with self.assertRaisesRegex(RuntimeError, "stale or unavailable control scope"):
                    access.validate_input(row)
                self.nodes["/list"][index] = original

        self.nodes["/row"][2] = "/box"
        self.assertIsNone(self.lookup("Бета", "list item", within=scope))
        with self.assertRaisesRegex(RuntimeError, "changed accessible ancestry hint|detached or foreign accessible scope"):
            access.validate_input(row)

    def test_selection_reaches_receipt_for_native_gtk_option_pane(self):
        import sys
        import selection

        self.delay = 0
        access._atspi.ROLE_LIST_BOX = 207
        access._atspi.ROLE_OPTION_PANE = 36
        access._atspi.ROLE_COMBO_BOX = 208
        access._atspi.STATE_SELECTED = 23
        access._atspi.STATE_EXPANDED = 10
        access._atspi.WINDOW_COORDS = 1
        self.nodes["/frame"][0] = "Nona desktop acceptance"
        self.nodes["/box"][3].extend(["/repository", "/list"])
        self.nodes["/repository"] = ["Repository", 208, "/box", []]
        self.nodes["/list"] = ["Branch", 207, "/box", ["/alpha", "/row"]]
        self.nodes["/alpha"] = ["Alpha", 36, "/list", []]
        self.nodes["/row"] = ["Бета", 36, "/list", ["/label"]]
        self.nodes["/label"] = ["Бета", 106, "/row", []]
        self.states["/row"] = (1 << access._atspi.STATE_SELECTED) | (1 << access._atspi.STATE_FOCUSED)
        self.exported.update(self.nodes)
        events = [
            dict(seq=1, type="surface", session=1, surface="test", mapped=True, width=400, height=390),
            dict(seq=2, type="control-allocation", session=1, surface="test"),
        ]

        def key(name):
            if name == "Return":
                self.states["/repository"] = 0
                events.extend([
                    dict(seq=3, type="change", name="Repository", selectedId="б", property="б"),
                    dict(seq=4, type="state", name="repository-branches", repository="б", branch=None),
                ])

        def click(name, role, within=None, *, activate=True):
            if name == "Repository":
                self.assertEqual(role, "combo box")
                self.assertTrue(activate)
                self.states["/repository"] = 1 << access._atspi.STATE_EXPANDED
            if name == "Бета":
                self.assertEqual(role, "option pane")
                self.assertEqual(within[1:], ("Branch", "list box"))
                self.assertEqual(access.reference(within[0]), self.ref("/list"))
                events.append(dict(seq=5, type="change", name="Branch", selectedId="б", property="б"))

        def observe(check, description, seconds=8):
            self.assertEqual(seconds, 8)
            result = check()
            self.assertTrue(result, description)
            return result

        class SelectedSnapshotReached(Exception):
            pass

        def snapshot(path, *_args, **_kwargs):
            if path.name == "selection-selected.json": raise SelectedSnapshotReached
            return {"tree": [{}]}

        # Stop at the first post-selection snapshot. Wire identity and state use
        # the same real validation path as the GTK receipt.
        with (patch.dict(sys.modules, {"pyatspi": access._atspi}),
              patch.object(selection, "write_snapshot", side_effect=snapshot),
              patch.object(selection, "component_receipt"),
              patch.object(selection, "validate_geometry"),
              self.assertRaises(SelectedSnapshotReached)):
            selection.exercise(Path("."), SimpleNamespace(pid=42), lambda: events, observe,
                               lambda name, role=None, **options: self.lookup(name, role, **options),
                               key, click, [], None,
                               popup_mapped=None, click_popup=None, drag_scrollbar=None,
                               backend="x11", scale=1, overflow_seconds=45, overflow_snapshot_seconds=8)

    def test_wire_modal_scope_uses_the_current_owned_dialog_and_rejects_its_replacement(self):
        self.nodes["/root"][3].append("/dialog")
        self.nodes["/dialog"] = ["Owned chooser", 103, "/root", ["/select"]]
        self.nodes["/select"] = ["Select", 104, "/dialog", []]
        self.exported.update(self.nodes)
        self.states["/dialog"] = (1 << 16) | (1 << 25)
        dialog = self.lookup("Owned chooser", "dialog")
        self.assertIsNotNone(dialog)
        scope = (dialog, "Owned chooser", "dialog")
        button = self.lookup("Select", "push button", within=scope)
        self.assertIsNotNone(button)
        self.assertEqual(access.reference(button), (":1.42", "/select"))
        self.assertTrue(button.queryAction().doAction(0))
        self.assertEqual(self.actions, [("/select", (0,))])
        self.nodes["/root"][3] = ["/frame"]
        self.assertIsNone(self.lookup("Select", "push button", within=scope))
        with self.assertRaises(RuntimeError): button.queryAction().doAction(0)
        self.assertEqual(self.actions, [("/select", (0,))])

    def test_wire_modal_large_directory_and_first_target_do_not_wait_for_siblings(self):
        for deferred in [False, True]:
            with self.subTest(deferred=deferred):
                self.delay = 0.01
                self.bus.latency = lambda path, method: 0.35 if path.startswith("/file") else 0.01
                self.nodes["/root"][3] = ["/frame", "/dialog"]
                self.nodes["/dialog"] = ["Owned chooser", 103, "/root", ["/listing", "/bar"] if deferred else ["/select"]]
                access._atspi.ROLE_LIST = 210
                self.nodes["/listing"] = ["", 210, "/dialog", ["/file" + str(i) for i in range(300)]]
                self.nodes["/bar"] = ["", 101, "/dialog", ["/select"]]
                self.nodes["/select"] = ["Select", 104, "/bar" if deferred else "/dialog", []]
                for i in range(300):
                    path = "/file" + str(i)
                    self.nodes[path] = ["Select", 104, "/listing" if deferred else "/dialog", []]
                    if not deferred: self.nodes["/dialog"][3].append(path)
                self.states["/dialog"] = (1 << 16) | (1 << 25)
                # Keep all target metadata out of the cache.
                self.exported = {"/root"}
                with patch.object(access, "cache_items", return_value=self.rows()):
                    dialog = self.lookup("Owned chooser", "dialog")
                    self.assertIsNotNone(dialog)
                    self.bus.drop = lambda path, method: path.startswith("/file")
                    before = self.now
                    button = self.lookup("Select", "push button", within=(dialog, "Owned chooser", "dialog"))
                self.assertIsNotNone(button)
                self.assertEqual(access.reference(button), self.ref("/select"))
                self.assertLess(self.now - before, 0.35)
                requested = [path for _, path, _, _ in self.bus.started if path.startswith("/file")]
                self.assertLessEqual(len(requested), 14)
                if deferred: self.assertEqual(requested, [])
                self.assertLessEqual(self.bus.peak, 32)
                self.assertEqual(self.bus.active, 0)
                self.assertEqual(self.bus.context.depth, 0)
                self.bus.drop = lambda path, method: False
                self.bus.started.clear()

    def test_retained_modal_controls_revalidate_scope_state_identity_and_pid_before_input(self):
        self.delay = 0
        self.nodes["/root"][3].append("/dialog")
        self.nodes["/dialog"] = ["Owned chooser", 103, "/root", ["/select"]]
        self.nodes["/select"] = ["Select", 104, "/dialog", []]
        self.exported.update(self.nodes)
        self.states["/dialog"] = (1 << 16) | (1 << 25)
        dialog = self.lookup("Owned chooser", "dialog")
        button = self.lookup("Select", "push button", within=(dialog, "Owned chooser", "dialog"))
        self.assertIsNotNone(button)
        original = self.reply
        for fault in ["name", "role", "modal", "pid"]:
            with self.subTest(fault=fault):
                if fault == "name": self.nodes["/dialog"][0] = "Replacement"
                if fault == "role": self.nodes["/dialog"][1] = 102
                if fault == "modal": self.states["/dialog"] = 0
                def reply(service, path, interface, method, *args):
                    if fault == "pid" and method == "GetConnectionUnixProcessID":
                        return SimpleNamespace(unpack=lambda: (99,))
                    return original(service, path, interface, method, *args)
                with patch.object(access._connection, "call_sync", side_effect=reply):
                    with self.assertRaises(RuntimeError): access.validate_input(button)
                    with self.assertRaises(RuntimeError): button.doAction(0)
                self.assertEqual(self.actions, [])
                self.nodes["/dialog"][:2] = ["Owned chooser", 103]
                self.states["/dialog"] = (1 << 16) | (1 << 25)
    def test_false_action_results_and_incorrect_text_are_preserved(self):
        original = self.reply
        def negative(service, path, interface, method, *args):
            text, actions = self.text, list(self.actions)
            result = original(service, path, interface, method, *args)
            if method in ["DoAction", "SetTextContents"]:
                self.text, self.actions = text, actions
                return SimpleNamespace(unpack=lambda: (False,))
            if method == "GetText": return SimpleNamespace(unpack=lambda: ("",))
            return result
        with patch.object(access._connection, "call_sync", side_effect=negative):
            button = self.lookup("Select", "push button")
            self.assertIsNotNone(button)
            self.assertFalse(button.queryAction().doAction(0))
            self.assertEqual(self.actions, [])
            entry = self.lookup()
            self.assertFalse(entry.queryEditableText().setTextContents("日本語"))
            observations = []
            with self.assertRaises(AssertionError):
                access.assert_text(entry, "日本語", observations, "bad native text")
            self.assertEqual(observations[-1]["actual"], "")

    def test_malformed_current_wire_replies_never_certify_a_cached_candidate(self):
        self.delay = 0
        self.exported.update(self.nodes)
        original = self.reply
        for fault in ["properties", "name", "parent", "role", "state", "root", "foreign-root", "envelope"]:
            with self.subTest(fault=fault):
                def reply(service, path, interface, method, *args):
                    result = original(service, path, interface, method, *args)
                    if path == "/entry":
                        if method == "GetAll":
                            if fault == "properties": return SimpleNamespace(unpack=lambda: (None,))
                            if fault == "envelope": return SimpleNamespace(unpack=lambda: ())
                            if fault in ["name", "parent"]:
                                value = result.unpack()[0]
                                value["Name" if fault == "name" else "Parent"] = None
                                return SimpleNamespace(unpack=lambda: (value,))
                        if fault == "role" and method == "GetRole": return SimpleNamespace(unpack=lambda: ("text",))
                        if fault == "state" and method == "GetState": return SimpleNamespace(unpack=lambda: (None,))
                    if path == "/root" and method == "GetChildren" and fault in ["root", "foreign-root"]:
                        return SimpleNamespace(unpack=lambda: (None if fault == "root" else [(":1.99", "/frame")],))
                    return result
                errors, observations = [], []
                with patch.object(access._connection, "call_sync", side_effect=reply):
                    found = self.lookup(errors=errors, trace=SimpleNamespace(tree=observations.append))
                self.assertIsNone(found)
                self.assertTrue(errors)
                self.assertNotEqual(observations[-1]["status"], "found")
                self.assertEqual(self.bus.active, 0)
                self.assertLessEqual(self.bus.peak, 32)
                self.assertEqual(self.bus.context.depth, 0)

    def test_hung_and_late_discovery_validation_freezes_evidence_and_rechecks_focus(self):
        self.delay = 0
        self.exported.update(self.nodes)
        for late in [False, True]:
            with self.subTest(late=late):
                self.bus.ignore_limits = late
                self.bus.drop = lambda path, method: not late and path == "/entry" and method == "GetState"
                self.bus.latency = lambda path, method: 0.95 if late and path == "/entry" and method == "GetState" else 0.01
                observations = []
                before = self.now
                found = self.lookup(trace=SimpleNamespace(tree=observations.append))
                self.assertIsNone(found)
                self.assertLess(self.now - before, 3)
                saved = json.dumps(observations)
                self.bus.ignore_limits = False
                self.bus.drop = lambda path, method: False
                self.bus.latency = lambda path, method: 0.03
                self.states["/entry"] = 1 << 12
                node = access.focused(Accessible(self.app), "Service name", "text", 12, pid=42)
                self.assertIsNotNone(node)
                self.states["/entry"] = 0
                self.assertIsNone(access.focused(Accessible(self.app), "Service name", "text", 12, pid=42))
                self.assertEqual(json.dumps(observations), saved)
                self.assertEqual(self.bus.active, 0)
                self.assertEqual(self.bus.finished, len(self.bus.started))
                self.assertEqual(self.bus.context.depth, 0)

    def test_failed_discovery_cleanup_cannot_return_a_found_target_or_keep_context_pushed(self):
        self.delay = 0
        self.bus.latency = lambda path, method: 0.04 if path == "/button" else 0
        self.bus.cancel_delay = 0.02
        original = self.bus.cancellable
        for cancel_first in [True, False]:
            with self.subTest(cancellation_queued_before_error=cancel_first):
                self.exported = {"/root"}
                first = len(self.bus.cancellables) + 1
                def cancellable():
                    token = original()
                    # Let current validation succeed, then fail speculative
                    # discovery cancellation with a sibling callback outstanding.
                    if len(self.bus.cancellables) != first: return token
                    cancel = token.cancel
                    def fail():
                        if cancel_first: cancel()
                        raise RuntimeError("cleanup failed")
                    token.cancel = fail
                    return token
                observations = []
                before = self.now
                with patch.object(access.Gio.Cancellable, "new", side_effect=cancellable):
                    self.assertIsNone(self.lookup(trace=SimpleNamespace(tree=observations.append)))
                self.assertIn("cleanup failed", str(observations[-1]["errors"]))
                cleanup = observations[-1]["gio_cleanup"][-1]
                self.assertIn("cleanup failed", cleanup["cancel_error"])
                self.assertEqual(cleanup["outstanding_after_drain"], 0)
                self.assertNotEqual(observations[-1]["status"], "found")
                self.assertEqual(self.actions, [])
                self.assertAlmostEqual(self.now - before, 0.02 if cancel_first else 0.04)
                # Check production cleanup before dispatching anything in tests.
                self.assertEqual(self.bus.active, 0)
                self.assertEqual(self.bus.finished, len(self.bus.started))
                self.assertEqual(self.bus.context.depth, 0)

    def test_repeated_lookups_share_admission_until_delayed_cancellations_are_finished(self):
        self.delay = 0
        self.exported.update(self.nodes)
        self.bus.drop = lambda path, method: True
        self.bus.cancel_delay = 100
        observations = []
        for _ in range(12):
            before = self.now
            self.assertIsNone(self.lookup(trace=SimpleNamespace(tree=observations.append)))
            self.assertLessEqual(self.now - before, 8.100001)
            self.assertEqual(self.bus.context.depth, 0)
            self.assertLessEqual(self.bus.active, 32, "undelivered cancellations still occupy shared capacity")
            self.assertEqual(self.bus.finished, 0, "production cleanup cannot consume undelivered results")
        self.assertEqual(self.bus.active, 32)
        self.assertEqual(len(self.bus.started), 32)
        self.assertIn("outstanding operation limit", str(observations[-1]["errors"]))
        issued = len(self.calls)
        self.assertIsNone(self.lookup())
        self.assertEqual(len(self.calls), issued, "synchronous wire queries must also respect occupied capacity")
        frozen = json.dumps(observations)
        # Only after checking production cleanup, deliver the old cancellations.
        # They must release capacity through call_finish without changing proof.
        while any(not source.destroyed for _, _, source, _ in self.bus.context.events):
            self.bus.context.iteration(True)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(self.bus.finished, 32)
        self.assertEqual(json.dumps(observations), frozen)
        self.bus.drop = lambda path, method: False
        self.bus.latency = lambda path, method: 0.01
        self.assertIsNotNone(self.lookup())
        # A full snapshot window must be reusable too, with no leaked admission.
        entry = access.wire_node(self.ref("/entry"), self.app, self.app)
        calls = [(index, entry, "org.a11y.atspi.Accessible", "GetRole", None, "(u)") for index in range(40)]
        self.assertEqual(access.snapshot_calls(calls), dict.fromkeys(range(40), 105))
        self.assertEqual(self.bus.peak, 32)
        self.assertEqual(self.bus.active, 0)
        self.assertEqual(self.bus.finished, len(self.bus.started))

    def test_validation_checks_root_attachment_after_current_ancestry(self):
        self.delay = 0
        self.exported.update(self.nodes)
        original = self.reply
        def reply(service, path, interface, method, *args):
            if path == "/box" and method == "Get": self.nodes["/root"][3] = []
            return original(service, path, interface, method, *args)
        with patch.object(access._connection, "call_sync", side_effect=reply):
            self.assertIsNone(self.lookup())
        self.assertEqual(self.actions, [])

    def test_early_stop_cleanup_cannot_return_a_result_after_the_absolute_deadline(self):
        self.delay = 0
        self.exported = {"/root"}
        self.bus.latency = lambda path, method: 0.2 if path == "/button" else 0
        self.bus.cancel_delay = 0.1
        with patch.object(access, "cache_items", return_value=self.rows()), access.budget(0.05):
            self.assertIsNone(self.lookup())
        self.assertLessEqual(self.now, 0.15)
        self.assertEqual(self.bus.active, 0)

    def test_wire_indexed_fallback_is_lazy_and_candidate_order_ignores_reply_order(self):
        self.delay = 0.01
        self.exported = {"/root"}
        self.nodes["/box"][3] = ["/entry"] + ["/sibling" + str(i) for i in range(300)]
        for path in self.nodes["/box"][3][1:]: self.nodes[path] = ["Service name", 105, "/box", []]
        original = self.reply
        def reply(service, path, interface, method, *args):
            if path == "/box" and method == "GetChildren": raise RuntimeError("UnknownMethod")
            return original(service, path, interface, method, *args)
        with patch.object(access, "cache_items", return_value=self.rows()), \
             patch.object(access._connection, "call_sync", side_effect=reply):
            found = self.lookup()
        self.assertEqual(access.reference(found), self.ref("/entry"))
        self.assertEqual(sum(path == "/box" and method == "GetChildAtIndex" for path, _, method, _ in self.calls), 1)
        self.assertFalse(any(path.startswith("/sibling") for _, path, _, _ in self.bus.started))
        # Supported wide tree: later matches finish first, but cannot displace
        # child zero. A speculative sibling can also fail without hiding it.
        self.bus.latency = lambda path, method: 0.3 if path == "/entry" else 0.01
        self.calls.clear()
        with patch.object(access, "cache_items", return_value=self.rows()[:1]):
            found = self.lookup()
        self.assertEqual(access.reference(found), self.ref("/entry"))
        self.assertLessEqual(self.bus.peak, 32)
        self.assertEqual(self.bus.active, 0)

    def test_many_malformed_modal_nodes_do_not_accumulate_unconsumed_role_requests(self):
        self.delay = 0.001
        self.nodes["/root"][3].append("/dialog")
        bad = ["/bad" + str(i) for i in range(40)]
        self.nodes["/dialog"] = ["Owned chooser", 103, "/root", bad + ["/select"]]
        self.nodes["/select"] = ["Select", 104, "/dialog", []]
        for path in bad: self.nodes[path] = ["", 101, "/dialog", []]
        self.states["/dialog"] = (1 << 16) | (1 << 25)
        self.exported = {"/root"}
        original = self.reply
        def reply(service, path, interface, method, *args):
            if path in bad and method == "GetAll": return SimpleNamespace(unpack=lambda: (None,))
            return original(service, path, interface, method, *args)
        self.bus.drop = lambda path, method: path in bad and method == "GetRole"
        with patch.object(access, "cache_items", return_value=self.rows()), \
             patch.object(access._connection, "call_sync", side_effect=reply):
            dialog = self.lookup("Owned chooser", "dialog")
            button = self.lookup("Select", "push button", within=(dialog, "Owned chooser", "dialog"))
        self.assertIsNotNone(button)
        self.assertEqual(access.reference(button), self.ref("/select"))
        self.assertFalse(any(path in bad and method == "GetRole" for _, path, method, _ in self.bus.started))
        self.assertLessEqual(self.bus.peak, 32)
        self.assertEqual(self.bus.active, 0)

    def test_connection_failure_after_ownership_keeps_the_native_fallback(self):
        entry = Accessible(name="Service name", role="text")
        entry.path, entry.app = "/entry", self.app.app
        self.app.children, self.app.childCount = (entry,), 1
        self.app.getChildAtIndex = lambda index: entry
        with patch.object(access, "process_id", return_value=42), \
             patch.object(access, "_connection", None), \
             patch.object(access, "connect_bus", side_effect=RuntimeError("connection unavailable")):
            found = self.lookup()
        self.assertIs(found, entry)


if __name__ == "__main__":
    unittest.main()
