import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { driverRoot, hash } from "./workloads.mjs";
import { successful } from "./protocol.mjs";

const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
export const allocationMarker = "NONA_COMPLETED_ALLOCATIONS=";
export const allocationScope =
    "process-total completed calls to rt.alloc and rt.allocRaw, including startup, program and shutdown before the exit report; allocRawSlow fallback counted once; excludes OS allocations, bytes, live blocks and failed calls";
const overhead =
    "instrumented diagnostic only; extra call/load/increment/store per completed allocation; overhead not quantified; all timings excluded";
const modules = {
    "compiler.js": ["compileToIR"],
    "frontend/lexer.js": ["collectSourceUsage"],
    "backend/x64/codegen.js": ["generate"],
    "runtime/abi.js": ["RuntimeBuilder", "slot"],
    "runtime/function-builtin.js": ["prependFunctionBuiltin"],
    "link.js": ["requestLink"],
    "backend/linux/index.js": ["linkLinux"],
};

export function gcPauseCapability() {
    return {
        availability: "unavailable",
        reason: "No validated compatible GC pause diagnostic adapter; heap usage and live blocks are not pause telemetry",
        pauses: null,
        included: false,
        diagnostic: true,
    };
}

export function parseAllocations(stderr) {
    const matches = [
        ...stderr.matchAll(/^NONA_COMPLETED_ALLOCATIONS=(\d+)\r?$/gm),
    ];
    if (matches.length !== 1 || stderr.split(allocationMarker).length !== 2)
        throw new Error(
            "Missing, malformed or duplicate completed allocation report",
        );
    const count = Number(matches[0][1]);
    if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("Unsafe completed allocation count");
    return count;
}

export function allocationLayout(program) {
    const calls = (name) =>
        program.fragments.flatMap((f) =>
            f.name === "rt.allocRawSlow"
                ? []
                : f.fixups.filter((x) => x.target === name),
        );
    return ["rt.alloc", "rt.allocRaw", "rt.runExitHook"].every(
        (name) => calls(name).length > 0,
    );
}

// Same completed-call wrapper and allocation-free exit report as
// tests/helpers/object-allocation-counter.ts. This lives in the pinned driver;
// it is never injected into an ordinary timing image or the compared checkout.
export function instrumentAllocations(program, { RuntimeBuilder, slot }) {
    if (!allocationLayout(program))
        throw new Error("Unsupported completed-allocation runtime layout");
    const b = new RuntimeBuilder();
    b.bundle = program;
    const counter = "regression.completedAllocations";
    b.data(counter, new Uint8Array(8), ".data");
    for (const name of ["rt.alloc", "rt.allocRaw"]) {
        for (const fragment of program.fragments)
            for (const fixup of fragment.fixups)
                if (
                    fixup.target === name &&
                    fragment.name !== "rt.allocRawSlow"
                )
                    fixup.target = "regression.count." + name;
        b.fn("regression.count." + name, 40, (a) => {
            a.call(name);
            a.load("r10", { rip: counter });
            a.add("r10", 1);
            a.store({ rip: counter }, "r10");
        });
    }
    for (const fragment of program.fragments)
        for (const fixup of fragment.fixups)
            if (fixup.target === "rt.runExitHook")
                fixup.target = "regression.allocations.exit";
    b.data(
        "regression.allocations.prefix",
        new TextEncoder().encode(allocationMarker),
        ".rdata",
    );
    b.fn("regression.allocations.exit", 136, (a) => {
        a.call("rt.runExitHook");
        a.load("rax", { rip: counter });
        a.lea("r11", slot(120));
        a.mov("r10", 10);
        a.store({ base: "r11" }, "r10", 8);
        const digit = a.unique("digit");
        a.label(digit);
        a.mov("rdx", 0);
        a.div("r10");
        a.add("rdx", 48);
        a.sub("r11", 1);
        a.store({ base: "r11" }, "rdx", 8);
        a.test("rax", "rax");
        a.jcc("ne", digit);
        a.store(slot(40), "r11");
        a.lea("r8", slot(121));
        a.sub("r8", "r11");
        a.store(slot(48), "r8");
        a.mov("rcx", -12);
        a.callImport("GetStdHandle");
        a.store(slot(56), "rax");
        a.mov("rcx", "rax");
        a.lea("rdx", { rip: "regression.allocations.prefix" });
        a.mov("r8", allocationMarker.length);
        a.lea("r9", slot(64));
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.callImport("WriteFile");
        a.load("rcx", slot(56));
        a.load("rdx", slot(40));
        a.load("r8", slot(48));
        a.lea("r9", slot(64));
        a.mov("rax", 0);
        a.store(slot(32), "rax");
        a.callImport("WriteFile");
    });
    return counter;
}

function installProbe(program, api) {
    const { RuntimeBuilder, slot, prependFunctionBuiltin } = api;
    const b = new RuntimeBuilder();
    b.bundle = program;
    prependFunctionBuiltin(
        b,
        "regression.probe",
        "allocationFixture",
        0,
        "rt.globalObject",
    );
    b.fn("regression.probe.code", 72, (a) => {
        a.store(slot(40), "rcx");
        a.load("rax", { rip: "regression.completedAllocations" });
        a.store(slot(48), "rax");
        for (const [name, size] of [
            ["rt.alloc", 64],
            ["rt.allocRaw", 2048],
            ["rt.allocRaw", 64],
            ["rt.allocRaw", 64],
        ]) {
            a.mov("rcx", size);
            a.call(name);
            a.mov("r10", 123);
            a.store({ base: "rax" }, "r10");
        }
        a.load("rax", { rip: "regression.completedAllocations" });
        a.load("r10", slot(48));
        a.sub("rax", "r10");
        a.cvtsi2sd("xmm0", "rax");
        a.load("rcx", slot(40));
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
}

async function buildDiagnostic(c) {
    const capability = join(c.directory, "capability.json");
    const missing = Object.keys(modules).filter(
        (name) => !existsSync(join(c.root, "dist/src", name)),
    );
    if (missing.length) {
        save(capability, {
            availability: "unavailable",
            reason:
                "Missing historical diagnostic capability modules: " +
                missing.join(", "),
        });
        return;
    }
    const api = {};
    for (const [name, exports] of Object.entries(modules)) {
        const module = await import(
            pathToFileURL(join(c.root, "dist/src", name)).href
        );
        for (const key of exports) {
            if (typeof module[key] !== "function") {
                save(capability, {
                    availability: "unavailable",
                    reason: `Missing historical diagnostic export ${name}:${key}`,
                });
                return;
            }
            api[key] = module[key];
        }
    }
    // After this declaration, a supported compiler/build failure is fatal.
    save(capability, {
        availability: "available",
        adapter: "completed-allocation-v1",
        scope: allocationScope,
    });
    const source = readFileSync(c.entry, "utf8");
    const { result: ir, usage } = api.collectSourceUsage(() =>
        api.compileToIR(
            source,
            c.probe ? undefined : c.entry,
            undefined,
            "linux-x64",
            { inline: true, arrayPipelines: true },
        ),
    );
    const program = api.generate(
        c.probe ? { ...ir, runtimePrelude: false } : ir,
        { link: api.requestLink(usage, []), gcStress: c.gcStress === true },
    );
    if (c.probe) installProbe(program, api);
    if (!allocationLayout(program)) {
        save(capability, {
            availability: "unavailable",
            reason: "Historical runtime layout is incompatible with completed-allocation-v1",
        });
        return;
    }
    instrumentAllocations(program, api);
    writeFileSync(c.binary, api.linkLinux(program, "x64"));
    chmodSync(c.binary, 0o755);
}

export async function runAllocationDiagnostic(config, dependencies = {}) {
    const c = { ...config, directory: resolve(config.directory) };
    mkdirSync(dirname(c.directory), { recursive: true });
    mkdirSync(c.directory);
    const result = {
        availability: "failed",
        error: null,
        allocations: null,
        included: false,
        diagnostic: true,
        scope: allocationScope,
        overhead,
        cleanupComplete: true,
        samples: [],
        binaries: [],
        gcPauses: gcPauseCapability(),
    };
    const finish = () => {
        save(join(c.directory, "result.json"), result);
        return result;
    };
    const missing = Object.keys(modules).filter(
        (name) => !existsSync(join(c.root, "dist/src", name)),
    );
    if (missing.length) {
        Object.assign(result, {
            availability: "unavailable",
            reason:
                "Missing historical diagnostic capability modules: " +
                missing.join(", "),
        });
        return finish();
    }
    if (
        !dependencies.measure &&
        (process.platform !== "linux" ||
            process.arch !== "x64" ||
            process.env.GITHUB_ACTIONS !== "true" ||
            process.env.RUNNER_ENVIRONMENT !== "github-hosted")
    ) {
        Object.assign(result, {
            availability: "unavailable",
            reason: "Native diagnostic validation requires Linux x64 GitHub-hosted runner",
        });
        return finish();
    }
    const measure =
        dependencies.measure ?? (await import("./process.mjs")).measureProcess;
    const start = performance.now();
    const remaining = () => {
        const n = c.timeoutSeconds - (performance.now() - start) / 1000;
        if (!(n > 0)) throw new Error("Allocation diagnostic budget exhausted");
        return n;
    };
    const run = async (id, command) => {
        const timeoutSeconds = remaining();
        // A rejected supervisor never returns a cleanup receipt.
        result.cleanupComplete = false;
        const r = await measure({
            command,
            directory: join(c.directory, id),
            cwd: c.cwd,
            env: c.env,
            timeoutSeconds,
        });
        result.cleanupComplete = r.cleanupComplete === true;
        result.samples.push({
            id,
            ...r,
            included: false,
            diagnostic: true,
            overhead,
        });
        if (!successful(r)) {
            result.interrupted = r.interrupted;
            result.timedOut = r.timedOut;
            result.signal = r.signal;
            throw new Error(
                `Supported diagnostic ${id} failed; raw receipt retained`,
            );
        }
        return r;
    };
    const build = async (id, entry, probe, gcStress = false) => {
        const directory = join(c.directory, id);
        mkdirSync(directory);
        const binary = join(directory, "counted");
        const configFile = join(directory, "build-config.json");
        save(configFile, {
            root: c.root,
            directory,
            binary,
            entry,
            probe,
            gcStress,
        });
        await run(id + "-build", [
            process.execPath,
            fileURLToPath(import.meta.url),
            "--build",
            configFile,
        ]);
        const capability = JSON.parse(
            readFileSync(join(directory, "capability.json"), "utf8"),
        );
        if (capability.availability !== "available") {
            Object.assign(result, capability);
            return null;
        }
        const image = readFileSync(binary);
        if (!image.length) throw new Error("Empty diagnostic image");
        result.binaries.push({
            id,
            path: binary,
            sha256: hash(image),
            bytes: image.length,
            input: entry,
            inputSha256: hash(readFileSync(entry)),
            gcStress,
            diagnostic: true,
            overhead,
        });
        return binary;
    };
    try {
        for (const gcStress of [false, true]) {
            const id = gcStress ? "probe-gc" : "probe";
            const binary = await build(
                id,
                join(
                    driverRoot,
                    "bench/regression/fixtures/allocation-probe.cjs",
                ),
                true,
                gcStress,
            );
            if (!binary) return finish();
            const sample = await run(id + "-run", [binary]);
            parseAllocations(sample.stderr);
            if (sample.stdout.trim() !== "4")
                throw new Error(
                    "Completed allocator fixture must count exactly four calls (normal/raw-slow/raw-fast)",
                );
        }
        result.validation = {
            availability: "available",
            expectedDelta: 4,
            modes: ["ordinary", "gc-stress"],
            scope: allocationScope,
        };
        const binary = await build("workload", c.entry, false);
        if (!binary) return finish();
        const sample = await run("workload-run", [binary]);
        result.allocations = parseAllocations(sample.stderr);
        result.stdout = sample.stdout;
        result.stderr = sample.stderr;
        result.availability = "available";
    } catch (error) {
        result.availability = "failed";
        result.error = String(error);
    }
    return finish();
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href &&
    process.argv[2] === "--build"
)
    await buildDiagnostic(JSON.parse(readFileSync(process.argv[3], "utf8")));
