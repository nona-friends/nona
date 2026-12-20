import { RuntimeBuilder, slot, failIf } from "./abi.js";
import {
    HandlerLayout as H,
    preservedGp,
    preservedXmm,
} from "./exception-layout.js";
import { ObjectLayout as O } from "./object-layout.js";
import { jsonStackOffset } from "./json-stack.js";

export function emitExceptions(b: RuntimeBuilder): void {
    b.data("rt.exceptionHandler", new Uint8Array(8), ".data");
    b.data("rt.cleanupHead", new Uint8Array(8), ".data");
    // Explicit JS throw only. All work before the transfer is callback/GC-free.
    b.fn("rt.throw", 72, (a) => {
        a.load("r11", { rip: "rt.exceptionHandler" });
        a.test("r11", "r11");
        failIf(a, "e");
        const selected = a.unique("selected"),
            skip = a.unique("skip");
        a.load("rax", { base: "rcx" });
        a.cmp("rax", 254);
        a.jcc("ne", selected);
        a.label(skip);
        a.load("r10", { base: "r11", disp: H.kind });
        a.test("r10", "r10");
        a.jcc("ne", selected);
        a.load("r11", { base: "r11", disp: H.next });
        a.test("r11", "r11");
        failIf(a, "e");
        a.jmp(skip);
        a.label(selected);
        a.load("r8", { base: "r11", disp: H.value });
        for (const n of [0, 8]) {
            a.load("rax", { base: "rcx", disp: n });
            a.store({ base: "r8", disp: n }, "rax");
        }
        // Detach abandoned ranges before disposing blocks containing them.
        a.load("rax", { base: "r11", disp: H.roots });
        a.store({ rip: "rt.gcRoots" }, "rax");
        a.load("r10", { rip: "rt.cleanupHead" });
        a.load("r9", { base: "r11", disp: H.cleanup });
        const cleanup = a.unique("cleanup"),
            restored = a.unique("restored");
        a.label(cleanup);
        a.cmp("r10", "r9");
        a.jcc("e", restored);
        a.load("r8", { base: "r10", disp: 8 });
        const object = a.unique("object"),
            next = a.unique("next");
        a.test("r8", "r8");
        a.jcc("ne", object);
        // JSON owner records are [next, null, builder, stack...]. Freeing native scratch
        // cannot call JS or collect; preserve the selected handler and boundary.
        a.store(slot(40), "r11");
        a.store(slot(48), "r9");
        a.store(slot(56), "r10");
        a.lea("rcx", { base: "r10", disp: jsonStackOffset });
        a.call("rt.jsonStackDispose");
        a.load("r10", slot(56));
        a.load("rcx", { base: "r10", disp: 16 });
        a.call("rt.jsonBuilderDispose");
        a.load("r11", slot(40));
        a.load("r9", slot(48));
        a.load("r10", slot(56));
        a.jmp(next);
        a.label(object);
        a.load("rax", { base: "r8", disp: O.flags });
        // Object records keep an outer stringify's mark on reentrant calls.
        a.load("rdx", { base: "r10", disp: 16 });
        a.and("rax", "rdx");
        a.store({ base: "r8", disp: O.flags }, "rax");
        a.label(next);
        a.load("r10", { base: "r10" });
        a.jmp(cleanup);
        a.label(restored);
        a.store({ rip: "rt.cleanupHead" }, "r9");
        a.load("rax", { base: "r11", disp: H.next });
        a.store({ rip: "rt.exceptionHandler" }, "rax");
        preservedGp.forEach((reg, i) =>
            a.load(reg, { base: "r11", disp: H.gp + 8 * i }),
        );
        preservedXmm.forEach((reg, i) =>
            a.loadXmm128(reg, { base: "r11", disp: H.xmm + 16 * i }),
        );
        a.load("r10", { base: "r11", disp: H.target });
        a.load("rax", { base: "r11", disp: H.stack });
        a.mov("rsp", "rax");
        a.jumpRegister("r10");
    });
}
