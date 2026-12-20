# JSON numeric direct-output comparison

Hosted paired comparison; raw samples and identity accompany this report.

Baseline restores managed string staging using the identical shared formatter. Production timing and instrumented counts are separate processes. Tick measurements include timer overhead and are upper bounds, not cycle-accurate attribution. Selection and emission costs use the same deterministic corpus, including notation neighbours and tie cases in mixed objects. Non-finite JSON values bypass the formatter. Integer arrays are the control.

| Workload | Sink | Mode | Median ms | Managed allocations | Temporary numeric strings | Digit selections | Selection ms | Emission ms | Emitted bytes | Temporary copy bytes | Builder numeric copy bytes | Growth copy bytes | Final copy bytes |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| integers | utf16 | managed | 3.910 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2096550 | 1177782 |
| integers | utf16 | direct | 3.926 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2096550 | 1177782 |
| integers | utf8 | direct | 3.079 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1048275 | 588891 |
| integers | utf8 | managed | 3.185 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1048275 | 588891 |
| floats | utf16 | managed | 22.367 | 99842 | 99841 | 99841 | 18.593 | 22.618 | 4481302 | 4481302 | 4481302 | 8388120 | 4685332 |
| floats | utf16 | direct | 15.994 | 1 | 0 | 99841 | 18.063 | 22.994 | 4481302 | 0 | 0 | 8387984 | 4685332 |
| floats | utf8 | direct | 11.780 | 5 | 0 | 99841 | 18.325 | 23.076 | 2240651 | 0 | 0 | 4193992 | 2342666 |
| floats | utf8 | managed | 20.494 | 99846 | 99841 | 99841 | 18.265 | 21.752 | 4481302 | 4481302 | 2240651 | 4193356 | 2342666 |
| mixed | utf16 | managed | 60.026 | 198350 | 198349 | 198349 | 36.572 | 43.283 | 7756892 | 7756892 | 7756892 | 16776626 | 12965158 |
| mixed | utf16 | direct | 44.945 | 1 | 0 | 198349 | 35.987 | 45.224 | 7756892 | 0 | 0 | 16776482 | 12965158 |
| mixed | utf8 | direct | 34.579 | 5 | 0 | 198349 | 37.262 | 46.016 | 3878446 | 0 | 0 | 8388241 | 6482579 |
| mixed | utf8 | managed | 54.926 | 198354 | 198349 | 198349 | 36.200 | 43.125 | 7756892 | 7756892 | 3878446 | 8387775 | 6482579 |
