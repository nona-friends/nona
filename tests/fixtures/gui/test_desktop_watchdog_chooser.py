"""Original Wayland watchdog/chooser ordering, without a display or native run."""
import json
import hashlib
from pathlib import Path
import tempfile
import textwrap
from types import SimpleNamespace
import unittest

import desktop
import desktop_lifecycle as lifecycle


class WatchdogChooser(unittest.TestCase):
    def events(self):
        # Run 46756984946, job 143035368869, original artifact 15547217824.
        path = Path(__file__).with_name("desktop-watchdog-chooser.jsonl")
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(),
                         "c42bb4762faf0f0e5f41b361c6be02fb84912241f781565c95f781682e5ae255")
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]

    def test_first_selection_failure_preserves_result_and_expected_selection_passes(self):
        result = next(e for e in self.events() if e["seq"] == 184)
        with self.assertRaises(lifecycle.FirstChooserSelectionFailure) as failure:
            lifecycle.require_first_selected_folder(result, Path("/expected"))
        self.assertEqual(failure.exception.result, result)
        result["folder"] = "/wrong"
        self.assertIsNone(failure.exception.result["folder"])
        with self.assertRaises(lifecycle.FirstChooserSelectionFailure):
            lifecycle.require_first_selected_folder(result, Path("/expected"))
        result["folder"] = str(Path("/expected"))
        lifecycle.require_first_selected_folder(result, Path("/expected"))

    def selection_failure(self, events, destination):
        # Exercise the actual driver phase, including its independent result
        # assertion after both result/progress observations and physical Select.
        source = Path(desktop.__file__).read_text(encoding="utf-8")
        phase = source[source.index("                for request in range(1, 5):"):
                       source.index("                    if request == 2 and args.live_scale:")]
        actions, waits = [], []
        def seen(kind, **values):
            return any(e["type"] == kind and all(e.get(k) == v for k, v in values.items()) for e in events)
        def observe(check, description):
            waits.append(description)
            self.assertTrue(check(), description)
        with self.assertRaises(AssertionError) as failure:
            exec(textwrap.dedent(phase), dict(
                lifecycle=lifecycle, destination=destination, events=lambda: events,
                click=lambda name, *, chooser_request: actions.append((name, chooser_request)),
                action=lambda name: actions.append(name),
                observe=observe, seen=seen))
        self.assertEqual(actions, [("Choose folder", 1), "Select"])
        self.assertEqual(waits, ["chooser request 1", "modal timer/Promise/stdout progress 1",
                                 "chooser result 1", "progress after chooser 1"])
        return failure.exception

    def record(self, root, events, error, *, status=None, confirmed=True, backend="wayland", scale=1,
               live=True, stress=True, build="production", fault=None):
        binary = root / "desktop"
        binary.write_bytes(b"production forced ELF fixture")
        binary.with_name("compiler.json").write_text(json.dumps(dict(target="linux-x64", gcStress=stress,
            images=dict(desktop=dict(sha256=lifecycle.sha256(binary), build="production", allocation_fault=None)))))
        destination = root / "canonical"
        destination.mkdir()
        (destination / "image.json").write_text(json.dumps(dict(
            sha256=lifecycle.sha256(binary), build=build, allocation_fault=fault,
            mode="forced-canonical", deadlines_seconds=dict(action=8, ready=60, application=180, outer=255))))
        (destination / "FAIL.txt").write_text(repr(error))
        lifecycle.record_deadline(destination, binary, error, events,
            dict(waiting="progress after chooser 1"), SimpleNamespace(pid=5177, poll=lambda: status),
            backend=backend, scale=scale, live_scale=live)
        lifecycle.confirm_driver_cleanup(destination, error)
        if confirmed: lifecycle.confirm_deadline(destination)
        return destination, binary

    def canonical_events(self):
        # Synthetic new-contract replay. Never edit the original hosted JSONL.
        events = self.events()
        events[0].update(lifecycleBudgetMs=180000, lifecycleMode="forced-canonical")
        for event in events:
            if event["seq"] >= 182:
                event["time"] += 100000
                if "lifecycleDisarmedAtMs" in event: event["lifecycleDisarmedAtMs"] += 100000
        return events

    def test_original_80_second_recording_cannot_admit_a_new_contract_diagnostic(self):
        with tempfile.TemporaryDirectory() as directory:
            events = self.events()
            destination, binary = self.record(Path(directory), events, lifecycle.FirstChooserSelectionFailure(events[183]))
            self.assertFalse((destination / "APPLICATION-DEADLINE.json").exists())
            self.assertFalse(lifecycle.eligible(destination, binary, "wayland", 1, True))

    def test_new_contract_first_selection_null_after_owned_watchdog_and_disposal_admits_only_diagnostic(self):
        events = self.canonical_events()
        for status in [None, 91]:
            with self.subTest(status=status), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                error = self.selection_failure(events, root / "canonical")
                destination, binary = self.record(root, events, error, status=status, confirmed=False)
                path = destination / "APPLICATION-DEADLINE.json"
                self.assertTrue(path.exists(), "owned watchdog-interrupted first selection needs explicit admission")
                self.assertIsInstance(error, lifecycle.FirstChooserSelectionFailure)
                proof = json.loads(path.read_text())["watchdog_interrupted_chooser"]
                self.assertEqual(proof, dict(pid=5177, session=1, request=1,
                    open_seq=172, watchdog_seq=182, disposal_seq=183, result_seq=184))
                self.assertFalse(lifecycle.eligible(destination, binary, "wayland", 1, True))
                lifecycle.confirm_deadline(destination)
                self.assertTrue(lifecycle.eligible(destination, binary, "wayland", 1, True))
                self.assertEqual((destination / "FAIL.txt").read_text(), repr(error))
                self.assertFalse((destination / "PASS.json").exists())

    def test_watchdog_does_not_excuse_other_results_ownership_order_or_assertions(self):
        defects = ["wrong-folder", "missing-folder", "result-before-watchdog", "disposal-before-watchdog",
                   "missing-open", "missing-watchdog", "missing-disposal", "foreign-pid", "foreign-session",
                   "foreign-open-session", "foreign-disposal-session", "foreign-watchdog-session",
                   "different-request", "different-open-request", "duplicate-result", "changed-result",
                   "unordered", "normal-cancel", "closed-parent", "other-request-open", "unrelated",
                   "same-message-assertion", "status-zero", "status-other", "not-ready", "wrong-scale",
                   "wrong-backend", "ordinary", "instrumented", "allocation-fault", "unconfirmed",
                   "early-watchdog", "diagnostic-ready", "no-state", "unmapped", "unpresented"]
        for defect in defects:
            with self.subTest(defect=defect), tempfile.TemporaryDirectory() as directory:
                events = self.canonical_events()
                result = next(e for e in events if e["seq"] == 184)
                options = {}
                if defect == "wrong-folder": result["folder"] = "/wrong/non-null"
                if defect == "missing-folder": result.pop("folder")
                if defect == "foreign-pid": result["pid"] = 9999
                if defect == "foreign-session": result["session"] = 2
                for kind, seq in [("open", 172), ("watchdog", 182), ("disposal", 183)]:
                    if defect == "foreign-" + kind + "-session": events[seq-1]["session"] = 2
                if defect == "different-request": result["request"] = 2
                if defect == "different-open-request": events[171]["request"] = 2
                if defect == "result-before-watchdog": events.insert(181, events.pop(183))
                if defect == "disposal-before-watchdog": events[181], events[182] = events[182], events[181]
                for kind, event_type in [("open", "chooser-open"), ("watchdog", "deadline"), ("disposal", "dispose-pending")]:
                    if defect == "missing-" + kind or (defect == "normal-cancel" and kind in ["watchdog", "disposal"]):
                        events = [e for e in events if e["type"] != event_type]
                if defect == "not-ready": events = [e for e in events if e["type"] != "ready"]
                if defect == "early-watchdog": events[181]["time"] = events[0]["lifecycleArmedAtMs"]+179999
                if defect == "diagnostic-ready": events[0]["lifecycleBudgetMs"] = 240000
                if defect == "no-state": events = [e for e in events if e["type"] != "state"]
                if defect in ["unmapped", "unpresented"]:
                    for e in events:
                        if e["type"] == "surface": e["mapped" if defect == "unmapped" else "complete"] = False
                if defect == "duplicate-result": events.append(dict(result))
                if defect in ["closed-parent", "other-request-open"]:
                    events.insert(180, dict(events[180], type="close" if defect == "closed-parent" else "chooser-open", request=2))
                for seq, event in enumerate(events, 1): event["seq"] = seq
                if defect == "unordered": events[181], events[182] = events[182], events[181]
                error = lifecycle.FirstChooserSelectionFailure(result)
                if defect == "changed-result": error.result["time"] += 1
                if defect == "unrelated": error = AssertionError("unrelated assertion")
                if defect == "same-message-assertion": error = AssertionError(result)
                if defect == "status-zero": options["status"] = 0
                if defect == "status-other": options["status"] = 17
                if defect == "wrong-scale": options.update(scale=2, live=False)
                if defect == "wrong-backend": options.update(backend="x11", live=False)
                if defect == "ordinary": options["stress"] = False
                if defect == "instrumented": options["build"] = "service-diagnostic"
                if defect == "allocation-fault": options["fault"] = "input-move"
                if defect == "unconfirmed": options["confirmed"] = False
                destination, binary = self.record(Path(directory), events, error, **options)
                self.assertFalse(lifecycle.eligible(destination, binary, "wayland", 1, True))
                if defect != "unconfirmed": self.assertFalse((destination / "APPLICATION-DEADLINE.json").exists())


if __name__ == "__main__": unittest.main()
