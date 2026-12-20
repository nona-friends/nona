// Opt-in #717 tooling. Build first; full workload execution is hosted only.
import {
    readFileSync,
    writeFileSync,
    mkdirSync,
    chmodSync,
    existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { compileToIR } from "../dist/src/compiler.js";
import { diagnoseScalarReplacement } from "../dist/src/ir/scalar-replacement.js";
import { generate } from "../dist/src/backend/x64/codegen.js";
import { collectSourceUsage } from "../dist/src/frontend/lexer.js";
import { requestLink } from "../dist/src/link.js";
import { linkHost } from "../dist/tests/helpers/program.js";
import {
    reportObjectAllocations,
    allocationMarker,
} from "../dist/tests/helpers/object-allocation-counter.js";
import {
    measure,
    machine,
    versions,
    root,
    target,
    exe,
    buildNona,
} from "../bench/lib/measure.mjs";
import {
    record,
    scalar,
    alias,
    exceptional,
} from "../dist/tests/helpers/object-allocation-cases.js";

const [mode, input, directory] = process.argv.slice(2);
if (!directory || !["ir", "measure"].includes(mode))
    throw new Error(
        "Usage: node scripts/object-allocation-investigation.mjs ir <file> <new-output-dir> | measure <SCALE> <new-output-dir>",
    );
const out = resolve(directory);
if (existsSync(out))
    throw new Error("Refusing to reuse evidence directory: " + out);
mkdirSync(out, { recursive: true });
const save = (name, value) =>
    writeFileSync(
        resolve(out, name),
        JSON.stringify(
            value,
            (_, v) => (typeof v === "bigint" ? String(v) + "n" : v),
            2,
        ) + "\n",
    );
const sha = (data) => createHash("sha256").update(data).digest("hex");
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
}).trim();
save("environment.json", {
    date: new Date().toISOString(),
    sourceCommit,
    dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }),
    argv: process.argv,
    target,
    machine: machine(),
    versions: versions(),
    optimizationEnvironment: {
        NONA_NO_INLINE: process.env.NONA_NO_INLINE ?? null,
        NONA_GC_STRESS: process.env.NONA_GC_STRESS ?? null,
    },
    inputs: Object.fromEntries(
        [
            "package-lock.json",
            "scripts/object-allocation-investigation.mjs",
            "src/ir/scalar-replacement.ts",
            "src/ir/inline.ts",
            "tests/helpers/gui-allocation-counter.ts",
            "tests/helpers/object-allocation-counter.ts",
            "tests/helpers/object-allocation-cases.ts",
        ].map((file) => [file, sha(readFileSync(resolve(root, file)))]),
    ),
});

export function inventory(source, fileName) {
    return [false, true].map((inline) => {
        const ir = compileToIR(source, fileName, undefined, target, { inline });
        return {
            inline,
            sites: ir.functions.flatMap(diagnoseScalarReplacement),
            functions: ir.functions,
        };
    });
}
if (mode === "ir") {
    const file = resolve(input),
        source = readFileSync(file, "utf8");
    save("input.json", { file, sha256: sha(source) });
    save("ir.json", inventory(source, file));
} else {
    if (process.env.GITHUB_ACTIONS !== "true")
        throw new Error("Full measurements must run on GitHub-hosted runners");
    if (process.env.NONA_NO_INLINE || process.env.NONA_GC_STRESS === "off")
        throw new Error(
            "Measurements require default inlining and enabled GC-stress fixtures",
        );
    const scale = Number(input);
    if (!(scale > 0)) throw new Error("SCALE must be positive");
    const env = { SCALE: String(scale) };
    const salesSource = readFileSync(
        resolve(root, "bench/real/sales-summary.js"),
        "utf8",
    );
    const cases = [
        {
            name: "09_gc",
            file: resolve(root, "bench/09_gc.js"),
            cwd: resolve(root, "bench"),
        },
        {
            name: "log-scan",
            file: resolve(root, "bench/real/log-scan.js"),
            cwd: resolve(root, "bench/real"),
        },
        {
            name: "sales-summary",
            file: resolve(root, "bench/real/sales-summary.js"),
            cwd: resolve(root, "bench/real"),
        },
        ...[
            { name: "sales-summary0", alias: false, zero: true },
            { name: "sales-summary-alias", alias: true, zero: false },
            { name: "sales-summary-alias0", alias: true, zero: true },
            { name: "sales-summary1", alias: false, firstBatch: true },
            { name: "sales-summary-alias1", alias: true, firstBatch: true },
        ].map(({ name, alias, zero, firstBatch }) => {
            let source = salesSource;
            if (alias)
                source = source.replace(
                    "quantity += sale.quantity;",
                    "globalThis.observedSale = sale; quantity += sale.quantity;",
                );
            if (zero)
                source = source.replace(
                    "Math.max(1, Math.round(100 * SCALE))",
                    "0",
                );
            if (firstBatch)
                source = source.replace(
                    "Math.max(1, Math.round(100 * SCALE))",
                    "1",
                );
            const file = resolve(out, name + ".js");
            writeFileSync(file, source);
            return { name, file, cwd: out };
        }),
        ...Object.entries({
            record,
            scalar,
            alias,
            exceptional,
            record0: record.replace("work(20)", "work(0)"),
            scalar0: scalar.replace("work(20)", "work(0)"),
        }).map(([name, source]) => {
            const file = resolve(out, name + ".js");
            writeFileSync(file, source);
            return { name, file, cwd: out, fixture: true };
        }),
    ];
    for (const c of cases) {
        const source = readFileSync(c.file, "utf8");
        save(c.name + ".input.json", { ...c, sha256: sha(source), env });
        save(c.name + ".ir.json", inventory(source, c.file));
        const ordinary = resolve(out, c.name + exe);
        const build = buildNona(c.file, ordinary);
        save(c.name + ".build.json", build);
        if (!build.ok) throw new Error(build.error);
        const oracle = measure(process.execPath, [c.file], { cwd: c.cwd, env });
        save(c.name + ".node.json", oracle);
        const check = (r) => {
            if (r.rc !== 0)
                throw new Error(
                    c.name + " execution failed: " + JSON.stringify(r),
                );
            return c.fixture
                ? r.stdout.trim()
                : JSON.parse(r.stdout.trim()).check;
        };
        const expected = check(oracle);
        // Untimed warm-up, then ten fresh-process samples, as in bench/README.
        const warmup = measure(ordinary, [], { cwd: c.cwd, env });
        save(c.name + ".warmup.json", warmup);
        if (check(warmup) !== expected) throw new Error("Output mismatch");
        const samples = [];
        for (let run = 0; run < 10; run++) {
            for (const [runtime, command, args] of [
                ["node", process.execPath, [c.file]],
                ["nona", ordinary, []],
            ]) {
                const result = measure(command, args, { cwd: c.cwd, env });
                samples.push({ run, runtime, command, args, ...result });
                save(c.name + ".samples.json", samples);
                if (check(result) !== expected)
                    throw new Error("Output mismatch");
            }
        }
        // Counts use a separate image with the same IR/inlining defaults. No
        // count-instrumented timings enter the performance sample set.
        for (const gcStress of c.fixture ? [false, true] : [false]) {
            const { result: ir, usage } = collectSourceUsage(() =>
                compileToIR(source, c.file),
            );
            const program = generate(ir, {
                gcStress,
                link: requestLink(usage, []),
            });
            reportObjectAllocations(program);
            const binary = resolve(
                out,
                c.name + (gcStress ? ".stress.count" : ".count") + exe,
            );
            writeFileSync(binary, linkHost(program));
            chmodSync(binary, 0o755);
            const counted = measure(binary, [], { cwd: c.cwd, env });
            const matches = [
                ...counted.stderr.matchAll(
                    new RegExp(allocationMarker + "(\\d+)", "g"),
                ),
            ];
            save(c.name + (gcStress ? ".stress.count.json" : ".count.json"), {
                command: binary,
                env,
                ...counted,
                allocations:
                    matches.length === 1 ? Number(matches[0][1]) : null,
            });
            if (check(counted) !== expected || matches.length !== 1)
                throw new Error("Count/output verification failed");
        }
    }
}
