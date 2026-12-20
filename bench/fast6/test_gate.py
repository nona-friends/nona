import subprocess
import unittest
from unittest.mock import patch

import compare


def fixture(name="sieve", rust=2000000, cpp=2000000, nona=3000000):
    ns = dict(zip(compare.ENGINES, (rust, cpp, nona)))
    count = {"quick": 3, "merge": 3, "radix": 3, "search": 3, "fft": 18}.get(name, 2)
    output = "1 " * count
    return dict(name=name, oracle=output, runs=[
        [dict(engine=e, ns=ns[e], output=output) for e in order]
        for order in [compare.ENGINES, *compare.ORDERS]
    ])


class Gate(unittest.TestCase):
    def test_boundary_and_one_faster_reference(self):
        for kw, expected in [({}, True), (dict(nona=3000001), False),
                             (dict(rust=1999999), False), (dict(cpp=1999999), False)]:
            self.assertEqual(compare.assess(fixture(**kw))[1], expected)

    def test_median_ignores_warmup_but_keeps_half_nanosecond(self):
        row = fixture()
        row["runs"][0][2]["ns"] = 5000000
        self.assertTrue(compare.assess(row)[1])
        for batch in row["runs"][1:7]:
            next(s for s in batch if s["engine"] == "Nona")["ns"] += 1
        self.assertFalse(compare.assess(row)[1])

    def test_missing_or_duplicate(self):
        rows = [fixture(n) for n in compare.CASES]
        self.assertTrue(compare.evaluate(rows)[0])
        rows[-1] = fixture(compare.CASES[-1], nona=3000001)
        self.assertFalse(compare.evaluate(rows)[0])
        for invalid in (rows[:-1], rows[:-1]+[rows[0]], rows+[rows[-1]]):
            with self.assertRaises(ValueError):
                compare.evaluate(invalid)

    def test_invalid_samples(self):
        for prop, value in (("ns", 0), ("ns", True), ("ns", float("nan")),
                            ("engine", "Rust"), ("output", "1 2"), ("output", "")):
            row = fixture()
            row["runs"][0][-1][prop] = value
            with self.assertRaises(ValueError):
                compare.assess(row)
        for delta in (-1, 1):
            row = fixture()
            row["runs"] = row["runs"][:12] if delta < 0 else row["runs"] * 2
            with self.assertRaises(ValueError):
                compare.assess(row)

    def test_fft(self):
        row = fixture("fft")
        sample = row["runs"][-1][0]
        sample["output"] = "1.000001 " * 18
        self.assertTrue(compare.assess(row)[1])
        for output in ("nan ", "inf ", "1.001 "):
            sample["output"] = output * 18
            with self.assertRaises(ValueError):
                compare.assess(row)

    def test_exit_or_timeout(self):
        commands = {e: [e] for e in (*compare.ENGINES, "Node")}
        with patch("compare.subprocess.check_output", return_value="1 1"):
            with patch("compare.subprocess.run", side_effect=subprocess.TimeoutExpired("x", 30)):
                with self.assertRaises(subprocess.TimeoutExpired):
                    compare.measure({"name": "sieve"}, commands)
            failure = subprocess.CompletedProcess("x", 86, b"1 1", b"rejected")
            with patch("compare.subprocess.run", return_value=failure):
                with self.assertRaisesRegex(ValueError, "86"):
                    compare.measure({"name": "sieve"}, commands)
