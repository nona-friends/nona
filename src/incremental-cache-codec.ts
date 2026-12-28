/** Versioned data-only graph codec; no executable revivers or class constructors. */
const baseVersion = 1;
const nanBitsVersion = 2;
const maxNodes = 1_000_000;
type Value = null | boolean | string | number | unknown[];
type Node = unknown[];

function fail(): never {
    throw new Error("Invalid incremental cache graph");
}
function properties(value: object): [string, unknown][] {
    if (Object.getOwnPropertySymbols(value).length) fail();
    const result: [string, unknown][] = [];
    for (const name of Object.getOwnPropertyNames(value)) {
        if (Array.isArray(value) && name === "length") continue;
        const descriptor = Object.getOwnPropertyDescriptor(value, name)!;
        if (!("value" in descriptor) || !descriptor.enumerable) fail();
        result.push([name, descriptor.value]);
    }
    return result;
}

/** Preserves cycles, aliases, sparse arrays, Map keys and shared byte buffers. */
export function encodeStageValue(root: unknown): string {
    // Keep the original encoding and hashes for graphs without NaNs.
    let version = baseVersion;
    const nodes: Node[] = [],
        pending: object[] = [],
        seen = new Map<object, number>();
    const value = (item: unknown): Value => {
        if (
            item === null ||
            typeof item === "string" ||
            typeof item === "boolean"
        )
            return item;
        if (typeof item === "number") {
            if (Number.isNaN(item)) {
                // Codegen writes the exact float64 bits into immediates and
                // constant records. Both IR keys and stored IR must agree.
                version = nanBitsVersion;
                const view = new DataView(new ArrayBuffer(8));
                view.setFloat64(0, item, true);
                return ["nan", view.getBigUint64(0, true).toString(16)];
            }
            if (item === Infinity) return ["number", "Infinity"];
            if (item === -Infinity) return ["number", "-Infinity"];
            if (Object.is(item, -0)) return ["number", "-0"];
            return item;
        }
        if (item === undefined) return ["undefined"];
        if (typeof item === "bigint") return ["bigint", String(item)];
        if (typeof item !== "object") return fail();
        let index = seen.get(item);
        if (index === undefined) {
            index = pending.length;
            if (index >= maxNodes) fail();
            seen.set(item, index);
            pending.push(item);
        }
        return ["ref", index];
    };
    const encodedRoot = value(root);
    for (let i = 0; i < pending.length; i++) {
        const item = pending[i]!,
            prototype = Object.getPrototypeOf(item);
        if (prototype === Object.prototype || prototype === null) {
            nodes.push([
                prototype === null ? "null-object" : "object",
                properties(item).map(([k, v]) => [k, value(v)]),
            ]);
        } else if (Array.isArray(item) && prototype === Array.prototype) {
            nodes.push([
                "array",
                item.length,
                properties(item).map(([k, v]) => [k, value(v)]),
            ]);
        } else if (item instanceof Map && prototype === Map.prototype) {
            if (properties(item).length) fail();
            nodes.push([
                "map",
                [...item].map(([k, v]) => [value(k), value(v)]),
            ]);
        } else if (item instanceof Set && prototype === Set.prototype) {
            if (properties(item).length) fail();
            nodes.push(["set", [...item].map(value)]);
        } else if (
            item instanceof ArrayBuffer &&
            prototype === ArrayBuffer.prototype
        ) {
            if (properties(item).length) fail();
            nodes.push(["buffer", [...new Uint8Array(item)]]);
        } else if (
            item instanceof Uint8Array &&
            prototype === Uint8Array.prototype
        ) {
            if (properties(item).some(([k]) => !/^(0|[1-9][0-9]*)$/.test(k)))
                fail();
            nodes.push([
                "uint8",
                value(item.buffer),
                item.byteOffset,
                item.byteLength,
            ]);
        } else fail();
    }
    return JSON.stringify({ version, root: encodedRoot, nodes });
}

export function decodeStageValue(text: string): unknown {
    const graph = JSON.parse(text);
    if (
        !graph ||
        (graph.version !== baseVersion && graph.version !== nanBitsVersion) ||
        !Array.isArray(graph.nodes) ||
        graph.nodes.length > maxNodes ||
        Object.keys(graph).sort().join() !== "nodes,root,version"
    )
        fail();
    const nodes: unknown[] = graph.nodes,
        objects: unknown[] = [];
    const integer = (n: unknown): n is number =>
        Number.isSafeInteger(n) && (n as number) >= 0;
    // Allocate identities first, then views, then edges. Forward references are valid.
    for (const node of nodes) {
        if (!Array.isArray(node)) fail();
        const [tag] = node;
        if (
            (tag === "object" ||
                tag === "null-object" ||
                tag === "map" ||
                tag === "set" ||
                tag === "buffer") &&
            (node.length !== 2 || !Array.isArray(node[1]))
        )
            fail();
        switch (tag) {
            case "object":
                objects.push({});
                break;
            case "null-object":
                objects.push(Object.create(null));
                break;
            case "array":
                if (
                    node.length !== 3 ||
                    !integer(node[1]) ||
                    node[1] > 0xffffffff ||
                    !Array.isArray(node[2])
                )
                    fail();
                objects.push(new Array(node[1]));
                break;
            case "map":
                objects.push(new Map());
                break;
            case "set":
                objects.push(new Set());
                break;
            case "buffer":
                if (!node[1].every((n: unknown) => integer(n) && n <= 255))
                    fail();
                objects.push(Uint8Array.from(node[1]).buffer);
                break;
            case "uint8":
                if (node.length !== 4 || !integer(node[2]) || !integer(node[3]))
                    fail();
                objects.push(undefined);
                break;
            default:
                fail();
        }
    }
    const value = (item: unknown): unknown => {
        if (
            item === null ||
            typeof item === "string" ||
            typeof item === "boolean"
        )
            return item;
        if (typeof item === "number" && Number.isFinite(item)) return item;
        if (!Array.isArray(item)) return fail();
        if (item.length === 1 && item[0] === "undefined") return undefined;
        if (item.length !== 2) return fail();
        if (item[0] === "ref" && integer(item[1]) && item[1] < objects.length)
            return objects[item[1]];
        if (
            item[0] === "bigint" &&
            typeof item[1] === "string" &&
            /^(0|-?[1-9][0-9]*)$/.test(item[1])
        )
            return BigInt(item[1]);
        // The old ["number", "NaN"] tag lost the sign and payload. Reject
        // it so a hit can never substitute a different constant.
        if (
            graph.version === nanBitsVersion &&
            item[0] === "nan" &&
            typeof item[1] === "string" &&
            /^[0-9a-f]{16}$/.test(item[1])
        ) {
            const view = new DataView(new ArrayBuffer(8));
            view.setBigUint64(0, BigInt("0x" + item[1]), true);
            const number = view.getFloat64(0, true);
            if (Number.isNaN(number)) return number;
        }
        if (item[0] === "number") {
            switch (item[1]) {
                case "Infinity":
                    return Infinity;
                case "-Infinity":
                    return -Infinity;
                case "-0":
                    return -0;
            }
        }
        return fail();
    };
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i] as Node;
        if (node[0] === "uint8") {
            const buffer = value(node[1]);
            if (!(buffer instanceof ArrayBuffer)) fail();
            objects[i] = new Uint8Array(
                buffer,
                node[2] as number,
                node[3] as number,
            );
        }
    }
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i] as Node,
            object = objects[i];
        switch (node[0]) {
            case "object":
            case "null-object":
            case "array": {
                const entries = node[node[0] === "array" ? 2 : 1] as unknown[],
                    seen = new Set<string>();
                for (const entry of entries) {
                    if (
                        !Array.isArray(entry) ||
                        entry.length !== 2 ||
                        typeof entry[0] !== "string" ||
                        seen.has(entry[0]) ||
                        (node[0] === "array" &&
                            (entry[0] === "length" ||
                                (/^(0|[1-9][0-9]*)$/.test(entry[0]) &&
                                    Number(entry[0]) < 0xffffffff &&
                                    Number(entry[0]) >= (node[1] as number))))
                    )
                        fail();
                    seen.add(entry[0]);
                    Object.defineProperty(object, entry[0], {
                        value: value(entry[1]),
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });
                }
                break;
            }
            case "map":
                for (const entry of node[1] as unknown[]) {
                    if (!Array.isArray(entry) || entry.length !== 2) fail();
                    const key = value(entry[0]);
                    if ((object as Map<unknown, unknown>).has(key)) fail();
                    (object as Map<unknown, unknown>).set(key, value(entry[1]));
                }
                break;
            case "set":
                for (const entry of node[1] as unknown[]) {
                    const key = value(entry);
                    if ((object as Set<unknown>).has(key)) fail();
                    (object as Set<unknown>).add(key);
                }
                break;
        }
    }
    return value(graph.root);
}
