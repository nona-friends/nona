import { RuntimeBuilder, slot } from "./abi.js";
import type { Assembler } from "../backend/machine/context.js";
import { emitLinuxPoolThreads } from "./worker-pool-linux.js";

export const workerPoolLimit = 64;
export const workerThreadLimit = 16;
export const workerPayloadLimit = 1024 * 1024;

export const poolSymbol = (name: string) => "workerPool." + name;
const memory = (name: string) => ({ rip: poolSymbol(name) });

export const JobState = { free: 0, queued: 1, running: 2, ready: 3 };
const { free, queued, running, ready } = JobState;
export const PoolError = {
    cancelled: -1,
    saturated: -2,
    closed: -3,
    startFailed: -4,
    noMemory: -5,
    stale: -6,
    exhausted: -7,
    invalid: -8,
};

// The pool owns the native block from admission to take. Only the worker
// that claims a running slot can access its payload until publication.
// All descriptor fields and the two wait predicates are protected by lock.
const J = {
    state: 0,
    id: 8,
    kind: 16,
    gated: 24,
    cancelled: 32,
    bytes: 40,
    length: 48,
    result: 56,
    stride: 64,
};
const THREAD_STRIDE = 16;

function lock(a: Assembler): void {
    a.call(poolSymbol("lock"));
}

function unlock(a: Assembler): void {
    // The lock helpers preserve all other volatile registers, including RAX.
    a.call(poolSymbol("unlock"));
}

function signal(a: Assembler, name: "work" | "completion"): void {
    a.lea("rcx", memory(name));
    a.load("rax", { base: "rcx" }, 32);
    a.add("rax", 1);
    a.store({ base: "rcx" }, "rax", 32);
    a.call(poolSymbol("wake"));
}

function wait(a: Assembler, name: "work" | "completion"): void {
    // EDX is the snapshot taken under lock. R8 is the timeout.
    a.lea("rcx", memory(name));
    a.call(poolSymbol("wait"));
}

function windowsThreads(b: RuntimeBuilder): void {
    const api = (name: string) => poolSymbol("api." + name);
    for (const name of ["CreateThread", "WaitForSingleObject", "CloseHandle"])
        b.bundle.imports.push({ dll: "KERNEL32.dll", name, symbol: api(name) });
    for (const name of ["WaitOnAddress", "WakeByAddressAll"])
        b.bundle.imports.push({
            dll: "KERNELBASE.dll",
            name,
            symbol: api(name),
        });
    b.fn(poolSymbol("startThread"), 56, (a) => {
        a.store(slot(48), "rcx");
        a.mov("r8", "rdx");
        a.mov("rax", 0x10000); // STACK_SIZE_PARAM_IS_A_RESERVATION
        a.store(slot(32), "rax");
        a.mov("rax", 0);
        a.store(slot(40), "rax");
        a.mov("rcx", 0);
        a.mov("rdx", 1024 * 1024);
        a.mov("r9", 0);
        a.callImport(api("CreateThread"));
        a.load("r10", slot(48));
        a.store({ base: "r10" }, "rax");
    });
    b.fn(poolSymbol("joinThread"), 56, (a) => {
        a.load("rcx", { base: "rcx" });
        a.store(slot(40), "rcx");
        a.mov("rdx", -1);
        a.callImport(api("WaitForSingleObject"));
        a.load("rcx", slot(40));
        a.callImport(api("CloseHandle"));
    });
    b.fn(poolSymbol("wait"), 56, (a) => {
        a.store(slot(40), "rdx", 32);
        a.lea("rdx", slot(40));
        a.mov("r9", "r8");
        a.mov("r8", 4);
        a.callImport(api("WaitOnAddress"));
    });
    b.fn(poolSymbol("wake"), 40, (a) => a.callImport(api("WakeByAddressAll")));
}

function initialize(b: RuntimeBuilder, linux: boolean): void {
    if (linux) emitLinuxPoolThreads(b);
    else windowsThreads(b);
    for (const name of [
        "lockWord",
        "work",
        "completion",
        "lastId",
        "outstanding",
        "closing",
        "threads",
    ])
        b.data(poolSymbol(name), new Uint8Array(8), ".data");
    for (const [name, value] of [
        ["capacity", workerPoolLimit],
        ["configured", 4],
    ] as const) {
        const bytes = new Uint8Array(8);
        bytes[0] = value;
        b.data(poolSymbol(name), bytes, ".data");
    }
    b.data(
        poolSymbol("jobs"),
        new Uint8Array(workerPoolLimit * J.stride),
        ".data",
    );
    b.data(
        poolSymbol("threadRecords"),
        new Uint8Array(workerThreadLimit * THREAD_STRIDE),
        ".data",
    );

    b.fn(poolSymbol("lock"), 8, (a) => {
        const spin = a.unique("spin");
        a.store(slot(0), "rax");
        a.label(spin);
        a.mov("rax", 1);
        a.atomicExchange(memory("lockWord"), "rax", 64);
        a.test("rax", "rax");
        a.jcc("ne", spin);
        a.load("rax", slot(0));
    });
    b.fn(poolSymbol("unlock"), 8, (a) => {
        a.store(slot(0), "rax");
        a.mov("rax", 0);
        a.atomicExchange(memory("lockWord"), "rax", 64);
        a.load("rax", slot(0));
    });

    // RCX is a state. Return its oldest member (the first free slot for
    // state zero), or null. Queued jobs are claimed in admission order.
    b.fn(poolSymbol("oldest"), 8, (a) => {
        const loop = a.unique("loop"),
            next = a.unique("next"),
            done = a.unique("done"),
            first = a.unique("first");
        a.lea("r10", memory("jobs"));
        a.load("r9", memory("capacity"));
        a.mov("rax", 0);
        a.mov("rdx", Number.MAX_SAFE_INTEGER);
        a.label(loop);
        a.load("r11", { base: "r10", disp: J.state });
        a.cmp("r11", "rcx");
        a.jcc("ne", next);
        a.test("rcx", "rcx");
        a.jcc("e", first);
        a.load("r11", { base: "r10", disp: J.id });
        a.cmp("r11", "rdx");
        a.jcc("a", next);
        a.mov("rdx", "r11");
        a.mov("rax", "r10");
        a.label(next);
        a.add("r10", J.stride);
        a.sub("r9", 1);
        a.jcc("ne", loop);
        a.jmp(done);
        a.label(first);
        a.mov("rax", "r10");
        a.label(done);
    });
    // RCX is a generation. Return its live slot, or null. Taking a slot
    // clears the generation before the slot can be reused.
    b.fn(poolSymbol("lookup"), 8, (a) => {
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.mov("rax", 0);
        a.test("rcx", "rcx");
        a.jcc("le", done);
        a.lea("rax", memory("jobs"));
        a.load("r9", memory("capacity"));
        a.label(loop);
        a.load("r11", { base: "rax", disp: J.id });
        a.cmp("r11", "rcx");
        a.jcc("e", done);
        a.add("rax", J.stride);
        a.sub("r9", 1);
        a.jcc("ne", loop);
        a.mov("rax", 0);
        a.label(done);
    });
}

function emitWorker(b: RuntimeBuilder): void {
    b.fn(poolSymbol("worker"), 72, (a) => {
        const claim = a.unique("claim"),
            selected = a.unique("selected"),
            gated = a.unique("gated"),
            execute = a.unique("execute"),
            publish = a.unique("publish"),
            cancelled = a.unique("cancelled"),
            committed = a.unique("committed"),
            failure = a.unique("failure"),
            exit = a.unique("exit");
        a.label(claim);
        lock(a);
        a.mov("rcx", queued);
        a.call(poolSymbol("oldest"));
        a.test("rax", "rax");
        a.jcc("ne", selected);
        a.load("rax", memory("closing"));
        a.test("rax", "rax");
        a.jcc("ne", exit);
        a.load("rdx", memory("work"), 32);
        unlock(a);
        a.mov("r8", -1);
        wait(a, "work");
        a.jmp(claim);
        a.label(selected);
        a.store(slot(40), "rax");
        a.mov("r10", running);
        a.store({ base: "rax", disp: J.state }, "r10");

        // The probe's gate is controlled by the event-loop thread. It uses
        // the work predicate to exercise cancellation while running.
        a.label(gated);
        a.load("r10", slot(40));
        a.load("rax", { base: "r10", disp: J.cancelled });
        a.test("rax", "rax");
        a.jcc("ne", cancelled);
        a.load("rax", { base: "r10", disp: J.gated });
        a.test("rax", "rax");
        a.jcc("e", execute);
        a.load("rdx", memory("work"), 32);
        unlock(a);
        a.mov("r8", -1);
        wait(a, "work");
        lock(a);
        a.jmp(gated);

        a.label(execute);
        unlock(a);
        a.load("rax", { base: "r10", disp: J.kind });
        a.cmp("rax", 1);
        a.jcc("ne", failure);
        // Probe handler operates on the owned native input in place. A real
        // provider can dispatch to a native-only kernel here.
        a.load("rcx", { base: "r10", disp: J.bytes });
        a.load("rdx", { base: "r10", disp: J.length });
        a.call(poolSymbol("invert"));
        a.mov("rax", 0);
        a.jmp(publish);
        a.label(failure);
        a.mov("rax", 1); // Probe operation error, distinct from pool errors.
        a.label(publish);
        lock(a);
        a.load("r10", slot(40));
        a.load("r11", { base: "r10", disp: J.cancelled });
        a.test("r11", "r11");
        a.jcc("e", committed);
        a.label(cancelled);
        a.mov("rax", PoolError.cancelled);
        a.label(committed);
        a.store({ base: "r10", disp: J.result }, "rax");
        a.mov("rax", ready);
        a.store({ base: "r10", disp: J.state }, "rax");
        signal(a, "completion");
        unlock(a);
        a.jmp(claim);
        a.label(exit);
        unlock(a);
        a.mov("rax", 0);
    });
}

function emitAdmission(b: RuntimeBuilder, linux: boolean): void {
    b.fn(poolSymbol("invert"), 8, (a) => {
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.test("rdx", "rdx");
        a.jcc("e", done);
        a.mov("r8", 255);
        a.label(loop);
        a.load("rax", { base: "rcx" }, 8);
        a.xor("rax", "r8");
        a.store({ base: "rcx" }, "rax", 8);
        a.add("rcx", 1);
        a.sub("rdx", 1);
        a.jcc("ne", loop);
        a.label(done);
    });
    b.fn(poolSymbol("configure"), 40, (a) => {
        const busy = a.unique("busy"),
            done = a.unique("done");
        lock(a);
        a.load("rax", memory("lastId"));
        a.load("r10", memory("closing"));
        a.or("rax", "r10");
        a.load("r10", memory("threads"));
        a.or("rax", "r10");
        a.jcc("ne", busy);
        a.store(memory("configured"), "rcx");
        a.store(memory("capacity"), "rdx");
        a.jmp(done);
        a.label(busy);
        a.mov("rax", PoolError.closed);
        a.label(done);
        unlock(a);
    });
    // Lock held. A startup failure closes admission, wakes the partial pool
    // and hands it to the event loop for joining.
    b.fn(poolSymbol("start"), 56, (a) => {
        const loop = a.unique("loop"),
            failed = a.unique("failed"),
            done = a.unique("done");
        a.load("rax", memory("threads"));
        a.test("rax", "rax");
        a.jcc("ne", done);
        if (linux) {
            // Future native operations can use HeapAlloc without bypassing
            // the process heap's agent lock while workers are running.
            a.mov("rax", 1);
            a.store({ rip: "linux.threaded" }, "rax");
        }
        a.label(loop);
        a.load("rax", memory("threads"));
        a.load("r10", memory("configured"));
        a.cmp("rax", "r10");
        a.jcc("e", done);
        a.shl("rax", 4);
        a.lea("rcx", memory("threadRecords"));
        a.add("rcx", "rax");
        a.lea("rdx", { rip: poolSymbol("worker") });
        a.call(poolSymbol("startThread"));
        a.test("rax", "rax");
        a.jcc("e", failed);
        a.load("rax", memory("threads"));
        a.add("rax", 1);
        a.store(memory("threads"), "rax");
        a.jmp(loop);
        a.label(failed);
        a.mov("rax", 1);
        a.store(memory("closing"), "rax");
        signal(a, "work");
        a.mov("rax", PoolError.startFailed);
        a.label(done);
    });

    // Native-only ABI: (kind, gate, borrowed bytes, length). The caller
    // retains the borrowed bytes through this short synchronous copy.
    b.fn(poolSymbol("submit"), 88, (a) => {
        const invalid = a.unique("invalid");
        a.cmp("rcx", 1);
        a.jcc("l", invalid);
        a.cmp("rcx", 2);
        a.jcc("g", invalid);
        a.cmp("r9", workerPayloadLimit);
        a.jcc("a", invalid);
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.store(slot(64), "r9");
        const closed = a.unique("closed"),
            full = a.unique("full"),
            exhausted = a.unique("exhausted"),
            noMemory = a.unique("noMemory"),
            initialized = a.unique("initialized"),
            done = a.unique("done");
        lock(a);
        a.load("rax", memory("closing"));
        a.test("rax", "rax");
        a.jcc("ne", closed);
        a.load("rax", memory("lastId"));
        a.mov("r10", Number.MAX_SAFE_INTEGER);
        a.cmp("rax", "r10");
        a.jcc("ae", exhausted);
        a.mov("rcx", free);
        a.call(poolSymbol("oldest"));
        a.test("rax", "rax");
        a.jcc("e", full);
        a.store(slot(72), "rax");
        a.call(poolSymbol("start"));
        a.test("rax", "rax");
        a.jcc("s", done);
        a.load("r8", slot(64));
        a.mov("rax", 0);
        a.test("r8", "r8");
        a.jcc("e", initialized);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapAlloc");
        a.test("rax", "rax");
        a.jcc("e", noMemory);
        a.label(initialized);
        a.load("r10", slot(72));
        a.store({ base: "r10", disp: J.bytes }, "rax");
        a.mov("rcx", "rax");
        a.load("rdx", slot(56));
        a.load("r8", slot(64));
        a.call(poolSymbol("copy"));
        a.load("r10", slot(72));
        for (const [offset, field] of [
            [40, J.kind],
            [48, J.gated],
            [64, J.length],
        ] as const) {
            a.load("rax", slot(offset));
            a.store({ base: "r10", disp: field }, "rax");
        }
        a.mov("rax", 0);
        a.store({ base: "r10", disp: J.cancelled }, "rax");
        a.mov("rax", queued);
        a.store({ base: "r10", disp: J.state }, "rax");
        a.load("rax", memory("lastId"));
        a.add("rax", 1);
        a.store(memory("lastId"), "rax");
        a.store({ base: "r10", disp: J.id }, "rax");
        a.load("rax", memory("outstanding"));
        a.add("rax", 1);
        a.store(memory("outstanding"), "rax");
        signal(a, "work");
        a.load("rax", memory("lastId"));
        a.jmp(done);
        for (const [label, error] of [
            [closed, PoolError.closed],
            [full, PoolError.saturated],
            [exhausted, PoolError.exhausted],
            [noMemory, PoolError.noMemory],
        ] as const) {
            a.label(label);
            a.mov("rax", error);
            a.jmp(done);
        }
        a.label(done);
        unlock(a);
        const returned = a.unique("returned");
        a.jmp(returned);
        a.label(invalid);
        a.mov("rax", PoolError.invalid);
        a.label(returned);
    });

    b.fn(poolSymbol("copy"), 8, (a) => {
        const loop = a.unique("loop"),
            done = a.unique("done");
        a.test("r8", "r8");
        a.jcc("e", done);
        a.label(loop);
        a.load("rax", { base: "rdx" }, 8);
        a.store({ base: "rcx" }, "rax", 8);
        a.add("rdx", 1);
        a.add("rcx", 1);
        a.sub("r8", 1);
        a.jcc("ne", loop);
        a.label(done);
    });
}

function emitCompletion(b: RuntimeBuilder): void {
    // One successful publication makes a slot permanently ready for this
    // generation. Only the receiving thread may take or discard that slot.
    b.fn(poolSymbol("next"), 56, (a) => {
        a.store(slot(40), "rcx");
        const finished = a.unique("finished"),
            absent = a.unique("absent");
        lock(a);
        a.mov("rcx", ready);
        a.call(poolSymbol("oldest"));
        a.test("rax", "rax");
        a.jcc("ne", finished);
        a.load("r10", memory("outstanding"));
        a.test("r10", "r10");
        a.jcc("e", absent);
        a.load("r8", slot(40));
        a.test("r8", "r8");
        a.jcc("e", absent);
        a.load("rdx", memory("completion"), 32);
        unlock(a);
        wait(a, "completion");
        lock(a);
        a.mov("rcx", ready);
        a.call(poolSymbol("oldest"));
        a.test("rax", "rax");
        a.jcc("e", absent);
        a.label(finished);
        a.load("rax", { base: "rax", disp: J.id });
        a.label(absent);
        unlock(a);
    });
    b.fn(poolSymbol("measure"), 40, (a) => {
        const stale = a.unique("stale"),
            rejected = a.unique("rejected"),
            done = a.unique("done");
        lock(a);
        a.call(poolSymbol("lookup"));
        a.test("rax", "rax");
        a.jcc("e", stale);
        a.load("r10", { base: "rax", disp: J.state });
        a.cmp("r10", ready);
        a.jcc("ne", stale);
        a.load("r10", { base: "rax", disp: J.result });
        a.test("r10", "r10");
        a.jcc("ne", rejected);
        a.load("rax", { base: "rax", disp: J.length });
        a.jmp(done);
        a.label(rejected);
        a.mov("rax", -1); // Read the actual status with take().
        a.jmp(done);
        a.label(stale);
        a.mov("rax", PoolError.stale);
        a.label(done);
        unlock(a);
    });
    b.fn(poolSymbol("take"), 88, (a) => {
        a.store(slot(40), "rdx");
        a.store(slot(48), "r8");
        a.store(slot(56), "r9");
        const stale = a.unique("stale"),
            invalid = a.unique("invalid"),
            dispose = a.unique("dispose"),
            clear = a.unique("clear"),
            done = a.unique("done");
        lock(a);
        a.call(poolSymbol("lookup"));
        a.test("rax", "rax");
        a.jcc("e", stale);
        a.load("r10", { base: "rax", disp: J.state });
        a.cmp("r10", ready);
        a.jcc("ne", stale);
        a.store(slot(64), "rax");
        a.load("r10", { base: "rax", disp: J.result });
        a.store(slot(72), "r10");
        a.test("r10", "r10");
        a.jcc("ne", dispose);
        a.load("r10", slot(56));
        a.test("r10", "r10");
        a.jcc("ne", dispose);
        a.load("r8", { base: "rax", disp: J.length });
        a.load("r10", slot(48));
        a.cmp("r10", "r8");
        a.jcc("b", invalid);
        a.load("rcx", slot(40));
        a.load("rdx", { base: "rax", disp: J.bytes });
        a.call(poolSymbol("copy"));
        a.label(dispose);
        a.load("rax", slot(64));
        a.load("r8", { base: "rax", disp: J.bytes });
        a.test("r8", "r8");
        a.jcc("e", clear);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        a.callImport("HeapFree");
        a.label(clear);
        a.load("rax", slot(64));
        a.mov("r10", 0);
        a.store({ base: "rax", disp: J.bytes }, "r10");
        a.store({ base: "rax", disp: J.id }, "r10");
        a.store({ base: "rax", disp: J.state }, "r10");
        a.load("rax", memory("outstanding"));
        a.sub("rax", 1);
        a.store(memory("outstanding"), "rax");
        a.load("rax", slot(72));
        a.jmp(done);
        a.label(stale);
        a.mov("rax", PoolError.stale);
        a.jmp(done);
        a.label(invalid);
        a.mov("rax", PoolError.invalid);
        a.label(done);
        unlock(a);
    });
}

function emitControl(b: RuntimeBuilder): void {
    // RCX is a live job pointer, lock held. Queued jobs can be published
    // now; a running job keeps its native storage until the worker returns.
    b.fn(poolSymbol("cancelJob"), 8, (a) => {
        const pending = a.unique("pending"),
            changed = a.unique("changed"),
            no = a.unique("no"),
            done = a.unique("done");
        a.load("rax", { base: "rcx", disp: J.state });
        a.cmp("rax", queued);
        a.jcc("e", pending);
        a.cmp("rax", running);
        a.jcc("ne", no);
        a.load("rax", { base: "rcx", disp: J.cancelled });
        a.test("rax", "rax");
        a.jcc("e", changed);
        a.jmp(no);
        a.label(pending);
        a.mov("rax", PoolError.cancelled);
        a.store({ base: "rcx", disp: J.result }, "rax");
        a.mov("rax", ready);
        a.store({ base: "rcx", disp: J.state }, "rax");
        a.label(changed);
        a.mov("rax", 1);
        a.store({ base: "rcx", disp: J.cancelled }, "rax");
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });
    b.fn(poolSymbol("change"), 56, (a) => {
        a.store(slot(40), "rdx"); // zero cancels; one releases the probe gate
        const release = a.unique("release"),
            changed = a.unique("changed"),
            no = a.unique("no"),
            done = a.unique("done");
        lock(a);
        a.call(poolSymbol("lookup"));
        a.test("rax", "rax");
        a.jcc("e", no);
        a.load("rdx", slot(40));
        a.test("rdx", "rdx");
        a.jcc("ne", release);
        a.mov("rcx", "rax");
        a.call(poolSymbol("cancelJob"));
        a.test("rax", "rax");
        a.jcc("e", no);
        signal(a, "completion");
        a.jmp(changed);
        a.label(release);
        a.load("r10", { base: "rax", disp: J.state });
        a.cmp("r10", ready);
        a.jcc("e", no);
        a.load("r10", { base: "rax", disp: J.cancelled });
        a.test("r10", "r10");
        a.jcc("ne", no);
        a.load("r10", { base: "rax", disp: J.gated });
        a.test("r10", "r10");
        a.jcc("e", no);
        a.mov("r10", 0);
        a.store({ base: "rax", disp: J.gated }, "r10");
        a.label(changed);
        signal(a, "work");
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
        unlock(a);
    });
    b.fn(poolSymbol("close"), 56, (a) => {
        const loop = a.unique("loop"),
            notify = a.unique("notify"),
            done = a.unique("done");
        lock(a);
        a.load("rax", memory("closing"));
        a.test("rax", "rax");
        a.jcc("ne", done);
        a.mov("rax", 1);
        a.store(memory("closing"), "rax");
        a.test("rcx", "rcx");
        a.jcc("e", notify);
        a.load("rax", memory("capacity"));
        a.store(slot(40), "rax");
        a.lea("rcx", memory("jobs"));
        a.label(loop);
        a.call(poolSymbol("cancelJob"));
        a.add("rcx", J.stride);
        a.load("rax", slot(40));
        a.sub("rax", 1);
        a.store(slot(40), "rax");
        a.jcc("ne", loop);
        signal(a, "completion");
        a.label(notify);
        signal(a, "work");
        a.label(done);
        unlock(a);
    });
    b.fn(poolSymbol("join"), 56, (a) => {
        const no = a.unique("no"),
            loop = a.unique("loop"),
            joined = a.unique("joined");
        lock(a);
        a.load("rax", memory("closing"));
        a.cmp("rax", 1);
        a.jcc("ne", no);
        a.load("rax", memory("outstanding"));
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.mov("rax", 2);
        a.store(memory("closing"), "rax");
        a.load("rax", memory("threads"));
        a.store(slot(40), "rax");
        unlock(a);
        a.label(loop);
        a.load("rax", slot(40));
        a.test("rax", "rax");
        a.jcc("e", joined);
        a.sub("rax", 1);
        a.store(slot(40), "rax");
        a.shl("rax", 4);
        a.lea("rcx", memory("threadRecords"));
        a.add("rcx", "rax");
        a.call(poolSymbol("joinThread"));
        a.jmp(loop);
        a.label(joined);
        lock(a);
        a.mov("rax", 0);
        a.store(memory("threads"), "rax");
        a.label(no);
        unlock(a);
    });
    b.fn(poolSymbol("state"), 40, (a) => {
        const done = a.unique("done");
        lock(a);
        a.call(poolSymbol("lookup"));
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("rax", { base: "rax", disp: J.state });
        a.label(done);
        unlock(a);
    });
    b.fn(poolSymbol("snapshot"), 40, (a) => {
        // One exact JS number: three 7-bit counts (<=64), 5 thread bits
        // (<=16), then 27 bits for payload bytes (<=64 * 1 MiB).
        const loop = a.unique("loop"),
            skip = a.unique("skip");
        lock(a);
        a.load("rax", memory("threads"));
        a.shl("rax", 21);
        a.lea("r10", memory("jobs"));
        a.load("r8", memory("capacity"));
        a.label(loop);
        a.load("rcx", { base: "r10", disp: J.state });
        a.test("rcx", "rcx");
        a.jcc("e", skip);
        a.load("rdx", { base: "r10", disp: J.length });
        a.shl("rdx", 26);
        a.add("rax", "rdx");
        a.sub("rcx", 1);
        a.mov("rdx", "rcx");
        a.shl("rcx", 3);
        a.sub("rcx", "rdx"); // (state - 1) * 7
        a.mov("rdx", 1);
        a.shl("rdx", "cl");
        a.add("rax", "rdx");
        a.label(skip);
        a.add("r10", J.stride);
        a.sub("r8", 1);
        a.jcc("ne", loop);
        unlock(a);
    });
}

export function emitWorkerPoolCore(b: RuntimeBuilder, linux: boolean): void {
    initialize(b, linux);
    emitWorker(b);
    emitAdmission(b, linux);
    emitCompletion(b);
    emitControl(b);
}
