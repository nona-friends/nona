// Synthetic observations in the adapter's on-disk format. Keep the expected
// outcomes independent of the runner's classifiers.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { digest } from "../../scripts/test262-audit-plan.mjs";

export function tokenFor(header, row) {
    return "NONA_TEST262_" + digest(JSON.stringify([header.identity, row.id]));
}

function requestText(manifest, row, attempt) {
    const { settings, test262, platform } = manifest.provenance;
    const directory = "/attempts/" + attempt;
    return JSON.stringify({
        row,
        attempt,
        snapshot: "/sources",
        filesHash: digest(JSON.stringify(test262.files) + "\n"),
        filesPath: "/files.json",
        result: directory + "/compiled.json",
        image: directory + (platform === "win32" ? "/case.exe" : "/case"),
        options: {
            target: settings.target,
            gcStress: settings.gcStress,
            fullRuntime: settings.fullRuntime,
            unhandledRejections: settings.unhandledRejections,
        },
        token: tokenFor(manifest.header, row),
    });
}

export function observedResult(manifest, row, outcome = "pass", sequence = 1) {
    if (row.reasons.length)
        return { ...row, outcome: "skip", phase: "selection" };
    const ok = {
        status: 0,
        signal: null,
        stdout: "",
        stderr: "",
        timedOut: false,
    };
    const { header } = manifest;
    const token = tokenFor(header, row);
    const attempt = digest(
        JSON.stringify([header.execution, header.identity, row.id, sequence]),
    );
    const compiled = {
        ok: true,
        entryFile: "/sources/test/" + row.path,
        used: [
            "test/" + row.path,
            "harness/assert.js",
            "harness/sta.js",
            ...(row.metadata.flags.includes("async")
                ? ["harness/doneprintHandle.js"]
                : []),
        ],
        effectiveSourceHash: digest(token + row.path),
        preludeHash: digest(token),
        ownStrict: false,
        effectiveStrict: row.variant === "strict",
        requestHash: digest(requestText(manifest, row, attempt)),
    };
    compiled.inputHash = digest(
        JSON.stringify([
            token,
            attempt,
            compiled.requestHash,
            compiled.ownStrict,
            compiled.effectiveStrict,
            compiled.effectiveSourceHash,
            compiled.preludeHash,
            compiled.used,
        ]),
    );
    const runtime = {
        ...ok,
        stdout: token + ":ready\n",
        stderr: "full diagnostic\n",
    };
    if (outcome === "fail") {
        runtime.status = 1;
        runtime.stdout += "effect:1\neffect:2\n";
    } else if (outcome === "crash") runtime.status = -1073741819;
    else if (outcome === "timeout")
        Object.assign(runtime, {
            status: null,
            signal: "SIGTERM",
            timedOut: true,
            error: "timeout",
            errorCode: "ETIMEDOUT",
        });
    return {
        ...row,
        outcome,
        phase: "runtime",
        ...(outcome === "pass" || outcome === "fail"
            ? {
                  completion: {
                      kind: outcome === "pass" ? "normal" : "unknown",
                  },
              }
            : {}),
        compilerProcess: ok,
        compiled,
        runtime,
    };
}

export function writeAttemptFiles(directory, manifest, events) {
    const sums = [];
    for (const { attempt, result } of events) {
        if (!result || result.infrastructure || result.reasons.length) continue;
        const row = manifest.cases.find((c) => c.id === result.id);
        const put = (name, bytes) => {
            const path = "attempts/" + attempt + "/" + name;
            mkdirSync(dirname(join(directory, path)), { recursive: true });
            writeFileSync(join(directory, path), bytes);
            sums.push([path, digest(bytes)]);
        };
        put("request.json", requestText(manifest, row, attempt));
        if (
            result.compilerProcess.status === 0 &&
            !result.compilerProcess.timedOut
        )
            put("compiled.json", JSON.stringify(result.compiled));
        for (const [phase, run] of [
            ["compile", result.compilerProcess],
            ["runtime", result.runtime],
        ]) {
            if (!run) continue;
            put(phase + "/stdout", run.stdout);
            put(phase + "/stderr", run.stderr);
        }
    }
    return sums;
}
