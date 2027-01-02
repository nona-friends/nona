import type { FunctionIR, Operation } from "../../ir/model.js";
import { ObjectLayout as O } from "../../runtime/object-layout.js";
import { maxInlineCapacity, literalSiteGeneric } from "../../runtime/shapes.js";
import type { SiteFrame } from "./method-sites.js";
import type { LiteralFrame } from "./literals.js";

type Layout = { site: string; keys: string[]; emitted: boolean };

/** Discover literal -> push pairs after inlining. Only the layout is immutable.
 * Keep one ordinary, identity-bearing cell per row so sort, escape, proxies
 * and arbitrary mutation never require reconstructing or invalidating a copy. */
export function recordSites(functions: FunctionIR[]) {
    const producers = new Map<Operation, Layout>();
    // The original function may never run after inlining. Resolve the same
    // descriptor from every producer of this ordered sequence of own keys.
    const layouts = new Map<string, Layout>();
    const fields = new Map<string, { site: string; offset: number }>();
    for (const fn of functions)
        for (const block of fn.blocks) {
            for (const [i, op] of block.operations.entries()) {
                const row = block.operations[i - 1];
                if (
                    op.kind !== "invoke" ||
                    op.methodKey !== "push" ||
                    op.receiver === undefined ||
                    op.construct ||
                    op.tail ||
                    op.arguments.length !== 1 ||
                    row?.kind !== "newObject" ||
                    row.array ||
                    !row.literal ||
                    !row.keys?.length ||
                    row.keys.length > maxInlineCapacity ||
                    row.dest !== op.arguments[0]
                )
                    continue;
                const signature = JSON.stringify(row.keys);
                const layout = layouts.get(signature) ?? {
                    site: "record.layout." + layouts.size,
                    keys: row.keys,
                    emitted: false,
                };
                layouts.set(signature, layout);
                const { site } = layout;
                producers.set(row, layout);
                producers.set(op, layout);
                row.keys.forEach((key, j) => {
                    if (!fields.has(key))
                        fields.set(key, { site, offset: O.size + j * 16 });
                });
            }
        }
    return { producers, fields };
}

/** The callee lookup and all argument effects have already happened. Use
 * the same dense append as Array.prototype.push, including prototype,
 * extensibility and length checks. A declined write has no effects. */
export function emitRecordPush(
    f: SiteFrame,
    op: Extract<Operation, { kind: "invoke" }>,
    layout: Layout,
) {
    const { a, value, payload, pointer, stack, argsBase } = f;
    const miss = a.unique("recordMiss"),
        done = a.unique("recordPushed");
    const row = op.arguments[0]!,
        array = op.receiver!;
    for (const n of [op.callee, array, row]) {
        a.load("rax", value(n));
        a.cmp("rax", 5);
        a.jcc("ne", miss);
    }
    a.load("rax", payload(op.callee));
    a.lea("r10", { rip: "rt.arrayPush.fn" });
    a.cmp("rax", "r10");
    a.jcc("ne", miss);
    a.load("r10", payload(row));
    a.load("rax", { base: "r10", disp: O.shape });
    a.load("r11", { rip: layout.site });
    a.cmp("rax", "r11");
    a.jcc("ne", miss);
    a.cmp("rax", literalSiteGeneric);
    a.jcc("be", miss);
    a.load("r10", payload(array));
    a.load("rax", { base: "r10", disp: O.kind });
    a.cmp("rax", 1);
    a.jcc("ne", miss);
    a.load("rax", { base: "r10", disp: O.length });
    a.cvtsi2sd("xmm0", "rax");
    a.storesd(stack(argsBase + 8), "xmm0");
    a.mov("rax", 3);
    a.store(stack(argsBase), "rax");
    pointer("rcx", array);
    a.lea("rdx", stack(argsBase));
    pointer("r8", row);
    a.mov("r9", 0);
    a.call("rt.arraySetFast");
    a.test("rax", "rax");
    a.jcc("e", miss);
    a.label(a.unique("recordAppend"));
    a.load("r10", payload(array));
    a.load("rax", { base: "r10", disp: O.length });
    a.cvtsi2sd("xmm0", "rax");
    a.storesd(payload(op.dest), "xmm0");
    a.mov("rax", 3);
    a.store(value(op.dest), "rax");
    f.pushCold(() => {
        a.label(miss);
        f.callSite(op);
        a.jmp(done);
    });
    a.label(done);
}

/** Shape transitions and materialization miss. Same-shape writes are
 * visible because the projection reloads both halves on every read. */
export function emitProjection(
    { a, value, payload }: LiteralFrame,
    object: number,
    dest: number,
    { site, offset }: { site: string; offset: number },
    fallback: () => void,
) {
    const miss = a.unique("recordLookup"),
        done = a.unique("recordRead");
    a.load("rax", value(object));
    a.cmp("rax", 5);
    a.jcc("ne", miss);
    a.load("r10", payload(object));
    a.load("rax", { base: "r10", disp: O.shape });
    a.cmp("rax", literalSiteGeneric);
    a.jcc("be", miss);
    a.load("r11", { rip: site });
    a.cmp("rax", "r11");
    a.jcc("ne", miss);
    a.label(a.unique("recordProject"));
    a.load("rax", { base: "r10", disp: offset });
    a.store(value(dest), "rax");
    a.load("rax", { base: "r10", disp: offset + 8 });
    a.store(payload(dest), "rax");
    a.jmp(done);
    a.label(miss);
    fallback();
    a.label(done);
}
