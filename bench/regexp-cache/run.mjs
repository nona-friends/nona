import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    appendFileSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { measure, machine, root } from "../lib/measure.mjs";
import { verifyCheckout } from "../regexp-capture/revisions.mjs";
import { measurementOrder, sourcePin } from "../../scripts/string-profile.mjs";
import { boundaryWorkloads } from "./workload.mjs";
import { verifyPackages } from "./packages.mjs";
import { normalize, verifyReplica } from "./replica.mjs";
import { regexpVmCacheSource } from "./experiment.mjs";
import { syntheticSource, retained } from "./probe.mjs";
import {
    criteria,
    fixtures,
    report,
    evaluate,
    summarizeCase,
    validateProfile,
} from "./report.mjs";

if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    process.env.SCALE !== "1"
)
    throw new Error("Requires hosted Linux x64 at SCALE=1");
for (const key of Object.keys(process.env))
    if (key.startsWith("NONA_") || key === "NODE_OPTIONS")
        delete process.env[key];
const baseline = resolve(process.argv[2]),
    candidate = resolve(process.argv[3]);
const manifest = {
    driver: verifyCheckout(root, sourcePin(process.env.GITHUB_SHA)),
    baseline: verifyCheckout(
        baseline,
        "4fdcedcce9a754920ad0d3e57cdf78fd38fe359e",
    ),
    candidate: verifyCheckout(
        candidate,
        "305c780edb8991ab9264befed8ced23fadf574b5",
    ),
    run: `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT}`,
    scale: 1,
    criteria,
    warmups: 1,
    node: process.version,
    machine: machine(),
    files: {},
    images: {},
};
const real = join(root, "bench/real");
const digest = (file) =>
    createHash("sha256").update(readFileSync(file)).digest("hex");
const packages = (dir) => ({
    "package.json": readFileSync(join(dir, "package.json")),
    "package-lock.json": readFileSync(join(dir, "package-lock.json")),
});
const verified = verifyPackages(
    packages(root),
    packages(baseline),
    packages(candidate),
);
Object.assign(manifest.files, verified.files);
manifest.compilerPackages = verified.measured;
for (const file of fixtures.map((f) => "bench/real/" + f)) {
    const hash = digest(join(root, file));
    for (const ref of [baseline, candidate])
        assert.equal(digest(join(ref, file)), hash, file);
    manifest.files[file] = hash;
}
for (const [pkg, version, entry] of [
    ["lodash", "4.17.21", "lodash.js"],
    ["marked", "12.0.2", "lib/marked.esm.js"],
]) {
    const dir = join(real, "vendor", pkg);
    assert.equal(
        JSON.parse(readFileSync(join(dir, "package.json"))).version,
        version,
    );
    manifest.files[pkg + "@" + version] = digest(join(dir, entry));
}
const vmFile = "dist/src/runtime/regexp-vm-source.js";
const original = await import(pathToFileURL(join(baseline, vmFile)));
const experiment = await import(pathToFileURL(join(candidate, vmFile)));
const { runtimeRegexpVm } = await import(
    pathToFileURL(join(candidate, "dist/src/lib/sources.generated.js"))
);
manifest.candidateVmSha256 = createHash("sha256")
    .update(runtimeRegexpVm)
    .digest("hex");
// The diagnostic baseline uses the instrumentable clear policy. Check it
// against the integrated implementation before attributing costs to it.
assert.ok(
    normalize(original.regexpVmSource).replace(
        "returnlastCompiled;",
        "{returnlastCompiled}",
    ) === normalize(experiment.regexpVmSource),
    "Clear policy differs from the pinned baseline",
);
const policies = { baseline: "clear", candidate: "protect" };
manifest.indicesSha256 = {};
for (const policy of Object.values(policies))
    for (const pass of ["timing", "counts", "memory"])
        manifest.indicesSha256[policy + "." + pass] = verifyReplica(
            regexpVmCacheSource(policy, pass),
            experiment.regexpVmCacheSource(policy, pass),
            pass,
        );

const out = join(root, "work/regexp-cache"),
    bin = join(root, "work/cache-images");
mkdirSync(join(root, "work"), { recursive: true });
mkdirSync(out);
mkdirSync(bin);
const save = (name, data) =>
    writeFileSync(
        join(out, name + ".json"),
        JSON.stringify(data, null, 2) + "\n",
    );
const raw = (name, data) =>
    appendFileSync(join(out, name + ".jsonl"), JSON.stringify(data) + "\n");
save("manifest", manifest);
const images = new Map();
function programs(name) {
    if (images.has(name)) return images.get(name);
    const synthetic = name === "synthetic";
    const input = synthetic ? name : join(real, name);
    const node = synthetic ? join(bin, "synthetic.mjs") : input;
    if (synthetic) writeFileSync(node, syntheticSource(null, "timing"));
    const commands = { node: [process.execPath, node] };
    for (const [runtime, policy] of Object.entries(policies)) {
        for (const pass of ["timing", "counts", "memory"]) {
            const id = [name, runtime, pass].join(".");
            const executable = join(bin, id);
            const checkout =
                runtime === "baseline" && pass === "timing"
                    ? baseline
                    : candidate;
            execFileSync(
                process.execPath,
                [
                    join(root, "bench/regexp-cache/build.mjs"),
                    join(checkout, "dist"),
                    input,
                    executable,
                    policy,
                    pass,
                ],
                { timeout: 600000, stdio: "inherit" },
            );
            manifest.images[id] = {
                compiler:
                    checkout === baseline
                        ? manifest.baseline
                        : manifest.candidate,
                policy,
                pass,
                sha256: digest(executable),
            };
            commands[runtime + "." + pass] = [executable];
            save("manifest", manifest);
        }
    }
    images.set(name, commands);
    return commands;
}

const results = [];
function compare(name, args = [], requests) {
    const id = name === "synthetic" ? args.join("/") : name;
    console.log("Measuring", id);
    const commands = programs(name);
    const samples = [],
        diagnostics = {};
    let check, keys;
    function run(runtime, round, pass = "timing", control) {
        const [cmd, ...prefix] =
            commands[runtime === "node" ? runtime : runtime + "." + pass];
        const result = measure(cmd, [
            ...prefix,
            ...args,
            ...(control === undefined ? [] : [control]),
        ]);
        raw(pass, { id, runtime, round, control, ...result });
        assert.equal(result.rc, 0, id + " " + result.stderr);
        const lines = result.stdout
            .trim()
            .split(/\r?\n/)
            .map((line) => JSON.parse(line));
        assert.equal(lines.length, pass === "timing" ? 1 : 2);
        const { check: receipt, ...phases } = lines[0];
        assert.ok(Number.isSafeInteger(receipt));
        check ??= receipt;
        assert.equal(receipt, check, id + " checksum");
        keys ??= Object.keys(phases).sort();
        assert.deepEqual(Object.keys(phases).sort(), keys);
        if (pass !== "timing") return lines[1];
        // GNU time can report zero pages for very short synthetic runs.
        // Only fixture RSS enters the policy decision.
        assert.ok(result.wall > 0);
        if (name !== "synthetic") assert.ok(result.rss > 0);
        samples.push({
            runtime,
            round,
            check,
            phases,
            processMs: result.wall * 1000,
            rssMiB: result.rss,
        });
    }
    for (let round = -1; round < criteria.runs; round++)
        for (const runtime of measurementOrder(round)) run(runtime, round);
    for (const runtime of Object.keys(policies)) {
        const profile = run(runtime, null, "counts");
        const memory = retained(
            (control) => run(runtime, null, "memory", control),
            args[3] !== "compile",
        );
        const costs = validateProfile(
            profile,
            memory.populated.residentPairs,
            requests,
        );
        diagnostics[runtime] = {
            ...profile,
            costs,
            cacheOnly: memory.cacheOnly.total,
            includingSearch: memory.includingSearch.total,
        };
        raw("retained", { id, runtime, ...memory });
    }
    results.push(summarizeCase(id, samples, diagnostics));
    save("summary", results);
}
for (const file of fixtures) compare(file);
for (const { size, access, sharedSources, trace } of boundaryWorkloads()) {
    for (const mode of ["compile", "exec"])
        compare(
            "synthetic",
            [String(size), access, sharedSources ? "shared" : "distinct", mode],
            trace.length,
        );
}
assert.equal(results.length, 75);
const decision = evaluate(results);
save("decision", decision);
writeFileSync(join(out, "report.md"), report(results, decision));
