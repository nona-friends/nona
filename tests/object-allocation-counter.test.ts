import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    writeFileSync,
    chmodSync,
    readFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { compileToIR } from "../src/compiler.js";
import { generate } from "../src/backend/x64/codegen.js";
import { RuntimeBuilder, slot } from "../src/runtime/abi.js";
import { prependFunctionBuiltin } from "../src/runtime/function-builtin.js";
import { linkHost } from "./helpers/program.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";
import {
    reportObjectAllocations,
    allocationMarker,
} from "./helpers/object-allocation-counter.js";
import { guiAllocationCounter } from "./helpers/gui-allocation-counter.js";
import {
    record,
    scalar,
    alias,
    exceptional,
} from "./helpers/object-allocation-cases.js";
import { runOracle } from "./helpers/oracle.js";
import { collectSourceUsage } from "../src/frontend/lexer.js";
import { requestLink } from "../src/link.js";

const canRun =
    ["win32", "linux"].includes(process.platform) && process.arch === "x64";

test(
    "record-return witness and alias/exception controls agree with Node in both GC modes",
    { skip: !canRun },
    (t) => {
        mkdirSync("work", { recursive: true });
        const directory = mkdtempSync(resolve("work/record-witness-"));
        const application = readFileSync("bench/real/sales-summary.js", "utf8")
            .replace("i < 2000", "i < 4")
            .replace("100 * SCALE", "1 * SCALE");
        const sales =
            application.slice(0, application.lastIndexOf("console.log(")) +
            "console.log(check);";
        const salesAlias = sales.replace(
            "quantity += sale.quantity;",
            "globalThis.observedSale = sale; quantity += sale.quantity;",
        );
        try {
            for (const gcStress of [false, true]) {
                const counts: Record<string, number> = {};
                for (const [name, source] of Object.entries({
                    record,
                    scalar,
                    alias,
                    exceptional,
                    record0: record.replace("work(20)", "work(0)"),
                    scalar0: scalar.replace("work(20)", "work(0)"),
                    sales,
                    salesAlias,
                    sales1: sales.replace("i < rows.length", "i < 1"),
                    salesAlias1: salesAlias.replace("i < rows.length", "i < 1"),
                    sales0: sales.replace(
                        "Math.max(1, Math.round(1 * SCALE))",
                        "0",
                    ),
                    salesAlias0: salesAlias.replace(
                        "Math.max(1, Math.round(1 * SCALE))",
                        "0",
                    ),
                })) {
                    const expected = runOracle(source).stdout;
                    const { result: ir, usage } = collectSourceUsage(() =>
                        compileToIR(source),
                    );
                    const program = generate(ir, {
                        gcStress,
                        link: requestLink(usage, []),
                    });
                    reportObjectAllocations(program);
                    const binary = join(
                        directory,
                        name + (process.platform === "win32" ? ".exe" : ""),
                    );
                    writeFileSync(binary, linkHost(program));
                    chmodSync(binary, 0o755);
                    const result = spawnSync(binary, [], {
                        encoding: "utf8",
                        timeout: 30000,
                        windowsHide: true,
                    });
                    assert.equal(result.error, undefined);
                    assert.equal(result.status, 0, result.stderr);
                    assert.equal(
                        result.stdout,
                        expected,
                        `${name}, gcStress=${gcStress}`,
                    );
                    const matches = [
                        ...result.stderr.matchAll(
                            new RegExp(allocationMarker + "(\\d+)", "g"),
                        ),
                    ];
                    assert.equal(matches.length, 1);
                    counts[name] = Number(matches[0]![1]);
                    t.diagnostic(
                        JSON.stringify({
                            name,
                            gcStress,
                            output: result.stdout,
                            allocations: counts[name],
                        }),
                    );
                }
                assert.ok(
                    counts.record! > counts.scalar!,
                    "the record helper still has process setup allocations",
                );
                assert.equal(
                    counts.record! -
                        counts.record0! -
                        (counts.scalar! - counts.scalar0!),
                    0,
                    "the optimized loop allocates no records after subtracting setup",
                );
                assert.equal(
                    counts.alias! - counts.record!,
                    20,
                    "alias mutation retains twenty records",
                );
                assert.equal(
                    counts.exceptional! - counts.record!,
                    20,
                    "handler observation retains twenty records",
                );
                assert.equal(
                    counts.salesAlias! -
                        counts.salesAlias1! -
                        (counts.sales! - counts.sales1!),
                    3,
                    "observable application alias retains one allocation per additional row, excluding first-use setup",
                );
            }
        } finally {
            removeTemporaryDirectory(directory);
        }
    },
);

test(
    "completed allocation counter: alloc, raw slow and raw fast each count once",
    { skip: !canRun },
    () => {
        // No prelude is needed for the synthetic allocator probe; this keeps forced
        // collection checks small and excludes startup costs from its exact delta.
        for (const gcStress of [false, true]) {
            const ir = {
                ...compileToIR("console.log(globalThis.allocationFixture());"),
                runtimePrelude: false,
            };
            const program = generate(ir, { gcStress });
            const b = new RuntimeBuilder();
            b.bundle = program;
            prependFunctionBuiltin(
                b,
                "investigation.fixture",
                "allocationFixture",
                0,
                "rt.globalObject",
            );
            b.fn("investigation.fixture.code", 72, (a) => {
                a.store(slot(40), "rcx");
                a.load("rax", { rip: guiAllocationCounter });
                a.store(slot(48), "rax");
                // >1024 with the header always takes allocRawSlow. Small repeats
                // exercise an empty class then its carved free list without stress.
                for (const [name, bytes] of [
                    ["rt.alloc", 64],
                    ["rt.allocRaw", 2048],
                    ["rt.allocRaw", 64],
                    ["rt.allocRaw", 64],
                ] as const) {
                    a.mov("rcx", bytes);
                    a.call(name);
                    a.mov("r10", 123);
                    a.store({ base: "rax" }, "r10"); // wrapper preserves the returned pointer
                }
                a.load("rax", { rip: guiAllocationCounter });
                a.load("r10", slot(48));
                a.sub("rax", "r10");
                a.cvtsi2sd("xmm0", "rax");
                a.load("rcx", slot(40));
                a.mov("rax", 3);
                a.store({ base: "rcx" }, "rax");
                a.storesd({ base: "rcx", disp: 8 }, "xmm0");
            });
            reportObjectAllocations(program);
            const slow = program.fragments.find(
                (f) => f.name === "rt.allocRawSlow",
            )!;
            assert.ok(slow.fixups.some((f) => f.target === "rt.alloc"));
            assert.ok(
                !slow.fixups.some(
                    (f) => f.target === "gui.test.count.rt.alloc",
                ),
            );
            mkdirSync("work", { recursive: true });
            const directory = mkdtempSync(resolve("work/allocation-counter-"));
            try {
                const binary = join(
                    directory,
                    process.platform === "win32" ? "probe.exe" : "probe",
                );
                writeFileSync(binary, linkHost(program));
                chmodSync(binary, 0o755);
                const result = spawnSync(binary, [], {
                    encoding: "utf8",
                    timeout: 30000,
                    windowsHide: true,
                });
                assert.equal(result.error, undefined);
                assert.equal(result.status, 0, result.stderr);
                assert.equal(result.stdout.trim(), "4", `gcStress=${gcStress}`);
                assert.match(
                    result.stderr,
                    new RegExp(allocationMarker + "\\d+"),
                );
            } finally {
                removeTemporaryDirectory(directory);
            }
        }
    },
);
