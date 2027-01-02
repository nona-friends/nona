// Platform-independent frozen inventory. Sharding never changes dispositions.
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { supportedContract } from "./test262-audit-config.mjs";

export const digest = (value) =>
    createHash("sha256").update(value).digest("hex");
export const emptyFilters = {
    group: "",
    pathFilter: "",
    excludePathFilters: [],
    excludeFeatures: [],
    directOnly: false,
    fileList: null,
};
export const shardCount = 32;
export const executionSettings = {
    node: "v26.9.0",
    compileTimeout: 60000,
    runtimeTimeout: 30000,
    gcStress: false,
    fullRuntime: false,
};
// A frozen selection may be executed more than once. Bind evidence to the
// workflow execution, while leaving selection/comparison fingerprints stable.
export function hostedExecution(env = process.env) {
    const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = env;
    if (
        !/^[1-9][0-9]*$/.test(run ?? "") ||
        !/^[1-9][0-9]*$/.test(attempt ?? "")
    )
        throw Error(
            "GitHub run ID and attempt required for audit execution identity",
        );
    return `github:${run}:${attempt}`;
}
export function exactSHA(value) {
    if (typeof value !== "string" || !/^[a-f0-9]{40}$/.test(value))
        throw Error("Full lowercase commit SHA required");
    return value;
}
export function validatePlan(plan) {
    exactSHA(plan.compiler);
    exactSHA(plan.tooling);
    if (
        plan.schema !== 1 ||
        plan.test262 !== supportedContract.revision ||
        !equal(plan.config, supportedContract) ||
        !equal(plan.filters, emptyFilters) ||
        !equal(plan.execution, executionSettings) ||
        plan.shards !== shardCount ||
        !Array.isArray(plan.cases) ||
        !plan.cases.length ||
        new Set(plan.cases.map((row) => row.id)).size !== plan.cases.length
    )
        throw Error("Incompatible frozen audit selection");
    return plan;
}
// Keep the exact field order and bytes shared by freeze and offline recovery.
export function frozenPlan(compiler, tooling, cases) {
    return validatePlan({
        schema: 1,
        compiler,
        tooling,
        test262: supportedContract.revision,
        config: supportedContract,
        filters: emptyFilters,
        execution: executionSettings,
        shards: shardCount,
        cases,
    });
}
export const planBytes = (plan) => JSON.stringify(plan, null, 2) + "\n";

const isDigest = (value) =>
    typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function digestMap(files) {
    return (
        files &&
        typeof files === "object" &&
        !Array.isArray(files) &&
        Object.keys(files).length > 0 &&
        Object.entries(files).every(
            ([name, hash]) => name.length > 0 && isDigest(hash),
        )
    );
}

export function validToolchain({ compiler, node, tools }) {
    if (!tools || typeof tools !== "object" || Array.isArray(tools))
        return false;
    // The runner records adapter scripts directly and the YAML package as
    // a nested tree. Native hashes may legitimately differ across platforms.
    const { yaml, ...scripts } = tools;
    return (
        digestMap(compiler?.inputs) &&
        digestMap(compiler?.outputs) &&
        isDigest(node?.executableHash) &&
        digestMap(scripts) &&
        (yaml === undefined || digestMap(yaml))
    );
}

export function verifyShardProvenance(provenance, plan, planHash) {
    const { files, blobs } = provenance.test262;
    if (
        !validToolchain(provenance) ||
        provenance.compiler.revision !== plan.compiler ||
        provenance.toolingRevision !== plan.tooling ||
        provenance.arch !== "x64" ||
        !["linux", "win32"].includes(provenance.platform) ||
        provenance.settings.target !== provenance.platform + "-x64" ||
        provenance.test262.revision !== plan.test262 ||
        !files["harness/assert.js"] ||
        !files["harness/sta.js"] ||
        Object.keys(files).length !== Object.keys(blobs).length ||
        Object.keys(files).some(
            (path) =>
                !isDigest(files[path]) ||
                typeof blobs[path] !== "string" ||
                !/^[a-f0-9]{40}$/.test(blobs[path]),
        ) ||
        !equal(provenance.config, plan.config) ||
        !equal(provenance.filters, plan.filters) ||
        provenance.node?.version !== plan.execution.node ||
        Object.entries(plan.execution).some(
            ([key, value]) =>
                key !== "node" && provenance.settings[key] !== value,
        ) ||
        provenance.selection?.shards !== plan.shards ||
        provenance.selection?.hash !== planHash
    )
        throw Error("Incompatible hosted shard provenance/selection");
}
export function partitionCases(cases, plan, index) {
    validatePlan(plan);
    if (!equal(cases, plan.cases))
        throw Error("Frozen selection differs from pinned source inventory");
    if (!Number.isInteger(index) || index < 0 || index >= plan.shards)
        throw Error("Invalid audit shard index");
    return cases.filter((_, position) => position % plan.shards === index);
}
export function verifyHosted(
    env = process.env,
    platform = process.platform,
    arch = process.arch,
    node = process.version,
) {
    if (
        env.NONA_RUNNER_ENVIRONMENT !== "github-hosted" ||
        arch !== "x64" ||
        !["linux", "win32"].includes(platform) ||
        env.RUNNER_ARCH !== "X64" ||
        node !== executionSettings.node
    )
        throw Error(
            "GitHub-hosted Linux/Windows x64 required; no local fallback",
        );
}
