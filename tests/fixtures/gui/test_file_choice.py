import copy
import unittest
from unittest.mock import patch
import file_choice
from file_choice_receipts import SCENARIOS, validate


class FilterInput(unittest.TestCase):
    def test_navigation_waits_for_popup_and_selection_is_observed(self):
        for wanted in ["Models", "Text MIME"]:
            calls, now = [], [0.0]
            root, combo = object(), object()
            scope = (object(), "chooser", "dialog")
            def find(tree, name, role=None, **kwargs):
                self.assertIs(tree, root)
                self.assertEqual(kwargs["pid"], 42)
                self.assertEqual(kwargs["within"], scope)
                if role == "combo box" and name == "Images": return combo
                if role is None:
                    self.assertEqual(kwargs["required_state"], 99)
                    return object() if now[0] >= 0.1 else None
                if role == "combo box" and name == wanted:
                    return combo if now[0] >= 0.2 and calls[-1] == "Return" else None
                return None
            def key(name):
                self.assertGreaterEqual(now[0], 0.1, "navigation raced popup mapping")
                calls.append(name)
            def click(label, node):
                self.assertEqual(label, "Images")
                self.assertIs(node, combo)
                calls.append("click")
            with patch.object(file_choice, "find", find), \
                 patch.object(file_choice.time, "monotonic", lambda: now[0]), \
                 patch.object(file_choice.time, "sleep", lambda seconds: now.__setitem__(0, now[0]+seconds)):
                selected = file_choice.select_chooser_filter(root, 42, scope, wanted, click, key, 99)
            self.assertEqual(selected, wanted)
            self.assertGreaterEqual(now[0], 0.2, "requested selection was treated as observed")
            self.assertEqual(calls, ["click", "Home", "Down", "Return"] if wanted == "Models" else ["click", "End", "Return"])

    def test_requested_filter_cannot_replace_a_missing_selection(self):
        now = [0.0]
        def find(root, name, role=None, **kwargs):
            return None if name == "Text MIME" and role == "combo box" else object()
        with patch.object(file_choice, "find", find), \
             patch.object(file_choice.time, "sleep", lambda seconds: now.__setitem__(0, now[0]+16)), \
             patch.object(file_choice.time, "monotonic", lambda: now[0]):
            with self.assertRaisesRegex(AssertionError, "selected chooser filter Text MIME"):
                file_choice.select_chooser_filter(None, 42, None, "Text MIME", lambda *args: None, lambda key: None, 99)


def receipt(scenario="matching",backend="x11",scale=1,gc=False):
    name={"matching":"match.png","unicode":"猫 café.png","switch":"model.gguf","mime":"note.txt","reopen":"match.png"}.get(scenario)
    selected="/tmp/"+name if name else None
    events=[dict(type="ready",scenario=scenario,surface=dict(backend={"x11":"GdkX11Display","wayland":"GdkWaylandDisplay"}[backend],scaleFactor=scale,session=1))]
    for request in range(1,3 if scenario=="reopen" else 2):
        events += [dict(type="invoked",request=request),dict(type="progress",request=request,timer=True,promise=True,io=True)]
        if scenario=="reopen" and request==1:
            events += [dict(type="owner-reopening", request=1),
                       dict(type="reopened", surface=dict(session=2, mapped=True))]
        action={"detached":"invoker-detached","cancel-request":"cancel-request","owner-close":"owner-close","owner-dispose":"owner-dispose"}.get(scenario)
        if action: events += [dict(type=action)]
        if action == "owner-close": events[-1]["source"] = "application"
        events += [dict(type="result",request=request,path=None if scenario=="reopen" and request==1 else selected)]
    events += [dict(type="done")]
    visible,hidden=[],[]
    if scenario in ["matching","unicode","switch","mime"]:
        visible.append(["match.png","猫 café.png"]);hidden.append(["model.gguf","note.txt"])
    if scenario in ["switch","mime"]:
        visible.append(["model.gguf"] if scenario=="switch" else ["model.gguf","note.txt"]);hidden.append(["match.png","猫 café.png"])
    return dict(scenario=scenario,backend=backend,scale=scale,expected_gc=gc,compiler=dict(commit="abc",sha256="def",gcStress=gc),commit="abc",binary_sha256="def",
                pid=42,exit_code=0,expected_path=selected,visible=visible,hidden=hidden,filter_switch={"switch":"Models","mime":"Text MIME"}.get(scenario),
                restored_focus=None if scenario in ["detached","owner-close","owner-dispose"] else "Choose file",
                absence=[dict(name=name,status="target-absent",errors=[],owned_pid=42) for group in hidden for name in group],
                fallback_focus=dict(name="Background",pid=42,focused=False) if scenario=="detached" else None,
                events=[dict(e,pid=42,seq=i+1) for i,e in enumerate(events)])


class FileChoiceReceipts(unittest.TestCase):
    def test_pending_owner_close_requires_application_close_after_progress(self):
        for source in [None, "compositor"]:
            changed = receipt("owner-close")
            next(e for e in changed["events"] if e["type"] == "owner-close")["source"] = source
            with self.assertRaisesRegex(AssertionError, "application close"): validate(changed)
        changed = receipt("owner-close")
        next(e for e in changed["events"] if e["type"] == "owner-close")["seq"] = 2.5
        changed["events"].sort(key=lambda e: e["seq"])
        with self.assertRaisesRegex(AssertionError, "application close"): validate(changed)

    def test_reject_wrong_compiler_gc_row(self):
        for gc in [False,True]:
            changed=receipt(gc=gc);changed["compiler"]["gcStress"]=not gc
            with self.assertRaisesRegex(AssertionError,"GC row mismatch"): validate(changed)

    def test_require_lifecycle_actions_before_completion(self):
        for scenario,action in [("detached","invoker-detached"),("cancel-request","cancel-request"),("owner-close","owner-close"),("owner-dispose","owner-dispose")]:
            changed=receipt(scenario);changed["events"]=[e for e in changed["events"] if e["type"]!=action]
            with self.assertRaisesRegex(AssertionError,"lifecycle action"): validate(changed)
        changed=receipt("reopen");next(e for e in changed["events"] if e["type"]=="reopened")["seq"]=7.5
        changed["events"].sort(key=lambda e:e["seq"])
        with self.assertRaisesRegex(AssertionError,"stale session"): validate(changed)

    def test_close_cancellation_can_arrive_before_or_after_the_new_frame(self):
        changed = receipt("reopen")
        first_result = next(e for e in changed["events"] if e["type"] == "result")
        first_result["seq"] = 4.5
        changed["events"].sort(key=lambda e:e["seq"])
        validate(changed)
        first_result["seq"] = 3.5
        changed["events"].sort(key=lambda e:e["seq"])
        with self.assertRaisesRegex(AssertionError, "stale session"):
            validate(changed)

    def test_negative_observation_must_complete_without_accessibility_errors(self):
        for status in ["deadline-exhausted","accessibility-query-error","owned-tree-empty"]:
            changed=receipt();changed["absence"]=[dict(name="model.gguf",status=status,errors=[],owned_pid=42),dict(name="note.txt",status="target-absent",errors=[],owned_pid=42)]
            with self.assertRaisesRegex(AssertionError,"absence observation"): validate(changed)
        changed=receipt("detached");changed["fallback_focus"]=dict(name="Background",pid=42,focused=True)
        with self.assertRaisesRegex(AssertionError,"fallback focus"): validate(changed)

    def test_every_scenario_backend_scale_and_gc_mode(self):
        for backend in ["x11","wayland"]:
            for scale in [1,2]:
                for gc in [False,True]:
                    for scenario in SCENARIOS: validate(receipt(scenario,backend,scale,gc))

    def test_reject_wrong_revision_backend_scale_path_focus_or_exit(self):
        for field,value in [("commit","other"),("backend","wayland"),("scale",2),("expected_path","/other"),("restored_focus","Background"),("exit_code",1),("pid",99)]:
            changed=receipt();changed[field]=value
            with self.assertRaises(AssertionError): validate(changed)

    def test_filter_observations_and_switch_are_required(self):
        for scenario in ["matching","switch","mime"]:
            original=receipt(scenario)
            for field in ["visible","hidden"]:
                changed=copy.deepcopy(original);changed[field][0]=[]
                with self.assertRaises(AssertionError): validate(changed)
        changed=receipt("switch");changed["visible"][1]=["match.png"]
        with self.assertRaises(AssertionError): validate(changed)

    def test_reject_repeat_results_stale_paths_and_false_progress(self):
        changed=receipt("reopen");next(e for e in changed["events"] if e["type"]=="result")["path"]="/stale"
        with self.assertRaisesRegex(AssertionError,"stale session"): validate(changed)
        for field in ["timer","promise","io"]:
            changed=receipt();next(e for e in changed["events"] if e["type"]=="progress")[field]=False
            with self.assertRaisesRegex(AssertionError,"background progress"): validate(changed)
        changed=receipt();changed["events"].insert(-1,dict(type="result",request=1,path="/tmp/match.png",seq=4.5,pid=42))
        with self.assertRaisesRegex(AssertionError,"completion count"): validate(changed)
