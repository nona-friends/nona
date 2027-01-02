/** Versioned data-only graph codec; no executable revivers or class constructors. */
const baseVersion = 1;
const nanBitsVersion = 2;
const compactVersion = 3;
const packedBytesVersion = 4;
const maxNodes = 1_000_000;
type Value = null | boolean | string | number | unknown[];
type Node = unknown[];
const byteArrays = Uint8Array as typeof Uint8Array & {
    fromBase64?: (
        text: string,
        options: { lastChunkHandling: "strict" },
    ) => Uint8Array;
};

function fail(): never {
    throw new Error("Invalid incremental cache graph");
}
function property(item: object, name: string): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(item, name)!;
    if (!("value" in descriptor) || !descriptor.enumerable) fail();
    return descriptor.value;
}

/** Preserves cycles, aliases, sparse arrays, Map keys and shared byte buffers. */
export function encodeStageValue(
    root: unknown,
    format: "original" | "compact" = "original",
): string {
    // Keep key bytes unchanged. Disk payloads can share ordered field names
    // across repeated operations, blocks, fixups and other plain records.
    const table =
        format === "compact"
            ? { layouts: [] as string[][], indices: new Map<string, number>() }
            : undefined;
    let version = table ? compactVersion : baseVersion;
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
                if (!table) version = nanBitsVersion;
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
            prototype = Object.getPrototypeOf(item),
            names = Object.getOwnPropertyNames(item);
        if (Object.getOwnPropertySymbols(item).length) fail();
        if (table && prototype === Object.prototype) {
            const key = JSON.stringify(names);
            let index = table.indices.get(key);
            if (index === undefined) {
                index = table.layouts.length;
                table.layouts.push(names);
                table.indices.set(key, index);
            }
            nodes.push([
                "record",
                index,
                names.map((k) => value(property(item, k))),
            ]);
        } else if (prototype === Object.prototype || prototype === null) {
            nodes.push([
                prototype === null ? "null-object" : "object",
                names.map((k) => [k, value(property(item, k))]),
            ]);
        } else if (Array.isArray(item) && prototype === Array.prototype) {
            const keys = names.filter((k) => k !== "length");
            if (
                table &&
                keys.length === item.length &&
                keys.every((k, j) => k === String(j))
            )
                nodes.push(["list", keys.map((k) => value(property(item, k)))]);
            else
                nodes.push([
                    "array",
                    item.length,
                    keys.map((k) => [k, value(property(item, k))]),
                ]);
        } else if (item instanceof Map && prototype === Map.prototype) {
            if (names.length) fail();
            nodes.push([
                "map",
                [...item].map(([k, v]) => [value(k), value(v)]),
            ]);
        } else if (item instanceof Set && prototype === Set.prototype) {
            if (names.length) fail();
            nodes.push(["set", [...item].map(value)]);
        } else if (
            item instanceof ArrayBuffer &&
            prototype === ArrayBuffer.prototype
        ) {
            if (names.length) fail();
            const bytes = new Uint8Array(item) as Uint8Array & {
                toBase64?: () => string;
            };
            if (
                table &&
                typeof bytes.toBase64 === "function" &&
                typeof byteArrays.fromBase64 === "function"
            ) {
                version = packedBytesVersion;
                nodes.push(["buffer-base64", bytes.toBase64()]);
            } else nodes.push(["buffer", [...bytes]]);
        } else if (
            item instanceof Uint8Array &&
            prototype === Uint8Array.prototype
        ) {
            // A real byte view has exactly one own index per byte. Reject
            // extras without allocating a descriptor and pair for every byte.
            if (
                !ArrayBuffer.isView(item) ||
                Object.hasOwn(item, "length") ||
                names.length !== item.length
            )
                fail();
            nodes.push([
                "uint8",
                value(item.buffer),
                item.byteOffset,
                item.byteLength,
            ]);
        } else fail();
    }
    return JSON.stringify({
        version,
        root: encodedRoot,
        nodes,
        layouts: table?.layouts,
    });
}

export function decodeStageValue(text: string): unknown {
    const graph = JSON.parse(text);
    const packedBytes = graph?.version === packedBytesVersion;
    const compact = packedBytes || graph?.version === compactVersion;
    if (
        !graph ||
        (!compact &&
            graph.version !== baseVersion &&
            graph.version !== nanBitsVersion) ||
        !Array.isArray(graph.nodes) ||
        graph.nodes.length > maxNodes ||
        Object.keys(graph).sort().join() !==
            (compact ? "layouts,nodes,root,version" : "nodes,root,version")
    )
        fail();
    // Validate field names once per layout. Each individual record must
    // supply exactly one encoded value for every field in that layout.
    const layouts: string[][] = compact ? graph.layouts : [];
    if (!Array.isArray(layouts) || layouts.length > graph.nodes.length) fail();
    for (const names of layouts)
        if (
            !Array.isArray(names) ||
            !names.every((k) => typeof k === "string") ||
            new Set(names).size !== names.length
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
            case "record":
                if (
                    !compact ||
                    node.length !== 3 ||
                    !integer(node[1]) ||
                    node[1] >= layouts.length ||
                    !Array.isArray(node[2]) ||
                    node[2].length !== layouts[node[1]]!.length
                )
                    fail();
                objects.push({});
                break;
            case "list":
                if (!compact || node.length !== 2 || !Array.isArray(node[1]))
                    fail();
                objects.push(new Array(node[1].length));
                break;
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
            case "buffer-base64":
                if (
                    !packedBytes ||
                    node.length !== 2 ||
                    typeof node[1] !== "string" ||
                    typeof byteArrays.fromBase64 !== "function"
                )
                    fail();
                objects.push(
                    byteArrays.fromBase64(node[1], {
                        lastChunkHandling: "strict",
                    }).buffer,
                );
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
            (compact || graph.version === nanBitsVersion) &&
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
    const define = (object: unknown, key: string | number, item: unknown) =>
        Object.defineProperty(object, key, {
            value: value(item),
            enumerable: true,
            writable: true,
            configurable: true,
        });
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
            case "record": {
                const names = layouts[node[1] as number]!;
                const values = node[2] as unknown[];
                for (let j = 0; j < names.length; j++)
                    define(object, names[j]!, values[j]);
                break;
            }
            case "list": {
                const values = node[1] as unknown[];
                for (let j = 0; j < values.length; j++)
                    define(object, j, values[j]);
                break;
            }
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
                    define(object, entry[0], entry[1]);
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
