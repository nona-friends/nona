import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
    closeSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
    readdirSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import {
    encodeStageValue,
    decodeStageValue,
} from "../src/incremental-cache-codec.js";
import {
    sourceContentHash,
    stageCacheKey,
    stageDescriptor,
    stageInvalidations,
} from "../src/incremental-cache-keys.js";
import { fileStageCache } from "../src/incremental-cache-store.js";
import { stageSchemas, type StageRequest } from "../src/incremental-cache.js";

const compiler = {
    version: "0.test",
    build: sourceContentHash("compiler build"),
};
const parsing = (source = "export const x = 1"): StageRequest<"parsing"> => ({
    stage: "parsing",
    compiler,
    inputs: {
        sourceHash: sourceContentHash(source),
        language: "module",
        flags: {},
    },
    dependencies: { version: 1, entries: [] },
});
const optimized = (): StageRequest<"optimization"> => ({
    stage: "optimization",
    compiler,
    inputs: {
        loweringKey: "lowered",
        target: "linux-x64",
        runtimeABI: "abi-1",
        flags: {},
        assumptions: { wholeProgram: "graph-a", inline: true },
        profileIdentity: null,
    },
    dependencies: {
        version: 1,
        entries: [{ kind: "stage", identity: "lowering", hash: "lowered" }],
    },
});
const isNumber = (value: unknown): value is number => typeof value === "number";
const anything = (value: unknown): value is unknown => true;
function temporary() {
    const work = join(process.cwd(), "work");
    mkdirSync(work, { recursive: true });
    const root = mkdtempSync(join(work, "incremental-cache-test-"));
    return {
        root,
        remove() {
            assert.ok(resolve(root).startsWith(resolve(process.cwd()) + sep));
            rmSync(root, { recursive: true, force: true });
        },
    };
}

test("graph round trips preserve primitives, holes, Map keys, cycles and shared byte views", () => {
    const symbol = { name: "x", value: undefined },
        buffer = new ArrayBuffer(8);
    const bytes = new Uint8Array(buffer, 1, 3);
    bytes.set([0, 128, 255]);
    const root = {
        symbol,
        alias: symbol,
        scope: new Map<unknown, unknown>(),
        bigint: 123456789012345678901234567890n,
        negative: -3n,
        values: [undefined, null, NaN, Infinity, -Infinity, -0],
        sparse: new Array(3),
        set: new Set([symbol]),
        empty: Object.create(null),
        buffer,
        bytes,
        view: new Uint8Array(buffer, 2, 2),
    };
    root.scope.set(symbol, root);
    root.scope.set(undefined, symbol);
    root.sparse[1] = undefined;
    Object.defineProperty(root.sparse, "4294967295", {
        value: symbol,
        enumerable: true,
    });
    Object.defineProperty(root.empty, "__proto__", {
        value: symbol,
        enumerable: true,
    });
    const copy = decodeStageValue(encodeStageValue(root)) as typeof root;
    assert.deepEqual(copy, root);
    assert.equal(copy.symbol, copy.alias);
    assert.equal(copy.scope.get(copy.symbol), copy);
    assert.equal(copy.scope.get(undefined), copy.symbol);
    assert.ok(copy.set.has(copy.symbol));
    assert.equal(copy.bytes.buffer, copy.buffer);
    assert.equal(copy.view.buffer, copy.buffer);
    assert.equal(copy.empty.__proto__, copy.symbol);
    assert.equal(Object.getPrototypeOf(copy.empty), null);
    assert.equal(0 in copy.sparse, false);
    assert.equal(1 in copy.sparse, true);
    assert.equal(Object.hasOwn(copy.symbol, "value"), true);
    assert.equal(decodeStageValue(encodeStageValue(undefined)), undefined);
});

test("graph keys and decoded constants preserve NaN sign and payload bits", () => {
    const bytes = Buffer.alloc(8);
    const keys = new Set<string>();
    for (const bits of [
        0x7ff8000000000000n,
        0xfff8000000000000n,
        0x7ff8000000000001n,
        0xfff8123456789abcn,
    ]) {
        bytes.writeBigUInt64LE(bits);
        const encoded = encodeStageValue({ value: bytes.readDoubleLE() });
        assert.equal(JSON.parse(encoded).version, 2);
        assert.ok(!keys.has(encoded), bits.toString(16));
        keys.add(encoded);
        const restored = decodeStageValue(encoded) as { value: number };
        bytes.writeDoubleLE(restored.value);
        assert.equal(bytes.readBigUInt64LE(), bits);
        const compact = encodeStageValue({ value: restored.value }, "compact");
        assert.equal(encodeStageValue(decodeStageValue(compact)), encoded);
    }
    // NaN-free graphs keep their original bytes for hashing and replay.
    const previous = '{"version":1,"root":["number","-0"],"nodes":[]}';
    assert.equal(encodeStageValue(-0), previous);
    assert.equal(decodeStageValue(previous), -0);
});

test("compact disk records share ordered field names while preserving the original graph key", () => {
    const temp = temporary();
    try {
        const store = fileStageCache({ directory: temp.root });
        const request = optimized();
        const operations = Array.from({ length: 24 }, (_, i) => ({
            kind: "loadGlobal",
            dest: i,
            index: i + 1,
        }));
        const bytes = new Uint8Array([0, 128, 255]);
        const sparse = new Array(2);
        sparse[1] = undefined;
        Object.defineProperty(sparse, "extra", { value: -0, enumerable: true });
        const graph = {
            operations,
            alias: operations[0],
            reversed: { index: 1, dest: 0, kind: "loadGlobal" },
            ["__proto__"]: { value: 1n },
            bytes,
            view: bytes.subarray(1),
            sparse,
            cycle: new Map<object, object>(),
        };
        graph.cycle.set(operations[0]!, graph);
        const original = encodeStageValue(graph);
        assert.equal(store.set(request, graph), true);
        const data = readFileSync(store.entryPath(request));
        const { payload } = JSON.parse(data.toString());
        assert.ok(Buffer.byteLength(payload) < Buffer.byteLength(original));
        const { version, layouts, nodes } = JSON.parse(payload);
        assert.equal(version, 4);
        assert.ok(
            nodes.some(
                ([tag, value]: unknown[]) =>
                    tag === "buffer-base64" && value === "AID/",
            ),
        );
        assert.equal(
            layouts.filter((names: string[]) => names[0] === "kind").length,
            1,
        );
        graph.operations[0]!.index = 42;
        bytes.fill(1);
        const found = store.get(request, (v): v is typeof graph => !!v);
        assert.equal(found.status, "hit");
        assert.equal(encodeStageValue(found.value), original);
        assert.equal(found.value.alias, found.value.operations[0]);
        assert.equal(found.value.cycle.get(found.value.alias!), found.value);
        assert.equal(found.value.view.buffer, found.value.bytes.buffer);
        assert.equal(Object.getPrototypeOf(found.value), Object.prototype);
        assert.equal(0 in found.value.sparse, false);
        assert.equal(
            store.statistics().optimization.bytesRead.cache,
            data.length,
        );
        assert.equal(store.cleanup({ maxBytes: 0 }).bytesRemoved, data.length);
    } finally {
        temp.remove();
    }
});

test("packed buffers retain byte offsets and read legacy compact entries", () => {
    const legacy = {
        version: 3,
        layouts: [],
        root: ["ref", 0],
        nodes: [
            [
                "list",
                [
                    ["ref", 1],
                    ["ref", 2],
                ],
            ],
            ["uint8", ["ref", 3], 1, 2],
            ["uint8", ["ref", 3], 2, 2],
            ["buffer", [1, 2, 3, 4]],
        ],
    };
    const original = decodeStageValue(JSON.stringify(legacy)) as Uint8Array[];
    const [first, second] = decodeStageValue(
        encodeStageValue(original, "compact"),
    ) as Uint8Array[];
    assert.ok(first && second);
    assert.deepEqual([...first], [2, 3]);
    assert.deepEqual([...second], [3, 4]);
    assert.equal(first.buffer, second.buffer);
    assert.equal(first.byteOffset, 1);
    assert.equal(second.byteOffset, 2);
    for (const [version, value] of [
        [3, "AQIDBA=="],
        [4, "A*IDBA=="],
        [4, "AR=="],
        [4, "AQI"],
    ]) {
        const graph = {
            ...legacy,
            version,
            nodes: [...legacy.nodes.slice(0, 3), ["buffer-base64", value]],
        };
        assert.throws(() => decodeStageValue(JSON.stringify(graph)));
    }
});

test("compact payloads reject malformed layouts, lists and byte-view properties", () => {
    const record = ["record", 0, [1]],
        fields = [["x"]];
    for (const [layouts, node] of [
        [[], record],
        [fields, ["record", -1, [1]]],
        [[["x", "x"]], ["record", 0, [1, 2]]],
        [[[1]], record],
        [[["x", "y"]], record],
        [fields, ["record", 0, [["ref", 1]]]],
        [[], ["list", 1]],
        [[], ["list", [], []]],
        [[], ["list", [["number", "NaN"]]]],
    ]) {
        const graph = { version: 3, layouts, root: ["ref", 0], nodes: [node] };
        assert.throws(() => decodeStageValue(JSON.stringify(graph)));
    }
    for (const key of ["custom", "length", Symbol("extra")]) {
        const bytes = Object.defineProperty(new Uint8Array(2), key, {
            value: 3,
        });
        assert.throws(() => encodeStageValue(bytes, "compact"));
    }
    const accessor = Object.defineProperty([], 0, {
        enumerable: true,
        get: () => 1,
    });
    assert.throws(() => encodeStageValue(accessor, "compact"));
});

test("codec rejects unsupported values and malformed graph structures", () => {
    for (const value of [
        () => 1,
        Symbol("x"),
        new Date(),
        new (class Binding {})(),
        {
            get x() {
                throw new Error("must not run");
            },
        },
        Object.defineProperty({}, "x", { value: 1 }),
        { [Symbol("x")]: 1 },
    ]) {
        assert.throws(() => encodeStageValue(value));
    }
    const graphs = [
        "not-json",
        { version: 99, root: 1, nodes: [] },
        { version: 1, root: ["ref", 1], nodes: [] },
        { version: 1, root: ["ref", 0], nodes: [["list", []]] },
        { version: 2, root: ["ref", 0], nodes: [["record", 0, []]] },
        { version: 1, root: ["bigint", "01"], nodes: [] },
        { version: 1, root: ["number", "other"], nodes: [] },
        { version: 1, root: ["number", "NaN"], nodes: [] },
        { version: 1, root: ["nan", "7ff8000000000000"], nodes: [] },
        { version: 2, root: ["nan", "7ff80000000000000"], nodes: [] },
        { version: 2, root: ["nan", "7ff800000000000z"], nodes: [] },
        { version: 2, root: ["nan", "7ff0000000000000"], nodes: [] },
        { version: 2, root: ["nan", "3ff0000000000000"], nodes: [] },
        {
            version: 1,
            root: ["ref", 0],
            nodes: [
                [
                    "object",
                    [
                        ["x", 1],
                        ["x", 2],
                    ],
                ],
            ],
        },
        { version: 1, root: ["ref", 0], nodes: [["array", 0, [["0", 1]]]] },
        {
            version: 1,
            root: ["ref", 0],
            nodes: [
                [
                    "map",
                    [
                        [1, 2],
                        [1, 3],
                    ],
                ],
            ],
        },
        { version: 1, root: ["ref", 0], nodes: [["set", [1, 1]]] },
        {
            version: 1,
            root: ["ref", 0],
            nodes: [
                ["uint8", ["ref", 1], 0, 2],
                ["buffer", [1]],
            ],
        },
        { version: 1, root: ["ref", 0], nodes: [["buffer", [256]]] },
        { version: 1, root: 1, nodes: [["class", []]] },
    ];
    for (const graph of graphs)
        assert.throws(() =>
            decodeStageValue(
                typeof graph === "string" ? graph : JSON.stringify(graph),
            ),
        );
});

test("keys are canonical and isolate stage schemas and effective assumptions", () => {
    const a = optimized(),
        b = optimized();
    b.inputs.assumptions = { inline: true, wholeProgram: "graph-a" };
    assert.equal(stageCacheKey(a), stageCacheKey(b));
    b.dependencies.entries = [
        ...a.dependencies.entries,
        { kind: "package", identity: "/package.json", hash: null },
    ];
    const c = {
        ...b,
        dependencies: {
            version: 1 as const,
            entries: [...b.dependencies.entries].reverse(),
        },
    };
    assert.equal(stageCacheKey(b), stageCacheKey(c));
    assert.notEqual(stageCacheKey(a), stageCacheKey(b));
    const parsingKey = stageCacheKey(parsing());
    for (const [field, value, reason] of [
        ["target", "win32-x64", "target-changed"],
        ["runtimeABI", "abi-2", "runtime-abi-changed"],
        ["flags", { debug: true }, "flags-changed"],
        ["assumptions", { wholeProgram: "graph-b" }, "assumptions-changed"],
        ["profileIdentity", "effective-profile-2", "profile-changed"],
    ] as const) {
        const changed = { ...a, inputs: { ...a.inputs, [field]: value } };
        assert.notEqual(stageCacheKey(a), stageCacheKey(changed));
        assert.deepEqual(stageInvalidations(a, changed), [reason]);
        assert.equal(stageCacheKey(parsing()), parsingKey);
    }
    assert.deepEqual(stageInvalidations(parsing(), parsing("changed")), [
        "source-changed",
    ]);
    assert.deepEqual(
        stageInvalidations(a, {
            ...a,
            compiler: { ...compiler, build: "new" },
        }),
        ["compiler-changed"],
    );
    assert.deepEqual(stageInvalidations(a, b), ["dependencies-changed"]);
    const resolution: StageRequest<"resolution"> = {
        stage: "resolution",
        compiler,
        inputs: {
            requester: "/a.js",
            specifier: "pkg",
            conditions: ["import"],
            flags: {},
        },
        dependencies: {
            version: 1,
            entries: [
                { kind: "package", identity: "/package.json", hash: "old" },
            ],
        },
    };
    assert.deepEqual(
        stageInvalidations(resolution, {
            ...resolution,
            inputs: { ...resolution.inputs, conditions: ["require"] },
        }),
        ["resolution-changed"],
    );
    assert.throws(() =>
        stageDescriptor({
            ...parsing(),
            inputs: { ...parsing().inputs, profileIdentity: "wrong-stage" },
        } as StageRequest),
    );
    const sparse = new Array(1);
    Object.defineProperty(sparse, "extra", { value: 1, enumerable: true });
    assert.throws(() =>
        stageCacheKey({ ...a, inputs: { ...a.inputs, flags: { sparse } } }),
    );
    assert.throws(() =>
        stageDescriptor({
            ...a,
            dependencies: {
                version: 1,
                entries: [...a.dependencies.entries, ...a.dependencies.entries],
            },
        }),
    );
    assert.notEqual(
        stageCacheKey({ ...a, inputs: { ...a.inputs, flags: { x: -0 } } }),
        stageCacheKey({
            ...a,
            inputs: { ...a.inputs, flags: { x: "number:-0" } },
        }),
    );
});

test("all stage namespaces store independent versioned entries", () => {
    const temp = temporary();
    try {
        const cache = fileStageCache({ directory: temp.root });
        const common = {
            compiler,
            dependencies: { version: 1 as const, entries: [] },
        };
        const machine = {
            target: "linux-x64",
            runtimeABI: "abi-1",
            flags: {},
            assumptions: {},
        };
        const requests: StageRequest[] = [
            { ...common, stage: "runtime-base", inputs: machine },
            parsing(),
            {
                ...common,
                stage: "resolution",
                inputs: {
                    requester: "/a.js",
                    specifier: "pkg",
                    conditions: ["import"],
                    flags: {},
                },
            },
            {
                ...common,
                stage: "binding",
                inputs: {
                    parsingKey: "parsed",
                    resolutionKey: "resolved",
                    flags: {},
                },
            },
            {
                ...common,
                stage: "lowering",
                inputs: { bindingKey: "bound", flags: {} },
            },
            optimized(),
            {
                ...common,
                stage: "emitted-fragments",
                inputs: { ...machine, optimizationKey: "optimized" },
            },
        ];
        for (const request of requests) {
            assert.equal(cache.set(request, request.stage), true);
            const result = cache.get(
                request,
                (v): v is string => typeof v === "string",
            );
            assert.equal(result.status, "hit");
            assert.equal(result.value, request.stage);
            assert.equal(cache.statistics()[request.stage].hits, 1);
        }
        assert.deepEqual(
            readdirSync(temp.root).sort(),
            Object.keys(stageSchemas).sort(),
        );
        assert.equal(
            new Set(requests.map(stageCacheKey)).size,
            requests.length,
        );
    } finally {
        temp.remove();
    }
});

test("a disk operation derives its path and descriptor from one key calculation", () => {
    const temp = temporary();
    try {
        let reads = 0;
        const cache = fileStageCache({ directory: temp.root });
        const request = {
            ...parsing(),
            compiler: new Proxy(compiler, {
                get(target, key) {
                    if (key === "build") reads++;
                    return Reflect.get(target, key);
                },
            }),
        };
        const key = stageCacheKey(request);
        const once = reads;
        assert.ok(once > 0);
        reads = 0;
        assert.equal(cache.set(request, 42), true);
        assert.equal(reads, once);
        reads = 0;
        assert.deepEqual(cache.get(request, isNumber), {
            status: "hit",
            key,
            value: 42,
        });
        assert.equal(reads, once);
    } finally {
        temp.remove();
    }
});

test("the disk store reports hits, invalidations and actual reads", () => {
    const temp = temporary();
    try {
        const cache = fileStageCache({ directory: temp.root }),
            request = parsing();
        assert.equal(cache.get(request, isNumber).status, "miss");
        assert.equal(cache.set(request, 42), true);
        assert.equal(
            cache.set(request, 99),
            false,
            "published entries are immutable",
        );
        assert.deepEqual(cache.get(request, isNumber), {
            status: "hit",
            key: stageCacheKey(request),
            value: 42,
        });
        const length = readFileSync(cache.entryPath(request)).length;
        cache.recordRead("parsing", "source", 10);
        cache.recordRead("parsing", "metadata", 3);
        const edited = parsing("edit");
        assert.equal(cache.get(edited, isNumber, request).status, "miss");
        const stats = cache.statistics();
        assert.deepEqual(stats.parsing, {
            hits: 1,
            misses: 2,
            bypasses: 0,
            reasons: { missing: 2, "source-changed": 1 },
            bytesRead: { source: 10, metadata: 3, cache: length },
        });
        stats.parsing.bytesRead.cache = 0;
        stats.parsing.reasons.missing = 0;
        assert.equal(cache.statistics().parsing.bytesRead.cache, length);
        assert.equal(cache.statistics().parsing.reasons.missing, 2);
        assert.deepEqual(
            Object.keys(stats).sort(),
            Object.keys(stageSchemas).sort(),
        );
        assert.equal(stats["runtime-base"].hits, 0);
        assert.equal(cache.set(edited, undefined), true);
        assert.equal(
            cache.get(edited, anything).status,
            "hit",
            "undefined is a cached value",
        );
        assert.equal(
            cache.get(request, (v): v is string => typeof v === "string")
                .status,
            "miss",
        );
        assert.equal(cache.statistics().parsing.reasons["payload-invalid"], 1);
        assert.throws(() => cache.recordRead("binding", "metadata", -1));
    } finally {
        temp.remove();
    }
});

test("corrupt, truncated, foreign and incompatible entries are discarded and repairable", () => {
    const temp = temporary();
    try {
        const cache = fileStageCache({ directory: temp.root }),
            request = parsing();
        cache.set(request, new Map([["x", 1n]]));
        const path = cache.entryPath(request),
            original = readFileSync(path, "utf8"),
            length = Buffer.byteLength(original);
        const variants: [string, string][] = [
            ["garbage", "corrupt"],
            [original.slice(0, -5), "corrupt"],
            [
                JSON.stringify({ ...JSON.parse(original), storage: 99 }),
                "incompatible",
            ],
            [
                JSON.stringify({ ...JSON.parse(original), schema: 99 }),
                "incompatible",
            ],
            [
                JSON.stringify({
                    ...JSON.parse(original),
                    descriptor: "wrong key",
                }),
                "incompatible",
            ],
            [
                JSON.stringify({ ...JSON.parse(original), payload: "changed" }),
                "corrupt",
            ],
            [
                JSON.stringify({
                    ...JSON.parse(original),
                    payload: '{"version":1,"root":["ref",99],"nodes":[]}',
                    digest: sourceContentHash(
                        '{"version":1,"root":["ref",99],"nodes":[]}',
                    ),
                }),
                "corrupt",
            ],
        ];
        for (const [bytes, reason] of variants) {
            writeFileSync(path, bytes);
            const result = cache.get(request, anything);
            assert.equal(result.status, "miss");
            assert.equal(result.reason, reason);
            assert.equal(existsSync(path), false);
            assert.equal(cache.set(request, new Map([["x", 1n]])), true);
            assert.equal(cache.get(request, anything).status, "hit");
        }
        assert.ok(cache.statistics().parsing.bytesRead.cache >= length);
        assert.equal(
            fileStageCache({ directory: temp.root, maxEntryBytes: 10 }).get(
                request,
                anything,
            ).status,
            "miss",
        );
        assert.equal(
            fileStageCache({ directory: temp.root, maxEntryBytes: 10 }).set(
                parsing("large"),
                "too big",
            ),
            false,
        );
    } finally {
        temp.remove();
    }
});

test("disabled and inaccessible storage never prevents compilation work", () => {
    const temp = temporary();
    try {
        const blocker = join(temp.root, "file");
        writeFileSync(blocker, "not a directory");
        const inaccessible = fileStageCache({
            directory: join(blocker, "store"),
        });
        assert.equal(inaccessible.set(parsing(), 1), false);
        const result = inaccessible.get(parsing(), isNumber);
        assert.equal(result.status, "miss");
        assert.ok(
            result.reason === "inaccessible" || result.reason === "missing",
        );
        assert.doesNotThrow(() => inaccessible.cleanup());
        const disabled = fileStageCache({
            directory: join(temp.root, "disabled"),
            enabled: false,
        });
        assert.equal(disabled.set(parsing(), 1), false);
        assert.equal(disabled.get(parsing(), isNumber).status, "bypass");
        assert.equal(disabled.statistics().parsing.bypasses, 1);
        assert.equal(disabled.statistics().parsing.bytesRead.cache, 0);
        assert.equal(existsSync(join(temp.root, "disabled")), false);
        const old = process.env.NONA_CACHE;
        try {
            process.env.NONA_CACHE = "0";
            assert.equal(
                fileStageCache({ directory: temp.root }).get(
                    parsing(),
                    anything,
                ).status,
                "bypass",
            );
        } finally {
            if (old === undefined) delete process.env.NONA_CACHE;
            else process.env.NONA_CACHE = old;
        }
    } finally {
        temp.remove();
    }
});

test("interrupted temporary writes are invisible; bounded cleanup preserves active writes and unrelated files", () => {
    const temp = temporary();
    try {
        const cache = fileStageCache({ directory: temp.root }),
            request = parsing(),
            directory = join(temp.root, "parsing");
        mkdirSync(directory);
        const active = join(
            directory,
            stageCacheKey(request) + "." + randomUUID() + ".tmp",
        );
        const stale = join(
            directory,
            stageCacheKey(request) + "." + randomUUID() + ".tmp",
        );
        mkdirSync(active);
        mkdirSync(stale);
        writeFileSync(join(active, "entry.json"), "partial");
        writeFileSync(join(stale, "entry.json"), "partial");
        utimesSync(stale, 1, 1);
        writeFileSync(join(directory, "unrelated"), "keep");
        assert.equal(cache.get(request, anything).status, "miss");
        assert.equal(cache.set(request, 42), true);
        const held = openSync(cache.entryPath(request), "r");
        try {
            const result = cache.cleanup({
                maxBytes: 0,
                maxScanned: 10,
                maxRemoved: 1,
            });
            assert.equal(result.removed, 1);
            assert.ok(result.scanned <= 10);
            assert.equal(existsSync(stale), false);
            assert.equal(existsSync(active), true);
            const current = cache.get(request, isNumber);
            assert.ok(current.status === "hit" || current.status === "miss");
        } finally {
            closeSync(held);
        }
        for (let i = 0; i < 3; i++)
            cache.cleanup({ maxBytes: 0, maxScanned: 10, maxRemoved: 1 });
        assert.equal(existsSync(cache.entryPath(request)), false);
        assert.equal(existsSync(active), true);
        assert.equal(existsSync(join(directory, "unrelated")), true);
        assert.equal(cache.cleanup({ maxScanned: 0 }).scanned, 0);
        assert.equal(cache.cleanup({ maxScanned: 0 }).incomplete, true);
        assert.equal(cache.set(request, 42), true);
        assert.equal(cache.get(request, isNumber).status, "hit");
    } finally {
        temp.remove();
    }
});

async function childPair(root: string, cleanup: boolean) {
    const script = join(root, "child.mjs");
    writeFileSync(
        script,
        `
import assert from 'node:assert/strict';
import {fileStageCache} from ${JSON.stringify(new URL("../src/incremental-cache-store.js", import.meta.url).href)};
const request=${JSON.stringify(parsing())};
const cache=fileStageCache({directory:process.argv[2],enabled:true});
process.send('ready');
process.on('message', message=>{
  if(message!=='go')return;
  for(let i=0;i<24;i++){
    cache.set(request,{n:42,alias:new Map([["x", 1n]])});
    const result=cache.get(request,v=>v?.n===42&&v.alias instanceof Map&&v.alias.get('x')===1n);
    assert.ok(result.status==='hit'||(${cleanup}&&result.status==='miss'&&['missing','inaccessible'].includes(result.reason)));
    if(${cleanup})cache.cleanup({maxBytes:0,maxRemoved:1,maxScanned:4});
  }
  process.disconnect();
});`,
    );
    const children: ChildProcess[] = [],
        exits: Promise<unknown>[] = [],
        errors: string[] = [];
    const timeout = setTimeout(() => {
        for (const child of children) if (child.exitCode === null) child.kill();
    }, 10_000);
    try {
        for (let i = 0; i < 2; i++) {
            const child = spawn(
                process.execPath,
                [script, join(root, "shared")],
                { stdio: ["ignore", "ignore", "pipe", "ipc"] },
            );
            children.push(child);
            child.stderr!.on("data", (chunk) => errors.push(String(chunk)));
            const exit = once(child, "exit");
            exit.catch(() => {});
            exits.push(exit);
            // Start each small child serially, then overlap only the shared-store exercise.
            await Promise.race([
                once(child, "message"),
                exit.then(() => {
                    throw new Error(
                        "Child exited before readiness: " + errors.join(""),
                    );
                }),
            ]);
        }
        for (const child of children) child.send("go");
        for (const exit of await Promise.all(exits))
            assert.equal((exit as unknown[])[0], 0, errors.join(""));
    } finally {
        clearTimeout(timeout);
        for (const child of children)
            if (child.exitCode === null && child.signalCode === null)
                child.kill();
        await Promise.allSettled(exits);
    }
}

test(
    "concurrent child publishers retain one complete immutable entry",
    { timeout: 20_000 },
    async () => {
        const temp = temporary();
        try {
            await childPair(temp.root, false);
            const cache = fileStageCache({
                directory: join(temp.root, "shared"),
            });
            assert.equal(cache.get(parsing(), anything).status, "hit");
            assert.equal(
                readdirSync(join(temp.root, "shared", "parsing")).filter(
                    (name) => name.endsWith(".tmp"),
                ).length,
                0,
            );
        } finally {
            temp.remove();
        }
    },
);

test(
    "cleanup racing child readers and writers yields only complete hits or misses",
    { timeout: 20_000 },
    async () => {
        const temp = temporary();
        try {
            await childPair(temp.root, true);
            const cache = fileStageCache({
                directory: join(temp.root, "shared"),
            });
            cache.set(parsing(), 123);
            const result = cache.get(parsing(), anything);
            assert.equal(result.status, "hit");
            assert.equal(cache.statistics().parsing.reasons.corrupt, undefined);
        } finally {
            temp.remove();
        }
    },
);
