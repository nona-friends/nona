import { sha256 } from "../backend/macho/sha256.js";
import type { Target } from "../target.js";
import { nonaVersion } from "../version.js";
import type { ModuleIR, ProfileOrigin, ProfileSpan } from "./model.js";
import { backedges } from "./typed-loops.js";

export function sourceDigest(text: string): string {
    return Array.from(sha256(new TextEncoder().encode(text)), (byte) =>
        byte.toString(16).padStart(2, "0"),
    ).join("");
}

type Point =
    | { kind: "entry" }
    | { kind: "call"; before: number; expected?: number }
    | { kind: "inline"; target: number; to: number }
    | { kind: "inline"; target: number; before: number }
    | { kind: "fallback" | "backedge"; to: number };

export type ProfileSite = ProfileSpan &
    Point & {
        id: number;
        /** Physical function index, including entries for synthetic functions. */
        owner: number;
        block: number;
        inline: (ProfileSpan & { target: number })[];
    };

export interface ProfileMap {
    version: 1;
    buildId: string;
    target: Target;
    /** SHA-256 of the UTF-8 source for each script index, including the prelude at zero. */
    digests: string[];
    sites: ProfileSite[];
}

// Select fields explicitly. A coverage range also contains the function name.
function span({ script, start, end }: ProfileSpan): ProfileSpan {
    return { script, start, end };
}

/** Run once after the last CFG rewrite. Coordinates refer to uninstrumented IR. */
export function planProfile(
    ir: ModuleIR,
    digests: string[],
    target: Target,
    options: { inline: boolean; arrayPipelines: boolean; module: boolean },
): ProfileMap {
    const targets = new Map(ir.functions.map((fn, index) => [fn.id, index]));
    const sites: ProfileSite[] = [];
    for (const [owner, fn] of ir.functions.entries()) {
        const entry = fn.profileEntry ?? fn.source!;
        const byId = new Map(fn.blocks.map((block) => [block.id, block]));
        const edges = backedges(fn, byId);
        const add = (block: number, origin: ProfileOrigin, point: Point) => {
            sites.push({
                id: sites.length,
                owner,
                block,
                ...point,
                ...span(origin),
                inline: origin.inline.map((frame) => ({
                    ...span(frame),
                    target: targets.get(frame.target)!,
                })),
            });
        };
        const location = { ...span(entry), inline: [] };
        add(fn.blocks[0]!.id, location, { kind: "entry" });
        for (const block of fn.blocks) {
            const { id, terminator: t } = block;
            for (const [before, op] of block.operations.entries()) {
                if (
                    op.kind !== "invoke" &&
                    op.kind !== "invokeArray" &&
                    op.kind !== "constructForward"
                )
                    continue;
                const expected =
                    op.kind === "invoke" && op.direct
                        ? targets.get(op.direct)
                        : undefined;
                add(id, op.profile!, {
                    kind: "call",
                    before,
                    ...(expected !== undefined ? { expected } : {}),
                });
            }
            for (const callback of block.profileCallbacks ?? [])
                add(id, callback.origin, {
                    kind: "inline",
                    before: callback.before,
                    target: targets.get(callback.target)!,
                });
            if (t.kind === "branch" && t.profileGuard) {
                const { origin, inline, fallback } = t.profileGuard;
                if (inline)
                    add(id, origin, {
                        kind: "inline",
                        target: targets.get(inline)!,
                        to: t.yes,
                    });
                if (fallback)
                    add(id, origin, { kind: "fallback", to: t[fallback] });
            }
            for (const to of edges.get(id) ?? [])
                add(id, byId.get(to)!.profileLoop ?? location, {
                    kind: "backedge",
                    to,
                });
        }
    }
    const layout = { version: 1 as const, target, digests, sites };
    const buildId = sourceDigest(
        JSON.stringify({ nonaVersion, options, ...layout }),
    );
    return { ...layout, buildId };
}
