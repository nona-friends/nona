import { RuntimeBuilder } from "./abi.js";
import {
    ObjectLayout as O,
    PropertyLayout as P,
    PropertyAttributes as A,
} from "./object-layout.js";
import { ElementsLayout as E } from "./array-elements.js";

/** Admission for src/ir/array-pipelines.ts. The ordinary `call` convention is
 * result Value* RCX, argument count RDX, argument Values R8. No calls, heap
 * allocation, getters, traps, materialization or persistent speculative state.
 * Callback code identities were tested by isFunctionCode in the caller.
 * Original descriptor nodes must still be linked, with their original values.
 * Delete/recreate, shaped intrinsics and cross-realm arrays conservatively fail.
 */
export function emitArrayPipelines(b: RuntimeBuilder): void {
    b.fn("rt.arrayPipelineGuard", 40, (a) => {
        const fail = a.unique("fail"),
            done = a.unique("done");
        // Keep result RCX and arguments R8 intact: this helper makes no calls.
        a.load("rax", { base: "r8", disp: 16 });
        a.cmp("rax", 3);
        a.jcc("ne", fail);
        const identities = a.unique("identities");
        a.cmp("rdx", 4);
        a.jcc("b", fail);
        a.cmp("rdx", 5);
        a.jcc("a", fail);
        for (const offset of [32, 48, 64]) {
            if (offset === 64) {
                // map/reduce has no intermediate predicate.
                a.cmp("rdx", 4);
                a.jcc("e", identities);
            }
            a.load("rax", { base: "r8", disp: offset });
            a.cmp("rax", 2);
            a.jcc("ne", fail);
            a.load("rax", { base: "r8", disp: offset + 8 });
            a.cmp("rax", 1);
            a.jcc("ne", fail);
        }
        a.label(identities);
        a.load("rax", { base: "r8" });
        a.cmp("rax", 5);
        a.jcc("ne", fail);
        a.load("r9", { base: "r8", disp: 8 });
        a.load("rax", { base: "r9", disp: O.kind });
        a.cmp("rax", 1);
        a.jcc("ne", fail); // excludes proxies and exotics
        for (const field of [O.properties, O.shape]) {
            a.load("rax", { base: "r9", disp: field });
            a.test("rax", "rax");
            a.jcc("ne", fail);
        }
        a.load("rax", { base: "r9", disp: O.prototype });
        a.lea("r10", { rip: "rt.arrayPrototype" });
        a.cmp("rax", "r10");
        a.jcc("ne", fail);
        a.load("rax", { base: "r10", disp: O.prototype });
        a.lea("r11", { rip: "rt.objectPrototype" });
        a.cmp("rax", "r11");
        a.jcc("ne", fail);
        a.load("rax", { base: "r11", disp: O.prototype });
        a.test("rax", "rax");
        a.jcc("ne", fail);
        a.load("rax", { rip: "rt.indexedPrototypes" });
        a.test("rax", "rax");
        a.jcc("ne", fail);
        const descriptor = (
            owner: string,
            node: string,
            value: string,
            accessor = false,
            attributes = A.writable | A.configurable,
        ) => {
            a.lea("r10", { rip: owner });
            a.load("rax", { base: "r10", disp: O.shape });
            a.test("rax", "rax");
            a.jcc("ne", fail);
            a.load("r10", { base: "r10", disp: O.properties });
            a.lea("r11", { rip: node });
            a.mov("rdx", 256);
            const scan = a.unique("descriptor"),
                found = a.unique("found");
            a.label(scan);
            a.test("r10", "r10");
            a.jcc("e", fail);
            a.cmp("r10", "r11");
            a.jcc("e", found);
            a.sub("rdx", 1);
            a.jcc("e", fail);
            a.load("r10", { base: "r10", disp: P.next });
            a.jmp(scan);
            a.label(found);
            a.load("rax", { base: "r10", disp: P.attributes });
            a.cmp("rax", accessor ? A.accessor | A.configurable : attributes);
            a.jcc("ne", fail);
            const field = accessor ? P.getter : P.value;
            a.load("rax", { base: "r10", disp: field });
            a.cmp("rax", 5);
            a.jcc("ne", fail);
            a.load("rax", { base: "r10", disp: field + 8 });
            a.lea("r11", { rip: value });
            a.cmp("rax", "r11");
            a.jcc("ne", fail);
            if (accessor) {
                a.load("rax", { base: "r10", disp: P.setter });
                a.test("rax", "rax");
                a.jcc("ne", fail);
            }
        };
        for (const method of ["Map", "Filter", "Reduce"])
            descriptor(
                "rt.arrayPrototype",
                "rt.arrayPrototype." + method.toLowerCase(),
                "rt.array" + method + ".fn",
            );
        descriptor(
            "rt.arrayPrototype",
            "rt.arrayPrototype.constructor",
            "rt.Array",
        );
        descriptor(
            "rt.Array",
            "rt.Array.@@species",
            "rt.Array.species.fn",
            true,
        );
        descriptor(
            "rt.Array",
            "rt.Array.prototype",
            "rt.arrayPrototype",
            false,
            0,
        );
        // Complete own dense storage; Number-tag checking also excludes HoleTag.
        a.load("rdx", { base: "r9", disp: O.length });
        a.load("r10", { base: "r9", disp: O.elements });
        const empty = a.unique("empty"),
            elements = a.unique("elements"),
            passed = a.unique("passed");
        a.test("r10", "r10");
        a.jcc("e", empty);
        a.load("rax", { base: "r10", disp: E.nodes });
        a.test("rax", "rax");
        a.jcc("ne", fail);
        a.load("rax", { base: "r10", disp: E.count });
        a.cmp("rax", "rdx");
        a.jcc("ne", fail);
        a.load("rax", { base: "r10", disp: E.capacity });
        a.cmp("rax", "rdx");
        a.jcc("b", fail);
        a.add("r10", E.values);
        a.shl("rdx", 4);
        a.add("rdx", "r10");
        a.label(elements);
        a.cmp("r10", "rdx");
        a.jcc("ae", passed);
        a.load("rax", { base: "r10" });
        a.cmp("rax", 3);
        a.jcc("ne", fail);
        a.add("r10", 16);
        a.jmp(elements);
        a.label(empty);
        a.test("rdx", "rdx");
        a.jcc("ne", fail);
        a.label(passed);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(fail);
        a.mov("rax", 0);
        a.label(done);
        a.store({ base: "rcx", disp: 8 }, "rax");
        a.mov("rax", 2);
        a.store({ base: "rcx" }, "rax");
    });
    // Only called inside an admitted region. Its callbacks cannot alter the
    // source, descriptors or prototypes, or reach a safepoint that runs JS.
    b.fn("rt.arrayPipelineLength", 40, (a) => {
        a.load("r10", { base: "r8", disp: 8 });
        a.load("rax", { base: "r10", disp: O.length });
        a.cvtsi2sd("xmm0", "rax");
        a.storesd({ base: "rcx", disp: 8 }, "xmm0");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
    });
    b.fn("rt.arrayPipelineElement", 40, (a) => {
        a.load("r10", { base: "r8", disp: 8 });
        a.load("r10", { base: "r10", disp: O.elements });
        a.movsd("xmm0", { base: "r8", disp: 24 });
        a.cvttsd2si("rax", "xmm0");
        a.shl("rax", 4);
        a.add("r10", "rax");
        a.load("rax", { base: "r10", disp: E.values + 8 });
        a.store({ base: "rcx", disp: 8 }, "rax");
        a.mov("rax", 3);
        a.store({ base: "rcx" }, "rax");
    });
}
