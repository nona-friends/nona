import {
    emitGcStorageProfile,
    gcStorageCapacity,
    gcStorageRecordBytes,
} from "./gc-profile-storage.js";
import {
    emitGcAllocationProfile,
    gcAttribution,
    attribution,
} from "./gc-profile-allocation.js";
import { RuntimeBuilder, appendExitHook, slot } from "./abi.js";
import {
    gcProfileHeader as header,
    gcProfileStamp,
} from "./gc-profile-clock.js";

// Version 2: little-endian uint64 words. See docs/gc-profiling.md.
export const gcProfileCapacity = 4096;
export const gcProfileRecordBytes = 80;
const headerBytes = 80;

export function emitGcProfile(b: RuntimeBuilder, path: string): void {
    if (!path || path.includes("\0"))
        throw new Error("Invalid GC profile path");
    for (const name of [
        "QueryPerformanceCounter",
        "QueryPerformanceFrequency",
        "CreateFileW",
        "WriteFile",
        "CloseHandle",
    ])
        if (!b.bundle.imports.some((i) => i.symbol === name))
            b.bundle.imports.push({ dll: "KERNEL32.dll", name, symbol: name });
    emitGcAllocationProfile(b);
    emitGcStorageProfile(b);
    const jsonRecord = (value: unknown) => {
        const json = new TextEncoder().encode(JSON.stringify(value));
        const record = new Uint8Array(8 + json.length);
        new DataView(record.buffer).setBigUint64(0, BigInt(json.length), true);
        record.set(json, 8);
        return record;
    };
    b.data(
        "rt.gcProfileSites",
        jsonRecord(
            [...b.gcProfileSites]
                .filter(([, id]) => id)
                .map(([name, id]) => ({ id, function: name, source: null })),
        ),
    );
    b.data("rt.gcProfileSources", jsonRecord([]));
    const bytes = new Uint8Array(headerBytes);
    bytes.set(new TextEncoder().encode("NONAGCP2"));
    const view = new DataView(bytes.buffer);
    view.setBigUint64(56, BigInt(gcProfileCapacity), true);
    view.setBigUint64(64, BigInt(gcProfileRecordBytes), true);
    b.data(header, bytes, ".data");
    b.data(
        "rt.gcProfileEvents",
        new Uint8Array(gcProfileCapacity * gcProfileRecordBytes),
        ".data",
    );
    for (const [name, size] of [
        ["Collection", 80],
        ["Sweep", 80],
        ["Active", 8],
        ["Written", 8],
    ] as const)
        b.data("rt.gcProfile" + name, new Uint8Array(size), ".data");
    const pathBytes = new Uint8Array((path.length + 1) * 2);
    for (let i = 0; i < path.length; i++)
        new DataView(pathBytes.buffer).setUint16(
            2 * i,
            path.charCodeAt(i),
            true,
        );
    b.data("rt.gcProfilePath", pathBytes);
    b.data("rt.gcProfileFooter", new TextEncoder().encode("GCPEND02"));
    const warning = new TextEncoder().encode(
        "Nona GC profile output incomplete\n",
    );
    b.data("rt.gcProfileWarning", warning);

    // Opt-in process.exit/exitCode boundary, reached through the existing FFI
    // adapter on every target. Keep the requested status across native writers.
    b.fn("process.gcProfileExit.code", 56, (a) => {
        a.store(slot(40), "rcx");
        a.call("rt.runExitHook");
        a.call("rt.callStatsReport");
        a.load("rcx", slot(40));
        a.callImport("ExitProcess");
    });

    b.fn("rt.gcProfileInit", 40, (a) => {
        const ok = a.unique("frequencyOk");
        a.lea("rcx", { rip: header, addend: 8 });
        a.callImport("QueryPerformanceFrequency");
        a.test("rax", "rax");
        a.jcc("ne", ok);
        a.incrementMemory({ rip: header, addend: 48 });
        a.mov("rax", 0);
        a.store({ rip: header, addend: 8 }, "rax");
        a.label(ok);
    });
    // RCX scratch record. Capture after the final timestamp. Retain a bounded
    // prefix; overflow never changes collection/allocation behavior.
    b.fn("rt.gcProfileAppend", 40, (a) => {
        const overflow = a.unique("overflow"),
            done = a.unique("done");
        a.load("rax", { rip: header, addend: 32 });
        a.cmp("rax", gcProfileCapacity);
        a.jcc("ae", overflow);
        a.mov("r10", gcProfileRecordBytes);
        a.imul("rax", "r10");
        a.lea("r10", { rip: "rt.gcProfileEvents" });
        a.add("r10", "rax");
        for (let offset = 0; offset < gcProfileRecordBytes; offset += 8) {
            a.load("rax", { base: "rcx", disp: offset });
            a.store({ base: "r10", disp: offset }, "rax");
        }
        a.incrementMemory({ rip: header, addend: 32 });
        a.jmp(done);
        a.label(overflow);
        a.incrementMemory({ rip: header, addend: 40 });
        a.label(done);
    });
    b.fn("rt.gcProfileBegin", 40, (a) => {
        a.call("rt.gcProfileFinalizeAllocation");
        a.call("rt.gcProfileStorageBefore");
        a.mov("rax", 1);
        a.store({ rip: "rt.gcProfileActive" }, "rax");
        a.store({ rip: "rt.gcProfileCollection" }, "rax");
        a.load("rax", { rip: "rt.gcEpoch" });
        a.add("rax", 1);
        a.store({ rip: "rt.gcProfileCollection", addend: 8 }, "rax");
        a.load("rax", { rip: attribution, addend: gcAttribution.storage + 40 });
        a.store({ rip: "rt.gcProfileCollection", addend: 16 }, "rax");
        gcProfileStamp(a, "rt.gcProfileCollection", 32);
    });
    b.fn("rt.gcProfileEnd", 40, (a) => {
        // End time was taken by rt.collect, before bookkeeping here.
        a.call("rt.gcProfileSurvival");
        a.call("rt.gcProfileStorageAfter");
        a.load("rax", { rip: "rt.liveBytes" });
        a.store({ rip: "rt.gcProfileCollection", addend: 24 }, "rax");
        a.mov("rax", 0);
        a.store({ rip: "rt.gcProfileActive" }, "rax");
        a.incrementMemory({ rip: header, addend: 16 });
        a.lea("rcx", { rip: "rt.gcProfileCollection" });
        a.call("rt.gcProfileAppend");
    });
    b.fn("rt.gcProfileSweepBegin", 40, (a) => {
        a.load("rax", { rip: "rt.gcProfileAllocationId" });
        a.store({ rip: "rt.gcProfileSweep", addend: 16 }, "rax");
        a.mov("rax", 2);
        a.store({ rip: "rt.gcProfileSweep" }, "rax");
        a.load("rax", { rip: "rt.gcEpoch" });
        a.store({ rip: "rt.gcProfileSweep", addend: 8 }, "rax");
        gcProfileStamp(a, "rt.gcProfileSweep", 32);
    });
    b.fn("rt.gcProfileSweepEnd", 40, (a) => {
        gcProfileStamp(a, "rt.gcProfileSweep", 72);
        a.load("rax", { rip: "rt.gcProfileSweep", addend: 72 });
        a.load("r10", { rip: "rt.gcProfileSweep", addend: 32 });
        a.sub("rax", "r10");
        a.load("r10", { rip: attribution, addend: 80 });
        a.add("rax", "r10");
        a.store({ rip: attribution, addend: 80 }, "rax");
        a.incrementMemory({ rip: header, addend: 24 });
        a.lea("rcx", { rip: "rt.gcProfileSweep" });
        a.call("rt.gcProfileAppend");
    });
    // Checked writes, no formatting, managed allocations or rt.fail. The
    // completion footer is written only after all event bytes were accepted.
    b.fn("rt.gcProfileWrite", 88, (a) => {
        const done = a.unique("done"),
            close = a.unique("close"),
            fail = a.unique("fail"),
            closed = a.unique("closed");
        a.load("rax", { rip: "rt.gcProfileWritten" });
        a.test("rax", "rax");
        a.jcc("ne", done);
        a.mov("rax", 1);
        a.store({ rip: "rt.gcProfileWritten" }, "rax");
        a.call("rt.gcProfileFinalizeAllocation");
        a.call("rt.gcProfileStorage");
        a.load("rax", { rip: "rt.gcProfileActive" });
        a.store({ rip: header, addend: 72 }, "rax");
        a.lea("rcx", { rip: "rt.gcProfilePath" });
        a.mov("rdx", 0x40000000);
        a.mov("r8", 0);
        a.mov("r9", 0);
        a.mov("rax", 2);
        a.store(slot(32), "rax");
        a.mov("rax", 0x80);
        a.store(slot(40), "rax");
        a.mov("rax", 0);
        a.store(slot(48), "rax");
        a.callImport("CreateFileW");
        a.cmp("rax", -1);
        a.jcc("e", fail);
        a.store(slot(56), "rax");
        a.mov("rax", 0);
        a.store(slot(80), "rax");
        for (const [symbol, length] of [
            [header, headerBytes],
            ["rt.gcProfileEvents", 0],
            [attribution, gcAttribution.size],
            [
                "rt.gcProfileStorageEvents",
                gcStorageCapacity * gcStorageRecordBytes,
            ],
            ["rt.gcProfileSites", -1],
            ["rt.gcProfileSources", -1],
            ["rt.gcProfileFooter", 8],
        ] as const) {
            a.load("rcx", slot(56));
            a.lea("rdx", { rip: symbol });
            if (length === -1) {
                a.load("r8", { rip: symbol });
                a.add("r8", 8);
            } else if (length) a.mov("r8", length);
            else {
                a.load("r8", { rip: header, addend: 32 });
                a.mov("rax", gcProfileRecordBytes);
                a.imul("r8", "rax");
            }
            a.store(slot(72), "r8");
            a.lea("r9", slot(64));
            a.mov("rax", 0);
            a.store(slot(64), "rax");
            a.store(slot(32), "rax");
            a.callImport("WriteFile");
            a.test("rax", "rax");
            a.jcc("e", close);
            a.load("rax", slot(64), 32);
            a.load("r10", slot(72));
            a.cmp("rax", "r10");
            a.jcc("ne", close);
        }
        a.mov("rax", 1);
        a.store(slot(80), "rax");
        a.label(close);
        a.load("rcx", slot(56));
        a.callImport("CloseHandle");
        a.test("rax", "rax");
        a.jcc("e", fail);
        a.load("rax", slot(80));
        a.test("rax", "rax");
        a.jcc("ne", closed);
        a.label(fail);
        a.mov("rcx", -12);
        a.callImport("GetStdHandle");
        a.mov("rcx", "rax");
        a.lea("rdx", { rip: "rt.gcProfileWarning" });
        a.mov("r8", warning.length);
        a.lea("r9", slot(64));
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.callImport("WriteFile");
        a.label(closed);
        a.label(done);
    });
    appendExitHook(b.bundle, "rt.gcProfileWrite");
    for (const [symbol, include] of [
        [
            "rt.gcProfileMetadataBytes",
            (name: string) => name.startsWith("rt.gcProfile"),
        ],
        [
            "rt.gcProfileAllocatorStaticBytes",
            (name: string) =>
                /^rt\.(classState|unswept|bigClassSizes|chunk(Table|Count|Used|Capacity)|large(List|Cache|CacheCount)|chunks|allocNoZero|heap(Low|High)?|liveBytes|blocks|hashSeed)$/.test(
                    name,
                ),
        ],
        [
            "rt.gcProfileCollectorStaticBytes",
            (name: string) =>
                !name.startsWith("rt.gcProfile") &&
                /^rt\.(gc|marked|weakList|freeBlockHook)/.test(name),
        ],
    ] as const) {
        const size = b.bundle.fragments
            .filter((f) => f.section !== ".text" && include(f.name))
            .reduce((n, f) => n + f.bytes.length, 0);
        new DataView(
            b.bundle.fragments.find((f) => f.name === symbol)!.bytes.buffer,
        ).setBigUint64(0, BigInt(size), true);
    }
}
