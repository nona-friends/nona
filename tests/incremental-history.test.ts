import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    statSync,
    utimesSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { buildStageCache } from "../src/incremental-cache-history.js";
import type { StageRequest } from "../src/incremental-cache.js";

function fixture(run: (root: string) => void) {
    mkdirSync("work", { recursive: true });
    const root = mkdtempSync(resolve("work", "incremental-history-"));
    try {
        run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}
const compiler = { version: "test", build: "one" };
const optimized = (): StageRequest<"optimization"> => ({
    stage: "optimization",
    compiler,
    inputs: {
        loweringKey: "lowered",
        target: "linux-x64",
        runtimeABI: "abi",
        flags: { unit: "fn", inline: true },
        assumptions: { closed: true },
        profileIdentity: null,
    },
    dependencies: {
        version: 1,
        entries: [{ kind: "transitive", identity: "leaf", hash: "old" }],
    },
});
const child = `import {buildStageCache} from ${JSON.stringify(new URL("../src/incremental-cache-history.js", import.meta.url).href)};
const config=JSON.parse(process.argv[1]);
const store=buildStageCache('app',{directory:config.root});
store.get(config.request,x=>typeof x==='number');store.set(config.request,1);store.flushHistory();
console.log(JSON.stringify({stats:store.statistics()[config.request.stage],bytes:store.evidenceBytesRead}));`;
function lookup(root: string, request: StageRequest) {
    const result = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", child, JSON.stringify({ root, request })],
        { windowsHide: true, encoding: "utf8", timeout: 30_000 },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
}

test("previous-build evidence explains compiler, dependency, target, ABI, flag, assumption and profile misses across processes", () =>
    fixture((root) => {
        const first = optimized();
        lookup(root, first);
        const next = optimized();
        next.compiler = { ...compiler, build: "two" };
        next.inputs = {
            ...next.inputs,
            target: "win32-x64",
            runtimeABI: "new-abi",
            flags: { unit: "fn", inline: false },
            assumptions: { closed: false },
            profileIdentity: "profile",
        };
        next.dependencies = {
            version: 1,
            entries: [{ kind: "transitive", identity: "leaf", hash: "new" }],
        };
        const result = lookup(root, next);
        assert.ok(result.bytes > 0);
        assert.equal(result.stats.misses, 1);
        for (const reason of [
            "compiler-changed",
            "dependencies-changed",
            "target-changed",
            "runtime-abi-changed",
            "flags-changed",
            "assumptions-changed",
            "profile-changed",
        ])
            assert.equal(result.stats.reasons[reason], 1, reason);
        assert.equal(lookup(root, next).stats.hits, 1);
    }));

test("previous parsing and resolution receipts distinguish source and ordered-condition changes", () =>
    fixture((root) => {
        const request: StageRequest<"parsing"> = {
            stage: "parsing",
            compiler,
            inputs: { sourceHash: "old", language: "module", flags: {} },
            dependencies: { version: 1, entries: [] },
        };
        lookup(root, request);
        request.inputs.sourceHash = "new";
        assert.equal(lookup(root, request).stats.reasons["source-changed"], 1);
        const resolution: StageRequest<"resolution"> = {
            stage: "resolution",
            compiler,
            inputs: {
                requester: "/app.mjs",
                specifier: "package",
                conditions: ["a", "b"],
                flags: { kind: "import" },
            },
            dependencies: { version: 1, entries: [] },
        };
        lookup(root, resolution);
        resolution.inputs.conditions = ["b", "a"];
        assert.equal(
            lookup(root, resolution).stats.reasons["resolution-changed"],
            1,
        );
    }));

test("identical builds leave history untouched while changed or broken history is replaced", () =>
    fixture((root) => {
        function build(version: string) {
            const store = buildStageCache("app", { directory: root });
            const request = {
                ...optimized(),
                compiler: { ...compiler, version },
            };
            store.get(
                request,
                (v: unknown): v is number => typeof v === "number",
            );
            store.flushHistory();
        }
        build("one");
        const dir = join(root, "parsing");
        const path = join(dir, readdirSync(dir)[0]!, "entry.json");
        utimesSync(path, 1600000000, 1600000000);
        const prior = statSync(path).mtimeMs;
        build("one");
        assert.equal(statSync(path).mtimeMs, prior);
        build("two");
        const content = readFileSync(path, "utf8");
        assert.equal(
            JSON.parse(content).requests[0].request.compiler.version,
            "two",
        );
        writeFileSync(path, "bad");
        build("two");
        assert.equal(readFileSync(path, "utf8"), content);
    }));

test("diagnostic history is bounded, cleanup-managed, optional and never required for a hit", () =>
    fixture((root) => {
        const request = optimized(),
            valid = (v: unknown): v is number => typeof v === "number";
        const store = buildStageCache("app", { directory: root });
        for (let i = 0; i < 4100; i++) store.get(request, valid);
        store.set(request, 1);
        store.flushHistory();
        const directory = join(root, "parsing");
        const histories = readdirSync(directory);
        assert.equal(histories.length, 1);
        writeFileSync(
            join(directory, histories[0]!, "entry.json"),
            "broken history",
        );
        const next = buildStageCache("app", { directory: root });
        assert.equal(next.get(request, valid).status, "hit");
        const cleaned = next.cleanup({
            maxAgeMs: 0,
            maxBytes: 0,
            maxScanned: 1,
            maxRemoved: 1,
        });
        assert.ok(cleaned.scanned <= 1 && cleaned.removed <= 1);
        const disabledRoot = join(root, "disabled"),
            disabled = buildStageCache("app", {
                directory: disabledRoot,
                enabled: false,
            });
        disabled.get(request, valid);
        disabled.flushHistory();
        assert.ok(!readdirSync(root).includes("disabled"));
    }));
