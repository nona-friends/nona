import {
    mkdirSync,
    writeFileSync,
    readFileSync,
    existsSync,
    rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { witnessCases, witnessSource } from "./test262-witness-cases.mjs";
import { boundedProcess, sha256 } from "./test262-audit-helpers.mjs";
import { supportedContract } from "./test262-audit-config.mjs";
import { returnedResult } from "./test262-audit-outcomes.mjs";
import {
    auditEnvironment,
    auditEnvironmentProvenance,
} from "./test262-audit-runner.mjs";

export function observation(run) {
    const rows = run.stdout
        .split(/\r?\n/)
        .filter((line) => line.startsWith("NONA_WITNESS:"));
    if (rows.length !== 1 || run.timedOut || run.error || run.signal)
        return null;
    try {
        const value = JSON.parse(rows[0].slice("NONA_WITNESS:".length));
        if (
            !Array.isArray(value.effects) ||
            !Array.isArray(value.identity) ||
            !["normal", "throw"].includes(value.completion?.kind) ||
            run.status !== (value.completion.kind === "normal" ? 0 : 1)
        )
            return null;
        return value;
    } catch {
        return null;
    }
}
export function runWitnesses(directory, compiler, revisions) {
    directory = resolve(directory);
    compiler = resolve(compiler);
    mkdirSync(directory, { recursive: true });
    const env = auditEnvironment();
    const report = {
        schema: 1,
        outsideTest262Totals: true,
        test262Revision: supportedContract.revision,
        ...revisions,
        node: process.version,
        platform: process.platform,
        environment: auditEnvironmentProvenance(env),
        cases: [],
    };
    writeFileSync(
        join(directory, "appendix.json"),
        JSON.stringify(report, null, 2),
    );
    for (const row of witnessCases) {
        const folder = join(directory, row.id);
        mkdirSync(folder, { recursive: true });
        const { prelude, source } = witnessSource(row);
        const file = join(
            folder,
            row.mode === "module" ? "case.mjs" : "case.js",
        );
        writeFileSync(file, source);
        writeFileSync(join(folder, "prelude.js"), prelude);
        const scriptCheck = `const {Script}=require('node:vm'); const fs=require('node:fs'); try { new Script(fs.readFileSync(process.argv[1],'utf8')); } catch(e) { console.log('NONA_WITNESS:'+JSON.stringify({completion:{kind:'throw',type:e.name},effects:[],identity:[]})); process.exit(1); }`;
        const check = boundedProcess(
            process.execPath,
            row.mode === "module"
                ? ["--check", file]
                : ["-e", scriptCheck, file],
            { timeout: 5000, env, outputDirectory: join(folder, "node-parse") },
        );
        if (
            check.timedOut ||
            check.error ||
            check.signal ||
            ![0, 1].includes(check.status)
        )
            throw Error(`Node witness parsing did not complete: ${row.id}`);
        let oracle;
        if (check.status === 0) {
            const nodeFile = join(folder, "node.mjs");
            writeFileSync(nodeFile, prelude + source);
            const scriptRun = `require('node:vm').runInThisContext(require('node:fs').readFileSync(process.argv[1],'utf8'));`;
            oracle = {
                phase: "runtime",
                parse: check,
                parseSourceHash: sha256(source),
                sourceHash: sha256(prelude + source),
                process: boundedProcess(
                    process.execPath,
                    row.mode === "module"
                        ? [nodeFile]
                        : ["-e", scriptRun, nodeFile],
                    {
                        timeout: 5000,
                        env,
                        outputDirectory: join(folder, "node-runtime"),
                    },
                ),
            };
            oracle.observation = observation(oracle.process);
        } else
            oracle = {
                phase: "parse",
                sourceHash: sha256(source),
                process: check,
                observation:
                    observation(check) ||
                    (row.mode === "module" &&
                    /^SyntaxError:/m.test(check.stderr)
                        ? {
                              completion: {
                                  kind: "throw",
                                  type: "SyntaxError",
                              },
                              effects: [],
                              identity: [],
                          }
                        : null),
            };
        if (
            !oracle.observation ||
            oracle.phase !== row.expectedPhase ||
            !equal(oracle.observation.completion, row.expectedCompletion)
        )
            throw Error(`Invalid Node witness oracle: ${row.id}`);
        const image = join(
            folder,
            process.platform === "win32" ? "case.exe" : "case.native",
        );
        const result = join(folder, "compiled.json"),
            request = join(folder, "request.json");
        // A module uses scriptPrelude; scripts receive the prelude before the source.
        const input = {
            compiler,
            mode: row.mode,
            file,
            image,
            result,
            source: row.mode === "module" ? source : prelude + source,
            prelude: row.mode === "module" ? prelude : "",
        };
        writeFileSync(request, JSON.stringify(input));
        const compile = boundedProcess(
            process.execPath,
            ["scripts/test262-witness-compile.mjs", request],
            {
                timeout: 60000,
                env,
                outputDirectory: join(folder, "compile"),
            },
        );
        const compiled =
            returnedResult(compile) && existsSync(result)
                ? JSON.parse(readFileSync(result, "utf8"))
                : null;
        const native = {
            phase: "compile",
            observation: null,
            compile,
            compiled,
            sourceHash: sha256(input.source),
            preludeHash: sha256(input.prelude),
        };
        if (compiled?.ok === true && !compiled.error && !compiled.diagnostics) {
            native.phase = "runtime";
            native.process = boundedProcess(image, [], {
                timeout: 5000,
                env,
                outputDirectory: join(folder, "native-runtime"),
            });
            native.observation = observation(native.process);
        } else if (
            compiled?.ok === false &&
            !compiled.error &&
            Array.isArray(compiled.diagnostics) &&
            compiled.diagnostics.length &&
            compiled.diagnostics.every(
                (d) =>
                    d?.file === file && ["E_LEX", "E_SYNTAX"].includes(d.code),
            )
        ) {
            native.phase = "parse";
            native.observation = {
                completion: { kind: "throw", type: "SyntaxError" },
                effects: [],
                identity: [],
            };
        }
        rmSync(image, { force: true });
        report.cases.push({
            ...row,
            sourceHash: sha256(source),
            preludeHash: sha256(prelude),
            oracle,
            native,
            equivalent:
                oracle.phase === native.phase &&
                equal(oracle.observation, native.observation),
        });
        // Preserve each completed pair even if a later witness is cancelled.
        writeFileSync(
            join(directory, "appendix.json"),
            JSON.stringify(report, null, 2) + "\n",
        );
    }
    return report;
}
