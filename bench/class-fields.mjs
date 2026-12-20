// Bounded serial field-definition comparison (#746). Build first.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compileToIR } from "../dist/src/compiler.js";
import { collectSourceUsage } from "../dist/src/frontend/lexer.js";
import { generate } from "../dist/src/backend/x64/codegen.js";
import { requestLink } from "../dist/src/link.js";
import { linkPe } from "../dist/src/backend/pe/writer.js";
import { linkLinux } from "../dist/src/backend/linux/index.js";
import { requireHostTarget } from "../dist/src/target.js";
import { RuntimeBuilder } from "../dist/src/runtime/abi.js";
import * as propertyCache from "../dist/src/runtime/property-cache.js";
import { textSize } from "./calls/image-size.mjs";
import { prependFunctionBuiltin } from "../dist/src/runtime/function-builtin.js";
import {
    countGuiAllocations,
    guiAllocationCounter,
} from "../dist/tests/helpers/gui-allocation-counter.js";

const args = process.argv.slice(2);
const option = (name) =>
    args.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
const smoke = args.includes("--smoke");
const diagnostics = args.includes("--diagnostics");
// The hosted comparison copies this driver to the pre-transition compiler.
const baseline = args.includes("--baseline");
if (baseline !== (propertyCache.fieldCacheEvents === undefined))
    throw new Error(
        "--baseline requires the pre-transition compiler and vice versa",
    );
const instances = smoke ? 32 : 10000;
const trials = smoke ? 2 : 7;
const target = requireHostTarget();
if (!["win32-x64", "linux-x64"].includes(target))
    throw new Error("Field benchmark requires a Windows or Linux x64 host");

// Each case has its own executable and one construction site. Mixed receivers
// have the same properties and values as stable receivers, in reverse order.
// A proxy forwards public definitions, but is never an ordinary shape receiver.
const cases = [
    { name: "stable", incoming: "stable", fields: "public" },
    { name: "stable-empty", incoming: "stable", fields: "empty" },
    { name: "mixed", incoming: "mixed", fields: "public" },
    { name: "mixed-empty", incoming: "mixed", fields: "empty" },
    { name: "computed", incoming: "stable", fields: "computed" },
    { name: "private", incoming: "stable", fields: "private" },
    { name: "proxy", incoming: "proxy", fields: "public" },
    { name: "proxy-empty", incoming: "proxy", fields: "empty" },
    { name: "fresh", incoming: "fresh", fields: "public" },
    { name: "fresh-empty", incoming: "fresh", fields: "empty" },
    { name: "allocation", incoming: "fresh", fields: "allocation" },
];
const selected = option("--only")?.split(",") ?? cases.map((c) => c.name);
if (selected.some((name) => !cases.some((c) => c.name === name)))
    throw new Error("Unknown case in --only");
const directory = resolve(
    option("--out") ??
        `bench/results/class-fields-${smoke ? "smoke" : "baseline"}${diagnostics ? "-diagnostics" : ""}`,
);
// Keep each run's raw receipts; accidentally reusing a directory is an error.
mkdirSync(dirname(directory), { recursive: true });
mkdirSync(directory, { recursive: false });
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function sourceFor({ incoming, fields }) {
    const replacement = incoming !== "fresh";
    const setup = replacement
        ? `
class Base { constructor(o) { return o; } }
function receiver(i) {
    const o = {};
    ${incoming === "mixed" ? "if (i % 2) { o.y = 2; o.x = 1; } else" : ""}
    { o.x = 1; o.y = 2; }
    return ${incoming === "proxy" ? "new Proxy(o, handler)" : "o"};
}
${incoming === "proxy" ? "const handler = {defineProperty(t,k,d) { return Reflect.defineProperty(t,k,d); }};" : ""}
`
        : "";
    const declarations = {
        public: "a = 3; b = 5; c = 7; d = 11;",
        computed: "[key] = 3; [symbol] = 5; ['c'] = 7; ['d'] = 11;",
        private:
            "#a = 3; #b = 5; #c = 7; #d = 11; static checksum(o) { return o.#a + o.#b + o.#c + o.#d; }",
        empty: "",
        allocation: "",
    };
    const body =
        fields === "allocation"
            ? ""
            : `class Subject ${replacement ? "extends Base" : ""} { ${declarations[fields]} }`;
    const read =
        fields === "private"
            ? "Subject.checksum(o)"
            : fields === "computed"
              ? "o[key] + o[symbol] + o.c + o.d"
              : fields === "public"
                ? "o.a + o.b + o.c + o.d"
                : "Object.keys(o).length";
    const expected =
        fields === "empty" || fields === "allocation"
            ? replacement
                ? 2
                : 0
            : 26;
    return `
${setup}
${fields === "computed" ? "const key = 'a'; const symbol = Symbol('b');" : ""}
${body}
const counted = typeof globalThis.fieldBenchAllocations === 'function';
function batch(n, warmup) {
    const inputs = [], results = [];
    for (let i = 0; i < n; i++) {
        ${replacement ? "inputs.push(receiver(i));" : ""}
        results.push(null);
    }
    const before = counted ? globalThis.fieldBenchAllocations() : performance.now();
    for (let i = 0; i < n; i++)
        results[i] = ${fields === "allocation" ? "{}" : replacement ? "new Subject(inputs[i])" : "new Subject()"};
    const delta = (counted ? globalThis.fieldBenchAllocations() : performance.now()) - before;
    let checksum = 0;
    for (let i = 0; i < n; i++) {
        const o = results[i];
        ${replacement ? "if (o !== inputs[i] || o.x !== 1 || o.y !== 2) throw new Error('receiver changed');" : ""}
        const check = ${read};
        if (check !== ${expected}) throw new Error('wrong instance checksum');
        checksum += check;
    }
    console.log(JSON.stringify({warmup, instances:n, checksum,
        elapsedMs:counted ? null : delta, allocations:counted ? delta : null}));
}
batch(${instances}, true);
for (let trial = 0; trial < (counted ? 1 : ${trials}); trial++) batch(${instances}, false);
`;
}

function build(source, fileName) {
    const { result: ir, usage } = collectSourceUsage(() =>
        compileToIR(source, fileName, undefined, target),
    );
    const program = generate(ir, {
        link: requestLink(usage, []),
        gcStress: false,
        propertyCache: { diagnostics },
    });
    if (diagnostics) {
        // Reuse the test-only completed-allocation wrappers. The native
        // getter itself neither allocates nor introduces a safepoint.
        countGuiAllocations(program);
        const b = new RuntimeBuilder();
        b.bundle = program;
        const getter = "bench.fields.allocations";
        prependFunctionBuiltin(
            b,
            getter,
            "fieldBenchAllocations",
            0,
            "rt.globalObject",
        );
        b.fn(getter + ".code", 8, (a) => {
            a.load("rax", { rip: guiAllocationCounter });
            a.cvtsi2sd("xmm0", "rax");
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
            a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        });
    }
    const fieldCacheBytes = program.fragments
        .filter((f) => /^fc\.\d+$/.test(f.name))
        .reduce((sum, f) => sum + f.bytes.length, 0);
    const image =
        target === "win32-x64" ? linkPe(program) : linkLinux(program, "x64");
    return { image, fieldCacheBytes };
}

// Exit counters include the warm-up and one counted batch. The field sites
// in these fixtures execute exactly once per public field per construction.
function transitionCounts(fixture, stderr) {
    const counts = Object.fromEntries(
        propertyCache.fieldCacheEvents.map((e) => [e, 0]),
    );
    for (const line of stderr.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+ic fc\.\d+ .* (\w+)$/.exec(line);
        if (match) counts[match[2]] += Number(match[1]);
    }
    const total = fixture.fields === "public" ? 2 * instances * 4 : 0;
    const expectedMisses = fixture.incoming === "mixed" ? 8 : 4;
    const exotic = fixture.incoming === "proxy" ? total : 0;
    const misses = total && !exotic ? expectedMisses : 0;
    if (
        counts.hit !== total - exotic - misses ||
        counts.miss !== misses ||
        counts.exotic !== exotic ||
        Object.values(counts).reduce((a, b) => a + b, 0) !== total
    )
        throw new Error(
            fixture.name + ": unexpected transitions " + JSON.stringify(counts),
        );
    return counts;
}

function git(...args) {
    const run = spawnSync("git", args, { encoding: "utf8", windowsHide: true });
    if (run.error || run.status !== 0) throw new Error(run.error ?? run.stderr);
    return run.stdout.trim();
}
const compilerHash = createHash("sha256");
for (const file of git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "src",
    "package.json",
    "tests/helpers/gui-allocation-counter.ts",
)
    .split(/\r?\n/)
    .sort())
    compilerHash.update(file + "\0").update(readFileSync(file));
const report = {
    sourceCommit: git("rev-parse", "HEAD"),
    dirty: git("status", "--porcelain") !== "",
    compilerSourceSha256: compilerHash.digest("hex"),
    driverSha256: sha256(readFileSync(new URL(import.meta.url))),
    date: new Date().toISOString(),
    target,
    osRelease: release(),
    cpu: cpus()[0].model,
    node: process.version,
    workflowRun: process.env.GITHUB_RUN_ID ?? null,
    smoke,
    baseline,
    diagnostics,
    instances,
    trials: diagnostics ? 1 : trials,
    selected,
    complete: false,
    cases: [],
};
function save() {
    writeFileSync(
        join(directory, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
    );
}
save();
for (const fixture of cases.filter((c) => selected.includes(c.name))) {
    const source = sourceFor(fixture);
    const input = join(directory, fixture.name + ".js");
    const executable = join(
        directory,
        fixture.name + (target === "win32-x64" ? ".exe" : ""),
    );
    writeFileSync(input, source);
    const { image, fieldCacheBytes } = build(source, input);
    writeFileSync(executable, image);
    if (target !== "win32-x64") chmodSync(executable, 0o755);
    const run = spawnSync(executable, [], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
    });
    writeFileSync(executable + ".stdout.txt", run.stdout ?? "");
    writeFileSync(executable + ".stderr.txt", run.stderr ?? "");
    writeFileSync(
        executable + ".process.json",
        JSON.stringify({
            status: run.status,
            signal: run.signal,
            error: run.error?.message ?? null,
        }) + "\n",
    );
    if (run.error || run.status !== 0)
        throw new Error(fixture.name + ": " + (run.error ?? run.stderr));
    const samples = run.stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line));
    const expectedPerInstance =
        fixture.fields === "empty"
            ? fixture.incoming === "fresh"
                ? 0
                : 2
            : fixture.fields === "allocation"
              ? 0
              : 26;
    if (
        samples.length !== report.trials + 1 ||
        samples.some(
            (s, i) =>
                s.warmup !== (i === 0) ||
                s.instances !== instances ||
                s.checksum !== expectedPerInstance * instances ||
                (diagnostics
                    ? s.elapsedMs !== null ||
                      !Number.isSafeInteger(s.allocations) ||
                      s.allocations < 0
                    : s.allocations !== null ||
                      !Number.isFinite(s.elapsedMs) ||
                      s.elapsedMs < 0),
        )
    )
        throw new Error("Invalid sample: " + fixture.name);
    const values = samples
        .slice(1)
        .map((s) =>
            diagnostics
                ? s.allocations / instances
                : (s.elapsedMs * 1e6) / instances,
        )
        .sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    const median =
        values.length % 2
            ? values[middle]
            : (values[middle - 1] + values[middle]) / 2;
    const row = {
        ...fixture,
        sourceSha256: sha256(source),
        executableBytes: image.length,
        text: textSize(Buffer.from(image)),
        fieldCacheBytes,
        transitionsIncludingWarmup:
            diagnostics && !baseline
                ? transitionCounts(fixture, run.stderr)
                : null,
        executableSha256: sha256(image),
        samples,
        medianNsPerInstance: diagnostics ? null : median,
        medianAllocationsPerInstance: diagnostics ? median : null,
    };
    report.cases.push(row);
    save();
    console.log(
        JSON.stringify({
            name: fixture.name,
            bytes: row.executableBytes,
            textBytes: row.text.bytes,
            fieldCacheBytes,
            transitions: row.transitionsIncludingWarmup,
            nsPerInstance: row.medianNsPerInstance,
            allocationsPerInstance: row.medianAllocationsPerInstance,
        }),
    );
}
report.complete = true;
save();
