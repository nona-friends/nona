import assert from "node:assert/strict";

export function median(values) {
    assert.ok(
        values.length && values.every(Number.isFinite),
        "Missing/nonfinite samples",
    );
    const sorted = [...values].sort((a, b) => a - b),
        middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function validateRunIdentity(before, after) {
    assert.equal(
        before.identity.smoke,
        after.identity.smoke,
        "Smoke/production mismatch",
    );
    assert.equal(
        before.identity.fixtureSha256,
        after.identity.fixtureSha256,
        "Fixture mismatch",
    );
    assert.deepEqual(
        before.identity.tooling,
        after.identity.tooling,
        "Measurement tooling mismatch",
    );
    const stableMachine = ({ cpus, ...rest }) => ({
        ...rest,
        cpuModels: cpus.map((cpu) => cpu.model),
    });
    // os.cpus().times and current MHz change during sequential passes.
    assert.deepEqual(
        stableMachine(before.identity.machine),
        stableMachine(after.identity.machine),
        "Runner mismatch",
    );
    assert.deepEqual(
        before.identity.runtimeVersions,
        after.identity.runtimeVersions,
        "Runtime mismatch",
    );
    if (!before.identity.smoke)
        assert.notEqual(
            before.identity.commit,
            after.identity.commit,
            "Expected two distinct source revisions",
        );
    for (const { identity } of [before, after]) {
        assert.equal(identity.runs, identity.smoke ? 1 : 10);
        if (!identity.smoke) {
            assert.equal(identity.machine.environment, "github-hosted");
            assert.equal(identity.machine.platform, "linux");
            assert.equal(identity.machine.arch, "x64");
            assert.ok(identity.machine.runId, "Missing hosted run identity");
            assert.equal(identity.status, "", "Dirty measured compiler");
        }
    }
}

export function validatePair(before, after) {
    validateRunIdentity(before, after);
    for (const revision of [before, after]) {
        const { identity, baseline, verification, small } = revision;
        const runs = identity.runs;
        assert.equal(identity.scale, identity.smoke ? "0.0001" : "1");
        for (const runtime of ["node", "nona"]) {
            const rows = baseline.filter((row) => row.runtime === runtime);
            assert.deepEqual(
                rows.map((row) => row.run),
                Array.from({ length: runs }, (_, i) => i),
                "Missing/duplicate production samples",
            );
            for (const row of rows) {
                assert.equal(
                    row.hash,
                    baseline[0].hash,
                    "Workload SHA mismatch",
                );
                assert.equal(
                    row.data.check,
                    baseline[0].data.check,
                    "Workload checksum mismatch",
                );
                assert.equal(
                    row.data.bytes,
                    baseline[0].data.bytes,
                    "Workload length mismatch",
                );
                if (!identity.smoke)
                    assert.ok(
                        Number.isFinite(row.peakRss) && row.peakRss > 0,
                        "Missing RSS",
                    );
            }
            for (const workload of ["11_json", "small-document"]) {
                assert.deepEqual(
                    small
                        .filter(
                            (row) =>
                                row.runtime === runtime &&
                                row.workload === workload,
                        )
                        .map((row) => row.run),
                    Array.from({ length: runs }, (_, i) => i),
                    "Missing small workload samples",
                );
            }
        }
        assert.deepEqual(
            verification.map((row) => row.phase),
            ["generate", "stringify", "write", "read", "parse", "pretty"],
        );
        assert.equal(
            new Set(verification.slice(0, 5).map((row) => row.sha256)).size,
            1,
            "Full generated/parsed value mismatch",
        );
    }
    assert.deepEqual(
        before.verification,
        after.verification,
        "Before/after full output mismatch",
    );
    assert.equal(
        before.baseline[0].hash,
        after.baseline[0].hash,
        "Before/after workload SHA mismatch",
    );
    assert.deepEqual(
        before.baseline[0].data.check,
        after.baseline[0].data.check,
        "Before/after checksum mismatch",
    );
    const stableSmall = (rows) =>
        rows.map(({ workload, sourceSha256, scale, runtime, run, data }) => ({
            workload,
            sourceSha256,
            scale,
            runtime,
            run,
            data: Object.fromEntries(
                Object.entries(data).filter(
                    ([key]) => !["stringify", "parse"].includes(key),
                ),
            ),
        }));
    assert.deepEqual(
        stableSmall(before.small),
        stableSmall(after.small),
        "Small workload source/value mismatch",
    );
}
