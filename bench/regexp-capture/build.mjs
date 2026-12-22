// Separate compiler process for each pinned checkout; no compiler cache crosses refs.
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [checkout, input, output, counted] = process.argv.slice(2);
if (!["plain", "counted", "scanner", "scanner-gc"].includes(counted))
    throw new Error("Unknown diagnostic image mode");
const load = (name) =>
    import(pathToFileURL(resolve(checkout, "dist/src", name)));
const { compile, compileToIR } = await load("compiler.js");
const source = readFileSync(input, "utf8");
const target = process.platform === "win32" ? "win32-x64" : "linux-x64";
let image;
if (counted === "plain") {
    const result = compile(source, { fileName: input, target });
    if (!result.ok) throw new Error(JSON.stringify(result));
    image = result.image;
} else {
    const { collectSourceUsage } = await load("frontend/lexer.js");
    const { generate } = await load("backend/x64/codegen.js");
    const { RuntimeBuilder } = await load("runtime/abi.js");
    const { prependFunctionBuiltin } = await load(
        "runtime/function-builtin.js",
    );
    const { result: ir, usage } = collectSourceUsage(() =>
        compileToIR(source, input, undefined, target),
    );
    const program = generate(ir, {
        link: usage,
        gcStress: counted === "scanner-gc",
    });
    const b = new RuntimeBuilder();
    b.bundle = program;
    const counter = "bench.regexp.completedAllocations";
    if (counted === "counted") {
        b.data(counter, new Uint8Array(8), ".data");
        // As in tests/helpers/gui-allocation-counter.ts: count on RETURN, not
        // entry or live rt.blocks. allocRawSlow is the same outer allocation.
        for (const name of ["rt.alloc", "rt.allocRaw"]) {
            let calls = 0;
            for (const fragment of program.fragments)
                for (const fixup of fragment.fixups)
                    if (
                        fixup.target === name &&
                        fragment.name !== "rt.allocRawSlow"
                    ) {
                        fixup.target = "bench.regexp.count." + name;
                        calls++;
                    }
            if (!calls) throw new Error("Missing allocator: " + name);
            b.fn("bench.regexp.count." + name, 40, (a) => {
                a.call(name);
                a.load("r10", { rip: counter });
                a.add("r10", 1);
                a.store({ rip: counter }, "r10");
            });
        }
        const getter = "bench.regexp.allocations";
        prependFunctionBuiltin(
            b,
            getter,
            "regexpCaptureAllocations",
            0,
            "rt.globalObject",
        );
        b.fn(getter + ".code", 8, (a) => {
            a.load("rax", { rip: counter });
            a.cvtsi2sd("xmm0", "rax");
            a.mov("rax", 3);
            a.store({ base: "rcx" }, "rax");
            a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        });
    } else {
        for (const [name, code, arity] of [
            ["regexpCaptureFirstUnitScan", "rt.regexpScan.code", 3],
            ["regexpCaptureAppend", "rt.arrayAppendInternal.fn.code", 2],
        ]) {
            const symbol = "bench.regexp." + name;
            if (!program.fragments.some((fragment) => fragment.name === code))
                throw new Error("Missing native helper " + code);
            prependFunctionBuiltin(b, symbol, name, arity, "rt.globalObject");
            // Same builtin ABI, no frame or extra call/allocator in the alias.
            b.raw(symbol + ".code", (a) => a.jmp(code));
        }
    }
    const linker = await load(
        process.platform === "win32"
            ? "backend/pe/writer.js"
            : "backend/linux/index.js",
    );
    image =
        process.platform === "win32"
            ? linker.linkPe(program)
            : linker.linkLinux(program, "x64");
}
writeFileSync(output, image);
chmodSync(output, 0o755);
