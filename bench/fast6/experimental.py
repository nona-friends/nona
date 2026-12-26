"""Independent research comparison. Never used for native acceptance."""
import os
import sys

import compare
import fast6


def build(source, target, log):
    log.update(driver="fast6.py", flags=fast6.flags, extra=fast6.extra, fallback=False)
    if not fast6.build(source, target, fallback=False, strict=True):
        raise RuntimeError("Fast 6 compilation failed")


if __name__ == "__main__":
    os.environ["NONA6_REQUIRE_FAST"] = "1"
    sys.exit(compare.run(compare.OUT.with_name("fast6-experimental"),
                         "Experimental Fast 6 (C++20)", build))
