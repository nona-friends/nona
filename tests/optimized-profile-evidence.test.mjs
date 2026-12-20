import assert from "node:assert/strict";
import { test } from "node:test";
import { compileModuleToIR } from "../dist/src/compiler.js";
import { resolveRelative } from "../dist/src/frontend/modules.js";
import { nativeBuildId } from "../dist/src/ir/profile.js";
import { decodeProfile } from "../dist/src/profile-reader.js";
import {
    hash,
    order,
    profileName,
    repetitions,
    settings,
    validateEvidence,
    workloads,
} from "../scripts/verify-optimized-profile.mjs";

function fixture() {
    const host = {
        source: "a".repeat(40),
        run: "123",
        attempt: "1",
        environment: "github-hosted",
        platform: "linux",
        arch: "x64",
        node: "v26.9.0",
    };
    const evidence = { version: 1, host, settings, workloads: {} };
    const expected = { host: structuredClone(host), inputs: {} };
    const snapshots = new Map();
    for (const [name, { version, library, phases }] of Object.entries(
        workloads,
    )) {
        const source = `import "./${library}";`;
        const body = `console.log('${name}')`;
        const wrapped = name === "lodash";
        const text = wrapped ? `(function(exports){${body}})` : body;
        const map = compileModuleToIR(
            source,
            `${name}.mjs`,
            { resolve: resolveRelative, read: () => text },
            "",
            "linux-x64",
            { profile: true },
        ).profile;
        map.nativeTargets = hash("native targets");
        map.buildId = nativeBuildId(map.buildId, map.nativeTargets);
        const raw = Buffer.from(JSON.stringify(map));
        const capacity = 256;
        const bytes = Buffer.alloc(32 + raw.length + capacity * 16);
        bytes.write("NONAPRF1");
        bytes.writeUInt32LE(raw.length, 8);
        bytes.writeUInt32LE(capacity, 12);
        raw.copy(bytes, 16);
        const site = map.sites.find((s) => s.script === 2 && s.kind === "call");
        bytes.writeUInt32LE(0xffffffff, raw.length + 32);
        bytes.writeUInt32LE(site.id + 1, raw.length + 36);
        bytes.writeBigUInt64LE(1n, raw.length + 40);
        const input = {
            version,
            ...(wrapped ? { wrapperSha256: hash(text) } : {}),
            files: {
                [`${name}.mjs`]: hash(source),
                [library]: hash(body),
                [`vendor/${name}/package.json`]: hash(version),
            },
        };
        expected.inputs[name] = structuredClone(input);
        const plan = {
            buildId: map.buildId,
            digests: map.digests,
            sources: [
                null,
                `${name}.mjs`,
                wrapped ? library + "?commonjs" : library,
            ],
            ordinaryIR: hash(name),
            profiledIR: hash(name),
        };
        const samples = Array.from({ length: repetitions }, (_, i) => {
            snapshots.set(profileName(name, i), Buffer.from(bytes));
            const run = (n) => ({
                status: 0,
                wallMs: n,
                peakRssBytes: 1000 * n,
                output: {
                    ...Object.fromEntries(phases.map((phase) => [phase, n])),
                    check: 123,
                },
            });
            const native = (mode, n) => ({
                build: {
                    status: 0,
                    wallMs: n,
                    peakRssBytes: 2000 * n,
                    bytes: 100 * n,
                    sha256: hash(mode),
                    profilePayload: mode === "profiled",
                    profileBuildId: mode === "profiled" ? plan.buildId : null,
                    inputSha256: hash(source),
                },
                run: {
                    ...run(n),
                    profileFiles: mode === "profiled" ? 1 : 0,
                    ...(mode === "profiled"
                        ? { profileSha256: hash(bytes) }
                        : {}),
                },
            });
            return {
                iteration: i,
                order: order(i),
                node: run(1),
                ordinary: native("ordinary", 2),
                profiled: native("profiled", 3),
            };
        });
        evidence.workloads[name] = { input, plan, samples };
    }
    const validate = () =>
        validateEvidence(
            evidence,
            (file, id, digest) => {
                const bytes = snapshots.get(file);
                assert.ok(bytes, "Missing snapshot");
                assert.equal(
                    hash(bytes),
                    digest,
                    "Mismatched profile file digest",
                );
                return decodeProfile(bytes, id);
            },
            expected,
        );
    return { evidence, snapshots, validate };
}

test("paired evidence ignores phase timings and reports separate medians and site counts", () => {
    const { validate } = fixture();
    const report = validate();
    for (const name of Object.keys(workloads)) {
        assert.equal(report.measurements[name].ordinary.wallMs, 2);
        assert.equal(report.measurements[name].overhead.wallMs.ratio, 1.5);
        assert.equal(
            report.measurements[name].overhead.executableBytes.delta,
            100,
        );
        assert.equal(report.rankings[name].length, repetitions);
        assert.equal(report.rankings[name][0].recorded, 1n);
        assert.equal(report.rankings[name][0].sites[0].targets[0].count, 1n);
        assert.equal(report.rankings[name][0].librarySites[0].site.script, 2);
    }
});

test("valid counter saturation records loss without treating a complete write as truncated", () => {
    const { evidence, snapshots, validate } = fixture();
    const bytes = snapshots.get(profileName("lodash", 0));
    const start = 16 + bytes.readUInt32LE(8);
    bytes.writeBigUInt64LE(5n, start);
    bytes.writeBigUInt64LE(1n, start + 8);
    bytes.writeBigUInt64LE(0xffffffffffffffffn, start + 24);
    evidence.workloads.lodash.samples[0].profiled.run.profileSha256 =
        hash(bytes);
    const ranking = validate().rankings.lodash[0];
    assert.equal(ranking.complete, false);
    assert.equal(ranking.dropped, 5n);
    assert.equal(ranking.recorded, 0xffffffffffffffffn);
});

test("reject entry-only counters even when the library is in the map", () => {
    for (const name of Object.keys(workloads)) {
        const { evidence, snapshots, validate } = fixture();
        const bytes = snapshots.get(profileName(name, 1));
        const entry = decodeProfile(bytes).map.sites.find(
            (s) => s.script === 1 && s.kind === "entry",
        );
        const bucket = bytes.readUInt32LE(8) + 32;
        bytes.writeUInt32LE(entry.owner, bucket);
        bytes.writeUInt32LE(entry.id + 1, bucket + 4);
        evidence.workloads[name].samples[1].profiled.run.profileSha256 =
            hash(bytes);
        assert.throws(validate, /observed library site/);
    }
});

test("reject incomplete evidence, incompatible builds and checksum or measurement errors", () => {
    for (const [edit, message] of [
        [(e) => delete e.workloads.acorn, /workloads/],
        [(e) => (e.host.source = "b".repeat(40)), /source/],
        [(e) => (e.workloads.lodash.input.version = "unknown"), /inputs/],
        [
            (e) => (e.workloads.lodash.plan.profiledIR = "b".repeat(64)),
            /Optimizer/,
        ],
        [
            (e) => (e.workloads.lodash.plan.digests[1] = "b".repeat(64)),
            /pinned entry source/,
        ],
        [(e) => (e.workloads.acorn.plan.sources[2] = null), /pinned library/],
        [
            (e) => (e.workloads.lodash.plan.digests[2] = "b".repeat(64)),
            /pinned library/,
        ],
        [(e) => e.workloads.lodash.samples.pop(), /Incomplete/],
        [(e) => e.workloads.lodash.samples[0].order.reverse(), /deep-equal/],
        [
            (e) => (e.workloads.lodash.samples[0].profiled.build.bytes = 0),
            /executable/,
        ],
        [
            (e) =>
                (e.workloads.lodash.samples[0].ordinary.run.peakRssBytes =
                    null),
            /RSS/,
        ],
        [
            (e) => (e.workloads.lodash.samples[0].profiled.run.wallMs = 0),
            /wall time/,
        ],
        [
            (e) => e.workloads.lodash.samples[0].profiled.run.output.check++,
            /checksum/,
        ],
        [
            (e) =>
                (e.workloads.lodash.samples[0].ordinary.run.profileFiles = 1),
            /profile output/,
        ],
        [
            (e) =>
                (e.workloads.lodash.samples[0].ordinary.build.profilePayload = true),
            /instrumentation/,
        ],
        [
            (e) =>
                (e.workloads.lodash.plan.buildId =
                    e.workloads.marked.plan.buildId),
            /mismatched build ID/,
        ],
    ]) {
        const { evidence, validate } = fixture();
        edit(evidence);
        assert.throws(validate, message);
    }
});

test("reject missing, swapped, truncated and invalid raw counters", () => {
    for (const kind of [
        "missing",
        "swapped",
        "truncated",
        "zero counter",
        "digest",
    ]) {
        const { evidence, snapshots, validate } = fixture();
        const name = profileName("lodash", 0),
            bytes = snapshots.get(name);
        if (kind === "missing") snapshots.delete(name);
        else if (kind === "swapped")
            snapshots.set(name, snapshots.get(profileName("marked", 0)));
        else if (kind === "truncated")
            snapshots.set(name, bytes.subarray(0, -1));
        else bytes.writeBigUInt64LE(0n, bytes.readUInt32LE(8) + 40);
        if (kind !== "missing" && kind !== "digest")
            evidence.workloads.lodash.samples[0].profiled.run.profileSha256 =
                hash(snapshots.get(name));
        assert.throws(
            validate,
            /Missing snapshot|mismatched build ID|truncated|zero or duplicate counter|Mismatched profile file digest/,
        );
    }
});
