import type { BlockIR, FunctionIR } from "../../ir/model.js";
import type { ProfileSite } from "../../ir/profile.js";
import type { Assembler } from "./assembler.js";
import type { RegisterLoop } from "./register-loops.js";

export type BlockEmission =
    | { block: BlockIR; copy: "plain" }
    | { block: BlockIR; copy: "register" | "generic"; loop: RegisterLoop };
type Emission = BlockEmission | { stub: RegisterLoop };

// The entry stub takes the header's label so every entry edge reaches it.
// Emit the register copy first, then the generic copy for failed bound checks.
export function planBlockEmission(
    fn: FunctionIR,
    registerLoops: readonly RegisterLoop[],
) {
    const emissions: Emission[] = [];
    const byId = new Map(fn.blocks.map((b) => [b.id, b])),
        planOf = new Map<number, RegisterLoop>();
    for (const loop of registerLoops)
        for (const id of loop.members) planOf.set(id, loop);
    for (const block of fn.blocks) {
        const loop = planOf.get(block.id);
        if (!loop) emissions.push({ block, copy: "plain" });
        else if (block.id === loop.header) {
            emissions.push({ stub: loop });
            for (const id of loop.blocks)
                emissions.push({
                    block: byId.get(id)!,
                    copy: "register",
                    loop,
                });
            if (loop.checks.length)
                for (const id of loop.blocks)
                    emissions.push({
                        block: byId.get(id)!,
                        copy: "generic",
                        loop,
                    });
        }
    }
    const startLabel = (e: Emission): string =>
        "stub" in e
            ? fn.id + ".block." + e.stub.header
            : fn.id +
              ".block." +
              e.block.id +
              (e.copy === "register"
                  ? ".r"
                  : e.copy === "generic"
                    ? ".generic"
                    : "");
    return { emissions, startLabel };
}

// Redirect only selected transfers, including fallthroughs, fused comparisons,
// switch tables and both register-loop copies. Resolve the real target while
// emitting this copy, before the cold paths run in a different block context.
export function profileEdgeLabels(
    a: Assembler,
    edges: ReadonlyMap<number, readonly ProfileSite[]> | undefined,
    destinationLabel: (id: number) => string,
    pushCold: (emit: () => void) => void,
    countEvents: (events: readonly ProfileSite[]) => void,
): (id: number) => string {
    if (!edges?.size) return destinationLabel;
    const redirects = new Map<number, string>();
    for (const [id, events] of edges) {
        const label = a.unique("profileEdge"),
            target = destinationLabel(id);
        redirects.set(id, label);
        pushCold(() => {
            a.label(label);
            countEvents(events);
            a.jmp(target);
        });
    }
    return (id) => redirects.get(id) ?? destinationLabel(id);
}
