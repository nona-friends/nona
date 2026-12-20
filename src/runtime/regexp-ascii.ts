import { RuntimeBuilder, slot } from "./abi.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import { RegExpKind, RegExpLayout, regexpAccessors } from "./regexp-layout.js";
import {
    ArrayBufferKind,
    ArrayBufferLayout as AB,
    TypedArrayKind,
    TypedArrayLayout as T,
} from "./array-buffer-layout.js";

// Private leaf builtins. No path allocates or invokes the program.
export function emitRegExpAscii(b: RuntimeBuilder): void {
    // Internal predicate on the unboxed RegExp in RCX. Read the live
    // descriptor chain on every call without allocating or calling JS.
    b.fn("rt.regexpPlainGlobal", 32, (a) => {
        const no = a.unique("no"),
            done = a.unique("done");
        a.mov("r10", "rcx");
        // A failing global exec must read lastIndex and set it to +0.
        // Neither operation is observable in precisely this state.
        a.load("rax", { base: "r10", disp: O.shape });
        a.test("rax", "rax");
        a.jcc("ne", no);
        a.load("rax", { base: "r10", disp: O.prototype });
        a.lea("r11", { rip: "rt.regexpPrototype" });
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        a.load("r10", { base: "r10", disp: O.properties });
        a.test("r10", "r10");
        a.jcc("e", no);
        a.load("rax", { base: "r10", disp: P.key });
        a.lea("r11", { rip: "rt.str.lastIndex" });
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        for (const [disp, value] of [
            [P.next, 0],
            [P.attributes, A.writable],
            [P.value, 3],
            [P.value + 8, 0],
        ] as const) {
            a.load("rax", { base: "r10", disp });
            a.cmp("rax", value);
            a.jcc("ne", no);
        }
        const seek = a.unique("seek"),
            found = a.unique("found");
        a.lea("r10", { rip: "rt.regexpPrototype" });
        a.load("rax", { base: "r10", disp: O.shape });
        a.test("rax", "rax");
        a.jcc("ne", no);
        // The prelude can prepend symbol methods. Stop at the first
        // original descriptor or bail out after a bounded prefix.
        a.load("r10", { base: "r10", disp: O.properties });
        a.mov("rdx", 16);
        a.lea("r11", { rip: "rt.regexpPrototype.unicodeSets" });
        a.label(seek);
        a.test("r10", "r10");
        a.jcc("e", no);
        a.cmp("r10", "r11");
        a.jcc("e", found);
        a.load("r10", { base: "r10", disp: P.next });
        a.sub("rdx", 1);
        a.cmp("rdx", 0);
        a.jcc("ne", seek);
        a.jmp(no);
        a.label(found);
        for (const name of regexpAccessors.slice().reverse()) {
            a.lea("r11", { rip: "rt.regexpPrototype." + name });
            a.cmp("r10", "r11");
            a.jcc("ne", no);
            if (name === "source") {
                a.load("r10", { base: "r10", disp: P.next });
                continue;
            }
            a.load("rax", { base: "r10", disp: P.attributes });
            a.and("rax", A.accessor);
            a.cmp("rax", 0);
            a.jcc("e", no);
            a.load("rax", { base: "r10", disp: P.getter });
            a.cmp("rax", 5);
            a.jcc("ne", no);
            a.lea("r11", {
                rip:
                    name === "flags"
                        ? "rt.regexpFlags.fn"
                        : "rt.regexpFlag." + name + ".fn",
            });
            a.load("rax", { base: "r10", disp: P.getter + 8 });
            a.cmp("rax", "r11");
            a.jcc("ne", no);
            a.load("r10", { base: "r10", disp: P.next });
        }

        a.lea("r11", { rip: "rt.regexpPrototype.exec" });
        a.cmp("r10", "r11");
        a.jcc("ne", no);
        a.load("rax", { base: "r10", disp: P.attributes });
        a.and("rax", A.accessor);
        a.cmp("rax", 0);
        a.jcc("ne", no);
        a.load("rax", { base: "r10", disp: P.value });
        a.cmp("rax", 5);
        a.jcc("ne", no);
        a.load("rax", { base: "r10", disp: P.value + 8 });
        a.lea("r11", { rip: "rt.regexpExec.fn" });
        a.cmp("rax", "r11");
        a.jcc("ne", no);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(no);
        a.mov("rax", 0);
        a.label(done);
    });

    // Replacement can reject a subject with the compiler's first-unit
    // proof. Collection instead requires a previous VM pattern by identity.
    for (const collect of [false, true]) {
        b.fn(
            collect ? "rt.regexpCollectable.code" : "rt.regexpReplaceMiss.code",
            56,
            (a) => {
                const no = a.unique("no"),
                    yes = a.unique("yes"),
                    done = a.unique("done");
                a.cmp("rdx", 2);
                a.jcc("b", no);
                for (const [index, tag] of [5, 4].entries()) {
                    a.load("rax", { base: "r8", disp: 16 * index });
                    a.cmp("rax", tag);
                    a.jcc("ne", no);
                }
                a.load("r10", { base: "r8", disp: 8 });
                a.load("rax", { base: "r10", disp: O.kind });
                a.cmp("rax", RegExpKind);
                a.jcc("ne", no);
                if (collect) {
                    a.load("rax", { base: "r10", disp: RegExpLayout.pattern });
                    a.load("r11", { base: "r8", disp: 24 });
                    a.cmp("rax", "r11");
                    a.jcc("ne", no);
                    a.load("rax", { base: "r10", disp: RegExpLayout.flags });
                    a.load("r11", { base: "rax" });
                    a.cmp("r11", 1);
                    a.jcc("ne", no);
                    a.load("r11", { base: "rax", disp: 8 }, 16);
                    a.cmp("r11", 103);
                    a.jcc("ne", no);
                } else {
                    a.load("r9", {
                        base: "r10",
                        disp: RegExpLayout.rejectUnits,
                    });
                    a.test("r9", "r9");
                    a.jcc("e", no);
                    a.store(slot(40), "r9");
                    a.store(slot(48), "r8");
                }
                a.store(slot(32), "rcx");
                a.mov("rcx", "r10");
                a.call("rt.regexpPlainGlobal");
                a.load("rcx", slot(32));
                a.test("rax", "rax");
                a.jcc("e", no);
                if (!collect) {
                    const outer = a.unique("outer"),
                        inner = a.unique("inner"),
                        advance = a.unique("advance");
                    a.load("r9", slot(40));
                    a.load("r8", slot(48));
                    a.load("r10", { base: "r8", disp: 24 });
                    a.load("rdx", { base: "r10" });
                    a.cmp("rdx", 128);
                    a.jcc("a", no);
                    a.test("rdx", "rdx");
                    a.jcc("e", yes);
                    a.label(outer);
                    a.load("rax", { base: "r10", disp: 8 }, 16);
                    a.cmp("rax", 128);
                    a.jcc("ae", no);
                    a.load("r11", { base: "r9" });
                    a.test("r11", "r11");
                    a.jcc("e", advance);
                    a.mov("r8", "r9");
                    a.label(inner);
                    a.store(slot(32), "rdx");
                    a.load("rdx", { base: "r8", disp: 8 }, 16);
                    a.cmp("rax", "rdx");
                    a.jcc("e", no);
                    a.load("rdx", slot(32));
                    a.add("r8", 2);
                    a.sub("r11", 1);
                    a.cmp("r11", 0);
                    a.jcc("ne", inner);
                    a.label(advance);
                    a.add("r10", 2);
                    a.sub("rdx", 1);
                    a.cmp("rdx", 0);
                    a.jcc("ne", outer);
                }
                a.label(yes);
                a.mov("r9", 1);
                a.jmp(done);
                a.label(no);
                a.mov("r9", 0);
                a.label(done);
                a.mov("rax", 2);
                a.store({ base: "rcx" }, "rax");
                a.store({ base: "rcx", disp: 8 }, "r9");
            },
        );
    }
    // Probe the same transposed byte table as search(). Report the first
    // viable position and its arm mask. Defer non-ASCII lookahead to JS.
    b.fn("rt.regexpChoice.code", 56, (a) => {
        const fallback = a.unique("fallback"),
            miss = a.unique("miss"),
            next = a.unique("next"),
            outer = a.unique("outer"),
            match = a.unique("match"),
            done = a.unique("done"),
            valid = a.unique("valid");
        a.store(slot(32), "rcx");
        a.cmp("rdx", 2);
        a.jcc("b", fallback);
        a.load("rax", { base: "r8" });
        a.cmp("rax", 4);
        a.jcc("ne", fallback);
        a.load("rax", { base: "r8", disp: 16 });
        a.cmp("rax", 5);
        a.jcc("ne", fallback);
        a.load("r10", { base: "r8", disp: 8 });
        a.load("rcx", { base: "r10" });
        a.cmp("rcx", 128);
        a.jcc("a", fallback);
        a.test("rcx", "rcx");
        a.jcc("e", miss);
        a.store(slot(40), "rcx");
        a.load("r11", { base: "r8", disp: 24 });
        for (const [disp, value] of [
            [O.kind, TypedArrayKind],
            [T.elementType, 1],
            [T.byteOffset, 0],
        ] as const) {
            a.load("rax", { base: "r11", disp });
            a.cmp("rax", value);
            a.jcc("ne", fallback);
        }
        a.load("r8", { base: "r11", disp: T.length });
        for (const width of [1, 2, 3, 4]) {
            a.cmp("r8", width * 129);
            a.jcc("e", valid);
        }
        a.jmp(fallback);
        a.label(valid);
        a.load("r11", { base: "r11", disp: T.buffer });
        for (const [disp, value] of [
            [O.kind, ArrayBufferKind],
            [AB.detached, 0],
            [AB.maxByteLength, -1],
        ] as const) {
            a.load("rax", { base: "r11", disp });
            a.cmp("rax", value);
            a.jcc("ne", fallback);
        }
        a.load("rax", { base: "r11", disp: AB.byteLength });
        a.cmp("rax", "r8");
        a.jcc("ne", fallback);
        a.load("r9", { base: "r11", disp: AB.bytes });
        a.label(outer);
        a.mov("r11", 255);
        for (let col = 0; col < 4; col++) {
            const fetch = a.unique("fetch");
            if (col) {
                a.cmp("r8", 129 * col);
                a.jcc("e", match);
                a.mov("rax", 128);
                a.cmp("rcx", col);
                a.jcc("be", fetch);
            }
            a.load("rax", { base: "r10", disp: 8 + 2 * col }, 16);
            a.cmp("rax", 128);
            a.jcc("ae", fallback);
            a.label(fetch);
            a.add("rax", "r9");
            a.load("rdx", { base: "rax", disp: 129 * col }, 8);
            a.and("r11", "rdx");
            a.cmp("r11", 0);
            a.jcc("e", next);
        }
        a.label(match);
        a.load("rax", slot(40));
        a.sub("rax", "rcx");
        a.shl("rax", 8);
        a.or("rax", "r11");
        a.jmp(done);
        a.label(next);
        a.add("r10", 2);
        a.sub("rcx", 1);
        a.cmp("rcx", 0);
        a.jcc("ne", outer);
        a.label(miss);
        a.mov("rax", -1);
        a.jmp(done);
        a.label(fallback);
        a.mov("rax", -2);
        a.label(done);
        a.cvtsi2sd("xmm0", "rax");
        a.load("rcx", slot(32));
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
    b.fn("rt.regexpAscii.code", 32, (a) => {
        const loop = a.unique("loop"),
            done = a.unique("done"),
            yes = a.unique("yes");
        a.mov("r9", 0);
        a.test("rdx", "rdx");
        a.jcc("e", done);
        a.load("rax", { base: "r8" });
        a.cmp("rax", 4);
        a.jcc("ne", done);
        a.load("r10", { base: "r8", disp: 8 });
        a.load("rdx", { base: "r10" });
        a.test("rdx", "rdx");
        a.jcc("e", yes);
        a.label(loop);
        a.load("rax", { base: "r10", disp: 8 }, 16);
        a.cmp("rax", 128);
        a.jcc("ae", done);
        a.add("r10", 2);
        a.sub("rdx", 1);
        a.cmp("rdx", 0);
        a.jcc("ne", loop);
        a.label(yes);
        a.mov("r9", 1);
        a.label(done);
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
        a.store({ base: "rcx", disp: 8 }, "r9");
    });

    // Mirror matchSlot in regexp-vm.js. A negative slot certifies a full
    // symbol match. Positive slots still require a search. -1 bypasses the
    // cache. Only the 32-byte scratch prefix may be written here.
    b.fn("rt.regexpMatchSlot.code", 64, (a) => {
        const bad = a.unique("bad"),
            loop = a.unique("loop"),
            store = a.unique("store"),
            check = a.unique("check"),
            done = a.unique("done");
        a.store(slot(32), "rcx");
        a.cmp("rdx", 3);
        a.jcc("b", bad);
        for (const [index, tag] of [4, 3, 5].entries()) {
            a.load("rax", { base: "r8", disp: 16 * index });
            a.cmp("rax", tag);
            a.jcc("ne", bad);
        }
        // The VM owns a whole fixed, attached Uint8Array. Reject other
        // layouts before taking any interior address.
        a.load("r11", { base: "r8", disp: 40 });
        for (const [disp, value] of [
            [O.kind, TypedArrayKind],
            [T.elementType, 1],
            [T.byteOffset, 0],
            [T.length, 1632],
        ] as const) {
            a.load("rax", { base: "r11", disp });
            a.cmp("rax", value);
            a.jcc("ne", bad);
        }
        a.load("r11", { base: "r11", disp: T.buffer });
        for (const [disp, value] of [
            [O.kind, ArrayBufferKind],
            [AB.detached, 0],
            [AB.maxByteLength, -1],
            [AB.byteLength, 1632],
        ] as const) {
            a.load("rax", { base: "r11", disp });
            a.cmp("rax", value);
            a.jcc("ne", bad);
        }
        a.load("r9", { base: "r11", disp: AB.bytes });
        a.store(slot(40), "r9");
        a.load("r10", { base: "r8", disp: 8 });
        a.load("rdx", { base: "r10" });
        a.cmp("rdx", 4);
        a.jcc("b", bad);
        a.cmp("rdx", 32);
        a.jcc("a", bad);
        a.store(slot(48), "rdx");
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("r8", "xmm0");
        a.cmp("r8", 7);
        a.jcc("a", bad);
        a.mov("rcx", 0);
        a.label(loop);
        a.load("rax", { base: "r10", disp: 8 }, 16);
        a.cmp("rax", 128);
        a.jcc("ae", bad);
        for (const [lo, hi, bit, folded] of [
            [48, 57, 1, 128],
            [65, 90, 2, 129],
            [97, 122, 4, 130],
        ] as const) {
            const next = a.unique("next");
            a.cmp("rax", lo);
            a.jcc("b", store);
            a.cmp("rax", hi);
            a.jcc("a", next);
            a.mov("r11", "r8");
            a.and("r11", bit);
            a.cmp("r11", 0);
            a.jcc("e", store);
            a.mov("rax", folded);
            a.jmp(store);
            a.label(next);
        }
        a.label(store);
        a.store({ base: "r9" }, "rax", 8);
        // 31 is -1 modulo 16.
        a.sub("rax", "rcx");
        a.and("rax", 15);
        a.mov("rcx", "rax");
        a.add("r9", 1);
        a.add("r10", 2);
        a.sub("rdx", 1);
        a.cmp("rdx", 0);
        a.jcc("ne", loop);
        a.mov("rax", 100);
        a.imul("rcx", "rax");
        a.add("rcx", 32);
        a.load("rdx", slot(48));
        a.load("r9", slot(40));
        a.mov("r10", "r9");
        a.add("r10", "rcx");
        a.load("rax", { base: "r10" }, 8);
        a.cmp("rax", "rdx");
        a.jcc("ne", done);
        a.label(check);
        a.load("rax", { base: "r9" }, 8);
        a.load("r11", { base: "r10", disp: 2 }, 8);
        a.cmp("rax", "r11");
        a.jcc("ne", done);
        a.add("r9", 1);
        a.add("r10", 1);
        a.sub("rdx", 1);
        a.cmp("rdx", 0);
        a.jcc("ne", check);
        a.mov("rax", 0);
        a.sub("rax", "rcx");
        a.mov("rcx", "rax");
        a.jmp(done);
        a.label(bad);
        a.mov("rcx", -1);
        a.label(done);
        a.cvtsi2sd("xmm0", "rcx");
        a.load("rcx", slot(32));
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
    });
}
