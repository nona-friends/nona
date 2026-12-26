"""Run one benchmark and record its Windows peak working set in KiB."""

import ctypes
from ctypes import wintypes
from pathlib import Path
import subprocess
import sys


class ProcessMemoryCounters(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("PageFaultCount", wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def main(executable, output):
    counters = ProcessMemoryCounters()
    counters.cb = ctypes.sizeof(counters)
    # Keep the CPython Popen handle open after exit. The high-water mark
    # remains available even for processes too short to sample reliably.
    with subprocess.Popen(
        [executable],
        stdin=subprocess.DEVNULL,
        stdout=sys.stdout,
        stderr=sys.stderr,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ) as child:
        try:
            status = child.wait(timeout=290)
        finally:
            if child.poll() is None:
                child.kill()
        if status:
            return status
        if not ctypes.windll.psapi.GetProcessMemoryInfo(
            wintypes.HANDLE(int(child._handle)), ctypes.byref(counters), counters.cb
        ):
            raise ctypes.WinError()
        Path(output).write_text(str(counters.PeakWorkingSetSize // 1024), encoding="ascii")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
