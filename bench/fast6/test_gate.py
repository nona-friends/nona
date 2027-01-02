import itertools
import json
import os
import re
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import compare


POINTS = {"100": "remap", "200": "clip", "300": "word",
          "400": "double", "500": "scalar", "600": "fallback", "700": "boxed"}


def trace_output():
    addresses = {event: pc for pc, event in POINTS.items()}
    return "".join(f"NONA_PC={addresses[event]}\n"
                   for _, events in compare.PROBE_CALLS for event in events)


SUITE_POINTS = {str(i): event for i, event in enumerate(sorted({
    event for name in compare.CASES for event in compare.required_events(name)
}), 1000)}
SUITE_POINTS.update({"999": "multiply.13.packedGuard", "998": "multiply.13.packedRegister",
                     "997": "multiply.13.packedLayout", "996": "multiply.13.packedMiss",
                     "995": "multiply.14.packedWiden", "994": "insertion.18.fallback"})


def compile_stub(cmd, **kwargs):
    if cmd[0] == "gdb":
        if cmd[-1] in compare.CASES:
            events = compare.required_events(cmd[-1])
            counts = compare.expected_counts(cmd[-1])
            output = "".join(f"NONA_PC={pc}\n" for pc, event in SUITE_POINTS.items()
                             if event in events and event not in counts)
            for pc, event in SUITE_POINTS.items():
                if event in counts:
                    total = counts[event]
                    if event.endswith(".decision"):
                        total = f"{total[0]}:{total[1]}"
                    output += f"NONA_COUNT={pc}:{total}\n"
            return subprocess.CompletedProcess(cmd, 0, output.encode(), b"")
        return subprocess.CompletedProcess(cmd, 0, trace_output().encode(), b"")
    if cmd[0] == "node" and cmd[1] == str(compare.EVIDENCE):
        target = Path(cmd[3])
        target.with_suffix(".asm").write_bytes(b"listing")
        target.with_suffix(".ir.json").write_bytes(b"[]")
        evidence = dict(sha256=compare.sha256(target), sites=[dict(guards=1, packed=1)])
        evidence["breakpoints"] = POINTS if "--probe" in cmd else SUITE_POINTS
        target.with_suffix(".map.json").write_bytes(b"{}")
        return subprocess.CompletedProcess(cmd, 0, json.dumps(evidence).encode())
    if "-o" in cmd:
        Path(cmd[cmd.index("-o")+1]).write_bytes(b"binary")
    return subprocess.CompletedProcess(cmd, 0, b"probe output")


def fixture(name="sieve", rust=2000000, cpp=2000000, nona=3000000):
    group = next(g for g, cases in compare.GROUPS.items() if name in cases)
    ns = dict(zip(compare.ENGINES, (rust, cpp, nona)))
    count = {"quick": 3, "merge": 3, "radix": 3, "search": 3, "fft": 18}.get(name, 2)
    output = "1 " * count

    def sample(engine, index):
        return dict(id=f"{name}/{index}/{engine}", engine=engine, ns=ns.get(engine, 1),
                    output=output, stderr="", status="ok", returncode=0)

    return dict(group=group, name=name, status="complete", oracle=sample("Node", 0), runs=[
        [sample(e, i) for e in order] for i, order in enumerate(compare.SCHEDULE)
    ])


class Gate(unittest.TestCase):
    def test_counter_script_is_independent_of_expected_totals(self):
        points = {"100": "demo.decision", "200": "demo.register", "300": "demo.entry"}
        script = compare.trace_script(points, {"demo.decision": [0, 0], "demo.register": 0})
        self.assertEqual(script, compare.trace_script(
            points, {"demo.decision": [100, 42], "demo.register": 142}))
        self.assertEqual(script.count("condition $bpnum "), 2)
        self.assertIn("tbreak *0x12c", script)

    @unittest.skipUnless(compare.sys.platform == "linux" and
                         compare.platform.machine() == "x86_64", "Linux x64 GDB fixture")
    def test_native_counter_conditions_observe_every_hit(self):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            binary = out / "probe"
            source = """
.text
.global _start, decision, iteration, done
_start:
    mov $257, %ecx
    xor %r10d, %r10d
decision:
    test %r10, %r10
iteration:
    xor $1, %r10d
    dec %ecx
    jnz decision
done:
    xor %edi, %edi
    mov $60, %eax
    syscall
"""
            subprocess.run(["as", "-o", str(out / "probe.o"), "-"],
                           input=source, text=True, check=True)
            subprocess.run(["ld", "-o", str(binary), str(out / "probe.o")], check=True)
            symbols = subprocess.check_output(["nm", str(binary)], text=True)
            pcs = {name: str(int(pc, 16)) for pc, _, name in
                   (line.split() for line in symbols.splitlines())}
            points = {pcs["decision"]: "demo.decision", pcs["iteration"]: "demo.register",
                      pcs["done"]: "demo.entry"}
            script = compare.trace_script(points, {"demo.decision": [0, 0], "demo.register": 0})
            (out / "probe.gdb.txt").write_text(script)
            run = subprocess.run(compare.trace_command(out), text=True, capture_output=True,
                                 timeout=compare.TIMEOUT, check=True)
            self.assertEqual([line for line in run.stdout.splitlines() if line.startswith("NONA_")],
                             [f"NONA_PC={pcs['done']}", f"NONA_COUNT={pcs['decision']}:128:129",
                              f"NONA_COUNT={pcs['iteration']}:257"])

    def test_research_kernels_survive_native_loop_versioning(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            cpp = Path(folder) / "first.cpp"
            subprocess.run(["node", str(compare.ROOT / "compiler.mjs"),
                            str(compare.ROOT / "first/suite.js"), str(cpp)],
                           check=True, timeout=compare.TIMEOUT)
            trace = json.loads(cpp.with_suffix(".cpp.json").read_text())["trace"]
            features = {spec["name"]: spec["features"] for spec in trace}
            for fn, feature in (("multiply", "Nona IR rowProducts"),
                                ("multiplyReal", "4-way ordered float reduction"),
                                ("floyd", "Nona IR minPlus"),
                                ("floydReal", "float min plus"),
                                ("levenshtein", "Nona IR editRows"),
                                ("fft", "Nona IR butterflies")):
                with self.subTest(fn=fn):
                    self.assertIn(feature, features[fn])

    def test_boundary_and_one_faster_reference(self):
        for kw, expected in [({}, True), (dict(nona=3000001), False),
                             (dict(rust=1999999), False), (dict(cpp=1999999), False)]:
            self.assertEqual(compare.assess(fixture(**kw))[1], expected)

    def test_median_ignores_warmup_but_keeps_half_nanosecond(self):
        for engine in compare.ENGINES:
            row = fixture()
            row["runs"][0][2]["ns"] = 5000000
            self.assertTrue(compare.assess(row)[1])
            delta = 1 if engine == "Nona" else -1
            for batch in row["runs"][1:7]:
                next(s for s in batch if s["engine"] == engine)["ns"] += delta
            twice, passed = compare.assess(row)
            self.assertEqual(twice[engine], (6000000 if engine == "Nona" else 4000000) + delta)
            self.assertFalse(passed)

    def test_manifest_and_dispatch(self):
        self.assertEqual([len(g) for g in compare.GROUPS.values()], [11, 11, 28])
        self.assertEqual(len(set(compare.CASES)), 50)
        self.assertEqual(compare.ORDERS, list(itertools.permutations(compare.ENGINES)) * 2)
        for group, names in compare.GROUPS.items():
            sizes = []
            for lang in ("js", "cpp", "rs"):
                source = (compare.ROOT / group / f"suite.{lang}").read_text(encoding="utf-8")
                if lang == "js":
                    self.assertIn("(process.argv[2])", source)
                pattern = r'"(\w+)"\s*=>' if lang == "rs" else r'(?:which|c)\s*={2,3}\s*"(\w+)"'
                self.assertEqual(set(re.findall(pattern, source)), set(names), lang)
                if group == "third":
                    cases = re.findall(r'"(\w+)"(?:\s*=>|\))\s*\{\s*(?:let|int) n\s*=\s*(\d+)', source)
                    self.assertEqual([n for n, _ in cases], names)
                    sizes.append(cases)
            if sizes:
                self.assertEqual(sizes, [sizes[0]] * 3)

    def test_missing_or_duplicate(self):
        rows = [fixture(n) for n in compare.CASES]
        self.assertTrue(compare.evaluate(rows)[0])
        rows[-1] = fixture(compare.CASES[-1], nona=3000001)
        self.assertFalse(compare.evaluate(rows)[0])
        for invalid in (rows[:-1], rows[:-1]+[rows[0]], rows+[rows[-1]]):
            with self.assertRaises(ValueError):
                compare.evaluate(invalid)
        row = fixture()
        row["runs"][7] = row["runs"][1]
        with self.assertRaises(ValueError):
            compare.assess(row)

    def test_invalid_samples_including_oracle_and_warmup(self):
        for prop, value in (("ns", 0), ("ns", True), ("ns", float("nan")), ("ns", 31*10**9),
                            ("engine", "other"), ("output", "1 2"), ("output", ""),
                            ("output", "1_0 1"), ("output", "1.0 1"), ("output", "1 1 1"),
                            ("status", "skipped"), ("status", "timeout"), ("returncode", 1),
                            ("returncode", False), ("error", "failed"), ("id", None)):
            for index in (-1, 0, 12):
                row = fixture()
                sample = row["oracle"] if index < 0 else row["runs"][index][-1]
                sample[prop] = value
                with self.subTest(prop=prop, value=value, index=index), self.assertRaises(ValueError):
                    compare.assess(row)
        for key in ("runs", "batch"):
            for delta in (-1, 1):
                row = fixture()
                items = row["runs"] if key == "runs" else row["runs"][4]
                if delta < 0:
                    items.pop()
                else:
                    items.append(items[0])
                with self.assertRaises(ValueError):
                    compare.assess(row)

    def test_fft(self):
        row = fixture("fft")
        sample = row["runs"][-1][0]
        sample["output"] = "1.000001 " * 18
        self.assertTrue(compare.assess(row)[1])
        for output in ("nan ", "inf ", "1e900 ", "1.001 "):
            sample["output"] = output * 18
            with self.assertRaises(ValueError):
                compare.assess(row)

    def test_exit_or_timeout(self):
        commands = {e: [e] for e in (*compare.ENGINES, "Node")}
        ok = subprocess.CompletedProcess("x", 0, b"1 1", b"")
        failure = subprocess.CompletedProcess("x", 86, b"1 1", b"rejected")
        timeout = subprocess.TimeoutExpired("x", 30, output=b"partial")
        for bad, exception, status in ((timeout, subprocess.TimeoutExpired, "timeout"),
                                        (failure, ValueError, "failed")):
            for successes in (0, 1, 39):
                row = {"name": "sieve"}
                with patch("compare.subprocess.run", side_effect=[ok]*successes+[bad]):
                    with self.assertRaises(exception):
                        compare.measure(row, commands)
                sample = row["runs"][-1][-1] if successes else row["oracle"]
                self.assertEqual(sample["status"], status)
                self.assertEqual(sample["output"], "partial" if bad is timeout else "1 1")

    def test_native_build_and_argv(self):
        self.assertNotIn("-fno-exceptions", compare.CPP)
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            builds = {}

            with patch.dict(os.environ, NONA_AVX2="off", NONA_REGISTER_LOOPS="off",
                            NONA_NO_INLINE="1", NODE_OPTIONS="--require=other"), \
                    patch("compare.subprocess.run", side_effect=compile_stub) as run, \
                    patch("compare.verify_native") as verify:
                commands = compare.compile_group("first", out, builds)
            for call in run.call_args_list[:2]:
                env = call.kwargs["env"]
                self.assertEqual(env["NONA_CACHE"], "0")
                self.assertFalse(set(env) & {"NONA_AVX2", "NONA_REGISTER_LOOPS",
                                             "NONA_NO_INLINE", "NODE_OPTIONS"})
            source = str(compare.ROOT / "first/suite.js")
            target = out / "first-js"
            verify.assert_called_once_with(target)
            self.assertEqual(builds["Nona"]["command"], [
                "node", str(compare.CLI), "build", source, "--target", "linux-x64", "-o", str(target)])
            self.assertEqual(commands["Nona"], [str(target), source])
            self.assertEqual(commands["Node"], ["node", source])
            self.assertEqual(commands["C++"], [str(out / "first-cpp")])
            with patch("compare.subprocess.run", side_effect=subprocess.TimeoutExpired("node", 180)):
                with self.assertRaisesRegex(RuntimeError, "Nona compilation"):
                    compare.compile_group("first", out, {})
            self.assertFalse(target.exists())

            failure = subprocess.CalledProcessError(1, ["g++-13"], stderr=b"BFS exception")
            with patch("compare.subprocess.run", side_effect=failure):
                with self.assertRaisesRegex(RuntimeError, r"C\+\+ compilation"):
                    compare.compile_group("first", out, builds,
                                          lambda source, target, log: target.write_bytes(b"native"))
            self.assertIn("BFS exception", builds["C++"]["error"])

    def test_native_image(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            path = Path(folder) / "test"
            data = bytearray(128)
            data[:7] = b"\x7fELF\x02\x01\x01"
            struct.pack_into("<HH", data, 16, 2, 62)
            struct.pack_into("<QQ", data, 24, 4096, 64)
            struct.pack_into("<HH", data, 54, 56, 1)
            struct.pack_into("<II6Q", data, 64, 1, 5, 120, 4096, 0, 8, 8, 1)
            path.write_bytes(data)
            path.chmod(0o755)
            compare.verify_native(path)
            for offset, value in ((0, 0), (18, 183), (64, 3), (64, 2), (68, 4), (96, 9)):
                invalid = data.copy()
                invalid[offset] = value
                path.write_bytes(invalid)
                with self.assertRaises(ValueError):
                    compare.verify_native(path)

    def test_real_scalar_only_build_cannot_pass_as_optimized(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            target = Path(folder) / "scalar"
            env = dict(os.environ, NONA_CACHE="0", NONA_AVX2="off")
            subprocess.run(compare.native_command(compare.PROBE, target),
                           check=True, timeout=180, env=env)
            compare.verify_native(target)
            # A matching scalar listing is insufficient. A listing from a
            # different, optimized build cannot be attached to it either.
            for setting, reason in (("off", b"missing guarded AVX2 emission"),
                                    ("auto", b"CLI image mismatch")):
                result = subprocess.run(compare.evidence_command(compare.PROBE, target),
                                        capture_output=True, timeout=180,
                                        env=dict(env, NONA_AVX2=setting))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(reason, result.stderr)

    def test_real_direct_entry_probe(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            log = {}
            native = compare.sys.platform == "linux" and compare.platform.machine() == "x86_64"
            if native:
                compare.run_probe(out, log)
            else:
                compare.build_native(compare.PROBE, out / "probe", log)
            symbols = json.loads((out / "probe.map.json").read_text())
            asm = (out / "probe.asm").read_text()
            points = log["emission"]["breakpoints"]
            for name in ("remap", "clip"):
                fn = next(s["id"] for s in log["emission"]["sites"] if s["name"] == name)
                self.assertIn(f"call {fn}.direct", asm)
                self.assertIn(f"jmp {fn}.entered", asm.split(f"{fn}.direct:\n")[1])
                self.assertNotEqual(symbols[fn], symbols[fn + ".direct"])
                self.assertEqual(points[str(symbols[fn + ".entered"])], name)

            # Exercise the suite counters on the same real ELF. The partial
            # word call completes one prefix, then a tail. Later calls fail
            # register admission and clip's mixed views fail variant selection.
            cmd = compare.evidence_command(compare.PROBE, out / "probe")[:-1]
            result = subprocess.run(cmd, check=True, capture_output=True, timeout=180,
                                    env=dict(os.environ, NONA_CACHE="0"))
            sites = json.loads(result.stdout)["breakpoints"]
            addresses = {event: pc for pc, event in sites.items()}
            counts = {"remap.5.packedWord": 2, "clip.8.packedWord": 1,
                      "clip.8.packedDouble": 1, "clip.8.packedLayout": 1}
            register = addresses["remap.5.packedRegister"]
            self.assertTrue(counts.keys() <= addresses.keys())
            if native:
                script = compare.trace_script(sites, counts)
                (out / "probe.gdb.txt").write_text(script)
                trace = subprocess.run(compare.trace_command(out), check=True,
                                       capture_output=True, text=True, timeout=compare.TIMEOUT)
                lines = trace.stdout.splitlines()
                self.assertIn(f"NONA_PC={register}", lines)
                for event, total in counts.items():
                    self.assertIn(f"NONA_COUNT={addresses[event]}:{total}", lines)

    def test_sieve_replay_rejects_boxed_bodies_after_successful_guards(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            build = {}
            compare.build_native(compare.ROOT / "first/suite.js", out / "first-js", build)
            points = build["emission"]["breakpoints"]
            symbols = json.loads((out / "first-js.map.json").read_text())
            functions = json.loads((out / "first-js.ir.json").read_text())
            registers, boxed, decisions = "", "", ""
            for fn in ("countPrimes", "sieveWide"):
                f = next(f for f in functions if f["name"] == fn)
                header = next(b for b in f["blocks"] if b["id"] == 17)
                body = f'{f["id"]}.block.{header["terminator"]["yes"]}'
                reg, box = (str(symbols[body + suffix]) for suffix in (".r", ".generic"))
                self.assertEqual(points[reg], fn + ".17.register")
                self.assertEqual(points[box], fn + ".17.boxed")
                registers += f"NONA_PC={reg}\n"
                boxed += f"NONA_PC={box}\n"
            for pc, event in points.items():
                if event in ("countPrimes.17.decision", "sieveWide.17.decision"):
                    decisions += f"NONA_COUNT={pc}:1:0\n"
            row = fixture("sieve")
            result = subprocess.CompletedProcess("gdb", 0, (registers + decisions).encode(), b"")
            with patch("compare.subprocess.run", return_value=result):
                compare.suite_trace(out, row, build)
            compare.suite_trace(out, row, build, replay=True)
            script = (out / "sieve.gdb.txt").read_text()
            for fn in ("countPrimes", "sieveWide"):
                self.assertIn(f"# {fn}.17.boxed\ntbreak ", script)
            for bodies in (boxed, registers + boxed):
                row["trace"]["stdout"] = bodies + decisions
                with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                    compare.suite_trace(out, row, build, replay=True)

    def test_real_scalar_decisions_by_header(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            build = {}
            compare.build_native(compare.ROOT / "third/suite.js", out / "third-js", build)
            sites = build["emission"]["breakpoints"]
            for site in ("insertion.10", "insertion.18", "palSubsequence.13", "endGame.24"):
                for kind in ("register", "fallback", "decision"):
                    self.assertIn(f"{site}.{kind}", sites.values())
            if compare.sys.platform == "linux" and compare.platform.machine() == "x86_64":
                for name in ("insertion", "palSubsequence"):
                    row = fixture(name)
                    compare.suite_trace(out, row, build)
                    compare.suite_trace(out, row, build, replay=True)

    def test_probe_requires_execution_even_with_matching_output_and_emission(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.verify_native"), patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            log = {}
            compare.run_probe(out, log)
            raw = trace_output()
            for bad in (
                "",
                raw.replace("NONA_PC=300\n", "NONA_PC=500\n" * 8)
                   .replace("NONA_PC=400\n", "NONA_PC=500\n" * 4),
                raw.replace("NONA_PC=300\n", "NONA_PC=500\n" * 8, 1),
                raw.replace("NONA_PC=400\n", "NONA_PC=500\n" * 4),
                raw.replace("NONA_PC=600\n", "NONA_PC=300\n", 1),
                raw.replace("NONA_PC=500\n", "", 1),
                raw + "NONA_PC=999\n",
            ):
                log["trace"]["stdout"] = bad
                with self.assertRaises(ValueError):
                    compare.check_probe(out, log)
            log["trace"].update(stdout=raw, returncode=1)
            with self.assertRaises(ValueError):
                compare.check_probe(out, log)

    def test_suite_fallback_fails_with_passing_probe_and_matching_samples(self):
        self.assertEqual(compare.SCALAR_ONLY ^ set(compare.PACKED), set(compare.CASES))
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.verify_native"), patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            compare.run_probe(out, {})
            build = {"emission": {"breakpoints": SUITE_POINTS}}
            for name, missing in [("matrix", "multiply.13.packedWiden"), ("window", "real.5.packedWiden"),
                                  ("quick", "quickItem.recordProject"), ("sieve", "sieveWide.17.register")]:
                row = fixture(name)
                self.assertTrue(compare.assess(row)[1])
                compare.suite_trace(out, row, build)
                trace = row["trace"]
                self.assertEqual(trace["command"][-3:], [
                    str(out / (row["group"] + "-js")), str(compare.ROOT / row["group"] / "suite.js"), name])
                # A successful prefix on one invocation cannot hide guard
                # rejection on the next, or packed code on a scalar-only row.
                original = trace["stdout"]
                trace["stdout"] += "NONA_PC=999\n"
                with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                    compare.suite_trace(out, row, build, replay=True)
                pc = next(pc for pc, event in SUITE_POINTS.items() if event == missing)
                trace["stdout"] = re.sub(fr"NONA_(?:PC|COUNT)={pc}(:\d+)?\n", "", original)
                with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                    compare.suite_trace(out, row, build, replay=True)

    def test_scalar_digest_cannot_mask_kernel_fallback(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            build = {"emission": {"breakpoints": SUITE_POINTS}}
            addresses = {event: pc for pc, event in SUITE_POINTS.items()}
            for name, site, admitted, rejected in (
                    ("insertion", "insertion.10", 10398, 0),
                    ("palSubsequence", "palSubsequence.13", 6398, 2),
                    ("commonSubstring", "commonSubstring.13", 5500, 0),
                    ("lev", "levenshtein.25", 4096, 0),
                    ("bag", "bag.16", 1300, 0)):
                row = fixture(name)
                compare.suite_trace(out, row, build)
                raw = row["trace"]["stdout"]
                script = (out / f"{name}.gdb.txt").read_text()
                fallback = addresses["insertion.18.fallback"]
                self.assertIn(f"tbreak *{hex(int(fallback))}\n", script)
                prefix = f"NONA_COUNT={addresses[site + '.decision']}:"
                total = f"{prefix}{admitted}:{rejected}\n"
                self.assertIn(total, raw)
                hit = f"NONA_PC={addresses[site + '.register']}\n"
                self.assertIn(hit, raw)
                if name == "insertion":
                    for kind in ("register", "boxed"):
                        pc = addresses["insertion.18." + kind]
                        self.assertIn(f"NONA_PC={pc}\n", raw)
                # Leave the other guard hits intact, including the inlined digest.
                for bad in (raw.replace(hit, ""), raw + f"NONA_PC={fallback}\n",
                            raw.replace(total, f"{prefix}0:{admitted + rejected}\n").replace(hit, ""),
                            raw.replace(total, f"{prefix}{admitted - 1}:{rejected + 1}\n"),
                            raw.replace(total, f"{prefix}{admitted}:1\n")):
                    row["trace"]["stdout"] = bad
                    with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                        compare.suite_trace(out, row, build, replay=True)

    def test_late_packed_miss_and_wrong_site(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            build = {"emission": {"breakpoints": SUITE_POINTS}}
            addresses = {event: pc for pc, event in SUITE_POINTS.items()}
            for name, event, expected in (("matrix", "multiply.13.packedWiden", 384**2),
                                          ("endGame", "endGame.15.packedLayout", 1),
                                          ("fft", "fft.28.packedStride", 393212)):
                row = fixture(name)
                compare.suite_trace(out, row, build)
                raw = row["trace"]["stdout"]
                pc = addresses[event]
                self.assertIn(f"\nbreak *{hex(int(pc))}\n", (out / f"{name}.gdb.txt").read_text())
                total = f"NONA_COUNT={pc}:{expected}\n"
                self.assertIn(total, raw)
                invalid = [raw.replace(total, f"NONA_COUNT={pc}:{n}\n")
                           for n in (expected - 1, expected + 1)]
                if name == "matrix":
                    # Even with all other sites satisfied, a later rejection
                    # or a second loop with the same variant must fail.
                    partial = raw.replace(total, f"NONA_COUNT={pc}:1\n")
                    invalid += [partial, raw + total]
                    for other in range(995, 1000):
                        invalid.extend(f"NONA_PC={other}\n" + output for output in (raw, partial))
                for output in invalid:
                    row["trace"]["stdout"] = output
                    with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                        compare.suite_trace(out, row, build, replay=True)

    def test_fft_trace_timeout_preserves_partial_evidence_without_passing(self):
        self.assertEqual(compare.trace_timeout(1300002), 900)
        self.assertEqual(compare.trace_timeout(163844), 300)
        self.assertEqual(compare.trace_timeout(10000), compare.TIMEOUT)
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            row = fixture("fft")
            build = {"emission": {"breakpoints": SUITE_POINTS}}
            error = subprocess.TimeoutExpired(["gdb", "x" * 300], 2700,
                                              output=b"partial", stderr=b"interrupted")
            with patch("compare.subprocess.run", side_effect=error) as run:
                with self.assertRaises(subprocess.TimeoutExpired):
                    compare.suite_trace(out, row, build)
            self.assertEqual(run.call_args.kwargs["timeout"], 2700)
            trace = row["trace"]
            self.assertEqual(trace["expected_stops"], 3670019)
            self.assertEqual(trace["stdout"], "partial")
            self.assertEqual(trace["stderr"], "interrupted")
            self.assertTrue(trace["timed_out"])
            self.assertNotIn("verified", trace)
            self.assertIn("2700 seconds", compare.diagnostic(error)[:240])
            with self.assertRaisesRegex(ValueError, "invalid suite trace"):
                compare.suite_trace(out, row, build, replay=True)

    def test_packed_scalar_iterations_are_exact_even_with_a_completed_prefix(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            build = {"emission": {"breakpoints": SUITE_POINTS}}
            addresses = {event: pc for pc, event in SUITE_POINTS.items()}
            for name, site, expected, width in (
                ("matrix", "multiply.13", 0, 4), ("matrix", "multiplyReal.13", 0, 4),
                ("conv", "convolution.7", 12276, 8), ("conv", "convolutionReal.7", 1020, 4),
                ("prim", "prim.23", 14, 8), ("bellmanFord", "bellmanFord.17", 14, 8),
                ("endGame", "endGame.15", 3800, 8), ("sparseMin", "sparseMin.23", 131072, 8),
                ("fft", "fft.28", 3276800, 4),
            ):
                with self.subTest(site=site):
                    row = fixture(name)
                    compare.suite_trace(out, row, build)
                    raw = row["trace"]["stdout"]
                    pc = addresses[site + ".register"]
                    total = f"NONA_COUNT={pc}:{expected}\n"
                    self.assertIn(total, raw)
                    self.assertIn(f"\nbreak *{hex(int(pc))}\n", (out / f"{name}.gdb.txt").read_text())
                    for replacement in ("", f"NONA_COUNT={pc}:{expected + width}\n",
                                        f"NONA_COUNT={pc}:{expected - 1}\n"):
                        row["trace"]["stdout"] = raw.replace(total, replacement)
                        with self.assertRaisesRegex(ValueError, "unexpected native dispatch"):
                            compare.suite_trace(out, row, build, replay=True)
                    missing = {k: v for k, v in SUITE_POINTS.items() if k != pc}
                    with self.assertRaisesRegex(ValueError, "missing or ambiguous dispatch site"):
                        compare.suite_trace(out, row, {"emission": {"breakpoints": missing}})

    def test_saved_report_rejects_substitutions(self):
        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder, \
                patch("compare.verify_native"), patch("compare.platform.platform", return_value="host"), \
                patch("compare.subprocess.check_output", return_value="revision"), \
                patch("compare.subprocess.run", side_effect=compile_stub):
            out = Path(folder)
            report = compare.initialize(out)
            report.update(rows=[fixture(n) for n in compare.CASES], finished=True)
            for file in (compare.PROBE, compare.EVIDENCE):
                report["sources"][file.name] = compare.sha256(file)
            report["probe"] = {"passed": True}
            compare.run_probe(out, report["probe"])
            for group in compare.GROUPS:
                builds = report["builds"][group] = {}
                report["commands"][group] = compare.compile_group(group, out, builds)
            for row in report["rows"]:
                compare.suite_trace(out, row, report["builds"][row["group"]]["Nona"])
            path = out / "report.json"
            with patch("compare.REPO", out):
                for file in ("dist/cli.js", "dist/src/cli.js", "dist/src/compiler.js"):
                    (out / file).parent.mkdir(parents=True, exist_ok=True)
                    (out / file).write_bytes(b"compiler")
                report["compiler"] = compare.compiler_hashes()
                compare.checkpoint(report, out)
                compare.verify_report(out, "revision")
                for target, key, value in (
                    (report, "backend", "Experimental Fast 6"),
                    (report, "commit", "different"),
                    (report["commands"]["first"], "Nona", ["node", "suite.js"]),
                    (report["builds"]["second"]["Nona"], "command", ["g++"]),
                    (report["builds"]["third"]["Nona"], "sha256", "wrong"),
                    (report["builds"]["third"]["Nona"]["emission"], "sha256", "other image"),
                    (report["builds"]["first"]["Nona"]["emission"], "sites", []),
                    (report["builds"]["second"]["Nona"]["emission"]["sites"][0], "packed", 0),
                    (report["probe"], "native", "different answer"),
                    (report["probe"], "trace", None),
                    (report["probe"]["trace"], "stdout", trace_output().replace("NONA_PC=300", "NONA_PC=500")),
                    (report["probe"]["emission"], "breakpoints", {}),
                    (report["probe"], "passed", False),
                    (report["rows"][0], "trace", None),
                    (report["rows"][4]["trace"], "stdout", ""),
                    (report["rows"][4]["trace"], "policy", "scalar-only"),
                    (report["rows"][4]["trace"], "returncode", 1),
                    (report["rows"][0], "status", "skipped"),
                ):
                    previous = target[key]
                    target[key] = value
                    path.write_text(json.dumps(report), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        compare.verify_report(out, "revision")
                    target[key] = previous
                compare.checkpoint(report, out)
                for file in ("first-js.asm", "second-js.ir.json", "probe.asm", "probe.map.json",
                             "first-js.map.json", "fft.gdb.txt", "probe.gdb.txt", "dist/src/compiler.js"):
                    original = (out / file).read_bytes()
                    (out / file).write_bytes(b"substituted")
                    with self.assertRaises(ValueError):
                        compare.verify_report(out, "revision")
                    (out / file).write_bytes(original)

    def test_failed_compilation_retains_partial_evidence(self):
        def build(group, out, log, builder):
            if group == "second":
                raise RuntimeError("C++ compilation: error in suite.cpp")
            return {}

        def measure(row, commands):
            row.update(fixture(row["name"]))

        with tempfile.TemporaryDirectory(dir=compare.ROOT) as folder:
            out = Path(folder)
            with patch("compare.subprocess.check_output", return_value="revision"), \
                    patch("compare.sys.platform", "linux"), patch("compare.platform.platform", return_value="host"), \
                    patch("compare.platform.machine", return_value="x86_64"), \
                    patch("compare.Path.read_text", return_value="avx2"), \
                    patch("compare.sha256", return_value="hash"), patch("builtins.print"), \
                    patch("compare.run_probe"), \
                    patch("compare.compile_group", side_effect=build), patch("compare.measure", side_effect=measure):
                self.assertEqual(compare.run(out, compare.NATIVE, compare.build_native), 1)
            report = json.loads((out / "report.json").read_text(encoding="utf-8"))
            self.assertFalse(report["passed"])
            self.assertEqual(report["commit"], "revision")
            self.assertEqual(len(report["rows"]), 50)
            self.assertEqual(len(report["rows"][-1]["runs"]), 13)
            table = (out / "summary.md").read_text(encoding="utf-8")
            self.assertIn("39/50", table)
            self.assertIn("C++ compilation", table)
            self.assertIn("| merge | — |", table)
            with self.assertRaises(ValueError):
                compare.verify_report(out, "revision")


if __name__ == "__main__":
    unittest.main()
