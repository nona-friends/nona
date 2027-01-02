import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    chmodSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseImages, type BaseImage } from "../src/backend/x64/base-image.js";
import {
    compile,
    compileToIR,
    hostTarget,
    loweringOptions,
    type CompileOptions,
} from "../src/compiler.js";
import { decodeProfile } from "../src/profile-reader.js";
import { nativeBuildId, type NativeProfileMap } from "../src/ir/profile.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";
import { runOracle } from "./helpers/oracle.js";

const base = { fileName: "private-path.js", target: hostTarget };
function build(source: string, options: Partial<CompileOptions>) {
    const result = compile(source, { ...base, ...options });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    return result;
}
function temporary(t: import("node:test").TestContext) {
    const dir = mkdtempSync(join(tmpdir(), "nona-profile-"));
    t.after(() => removeTemporaryDirectory(dir));
    return dir;
}
function run(directory: string, image: Uint8Array) {
    const path = join(
        directory,
        process.platform === "win32" ? "test.exe" : "test",
    );
    writeFileSync(path, image);
    chmodSync(path, 0o755);
    const { status, stdout, stderr, error } = spawnSync(path, [], {
        encoding: "utf8",
        timeout: 60000,
        windowsHide: true,
    });
    assert.equal(error, undefined);
    return { status, stdout, stderr };
}
const files = (dir: string) =>
    readdirSync(dir).filter((f) => f.startsWith("profile-"));

// Inspect the native wire format directly, independently of any report tool.
function read(directory: string) {
    const names = files(directory);
    assert.equal(names.length, 1);
    assert.match(names[0]!, /^profile-\d+-\d+\.bin$/);
    const bytes = readFileSync(join(directory, names[0]!));
    assert.equal(bytes.toString("ascii", 0, 8), "NONAPRF1");
    const start = 16 + bytes.readUInt32LE(8),
        capacity = bytes.readUInt32LE(12);
    assert.equal(bytes.length, start + 16 + 16 * capacity);
    const json = bytes.toString("utf8", 16, start);
    assert.doesNotMatch(json, /private-path|nona-profile|[\\/]/);
    const map = JSON.parse(json) as NativeProfileMap;
    assert.match(map.buildId, /^[a-f0-9]{64}$/);
    const rows = [];
    for (let offset = start + 16; offset < bytes.length; offset += 16) {
        const count = Number(bytes.readBigUInt64LE(offset + 8));
        if (!count) {
            assert.equal(bytes.readBigUInt64LE(offset), 0n);
            continue;
        }
        const site = map.sites[bytes.readUInt32LE(offset + 4) - 1]!;
        assert.ok(site);
        rows.push({ site, target: bytes.readUInt32LE(offset), count });
    }
    rows.sort((a, b) => a.site.id - b.site.id || a.target - b.target);
    return {
        map,
        rows,
        capacity,
        dropped: bytes.readBigUInt64LE(start),
        overflow: bytes.readBigUInt64LE(start + 8),
    };
}
function check(directory: string, source: string, gcStress = false) {
    const result = build(source, { profile: { directory }, gcStress });
    const oracle = runOracle(source);
    assert.deepEqual(run(directory, result.image), {
        status: 0,
        stdout: oracle.stdout,
        stderr: oracle.stderr,
    });
    const { map, rows, dropped, overflow } = read(directory);
    assert.equal(dropped, 0n);
    assert.equal(overflow, 0n);
    const plan = compileToIR(
        source,
        base.fileName,
        undefined,
        hostTarget,
        loweringOptions({ profile: { directory } }),
    ).profile!;
    assert.equal(map.buildId, result.profileBuildId);
    assert.deepEqual(map, {
        ...plan,
        nativeTargets: map.nativeTargets,
        buildId: nativeBuildId(plan.buildId, map.nativeTargets),
    });
    return rows.map((r) => ({
        ...r,
        text: source.slice(r.site.start, r.site.end),
        kind: r.site.kind,
    }));
}

test("a threaded typed loop counts only the ordinary array as a guard miss", (t) => {
    const loop = "for(;;){if(i<a.length){s+=a[i];i++}else break}";
    const source =
        "function sum(a){let s=0,i=0;" +
        loop +
        "return s} console.log(sum([1,2,3]), sum(new Uint8Array([1,2,3])))";
    const rows = check(temporary(t), source, true);
    const misses = rows.filter((r) => r.kind === "fallback" && r.text === loop);
    assert.deepEqual(
        misses.map(({ site, count }) => [
            site.inline.map((frame) => source.slice(frame.start, frame.end)),
            count,
        ]),
        [[["sum([1,2,3])"], 1]],
    );
    assert.deepEqual(
        rows
            .filter((r) => r.kind === "backedge" && r.text === loop)
            .map((r) => r.count),
        [3, 3],
    );
});

test("rotated loops count returns to the body separately for each inline caller", (t) => {
    const source = "function f(n){while(n)n--;} f(4); f(5);";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            text,
            site.inline.map((frame) => source.slice(frame.start, frame.end)),
            count,
        ]),
        [
            ["while(n)n--;", ["f(4)"], 3],
            ["while(n)n--;", ["f(5)"], 4],
        ],
    );
});

test("rotating an inlined loop after threading its header preserves both callers", (t) => {
    const loop = "for(;;){if(n)n--;else break;}";
    const source = "function f(n){" + loop + "} f(4); f(5);";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            site.script,
            text,
            site.inline.map(({ script, start, end, target }) => [
                script,
                source.slice(start, end),
                target,
            ]),
            count,
        ]),
        [
            [0, loop, [[0, "f(4)", 1]], 3],
            [0, loop, [[0, "f(5)", 1]], 4],
        ],
    );
});

test("rotating a shared inline test counts the inner and outer latches separately", (t) => {
    const inner = "for(;;){if(n)n--;else break;}";
    const outer = "do{" + inner + "n=m--;}while(m);";
    const source = "function f(n,m){" + outer + "} f(0,3);";
    const rows = check(temporary(t), source, true)
        .filter((r) => r.kind === "backedge")
        .sort((a, b) => a.site.start - b.site.start);
    const inline = [{ script: 0, start: 66, end: 72, target: 1 }];
    // The first test skips the inner body. The two outer returns start
    // countdowns from 3 and 2, each decrement returning to the shared test.
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            site.owner,
            site.script,
            text,
            site.inline,
            count,
        ]),
        [
            [0, 0, outer, inline, 2],
            [0, 0, inner, inline, 5],
        ],
    );
});

test("an inlined outer self-loop counts separately from the rotated inner test", (t) => {
    const inner = "while(n){if(--n)continue outer;n=m--;}";
    const outer = "for(;;){" + inner + "break;}";
    const call = "f(3,1)";
    const source = "function f(n,m){outer:" + outer + "} " + call + ";";
    const rows = check(temporary(t), source, true)
        .filter((r) => r.kind === "backedge")
        .sort((a, b) => a.site.start - b.site.start);
    const start = source.indexOf(call);
    const inline = [{ script: 0, start, end: start + call.length, target: 1 }];
    // --n takes the outer continue at 2 and 1. Only the first assignment
    // (n = 1) passes the remaining while test and returns to --n.
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            site.owner,
            site.script,
            text,
            site.inline,
            count,
        ]),
        [
            [0, 0, outer, inline, 2],
            [0, 0, inner, inline, 1],
        ],
    );
    assert.notEqual(rows[0]!.site.id, rows[1]!.site.id);
});

test("a shared backedge counts both decrement paths once per return for each caller", (t) => {
    const outer = `for (;;) {
        for (;;) {
            if (n) {
                if (n & 1) {
                    n--;
                    continue outer;
                }
                n--;
            } else break;
        }
        break;
    }`;
    checkSharedBackedge(temporary(t), outer);
});

test("both branch orders count returns on one shared backedge per inline caller", (t) => {
    for (const branch of [
        "if ((n & 1) === 0) continue outer; else continue;",
        "if (n & 1) continue; else continue outer;",
    ]) {
        const outer = `for (;;) {
            for (;;) {
                if (n) {
                    n--;
                    ${branch}
                } else break;
            }
            break;
        }`;
        checkSharedBackedge(temporary(t), outer);
    }
});

function checkSharedBackedge(directory: string, outer: string) {
    const source = `function f(n) {
    outer: ${outer}
}
f(3);
f(4);`;
    const rows = check(directory, source, true).filter(
        (r) => r.kind === "backedge",
    );
    // Initial entry skips the test. Both paths return through its
    // single truthy edge until n reaches zero.
    assert.deepEqual(
        rows.map(({ site, text, count }) => [
            site.owner,
            site.script,
            text,
            site.inline.map(({ script, start, end, target }) => [
                script,
                source.slice(start, end),
                target,
            ]),
            count,
        ]),
        [
            [0, 0, outer, [[0, "f(3)", 1]], 2],
            [0, 0, outer, [[0, "f(4)", 1]], 3],
        ],
        outer,
    );
}

test("both sides of a rotated inline disjunction count returns to the same loop", (t) => {
    const loop = "while(n||m){n>>=1;m>>=1}";
    const source = "function f(n,m){" + loop + "} f(7,8)";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    // After the initial entry, n is truthy twice, then only m is truthy.
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            text,
            site.inline.map((frame) => source.slice(frame.start, frame.end)),
            count,
        ]),
        [
            [loop, ["f(7,8)"], 2],
            [loop, ["f(7,8)"], 1],
        ],
    );
});

test("inlined spread backedges count elements separately for each caller", (t) => {
    const source = "function f(a){return [...a]} f([1]); f([2,3]);";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            text,
            site.inline.map((frame) => source.slice(frame.start, frame.end)),
            count,
        ]),
        [
            ["...a", ["f([1])"], 1],
            ["...a", ["f([2,3])"], 2],
        ],
    );
});

test("skipping an empty inner loop counts only returns to the outer header", (t) => {
    const outer = "while(n--){while(x)x--}";
    const source = "function f(n,x){" + outer + "} f(3,0)";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map(({ text, site, count }) => [
            text,
            site.inline.map((frame) => source.slice(frame.start, frame.end)),
            count,
        ]),
        [[outer, ["f(3,0)"], 3]],
    );
});

test("labeled continues keep the outer origin when headers collapse", (t) => {
    const inner = "while(n--){if(n)continue outer;console.log(n)}";
    const outer = "for(;;){" + inner + "break}";
    const source = "let n=3; outer:" + outer;
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map((r) => [r.text, r.count]).sort(),
        [
            [outer, 2],
            [inner, 1],
        ].sort(),
    );
});

test("threaded nested loops count the correct latches in original and inlined code", (t) => {
    const inner = "while(n<0)n++;";
    const outer = "do {" + inner + " n--}while(n>0);";
    const source = "function f(n){" + outer + "} f(3); [f][0](-4);";
    const rows = check(temporary(t), source, true).filter(
        (r) => r.kind === "backedge",
    );
    assert.deepEqual(
        rows.map((r) => [r.text, r.site.inline.length, r.count]),
        [
            [outer, 1, 2],
            [inner, 0, 4],
        ],
    );
});

test("a realm-local Function shares its target ID and reports its own read cache", (t) => {
    const source = `
        var other = __nonaCreateRealm();
        var f = other.Function("o", "return o.x");
        console.log(f({x:41}));
    `;
    const oracle = runOracle(
        "globalThis.__nonaCreateRealm=()=>require('node:vm').runInNewContext('globalThis');" +
            source,
    );
    const collect = (capacity: number) => {
        const directory = temporary(t);
        const result = build(source, {
            realms: 1,
            gcStress: true,
            propertyCache: { diagnostics: true },
            profile: { directory, capacity },
        });
        assert.deepEqual(run(directory, result.image), {
            status: 0,
            stdout: oracle.stdout,
            stderr: oracle.stderr,
        });
        return decodeProfile(
            readFileSync(join(directory, files(directory)[0]!)),
            result.profileBuildId,
        );
    };
    const profile = collect(256);
    assert.ok(profile.complete);
    const call = profile.rows.find(
        ({ site }) =>
            site.kind === "call" &&
            site.script === 0 &&
            source.slice(site.start, site.end) === "f({x:41})",
    )!;
    const entry = profile.rows.find(
        ({ site }) => site.kind === "entry" && site.owner === call.target,
    );
    assert.equal(entry?.count, 1n);
    const reads = profile.reads!.filter(
        ({ site }) => site.owner === call.target,
    );
    assert.deepEqual(
        reads.map((r) => r.events.reads),
        [0n, 1n],
    );
    assert.equal(reads[0]!.site.id, reads[1]!.site.id);
    const bounded = collect(1);
    assert.equal(bounded.reads!.length, 1);
    assert.equal(bounded.omitted, profile.reads!.length - 1);
});

test("the pinned build ID distinguishes effective cache strategy and GC stress", (t) => {
    const source = "const o={x:1}; console.log(o.x)";
    const directory = temporary(t);
    const compileWith = (strategy?: 2 | 8 | "adaptive", gcStress = false) =>
        build(source, {
            propertyCache: { strategy, diagnostics: true },
            profile: { directory },
            gcStress,
        });
    const baseline = compileWith(2);
    assert.equal(run(directory, baseline.image).status, 0);
    const bytes = readFileSync(join(directory, files(directory)[0]!));
    const { map } = decodeProfile(bytes, baseline.profileBuildId);
    const reject = (id: string | undefined) => {
        assert.ok(id);
        assert.notEqual(id, map.buildId);
        assert.throws(() => decodeProfile(bytes, id), /mismatched build ID/);
    };
    reject(compileWith(8).profileBuildId);
    const stressed = compileWith(2, true).profileBuildId;
    if (process.env.NONA_GC_STRESS === "off")
        assert.equal(stressed, map.buildId);
    else reject(stressed);
    assert.equal(
        compileWith().profileBuildId,
        compileWith("adaptive").profileBuildId,
    );
});

test("register-loop policy separates base images and pinned profiles", (t) => {
    const source =
        "function hot(n){let x=0;for(let i=0;i<n;i++)x+=i;return x} console.log([hot][0](500))";
    const directory = temporary(t);
    const options = { ...base, profile: { directory } };
    baseImages.clear();
    const result = build(source, options);
    const [key] = baseImages.keys();
    assert.ok(key);
    assert.equal(run(directory, result.image).status, 0);
    const bytes = readFileSync(join(directory, files(directory)[0]!));
    const { map } = decodeProfile(bytes, result.profileBuildId);

    // The compiler reads NONA_REGISTER_LOOPS at module initialization.
    const script = `
        import { compile } from "${new URL("../src/compiler.js", import.meta.url)}";
        const cache = new Map();
        const result = compile(${JSON.stringify(source)}, {
            ...${JSON.stringify(options)}, baseCache: cache
        });
        if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
        console.log(JSON.stringify([result.profileBuildId, ...cache.keys()]));
    `;
    const other = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
            env: {
                ...process.env,
                NONA_REGISTER_LOOPS:
                    process.env.NONA_REGISTER_LOOPS === "off" ? "on" : "off",
            },
            encoding: "utf8",
            windowsHide: true,
            timeout: 60000,
        },
    );
    assert.equal(other.status, 0, other.error?.message ?? other.stderr);
    const [otherId, otherKey] = JSON.parse(other.stdout);
    assert.ok(otherId && otherKey);
    assert.notEqual(otherId, map.buildId);
    assert.notEqual(otherKey, key);
    assert.throws(() => decodeProfile(bytes, otherId), /mismatched build ID/);
});

test("the pinned build ID distinguishes optional float16 target tables", (t) => {
    const source = "console.log(Math.floor(1.5),Math.abs(-1))";
    const snapshots = [[], ["float16"]].map((link) => {
        const directory = temporary(t);
        const result = build(source, { link, profile: { directory } });
        assert.equal(run(directory, result.image).status, 0);
        const bytes = readFileSync(join(directory, files(directory)[0]!));
        const { map, rows } = decodeProfile(bytes, result.profileBuildId);
        assert.equal(result.profileBuildId, map.buildId);
        assert.ok(
            rows.some(
                (r) =>
                    r.site.kind === "call" &&
                    r.target >= 0x80000000 &&
                    r.target !== 0xffffffff,
            ),
        );
        return { map, bytes };
    });
    const a = snapshots[0]!,
        b = snapshots[1]!;
    assert.deepEqual(a.map.sites, b.map.sites);
    assert.notEqual(a.map.nativeTargets, b.map.nativeTargets);
    assert.throws(
        () => decodeProfile(b.bytes, a.map.buildId),
        /mismatched build ID/,
    );
});

test("two cloned callers keep distinct sites and the actual shared target under GC stress", (t) => {
    const source =
        "function add(n){return n+1} function wrap(f){return f(1)} console.log(wrap(add), wrap(add))";
    const rows = check(temporary(t), source, true);
    const calls = rows.filter((r) => r.text === "f(1)");
    assert.deepEqual(
        calls.map((r) => [r.site.inline[0]!.start, r.target, r.count]),
        [
            [source.indexOf("wrap(add)"), 1, 1],
            [source.lastIndexOf("wrap(add)"), 1, 1],
        ],
    );
    assert.notEqual(calls[0]!.site.id, calls[1]!.site.id);
    assert.deepEqual(
        rows.filter((r) => r.kind === "inline").map((r) => [r.target, r.count]),
        [
            [2, 1],
            [2, 1],
        ],
    );
    assert.deepEqual(
        rows.filter((r) => r.kind === "entry").map((r) => [r.target, r.count]),
        [
            [0, 1],
            [1, 2],
        ],
    );
    assert.ok(!rows.some((r) => r.kind === "fallback"));
});

test("normal, direct, recursive and spread calls count each physical entry once", (t) => {
    const source =
        "function f(n){return n?1+f(n-1):0}console.log(f(4),[f][0](1),f(...[2]))";
    const rows = check(temporary(t), source);
    assert.deepEqual(
        rows
            .filter((r) => r.kind === "call" && r.target === 1)
            .map((r) => [r.text, r.count]),
        [
            ["f(4)", 1],
            ["[f][0](1)", 1],
            ["f(...[2])", 1],
            ["f(n-1)", 7],
        ],
    );
    assert.equal(
        rows.find((r) => r.kind === "entry" && r.target === 1)?.count,
        10,
    );
});

test("constructor attempts count once even when instance preparation throws", (t) => {
    const source = `
        class Box { constructor(x) { this.x = x } }
        class Child extends Box { constructor(x) { super(x) } }
        console.log(new Child(1).x, new Box(...[2]).x);
        try { new Promise(null) } catch (error) { console.log(error.name) }
        try { new Promise(...[null]) } catch (error) { console.log(error.name) }
    `;
    const rows = check(temporary(t), source, true);
    assert.deepEqual(
        rows
            .filter((r) => r.kind === "call" && /^(new |super\()/.test(r.text))
            .map((r) => [r.text, r.count]),
        [
            ["new Child(1)", 1],
            ["new Box(...[2])", 1],
            ["new Promise(null)", 1],
            ["new Promise(...[null])", 1],
            ["super(x)", 1],
        ],
    );
});

test("rebinding selects only the missed guard's fallback and records the replacement", (t) => {
    const source =
        "function a(n){return n+1} function b(n){return n*2} for(let i=0;i<4;i++){if(i===2)globalThis.a=b; console.log(a(i))}";
    const rows = check(temporary(t), source, true);
    assert.deepEqual(
        rows
            .filter((r) => r.text === "a(i)")
            .map((r) => [r.kind, r.target, r.count]),
        [
            ["inline", 1, 2],
            ["fallback", 0xffffffff, 2],
            ["call", 2, 2],
        ],
    );
});

test("guarded call and apply count each receiver or overridden method once", (t) => {
    const source = `
        function a(){return 1}
        function b(){return 2}
        function replacement(){return 3}
        const list = {length: 0};
        for (const f of [a, b, {call: replacement, apply: replacement}]) {
            console.log(f.call(null), f.call(null, 1),
                        f.apply(null, []), f.apply(null, list));
        }
    `;
    const rows = check(temporary(t), source, true);
    // Include the hasOwnProperty guard, an elided literal and a slow list.
    for (const text of [
        "f.call(null)",
        "f.call(null, 1)",
        "f.apply(null, [])",
        "f.apply(null, list)",
    ]) {
        const calls = rows.filter((r) => r.kind === "call" && r.text === text);
        assert.equal(new Set(calls.map((r) => r.site.id)).size, 1, text);
        assert.deepEqual(
            calls.map((r) => [r.target, r.count]),
            [
                [1, 1],
                [2, 1],
                [3, 1],
            ],
            text,
        );
    }
});

test("one dynamic site distinguishes rebound, bound and builtin code targets", (t) => {
    const source =
        "function a(x){return x+1}function b(x){return x-1} for(const g of [a,b,a.bind(null),Math.floor,Math.ceil]) console.log(g(2))";
    const rows = check(temporary(t), source).filter((r) => r.text === "g(2)");
    assert.equal(new Set(rows.map((r) => r.site.id)).size, 1);
    assert.deepEqual(
        rows.slice(0, 2).map((r) => [r.target, r.count]),
        [
            [1, 2],
            [2, 1],
        ],
    );
    assert.equal(rows.length, 4);
    assert.ok(
        rows
            .slice(2)
            .every(
                (r) =>
                    r.target >= 0x80000000 &&
                    r.target !== 0xffffffff &&
                    r.count === 1,
            ),
    );
});

test("one entry into a register loop counts transfers, including zero trips and a conditional latch", (t) => {
    const rows = check(
        temporary(t),
        "function hot(n){let x=0;for(let i=0;i<n;i++)x+=i;return x} console.log([hot][0](500)); let k=0;do{k++}while(k<11);while(k<1)k++;console.log(k)",
    );
    assert.deepEqual(
        rows
            .filter((r) => r.kind === "backedge")
            .map((r) => [r.site.owner, r.count]),
        [
            [0, 10],
            [1, 500],
        ],
    );
    assert.equal(
        rows.find((r) => r.kind === "entry" && r.target === 1)?.count,
        1,
    );
});

test("fused pipeline counts callbacks at operation boundaries", (t) => {
    const rows = check(
        temporary(t),
        "let a=[1,2,3];console.log(a.map(x=>x*2).filter(x=>x%3===0).reduce((s,x)=>s+x,0))",
    );
    assert.deepEqual(
        rows.filter((r) => r.kind === "inline").map((r) => r.count),
        [3, 3, 1],
    );
    assert.ok(!rows.some((r) => r.kind === "fallback"));
});

test("full table retains the first key and accounts for every dropped event", (t) => {
    const directory = temporary(t);
    const source = "let a=0;for(let i=0;i<37;i++)a+=i;console.log(a)";
    const { image } = build(source, { profile: { directory, capacity: 1 } });
    assert.deepEqual(run(directory, image), {
        status: 0,
        stdout: "666\n",
        stderr: "",
    });
    const { capacity, dropped, overflow, rows } = read(directory);
    assert.equal(capacity, 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.site.kind, "entry");
    assert.equal(dropped, 38n);
    assert.equal(overflow, 1n);
});

test("caught throws, runtime errors and process.exit retain diagnostics and status even if output fails", (t) => {
    for (const [source, status] of [
        [
            "function f(){throw 42} try{f()}catch(e){console.log(e)} throw new Error('boom')",
            1,
        ],
        ["console.log(3);process.exit(17)", 17],
    ] as const) {
        const directory = temporary(t);
        const plain = run(directory, build(source, {}).image);
        assert.equal(plain.status, status);
        assert.deepEqual(
            run(
                directory,
                build(source, {
                    profile: { directory: join(directory, "missing") },
                }).image,
            ),
            plain,
        );
        assert.deepEqual(files(directory), []);
        assert.deepEqual(
            run(directory, build(source, { profile: { directory } }).image),
            plain,
        );
        assert.ok(read(directory).rows.some((r) => r.site.kind === "entry"));
    }
});

test("alternating cached images keep counters, hook and profile directory private", (t) => {
    const directory = temporary(t),
        source = "console.log(123)";
    baseImages.clear();
    const cache = new Map<string, BaseImage>();
    const profiled = build(source, {
        baseCache: cache,
        profile: { directory },
    });
    assert.equal(cache.size, 1);
    for (const image of cache.values()) {
        assert.ok(!image.fragments.some((f) => f.name.startsWith("profile.")));
        assert.deepEqual(
            image.fragments.find((f) => f.name === "rt.exitHook")!.fixups,
            [],
        );
    }
    baseImages.clear();
    const plain = build(source, { baseCache: cache });
    assert.ok(!Buffer.from(plain.image).includes("NONAPRF1"));
    const result = run(directory, plain.image);
    assert.deepEqual(files(directory), []);
    assert.deepEqual(run(directory, profiled.image), result);
    const first = read(directory);
    const second = temporary(t);
    assert.deepEqual(
        run(second, build(source, { profile: { directory: second } }).image),
        result,
    );
    assert.deepEqual(read(second), first);
    assert.deepEqual(build(source, {}).image, plain.image);
});

test("profile rejects incompatible modes and invalid limits, leaving coverage plus call statistics available", (t) => {
    const directory = temporary(t),
        profile = { directory },
        coverage = { directory, url: "file:///app.js" },
        callStats = true;
    for (const extra of [
        { coverage },
        { callStats },
        { coverage, callStats },
        { agents: [""] },
        ...[-1, 0, 3, 65537].map((capacity) => ({
            profile: { directory, capacity },
        })),
    ]) {
        const result = compile("", { ...base, profile, ...extra });
        assert.ok(!result.ok);
        assert.equal(result.diagnostics[0]!.code, "E_OPTION");
    }
    const result = run(
        directory,
        build("console.log(7)", { coverage, callStats }).image,
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "7\n");
    assert.match(result.stderr, /js\.main/);
    assert.ok(
        readdirSync(directory).some((name) => name.startsWith("coverage-")),
    );
    assert.deepEqual(files(directory), []);
});

test("CLI resolves --profile at build time and rejects conflicting or duplicate flags", (t) => {
    const directory = temporary(t);
    const input = join(directory, "script.js"),
        output = join(directory, "cli.exe");
    writeFileSync(input, "console.log(12)");
    const cli = (...args: string[]) =>
        spawnSync(
            process.execPath,
            [
                join(process.cwd(), "dist/cli.js"),
                "build",
                input,
                "-o",
                output,
                "--profile",
                ".",
                ...args,
            ],
            {
                cwd: directory,
                encoding: "utf8",
                windowsHide: true,
                timeout: 60000,
                env: { ...process.env, NONA_CACHE: "0" },
            },
        );
    assert.match(cli("--profile", ".").stderr, /Duplicate option: --profile/);
    assert.match(cli("--call-stats").stderr, /--profile cannot be combined/);
    const result = cli();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(run(directory, readFileSync(output)), {
        status: 0,
        stdout: "12\n",
        stderr: "",
    });
    assert.equal(read(directory).rows[0]!.count, 1);
});
