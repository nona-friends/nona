import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

export const sha256 = (bytes) =>
    createHash("sha256").update(bytes).digest("hex");

const baselineCommit = "ef9583026ca2e8d3a7711ebc92959e4f84ad934b";
// Pin the baseline's positional ABI. Other measured revisions supply their own
// field order and buffer length, with these counters required for comparison.
const legacyFields = [
    "managedAccounted",
    "nativeRequested",
    "mapped",
    "managedAllocations",
    "managedRequestedTotal",
    "nativeAllocations",
    "builderGrowths",
    "builderCopied",
    "builderCurrent",
    "builderOldNewPeak",
    "builderFinalOverlapPeak",
    "finalCopied",
    "accountedPeak",
    "peakManaged",
    "peakNative",
    "peakBuilder",
    "mappedPeak",
    "graphManaged",
    "graphNative",
    "graphStrings",
    "censusScratch",
    "allocatedRequested",
    "allocatedRounded",
    "largeCacheBytes",
    "staleUnsweptRequested",
    "unreachableRequested",
    "unreachableRounded",
    "nativePrefixBytes",
    "peakPrefixBytes",
];

export function validateDiagnosticFields(fields) {
    if (
        !Array.isArray(fields) ||
        !fields.every((field) => typeof field === "string" && field.length > 0)
    )
        throw new Error("Invalid compiler diagnostic fields");
    const names = new Set(fields);
    if (names.size !== fields.length)
        throw new Error("Duplicate compiler diagnostic fields");
    for (const field of legacyFields)
        if (!names.has(field))
            throw new Error("Missing compiler diagnostic field: " + field);
}

export function compilerDiagnosticSource(source, fields, compilerCommit) {
    if (
        compilerCommit === baselineCommit &&
        !isDeepStrictEqual(fields, legacyFields)
    )
        throw new Error(
            "Compiler diagnostic field ABI differs from the pinned baseline",
        );
    validateDiagnosticFields(fields);
    return (mode) => diagnosticSource(source, mode, fields).source;
}

/** Insert statements only; never wrap the fixture in a function or rewrite its
 * declarations. Failing anchors are intentional protection against fixture drift. */
export function diagnosticSource(source, mode, fields) {
    if (!["events", "census", "collect", "verify"].includes(mode))
        throw new Error("Unknown diagnostic mode " + mode);
    const edits = [];
    function insert(anchor, code, after = false) {
        const at = source.indexOf(anchor);
        if (at < 0 || source.indexOf(anchor, at + anchor.length) !== -1)
            throw new Error(
                "Fixture anchor must occur exactly once: " + anchor,
            );
        edits.push({
            at: at + (after ? anchor.length : 0),
            code: "\n" + code + "\n",
        });
    }
    const begin = (name) => `__jm.begin(${JSON.stringify(name)});`;
    const end = (name, root) =>
        `__jm.end(${JSON.stringify(name)}${mode === "events" ? "" : ", " + root});`;
    insert("const records = [];", begin("generate"));
    insert(
        'mkdirSync("../build", { recursive: true });',
        end("generate", "records"),
    );
    insert("let t = performance.now();", begin("stringify"));
    insert(
        "const tStringify = performance.now() - t;",
        end("stringify", "text") + begin("write"),
        true,
    );
    insert(
        "writeFileSync(file, text);",
        end("write", "text") + begin("read"),
        true,
    );
    insert(
        "const tRead = performance.now() - t;",
        end("read", "read") + begin("parse"),
        true,
    );
    insert(
        "const tParse = performance.now() - t;",
        end("parse", "parsed") + begin("pretty"),
        true,
    );
    insert(
        "const tPretty = performance.now() - t;",
        end("pretty", "pretty"),
        true,
    );
    let body = source;
    for (const edit of edits.sort((a, b) => b.at - a.at))
        body = body.slice(0, edit.at) + edit.code + body.slice(edit.at);
    const prefix = `${mode === "verify" ? 'import {writeFileSync as __jmWrite} from "node:fs";' : ""}
const __jm = (() => {
    const native = globalThis.__nonaMemoryDiagnostic;
    const out = new Uint32Array(${fields.length * 2});
    const names = ${JSON.stringify(fields)};
    const mode = ${JSON.stringify(mode)};
    let started = 0;
    function snapshot(command, root) {
        if (!native) return null;
        native(out, command, root);
        if (command === 1) return null;
        const result = {};
        for (let i=0;i<names.length;i++) result[names[i]] = out[i*2] + out[i*2+1]*4294967296;
        return result;
    }
    function hash(text) {
        let h = 2166136261;
        for (let i=0;i<text.length;i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
        return h >>> 0;
    }
    function emit(data) { console.error("@json-memory " + JSON.stringify(data)); }
    return {
        begin(name) {
            emit({event:"begin",phase:name,at:Date.now()});
            if (mode === "events") snapshot(1);
            started = performance.now();
        },
        end(name, root) {
            const elapsedMs = performance.now() - started;
            const at = Date.now();
            const before = snapshot(0);
            const census = mode === "census" ? snapshot(2, root) : null;
            const collected = mode === "collect" ? snapshot(3, root) : null;
            let outputHash = null;
            if (mode === "verify") {
                const full = typeof root === "string" ? root : JSON.stringify(root);
                outputHash = hash(full);
                ${mode === "verify" ? '__jmWrite("verify-" + name + ".json", full);' : ""}
            }
            emit({event:"end",phase:name,at,elapsedMs,before,census,collected,outputHash});
        }
    };
})();
`;
    return { source: prefix + body, edits, prefix };
}

/** Current RSS samples and markers from the SAME process. Sampling is a lower
 * bound; allocation-event peaks also cover calls shorter than the interval. */
export async function sampleProcess(command, args, options = {}) {
    const {
        cwd,
        env,
        intervalMs = 5,
        timeoutMs = 600000,
        evidencePath,
    } = options;
    const child = spawn(command, args, {
        cwd,
        env: { ...process.env, ...env },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
        stderr = "",
        failure;
    const samples = [];
    child.stdout.setEncoding("utf8").on("data", (part) => {
        stdout += part;
    });
    child.stderr.setEncoding("utf8").on("data", (part) => {
        stderr += part;
    });
    child.on("error", (error) => {
        failure = error;
    });
    const timer = setInterval(() => {
        if (process.platform !== "linux") return;
        try {
            const status = readFileSync(`/proc/${child.pid}/status`, "utf8");
            const match = /^VmRSS:\s+(\d+) kB/m.exec(status);
            if (match)
                samples.push({ at: Date.now(), rss: Number(match[1]) * 1024 });
        } catch {
            /* Process exited between poll and read. */
        }
    }, intervalMs);
    const timeout = setTimeout(() => {
        failure = new Error("Diagnostic process timed out");
        child.kill();
    }, timeoutMs);
    try {
        const [code, signal] = await new Promise((resolve) =>
            child.on("close", (...result) => resolve(result)),
        );
        // Persist raw evidence before throwing, including truncated/invalid markers.
        if (evidencePath)
            writeFileSync(
                evidencePath,
                JSON.stringify(
                    {
                        stdout,
                        stderr,
                        samples,
                        intervalMs,
                        code,
                        signal,
                        error: failure?.message ?? null,
                    },
                    null,
                    2,
                ) + "\n",
            );
        if (failure || code !== 0)
            throw (
                failure ??
                new Error(`Child exited ${code}/${signal}: ${stderr}`)
            );
        const markers = stderr
            .split(/\r?\n/)
            .filter((line) => line.startsWith("@json-memory "))
            .map((line) => JSON.parse(line.slice(13)));
        return { stdout, stderr, samples, markers, intervalMs };
    } finally {
        clearInterval(timer);
        clearTimeout(timeout);
        if (child.exitCode === null && child.signalCode === null) child.kill();
    }
}
