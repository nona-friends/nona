"""Run the complete Fast 6 experiment. There is deliberately no subset gate."""
import hashlib
import itertools
import json
import math
import os
import platform
import subprocess
import sys
import time
from pathlib import Path

import fast6

ROOT = fast6.root
OUT = ROOT.parents[1] / "work" / "fast6"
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
CPP = ["g++-13", "-std=c++20", *fast6.flags, *fast6.extra]
RUST = ["rustc", "--edition=2021", "-C", "opt-level=3", "-C", "target-feature=+avx2",
        "-C", "codegen-units=1", "-C", "panic=abort"]


def answer(name, output):
    count = {"quick": 3, "radix": 3, "merge": 3, "search": 3, "fft": 18}.get(name, 2)
    tokens = output.split()
    if len(tokens) != count:
        raise ValueError(f"{name} needs {count} values, got {len(tokens)}")
    values = list(map(float if name == "fft" else int, tokens))
    if not all(map(math.isfinite, values)):
        raise ValueError("non-finite output")
    return values


def assess(row):
    name = row["name"]
    expected = answer(name, row["oracle"])
    times = {engine: [] for engine in ENGINES}
    for order, batch in zip([ENGINES, *ORDERS], row["runs"], strict=True):
        for engine, sample in zip(order, batch, strict=True):
            ns = sample["ns"]
            if sample["engine"] != engine or type(ns) is not int or ns <= 0:
                raise ValueError(f"invalid sample for {engine}")
            observed = answer(name, sample["output"])
            if name == "fft":
                valid = all(math.isclose(x, y, rel_tol=2e-8, abs_tol=1e-5)
                            for x, y in zip(expected, observed, strict=True))
            else:
                valid = observed == expected
            if not valid:
                raise ValueError(f"{engine} returned {observed}, expected {expected}")
            times[engine].append(ns)
    mid = len(ORDERS) // 2
    twice = {e: sum(sorted(v[1:])[mid-1:mid+1]) for e, v in times.items()}
    passed = all(2 * twice["Nona"] <= 3 * twice[e] for e in ("Rust", "C++"))
    return twice, passed


def evaluate(rows):
    if len(set(CASES)) != 50 or len(CASES) != 50 or [r["name"] for r in rows] != CASES:
        raise ValueError("expected the complete 50-algorithm manifest in order")
    lines = ["| Algorithm | Rust ms | C++ ms | Nona Fast 6 ms | Nona/Rust | Nona/C++ | Result |",
             "|---|---:|---:|---:|---:|---:|---|"]
    successes = 0
    for row in rows:
        name = row["name"]
        try:
            if "error" in row:
                raise ValueError(row["error"])
            med, passed = assess(row)
            values = " | ".join(f"{med[e] / 2e6:.3f}" for e in ENGINES)
            ratios = " | ".join(f"{med['Nona'] / med[e]:.4f}×" for e in ENGINES[:2])
            row.update(twice_median_ns=med, passed=passed)
            lines.append(f"| {name} | {values} | {ratios} | {'PASS' if passed else 'FAIL'} |")
            successes += passed
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            row.update(error=str(exc), passed=False)
            lines.append(f"| {name} | — | — | — | — | — | ERROR |")
            print(name, exc, file=sys.stderr)
    title = f"## Nona Fast 6 vs Rust and C++ · {successes}/50 within 1.5×\n"
    return successes == 50, "\n".join([title, *lines, ""])


def compile_group(group):
    source = ROOT / group / "suite.js"
    target = OUT / group
    subprocess.run([*CPP, source.with_suffix(".cpp"), "-o", str(target)+"-cpp"],
                   check=True, timeout=120)
    subprocess.run([*RUST, source.with_suffix(".rs"), "-o", str(target)+"-rs"],
                   check=True, timeout=120)
    if not fast6.build(source, target, fallback=False, strict=True):
        raise RuntimeError("Fast 6 compilation failed")
    return {"Rust": [str(target)+"-rs"], "C++": [str(target)+"-cpp"],
            "Nona": [target, source], "Node": ["node", source]}


def measure(row, commands):
    name = row["name"]
    row["oracle"] = subprocess.check_output([*commands["Node"], name], text=True, timeout=60)
    answer(name, row["oracle"])
    row["runs"] = []
    for order in [ENGINES, *ORDERS]:
        batch = []
        row["runs"].append(batch)
        for engine in order:
            cmd = [*commands[engine], name]
            start = time.perf_counter_ns()
            proc = subprocess.run(cmd, capture_output=True, timeout=30)
            elapsed = time.perf_counter_ns() - start
            batch.append(dict(engine=engine, ns=elapsed, output=proc.stdout.decode()))
            if proc.returncode:
                raise ValueError(f"{engine} exit {proc.returncode}: {proc.stderr.decode()[:500]}")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    os.environ["NONA6_REQUIRE_FAST"] = "1"
    rows = []
    report = dict(rows=rows, cpp=CPP, rust=RUST, platform=platform.platform(),
                  commit=subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
                  versions={exe: subprocess.check_output([exe, "--version"], text=True).splitlines()[0]
                            for exe in ["node", "rustc", "gcc-13", "g++-13", "python3"]},
                  sources={str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                           for p in ROOT.glob("*/suite.*")})
    path = OUT / "report.json"
    try:
        for group, names in GROUPS.items():
            commands = compile_group(group)
            for name in names:
                print(f"{len(rows)+1}/50 {name}", flush=True)
                row = dict(name=name, group=group)
                rows.append(row)
                try:
                    measure(row, commands)
                except (subprocess.SubprocessError, ValueError, OSError) as exc:
                    row["error"] = str(exc)
                path.write_text(json.dumps(report))
        passed, table = evaluate(rows)
        report["passed"] = passed
        print(table)
        (OUT / "summary.md").write_text(table)
        if "GITHUB_STEP_SUMMARY" in os.environ:
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
                summary.write(table)
        return 0 if passed else 1
    finally:
        path.write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    sys.exit(main())
