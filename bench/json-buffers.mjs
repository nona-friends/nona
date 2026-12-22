// Independent native growth/reservation experiment. Full runs are hosted only.
import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus, totalmem } from "node:os";
import { diagnosticSource, sampleProcess, sha256 } from "./lib/json-memory.mjs";
import { memoryDiagnosticFields } from "../dist/src/runtime/memory-diagnostics.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2),
    smoke = args.includes("--smoke");
const at = args.indexOf("--out");
if (
    at < 0 ||
    !args[at + 1] ||
    args.some((v, i) => !["--smoke", "--out"].includes(v) && i !== at + 1)
)
    throw new Error(
        "Usage: node bench/json-buffers.mjs [--smoke] --out work/UNIQUE",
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
    throw new Error(
        "Full comparisons require GitHub-hosted Linux x64; use --smoke locally",
    );
const out = resolve(root, args[at + 1]),
    rel = relative(root, out);
if (!rel || rel.startsWith("..") || isAbsolute(rel) || existsSync(out))
    throw new Error("Output must be a fresh directory inside this checkout");
mkdirSync(out, { recursive: true });
const save = (name, value) =>
    writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");
process.on("uncaughtExceptionMonitor", (error) =>
    save("failure.json", {
        at: new Date().toISOString(),
        message: error.message,
        stack: error.stack,
    }),
);
const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const fixture = readFileSync(join(root, "bench/real/json-big.mjs"), "utf8");
const scale = smoke ? "0.0001" : "1",
    runs = smoke ? 1 : 10;
const strategies = ["contiguous", "segmented"].flatMap((growth) =>
    ["current", "adaptive"].map((reservation) => ({ growth, reservation })),
);
// Equal string-content bytes; only the field distribution differs. Structural
// overhead is reported in outputUnits, never silently included in contentBytes.
function asciiSource(split, diagnostic) {
    const contentBytes = smoke ? 32768 : 20 * 1024 * 1024;
    const fields = split ? contentBytes / 64 : 1,
        length = split ? 64 : contentBytes;
    return `
const native=globalThis.__nonaMemoryDiagnostic,out=new Uint32Array(${memoryDiagnosticFields.length * 2});
const names=${JSON.stringify(memoryDiagnosticFields)};
function snap(){if(!native)return null;native(out,0);const v={};for(let i=0;i<names.length;i++)v[names[i]]=out[i*2]+out[i*2+1]*4294967296;return v}
const value={};for(let i=0;i<${fields};i++)value['f'+i]='a'.repeat(${length});
${diagnostic ? `console.error('@json-memory '+JSON.stringify({event:'begin',phase:'stringify',at:Date.now()}));if(native)native(out,1);` : ""}
const t=performance.now(),text=JSON.stringify(value),elapsedMs=performance.now()-t;
${diagnostic ? `console.error('@json-memory '+JSON.stringify({event:'end',phase:'stringify',at:Date.now(),elapsedMs,before:snap()}));` : ""}
let hash=2166136261;for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
const parsed=JSON.parse(text);let check=0;for(let i=0;i<${fields};i++){const key='f'+i;if(parsed[key]!==value[key])throw new Error('parsed value mismatch');check+=parsed[key].length}
console.log(JSON.stringify({stringify:elapsedMs,contentBytes:${contentBytes},outputUnits:text.length,fields:${fields},check,hash:hash>>>0}));
`;
}
const segmentBytes = Number(process.env.NONA_JSON_SEGMENT_BYTES ?? 16384);
if (![4096, 16384, 65536, 262144].includes(segmentBytes))
    throw new Error("Invalid segment size");
const workloads = [
    {
        name: "long-ascii",
        source: asciiSource(false, false),
        diagnostic: asciiSource(false, true),
    },
    {
        name: "short-ascii",
        source: asciiSource(true, false),
        diagnostic: asciiSource(true, true),
    },
    {
        name: "json-big",
        source: fixture,
        diagnostic:
            diagnosticSource(fixture, "events", memoryDiagnosticFields).source +
            `
// Verify after all phase markers; do not extend the generated graph's lifetime.
function __jbHash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h>>>0}
console.error('@json-verify '+JSON.stringify({compact:__jbHash(text),parsed:__jbHash(JSON.stringify(parsed)),pretty:__jbHash(pretty)}));
`,
    },
    {
        name: "small-json",
        source: readFileSync(join(root, "bench/11_json.mjs"), "utf8"),
    },
];
save("identity.json", {
    date: new Date().toISOString(),
    smoke,
    runs,
    scale,
    smallJsonScale: smoke ? "0.0001" : "0.1",
    commit: git("rev-parse", "HEAD"),
    status: git("status", "--porcelain"),
    fixtureSha256: sha256(fixture),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: cpus(),
    totalmem: totalmem(),
    runner: process.env.RUNNER_NAME,
    environment: process.env.RUNNER_ENVIRONMENT,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    strategies,
    segmentBytes,
    sources: Object.fromEntries(
        [
            "src/backend/x64/codegen.ts",
            "src/runtime/json.ts",
            "src/runtime/json-builder.ts",
            "src/runtime/json-stringify.ts",
            "src/runtime/abi.ts",
            "src/runtime/string-builder.ts",
            "src/runtime/exceptions.ts",
            "bench/json-buffers.mjs",
        ].map((name) => [name, sha256(readFileSync(join(root, name)))]),
    ),
});
writeFileSync(join(out, "source.patch"), git("diff", "HEAD"));
const rows = [],
    expected = new Map();
for (const strategy of strategies)
    for (const workload of workloads) {
        const name = `${workload.name}-${strategy.growth}-${strategy.reservation}`;
        const env = {
            ...process.env,
            SCALE:
                workload.name === "small-json"
                    ? smoke
                        ? "0.0001"
                        : "0.1"
                    : scale,
            NONA_JSON_BUFFER: strategy.growth,
            NONA_JSON_RESERVATION: strategy.reservation,
            NONA_JSON_SEGMENT_BYTES: String(segmentBytes),
            NONA_CACHE_DIR: join(out, "cache"),
        };
        const input = join(out, name + ".mjs");
        writeFileSync(input, workload.source);
        const cwd = join(out, name, "cwd");
        mkdirSync(cwd, { recursive: true });
        function build(source, diagnostics) {
            const binary =
                source + (process.platform === "win32" ? ".exe" : ".bin");
            const r = spawnSync(
                process.execPath,
                [
                    join(root, "dist/cli.js"),
                    "build",
                    source,
                    "--module",
                    "--target",
                    process.platform === "win32" ? "win32-x64" : "linux-x64",
                    "-o",
                    binary,
                ],
                {
                    cwd: root,
                    env: {
                        ...env,
                        NONA_MEMORY_DIAGNOSTICS: diagnostics ? "1" : "0",
                    },
                    encoding: "utf8",
                    windowsHide: true,
                    timeout: 300000,
                },
            );
            writeFileSync(
                binary + ".build.txt",
                (r.stdout ?? "") + (r.stderr ?? ""),
            );
            save(name + (diagnostics ? "-events" : "") + "-build.json", {
                status: r.status,
                signal: r.signal,
                error: r.error?.message ?? null,
                sourceSha256: sha256(readFileSync(source)),
                binarySha256:
                    r.status === 0 ? sha256(readFileSync(binary)) : null,
            });
            if (r.error || r.status !== 0) throw r.error ?? new Error(r.stderr);
            return binary;
        }
        function verify(stdout) {
            const data = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
            const identity =
                workload.name === "json-big"
                    ? {
                          bytes: data.bytes,
                          check: data.check,
                          fileSha256: sha256(
                              readFileSync(join(cwd, "../build/json-big.json")),
                          ),
                      }
                    : Object.fromEntries(
                          Object.entries(data).filter(
                              ([key]) => !["stringify", "parse"].includes(key),
                          ),
                      );
            if (!expected.has(workload.name))
                expected.set(workload.name, JSON.stringify(identity));
            if (JSON.stringify(identity) !== expected.get(workload.name))
                throw new Error("Output/checksum mismatch: " + name);
            return { data, identity };
        }
        // Node establishes values/checksum, outside the native timing measurements.
        const oracle = spawnSync(process.execPath, [input], {
            cwd,
            env,
            encoding: "utf8",
            windowsHide: true,
            timeout: 600000,
        });
        writeFileSync(join(cwd, "oracle.stdout.txt"), oracle.stdout ?? "");
        writeFileSync(join(cwd, "oracle.stderr.txt"), oracle.stderr ?? "");
        save(name + "-oracle-status.json", {
            status: oracle.status,
            signal: oracle.signal,
            error: oracle.error?.message ?? null,
        });
        if (oracle.error || oracle.status !== 0)
            throw oracle.error ?? new Error(oracle.stderr);
        verify(oracle.stdout);
        const binary = build(input, false);
        const production = [];
        // Keep successful samples even when a later sample or diagnostic fails.
        const row = { workload: workload.name, ...strategy, production };
        rows.push(row);
        for (let run = 0; run < runs; run++) {
            const rssFile = join(cwd, `run-${run}.peak-rss-kib.txt`);
            const r = spawnSync(
                process.platform === "linux" ? "/usr/bin/time" : binary,
                process.platform === "linux"
                    ? ["-f", "%M", "-o", rssFile, binary]
                    : [],
                {
                    cwd,
                    env,
                    encoding: "utf8",
                    windowsHide: true,
                    timeout: 600000,
                },
            );
            writeFileSync(join(cwd, `run-${run}.stdout.txt`), r.stdout ?? "");
            writeFileSync(join(cwd, `run-${run}.stderr.txt`), r.stderr ?? "");
            save(name + `-run-${run}-status.json`, {
                status: r.status,
                signal: r.signal,
                error: r.error?.message ?? null,
            });
            if (r.error || r.status !== 0) throw r.error ?? new Error(r.stderr);
            production.push({
                run,
                ...verify(r.stdout),
                peakRss:
                    process.platform === "linux"
                        ? Number(readFileSync(rssFile, "utf8")) * 1024
                        : null,
            });
            save("comparison.json", rows);
        }
        let diagnostic;
        if (workload.diagnostic) {
            const diagInput = join(out, name + "-events.mjs");
            writeFileSync(diagInput, workload.diagnostic);
            const diagBinary = build(diagInput, true);
            diagnostic = await sampleProcess(diagBinary, [], {
                cwd,
                env,
                evidencePath: join(out, name + "-events.raw.json"),
            });
            verify(diagnostic.stdout);
            if (workload.name === "json-big") {
                const oracle = spawnSync(process.execPath, [diagInput], {
                    cwd,
                    env,
                    encoding: "utf8",
                    windowsHide: true,
                    timeout: 600000,
                });
                writeFileSync(
                    join(cwd, "oracle-events.stderr.txt"),
                    oracle.stderr ?? "",
                );
                writeFileSync(
                    join(cwd, "oracle-events.stdout.txt"),
                    oracle.stdout ?? "",
                );
                save(name + "-oracle-events-status.json", {
                    status: oracle.status,
                    signal: oracle.signal,
                    error: oracle.error?.message ?? null,
                });
                if (oracle.error || oracle.status !== 0)
                    throw oracle.error ?? new Error(oracle.stderr);
                const hashes = (stderr) =>
                    JSON.parse(
                        stderr
                            .split(/\r?\n/)
                            .find((line) => line.startsWith("@json-verify "))
                            .slice(13),
                    );
                const actual = hashes(diagnostic.stderr),
                    wanted = hashes(oracle.stderr);
                if (
                    JSON.stringify(actual) !== JSON.stringify(wanted) ||
                    actual.compact !== actual.parsed
                )
                    throw new Error(
                        "Compact/parsed/pretty hash mismatch: " + name,
                    );
            }
            save(name + "-events.json", diagnostic);
        }
        row.phases = diagnostic?.markers
            .filter((m) => m.event === "end")
            .map((m) => {
                const begin = diagnostic.markers.find(
                    (x) => x.event === "begin" && x.phase === m.phase,
                );
                const samples = diagnostic.samples.filter(
                    (s) => s.at >= begin.at && s.at <= m.at,
                );
                return {
                    ...m,
                    sampledPeakRss: samples.length
                        ? Math.max(...samples.map((s) => s.rss))
                        : null,
                    sampleCount: samples.length,
                };
            });
        save("comparison.json", rows);
    }
if (
    sha256(readFileSync(join(root, "bench/real/json-big.mjs"))) !==
    sha256(fixture)
)
    throw new Error("Published fixture changed");
console.log(
    JSON.stringify({
        out,
        smoke,
        comparisons: rows.length,
        checksumsVerified: true,
    }),
);
