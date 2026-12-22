import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { compile, compileToIR, hostTarget } from "../src/compiler.js";
import { decodeProfile, readProfile, topSites } from "../src/profile-reader.js";
import {
    nativeBuildId,
    maxProfileBytes,
    sourceDigest,
    type ProfileSite,
} from "../src/ir/profile.js";
import type { ProfileSpan } from "../src/ir/model.js";
import { checkProfileSize } from "../src/backend/x64/profile.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";
import { runOracle } from "./helpers/oracle.js";

function temp(t: TestContext) {
    const dir = mkdtempSync(join(tmpdir(), "private-profile-"));
    t.after(() => removeTemporaryDirectory(dir));
    return dir;
}
function report(...args: string[]) {
    return spawnSync(
        process.execPath,
        ["scripts/profile-report.mjs", ...args],
        { windowsHide: true, encoding: "utf8", timeout: 60000 },
    );
}
function rewrite(bytes: Buffer, edit: (raw: any) => void) {
    const end = 16 + bytes.readUInt32LE(8);
    const raw = JSON.parse(bytes.toString("utf8", 16, end));
    edit(raw);
    const json = Buffer.from(JSON.stringify(raw));
    const copy = Buffer.concat([
        bytes.subarray(0, 16),
        json,
        bytes.subarray(end),
    ]);
    copy.writeUInt32LE(json.length, 8);
    return copy;
}

test("the writer checks the full file against the reader limit", () => {
    const data = 16 + 16 * 256;
    const map = maxProfileBytes - 16 - data;
    checkProfileSize(map, data);
    assert.throws(() => checkProfileSize(map + 1, data), /64 MiB/);
    assert.throws(() => checkProfileSize(map, data + 8), /64 MiB/);
});

// Synthetic buckets put ties and multiple targets in deliberately reversed order.
function fixture() {
    const plan = compileToIR(
        "function a(){} function b(){} g()",
        undefined,
        undefined,
        hostTarget,
        { profile: true },
    ).profile!;
    const nativeTargets = "a".repeat(64);
    const map = {
        ...plan,
        nativeTargets,
        buildId: nativeBuildId(plan.buildId, nativeTargets),
    };
    const call = map.sites.find((s) => s.kind === "call")!;
    const json = Buffer.from(JSON.stringify(map));
    const start = 16 + json.length;
    const bytes = Buffer.alloc(start + 16 + 4 * 16);
    bytes.write("NONAPRF1");
    bytes.writeUInt32LE(json.length, 8);
    bytes.writeUInt32LE(4, 12);
    json.copy(bytes, 16);
    const row = start + 16;
    for (const [i, target] of [2, 1, 0].entries()) {
        const p = row + i * 16;
        bytes.writeUInt32LE(target, p);
        bytes.writeUInt32LE(target ? call.id + 1 : 1, p + 4);
        bytes.writeBigUInt64LE(1n, p + 8);
    }
    return { bytes, start, row, map };
}
test("rank by total then site ID and target ID, retaining exact u64 values without diagnostics", (t) => {
    const { bytes, row, map } = fixture();
    const path = join(temp(t), "private.bin");
    writeFileSync(path, bytes);
    const profile = readProfile(path, map.buildId);
    const top = topSites(profile, 1);
    assert.equal(top.complete, true);
    assert.equal(top.reads, null);
    assert.equal(top.finalEpoch, null);
    assert.equal(top.recorded, 3n);
    assert.deepEqual(
        top.sites[0]!.targets.map((r) => r.target),
        [1, 2],
    );
    assert.equal(top.sites[0]!.count, 2n);
    const cli = report(path, "--top", "1", "--build-id", map.buildId);
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(JSON.parse(cli.stdout).sites[0].count, "2");
    assert.equal(report(path, "--build-id", "0".repeat(64)).status, 1);
    assert.throws(() => topSites(profile, 0), /positive integer/);
    bytes.writeBigUInt64LE(2n, row + 40);
    assert.deepEqual(
        topSites(decodeProfile(bytes)).sites.map((s) => s.site.id),
        [0, 1],
    );
    bytes.writeBigUInt64LE(2n ** 64n - 1n, row + 8);
    assert.equal(topSites(decodeProfile(bytes)).sites[0]!.count, 2n ** 64n);
});

test("reject missing, truncated, malformed and mismatched data before reporting", (t) => {
    const { bytes, start, row } = fixture();
    const path = join(temp(t), "private-missing.bin");
    const cli = report(path);
    assert.equal(cli.status, 1);
    assert.equal(cli.stdout, "");
    assert.doesNotMatch(cli.stderr, /private/);
    assert.match(cli.stderr, /Cannot read profile/);
    for (const end of [0, 15, start - 1, start + 15, bytes.length - 1])
        assert.throws(() => decodeProfile(bytes.subarray(0, end)), /truncated/);
    assert.throws(
        () => decodeProfile(Buffer.concat([bytes, Buffer.alloc(1)])),
        /trailing/,
    );
    for (const [offset, n, message] of [
        [7, 50, /version/],
        [12, 3, /capacity/],
        [16, 255, /JSON/],
        [start, 1, /overflow/],
        [start + 8, 1, /overflow/],
        [start + 8, 2, /overflow/],
        [row, 17, /target/],
        [row + 4, 200, /site/],
        [row + 8, 0, /zero/],
        [row + 16, 2, /duplicate/],
        [row + 32, 1, /target/],
        [row + 56, 1, /empty bucket/],
    ] as const) {
        const bad = Buffer.from(bytes);
        bad[offset] = n;
        assert.throws(() => decodeProfile(bad), message);
    }
    const bad = (edit: (raw: any) => void, message: RegExp) =>
        assert.throws(() => decodeProfile(rewrite(bytes, edit)), message);
    const inconsistent = Buffer.from(bytes);
    inconsistent[start] = inconsistent[start + 8] = 1;
    assert.throws(() => decodeProfile(inconsistent), /probe exhaustion/);
    inconsistent.writeBigUInt64LE(2n ** 64n - 1n, row + 8);
    assert.equal(decodeProfile(inconsistent).complete, false);
    bad((m) => (m.version = 2), /version/);
    bad((m) => (m.target = "private"), /target/);
    bad((m) => (m.nativeTargets = "f".repeat(64)), /build ID/);
    bad((m) => (m.buildId = "f".repeat(64)), /build ID/);
    bad((m) => (m.digests[0] = "b".repeat(64)), /build ID/);
    bad((m) => (m.sites[0].id = 1), /ID/);
    bad((m) => (m.sites[0].end = -1), /span/);
    bad((m) => (m.sites[1].expected = 99), /target/);
    bad(
        (m) =>
            (m.sites[1].inline = [{ target: 99, script: 0, start: 1, end: 2 }]),
        /inline/,
    );
    bad((m) => (m.sites[1].key = "sensitive"), /unexpected fields/);
    bad(
        (m) => (m.diagnostics = { version: 2, epochs: true }),
        /diagnostics version/,
    );
});

test("CLI diagnostic flags need a profile and work independently", (t) => {
    for (const flag of ["--profile-cache", "--profile-epochs"]) {
        const directory = temp(t);
        const input = join(directory, "input.js");
        const exe = join(directory, "run.exe");
        writeFileSync(input, "console.log(7)");
        const build = (...args: string[]) =>
            spawnSync(
                process.execPath,
                ["dist/cli.js", "build", input, "-o", exe, flag, ...args],
                {
                    encoding: "utf8",
                    windowsHide: true,
                    timeout: 60000,
                    env: { ...process.env, NONA_CACHE: "0" },
                },
            );
        assert.match(build().stderr, /require --profile/);
        const result = build("--profile", directory);
        assert.equal(result.status, 0, result.stderr);
        const run = spawnSync(exe, [], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60000,
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.stdout, "7\n");
        assert.equal(run.stderr, "");
        const file = readdirSync(directory).find((f) => f.endsWith(".bin"))!;
        const profile = readProfile(join(directory, file));
        assert.equal(
            profile.finalEpoch !== undefined,
            flag === "--profile-epochs",
        );
        assert.equal(profile.reads !== undefined, flag === "--profile-cache");
    }
});

const source =
    "function read(o){return o.secretKey} const o={secretKey:42};for(let i=0;i<5;i++)console.log(read(o))";
function native(t: TestContext, capacity: number, program = source) {
    const directory = temp(t);
    const result = compile(program, {
        target: hostTarget,
        fileName: join(directory, "hidden.js"),
        gcStress: true,
        profile: { directory, capacity, epochs: true },
        propertyCache: { diagnostics: true },
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const exe = join(directory, "run.exe");
    writeFileSync(exe, result.image, { mode: 0o755 });
    const run = spawnSync(exe, [], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
    });
    const oracle = runOracle(program);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, oracle.stdout);
    assert.equal(run.stderr, oracle.stderr);
    const path = join(
        directory,
        readdirSync(directory).find((f) => f.endsWith(".bin"))!,
    );
    return { path, bytes: readFileSync(path) };
}

test("native cache events join to inlined numeric read sites and GC epochs join to occupied pairs", (t) => {
    const { bytes, path } = native(t, 256);
    const profile = readProfile(path);
    const read = profile.reads!.find((r) => r.site.inline.length)!;
    assert.equal(source.slice(read.site.start, read.site.end), "o.secretKey");
    assert.equal(read.events.reads, 5n);
    assert.equal(profile.map.sites[read.site.id], read.site);
    assert.ok(
        profile.rows.every(
            (r) => r.lastEpoch! >= 1n && r.lastEpoch! <= profile.finalEpoch!,
        ),
    );
    if (process.env.NONA_GC_STRESS !== "off")
        assert.ok(profile.finalEpoch! > 1n);
    const result = report(path);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(
        result.stdout,
        /secretKey|hidden|private-profile|0x|[\\/]/,
    );
    assert.doesNotMatch(bytes.toString(), /secretKey|hidden|private-profile/);
    const bad = (edit: (raw: any) => void, message: RegExp) =>
        assert.throws(() => decodeProfile(rewrite(bytes, edit)), message);
    bad((m) => m.diagnostics.cache.version++, /cache event version/);
    bad((m) => (m.diagnostics.cache.sites[0] = 0), /cache site/);
    bad((m) => (m.diagnostics.cache.sites[0] = 99999), /cache site/);
    bad((m) => m.diagnostics.cache.omitted++, /cache record count/);
    bad((m) => m.diagnostics.cache.sites.reverse(), /diagnostic layout/);
    bad(
        (m) => (m.diagnostics.cache.sites = Array(257).fill(read.site.id)),
        /cache record count/,
    );
    bad((m) => delete m.diagnostics, /missing cache/);
    assert.throws(() => decodeProfile(bytes.subarray(0, -1)), /truncated/);
    const rows = 32 + bytes.readUInt32LE(8);
    const epochs = rows + 256 * 16;
    let i = 0;
    while (!bytes.readBigUInt64LE(rows + i * 16)) i++;
    for (const epoch of [0n, profile.finalEpoch! + 1n]) {
        bytes.writeBigUInt64LE(epoch, epochs + i * 8);
        assert.throws(() => decodeProfile(bytes), /GC epoch/);
    }
});

test("bounded snapshots report omitted caches separately from dropped events", (t) => {
    const { path } = native(t, 1);
    const p = readProfile(path);
    assert.equal(p.rows.length, 1);
    assert.equal(p.reads!.length, 1);
    assert.ok(p.omitted > 0);
    assert.equal(p.dropped, 15n);
    assert.equal(p.complete, false);
    const cli = report(path);
    assert.equal(cli.status, 2);
    assert.equal(JSON.parse(cli.stdout).complete, false);
    assert.match(cli.stderr, /Partial profile/);
});

test("native cache events distinguish materialized member reads from their operations and inline callers", (t) => {
    const program = `/*🚀*/ function optional(o){return (o.method)?.(2)}
function tagged(o){return o.tag\`A\`}
function increment(o){return o.n++}
function compound(o){return o.n+=3}
function logical(o){return o.ready||=(console.log("rhs"),4)}
const o={n:1,ready:0,method(x){return this.n+x},tag(s){return s[0]+this.n}};
for(let i=0;i<3;i++)console.log(optional(o),tagged(o),increment(o),compound(o),logical(o));
console.log(optional(o /* again */));`;
    const { path } = native(t, 1024, program);
    const profile = readProfile(path);
    assert.equal(profile.complete, true);
    const digest = sourceDigest(program);
    const inProgram = (site: ProfileSpan) =>
        profile.map.digests[site.script] === digest;
    const slice = ({ script, start, end }: ProfileSpan) => {
        assert.equal(profile.map.digests[script], digest);
        return program.slice(start, end);
    };
    const ranked = topSites(profile, profile.map.sites.length);
    const reads = ranked.reads!.filter(
        ({ site, count }) =>
            count > 0n &&
            inProgram(site) &&
            ["o.method", "o.tag", "o.n", "o.ready"].includes(slice(site)),
    );
    assert.equal(reads.length, 6);
    const origin = (site: ProfileSite) =>
        [slice(site), ...site.inline.map(slice)].join(" | ");
    assert.deepEqual(
        new Map(reads.map(({ site, count }) => [origin(site), count])),
        new Map([
            ["o.method | optional(o)", 3n],
            ["o.method | optional(o /* again */)", 1n],
            ["o.tag", 3n],
            ["o.n | increment(o)", 3n],
            ["o.n | compound(o)", 3n],
            ["o.ready | logical(o)", 3n],
        ]),
    );
    const calls = ranked.sites.filter(
        ({ site }) =>
            site.kind === "call" &&
            inProgram(site) &&
            ["(o.method)?.(2)", "o.tag`A`"].includes(slice(site)),
    );
    assert.equal(calls.length, 3);
    assert.deepEqual(
        new Map(calls.map(({ site, count }) => [origin(site), count])),
        new Map([
            ["(o.method)?.(2) | optional(o)", 3n],
            ["(o.method)?.(2) | optional(o /* again */)", 1n],
            ["o.tag`A`", 3n],
        ]),
    );
});
