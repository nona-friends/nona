"""Measure one process, including startup and shutdown, with OS peak RSS."""

import json
import subprocess
import sys
import time


def peak_rss(process):
    if sys.platform == "win32":
        import ctypes as c
        from ctypes import wintypes as w

        class Counters(c.Structure):
            _fields_ = [("cb", w.DWORD), ("PageFaultCount", w.DWORD)] + [
                (name, c.c_size_t) for name in (
                    "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                    "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
                    "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage",
                )
            ]

        get = c.WinDLL("psapi", use_last_error=True).GetProcessMemoryInfo
        get.argtypes = [w.HANDLE, c.POINTER(Counters), w.DWORD]
        get.restype = w.BOOL
        counters = Counters()
        counters.cb = c.sizeof(counters)
        # Popen retains the process handle after communicate() has waited.
        if not get(int(process._handle), c.byref(counters), counters.cb):
            raise c.WinError(c.get_last_error())
        return counters.PeakWorkingSetSize
    if sys.platform == "linux":
        import resource
        # Each invocation of this helper creates exactly one child.
        return resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024
    raise RuntimeError("Unsupported measurement host")


def main():
    started = time.perf_counter()
    with subprocess.Popen(sys.argv[1:], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          stdin=subprocess.DEVNULL) as process:
        try:
            stdout, stderr = process.communicate(timeout=600)
        except subprocess.TimeoutExpired:
            process.kill()
            process.communicate()
            raise RuntimeError("Measurement timed out") from None
        wall_ms = (time.perf_counter() - started) * 1000
        print(json.dumps({"status": process.returncode, "wallMs": wall_ms,
                          "peakRssBytes": peak_rss(process),
                          "stdout": stdout.decode("utf-8", errors="replace"),
                          "stderr": stderr.decode("utf-8", errors="replace")}))


if __name__ == "__main__":
    main()
