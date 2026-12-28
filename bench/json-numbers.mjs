// Paired staging/copy experiment. Full measurements run only on hosted Linux.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { memoryDiagnosticFields as fields } from "../dist/src/runtime/memory-diagnostics.js";
import { jsonNumberPatterns } from "../dist/tests/helpers/json-number-patterns.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2),
    smoke = args.includes("--smoke");
const at = args.indexOf("--out");
if (
    at < 0 ||
    !args[at + 1] ||
    args.some((v, i) => !["--out", "--smoke"].includes(v) && i !== at + 1)
)
    throw new Error(
        "Usage: node bench/json-numbers.mjs [--smoke] --out work/UNIQUE",
    );
if (
    !smoke &&
    !(
        process.env.GITHUB_ACTIONS === "true" &&
        process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
        process.platform === "linux" &&
        process.arch === "x64"
    )
)
    throw new Error("Full measurements require GitHub-hosted Linux x64");
const out = resolve(root, args[at + 1]),
    rel = relative(root, out);
if (!rel || rel.startsWith("..") || isAbsolute(rel) || existsSync(out))
    throw new Error("Output must be a fresh directory inside this checkout");
mkdirSync(out, { recursive: true });
const save = (name, data) =>
    writeFileSync(join(out, name), JSON.stringify(data, null, 2) + "\n");
const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
save("identity.json", {
    commit: git("rev-parse", "HEAD"),
    status: git("status", "--porcelain"),
    date: new Date().toISOString(),
    smoke,
    node: process.version,
    cpus: cpus(),
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    baseline:
        "same source, NONA_JSON_NUMBER_OUTPUT=managed; integer dispatch unchanged",
});
writeFileSync(join(out, "source.patch"), git("diff", "HEAD"));
const rows = [],
    expected = new Map(),
    count = smoke ? 100 : 100000;
const run = (program, args, env) =>
    execFileSync(program, args, {
        cwd: root,
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 300000,
        maxBuffer: 16 * 1024 * 1024,
    });
for (const workload of ["integers", "floats", "mixed"])
    for (const sink of ["utf16", "utf8"])
        for (const diagnostic of [false, true])
            // Reverse the order on alternating cases to reduce order bias.
            for (const mode of sink === "utf16"
                ? ["managed", "direct"]
                : ["direct", "managed"]) {
                const name = `${workload}-${sink}-${mode}-${diagnostic ? "diagnostic" : "production"}`;
                const source = `import {stringifyToBuffer} from 'nona:json';
${jsonNumberPatterns}
const values=[];
for(let i=0;i<${count};i++){const n=next();values.push(${workload === "integers" ? "i" : workload === "floats" ? "n" : "{id:i,n:n,edge:edges[i%edges.length]}"})}
const snap=globalThis.__nonaMemoryDiagnostic,out=new Uint32Array(${fields.length * 2});
${diagnostic ? "snap(out,1);" : ""}
const started=performance.now(),result=${sink === "utf16" ? "JSON.stringify" : "stringifyToBuffer"}(values),elapsedMs=performance.now()-started;
${diagnostic ? "snap(out,0);" : ""}
const counters={};${diagnostic ? `const names=${JSON.stringify(fields)};for(let i=0;i<names.length;i++)counters[names[i]]=out[i*2]+out[i*2+1]*4294967296;` : ""}
const text=${sink === "utf16" ? "result" : "result.toString('utf8')"};
let hash=2166136261;for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
console.log(JSON.stringify({elapsedMs,counters,length:text.length,hash:hash>>>0}));`;
                const input = join(out, name + ".mjs"),
                    binary =
                        input +
                        (process.platform === "win32" ? ".exe" : ".bin");
                writeFileSync(input, source);
                const env = {
                    ...process.env,
                    NONA_MEMORY_DIAGNOSTICS: diagnostic ? "1" : "0",
                    NONA_JSON_NUMBER_OUTPUT: mode,
                    NONA_JSON_BUFFER: "contiguous",
                    NONA_JSON_RESERVATION: "adaptive",
                    NONA_CACHE_DIR: join(out, "cache"),
                };
                writeFileSync(
                    join(out, name + "-build.txt"),
                    run(
                        process.execPath,
                        [
                            "dist/cli.js",
                            "build",
                            input,
                            "--module",
                            "--target",
                            process.platform === "win32"
                                ? "win32-x64"
                                : "linux-x64",
                            "-o",
                            binary,
                        ],
                        env,
                    ),
                );
                const samples = [];
                for (let i = 0; i < (smoke || diagnostic ? 1 : 7); i++) {
                    const raw = run(binary, [], env);
                    writeFileSync(join(out, `${name}-${i}.json`), raw);
                    const sample = JSON.parse(raw),
                        key = workload;
                    const signature = `${sample.length}:${sample.hash}`;
                    if (expected.has(key) && expected.get(key) !== signature)
                        throw new Error(`Output mismatch: ${name}`);
                    expected.set(key, signature);
                    samples.push(sample);
                }
                rows.push({ workload, sink, mode, diagnostic, samples });
                save("rows.json", rows);
            }
const median = (values) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
let report = `# JSON numeric direct-output comparison\n\n${smoke ? "SMOKE ONLY: validates tooling; not performance acceptance evidence." : "Hosted paired comparison; raw samples and identity accompany this report."}\n\nBaseline restores managed string staging using the identical shared formatter. Production timing and instrumented counts are separate processes. Tick measurements include timer overhead and are upper bounds, not cycle-accurate attribution. Selection and emission costs use the same deterministic corpus, including notation neighbours and tie cases in mixed objects. Non-finite JSON values bypass the formatter. Integer arrays are the control.\n\n| Workload | Sink | Mode | Median ms | Managed allocations | Temporary numeric strings | Digit selections | Selection ms | Emission ms | Emitted bytes | Temporary copy bytes | Builder numeric copy bytes | Growth copy bytes | Final copy bytes |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
for (const row of rows.filter((r) => !r.diagnostic)) {
    const c = rows.find(
        (r) =>
            r.diagnostic &&
            r.workload === row.workload &&
            r.sink === row.sink &&
            r.mode === row.mode,
    ).samples[0].counters;
    const ms = (ticks) =>
        c.numberClockFrequency
            ? ((ticks * 1000) / c.numberClockFrequency).toFixed(3)
            : "0";
    report += `| ${row.workload} | ${row.sink} | ${row.mode} | ${median(row.samples.map((s) => s.elapsedMs)).toFixed(3)} | ${c.managedAllocations} | ${c.numberTemporaryStrings} | ${c.numberSelections} | ${ms(c.numberSelectionTicks)} | ${ms(c.numberEmissionTicks)} | ${c.numberEmittedBytes} | ${c.numberTemporaryCopied} | ${c.numberBuilderCopied} | ${c.builderCopied} | ${c.finalCopied} |\n`;
}
writeFileSync(join(out, "report.md"), report);
console.log(report);
