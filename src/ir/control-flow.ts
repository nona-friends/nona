import {
    terminatorTargets,
    type BlockIR,
    type Constant,
    type FunctionIR,
    type ProfileOrigin,
    type ProfileSpan,
    type Terminator,
} from "./model.js";
import { definitions } from "./copies.js";
import { reachable } from "./constants.js";
import { backedges, naturalLoops } from "./typed-loops.js";

/**
 * Control-flow clean-up (#146 items 3 and 14). Lowering materializes every
 * condition as a value and gives every statement its own blocks; this pass
 * removes what that costs without changing which operations run:
 *
 * - A branch on `!x` branches on x with its targets swapped (ToBoolean has
 *   no effects, so `!x` is falsy exactly when x is truthy); `!!x` twice.
 * - An edge to an empty block that only jumps goes to that jump's target.
 * - An edge to an empty block that branches on a value whose truthiness is
 *   known on that edge goes to the target it would take: the source block
 *   branched on the same value (or a copy of it), or defined it by a
 *   constant. This removes the second test of a short-circuit condition
 *   (`if (a || b)` materializes a || b and branches on it again).
 * - Blocks no longer reachable are removed, and a block that jumps to a block
 *   with no other predecessor (not an exception handler, same handler) is
 *   merged with it.
 */
type Fact = { slot: number; truthy: boolean };

/** The slot a block's last definition of slot copies from, through chains of copies (block-local). */
function aliases(block: BlockIR): Map<number, number> {
    const root = new Map<number, number>();
    for (const op of block.operations) {
        for (const d of definitions(op)) {
            root.delete(d);
            for (const [k, v] of root) if (v === d) root.delete(k);
        }
        if (op.kind === "copy" && op.dest !== op.source)
            root.set(op.dest, root.get(op.source) ?? op.source);
    }
    return root;
}
/** Slots a block leaves holding a constant it defined (block-local). */
function constants(block: BlockIR): Map<number, Constant> {
    const known = new Map<number, Constant>();
    for (const op of block.operations) {
        for (const d of definitions(op)) known.delete(d);
        if (op.kind === "constant") known.set(op.dest, op.value);
        else if (op.kind === "copy" && known.has(op.source))
            known.set(op.dest, known.get(op.source)!);
    }
    return known;
}

/** Branches on `!x` (defined in the same block, x unchanged since) branch on x with swapped targets. */
function invertNegations(block: BlockIR): BlockIR {
    let t = block.terminator;
    for (let round = 0; round < 4 && t.kind === "branch"; round++) {
        const condition = t.condition;
        let found = -1;
        for (let i = block.operations.length - 1; i >= 0; i--)
            if (definitions(block.operations[i]!).includes(condition)) {
                found = i;
                break;
            }
        const op = found < 0 ? undefined : block.operations[found];
        if (
            !op ||
            op.kind !== "unary" ||
            op.operator !== "!" ||
            op.argument === op.dest
        )
            break;
        const argument = op.argument;
        if (
            block.operations
                .slice(found + 1)
                .some((later) => definitions(later).includes(argument))
        )
            break;
        t = { ...t, condition: argument, yes: t.no, no: t.yes };
    }
    return t === block.terminator ? block : { ...block, terminator: t };
}

// For one old header, record the final successors of edges threaded through
// it. The header itself can disappear, leaving part of its test as a latch.
type Bypasses = Map<number, Set<number>>;

// Inlining clones each latch's frames independently.
function sameContext(a: ProfileOrigin, b: ProfileOrigin): boolean {
    const sameSpan = (x: ProfileSpan, y: ProfileSpan) =>
        x.script === y.script && x.start === y.start && x.end === y.end;
    return (
        a.script === b.script &&
        a.inline.length === b.inline.length &&
        a.inline.every((frame, i) => {
            const other = b.inline[i]!;
            return frame.target === other.target && sameSpan(frame, other);
        })
    );
}

// One physical edge counts all these returns. Cover the loops in their
// common context unless a rotated test has its own marker to resolve a tie.
function sharedOrigin(
    a: ProfileOrigin,
    b: ProfileOrigin,
    marker?: ProfileOrigin,
): ProfileOrigin | undefined {
    if (!sameContext(a, b)) return marker;
    if (a.start === b.start && a.end === b.end) return a;
    if (marker) return marker;
    return {
        ...a,
        start: Math.min(a.start, b.start),
        end: Math.max(a.end, b.end),
    };
}

// A rotated edge closes a path from `to` back to `from`. Cut the threaded
// graph at each return to the old header, including bypasses. Only latches
// reachable from `to` whose successor still feeds `from` can own this edge.
function rotatedOrigin(
    header: BlockIR,
    from: number,
    to: number,
    members: ReadonlySet<number>,
    threaded: ReadonlyMap<number, BlockIR>,
    bypasses: Bypasses,
): ProfileOrigin | undefined {
    const crosses = (id: number, target: number) =>
        target === header.id || bypasses.get(id)?.has(target);
    const feeds = new Set([from]);
    // When a later part of the test closes the loop, trace back to the
    // surviving header or to the edges that skipped directly into the test.
    if (from !== header.id) {
        const predecessors = new Map<number, number[]>();
        for (const id of members) {
            const block = threaded.get(id);
            if (!block || id === from) continue;
            for (const target of terminatorTargets(block.terminator)) {
                if (target === to || !members.has(target)) continue;
                if (crosses(id, target)) continue;
                if (!predecessors.has(target)) predecessors.set(target, []);
                predecessors.get(target)!.push(id);
            }
        }
        for (const id of feeds)
            for (const pred of predecessors.get(id) ?? []) feeds.add(pred);
    }

    let origin: ProfileOrigin | undefined;
    const body = new Set([to]);
    for (const id of body) {
        if (id === from) continue;
        const t = threaded.get(id)!.terminator;
        for (const target of terminatorTargets(t)) {
            if (!members.has(target) || target === to) continue;
            if (!crosses(id, target)) {
                body.add(target);
                continue;
            }
            if (!feeds.has(target)) continue;
            const latch = t.profileEdges?.get(target) ?? header.profileLoop;
            if (!latch) continue;
            origin = origin
                ? sharedOrigin(origin, latch, header.profileLoop)
                : latch;
            if (!origin || origin === header.profileLoop) return origin;
        }
    }
    return origin ?? header.profileLoop;
}

export function simplifyControlFlow(fn: FunctionIR): FunctionIR {
    let blocks = fn.blocks.map(invertNegations);
    const byId = new Map<number, BlockIR>();
    let threadedHeaders: Map<number, Bypasses> | undefined;
    for (const block of blocks) {
        byId.set(block.id, block);
        const { profileEdges } = block.terminator;
        if (profileEdges) {
            threadedHeaders ??= new Map();
            for (const target of profileEdges.keys())
                if (!threadedHeaders.has(target))
                    threadedHeaders.set(target, new Map());
        }
    }
    let edges: Map<number, ProfileOrigin> | undefined;
    let conflicts: Set<number> | undefined;
    let bypassed: Set<number> | undefined;
    let originalLoops: Map<number, Set<number>> | undefined;
    // Where an edge from `from` to `target` really leads (bounded: cycles of empty blocks stop).
    const follow = (
        target: number,
        facts: readonly Fact[],
        from: BlockIR,
    ): number => {
        // Computed only when an empty branch block is reached (most targets are not empty).
        let aliasOf: Map<number, number> | undefined,
            known: Map<number, Constant> | undefined;
        const truthiness = (slot: number): boolean | undefined => {
            const alias = (aliasOf ??= aliases(from)),
                values = (known ??= constants(from));
            if (values.has(slot)) return !!values.get(slot);
            const root = alias.get(slot) ?? slot;
            return facts.find((f) => (alias.get(f.slot) ?? f.slot) === root)
                ?.truthy;
        };
        // Carry previously identified latches. Crossing a header alone can
        // just skip a zero-trip inner loop on the way to an outer latch.
        let loop = from.terminator.profileEdges?.get(target);
        let crossed: Bypasses[] | undefined;
        for (let steps = 0; steps < 16; steps++) {
            const next = byId.get(target);
            if (!next || next.operations.length || next === from) break;
            const t = next.terminator;
            if (t.kind === "jump") {
                if (t.target === target) break;
                target = t.target;
            } else if (t.kind === "branch") {
                const truthy = truthiness(t.condition);
                if (truthy === undefined) break;
                target = truthy ? t.yes : t.no;
            } else break;
            if (next.profileLoop || threadedHeaders?.has(next.id)) {
                (bypassed ??= new Set()).add(next.id);
                // A labeled continue can bypass its outer header and land
                // back inside a nested loop. Only a transfer from within
                // the original loop is a return to that header.
                originalLoops ??= new Map(
                    naturalLoops(fn, byId).map(({ header, blocks }) => [
                        header,
                        blocks,
                    ]),
                );
                if (originalLoops.get(next.id)?.has(from.id)) {
                    loop ??= next.profileLoop;
                    const paths = threadedHeaders?.get(next.id);
                    if (paths) (crossed ??= []).push(paths);
                }
            }
            loop ??= t.profileEdges?.get(target);
        }
        // Different arms can thread to the same successor before the
        // branch collapses. Reconcile them while both origins are known.
        if (loop && !conflicts?.has(target)) {
            edges ??= new Map();
            const prior = edges.get(target);
            const origin = prior ? sharedOrigin(prior, loop) : loop;
            if (origin) edges.set(target, origin);
            else {
                // A later switch arm cannot resolve incompatible contexts.
                edges.delete(target);
                (conflicts ??= new Set()).add(target);
            }
        }
        if (crossed)
            for (const paths of crossed) {
                if (!paths.has(from.id)) paths.set(from.id, new Set());
                paths.get(from.id)!.add(target);
            }
        return target;
    };
    const retarget = (block: BlockIR): BlockIR => {
        const t = block.terminator;
        let next: Terminator = t;
        if (t.kind === "jump") {
            const target = follow(t.target, [], block);
            if (target !== t.target) next = { kind: "jump", target };
        } else if (t.kind === "branch") {
            const yes = follow(
                    t.yes,
                    [{ slot: t.condition, truthy: true }],
                    block,
                ),
                no = follow(
                    t.no,
                    [{ slot: t.condition, truthy: false }],
                    block,
                );
            if (yes === no) next = { kind: "jump", target: yes };
            else if (yes !== t.yes || no !== t.no) next = { ...t, yes, no };
        } else if (t.kind === "switch") {
            const targets = t.targets.map((target) =>
                    follow(target, [], block),
                ),
                otherwise = follow(t.otherwise, [], block);
            if (
                otherwise !== t.otherwise ||
                targets.some((target, i) => target !== t.targets[i])
            )
                next = { ...t, targets, otherwise };
        }
        if (edges) {
            next = { ...next, profileEdges: edges };
            edges = undefined;
            conflicts = undefined;
        }
        return next === t ? block : { ...block, terminator: next };
    };
    blocks = reachable(blocks.map(retarget));
    // Threading the first test into the body can rotate a loop. Any part
    // of a short-circuit test can now be a latch, even if the old header
    // folded to a jump and disappeared. Match the new returning edges to
    // their innermost original loop before mergeBlocks absorbs the tests.
    // Returns to a surviving header already get its origin in planProfile.
    if (bypassed && originalLoops) {
        const threaded = new Map(blocks.map((b) => [b.id, b]));
        const returns = backedges({ ...fn, blocks }, threaded);
        // Resolve every origin against the same post-threading graph.
        const updated = new Map<number, BlockIR>();
        for (const [header, members] of originalLoops) {
            const paths = threadedHeaders?.get(header);
            const original = byId.get(header)!;
            for (const id of members) {
                const targets = returns.get(id);
                if (!targets) continue;
                // Nested loops can share a destination. Consume each edge
                // in the smallest loop containing both endpoints.
                returns.set(
                    id,
                    targets.filter((to) => !members.has(to)),
                );
                if (!bypassed.has(header)) continue;
                for (const to of targets) {
                    if (to === header || !members.has(to)) continue;
                    const block = updated.get(id) ?? threaded.get(id)!;
                    const t = block.terminator;
                    if (t.profileEdges?.has(to)) continue;
                    const origin = paths
                        ? rotatedOrigin(
                              original,
                              id,
                              to,
                              members,
                              threaded,
                              paths,
                          )
                        : original.profileLoop;
                    if (!origin) continue;
                    const profileEdges = new Map(t.profileEdges);
                    profileEdges.set(to, origin);
                    updated.set(id, {
                        ...block,
                        terminator: { ...t, profileEdges },
                    });
                }
            }
        }
        if (updated.size) blocks = blocks.map((b) => updated.get(b.id) ?? b);
    }
    return mergeBlocks(blocks === fn.blocks ? fn : { ...fn, blocks });
}

/** Merges a block into its only predecessor when that predecessor jumps to it. */
function mergeBlocks(fn: FunctionIR): FunctionIR {
    const predecessors = new Map<number, number>(),
        pinned = new Set<number>([fn.blocks[0]!.id]);
    const count = (id: number) =>
        predecessors.set(id, (predecessors.get(id) ?? 0) + 1);
    for (const block of fn.blocks) {
        for (const target of new Set(terminatorTargets(block.terminator)))
            count(target);
        if (block.exceptionTarget !== undefined)
            pinned.add(block.exceptionTarget);
        for (const op of block.operations)
            if (op.kind === "pushHandler") pinned.add(op.target);
    }
    const byId = new Map(fn.blocks.map((block) => [block.id, block]));
    // A block is absorbed by the block that jumps to it when nothing else can reach it.
    const absorbed = new Set<number>();
    for (const block of fn.blocks) {
        const t = block.terminator;
        if (
            t.kind !== "jump" ||
            t.target === block.id ||
            pinned.has(t.target) ||
            predecessors.get(t.target) !== 1
        )
            continue;
        if (byId.get(t.target)!.exceptionTarget === block.exceptionTarget)
            absorbed.add(t.target);
    }
    if (!absorbed.size) return fn;
    const blocks: BlockIR[] = [];
    for (const original of fn.blocks) {
        if (absorbed.has(original.id)) continue;
        let block = original;
        for (
            let t = block.terminator;
            t.kind === "jump" &&
            absorbed.has(t.target) &&
            t.target !== original.id;
            t = block.terminator
        ) {
            const next = byId.get(t.target)!;
            block = {
                ...block,
                operations: [...block.operations, ...next.operations],
                terminator: next.terminator,
            };
        }
        blocks.push(block);
    }
    return { ...fn, blocks };
}
