// Synthetic observations in the adapter's on-disk format. Keep the expected
// outcomes independent of the runner's classifiers.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { digest } from "../../scripts/test262-audit-plan.mjs";

export function tokenFor(header, row) {
    return "NONA_TEST262_" + digest(JSON.stringify([header.identity, row.id]));
}

export function observedResult(header, row, outcome = "pass") {
    if (row.reasons.length)
        return { ...row, outcome: "skip", phase: "selection" };
    const ok = {
        status: 0,
        signal: null,
        stdout: "",
        stderr: "",
        timedOut: false,
    };
    const token = tokenFor(header, row);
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
        compiled: {
            ok: true,
            entryFile: "/sources/test/" + row.path,
            used: ["test/" + row.path, "harness/assert.js", "harness/sta.js"],
            effectiveSourceHash: digest(token + row.path),
            preludeHash: digest(token),
            effectiveStrict: row.variant === "strict",
        },
        runtime,
    };
}

export function writeAttemptFiles(directory, manifest, events) {
    const { settings, test262 } = manifest.provenance;
    const filesHash = digest(JSON.stringify(test262.files) + "\n");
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
        put(
            "request.json",
            JSON.stringify({
                row,
                snapshot: "/sources",
                filesHash,
                filesPath: "/files.json",
                result: "/attempts/" + attempt + "/compiled.json",
                image:
                    "/attempts/" +
                    attempt +
                    (manifest.provenance.platform === "win32"
                        ? "/case.exe"
                        : "/case"),
                options: {
                    target: settings.target,
                    gcStress: settings.gcStress,
                    fullRuntime: settings.fullRuntime,
                    unhandledRejections: settings.unhandledRejections,
                },
                token: tokenFor(manifest.header, row),
            }),
        );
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
