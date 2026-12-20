# HTTP application benchmark implementation plan (#728)

The owner authorized advance implementation, review and a local commit only.
The harness already holds the issue claim. Stay on its branch and keep all
measurements sequential. No full local suites or release measurements.

1. Add deterministic 256-event fixtures and independent response expectations.
   Test paired payloads, validation failures and repeated-run statistics first.
2. Add equivalent node:http workloads for static responses, paired JSON paths,
   parsing, transformation, paired identifier extraction, URL parsing, async
   files, concurrent promises and mixed work. Use the pinned pg fixture separately
   so unavailable database dependencies cannot disable other workloads.
3. Add sequential isolated-process measurements, complete pre/post byte checks,
   warm-up exclusion, per-repeat latency, Linux CPU/RSS, server timer delay,
   raw logs, errors and bounded cleanup. Preserve failed and unsupported cells.
4. Integrate hosted release measurements with PostgreSQL and retained artifacts.
   Document protocol, limitations and honest local smoke results in PERFORMANCE.
5. Run only focused tests, short smoke and formatting/link checks; commit locally.

Review focus: truncated responses, child exit during startup/load, missing
runtimes, database setup failures and cleanup failures must remain visible.
Event-loop timer drift is a coarse observation, not a correctness threshold.
Allocation/GC pause data are unavailable unless supplied by separate profiling.
