import { recipes } from "./recipes.mjs";
const patterns = recipes.map((r) => ({
    r,
    lines: r.graph
        .trim()
        .split("\n")
        .map((line) => {
            const [id, ...rest] = line.split(" ");
            return {
                id: id,
                ops: rest
                    .join(" ")
                    .split("; ")
                    .map((op) => op.split(" ")),
            };
        }),
}));
function match(pattern, header, byId, live) {
    const { r, lines } = pattern,
        blocks = new Map([["H", header]]),
        slots = new Map();
    const modified = new Set();
    const bind = (dict, name, n) => {
        if (dict.has(name)) return dict.get(name) === n;
        if ([...dict.values()].includes(n)) return false;
        dict.set(name, n);
        return true;
    };
    const edge = (name, n) => name === "skip" || bind(blocks, name, n);
    let global, guard;
    for (const line of lines) {
        const b = byId.get(blocks.get(line.id));
        if (
            !b ||
            b.exceptionTarget !== undefined ||
            b.operations.length + 1 !== line.ops.length
        )
            return;
        for (const [index, op] of b.operations.entries()) {
            const [kind, ...names] = line.ops[index];
            const operands = (...ns) =>
                names.length === ns.length &&
                ns.every((n, i) => bind(slots, names[i], n));
            if ("dest" in op) modified.add(op.dest);
            switch (op.kind) {
                case "constant":
                    if (
                        kind !== "const" ||
                        !bind(slots, names[0], op.dest) ||
                        !Object.is(
                            op.value,
                            Number.isNaN(+names[1]) ? names[1] : +names[1],
                        )
                    )
                        return;
                    break;
                case "copy":
                    if (kind !== "copy" || !operands(op.dest, op.source))
                        return;
                    break;
                case "unary":
                    if (
                        kind !==
                            (op.operator === "increment"
                                ? "inc"
                                : op.operator === "propertyKeyIndex"
                                  ? "key"
                                  : op.operator) ||
                        !operands(op.dest, op.argument)
                    )
                        return;
                    break;
                case "binary":
                    if (
                        kind !== op.operator ||
                        !operands(op.dest, op.left, op.right)
                    )
                        return;
                    break;
                case "property":
                    if (
                        kind !== "get" ||
                        op.operation !== "get" ||
                        !operands(op.dest, op.object, op.key)
                    )
                        return;
                    break;
                case "setProperty":
                    if (
                        kind !== "put" ||
                        op.define ||
                        op.keyName !== undefined ||
                        op.literalSlot !== undefined ||
                        op.literalElement !== undefined ||
                        !operands(op.object, op.key, op.source)
                    )
                        return;
                    break;
                case "loadGlobal":
                    if (kind !== "global" || !operands(op.dest)) return;
                    global = op;
                    break;
                case "isFunctionCode":
                    if (
                        kind !== "code" ||
                        !global ||
                        !operands(op.dest, op.callee)
                    )
                        return;
                    guard = {
                        index: global.index,
                        prelude: global.prelude,
                        target: op.target,
                    };
                    break;
                case "readGlobalProperty":
                    if (
                        kind !== "math" ||
                        op.name !== "Math" ||
                        !operands(op.dest)
                    )
                        return;
                    break;
                case "invoke":
                    if (
                        kind !== "call" ||
                        op.construct ||
                        op.tail ||
                        op.receiver === undefined ||
                        !operands(
                            op.dest,
                            op.callee,
                            op.receiver,
                            ...op.arguments,
                        )
                    )
                        return;
                    break;
                default:
                    return;
            }
        }
        const [kind, x, y, z] = line.ops.at(-1),
            t = b.terminator;
        if (
            kind === "?"
                ? t.kind !== "branch" ||
                  !bind(slots, x, t.condition) ||
                  !edge(y, t.yes) ||
                  !edge(z, t.no)
                : t.kind !== "jump" || !edge(x, t.target)
        )
            return;
    }
    const exit = blocks.get("exit"),
        args = r.args.split(" ").map((spec) => {
            const [kind, name] = spec.split(":");
            return { kind: kind, slot: slots.get(name) };
        });
    if (args.some((arg) => !live.get(header).liveIn.has(arg.slot))) return;
    // All modified slots visible after the loop must be returned, swapped
    // explicitly, or (for four even passes) left in their starting positions.
    const writes = r.writes?.split(" ").map((name) => slots.get(name)) ?? [];
    for (const v of live.get(exit).liveIn)
        if (modified.has(v) && !writes.includes(v)) return;
    return { r, args, exit, guard };
}

export { patterns, match };
