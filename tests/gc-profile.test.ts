import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    existsSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { compile, hostTarget } from "../src/compiler.js";
import {
    Arm64Assembler,
    createAssembler,
    type Assembler,
} from "../src/backend/machine/context.js";
import type { NativeProgram } from "../src/backend/machine/model.js";
import { RuntimeBuilder } from "../src/runtime/abi.js";
import { emitRuntime } from "../src/runtime/index.js";
import { gcProfileCapacity } from "../src/runtime/gc-profile.js";
import { HeapKind, HeapLayout as H } from "../src/runtime/heap-layout.js";
import {
    ArrayBufferLayout as B,
    ArrayBufferKind,
    SharedBackingStoreLayout,
} from "../src/runtime/array-buffer-layout.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
} from "../src/runtime/object-layout.js";
import { GeneratorStack } from "../src/runtime/generator-stack.js";
import { MapKind, MapLayout } from "../src/runtime/map-layout.js";
import { linkHost } from "./helpers/program.js";
import { replaceImport, runNative } from "./helpers/native.js";
import { baseImages } from "../src/backend/x64/base-image.js";
import { linuxShims } from "../src/backend/linux/shims.js";
import { fileBaseImageCache } from "../src/cache.js";
import { supportedNativeTargets } from "../src/target.js";

const reportScript = resolve("scripts/gc-profile-report.mjs");
// Import the source script also when this test is running from dist/.
const { parseGcProfile } = await import(pathToFileURL(reportScript).href);
function fixture(body: (directory: string, path: string) => void): void {
    const root = resolve("work");
    mkdirSync(root, { recursive: true });
    const directory = mkdtempSync(join(root, "gc-profile-"));
    try {
        body(directory, join(directory, "profile.bin"));
    } finally {
        assert.equal(dirname(resolve(directory)), root);
        rmSync(directory, { recursive: true, force: true });
    }
}

// Native Windows ARM64 IAT calls use X0...X3 and return in X30. The
// deterministic profile stubs use logical registers and the X28 stack.
// Only the clock pointer (arg 1) or the byte count pointer (arg 4) is read.
function profileImport(program: NativeProgram, symbol: string, stub: string) {
    if (hostTarget !== "win32-arm64") {
        replaceImport(program, symbol, stub);
        return;
    }
    const name = stub + ".win64";
    const a = new Arm64Assembler(name, "win32");
    // Reserve a private 128-byte logical stack (32 bytes of shadow space,
    // an 8-byte return address and at most 72 bytes for the POSIX shim).
    // Never overwrite the staging area of the caller's nativeImport.
    a.nativeWord(0xd10383ff); // sub sp, sp, #224
    for (let r = 19; r <= 30; r++)
        a.nativeWord((0xf90003e0 | ((16 + r - 19) << 10) | r) >>> 0);
    a.nativeWord(0x910203fc); // add x28, sp, #128
    a.sub("rsp", 32);
    if (symbol === "WriteFile")
        a.nativeMove(8, 3); // r9 <- X3
    else a.nativeMove(1, 0); // rcx <- X0
    a.call(stub);
    // The integer result is already in X0. These stubs use no SIMD registers.
    for (let r = 19; r <= 30; r++)
        a.nativeWord((0xf94003e0 | ((16 + r - 19) << 10) | r) >>> 0);
    a.nativeWord(0x910383ff); // add sp, sp, #224
    a.nativeWord(0xd65f03c0); // ret x30
    program.fragments.push({ ...a.finish(), name, section: ".text" });
    replaceImport(program, symbol, name);
}

// Native composition follows gc.test.ts: initialized heap, two precise globals,
// a handwritten entry and host linker. No JS startup allocations affect bytes.
function native(
    path: string,
    body: (a: Assembler) => void,
    options: {
        eager?: boolean;
        clockFailure?: boolean;
        posixClockFailure?: boolean;
        frequencyFailure?: boolean;
        status?: number;
        outputFailure?: "short" | "failed";
    } = {},
) {
    const runtime = emitRuntime({ operations: new Set(), gcProfile: path });
    const b = new RuntimeBuilder();
    b.data("test.roots", new Uint8Array(32), ".data");
    b.data("test.ticks", new Uint8Array(8), ".data");
    b.data("test.frequencyCalls", new Uint8Array(8), ".data");
    b.fn("test.clock", 40, (a) => {
        a.load("rax", { rip: "test.ticks" });
        a.add("rax", 10);
        a.store({ rip: "test.ticks" }, "rax");
        a.store({ base: "rcx" }, "rax");
        a.mov("rax", options.clockFailure ? 0 : 1);
    });
    b.fn("test.frequency", 40, (a) => {
        a.incrementMemory({ rip: "test.frequencyCalls" });
        a.mov("rax", 1000);
        a.store({ base: "rcx" }, "rax");
        a.mov("rax", options.frequencyFailure ? 0 : 1);
    });
    if (options.outputFailure)
        b.fn("test.write", 40, (a) => {
            a.mov("rax", 0);
            a.store({ base: "r9" }, "rax", 32);
            a.mov("rax", options.outputFailure === "short" ? 1 : 0);
        });
    const a = createAssembler("entry");
    a.initializeStack();
    a.sub("rsp", 104);
    const prologSize = a.offset;
    a.call("rt.init");
    a.lea("rax", { rip: "test.roots" });
    a.store({ rip: "rt.gcGlobals" }, "rax");
    a.mov("rax", 2);
    a.store({ rip: "rt.gcGlobalCount" }, "rax");
    if (options.eager) {
        a.mov("rax", 1);
        a.store({ rip: "rt.gcPoison" }, "rax");
    }
    body(a);
    a.load("rax", { rip: "test.frequencyCalls" });
    a.cmp("rax", 1);
    a.jcc("ne", "test.fail");
    a.call("rt.runExitHook");
    a.call("rt.runExitHook"); // writer is idempotent
    a.call("rt.dispose");
    a.mov("rcx", 0);
    a.callImport("ExitProcess");
    a.label("test.fail");
    a.mov("rcx", 42);
    a.callImport("ExitProcess");
    a.label("entry.end");
    runtime.fragments.push(...b.bundle.fragments, {
        ...a.finish(),
        name: "entry",
        section: ".text",
    });
    runtime.functions.push(...b.bundle.functions, {
        begin: "entry",
        end: "entry.end",
        prologSize,
        stackAllocation: 104,
        savedRegisters: [],
    });
    const program: NativeProgram = { ...runtime, entry: "entry" };
    let clock = "test.clock";
    if (options.posixClockFailure) {
        clock = "test.posixClock";
        const shim = linuxShims([], {
            syscall: (a) => a.mov("rax", -1),
        }).find(
            (fragment) =>
                fragment.name === "linux.QueryPerformanceCounter.code",
        );
        assert.ok(shim);
        // The ELF linker also emits the production shim.
        const aliases = new Map(
            Object.keys(shim.symbols).map((symbol, index) => [
                symbol,
                `${clock}.label.${index}`,
            ]),
        );
        aliases.set(shim.name, clock);
        program.fragments.push({
            ...shim,
            name: clock,
            symbols: Object.fromEntries(
                Object.entries(shim.symbols).map(([symbol, offset]) => [
                    aliases.get(symbol)!,
                    offset,
                ]),
            ),
            fixups: shim.fixups.map((fixup) => ({
                ...fixup,
                target: aliases.get(fixup.target) ?? fixup.target,
            })),
        });
    }
    profileImport(program, "QueryPerformanceCounter", clock);
    profileImport(program, "QueryPerformanceFrequency", "test.frequency");
    if (options.outputFailure)
        profileImport(program, "WriteFile", "test.write");
    if (options.posixClockFailure && hostTarget === "win32-x64")
        linkHost(program, "linux-x64");
    const run = runNative(linkHost(program));
    assert.equal(run.error, undefined);
    assert.equal(run.status, options.status ?? 0, run.stderr.toString());
    assert.equal(run.stdout.toString(), "");
    return readFileSync(path);
}

test("GC profile: zero collections, cached frequency and reporter CLI", () =>
    fixture((_directory, path) => {
        const bytes = native(path, () => {});
        const report = parseGcProfile(bytes);
        assert.equal(report.collectionCount, 0);
        assert.deepEqual(report.collections, []);
        assert.deepEqual(report.pauseStatisticsNs, {
            p50: null,
            p95: null,
            p99: null,
            max: null,
        });
        assert.equal(report.outputComplete, true);
        const cli = spawnSync(process.execPath, [reportScript, path], {
            encoding: "utf8",
            windowsHide: true,
        });
        assert.equal(cli.status, 0, cli.stderr);
        assert.deepEqual(JSON.parse(cli.stdout), report);
    }));

test("GC profile: final kinds count successful raw fast/slow allocations once and retain survival history", () =>
    fixture((_directory, path) => {
        const bytes = native(path, (a) => {
            for (const [size, kind] of [
                [64, HeapKind.cell],
                [200, HeapKind.raw],
                [70000, HeapKind.raw],
            ]) {
                a.mov("rcx", size!);
                a.call("rt.allocRaw");
                a.mov("r10", kind!);
                a.store({ base: "rax", disp: H.kind - H.size }, "r10");
                if (size === 64) {
                    a.store({ rip: "test.roots", addend: 8 }, "rax");
                    a.mov("rax", 4);
                    a.store({ rip: "test.roots" }, "rax");
                }
            }
            a.call("rt.collect");
            a.call("rt.collect");
            a.mov("rcx", 200);
            a.call("rt.allocRaw"); // forces delayed sweeping and address reuse
        });
        const report = parseGcProfile(bytes);
        assert.equal(report.allocations.totalCount, 4);
        assert.equal(report.allocations.byKind.cell.count, 1);
        assert.equal(report.allocations.byKind.cell.requestedBytes, 64);
        assert.equal(report.allocations.byKind.raw.count, 3);
        assert.equal(report.allocations.byKind.raw.requestedBytes, 70400);
        assert.equal(report.allocations.byKind.raw.classSlackBytes, 0);
        assert.equal(report.allocations.byKind.raw.largeHeaderBytes, 64);
        assert.equal(
            report.allocations.byKind.raw.largeReservationCharges,
            131072,
        );
        assert.equal(report.allocations.headerBytes, 4 * H.size);
        assert.equal(report.survival.samples[0].markCount, 2);
        assert.equal(report.survival.samples[1].deathEpoch, "2");
        assert.equal(report.survival.samples[3].markCount, 0);
        assert.deepEqual(
            report.survival.byEpoch.map(
                (s: {
                    firstMarked: number;
                    repeatedlyMarked: number;
                    diedUnmarked: number;
                }) => [s.firstMarked, s.repeatedlyMarked, s.diedUnmarked],
            ),
            [
                [1, 0, 2],
                [0, 1, 0],
            ],
        );
        assert.equal(report.allocationLatency.sampleCount, 4);
        assert.ok(
            report.allocationLatency.samples.some(
                (s: { sweepNs: number }) => s.sweepNs > 0,
            ),
        );
        assert.ok(
            report.allocationLatency.samples.every(
                (s: { durationNs: number; sweepNs: number }) =>
                    s.durationNs >= s.sweepNs,
            ),
        );
    }));

test("GC profile: every final HeapKind has exact payload, header and alignment deltas", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                for (const kind of Object.values(HeapKind)) {
                    a.mov("rcx", 8 + kind);
                    a.call("rt.allocRaw");
                    a.mov("r10", kind);
                    a.store({ base: "rax", disp: H.kind - H.size }, "r10");
                }
            }),
        );
        assert.equal(
            report.allocations.totalCount,
            Object.keys(HeapKind).length,
        );
        for (const [name, kind] of Object.entries(HeapKind)) {
            const row = report.allocations.byKind[name];
            assert.equal(row.count, 1, name);
            assert.equal(row.requestedBytes, 8 + kind, name);
            assert.equal(row.headerBytes, H.size, name);
            assert.equal(
                row.alignedBytes,
                Math.ceil((8 + kind + H.size) / 16) * 16,
                name,
            );
            assert.equal(row.accountedBytes, row.alignedBytes, name);
        }
    }));

test("GC profile: specialized property marking retains graph and records repeated survival", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.lea("rcx", { rip: "test.roots" });
                a.mov("rdx", 0);
                a.mov("r8", 0);
                a.call("rt.newObject");
                a.mov("rcx", P.size);
                a.call("rt.allocPropertyNode");
                a.store({ base: "rsp", disp: 96 }, "rax");
                a.load("r10", { rip: "test.roots", addend: 8 });
                a.store({ base: "r10", disp: O.properties }, "rax");
                // A property value reaches a raw backing block through the normal marker.
                a.mov("rcx", 37);
                a.call("rt.alloc");
                a.load("r10", { base: "rsp", disp: 96 });
                a.store({ base: "r10", disp: P.value + 8 }, "rax");
                a.mov("rax", 4);
                a.store({ base: "r10", disp: P.value }, "rax");
                a.call("rt.collect");
                a.call("rt.collect");
                a.load("r10", { rip: "test.roots", addend: 8 });
                a.load("r10", { base: "r10", disp: O.properties });
                a.load("rcx", { base: "r10", disp: P.value + 8 });
                a.call("rt.blockOf");
                a.test("rax", "rax");
                a.jcc("e", "test.fail");
            }),
        );
        assert.deepEqual(
            report.survival.samples.map(
                (s: { markCount: number }) => s.markCount,
            ),
            [2, 2, 2],
        );
        assert.equal(report.allocations.byKind.object.count, 1);
        assert.equal(report.allocations.byKind.property.count, 1);
        assert.equal(report.collections[1].reclaimedBytes, 0);
    }));

test("GC profile: occupancy, delayed garbage, large cache and stack pool remain separate", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                for (const size of [1, 70000]) {
                    a.mov("rcx", size);
                    a.call("rt.alloc");
                }
                a.call("rt.allocGeneratorStack");
                a.store({ base: "rsp", disp: 96 }, "rax");
                a.mov("rcx", "rax");
                a.call("rt.freeGeneratorStack");
                a.call("rt.allocGeneratorStack");
                a.load("r10", { base: "rsp", disp: 96 });
                a.cmp("rax", "r10");
                a.jcc("ne", "test.fail");
                a.mov("rcx", "rax");
                a.call("rt.freeGeneratorStack");
                a.call("rt.collect");
            }),
        );
        const { before, after } = report.storage.collections[0];
        assert.equal(before.occupiedPayloadBytes, 70001);
        assert.equal(before.occupiedHeaderBytes, 80);
        assert.equal(before.accountedAlignedBytes, 48 + 70048);
        assert.equal(after.accountedAlignedBytes, 0);
        assert.equal(after.occupiedAlignedBytes, 48);
        assert.equal(after.pendingSweepAlignedBytes, 48);
        assert.equal(after.activeLargeReservedBytes, 0);
        assert.equal(after.cachedLargeReservedBytes, 2 * 65536);
        assert.equal(after.generatorLiveBytes, 0);
        assert.equal(after.generatorPooledBytes, GeneratorStack.bytes);
        assert.equal(after.releasedMappingBytes, 0);
    }));

test("GC profile: ordinary backing capacity and logical size exclude view duplication and detach", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.mov("rcx", 128);
                a.call("rt.alloc");
                a.store({ base: "rsp", disp: 96 }, "rax");
                a.mov("rcx", B.size);
                a.call("rt.alloc");
                a.mov("r10", HeapKind.object);
                a.store({ base: "rax", disp: H.kind - H.size }, "r10");
                a.mov("r10", ArrayBufferKind);
                a.store({ base: "rax", disp: O.kind }, "r10");
                a.load("r10", { base: "rsp", disp: 96 });
                a.store({ base: "rax", disp: B.bytes }, "r10");
                a.mov("r10", 4);
                a.store({ base: "rax", disp: B.byteLength }, "r10");
                a.store({ rip: "test.roots", addend: 8 }, "rax");
                a.mov("rax", 5);
                a.store({ rip: "test.roots" }, "rax");
                a.call("rt.collect");
                a.load("r10", { rip: "test.roots", addend: 8 });
                a.mov("rax", 80);
                a.store({ base: "r10", disp: B.byteLength }, "rax");
                a.call("rt.collect");
                a.load("r10", { rip: "test.roots", addend: 8 });
                a.mov("rax", 0);
                a.store({ base: "r10", disp: B.bytes }, "rax");
                a.store({ base: "r10", disp: B.byteLength }, "rax");
                a.call("rt.collect");
            }),
        );
        assert.deepEqual(
            report.storage.collections.map(
                (s: {
                    after: {
                        ordinaryBufferLogicalBytes: number;
                        ordinaryBufferCapacityBytes: number;
                    };
                }) => [
                    s.after.ordinaryBufferLogicalBytes,
                    s.after.ordinaryBufferCapacityBytes,
                ],
            ),
            [
                [4, 128],
                [80, 128],
                [0, 0],
            ],
        );
        assert.equal(report.allocations.byKind.raw.count, 1);
        assert.equal(report.survival.samples[0].deathEpoch, "4");
    }));

test("GC profile: lifetime and latency saturation preserves exact allocation totals and raw fast reuse", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.mov("rax", gcProfileCapacity + 3);
                a.store({ base: "rsp", disp: 96 }, "rax");
                const loop = a.unique("allocations");
                a.label(loop);
                a.mov("rcx", 8);
                a.call("rt.allocRaw");
                a.load("rax", { base: "rsp", disp: 96 });
                a.sub("rax", 1);
                a.store({ base: "rsp", disp: 96 }, "rax");
                a.jcc("ne", loop);
                a.call("rt.collect");
                for (let i = 0; i < 2; i++) {
                    a.mov("rcx", 8);
                    a.call("rt.allocRaw");
                }
            }),
        );
        assert.equal(report.allocations.totalCount, gcProfileCapacity + 5);
        assert.equal(
            report.allocations.byKind.raw.requestedBytes,
            (gcProfileCapacity + 5) * 8,
        );
        assert.equal(report.survival.sampleCount, gcProfileCapacity);
        assert.equal(report.survival.droppedSamples, 5);
        assert.ok(
            report.survival.samples.every(
                (s: { deathEpoch: string }) => s.deathEpoch === "2",
            ),
        );
        assert.equal(report.allocationLatency.sampleCount, 1024);
        assert.equal(
            report.allocationLatency.droppedSamples,
            gcProfileCapacity + 5 - 1024,
        );
    }));

test("GC profile: cached large reservations and physically released mappings have distinct totals", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                for (let i = 0; i < 17; i++) {
                    a.mov("rcx", 70000);
                    a.call("rt.alloc");
                }
                a.call("rt.collect");
            }),
        );
        assert.equal(report.collections[0].reclaimedBytes, 17 * 70048);
        assert.equal(
            report.storage.final.cachedLargeReservedBytes,
            16 * 131072,
        );
        assert.equal(report.storage.final.releasedMappingBytes, 131072);
        assert.equal(report.allocations.classSlackBytes, 0);
    }));

test("GC profile: physical property and element tables persist until deferred destruction", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.lea("rcx", { rip: "test.roots" });
                a.mov("rdx", 0);
                a.mov("r8", 0);
                a.call("rt.newObject");
                a.load("rcx", { rip: "test.roots", addend: 8 });
                a.mov("rdx", 1);
                a.call("rt.propIndexResize");
                a.mov("rcx", 9);
                a.call("rt.elementsAlloc");
                a.load("r10", { rip: "test.roots", addend: 8 });
                a.store({ base: "r10", disp: O.elements }, "rax");
                a.call("rt.collect");
                a.mov("rax", 0);
                a.store({ rip: "test.roots" }, "rax");
                a.store({ rip: "test.roots", addend: 8 }, "rax");
                a.call("rt.collect");
                a.mov("rcx", O.size);
                a.call("rt.alloc");
            }),
        );
        assert.equal(
            report.storage.collections[0].after.propertyTableBytes,
            24 + 16 * 32,
        );
        assert.equal(
            report.storage.collections[0].after.elementTableBytes,
            24 + 9 * 16,
        );
        assert.equal(
            report.storage.collections[1].after.propertyTableBytes,
            24 + 16 * 32,
        );
        assert.equal(report.storage.final.propertyTableBytes, 0);
        assert.equal(report.storage.final.elementTableBytes, 0);
        assert.ok(report.delayedSweeps.length > 0);
        assert.equal(report.delayedSweeps[0].allocationId, "2");
    }));

test("GC profile: real buffer views, resize, transfer and shared stores preserve output and ownership off/on under stress", () =>
    fixture((_directory, path) => {
        const source = `
var buffer=new ArrayBuffer(4,{maxByteLength:128});
var a=new Uint8Array(buffer),b=new DataView(buffer);
a[0]=9;b.setUint8(1,7);buffer.resize(12);
console.log(a.length,b.byteLength,a[0],a[1]);
var moved=buffer.transfer(8);console.log(buffer.byteLength,moved.byteLength,new Uint8Array(moved)[0]);
var shared=new SharedArrayBuffer(3,{maxByteLength:23});shared.grow(9);console.log(shared.byteLength);
var alias=structuredClone(shared);shared=null;var keep=[moved,a,b,alias];for(var i=0;i<8;i++){({n:i});}
console.log(keep[0].byteLength);
`;
        for (const gcStress of [false, true]) {
            const options = {
                fileName: "buffer-profile.js",
                target: hostTarget,
                gcStress,
            };
            const plain = compiled(source, options);
            const profiled = compiled(source, { ...options, gcProfile: path });
            assert.equal(plain.status, 0, plain.stderr.toString());
            assert.equal(
                profiled.status,
                plain.status,
                profiled.stderr.toString(),
            );
            assert.deepEqual(profiled.stdout, plain.stdout);
            assert.equal(
                profiled.stdout.toString(),
                "12 12 9 7\n0 8 9\n9\n8\n",
            );
            const report = parseGcProfile(readFileSync(path));
            assert.equal(report.storage.final.ordinaryBufferLogicalBytes, 8);
            // Transfer preserves resizability and its maximum, and the source
            // drops ownership of its former backing.
            assert.equal(report.storage.final.ordinaryBufferCapacityBytes, 128);
            assert.equal(
                report.storage.final.ordinaryBufferDetachedCapacityBytes,
                0,
            );
            assert.equal(report.storage.final.sharedCapacityBytes, 23);
            assert.equal(
                report.externallyOwnedBytes,
                23 + SharedBackingStoreLayout.size,
            );
            assert.ok(
                report.allocationSites.some(
                    (s: { source: { path: string } | null }) =>
                        s.source?.path === "buffer-profile.js",
                ),
            );
            assert.ok(
                report.survival.samples.some(
                    (s: { siteId: number }) => s.siteId > 0,
                ),
            );
        }
    }));

test("GC profile: shared backing accounting ends with the last cloned wrapper", () =>
    fixture((_directory, path) => {
        const source = `
var shared = new SharedArrayBuffer(3, { maxByteLength: 23 });
var alias = structuredClone(shared);
shared = null;
console.log(alias.byteLength);
alias = null;
for (var i = 0; i < 8; i++) { ({ n: i }); }
`;
        const profiled = compiled(source, {
            fileName: "shared-release-profile.js",
            target: hostTarget,
            gcStress: true,
            gcProfile: path,
        });
        assert.equal(profiled.status, 0, profiled.stderr.toString());
        assert.equal(profiled.stdout.toString(), "3\n");
        const report = parseGcProfile(readFileSync(path));
        assert.equal(report.storage.final.sharedCapacityBytes, 0);
        assert.equal(report.externallyOwnedBytes, 0);
    }));

test("GC profile: map index resizing and explicit free account successful host requests", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.mov("rcx", MapLayout.size);
                a.call("rt.alloc");
                a.mov("r10", HeapKind.object);
                a.store({ base: "rax", disp: H.kind - H.size }, "r10");
                a.mov("r10", MapKind);
                a.store({ base: "rax", disp: O.kind }, "r10");
                a.store({ rip: "test.roots", addend: 8 }, "rax");
                a.mov("rax", 5);
                a.store({ rip: "test.roots" }, "rax");
                for (const count of [1, 20]) {
                    a.load("rcx", { rip: "test.roots", addend: 8 });
                    a.mov("rdx", count);
                    a.call("rt.mapIndexResize");
                    a.call("rt.collect");
                }
                a.load("rcx", { rip: "test.roots", addend: 8 });
                a.call("rt.mapIndexFree");
            }),
        );
        assert.equal(
            report.storage.collections[0].after.mapTableBytes,
            24 + 16 * 8,
        );
        assert.equal(
            report.storage.collections[1].after.mapTableBytes,
            24 + 128 * 8,
        );
        assert.equal(report.storage.final.mapTableBytes, 0);
        assert.equal(report.allocations.totalCount, 1);
    }));

test("GC profile: all realms share allocation attribution and external store ownership", () =>
    fixture((_directory, path) => {
        const source =
            "var other=__nonaCreateRealm();var before=process.memoryUsage().arrayBuffers;var a=new other.SharedArrayBuffer(7),b=new SharedArrayBuffer(11);console.log(process.memoryUsage().arrayBuffers-before);var raw=new other.ArrayBuffer(8),view=new Uint8Array(raw);view[0]=4;console.log(a.byteLength,b.byteLength,view[0]);";
        const options = {
            fileName: "realm-profile.js",
            target: hostTarget,
            realms: 1,
            gcStress: true,
        };
        const plain = compiled(source, options);
        const profiled = compiled(source, { ...options, gcProfile: path });
        assert.equal(plain.status, 0, plain.stderr.toString());
        assert.equal(profiled.status, plain.status, profiled.stderr.toString());
        assert.deepEqual(profiled.stdout, plain.stdout);
        assert.equal(profiled.stdout.toString(), "11\n7 11 4\n");
        const report = parseGcProfile(readFileSync(path));
        assert.equal(report.storage.final.sharedCapacityBytes, 18);
        assert.equal(
            report.externallyOwnedBytes,
            18 + 2 * SharedBackingStoreLayout.size,
        );
        assert.equal(report.storage.final.ordinaryBufferCapacityBytes, 8);
    }));

test("GC profile: one collection has deterministic disjoint phase timings and comparable bytes", () =>
    fixture((_directory, path) => {
        const bytes = native(path, (a) => {
            for (const size of [64, 200, 70000]) {
                a.mov("rcx", size);
                a.call("rt.alloc");
                if (size === 64) {
                    a.store({ rip: "test.roots", addend: 8 }, "rax");
                    a.mov("rax", 4);
                    a.store({ rip: "test.roots" }, "rax");
                }
            }
            a.call("rt.collect");
            a.load("rax", { rip: "rt.blocks" });
            a.cmp("rax", 1);
            a.jcc("ne", "test.fail");
            a.load("rcx", { rip: "test.roots", addend: 8 });
            a.call("rt.blockOf");
            a.test("rax", "rax");
            a.jcc("e", "test.fail");
        });
        const report = parseGcProfile(bytes);
        assert.equal(report.collectionCount, 1);
        assert.equal(report.delayedSweepCount, 0);
        const event = report.collections[0];
        assert.equal(event.beforeBytes, 112 + 240 + 70048);
        assert.equal(event.afterBytes, 112);
        assert.equal(event.reclaimedBytes, 240 + 70048);
        for (const key of [
            "rootMarkNs",
            "weakProcessingNs",
            "largeBlockNs",
            "sweepPreparationNs",
            "finishNs",
        ])
            assert.equal(event[key], 10_000_000);
        assert.equal(event.durationNs, 50_000_000);
        assert.deepEqual(report.pauseStatisticsNs, {
            p50: 50_000_000,
            p95: 50_000_000,
            p99: 50_000_000,
            max: 50_000_000,
        });
    }));

test("GC profile: multiple epochs separate delayed sweep from eager collection work", () =>
    fixture((_directory, path) => {
        for (const eager of [false, true]) {
            const bytes = native(
                path,
                (a) => {
                    a.mov("rcx", 64);
                    a.call("rt.alloc");
                    a.call("rt.collect");
                    a.mov("rcx", 64);
                    a.call("rt.alloc"); // consumes the first collection's unswept chunk
                    a.call("rt.collect");
                },
                { eager },
            );
            const report = parseGcProfile(bytes);
            assert.equal(report.collectionCount, 2);
            assert.deepEqual(
                report.collections.map(
                    (e: {
                        beforeBytes: number;
                        afterBytes: number;
                        epoch: string;
                    }) => [e.epoch, e.beforeBytes, e.afterBytes],
                ),
                [
                    ["2", 112, 0],
                    ["3", 112, 0],
                ],
            );
            assert.equal(report.delayedSweepCount, eager ? 0 : 1);
            if (!eager) {
                assert.equal(report.delayedSweeps[0].epoch, "2");
                assert.equal(report.delayedSweeps[0].durationNs, 10_000_000);
            }
            assert.ok(
                report.collections.every(
                    (e: { durationNs: number }) => e.durationNs === 50_000_000,
                ),
            );
        }
    }));

test("GC profile: a subsequent collection excludes previously dead unswept cells", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => {
                a.mov("rcx", 64);
                a.call("rt.alloc");
                a.call("rt.collect");
                a.mov("rcx", 200);
                a.call("rt.alloc"); // a different class leaves the old dead chunk unswept
                a.call("rt.collect");
            }),
        );
        assert.equal(report.delayedSweepCount, 0);
        assert.deepEqual(
            report.collections.map(
                (e: { beforeBytes: number }) => e.beforeBytes,
            ),
            [112, 240],
        );
    }));

test("GC profile: reporter uses nearest rank for unequal pauses and rejects inconsistent records", () => {
    const bytes = Buffer.alloc(80 + 100 * 80 + 8);
    bytes.write("NONAGCP1");
    for (const [offset, value] of [
        [8, 1e9],
        [16, 100],
        [32, 100],
        [56, 4096],
        [64, 80],
    ])
        bytes.writeBigUInt64LE(BigInt(value!), offset!);
    for (let i = 0; i < 100; i++) {
        const base = 80 + 80 * i;
        bytes.writeBigUInt64LE(1n, base);
        bytes.writeBigUInt64LE(BigInt(i + 2), base + 8);
        for (let j = 0; j < 6; j++)
            bytes.writeBigUInt64LE(
                BigInt(1000 * (i + 1) + j * (i + 1)),
                base + 32 + j * 8,
            );
    }
    bytes.write("GCPEND01", bytes.length - 8);
    assert.deepEqual(parseGcProfile(bytes).pauseStatisticsNs, {
        p50: 250,
        p95: 475,
        p99: 495,
        max: 500,
    });
    const wrong = Buffer.from(bytes);
    wrong.writeBigUInt64LE(99n, 16);
    assert.throws(() => parseGcProfile(wrong), /counts/);
    const invalidClock = Buffer.from(bytes);
    invalidClock.writeBigUInt64LE(0n, 8);
    assert.equal(parseGcProfile(invalidClock).pauseStatisticsNs.max, null);
    assert.equal(
        parseGcProfile(invalidClock).percentileAccuracy,
        "invalid-clock",
    );
    const zeroStart = Buffer.from(bytes);
    for (let j = 0; j < 6; j++)
        zeroStart.writeBigUInt64LE(BigInt(j), 80 + 32 + j * 8);
    assert.equal(parseGcProfile(zeroStart).collections[0].durationNs, 5);
    const reversed = Buffer.from(bytes);
    reversed.writeBigUInt64LE(1n, 80 + 72);
    assert.equal(parseGcProfile(reversed).invalidTimings, 1);
    const unknownKind = Buffer.from(bytes);
    unknownKind.writeBigUInt64LE(3n, 80);
    assert.throws(() => parseGcProfile(unknownKind), /kind/);
    const corruptMagic = Buffer.from(bytes);
    corruptMagic[0] = corruptMagic[0]! | 0x80;
    assert.throws(() => parseGcProfile(corruptMagic), /version/);
});

test("GC profile: bounded overflow preserves total count and labels percentile limits", () =>
    fixture((_directory, path) => {
        const bytes = native(path, (a) => {
            a.mov("rax", gcProfileCapacity + 3);
            a.store({ base: "rsp", disp: 96 }, "rax");
            const loop = a.unique("collect");
            a.label(loop);
            a.call("rt.collect");
            a.load("rax", { base: "rsp", disp: 96 });
            a.sub("rax", 1);
            a.store({ base: "rsp", disp: 96 }, "rax");
            a.jcc("ne", loop);
        });
        const report = parseGcProfile(bytes);
        assert.equal(report.collectionCount, gcProfileCapacity + 3);
        assert.equal(report.collections.length, gcProfileCapacity);
        assert.equal(report.droppedSamples, 3);
        assert.equal(report.overflow, true);
        assert.equal(report.percentileAccuracy, "retained-prefix-only");
        assert.equal(report.outputComplete, true);
    }));

test("GC profile: clock failures, truncation and invalid formats are explicit", () =>
    fixture((_directory, path) => {
        const bytes = native(path, (a) => a.call("rt.collect"), {
            clockFailure: true,
        });
        const report = parseGcProfile(bytes);
        assert.equal(report.clockFailures, 6);
        assert.equal(report.invalidTimings, 1);
        assert.equal(report.collections[0].durationNs, null);
        assert.equal(report.percentileAccuracy, "invalid-clock");
        assert.equal(
            parseGcProfile(bytes.subarray(0, -1)).outputComplete,
            false,
        );
        assert.equal(
            parseGcProfile(bytes.subarray(0, 80)).collections.length,
            0,
        );
        assert.throws(
            () => parseGcProfile(bytes.subarray(0, 79)),
            /Incomplete/,
        );
        const wrong = Buffer.from(bytes);
        wrong[7] = 51;
        assert.throws(() => parseGcProfile(wrong), /version/);
        writeFileSync(path, bytes.subarray(0, -8));
        const cli = spawnSync(process.execPath, [reportScript, path], {
            encoding: "utf8",
            windowsHide: true,
        });
        assert.equal(cli.status, 1);
        assert.equal(JSON.parse(cli.stdout).outputComplete, false);
    }));

test("GC profile: the POSIX clock shim reports a failed clock read", () =>
    fixture((_directory, path) => {
        const report = parseGcProfile(
            native(path, (a) => a.call("rt.collect"), {
                posixClockFailure: true,
            }),
        );
        assert.equal(report.clockFailures, 6);
        assert.equal(report.invalidTimings, 1);
        assert.equal(report.collections[0].durationNs, null);
    }));

test("GC profile: failed and short native writes never change exit status", () =>
    fixture((_directory, path) => {
        for (const outputFailure of ["short", "failed"] as const) {
            const bytes = native(path, (a) => a.call("rt.collect"), {
                outputFailure,
            });
            assert.equal(bytes.length, 0);
            assert.throws(() => parseGcProfile(bytes), /Incomplete/);
        }
    }));

test("GC profile: native fatal exit and interrupted collection remain observable", () =>
    fixture((_directory, path) => {
        const bytes = native(
            path,
            (a) => {
                a.call("rt.gcProfileBegin");
                a.call("rt.fail");
            },
            { status: 1 },
        );
        const report = parseGcProfile(bytes);
        assert.equal(report.outputComplete, true);
        assert.equal(report.interruptedCollection, true);
        assert.equal(report.collectionCount, 0);
        assert.equal(report.percentileAccuracy, "interrupted-collection");
        const failedFrequency = parseGcProfile(
            native(path, (a) => a.call("rt.collect"), {
                frequencyFailure: true,
            }),
        );
        assert.equal(failedFrequency.frequencyHz, "0");
        assert.equal(failedFrequency.clockFailures, 1);
        assert.equal(failedFrequency.collections[0].durationNs, null);
    }));

function compiled(source: string, options: Parameters<typeof compile>[1]) {
    const result = compile(source, options);
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    return runNative(result.image);
}

test("GC profile: attribution parser rejects corrupt kind, sample and storage counts", () =>
    fixture((_directory, path) => {
        const bytes = native(path, (a) => {
            a.mov("rcx", 8);
            a.call("rt.alloc");
            a.call("rt.collect");
        });
        const base = 80 + Number(bytes.readBigUInt64LE(32)) * 80;
        for (const [offset, value, message] of [
            [128, 2n, /allocation bytes|allocation count/],
            [128 + 40, 2n, /large allocation count/],
            [48, 4097n, /allocation samples/],
            [1024 + 56, 4096n, /lifetime sample/],
            [263168 + 48, 2n, /latency sample/],
            [88, 0n, /storage sample/],
        ] as const) {
            const corrupt = Buffer.from(bytes);
            corrupt.writeBigUInt64LE(value, base + offset);
            assert.throws(() => parseGcProfile(corrupt), message);
        }
    }));

test("GC profile: enabling collection timing preserves rooted objects, weak entries and generators under GC stress", () =>
    fixture((_directory, path) => {
        const source =
            'const key={n:3};const map=new WeakMap([[key,{n:4}]]);let values=[];for(let i=0;i<12;i++)values.push({text:""+i});function* f(){yield values[0].text;yield map.get(key).n;}console.log(values[11].text,[...f()].join(","),values.length);';
        const options = {
            fileName: "stress-profile.js",
            target: hostTarget,
            gcStress: true,
        };
        const plain = compiled(source, options);
        const profiled = compiled(source, { ...options, gcProfile: path });
        assert.equal(plain.status, 0, plain.stderr.toString());
        assert.equal(profiled.status, 0, profiled.stderr.toString());
        assert.deepEqual(profiled.stdout, plain.stdout);
        assert.equal(profiled.stdout.toString(), "11 0,4 12\n");
        const report = parseGcProfile(readFileSync(path));
        assert.equal(report.outputComplete, true);
        // CI can explicitly turn stress off; the local/hosted stress build must collect.
        if (process.env.NONA_GC_STRESS !== "off")
            assert.ok(report.collectionCount > 1);
        assert.equal(report.clockFailures, 0);
    }));

test("GC profile: stdout and normal, explicit and error status survive output failures with coverage and call stats", () =>
    fixture((directory, path) => {
        for (const source of [
            'console.log("ok");',
            'console.log("ok");process.exit(7);',
            'console.log("ok");throw new Error("expected");',
            'console.log("ok");process.exitCode=9;',
        ]) {
            const options = { fileName: "profile.js", target: hostTarget };
            const plain = compiled(source, options);
            for (const failure of [false, true]) {
                const coverage = mkdtempSync(join(directory, "coverage-"));
                const output = failure
                    ? join(directory, "missing", "profile.bin")
                    : path;
                const run = compiled(source, {
                    ...options,
                    gcProfile: output,
                    callStats: true,
                    coverage: {
                        directory: coverage,
                        url: "file:///profile.js",
                    },
                });
                assert.equal(run.error, undefined);
                assert.equal(run.status, plain.status, run.stderr.toString());
                assert.deepEqual(run.stdout, plain.stdout);
                assert.match(run.stderr.toString(), /rt\./);
                if (failure)
                    assert.match(
                        run.stderr.toString(),
                        /GC profile output incomplete/,
                    );
                else
                    assert.equal(
                        parseGcProfile(readFileSync(path)).outputComplete,
                        true,
                    );
                const files = readdirSync(coverage).filter((name) =>
                    name.endsWith(".json"),
                );
                assert.equal(files.length, 1);
                assert.ok(
                    JSON.parse(readFileSync(join(coverage, files[0]!), "utf8"))
                        .result.length > 0,
                );
            }
        }
    }));

test("GC profile: disabled emission is empty and runtime/image caches isolate both orders and paths", () =>
    fixture((directory, path) => {
        const normal = emitRuntime();
        assert.ok(!normal.fragments.some((f) => /gcProfile/.test(f.name)));
        assert.ok(
            !normal.fragments.some((f) =>
                f.fixups.some((fixup) => /gcProfile/.test(fixup.target)),
            ),
        );
        const options = {
            fileName: "cache-profile.js",
            target: hostTarget,
            baseCache: fileBaseImageCache(join(directory, "cache")),
        };
        for (const order of [
            [undefined, path],
            [path, undefined],
        ]) {
            baseImages.clear();
            for (const gcProfile of order) {
                const output = compile('console.log("cached");', {
                    ...options,
                    gcProfile,
                });
                assert.ok(
                    output.ok,
                    output.ok ? "" : JSON.stringify(output.diagnostics),
                );
                const run = runNative(output.image);
                assert.equal(run.status, 0, run.stderr.toString());
                assert.equal(run.stdout.toString(), "cached\n");
                const contains = Buffer.from(output.image).includes(
                    Buffer.from("NONAGCP2"),
                );
                assert.equal(contains, gcProfile !== undefined);
                if (gcProfile)
                    assert.equal(
                        parseGcProfile(readFileSync(path)).outputComplete,
                        true,
                    );
            }
        }
        const secondPath = join(directory, "other профиль 🚀.bin");
        compiled("", { ...options, gcProfile: secondPath });
        assert.ok(existsSync(secondPath));
        assert.equal(
            parseGcProfile(readFileSync(secondPath)).outputComplete,
            true,
        );
    }));

test("GC profile: CLI accepts a profile path and rejects missing, duplicate and invalid API paths", () =>
    fixture((directory, path) => {
        const source = join(directory, "input.js");
        writeFileSync(source, 'console.log("cli");');
        const cli = resolve("dist/cli.js");
        const executable = join(directory, "cli.exe");
        const args = [cli, "build", source, "-o", executable];
        const run = (extra: string[]) =>
            spawnSync(process.execPath, [...args, ...extra], {
                encoding: "utf8",
                windowsHide: true,
                env: { ...process.env, NONA_CACHE: "0" },
            });
        const success = run(["--gc-profile", path]);
        assert.equal(success.status, 0, success.stderr);
        const nativeRun = runNative(readFileSync(executable));
        assert.equal(nativeRun.status, 0, nativeRun.stderr.toString());
        assert.equal(nativeRun.stdout.toString(), "cli\n");
        assert.equal(parseGcProfile(readFileSync(path)).collectionCount, 0);
        assert.match(run(["--gc-profile"]).stderr, /Missing value/);
        assert.match(
            run(["--gc-profile", path, "--gc-profile", path]).stderr,
            /Duplicate option/,
        );
        for (const gcProfile of ["", "bad\0path"]) {
            const result = compile("", {
                fileName: "bad.js",
                target: hostTarget,
                gcProfile,
            });
            assert.equal(result.ok, false);
            if (!result.ok)
                assert.equal(result.diagnostics[0]?.code, "E_OPTION");
        }
    }));

test("GC profile: all native targets link the clock, writer and explicit exit adapter", () => {
    for (const target of supportedNativeTargets) {
        baseImages.clear();
        const result = compile("process.exit(7);", {
            fileName: "profile-platform.js",
            target,
            gcProfile: "profile.bin",
        });
        assert.ok(
            result.ok,
            `${target}: ${result.ok ? "" : JSON.stringify(result.diagnostics)}`,
        );
    }
    baseImages.clear();
});
