// Construct manifests only after the caller has verified/downloaded the release.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    generateFixture,
    copyPgFixture,
    pgFixtureProvenance,
    hashTree,
    comparisonWorkloads,
} from "./fixture.mjs";

export function exactRevision(source, expected) {
    if (!/^[0-9a-f]{40}$/.test(expected))
        throw new Error("Expected a full revision SHA");
    const git = (...args) =>
        execFileSync("git", ["-C", source, ...args], {
            encoding: "utf8",
        }).trim();
    if (
        git("rev-parse", "HEAD") !== expected ||
        git("status", "--porcelain", "--untracked-files=no")
    )
        throw new Error(
            "Measured source must be clean and at the exact revision",
        );
    if (existsSync(join(source, "diagnostic-patch.json")))
        throw new Error("Diagnostic source is not a baseline compiler");
    return git("rev-parse", "HEAD^{tree}");
}

// Called only after the hosted job builds BOTH CLIs from this clean checkout.
export function recordComparisonBuild(directory, role, expected) {
    if (!["baseline", "candidate"].includes(role))
        throw new Error("Invalid comparison role");
    const root = resolve(directory, role),
        source = join(root, "source");
    const sourceTree = exactRevision(source, expected);
    if (
        !existsSync(join(source, "dist/cli.js")) ||
        !existsSync(join(root, "native/nona"))
    )
        throw new Error("Build both matching comparison compilers first");
    const receipt = {
        revision: expected,
        sourceTree,
        kind: "uninstrumented-revision-build",
        node: process.version,
        dist: hashTree(join(source, "dist")),
        native: hashTree(join(root, "native")),
        lockSha256: createHash("sha256")
            .update(readFileSync(join(source, "package-lock.json")))
            .digest("hex"),
    };
    writeFileSync(join(root, "build.json"), JSON.stringify(receipt, null, 2));
    return receipt;
}

export function comparisonCompilers(directory, baseline, candidate) {
    return builtCompilers(directory, [
        ["baseline", baseline],
        ["candidate", candidate],
    ]);
}

export function releaseCompilers(directory, expected) {
    return builtCompilers(directory, [["candidate", expected]]);
}

function builtCompilers(directory, revisions) {
    const compilers = [];
    for (const [role, expected] of revisions) {
        const root = resolve(directory, role),
            source = join(root, "source");
        const receipt = JSON.parse(
            readFileSync(join(root, "build.json"), "utf8"),
        );
        if (
            receipt.revision !== expected ||
            receipt.kind !== "uninstrumented-revision-build" ||
            receipt.sourceTree !== exactRevision(source, expected) ||
            receipt.node !== process.version ||
            receipt.lockSha256 !==
                createHash("sha256")
                    .update(readFileSync(join(source, "package-lock.json")))
                    .digest("hex")
        )
            throw new Error("Comparison build receipt revision/host mismatch");
        for (const [host, hashRoot, command] of [
            [
                "source",
                join(source, "dist"),
                [process.execPath, join(source, "dist/cli.js")],
            ],
            ["native", join(root, "native"), [join(root, "native/nona")]],
        ]) {
            const tree = hashTree(hashRoot);
            if (
                tree.sha256 !==
                receipt[host === "source" ? "dist" : "native"].sha256
            )
                throw new Error(
                    "Comparison compiler changed since build receipt",
                );
            compilers.push({
                name: `${role}-${host}`,
                role,
                host,
                command,
                hashRoot,
                revision: expected,
                kind: receipt.kind,
                receipt: join(root, "build.json"),
            });
        }
    }
    return compilers;
}

export function prepareRelease(directory, expected) {
    directory = resolve(directory);
    const config = {
        schemaVersion: 1,
        release: { revision: expected, directory },
        provenance: {
            issue: "https://github.com/nona-friends/nona/issues/738",
            scope: "New pinned hello, filesystem, log-processing and dependency graph workloads; not the unidentified af78a57 applications",
        },
        compilers: releaseCompilers(directory, expected),
        cases: comparisonWorkloads(join(directory, "release-inputs")),
        budgets: [300],
        repetitions: 3,
    };
    writeFileSync(
        join(directory, "release-config.json"),
        JSON.stringify(config, null, 2),
    );
    return config;
}

export function prepareComparison(directory, baseline, candidate) {
    directory = resolve(directory);
    const compilers = comparisonCompilers(directory, baseline, candidate);
    const config = {
        schemaVersion: 1,
        comparison: {
            kind: "matched-revisions",
            baseline,
            candidate,
            cacheAudit: true,
        },
        provenance: {
            issue: "https://github.com/nona-friends/nona/issues/738",
            scope: "New matched-revision baselines; not a reproduction of the unreceipted af78a57 observations",
        },
        compilers,
        cases: comparisonWorkloads(join(directory, "comparison-inputs")),
        budgets: [300],
        repetitions: 3,
    };
    writeFileSync(
        join(directory, "comparison-config.json"),
        JSON.stringify(config, null, 2),
    );
    return config;
}

// Separate current-revision attribution plan: never enters speed comparisons.
export function profileCompilers(directory, expected) {
    directory = resolve(directory);
    const root = join(directory, "baseline"),
        source = join(root, "source");
    const receipt = JSON.parse(readFileSync(join(root, "build.json"), "utf8"));
    if (
        receipt.revision !== expected ||
        receipt.sourceTree !== exactRevision(source, expected) ||
        receipt.kind !== "uninstrumented-revision-build" ||
        receipt.node !== process.version ||
        receipt.dist.sha256 !== hashTree(join(source, "dist")).sha256 ||
        receipt.native.sha256 !== hashTree(join(root, "native")).sha256
    )
        throw new Error("Profile baseline identity mismatch");
    const diagnostic = join(directory, "diagnostic-source");
    const patch = JSON.parse(
        readFileSync(join(diagnostic, "diagnostic-patch.json"), "utf8"),
    );
    if (
        !patch.detailed ||
        patch.schemaVersion !== 2 ||
        patch.before.sha256 !== hashTree(join(source, "dist/src")).sha256 ||
        patch.after.sha256 !== hashTree(join(diagnostic, "dist/src")).sha256 ||
        ![4, 7].includes(patch.memoryProtocol?.counterMode) ||
        patch.memoryProtocol.sourceSha256 !==
            createHash("sha256")
                .update(
                    readFileSync(
                        join(source, "dist/src/runtime/memory-diagnostics.js"),
                    ),
                )
                .digest("hex") ||
        patch.runtimeSha256 !==
            createHash("sha256")
                .update(
                    readFileSync(
                        join(diagnostic, "dist/src/compiler-profile.js"),
                    ),
                )
                .digest("hex")
    )
        throw new Error("Detailed diagnostic patch identity mismatch");
    const compilers = [];
    for (const host of ["source", "native"]) {
        const plainRoot =
            host === "source" ? join(source, "dist") : join(root, "native");
        const diagnosticRoot =
            host === "source"
                ? join(diagnostic, "dist")
                : join(directory, "diagnostic-native");
        for (const mode of ["untouched", "off", "on"]) {
            const hashRoot = mode === "untouched" ? plainRoot : diagnosticRoot;
            const entry =
                host === "source"
                    ? join(hashRoot, "cli.js")
                    : join(hashRoot, "nona");
            if (!existsSync(entry))
                throw new Error(
                    "Build matching profile compiler first: " + entry,
                );
            compilers.push({
                name: `${mode}-${host}`,
                host,
                revision: expected,
                kind:
                    mode === "untouched"
                        ? "uninstrumented-revision-build"
                        : "diagnostic",
                command:
                    host === "source" ? [process.execPath, entry] : [entry],
                hashRoot,
                buildHash: hashTree(hashRoot).sha256,
                profile: mode === "on",
                ...(mode === "untouched"
                    ? {}
                    : {
                          baseline: `${mode === "on" ? "off" : "untouched"}-${host}`,
                          patch: {
                              before: patch.before.sha256,
                              after: patch.after.sha256,
                              runtime: patch.runtimeSha256,
                              memoryProtocol: patch.memoryProtocol,
                              memoryDiagnosticFields:
                                  patch.memoryDiagnosticFields,
                          },
                      }),
            });
        }
    }
    return compilers;
}

export function prepareProfiles(directory, expected) {
    directory = resolve(directory);
    const config = {
        schemaVersion: 1,
        diagnostics: {
            kind: "current-function-costs",
            revision: expected,
            directory,
        },
        provenance: {
            issue: "https://github.com/nona-friends/nona/issues/738",
            scope: "Opt-in attribution and per-attempt overhead; not production speed measurements",
        },
        compilers: profileCompilers(directory, expected),
        cases: comparisonWorkloads(join(directory, "profile-inputs")),
        budgets: [300],
        repetitions: 1,
    };
    writeFileSync(
        join(directory, "profile-config.json"),
        JSON.stringify(config, null, 2),
    );
    return config;
}

export const revision = "1eaeb279fdd7305f6dff21299be4e395a6a970ac";
export const archiveSha256 =
    "f3c69612788e6ac1c7cd577d651aec6569845b1b3e700f0032195ae7c9d8d75d";

export function prepare(
    directory,
    { long = false, diagnostics = false, pgLoad = false } = {},
) {
    directory = resolve(directory);
    const source = join(directory, "release-source");
    const native = join(directory, "release-tools", "nona");
    if (!existsSync(native) || !existsSync(join(source, "dist/cli.js")))
        throw new Error("Prepare both matching release compilers first");
    mkdirSync(join(directory, "inputs"), { recursive: true });
    const cases = [];
    for (const size of pgLoad ? [] : long ? [8, 256] : [8]) {
        const root = join(directory, "inputs", "graph-" + size);
        const fixture = generateFixture(root, size);
        writeFileSync(
            join(directory, "inputs", `graph-${size}.manifest.json`),
            JSON.stringify(fixture, null, 2),
        );
        cases.push({
            name: "graph-" + size,
            root,
            cwd: root,
            entry: fixture.entry,
            oracle: [process.execPath, fixture.entry],
            expectedStdout: fixture.expectedStdout,
            flags: ["--target", "linux-x64"],
        });
    }
    if (pgLoad) {
        const root = join(directory, "inputs", "pg-load");
        copyPgFixture(root);
        cases.push({
            name: "pg-load",
            root,
            cwd: root,
            entry: join(root, "load.cjs"),
            oracle: [process.execPath, join(root, "load.cjs")],
            expectedStdout: "PASS load dns pg.Client pg-copy-streams.from\n",
            flags: ["--target", "linux-x64"],
        });
    }
    const compilers = [
        {
            name: "release-native",
            command: [native],
            hashRoot: join(directory, "release-tools"),
            revision,
            kind: "untouched-release",
        },
        {
            name: "release-source",
            command: [process.execPath, join(source, "dist/cli.js")],
            hashRoot: join(source, "dist"),
            revision,
            kind: "untouched-release-source",
        },
    ];
    if (diagnostics) {
        const diagnostic = join(directory, "diagnostic-source");
        const patch = JSON.parse(
            readFileSync(join(diagnostic, "diagnostic-patch.json"), "utf8"),
        );
        for (const host of ["source", "native"]) {
            const command =
                host === "source"
                    ? [process.execPath, join(diagnostic, "dist/cli.js")]
                    : [join(directory, "diagnostic-native", "nona")];
            for (const profile of [false, true])
                compilers.push({
                    name: `diagnostic-${host}-${profile ? "on" : "off"}`,
                    command,
                    hashRoot:
                        host === "source"
                            ? join(diagnostic, "dist")
                            : join(directory, "diagnostic-native"),
                    revision,
                    kind: "diagnostic",
                    patch: {
                        source: revision,
                        before: patch.before.sha256,
                        after: patch.after.sha256,
                        runtime: patch.runtimeSha256,
                    },
                    profile,
                    baseline: profile
                        ? `diagnostic-${host}-off`
                        : `release-${host}`,
                });
        }
    }
    const config = {
        schemaVersion: 1,
        provenance: {
            release: "v0.36.0",
            revision,
            archiveSha256,
            originalReport: "https://github.com/40oleg/nona/issues/670",
            observation:
                "Native pg/submodules/main exceeded 90s on the reporter's Linux x64 machine; source CLI completed. Machine/dependencies/revision of VI Toolkit not yet available; this is not a reproduced measurement.",
            fixtureScope: pgLoad
                ? "Public pg/pg-copy-streams full load entry from #672; no database connection. This is not the missing original VI Toolkit graph."
                : "Original synthetic CommonJS graph; 256 packages is a provisional scaling workload, not a calibrated VI Toolkit equivalent.",
            ...(pgLoad ? { fixture: pgFixtureProvenance } : {}),
        },
        compilers,
        cases,
        budgets: long || pgLoad ? [90, 300] : [90],
        repetitions: long || pgLoad ? 2 : 1,
        ...(pgLoad
            ? {
                  observation: {
                      kind: "v0.36.0-pg-load",
                      compilerPairs: [
                          ["release-native", "release-source"],
                          ...(diagnostics
                              ? [
                                    [
                                        "diagnostic-native-off",
                                        "diagnostic-source-off",
                                    ],
                                    [
                                        "diagnostic-native-on",
                                        "diagnostic-source-on",
                                    ],
                                ]
                              : []),
                      ],
                  },
              }
            : {}),
    };
    writeFileSync(
        join(directory, pgLoad ? "pg-config.json" : "config.json"),
        JSON.stringify(config, null, 2),
    );
    return config;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
    if (process.argv[3] === "--record-build")
        recordComparisonBuild(
            process.argv[2],
            process.argv[4],
            process.argv[5],
        );
    else if (process.argv[3] === "--profiles")
        prepareProfiles(process.argv[2], process.argv[4]);
    else if (process.argv[3] === "--release")
        prepareRelease(process.argv[2], process.argv[4]);
    else if (process.argv[3] === "--compare")
        prepareComparison(process.argv[2], process.argv[4], process.argv[5]);
    else
        prepare(process.argv[2], {
            long: process.argv.includes("--long"),
            diagnostics: process.argv.includes("--diagnostics"),
            pgLoad: process.argv.includes("--pg-load"),
        });
