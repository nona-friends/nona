// Opt-in JSON quote scanner comparison (#734). Build first.
import { scannerSummary } from "./json-scanner-report.mjs";
import { createProbe } from "./json-quote-probe.mjs";
import { baseImages } from "../dist/src/backend/x64/base-image.js";
import { compile } from "../dist/src/compiler.js";
import { requireHostTarget } from "../dist/src/target.js";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { cpus, release } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const outArg = args.find((arg) => arg.startsWith("--out="))?.slice(6);
const scanners = (
    args.find((arg) => arg.startsWith("--scanners="))?.slice(11) ??
    "scalar,swar,simd,auto"
).split(",");
if (
    !outArg ||
    scanners.some(
        (scanner) => !["scalar", "swar", "simd", "auto"].includes(scanner),
    ) ||
    new Set(scanners).size !== scanners.length ||
    args.some(
        (arg) =>
            arg !== "--smoke" &&
            !arg.startsWith("--out=") &&
            !arg.startsWith("--scanners="),
    )
)
    throw new Error(
        "Usage: node bench/json-scanners.mjs [--smoke] [--scanners=scalar,swar,simd,auto] --out=work/UNIQUE",
    );
if (
    !smoke &&
    !(
        process.env.GITHUB_ACTIONS === "true" &&
        process.env.RUNNER_ENVIRONMENT === "github-hosted"
    )
)
    throw new Error(
        "Full runs require a GitHub-hosted runner; use --smoke locally",
    );

const out = resolve(root, outArg);
const rel = relative(root, out);
if (!rel || rel.startsWith("..") || isAbsolute(rel) || existsSync(out))
    throw new Error("Output must be a fresh directory inside this checkout");
mkdirSync(out, { recursive: true });
const source = `
import {readFileSync,writeFileSync} from 'node:fs';
import {stringifyToBuffer} from 'nona:json';
const input=JSON.parse(readFileSync('input.json','utf8'));
const iterations=Number(process.env.QUOTE_ITERATIONS);
const trials=Number(process.env.QUOTE_TRIALS);
function measure(fn,file){
    const first=performance.now();
    let result=fn(input);
    const firstMs=performance.now()-first;
    const times=[];
    for(let trial=0;trial<trials;trial++){
        const start=performance.now();
        for(let i=0;i<iterations;i++)result=fn(input);
        times.push(performance.now()-start);
    }
    writeFileSync(file,result);
    return {firstMs,times};
}
const units=measure(JSON.stringify,'units.json');
const bytes=measure(stringifyToBuffer,'bytes.json');
console.log(JSON.stringify({units,bytes}));
`;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const target = requireHostTarget();
const sizes = smoke
    ? [8, 1024]
    : [8, 16, 32, 64, 128, 256, 1024, 4096, 16384, 65536, 262144, 1048576];
const frequencies = smoke ? [0, 0.5] : [0, 0.001, 0.01, 0.1, 0.5];
const alphabets = {
    ascii: "abcdefghijklmnopqrstuvwxyz",
    latin1: "éàüÿ",
    cyrillic: "Кириллица",
    // Keep the two CJK groups on opposite sides of the old 0x8000 cutoff.
    "cjk-low": "中文日本字",
    "cjk-high": "龍語鷹龜",
    mixed: "aéж中龍",
};
const escapes = ['"', "\\", "\n", "\0", "\ud800", "\udfff"];

function workload(inputBytes, frequency, alphabet) {
    const length = inputBytes / 2;
    const count = Math.round(length * frequency);
    const safe = alphabets[alphabet];
    const units = [];
    let inserted = 0;
    for (let i = 0; i < length; i++) {
        // Spread exactly count escapes across length units without a PRNG.
        if (Math.floor(((i + 1) * count) / length) > inserted)
            units.push(escapes[inserted++ % escapes.length]);
        else units.push(safe[i % safe.length]);
    }
    if (alphabet === "mixed") {
        // Add valid pairs in safe slots without changing the escape count.
        for (let i = 0; i + 1 < length; i += 4)
            if (safe.includes(units[i]) && safe.includes(units[i + 1])) {
                units[i] = "\ud83d";
                units[i + 1] = "\ude00";
            }
    }
    return units.join("");
}

function isEscape(code) {
    return code < 32 || code === 34 || code === 92;
}
function isPair(input, i) {
    const high = input.charCodeAt(i);
    const low = input.charCodeAt(i + 1);
    return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}
function describe(input) {
    let escaped = 0;
    let surrogateUnits = 0;
    let highUnits = 0;
    for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        if (code >= 0x8000) highUnits++;
        if (code >= 0xd800 && code <= 0xdfff) {
            surrogateUnits++;
            if (!isPair(input, i) && !isPair(input, i - 1)) escaped++;
        } else if (isEscape(code)) escaped++;
    }
    return {
        inputUnits: input.length,
        inputUtf16Bytes: input.length * 2,
        inputUtf8Bytes: Buffer.byteLength(input),
        escapedUnits: escaped,
        escapeDensity: escaped / input.length,
        surrogateUnits,
        highUnits,
    };
}
function stats(samples) {
    const sorted = [...samples].sort((a, b) => a - b);
    return {
        min: sorted[0],
        median: sorted[sorted.length >> 1],
        max: sorted.at(-1),
    };
}
const probe = createProbe(out, scanners);
const trials = smoke ? 5 : 9;
const setup = probe.run("", smoke ? 20000 : 200000, trials, false, true);
for (const row of setup) row.statsNs = stats(row.nsPerCall);
const report = {
    commit: git("rev-parse", "HEAD"),
    status: git("status", "--porcelain"),
    date: new Date().toISOString(),
    node: process.version,
    target,
    cpu: cpus()[0].model,
    release: release(),
    smoke,
    scanners,
    sizes,
    frequencies,
    buffer: "contiguous",
    simdMinUnits: probe.threshold,
    avx2Supported: probe.avx2,
    setup,
    writers: [],
    runtimeSha256: sha256(
        readFileSync(new URL("../dist/src/runtime/json.js", import.meta.url)),
    ),
    configSha256: sha256(
        readFileSync(new URL("../dist/src/runtime/abi.js", import.meta.url)),
    ),
    probeSha256: sha256(
        readFileSync(new URL("./json-quote-probe.mjs", import.meta.url)),
    ),
    runId: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    segmentBytes: 16384,
    driverSha256: sha256(source),
    benchmarkSha256: sha256(readFileSync(fileURLToPath(import.meta.url))),
    binaries: {},
    rows: [],
};
const save = () =>
    writeFileSync(
        join(out, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
writeFileSync(join(out, "driver.mjs"), source);
writeFileSync(join(out, "source.patch"), git("diff", "HEAD"));
// Keep the full prelude for only one compiler variant in memory at a time.
Object.assign(process.env, {
    NONA_JSON_BUFFER: report.buffer,
    NONA_JSON_RESERVATION: "adaptive",
    NONA_JSON_SEGMENT_BYTES: String(report.segmentBytes),
    NONA_MEMORY_DIAGNOSTICS: "0",
});
const variants = scanners.includes("auto")
    ? [...scanners, "auto-current"]
    : scanners;
for (const scanner of variants) {
    const reservation = scanner === "auto-current" ? "current" : "adaptive";
    process.env.NONA_JSON_RESERVATION = reservation;
    if (scanner.startsWith("auto")) delete process.env.NONA_JSON_SCANNER;
    else process.env.NONA_JSON_SCANNER = scanner;
    const compiled = compile(source, {
        fileName: join(out, "driver.mjs"),
        module: true,
        target,
    });
    baseImages.clear();
    if (!compiled.ok) throw new Error(JSON.stringify(compiled));
    const binary = scanner + (process.platform === "win32" ? ".exe" : ".bin");
    writeFileSync(join(out, binary), compiled.image);
    if (process.platform !== "win32") chmodSync(join(out, binary), 0o755);
    report.binaries[scanner] = {
        binary,
        reservation,
        bytes: compiled.image.length,
        sha256: sha256(compiled.image),
    };
}
if (report.binaries.swar) {
    for (const binary of Object.values(report.binaries))
        if (binary.reservation === "adaptive")
            binary.deltaFromSwar = binary.bytes - report.binaries.swar.bytes;
}
save();
// Concentrate native writer samples around both dispatch thresholds. Keep
// the allocation-heavy end-to-end matrix separate from these short probes.
const writerSizes = smoke
    ? [14, 16, 18, 30, 32, 34, 128]
    : [8, 14, 16, 18, 24, 30, 32, 34, 48, 62, 64, 66, 128, 256, 1024];
for (const size of writerSizes) {
    for (const alphabet of smoke
        ? ["ascii", "cjk-low", "cjk-high", "mixed"]
        : Object.keys(alphabets)) {
        for (const frequency of smoke ? [0, 0.5] : frequencies) {
            if (
                smoke &&
                size !== 128 &&
                (alphabet !== "ascii" || frequency !== 0)
            )
                continue;
            const input = workload(size, frequency, alphabet);
            const iterations = Math.min(
                smoke ? 20000 : 100000,
                Math.ceil((smoke ? 800000 : 4000000) / size),
            );
            const timed = probe.run(input, iterations, trials, false);
            const diagnostics = probe.run(input, 1, 1, true);
            const rows = timed.map((row, i) => {
                const { scanner, form, counts } = diagnostics[i];
                assert.equal(scanner, row.scanner);
                assert.equal(form, row.form);
                return { ...row, statsNs: stats(row.nsPerCall), counts };
            });
            report.writers.push({
                alphabet,
                requestedEscapeDensity: frequency,
                ...describe(input),
                inputJsonSha256: sha256(JSON.stringify(input)),
                rows,
            });
        }
    }
    save();
}
for (const size of sizes)
    for (const frequency of frequencies)
        for (const alphabet of smoke
            ? ["ascii", "mixed"]
            : Object.keys(alphabets)) {
            const input = workload(size, frequency, alphabet);
            const text = JSON.stringify(input);
            const expected = Buffer.from(text);
            const metadata = describe(input);
            assert.equal(metadata.inputUtf16Bytes, size);
            assert.equal(
                metadata.escapedUnits,
                Math.round(metadata.inputUnits * frequency),
            );
            const inputJsonSha256 = sha256(expected);
            const iterations = smoke
                ? 16
                : Math.max(
                      2,
                      Math.min(10000, Math.ceil((4 * 1024 * 1024) / size)),
                  );
            const trials = smoke ? 3 : 5;
            writeFileSync(join(out, "input.json"), expected);
            // Alternate order across cases when both variants run together.
            const order =
                (report.rows.length / variants.length) % 2 === 0
                    ? variants
                    : [...variants].reverse();
            for (const scanner of order) {
                // A successful run must write both files for this variant.
                for (const file of ["units.json", "bytes.json"])
                    writeFileSync(join(out, file), "");
                const run = spawnSync(
                    join(out, report.binaries[scanner].binary),
                    [],
                    {
                        cwd: out,
                        env: {
                            ...process.env,
                            QUOTE_ITERATIONS: String(iterations),
                            QUOTE_TRIALS: String(trials),
                        },
                        encoding: "utf8",
                        windowsHide: true,
                        timeout: 180000,
                    },
                );
                if (run.error || run.status !== 0)
                    throw run.error ?? new Error(run.stderr);
                // Full byte-for-byte validation against Node, after timing.
                for (const file of ["units.json", "bytes.json"])
                    assert.ok(
                        readFileSync(join(out, file)).equals(expected),
                        `Output mismatch: ${scanner}/${alphabet}/${size}/${frequency}/${file}`,
                    );
                const times = JSON.parse(run.stdout);
                for (const { times: samples, firstMs } of [
                    times.units,
                    times.bytes,
                ]) {
                    assert.ok(
                        Number.isFinite(firstMs) &&
                            firstMs >= 0 &&
                            samples.length === trials &&
                            samples.every(
                                (ms) => Number.isFinite(ms) && ms >= 0,
                            ),
                    );
                }
                report.rows.push({
                    scanner,
                    alphabet,
                    requestedEscapeDensity: frequency,
                    ...metadata,
                    inputJsonSha256,
                    outputUnits: text.length,
                    outputUtf8Bytes: expected.length,
                    reservation: report.binaries[scanner].reservation,
                    statsNs: Object.fromEntries(
                        Object.entries(times).map(([form, t]) => [
                            form,
                            stats(t.times.map((ms) => (1e6 * ms) / iterations)),
                        ]),
                    ),
                    iterations,
                    timesMs: times,
                });
            }
            save();
        }
console.log(
    `Validated ${report.rows.length} scanner/workload combinations: ${join(out, "report.json")}`,
);
writeFileSync(join(out, "summary.md"), scannerSummary(report));
