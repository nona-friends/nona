// Public compile() selection and execution regressions for #612. Do not use
// runOnHost: supplying an IR link bypasses the selection being tested here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compile, hostTarget, type CompileOptions } from "../src/compiler.js";
import {
    createAssembler,
    withNativeTarget,
} from "../src/backend/machine/context.js";
import { supportedNativeTargets } from "../src/target.js";
import {
    emitFormat,
    FORMAT_FINITE_CAPACITY,
} from "../src/runtime/numeric/format.js";
import type { RuntimeBundle } from "../src/runtime/abi.js";
import { linkHost } from "./helpers/program.js";
import { runNative } from "./helpers/native.js";

test("finite numeric buffer emits aligned native frames on every target", () => {
    for (const target of supportedNativeTargets)
        withNativeTarget(target, () => {
            const bundle: RuntimeBundle = {
                fragments: [],
                imports: [],
                functions: [],
            };
            emitFormat(bundle);
            const buffer = bundle.functions.find(
                (f) => f.begin === "rt.formatFiniteBuffer",
            )!;
            assert.equal(buffer.stackAllocation % 16, 8, target);
            assert.equal(buffer.savedRegisters.length, 7, target);
            const fragment = bundle.fragments.find(
                (f) => f.name === buffer.begin,
            )!;
            // No managed/runtime calls; only the shared power table is external.
            const symbols = new Set(Object.keys(fragment.symbols));
            for (const fixup of fragment.fixups)
                assert.ok(
                    symbols.has(fixup.target) ||
                        fixup.target === "rt.formatPow10x128",
                    `${target}: ${fixup.target}`,
                );
        });
});

test("finite numeric buffer writes exact ASCII and UTF-16 spans without allocating", () => {
    const bundle: RuntimeBundle = { fragments: [], imports: [], functions: [] };
    emitFormat(bundle);
    const a = createAssembler("entry");
    a.initializeStack();
    a.sub("rsp", 104);
    const values = [
        0,
        -0,
        1,
        -1,
        1.25,
        0.1,
        1e-6,
        1e-7,
        1e20,
        1e21,
        Number.MIN_VALUE,
        -Number.MIN_VALUE,
        Number.MAX_VALUE,
        2.225073858507201e-308,
        2.2250738585072014e-308,
        9007199254740991,
        9007199254740992,
        9007199254740994,
        1000000000000000100,
        1.0000000000000001e18,
        -0.0000012345678901234567,
    ];
    const bits = new DataView(new ArrayBuffer(8));
    // Adjacent bit patterns exercise both sides of notation and normal/subnormal
    // boundaries on the identical input set in both output widths.
    for (const value of [1e-6, 1e-7, 1e21, 2.2250738585072014e-308, 2 ** 53]) {
        bits.setFloat64(0, value, true);
        const raw = bits.getBigUint64(0, true);
        for (const delta of [-1n, 0n, 1n]) {
            bits.setBigUint64(0, raw + delta, true);
            values.push(bits.getFloat64(0, true), -bits.getFloat64(0, true));
        }
    }
    assert.equal(
        Math.max(...values.map((v) => String(v).length)),
        FORMAT_FINITE_CAPACITY,
    );
    for (const width of [1, 2])
        for (const value of values) {
            // Poison the destination and both guards before every call. No terminator
            // or wide store may touch the byte immediately after the returned span.
            a.lea("r10", { rip: "test.output" });
            a.mov("rax", 0xa5);
            for (let i = 0; i < 52; i++)
                a.store({ base: "r10", disp: i }, "rax", 8);
            bits.setFloat64(0, value, true);
            const saved = [
                "rbx",
                "rsi",
                "rdi",
                "r12",
                "r13",
                "r14",
                "r15",
            ] as const;
            for (let i = 0; i < saved.length; i++) a.mov(saved[i]!, 1000 + i);
            a.mov("rax", bits.getBigUint64(0, true));
            a.movqToXmm("xmm0", "rax");
            a.lea("rcx", { rip: "test.output", addend: 1 });
            a.mov("rdx", width);
            a.call("rt.formatFiniteBuffer");
            const expected = String(value);
            a.cmp("rax", expected.length);
            a.jcc("ne", "test.fail");
            for (let i = 0; i < saved.length; i++) {
                a.cmp(saved[i]!, 1000 + i);
                a.jcc("ne", "test.fail");
            }
            a.lea("r10", { rip: "test.output" });
            for (let i = 0; i < 52; i++) {
                const offset = i - 1;
                const byte =
                    offset >= 0 && offset < expected.length * width
                        ? width === 2 && offset % 2
                            ? 0
                            : expected.charCodeAt(Math.floor(offset / width))
                        : 0xa5;
                a.load("rax", { base: "r10", disp: i }, 8);
                a.cmp("rax", byte);
                a.jcc("ne", "test.fail");
            }
        }
    a.mov("rcx", 0);
    a.callImport("ExitProcess");
    // Any allocation in the buffer implementation fails, even without rt.init.
    a.label("rt.allocRaw");
    a.label("test.fail");
    a.mov("rcx", 42);
    a.callImport("ExitProcess");
    bundle.imports.push({
        dll: "KERNEL32.dll",
        name: "ExitProcess",
        symbol: "ExitProcess",
    });
    bundle.fragments.push(
        { ...a.finish(), name: "entry", section: ".text" },
        {
            name: "test.output",
            section: ".data",
            bytes: new Uint8Array(52),
            fixups: [],
            symbols: {},
        },
    );
    const run = runNative(linkHost({ ...bundle, entry: "entry" }));
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
});

const supported = hostTarget === "win32-x64" || hostTarget === "linux-x64";
const evidence = join(
    "work",
    "runtime-link-numeric",
    process.env.NONA_LINK_EVIDENCE ?? "candidate",
    hostTarget ?? "unsupported",
);
const compilerSha = spawnSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    windowsHide: true,
}).stdout.trim();
const usageSha256 = createHash("sha256")
    .update(readFileSync("src/frontend/link-usage.ts"))
    .digest("hex");
const modes: [string, Partial<CompileOptions>][] = [
    ["default", {}],
    ["proxy", { link: ["proxy"] }],
    ["full-runtime", { fullRuntime: true }],
];

function processDetails(result: ReturnType<typeof spawnSync>) {
    const error = result.error;
    return {
        stdout: result.stdout,
        stderr: result.stderr,
        status: result.status,
        signal: result.signal,
        error: error
            ? {
                  ...Object.fromEntries(
                      Object.getOwnPropertyNames(error).map((key) => [
                          key,
                          (error as unknown as Record<string, unknown>)[key],
                      ]),
                  ),
                  name: error.name,
                  message: error.message,
              }
            : null,
    };
}

function probe(id: string, source: string, selectedModes = modes.slice(0, 1)) {
    assert.ok(supported);
    mkdirSync(evidence, { recursive: true });
    const sourcePath = join(evidence, `${id}.js`);
    writeFileSync(sourcePath, source);
    const nodeArguments = [
        "--input-type=commonjs",
        "--eval",
        'require("node:vm").runInThisContext(require("node:fs").readFileSync(process.argv[1], "utf8"), {filename: process.argv[1]})',
        sourcePath,
    ];
    const oracle = processDetails(
        spawnSync(process.execPath, nodeArguments, {
            encoding: "utf8",
            timeout: 10_000,
            windowsHide: true,
        }),
    );
    // Run every control before asserting, so a default-mode failure retains
    // explicit-link/full-runtime evidence too.
    const runs = selectedModes.map(([mode, options]) => {
        const result = compile(source, {
            fileName: sourcePath,
            target: hostTarget!,
            reportLink: true,
            ...options,
        });
        const executable = join(
            evidence,
            `${id}-${mode}${hostTarget === "win32-x64" ? ".exe" : ".bin"}`,
        );
        let execution;
        if (result.ok) {
            writeFileSync(executable, result.image);
            chmodSync(executable, 0o755);
            execution = processDetails(
                spawnSync(join(process.cwd(), executable), [], {
                    encoding: "utf8",
                    timeout: 10_000,
                    windowsHide: true,
                }),
            );
        }
        const record = {
            source,
            sourcePath,
            compilerSha,
            usageSha256,
            target: hostTarget,
            nodeVersion: process.version,
            nodeArguments,
            mode,
            options,
            selected: result.ok ? result.linked : undefined,
            imageSize: result.ok ? result.image.length : undefined,
            diagnostics: result.ok ? [] : result.diagnostics,
            oracle,
            execution,
        };
        const report = join(evidence, `${id}-${mode}.json`);
        writeFileSync(report, JSON.stringify(record, null, 2) + "\n");
        return { record, report };
    });
    for (const { record, report } of runs) {
        const context = `${report}\n${JSON.stringify(record, null, 2)}`;
        assert.equal(oracle.error, null, context);
        assert.equal(oracle.status, 0, context);
        assert.equal(record.execution?.error, null, context);
        assert.equal(record.execution?.status, oracle.status, context);
        assert.equal(record.execution?.stderr, oracle.stderr, context);
        assert.equal(record.execution?.stdout, oracle.stdout, context);
    }
    return runs.map(({ record }) => record);
}

const retained = [
    [
        "length-data",
        'const holder = {length: "Proxy"};\nconsole.log(typeof globalThis[holder.length]);\n',
    ],
    [
        "body-reassignment",
        'for (let key = 0; key < 1; key++) {\n    key = "Proxy";\n    console.log(typeof globalThis[key]);\n    break;\n}\n',
    ],
] as const;
for (const [id, source] of retained)
    test(
        `numeric key public compile retained repro: ${id}`,
        { skip: !supported },
        () => {
            for (const record of probe(id, source, modes)) {
                assert.equal(record.oracle.stdout, "function\n");
                assert.equal(record.execution?.stdout, "function\n");
            }
        },
    );

test(
    "numeric key public compile mutation and scope cases",
    { skip: !supported },
    () => {
        for (const [id, source] of [
            [
                "length-getter",
                'const holder = {get length() { return "Proxy"; }}; console.log(typeof globalThis[holder.length]);',
            ],
            [
                "length-computed",
                'const holder = {length: "Proxy"}; console.log(typeof globalThis[holder["length"]]);',
            ],
            [
                "test-reassignment",
                'for (let key = 0; (key = "Proxy"); key++) { console.log(typeof globalThis[key]); break; }',
            ],
            [
                "update-reassignment",
                'for (let key = 0, n = 0; n < 2; key = "Proxy", n++) { if (n) console.log(typeof globalThis[key]); }',
            ],
            [
                "init-reassignment",
                'for (let key = 0, x = (key = "Proxy"); ; key++) { console.log(typeof globalThis[key]); break; }',
            ],
            [
                "nested-mutation",
                'for (let key = 0; key < 1; key++) { function mutate() { key = "Proxy"; } mutate(); console.log(typeof globalThis[key]); break; }',
            ],
            [
                "nested-capture",
                'for (let key = 0; key < 1; key++) { const pick = () => console.log(typeof globalThis[key]); key = "Proxy"; pick(); break; }',
            ],
            [
                "default-capture",
                'for (let key = 0; key < 1; key++) { function f(x = (key = "Proxy")) { let key; } f(); console.log(typeof globalThis[key]); break; }',
            ],
            [
                "arrow-arguments",
                'for (let arguments = 0; arguments < 1; arguments++) { (() => { arguments = "Proxy"; })(); console.log(typeof globalThis[arguments]); break; }',
            ],
            [
                "shadowing",
                'for (let key = 0; key < 1; key++) { { let key = "Proxy"; console.log(typeof globalThis[key]); } }',
            ],
            [
                "array-target",
                'for (let key = 0; key < 1; key++) { [key] = ["Proxy"]; console.log(typeof globalThis[key]); break; }',
            ],
            [
                "object-target",
                'for (let key = 0; key < 1; key++) { ({value: key} = {value: "Proxy"}); console.log(typeof globalThis[key]); break; }',
            ],
            [
                "rest-target",
                'for (let key = 0; key < 1; key++) { [...key] = ["Proxy"]; console.log(typeof globalThis[key]); break; }',
            ],
            [
                "for-of-target",
                'for (let key = 0; key < 1; key++) { for (key of ["Proxy"]) console.log(typeof globalThis[key]); break; }',
            ],
            [
                "for-in-target",
                'for (let key = 0; key < 1; key++) { for (key in {["Proxy"]: 1}) console.log(typeof globalThis[key]); break; }',
            ],
            [
                "compound-target",
                'for (let key = 0; key < 1; key++) { key += "Proxy"; key = key.slice(1); console.log(typeof globalThis[key]); break; }',
            ],
        ]) {
            const [record] = probe(id!, source!);
            assert.equal(
                record!.selected?.find(({ part }) => part === "proxy")?.reason,
                '"Proxy" in a string (dynamic property access)',
                id!,
            );
        }
    },
);

test(
    "numeric key public compile selective size controls",
    { skip: !supported },
    () => {
        for (const [id, source] of [
            ["numeric-literal", 'const label = "Proxy"; console.log([7][0]);'],
            [
                "numeric-counter",
                'const label = "Proxy"; const a = [7]; for (let i = 0; i < 1; i++) console.log(a[i]);',
            ],
            [
                "numeric-coercion",
                'const label = "Proxy"; const a = [7]; console.log(a[a.length - 1]);',
            ],
            [
                "local-proxy",
                "function f(Proxy) { return Proxy; } console.log(f(7));",
            ],
        ]) {
            const [record] = probe(id!, source!);
            assert.equal(
                record!.selected?.some(({ part }) => part === "proxy"),
                false,
            );
        }
    },
);
