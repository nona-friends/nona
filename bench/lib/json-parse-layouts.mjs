import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    appendFileSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { sha256 } from "./json-memory.mjs";
import { median } from "./json-memory-report.mjs";

// Keep key-cache pressure and document size constant. Rank selects one
// permutation of the eight fields, with the first key changing fastest.
function order(rank) {
    const keys = [0, 1, 2, 3, 4, 5, 6, 7],
        result = [];
    while (keys.length) {
        const index = rank % keys.length;
        rank = Math.floor(rank / keys.length);
        result.push(keys.splice(index, 1)[0]);
    }
    return result;
}

export function writeFixture(file, targetBytes, variants) {
    const orders = Array.from({ length: variants }, (_, i) => order(i));
    // Each seven-digit value gives a 106-byte row including its separator.
    const records = Math.floor((targetBytes - 1) / 106);
    writeFileSync(file, "[");
    let chunk = "";
    for (let i = 0; i < records; i++) {
        const row = {};
        for (const k of orders[i % variants])
            row["k" + k] = 1000000 + 8 * i + k;
        chunk += (i ? "," : "") + JSON.stringify(row);
        if (chunk.length >= 65536) {
            appendFileSync(file, chunk);
            chunk = "";
        }
    }
    appendFileSync(file, chunk + "]");
    const input = readFileSync(file);
    if (input.length !== records * 106 + 1)
        throw new Error("Fixture width changed");
    return { records, bytes: input.length, variants, sha256: sha256(input) };
}

function program(diagnostic, fields, parser) {
    const counters = [
        ...parser,
        "managedAllocations",
        "nativeAllocations",
        "managedRequestedTotal",
    ].map((name) => {
        const bank = parser.includes(name) ? "keys" : "memory";
        const i = 2 * (bank === "keys" ? parser : fields).indexOf(name);
        return `${name}:${bank}[${i}]+${bank}[${i + 1}]*4294967296`;
    });
    return `
import { readFileSync } from "node:fs";
const text = readFileSync("input.json", "utf8");
${
    diagnostic
        ? `const snap = globalThis.__nonaMemoryDiagnostic;
const memory = new Uint32Array(${fields.length * 2}), keys = new Uint32Array(${fields.length * 2});
snap(memory, 1);`
        : ""
}
const start = performance.now();
const rows = JSON.parse(text);
const elapsedMs = performance.now() - start;
${diagnostic ? "snap(memory, 0); snap(keys, 4);" : ""}
let check = rows[rows.length-1].k7;
for (let i = 0; i < rows.length; i += 1000) check += rows[i].k0 + rows[i].k4;
const verify = process.env.VERIFY_LAYOUT === "1";
if (verify && JSON.stringify(rows) !== text) throw new Error("Round trip mismatch");
console.log(JSON.stringify({records:rows.length,bytes:text.length,elapsedMs,check,verify,
    counters:${diagnostic ? "{" + counters.join(",") + "}" : "null"}}));
`;
}

function execute(cwd, name, cmd, args, env, verify) {
    const rssFile = join(cwd, name + ".rss-kib.txt");
    const linux = process.platform === "linux";
    const started = performance.now();
    const result = spawnSync(
        linux ? "/usr/bin/time" : cmd,
        linux ? ["-f", "%M", "-o", rssFile, cmd, ...args] : args,
        {
            cwd,
            env: { ...env, VERIFY_LAYOUT: verify ? "1" : "0" },
            encoding: "utf8",
            windowsHide: true,
            timeout: 600000,
        },
    );
    const wallMs = performance.now() - started;
    writeFileSync(
        join(cwd, name + ".json"),
        JSON.stringify(
            {
                wallMs,
                status: result.status,
                signal: result.signal,
                error: result.error?.message,
                stdout: result.stdout,
                stderr: result.stderr,
            },
            null,
            2,
        ),
    );
    if (result.error || result.status !== 0)
        throw result.error ?? new Error(result.stderr);
    const peakRss = linux ? Number(readFileSync(rssFile, "utf8")) * 1024 : null;
    if (linux && !(peakRss > 0)) throw new Error("Missing peak RSS");
    const data = JSON.parse(result.stdout);
    if (
        data.verify !== verify ||
        !Number.isFinite(data.elapsedMs) ||
        !(data.elapsedMs > 0) ||
        !Number.isFinite(data.check)
    )
        throw new Error("Invalid parse metrics");
    return {
        ...data,
        wallMs,
        peakRss,
        bytesPerSecond: (data.bytes * 1000) / data.elapsedMs,
    };
}

export function layoutOrder(mode, run, paired) {
    if (!paired || mode !== "production") return [mode];
    return run % 2 ? [mode, "base"] : ["base", mode];
}

export function compareLayoutPairs(pairs, fixture, runs, smoke) {
    assert.equal(pairs.length, runs, "Missing PR base samples");
    for (const [i, pair] of pairs.entries()) {
        assert.equal(pair.run, i);
        assert.equal(pair.first, layoutOrder("production", i, true)[0]);
        for (const row of [pair.base, pair.production]) {
            assert.equal(row.verify, false);
            assert.equal(row.counters, null);
            for (const key of ["check", "bytes", "records"])
                assert.equal(row[key], fixture[key]);
            assert.ok(Number.isFinite(row.elapsedMs) && row.elapsedMs > 0);
            assert.equal(
                row.bytesPerSecond,
                (row.bytes * 1000) / row.elapsedMs,
            );
            assert.ok(
                Number.isFinite(row.bytesPerSecond) && row.bytesPerSecond > 0,
            );
            if (!smoke || row.peakRss !== null)
                assert.ok(Number.isFinite(row.peakRss) && row.peakRss > 0);
        }
    }
    function stats(mode) {
        const rates = pairs.map((p) => p[mode].bytesPerSecond);
        const rss = pairs.map((p) => p[mode].peakRss);
        return {
            medianBytesPerSecond: median(rates),
            medianPeakRss: rss.every((x) => x === null) ? null : median(rss),
            min: Math.min(...rates),
            max: Math.max(...rates),
        };
    }
    return {
        base: stats("base"),
        production: stats("production"),
        medianRatio: median(
            pairs.map(
                (p) => p.production.bytesPerSecond / p.base.bytesPerSecond,
            ),
        ),
    };
}

export function measureLayouts({
    out,
    smoke,
    runs,
    save,
    build,
    layoutBase,
    productionEnv,
    memoryDiagnosticFields,
    jsonParseDiagnosticFields,
}) {
    const fixtures = {},
        binaries = {},
        summary = [],
        samples = [];
    const suffix = process.platform === "win32" ? ".exe" : ".bin";
    for (const mode of ["production", "diagnostic"]) {
        const diagnostic = mode === "diagnostic";
        const input = join(out, mode + ".mjs");
        const binary = join(out, mode + suffix);
        const source = program(
            diagnostic,
            memoryDiagnosticFields,
            jsonParseDiagnosticFields,
        );
        writeFileSync(input, source);
        build(input, binary, diagnostic);
        binaries[mode] = {
            binary,
            sourceSha256: sha256(source),
            binarySha256: sha256(readFileSync(binary)),
        };
    }
    save("binaries.json", binaries);
    const baseBinary = join(out, "base" + suffix);
    const pairs = {};
    if (layoutBase) {
        const input = join(out, "production.mjs");
        layoutBase.build(input, baseBinary);
        save("base-binary.json", {
            commit: layoutBase.commit,
            candidate: layoutBase.candidate,
            sourceSha256: sha256(readFileSync(input)),
            binarySha256: sha256(readFileSync(baseBinary)),
        });
    }
    for (const [layout, variants] of [
        ["homogeneous", 1],
        ["alternating", 2],
        ["polymorphic", 1024],
    ]) {
        for (const targetBytes of smoke ? [16384] : [1e6, 10e6, 20e6, 100e6]) {
            const id = layout + "-" + targetBytes;
            const cwd = join(out, id);
            mkdirSync(cwd);
            const file = join(cwd, "input.json");
            const fixture = writeFixture(file, targetBytes, variants);
            const oracle = execute(
                cwd,
                "node-verify",
                process.execPath,
                [join(out, "production.mjs")],
                productionEnv,
                true,
            );
            if (
                fixture.records !== oracle.records ||
                fixture.bytes !== oracle.bytes
            )
                throw new Error("Node fixture mismatch");
            fixtures[id] = { ...fixture, check: oracle.check };
            save("fixtures.json", fixtures);
            for (const [mode, { binary }] of Object.entries(binaries)) {
                const rows = [];
                const paired = !!layoutBase && mode === "production";
                if (paired) pairs[id] = [];
                for (let i = 0; i <= runs; i++) {
                    const verify = i === runs;
                    const order = layoutOrder(mode, i, paired);
                    const results = {};
                    for (const name of order) {
                        const row = execute(
                            cwd,
                            name + "-" + (verify ? "verify" : i),
                            name === "base" ? baseBinary : binary,
                            [],
                            productionEnv,
                            verify,
                        );
                        if (
                            row.check !== oracle.check ||
                            row.records !== oracle.records ||
                            row.bytes !== oracle.bytes
                        )
                            throw new Error(
                                "Parse result differs from Node for " +
                                    id +
                                    " " +
                                    name,
                            );
                        results[name] = row;
                    }
                    const data = results[mode];
                    if (
                        mode === "diagnostic" &&
                        (!(data.counters.managedAllocations > 0) ||
                            data.counters.forcedCollections !== 0 ||
                            Object.values(data.counters).some(
                                (x) => !Number.isSafeInteger(x) || x < 0,
                            ))
                    )
                        throw new Error("Invalid diagnostic counters");
                    if (verify) continue;
                    if (paired) {
                        pairs[id].push({ run: i, first: order[0], ...results });
                        save("base-pairs.json", pairs);
                    }
                    rows.push(data);
                    samples.push({ id, mode, run: i, ...data });
                    save("samples.json", samples);
                }
                const counters = rows[0].counters;
                summary.push({
                    id,
                    mode,
                    runs,
                    medianBytesPerSecond: median(
                        rows.map((row) => row.bytesPerSecond),
                    ),
                    medianPeakRss:
                        rows[0].peakRss === null
                            ? null
                            : median(rows.map((row) => row.peakRss)),
                    medianCounters:
                        counters &&
                        Object.fromEntries(
                            Object.keys(counters).map((key) => [
                                key,
                                median(rows.map((row) => row.counters[key])),
                            ]),
                        ),
                });
                save("summary.json", summary);
            }
            if (sha256(readFileSync(file)) !== fixture.sha256)
                throw new Error("Fixture changed during measurement");
        }
    }
    console.log(
        JSON.stringify({ out, smoke, samples: samples.length, verified: true }),
    );
}
