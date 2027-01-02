"""Native Linux x64 acceptance gate. Every algorithm must beat both limits."""
import hashlib
import itertools
import json
import math
import os
import platform
import re
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
CLI = REPO / "dist/cli.js"
PROBE = ROOT / "probe.js"
EVIDENCE = ROOT / "evidence.mjs"
OUT = REPO / "work/fast6"
NATIVE = "Nona native linux-x64"
GROUPS = {
    "first": "sieve quick dijkstra radix matrix bfs floyd lev conv search fft".split(),
    "second": "merge kmp lcs bag union topo kadane window prefix fenwick rle".split(),
    "third": (
        "insertion heapSort shellSort countingSort quickSelect lis nextGreater "
        "rainWater pairCount majority zFunction manacher palSubsequence "
        "commonSubstring coinChange rodCut matrixChain endGame trianglePath gridCost "
        "components depthFirst prim bellmanFord weightedSchedule histogram sparseMin "
        "distinctWindow"
    ).split(),
}
CASES = [name for group in GROUPS.values() for name in group]
ENGINES = ("Rust", "C++", "Nona")
ORDERS = list(itertools.permutations(ENGINES)) * 2
# first/suite.cpp throws on failed invariants. Never inherit the research
# backend's -fno-exceptions or its runtime/linker flags.
CPP = ["g++-13", "-std=c++20", "-O3", "-mavx2", "-ffp-contract=off"]
RUST = ["rustc", "--edition=2021", "-C", "opt-level=3", "-C", "target-feature=+avx2",
        "-C", "codegen-units=1", "-C", "panic=abort"]
TARGETS = (("Nona", "js", None), ("C++", "cpp", CPP), ("Rust", "rs", RUST))
TOOLS = ("node", "rustc", "gcc-13", "g++-13")
TIMEOUT = 30
SCHEDULE = [ENGINES, *ORDERS]

# Reviewed against the fixed inputs, independent of what a build emits.
# Count completed prefixes by function, checked IR header and variant.
# Every other packed outcome (including any admission miss) must be absent.
PACKED = {
    "dijkstra": {"dijkstra.41.packedWord": 1, "djEdges.41.packedWord": 1},
    "radix": {"radix.28.packedWord": 4, "radixOther.40.packedWord": 8 + 4},
    "matrix": {"realInput.5.packedWiden": 2, "multiply.13.packedWiden": 384**2,
               "multiplyReal.13.packedDouble": 128**2},
    "bfs": {"bfs.19.packedWord": 1, "bfsEdges.19.packedWord": 1},
    "floyd": {"realInput.5.packedWiden": 1},
    "conv": {"realInput.5.packedWiden": 1, "convolution.7.packedWord": 2048 - 2,
             "convolutionReal.7.packedDouble": 512 - 2},
    # Each transform runs n-1 strips. Only the final strip has unit stride.
    "fft": {"realInput.5.packedWiden": 3, "fft.28.packedDouble": 2,
            "fft.28.packedStride": (262144 - 2) + (131072 - 2), "transform.12.packedDouble": 2},
    "union": {"unionFind.23.packedWord": 2},
    "kadane": {"real.5.packedWiden": 1},
    "window": {"real.5.packedWiden": 1},
    "prefix": {"real.5.packedWiden": 1},
    "fenwick": {"real.5.packedWiden": 1},
    # The second copy reads Uint8Array. Constant fills still pack twice.
    "endGame": {"endGame.15.packedWord": 1, "endGame.15.packedLayout": 1},
    "prim": {"prim.23.packedWord": 2},
    "bellmanFord": {"bellmanFord.17.packedWord": 2},
    "sparseMin": {"sparseMin.23.packedWord": 1, "sparseMin.23.packedLayout": 1},
}
SCALAR_ONLY = set("""
    sieve quick lev search merge kmp lcs bag topo rle
    insertion heapSort shellSort countingSort quickSelect lis nextGreater
    rainWater pairCount majority zFunction manacher palSubsequence
    commonSubstring coinChange rodCut matrixChain trianglePath gridCost
    components depthFirst weightedSchedule histogram distinctWindow
""".split())

# The small record producers are inlined into the drivers. Watch successful
# appends there and projection in the actual search/sort/traversal.
RECORDS = {
    "quick": ("sortSuite", "quickItem"), "radix": ("sortSuite", "radixOther"),
    "search": ("searchSuite", "searchItem"), "dijkstra": ("graphs", "djEdges"),
    "bfs": ("graphs", "bfsEdges"), "merge": ("sorting", "merge"),
    "bag": ("main", "bag"), "union": ("main", "unionFind"), "topo": ("dag", "topo"),
}
# Non-packed guard decisions per checked IR header: [admitted, rejected].
# Count the branch once per invocation, even for empty or early-exit loops.
# The expected counts come from the fixed inputs, never the observed trace.
SCALAR = {
    "sieve": {"countPrimes.17": [1, 0], "sieveWide.17": [1, 0]},
    "quick": {"sortSuite.29": [1, 0], "hash.5": [1, 0]},
    # One heap rise per successful relaxation in the two seeded graphs.
    "dijkstra": {"dijkstra.44": [119937, 0], "djEdges.44": [16004, 0], "hash.5": [2, 0]},
    "radix": {"sortSuite.29": [1, 0], "radix.31": [4, 0], "radixOther.43": [12, 0],
              "hash.5": [1, 0]},
    "matrix": {"hash.5": [1, 0], "digestReal.5": [1, 0]},
    "bfs": {"hash.5": [2, 0]},
    "floyd": {"mainMixed.39": [1, 0], "mainMixed.42": [1, 0],
              "floyd.14": [320**2, 0], "floydReal.14": [128**2, 0],
              "hash.5": [1, 0], "digestReal.5": [1, 0]},
    # The dependency on curr[j-1] stays scalar. The text bound is a string length.
    "lev": {"levenshtein.22": [1, 0], "levenshtein.25": [4096, 0],
            "levText.22": [0, 1], "hash.5": [2, 0]},
    "conv": {"hash.5": [1, 0], "digestReal.5": [1, 0]},
    "search": {"searchSuite.5": [1, 0], "hash.5": [3, 0]},
    "merge": {"data.5": [2, 0], "digest.5": [1, 0]},
    "kmp": {"data.5": [4, 0]},
    "lcs": {"data.5": [4, 0], "digest.5": [2, 0]},
    "bag": {"data.5": [4, 0], "bag.16": [850 + 450, 0], "digest.5": [2, 0]},
    "union": {"data.5": [4, 0], "digest.5": [2, 0]},
    "topo": {"data.5": [2, 0], "digest.5": [2, 0]},
    "kadane": {"data.5": [2, 0], "signed.7": [2, 0], "kadane.9": [2, 0]},
    "window": {"data.5": [2, 0], "signed.7": [2, 0]},
    "prefix": {"data.5": [2, 0], "signed.7": [2, 0], "prefix.16": [2, 0]},
    "fenwick": {"data.5": [4, 0], "signed.7": [2, 0]},
    "rle": {"data.5": [2, 0], "rle.19": [2, 0]},
    # The reverse shift stays scalar. Header 18 is the inlined digest.
    "insertion": {"main.197": [1, 0], "insertion.10": [2 * (5200 - 1), 0],
                  "insertion.18": [2, 0]},
    "heapSort": {"main.200": [1, 0], "heapSort.24": [2, 0]},
    "shellSort": {"main.203": [1, 0], "shellSort.18": [2, 0]},
    "countingSort": {"main.206": [1, 0], "countingSort.17": [2, 0]},
    "quickSelect": {"main.209": [1, 0]},
    "lis": {"main.212": [1, 0]},
    "nextGreater": {"main.215": [1, 0], "nextGreater.14": [2, 0]},
    "rainWater": {"main.218": [1, 0]},
    "majority": {"majority.26": [2, 0], "majority.21": [2, 0]},
    "zFunction": {"zFunction.22": [2, 0]},
    # The full symmetric span fits for centers 1 through n/2 - 1.
    "manacher": {"manacher.24": [2, 0], "manacher.30": [2 * 324999, 2 * 325001]},
    # One empty inner loop per input. All nonempty spans must run in order.
    "palSubsequence": {"palSubsequence.13": [2 * (3200 - 1), 2]},
    "commonSubstring": {"commonSubstring.13": [2 * 2750, 0]},
    "coinChange": {"coinChange.16": [2, 0]},
    "rodCut": {"rodCut.10": [2 * 4000, 0], "rodCut.19": [2, 0]},
    # Two inputs of size 300. Each width from 2 through 299 starts
    # 300 - width nonempty inner walks with in-bounds row and column reads.
    "matrixChain": {"matrixChain.14": [2 * sum(range(1, 299)), 0]},
    # One scalar guard per width, in both the word and byte input runs.
    "endGame": {"endGame.24": [2 * (3800 - 1), 0]},
    "prim": {"prim.31": [2 * 1024, 0], "prim.26": [2 * 1024, 0]},
    "bellmanFord": {"bellmanFord.24": [2, 0]},
}

# Admitted scalar loops must execute in registers except for these word
# view checks. digestReal reads only Float64. The other digests see both
# Int32 and Float64 (prefix) or Int32 and Uint8 (in-place sorts).
BOXED_ONLY = {"digestReal.5"}
MIXED_BODIES = {"prefix.16", "insertion.18", "heapSort.24", "shellSort.18", "countingSort.17"}

# Scalar iterations at packed sites. Even an admitted prefix fails if
# it silently leaves a complete vector to the scalar path. Word vectors
# cover eight elements, double and widening vectors cover four.
REMAINDERS = {
    "convolution.7": 2046 * (2046 % 8),
    "convolutionReal.7": 510 * (510 % 4),
    "prim.23": 2 * (1023 % 8),
    "bellmanFord.17": 2 * (4095 % 8),
    # Each byte-view copy runs entirely in the scalar body.
    "endGame.15": 3800,
    "sparseMin.23": 131072,
    # Every stage except the last has nonunit stride and n/2 butterflies.
    "fft.28": 17 * 131072 + 16 * 65536,
}


def expected_counts(name):
    packed = PACKED.get(name, {})
    sites = {event.rsplit(".", 1)[0] for event in packed}
    return {**packed,
            **{site + ".register": REMAINDERS.get(site, 0) for site in sorted(sites)},
            **{site + ".decision": pair for site, pair in SCALAR.get(name, {}).items()}}


def required_events(name):
    if (name in SCALAR_ONLY) == (name in PACKED) or name not in CASES:
        raise ValueError(f"missing or conflicting path expectation for {name}")
    events = set(expected_counts(name))
    for site, (admitted, rejected) in SCALAR.get(name, {}).items():
        if admitted and site not in BOXED_ONLY:
            events.add(site + ".register")
        if admitted and site in BOXED_ONLY | MIXED_BODIES:
            events.add(site + ".boxed")
        if rejected:
            events.add(site + ".fallback")
    if name in RECORDS:
        producer, consumer = RECORDS[name]
        events.update([producer + ".recordAppend", consumer + ".recordProject"])
    # Some control-heavy scalar kernels have no versionable loops. Check
    # actual dispatch to their bodies without claiming a fast version.
    if name in GROUPS["third"] or name in ("kmp", "lcs"):
        events.add(name + ".entry")
    return sorted(events)

# One event per function entry, completed packed store or scalar load block.
# Keep calls separate: packed execution elsewhere cannot satisfy a scalar miss.
PROBE_CALLS = [
    ("empty", ["remap"]),
    ("short", ["remap"] + ["scalar"] * 7),
    ("whole", ["remap", "word"]),
    ("partial", ["remap", "word", "word", "scalar"]),
    ("fractional bound", ["remap"] + ["boxed"] * 17),
    ("out of bounds", ["remap"] + ["fallback"] * 20),
    ("non-integer view", ["remap"] + ["boxed"] * 17),
    ("signed selection", ["clip", "word"] + ["scalar"] * 3),
    ("mixed views", ["clip"] + ["scalar"] * 11),
    ("shifted overlap", ["clip"] + ["fallback"] * 11),
    ("short input", ["clip"] + ["fallback"] * 11),
    ("double selection", ["clip", "double", "double"] + ["scalar"] * 3),
]


def answer(name, output):
    count = {"quick": 3, "radix": 3, "merge": 3, "search": 3, "fft": 18}.get(name, 2)
    if not isinstance(output, str) or not output.isascii():
        raise ValueError("expected ASCII output")
    tokens = output.split()
    pattern = r"-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?" if name == "fft" else r"-?[0-9]+"
    if len(tokens) != count or not all(re.fullmatch(pattern, t) for t in tokens):
        raise ValueError(f"{name} needs {count} numeric values, got {output[:200]!r}")
    values = list(map(float if name == "fft" else int, tokens))
    if not all(map(math.isfinite, values)):
        raise ValueError("non-finite output")
    return values


def validate(sample, name, engine, index):
    if not isinstance(sample, dict) or set(sample) != {
        "id", "engine", "ns", "output", "stderr", "returncode", "status"
    }:
        raise ValueError(f"malformed {engine} sample")
    ns = sample["ns"]
    if (sample["id"] != f"{name}/{index}/{engine}" or sample["engine"] != engine
            or type(ns) is not int or not 0 < ns <= TIMEOUT * 10**9
            or type(sample["returncode"]) is not int or sample["returncode"] != 0
            or sample["status"] != "ok" or not isinstance(sample["stderr"], str)):
        raise ValueError(f"invalid {engine} sample in round {index}")
    return answer(name, sample["output"])


def assess(row):
    name = row["name"]
    if name not in CASES or "error" in row or row.get("status") != "complete":
        raise ValueError(f"incomplete or failed row {name}")
    expected = validate(row["oracle"], name, "Node", 0)
    times = {engine: [] for engine in ENGINES}
    for index, (order, batch) in enumerate(zip(SCHEDULE, row["runs"], strict=True)):
        for engine, sample in zip(order, batch, strict=True):
            observed = validate(sample, name, engine, index)
            if name == "fft":
                valid = all(math.isclose(x, y, rel_tol=2e-8, abs_tol=1e-5)
                            for x, y in zip(expected, observed, strict=True))
            else:
                valid = observed == expected
            if not valid:
                raise ValueError(f"{engine} returned {observed}, expected {expected}")
            if index:
                times[engine].append(sample["ns"])
    twice = {e: sum(sorted(v)[5:7]) for e, v in times.items()}
    passed = all(2 * twice["Nona"] <= 3 * twice[e] for e in ("Rust", "C++"))
    return twice, passed


def evaluate(rows, backend=NATIVE):
    manifest = [(g, n) for g, names in GROUPS.items() for n in names]
    if ([len(names) for names in GROUPS.values()] != [11, 11, 28]
            or len(set(CASES)) != 50
            or [(r["group"], r["name"]) for r in rows] != manifest):
        raise ValueError("expected the complete 50-algorithm manifest in order")
    lines = ["| Algorithm | Rust ms | C++ ms | Nona ms | Nona/Rust | Nona/C++ | Result |",
             "|---|---:|---:|---:|---:|---:|---|"]
    successes = 0
    for row in rows:
        name = row["name"]
        row["passed"] = False
        row.pop("twice_median_ns", None)
        try:
            med, passed = assess(row)
            values = " | ".join(f"{med[e] / 2e6:.3f}" for e in ENGINES)
            ratios = " | ".join(f"{med['Nona'] / med[e]:.4f}×" for e in ENGINES[:2])
            row.update(twice_median_ns=med, passed=passed)
            lines.append(f"| {name} | {values} | {ratios} | {'PASS' if passed else 'FAIL'} |")
            successes += passed
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            if row.get("status") == "complete":
                row["error"] = str(exc)
            state = "ERROR" if "error" in row else "INCOMPLETE"
            lines.append(f"| {name} | — | — | — | — | — | {state} |")
    title = f"## {backend} vs Rust and C++ · {successes}/50 within 1.5×\n"
    return successes == 50, "\n".join([title, *lines, ""])


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_native(path):
    if path.is_symlink() or not path.is_file() or not os.access(path, os.X_OK):
        raise ValueError(f"missing or non-executable native output: {path}")
    # Nona emits fixed-address, dependency-free ELF64 for these programs.
    with path.open("rb") as f:
        header = f.read(64)
        if (len(header) != 64 or header[:7] != b"\x7fELF\x02\x01\x01"
                or struct.unpack_from("<HH", header, 16) != (2, 62)):
            raise ValueError("expected x86-64 ELF executable")
        entry, offset = struct.unpack_from("<QQ", header, 24)
        size, count = struct.unpack_from("<HH", header, 54)
        if size != 56 or offset + count * size > path.stat().st_size:
            raise ValueError("invalid program headers")
        f.seek(offset)
        executable = False
        for _ in range(count):
            kind, flags, start, addr, _, length, _, _ = struct.unpack("<II6Q", f.read(size))
            if kind in (2, 3):
                raise ValueError("unexpected dynamic loader or dependencies")
            if kind == 1 and flags & 1 and addr <= entry < addr + length:
                executable = start + length <= path.stat().st_size
        if not executable:
            raise ValueError("missing executable entry point")


def compiler_hashes():
    files = [REPO / "dist/cli.js", *sorted((REPO / "dist/src").rglob("*.js"))]
    return {p.relative_to(REPO).as_posix(): sha256(p) for p in files}


def evidence_command(source, target):
    cmd = ["node", str(EVIDENCE), str(source), str(target)]
    return cmd + (["--probe"] if source == PROBE else [])


EVIDENCE_FILES = (".asm", ".ir.json", ".map.json")


def check_emission(source, target, log):
    evidence = log["emission"]
    if (log["diagnostic_command"] != evidence_command(source, target)
            or evidence["sha256"] != sha256(target)
            or not any(site["guards"] > 0 and site["packed"] > 0 for site in evidence["sites"])):
        raise ValueError("missing optimized native emission or different CLI image")
    if source != PROBE:
        available = set(evidence.get("breakpoints", {}).values())
        for name in GROUPS[source.parent.name]:
            missing = set(required_events(name)) - available
            if missing:
                raise ValueError(f"missing dispatch sites for {name}: {sorted(missing)}")
    for suffix in EVIDENCE_FILES:
        path = target.with_suffix(suffix)
        if not path.stat().st_size or evidence[suffix] != sha256(path):
            raise ValueError(f"missing or changed {path.name}")


def build_native(source, target, log):
    # Ignore inherited compiler experiments and Node preload hooks in both
    # processes. Only the ordinary CLI writes the executable we time.
    env = {k: v for k, v in os.environ.items()
           if not k.startswith("NONA_") and k not in ("NODE_OPTIONS", "NODE_PATH")}
    env["NONA_CACHE"] = "0"
    cmd = native_command(source, target)
    log["command"] = cmd
    for suffix in EVIDENCE_FILES:
        target.with_suffix(suffix).unlink(missing_ok=True)
    subprocess.run(cmd, env=env, check=True, capture_output=True, timeout=180)
    verify_native(target)
    cmd = log["diagnostic_command"] = evidence_command(source, target)
    result = subprocess.run(cmd, env=env, check=True, capture_output=True, timeout=180)
    evidence = log["emission"] = json.loads(result.stdout)
    for suffix in EVIDENCE_FILES:
        evidence[suffix] = sha256(target.with_suffix(suffix))
    check_emission(source, target, log)


def native_command(source, target):
    return ["node", str(CLI), "build", str(source), "--target", "linux-x64", "-o", str(target)]


def trace_script(points, counts=None):
    if not isinstance(points, dict) or not points:
        raise ValueError("missing native breakpoints")
    lines = ["set startup-with-shell off", "set disable-randomization off"]
    if counts:
        # Keep the breakpoints installed between hits. Evaluate counters
        # in GDB only, without a stop/command-list/continue cycle per hit.
        lines.extend(["set language c", "set breakpoint always-inserted on",
                      "set breakpoint condition-evaluation host"])
    totals = []
    for pc, event in points.items():
        if not re.fullmatch(r"[1-9][0-9]*", pc) or not re.fullmatch(r"[A-Za-z0-9.]+", event):
            raise ValueError("invalid native breakpoint")
        if counts is not None and event in counts:
            # Count every invocation without printing hundreds of thousands
            # of lines or changing the timed image.
            var, miss = f"$hits{pc}", f"$miss{pc}"
            lines.extend([f"# {event}", f"set {var} = 0"])
            if event.endswith(".decision"):
                lines.append(f"set {miss} = 0")
            lines.append(f"break *{hex(int(pc))}")
            if event.endswith(".decision"):
                # evidence.mjs verifies the Boolean test and both targets.
                lines.append(f"condition $bpnum (({var} += ($r10 != 0)), "
                             f"({miss} += ($r10 == 0)), 0)")
                totals.append(f'printf "NONA_COUNT={pc}:%ld:%ld\\n", (long){var}, (long){miss}')
            else:
                lines.append(f"condition $bpnum (({var} += 1), 0)")
                totals.append(f'printf "NONA_COUNT={pc}:%ld\\n", (long){var}')
            continue
        stop = "break" if counts is None else "tbreak"
        lines.extend([f"# {event}", f"{stop} *{hex(int(pc))}", "commands", "silent",
                      r'printf "NONA_PC=%ld\n", (long)$pc', "continue", "end"])
    return "\n".join([*lines, "run", *totals, ""])


def trace_command(out, name="probe", argv=None):
    return ["gdb", "--nx", "--batch", "--return-child-result", "-iex", "set auto-load off",
            "-x", str(out / f"{name}.gdb.txt"), "--args",
            *(argv or [str(out / "probe"), str(PROBE)])]


def trace_timeout(stops):
    # The largest trace has 3,670,019 stops. Keep the 90-minute outer
    # comparison deadline and leave the timed sample budget untouched.
    if stops > 1500000:
        return 2700
    return 900 if stops > 500000 else 300 if stops > 10000 else TIMEOUT


def suite_trace(out, row, build, *, replay=False):
    name, group = row["name"], row["group"]
    required = required_events(name)
    target = out / f"{group}-js"
    cmd = trace_command(out, name, [str(target), str(ROOT / group / "suite.js"), name])
    # Watch even unexpected guard decisions and fallback entries. Only body
    # coverage and forbidden paths can stop tracing after the first hit.
    counts = expected_counts(name)
    points = {pc: event for pc, event in build["emission"]["breakpoints"].items()
              if event in required or ".packed" in event or event.endswith((".decision", ".fallback", ".boxed"))
              or (event.endswith(".register") and event.removesuffix(".register") in BOXED_ONLY)}
    sites = [event for event in points.values()
             if ".packed" in event or event.endswith((".decision", ".register", ".boxed"))]
    if len(sites) != len(set(sites)) or not set(required) <= set(points.values()):
        raise ValueError(f"missing or ambiguous dispatch site for {name}")
    script = out / f"{name}.gdb.txt"
    policy = "scalar-only" if name in SCALAR_ONLY else "packed"
    if not replay:
        trace = row["trace"] = dict(command=cmd, policy=policy, required=required, counts=counts)
        script.write_text(trace_script(points, counts))
        # Only the untimed debugger runs have this larger stop budget.
        stops = sum(value if isinstance(value, int) else sum(value) for value in counts.values())
        timeout = trace_timeout(stops)
        trace.update(expected_stops=stops, timeout_seconds=timeout)
        started = time.perf_counter_ns()
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            trace.update(timed_out=True, stdout=(exc.stdout or b"").decode(errors="replace"),
                         stderr=(exc.stderr or b"").decode(errors="replace"))
            raise
        finally:
            trace["elapsed_ns"] = time.perf_counter_ns() - started
        trace.update(returncode=proc.returncode, stdout=proc.stdout.decode(errors="replace"),
                     stderr=proc.stderr.decode(errors="replace"))
    trace = row.get("trace")
    if (not trace or trace.get("timed_out") or (replay and trace.get("verified") is not True)
            or trace.get("command") != cmd or trace.get("policy") != policy
            or trace.get("required") != required or not required or trace.get("counts") != counts
            or type(trace.get("returncode")) is not int or trace["returncode"] != 0
            or script.read_text() != trace_script(points, counts)):
        raise ValueError(f"invalid suite trace for {name}")
    hits = [line.removeprefix("NONA_PC=") for line in trace["stdout"].splitlines()
            if line.startswith("NONA_PC=")]
    observed = {points.get(pc) for pc in hits}
    totals = [line for line in trace["stdout"].splitlines() if line.startswith("NONA_COUNT=")]
    expected = []
    for pc, event in points.items():
        if event in counts:
            total = counts[event]
            if event.endswith(".decision"):
                total = f"{total[0]}:{total[1]}"
            expected.append(f"NONA_COUNT={pc}:{total}")
    if len(set(hits)) != len(hits) or observed != set(required) - counts.keys() or totals != expected:
        raise ValueError(f"unexpected native dispatch for {name}: {observed}, {totals}, "
                         f"expected {required}, {expected}")
    trace["verified"] = True


def check_trace(out, log):
    points = log["emission"].get("breakpoints")
    trace = log.get("trace")
    if (not trace or trace.get("command") != trace_command(out)
            or type(trace.get("returncode")) is not int or trace["returncode"] != 0
            or (out / "probe.gdb.txt").read_text() != trace_script(points)):
        raise ValueError("missing or invalid native execution trace")
    events = [points.get(line.removeprefix("NONA_PC="))
              for line in trace.get("stdout", "").splitlines() if line.startswith("NONA_PC=")]
    start = 0
    for case, expected in PROBE_CALLS:
        seen = events[start:start + len(expected)]
        if seen != expected:
            raise ValueError(f"unexpected native dispatch for {case}: {seen}, expected {expected}")
        start += len(expected)
    if start != len(events):
        raise ValueError("unexpected extra probe events")


def run_probe(out, log):
    target = out / "probe"
    target.unlink(missing_ok=True)
    build_native(PROBE, target, log)
    for name, executable in (("oracle", "node"), ("native", str(target))):
        proc = subprocess.run([executable, str(PROBE)], check=True,
                              capture_output=True, timeout=TIMEOUT)
        log[name] = proc.stdout.decode()
    # For this small probe also verify the order of individual hits.
    (out / "probe.gdb.txt").write_text(trace_script(log["emission"].get("breakpoints")))
    trace = log["trace"] = {"command": trace_command(out)}
    proc = subprocess.run(trace["command"], capture_output=True, timeout=TIMEOUT)
    trace.update(returncode=proc.returncode, stdout=proc.stdout.decode(errors="replace"),
                 stderr=proc.stderr.decode(errors="replace"))
    check_probe(out, log)


def check_probe(out, log):
    target = out / "probe"
    verify_native(target)
    check_emission(PROBE, target, log)
    if (log["command"] != native_command(PROBE, target) or not log["oracle"].strip()
            or log["native"] != log["oracle"]):
        raise ValueError("native guard probe differs from Node or uses an unexpected build")
    check_trace(out, log)


def compile_group(group, out, builds, builder=build_native):
    source = ROOT / group / "suite.js"
    commands = {"Node": ["node", str(source)]}
    for engine, suffix, flags in TARGETS:
        target = out / f"{group}-{suffix}"
        log = builds[engine] = {"target": str(target)}
        target.unlink(missing_ok=True)
        try:
            if flags is None:
                builder(source, target, log)
                # All JS suites read process.argv[2]. Native argv[0] is the
                # executable, so supply the script path explicitly at argv[1].
                commands[engine] = [str(target), str(source)]
            else:
                cmd = [*flags, str(source.with_suffix("." + suffix)), "-o", str(target)]
                log["command"] = cmd
                subprocess.run(cmd, check=True, capture_output=True, timeout=120)
                commands[engine] = [str(target)]
            log["sha256"] = sha256(target)
        except (subprocess.SubprocessError, OSError, ValueError, RuntimeError) as exc:
            log["error"] = diagnostic(exc)
            raise RuntimeError(f"{engine} compilation: {log['error']}") from exc
    return commands


def diagnostic(exc):
    # Keep the actual failure visible before the summary truncates long argv.
    parts = []
    if isinstance(exc, subprocess.TimeoutExpired):
        parts.append(f"Timed out after {exc.timeout} seconds")
    parts.append(str(exc))
    for attr in ("stdout", "stderr"):
        data = getattr(exc, attr, None)
        if data:
            parts.append(data.decode(errors="replace") if isinstance(data, bytes) else data)
    return "\n".join(parts)


def invoke(sample, commands, name, engine, index):
    sample.update(id=f"{name}/{index}/{engine}", engine=engine, status="failed")
    cmd = [*commands[engine], name]
    start = time.perf_counter_ns()
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=TIMEOUT)
    except subprocess.TimeoutExpired as exc:
        sample.update(status="timeout", ns=time.perf_counter_ns() - start,
                      output=(exc.stdout or b"").decode(errors="replace"),
                      stderr=(exc.stderr or b"").decode(errors="replace"))
        raise
    elapsed = time.perf_counter_ns() - start
    sample.update(ns=elapsed, output=proc.stdout.decode(errors="replace"),
                  stderr=proc.stderr.decode(errors="replace"), returncode=proc.returncode)
    if proc.returncode:
        raise ValueError(f"{engine} exit {proc.returncode}: {sample['stderr'][:500]}")
    sample["status"] = "ok"
    validate(sample, name, engine, index)


def measure(row, commands):
    name = row["name"]
    row.update(oracle={}, runs=[], status="running")
    invoke(row["oracle"], commands, name, "Node", 0)
    for index, order in enumerate(SCHEDULE):
        batch = []
        row["runs"].append(batch)
        for engine in order:
            sample = {}
            batch.append(sample)
            invoke(sample, commands, name, engine, index)
    row["status"] = "complete"
    assess(row)


def checkpoint(report, out):
    passed, table = evaluate(report["rows"], report["backend"])
    report["passed"] = passed and report["finished"] and not report["errors"]
    summary = [table, f"Commit: {report.get('commit', 'unavailable')}",
               "See report.json for raw samples, versions and build commands."]
    if report["backend"] == NATIVE:
        summary.append("### Native emission (static sites, not execution counts)")
        for group, builds in report["builds"].items():
            sites = builds.get("Nona", {}).get("emission", {}).get("sites", [])
            if sites:
                summary.append(f"- {group} — {sum(s['guards'] for s in sites)} loop guards, "
                               f"{sum(s['packed'] for s in sites)} packed paths")
        if report.get("probe", {}).get("passed") is True:
            summary.append("Untimed probe matched Node. Verified packed word and double stores, "
                           "scalar tails, mixed views and guard failures in the execution trace.")
        traced = [r["name"] for r in report["rows"] if r.get("trace", {}).get("verified") is True]
        report["passed"] = report["passed"] and traced == CASES
        summary.append(f"Verified untimed suite dispatch for {len(traced)}/50 rows. "
                       "See each row's trace for the required paths and raw GDB output.")
    if not report["finished"]:
        summary.append("**Incomplete run. No passing verdict.**")
    errors = report["errors"] + [f"{r['name']}: {r['error']}" for r in report["rows"] if "error" in r]
    if errors:
        summary.extend(["\n### Diagnostics", *["    " + e.replace("\n", " ")[:240] for e in errors]])
    for file, content in (("report.json", json.dumps(report, indent=2, allow_nan=False)),
                          ("summary.md", "\n\n".join(summary) + "\n")):
        temp = out / (file + ".tmp")
        temp.write_text(content, encoding="utf-8")
        temp.replace(out / file)


def initialize(out, backend=NATIVE):
    out.mkdir(parents=True, exist_ok=True)
    rows = [dict(name=n, group=g, status="pending") for g, names in GROUPS.items() for n in names]
    report = dict(rows=rows, backend=backend, cpp=CPP, rust=RUST, platform=platform.platform(),
                  builds={}, commands={}, versions={"python": sys.version}, sources={},
                  errors=[], finished=False, passed=False)
    try:
        report["commit"] = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=REPO, text=True, timeout=10).strip()
        for p in sorted(ROOT.glob("*/suite.*")):
            report["sources"][str(p.relative_to(ROOT))] = sha256(p)
        tools = (*TOOLS, "gdb") if backend == NATIVE else TOOLS
        for exe in tools:
            try:
                report["versions"][exe] = subprocess.check_output(
                    [exe, "--version"], text=True, timeout=15).splitlines()[0]
            except (OSError, subprocess.SubprocessError, IndexError) as exc:
                report["errors"].append(f"{exe}: {diagnostic(exc)}")
    finally:
        checkpoint(report, out)
    return report


def verify_report(out, commit):
    """Recheck the persisted evidence before CI can accept it."""
    report = json.loads((out / "report.json").read_text(encoding="utf-8"))
    if (report["backend"] != NATIVE or report["commit"] != commit
            or report["finished"] is not True or report["passed"] is not True
            or report["errors"] != [] or report["cpp"] != CPP or report["rust"] != RUST
            or not all(report["versions"][tool] for tool in (*TOOLS, "python", "gdb"))
            or any(row["passed"] is not True or row["twice_median_ns"] != assess(row)[0]
                   for row in report["rows"])
            or not evaluate(report["rows"])[0]):
        raise ValueError("missing, incomplete or failing native comparison")
    if (report["compiler"] != compiler_hashes() or "dist/src/compiler.js" not in report["compiler"]
            or report["sources"][PROBE.name] != sha256(PROBE)
            or report["sources"][EVIDENCE.name] != sha256(EVIDENCE)
            or report["probe"]["passed"] is not True):
        raise ValueError("compiler or diagnostic inputs changed, or missing probe")
    check_probe(out, report["probe"])
    for group in GROUPS:
        source = ROOT / group / "suite.js"
        commands = report["commands"][group]
        if commands["Node"] != ["node", str(source)]:
            raise ValueError("unexpected oracle")
        for engine, suffix, flags in TARGETS:
            target = out / f"{group}-{suffix}"
            path = source.with_suffix("." + suffix)
            build = report["builds"][group][engine]
            if flags is None:
                verify_native(target)
                check_emission(source, target, build)
                for row in report["rows"]:
                    if row["group"] == group:
                        suite_trace(out, row, build, replay=True)
                expected = native_command(source, target)
                argv = [str(target), str(source)]
            else:
                expected = [*flags, str(path), "-o", str(target)]
                argv = [str(target)]
            if ("error" in build or build["command"] != expected or commands[engine] != argv
                    or build["sha256"] != sha256(target)
                    or report["sources"][str(path.relative_to(ROOT))] != sha256(path)):
                raise ValueError(f"inconsistent {group} {engine} evidence")


def run(out, backend, builder):
    report = initialize(out, backend)
    try:
        if sys.platform != "linux" or platform.machine() != "x86_64":
            raise RuntimeError("requires Linux x86-64")
        if "avx2" not in Path("/proc/cpuinfo").read_text().split():
            raise RuntimeError("AVX2 required by the reference builds")
        if backend == NATIVE:
            report["compiler"] = compiler_hashes()
            for path in (PROBE, EVIDENCE):
                report["sources"][path.name] = sha256(path)
            probe = report["probe"] = {"passed": False}
            try:
                run_probe(out, probe)
                probe["passed"] = True
            except (OSError, ValueError, subprocess.SubprocessError) as exc:
                report["errors"].append("native probe: " + diagnostic(exc))
            checkpoint(report, out)
        for group in GROUPS:
            builds = report["builds"][group] = {}
            try:
                commands = compile_group(group, out, builds, builder)
                report["commands"][group] = commands
            except (OSError, RuntimeError) as exc:
                report["errors"].append(f"{group}: {exc}")
                print(group, exc, file=sys.stderr)
                for row in report["rows"]:
                    if row["group"] == group:
                        row.update(status="failed", error="compilation failed (see build log)")
                checkpoint(report, out)
                continue
            checkpoint(report, out)
            for i, row in enumerate(report["rows"], 1):
                if row["group"] != group:
                    continue
                print(f"{i}/50 {row['name']}", flush=True)
                try:
                    measure(row, commands)
                    if backend == NATIVE:
                        try:
                            suite_trace(out, row, builds["Nona"])
                        except (subprocess.SubprocessError, ValueError, OSError, KeyError) as exc:
                            # Preserve the measurements and ratios even on a dispatch failure.
                            report["errors"].append(f"{row['name']} trace: {diagnostic(exc)}")
                except (subprocess.SubprocessError, ValueError, OSError, OverflowError) as exc:
                    row.update(status="failed", error=diagnostic(exc))
                    print(row["name"], row["error"], file=sys.stderr)
                checkpoint(report, out)
        report["finished"] = True
    except (OSError, RuntimeError) as exc:
        report["errors"].append(diagnostic(exc))
    finally:
        checkpoint(report, out)
    print((out / "summary.md").read_text(encoding="utf-8"))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    if len(sys.argv) != 1:
        sys.exit("The native gate accepts no backend or subset overrides")
    sys.exit(run(OUT, NATIVE, build_native))
