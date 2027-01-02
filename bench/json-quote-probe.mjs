// Isolate the actual writers from JS calls, allocation and builder growth.
// Each process runs one input. Diagnostic images execute each writer once.
import assert from "node:assert/strict";
import {
    jsonScannerOptions,
    RuntimeBuilder,
    slot,
} from "../dist/src/runtime/abi.js";
import { BuilderLayout } from "../dist/src/runtime/string-builder.js";
import {
    emitQuoteBytes,
    emitQuoteUnits,
    quoteVector,
} from "../dist/src/runtime/json.js";
import { linkHost } from "../dist/tests/helpers/program.js";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

function execute(out, name, b) {
    const file = join(
        out,
        name + (process.platform === "win32" ? ".exe" : ".bin"),
    );
    writeFileSync(file, linkHost({ ...b.bundle, entry: "entry" }), {
        mode: 0o755,
    });
    const run = spawnSync(file, [], {
        windowsHide: true,
        timeout: 30000,
        maxBuffer: 64 * 1024 * 1024,
    });
    if (run.error) throw run.error;
    assert.equal(run.status, 0, name + " " + run.signal + " " + run.stderr);
    return run.stdout;
}

function builder(imports) {
    const b = new RuntimeBuilder();
    for (const name of ["ExitProcess", ...imports])
        b.bundle.imports.push({ dll: "KERNEL32.dll", name, symbol: name });
    return b;
}

function write(a, address, size) {
    a.mov("rcx", -11);
    a.callImport("GetStdHandle");
    a.mov("rcx", "rax");
    a.lea("rdx", address);
    a.mov("r8", size);
    a.lea("r9", slot(40));
    a.mov("rax", 0);
    a.store(slot(32), "rax");
    a.callImport("WriteFile");
}

// Executed only on the native x64 host. Require AVX, OSXSAVE, XCR0 XMM+YMM
// state and leaf 7 AVX2 before even emitting the experimental writer.
function hasAvx2(out) {
    if (process.arch !== "x64") return false;
    const b = builder(["GetStdHandle", "WriteFile"]);
    b.fn("entry", process.platform === "win32" ? 72 : 64, (a) => {
        a.store(slot(56), "rbx");
        a.mov("rax", 0);
        a.emit([0x0f, 0xa2]); // cpuid
        a.cmp("rax", 7);
        a.jcc("b", "absent");
        a.mov("rax", 1);
        a.emit([0x0f, 0xa2]);
        a.and("rcx", 0x18000000);
        a.cmp("rcx", 0x18000000);
        a.jcc("ne", "absent");
        a.mov("rcx", 0);
        a.emit([0x0f, 0x01, 0xd0]); // xgetbv
        a.and("rax", 6);
        a.cmp("rax", 6);
        a.jcc("ne", "absent");
        a.mov("rax", 7);
        a.mov("rcx", 0);
        a.emit([0x0f, 0xa2]);
        a.and("rbx", 32);
        a.jcc("e", "absent");
        a.mov("rax", 1);
        a.jmp("done");
        a.label("absent");
        a.mov("rax", 0);
        a.label("done");
        a.load("rbx", slot(56));
        a.store(slot(48), "rax");
        write(a, slot(48), 1);
        a.mov("rcx", 0);
        a.callImport("ExitProcess");
    });
    return execute(out, "features", b).readUInt8() === 1;
}

// Benchmark only. Same predicates, prefix handling and SWAR tail as SSE2.
// YMM0 input, YMM1 mask, YMM2 scratch, YMM3..5 constants.
const wide = {
    units: 16,
    setup(a, bytes) {
        for (const [reg, value] of [
            [3, 34],
            [4, 92],
            [5, bytes ? 3 : 27],
        ]) {
            a.mov("r8", value);
            a.emit([0xc4, 0xc1, 0x79, 0x6e, 0xc0 + 8 * reg]); // vmovd xmmN,r8d
            a.emit([0xc4, 0xe2, 0x7d, 0x79, 0xc0 + 9 * reg]); // vpbroadcastw ymmN,xmmN
        }
    },
    copy(a, bytes, hit) {
        a.emit([0xc4, 0xc1, 0x7e, 0x6f, 0x00]); // vmovdqu ymm0,[r8]
        a.emit([0xc5, 0xed, 0x71, 0xd0, 5]); // vpsrlw ymm2,ymm0,5
        a.emit([0xc5, 0xf5, 0xef, 0xc9]); // vpxor ymm1,ymm1,ymm1
        a.emit([0xc5, 0xf5, 0x75, 0xca]); // vpcmpeqw ymm1,ymm1,ymm2
        if (bytes)
            a.emit([0xc5, 0xed, 0x65, 0xd5]); // vpcmpgtw ymm2,ymm2,ymm5
        else {
            a.emit([0xc5, 0xed, 0x71, 0xd2, 6]);
            a.emit([0xc5, 0xed, 0x75, 0xd5]);
        }
        a.emit([0xc5, 0xf5, 0xeb, 0xca]); // vpor ymm1,ymm1,ymm2
        for (const reg of [3, 4]) {
            a.emit([0xc5, 0xfd, 0x75, 0xd0 + reg]);
            a.emit([0xc5, 0xf5, 0xeb, 0xca]);
        }
        a.emit([0xc5, 0xfd, 0xd7, 0xd1]); // vpmovmskb edx,ymm1
        a.test("rdx", "rdx");
        a.jcc("ne", hit);
        if (bytes) {
            // Lane-local pack duplicates each half. Permute qwords 0,2 into XMM0.
            a.emit([
                0xc5, 0xfd, 0x67, 0xc0, 0xc4, 0xe3, 0xfd, 0x00, 0xc0, 0xd8,
            ]);
        }
        a.emit([0xc4, 0xc1, bytes ? 0x7a : 0x7e, 0x7f, 0x01]); // vmovdqu [r9],x/ymm0
    },
};

const counters = [
    "setups",
    "vectorBlocks",
    "vectorHits",
    "swarBlocks",
    "swarCopies",
    "conservative",
    "scalar",
    "tailCalls",
];
function diagnostic(bytes, length) {
    return (a, event) => {
        function increment(key) {
            a.load("rcx", { rip: key });
            a.add("rcx", 1);
            a.store({ rip: key }, "rcx");
        }
        increment(event);
        if (event === "scalar") {
            const done = a.unique("notTail");
            a.cmp("rax", Math.max(0, length - 3));
            a.jcc("b", done);
            increment("tailCalls");
            a.label(done);
        }
        if (event !== "swarBlocks" || bytes) return;
        // R11 holds the attempted word. Count rejections solely due to
        // the high bit, excluding true exceptions anywhere in the word.
        const done = a.unique("notConservative");
        a.mov("rcx", 0x8000800080008000n);
        a.test("rcx", "r11");
        a.jcc("e", done);
        for (let i = 0; i < 4; i++) {
            a.mov("rcx", "r11");
            if (i) a.shr("rcx", 16 * i);
            a.and("rcx", 65535);
            a.cmp("rcx", 32);
            a.jcc("b", done);
            for (const c of [34, 92]) {
                a.cmp("rcx", c);
                a.jcc("e", done);
            }
            a.shr("rcx", 11);
            a.cmp("rcx", 27);
            a.jcc("e", done);
        }
        increment("conservative");
        a.label(done);
    };
}
export function createProbe(out, scanners, utf8Thresholds = []) {
    const avx2 = hasAvx2(out);
    const options = new Map();
    const previous = process.env.NONA_JSON_SCANNER;
    try {
        for (const name of scanners) {
            if (name === "auto") delete process.env.NONA_JSON_SCANNER;
            else process.env.NONA_JSON_SCANNER = name;
            options.set(name, jsonScannerOptions());
        }
    } finally {
        if (previous === undefined) delete process.env.NONA_JSON_SCANNER;
        else process.env.NONA_JSON_SCANNER = previous;
    }
    if (avx2 && options.has("simd"))
        options.set("avx2", { swar: true, simdMinUnits: 16, vector: wide });
    const auto = options.get("auto");
    if (utf8Thresholds.length) assert.ok(auto);
    const byteOptions = new Map(
        utf8Thresholds.map((threshold) => [
            "auto-" + threshold,
            { ...auto, simdMinUnits: threshold },
        ]),
    );
    function run(input, iterations, trials, instrument, setup = false) {
        const b = builder([
            "GetStdHandle",
            "WriteFile",
            "QueryPerformanceFrequency",
            "QueryPerformanceCounter",
        ]);
        const record = Buffer.alloc(10 + 2 * input.length);
        record.writeBigUInt64LE(BigInt(input.length), 2);
        record.write(input, 10, "utf16le");
        b.data("input", record);
        const expected = JSON.stringify(input);
        assert.ok(input.length <= 512);
        if (instrument)
            for (const key of counters) b.data(key, Buffer.alloc(8), ".data");
        const tasks = [];
        for (const bytes of [false, true]) {
            const selected = bytes && byteOptions.size ? byteOptions : options;
            const variants = setup ? ["empty", "setup"] : [...selected.keys()];
            for (const scanner of variants) {
                const name = (bytes ? "bytes" : "units") + scanner;
                const config = selected.get(scanner);
                const data = Buffer.from(expected, bytes ? "utf8" : "utf16le");
                const output = name + ".out";
                b.data(output, Buffer.alloc(data.length + 8, 0xff), ".data");
                tasks.push({ name, bytes, scanner, data, output });
                b.fn(name, 120, (a) => {
                    if (setup) {
                        if (scanner === "setup") quoteVector.setup(a, bytes);
                        return;
                    }
                    a.lea("rax", { rip: "input", addend: 2 });
                    a.store(slot(72), "rax");
                    a.mov("rax", input.length);
                    a.store(slot(96), "rax");
                    a.lea("r9", { rip: output });
                    const writer = instrument
                        ? {
                              ...config,
                              observe: diagnostic(bytes, input.length),
                          }
                        : config;
                    if (bytes) {
                        // Match the contiguous byte builder (mode 1, never Latin-1).
                        a.lea("rax", slot(40));
                        a.store(slot(40), "rax");
                        a.mov("rax", 1);
                        a.store(slot(40 + BuilderLayout.mode), "rax");
                        emitQuoteBytes(a, true, writer);
                    } else emitQuoteUnits(a, writer);
                    if (scanner === "avx2") a.emit([0xc5, 0xf8, 0x77]); // vzeroupper
                    a.lea("rax", { rip: output, addend: data.length });
                    a.cmp("rax", "r9");
                    const ok = a.unique("correctLength");
                    a.jcc("e", ok);
                    a.mov("rcx", 2);
                    a.callImport("ExitProcess");
                    a.label(ok);
                });
            }
        }
        b.raw("entry", (a) => {
            a.initializeStack();
            a.sub("rsp", process.platform === "win32" ? 120 : 128);
            a.lea("rcx", slot(48));
            a.callImport("QueryPerformanceFrequency");
            write(a, slot(48), 8);
            for (const { name, data, output } of tasks) {
                if (instrument) {
                    a.mov("rax", 0);
                    for (const key of counters) a.store({ rip: key }, "rax");
                    a.call(name);
                    for (const key of counters) write(a, { rip: key }, 8);
                } else {
                    a.call(name);
                    for (let t = 0; t < trials; t++) {
                        const loop = a.unique("repeat");
                        a.mov("rax", iterations);
                        a.store(slot(56), "rax");
                        a.lea("rcx", slot(64));
                        a.callImport("QueryPerformanceCounter");
                        a.label(loop);
                        a.call(name);
                        a.load("rax", slot(56));
                        a.sub("rax", 1);
                        a.store(slot(56), "rax");
                        a.jcc("ne", loop);
                        a.lea("rcx", slot(72));
                        a.callImport("QueryPerformanceCounter");
                        write(a, slot(64), 16);
                    }
                }
                if (!setup) write(a, { rip: output }, data.length + 8);
            }
            a.mov("rcx", 0);
            a.callImport("ExitProcess");
        });
        const raw = execute(out, instrument ? "diagnostic" : "writer", b);
        let offset = 0;
        const read = () => Number(raw.readBigUInt64LE((offset += 8) - 8));
        const hz = read();
        assert.ok(hz > 0);
        const rows = [];
        for (const { name, bytes, scanner, data } of tasks) {
            const row = { scanner, form: bytes ? "bytes" : "units" };
            if (instrument) {
                const counts = Object.fromEntries(
                    counters.map((key) => [key, read()]),
                );
                counts.swarHits = counts.swarBlocks - counts.swarCopies;
                assert.ok(counts.swarHits >= counts.conservative);
                assert.ok(counts.vectorBlocks >= counts.vectorHits);
                row.counts = counts;
            } else {
                row.iterations = iterations;
                row.nsPerCall = Array.from({ length: trials }, () => {
                    const start = read(),
                        end = read();
                    assert.ok(end >= start);
                    return ((end - start) * 1e9) / hz / iterations;
                });
            }
            if (!setup) {
                assert.deepEqual(
                    raw.subarray(offset, offset + data.length),
                    data,
                    name,
                );
                offset += data.length;
                assert.equal(raw.readBigUInt64LE(offset), 0xffffffffffffffffn);
                offset += 8;
            }
            rows.push(row);
        }
        assert.equal(offset, raw.length);
        return rows;
    }
    return { avx2, threshold: options.get("auto")?.simdMinUnits, run };
}
