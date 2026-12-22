import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { rootedFn } from "./root-scope.js";
import { ObjectLayout as O } from "./object-layout.js";
import { RegExpKind } from "./regexp-layout.js";

/** Resolve exec only after converting the input. The original builtin can
 * use a private object-or-null result, but user callbacks need the full
 * invocation protocol and must still return an object or null. */
export function emitRegExpTest(b: RuntimeBuilder): void {
    rootedFn(
        b,
        "rt.regexpTest.fn.code",
        184,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
            { kind: "locals", offset: 64, count: 6 },
        ],
        (a, frame) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            a.load("r10", slot(frame + 40));
            for (const offset of [0, 8]) {
                a.load("rax", { base: "r10", disp: offset });
                a.store(slot(64 + offset), "rax");
            }
            a.load("rax", slot(64));
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            a.mov("rax", 0);
            a.store(slot(80), "rax");
            a.store(slot(88), "rax");
            const absent = a.unique("absent");
            a.load("rax", slot(48));
            a.test("rax", "rax");
            a.jcc("e", absent);
            a.load("r10", slot(56));
            for (const offset of [0, 8]) {
                a.load("rax", { base: "r10", disp: offset });
                a.store(slot(80 + offset), "rax");
            }
            a.label(absent);
            a.lea("rcx", slot(96));
            a.lea("rdx", slot(80));
            a.call("rt.toString");
            a.mov("rax", 4);
            a.store(slot(112), "rax");
            a.lea("rax", { rip: "rt.regexpExec.fn.key" });
            a.store(slot(120), "rax");
            a.lea("rcx", slot(128));
            a.lea("rdx", slot(64));
            a.lea("r8", slot(112));
            a.call("rt.getProperty");
            a.lea("rax", slot(64));
            a.store(slot(32), "rax");
            a.lea("rcx", slot(144));
            const generic = a.unique("generic"),
                result = a.unique("result");
            a.load("rax", slot(128));
            a.cmp("rax", 5);
            a.jcc("ne", generic);
            a.lea("rax", { rip: "rt.regexpExec.fn" });
            a.load("r10", slot(136));
            a.cmp("r10", "rax");
            a.jcc("ne", generic);
            a.load("r10", slot(72));
            a.load("rax", { base: "r10", disp: O.kind });
            a.cmp("rax", RegExpKind);
            a.jcc("ne", generic);
            a.mov("rdx", 1);
            a.lea("r8", slot(96));
            a.mov("r9", 1);
            a.call("rt.regexpExecCore");
            a.jmp(result);
            a.label(generic);
            a.lea("rdx", slot(128));
            a.mov("r8", 1);
            a.lea("r9", slot(96));
            a.call("rt.invoke");
            a.label(result);
            a.load("rax", slot(144));
            a.cmp("rax", 1);
            const empty = a.unique("empty"),
                done = a.unique("done");
            a.jcc("e", empty);
            a.cmp("rax", 5);
            failIf(a, "ne", "rt.throwTypeError");
            a.mov("rax", 1);
            a.jmp(done);
            a.label(empty);
            a.mov("rax", 0);
            a.label(done);
            a.load("rcx", slot(40));
            a.mov("r10", 2);
            a.store({ base: "rcx" }, "r10");
            a.store({ base: "rcx", disp: 8 }, "rax");
        },
    );
}
