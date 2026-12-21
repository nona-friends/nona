// Linux-only, tiny targeted traces. Never use QEMU wall time as a timing result.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
    createReadStream,
    mkdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { resolve, dirname } from "node:path";
import { cases, sourceFor } from "./matrix.mjs";
import { traceEnvironment, traceReader } from "./trace-reader.mjs";
import { measure, root, machine, versions } from "../lib/measure.mjs";
import { lastJson } from "../lib/stats.mjs";

if (process.platform !== "linux" || process.arch !== "x64")
    throw new Error("trace.mjs requires a Linux x64 host with qemu-x86_64");
const args = process.argv.slice(2);
const option = (name, fallback) => {
    const at = args.indexOf(name);
    if (at < 0) return fallback;
    const value = args[at + 1];
    if (!value || value.startsWith("--")) throw new Error(`missing ${name}`);
    args.splice(at, 2);
    return value;
};
const out = resolve(option("--out", "work/calls-trace"));
const iterations = Number(option("--iterations", "30"));
const only = option(
    "--only",
    "shared-1,shared-5,nested-1,nested-2,nested-3,nested-5,lookup-3,preread-3,getter-lookup,getter-call,direct-args-2-params-2,indirect-args-2-params-2,receiver-method-bound",
).split(",");
if (
    args.length ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    iterations > 300 ||
    only.some((id) => !cases.some((entry) => entry.id === id))
)
    throw new Error("invalid trace options (iterations must be 1..300)");
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const qemu = execFileSync("qemu-x86_64", ["--version"], {
    encoding: "utf8",
}).trim();
const results = [];
const save = (complete, error) =>
    writeFileSync(
        resolve(out, "trace-summary.json"),
        JSON.stringify(
            {
                complete,
                error,
                iterations,
                sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
                    encoding: "utf8",
                    cwd: root,
                }).trim(),
                machine: machine(),
                traceEnvironment,
                versions: versions(),
                qemu,
                readerSha256: hash(
                    readFileSync(resolve(root, "bench/calls/trace-reader.mjs")),
                ),
                attribution:
                    "per-build source-site labels; method cache first-level misses, icGet slow path, method eligibility fallback, and code-identity guard misses are distinct",
                cases: results,
            },
            null,
            2,
        ) + "\n",
    );
try {
    for (const entry of cases.filter((entry) => only.includes(entry.id))) {
        const dir = resolve(out, entry.id);
        mkdirSync(dir, { recursive: true });
        const script = resolve(dir, "input.js"),
            binary = resolve(dir, "program");
        const map = resolve(dir, "symbols.json"),
            log = resolve(dir, "qemu.log");
        writeFileSync(script, sourceFor(entry, iterations));
        const buildArgs = [
            resolve(root, "dist/cli.js"),
            "build",
            script,
            "-o",
            binary,
            "--target",
            "linux-x64",
            "--print-asm",
        ];
        const env = {
            NONA_CACHE: "0",
            NONA_NO_INLINE: "",
            NONA_ELF_MAP: map,
            NONA_FN_NAMES: resolve(dir, "functions.txt"),
            CALL_TARGET: "",
            NODE_OPTIONS: "",
        };
        const build = measure(process.execPath, buildArgs, {
            cwd: root,
            env,
            timeout: 120000,
        });
        writeFileSync(
            resolve(dir, "build.json"),
            JSON.stringify(
                { command: [process.execPath, ...buildArgs], env, ...build },
                null,
                2,
            ),
        );
        if (build.rc !== 0)
            throw new Error(`${entry.id}: build failed: ${build.stderr}`);
        writeFileSync(resolve(dir, "assembly.txt"), build.stdout);
        const reader = traceReader(JSON.parse(readFileSync(map, "utf8")));
        const command = ["-d", "in_asm,exec,nochain", "-D", log];
        if (
            entry.family === "arity" &&
            /^qemu-x86_64 version 8\.2\./.test(qemu)
        )
            command.push("-dfilter", reader.addressFilter());
        command.push(binary);
        const run = await new Promise((accept, reject) => {
            const child = spawn("qemu-x86_64", command, {
                cwd: root,
                env: traceEnvironment,
                stdio: ["ignore", "pipe", "pipe"],
            });
            let stdout = "",
                stderr = "",
                limited = false;
            const timer = setTimeout(() => {
                limited = true;
                child.kill("SIGKILL");
            }, 30000);
            const sizeTimer = setInterval(() => {
                try {
                    if (statSync(log).size > 64 * 1024 * 1024) {
                        limited = true;
                        child.kill("SIGKILL");
                    }
                } catch {}
            }, 100);
            child.stdout.on("data", (chunk) => {
                stdout += chunk;
            });
            child.stderr.on("data", (chunk) => {
                stderr += chunk;
            });
            child.on("error", (error) => {
                clearTimeout(timer);
                clearInterval(sizeTimer);
                reject(error);
            });
            child.on("close", (rc, signal) => {
                clearTimeout(timer);
                clearInterval(sizeTimer);
                accept({ rc, signal, stdout, stderr, limited });
            });
        });
        writeFileSync(
            resolve(dir, "run.json"),
            JSON.stringify(
                {
                    command: ["qemu-x86_64", ...command],
                    env: traceEnvironment,
                    ...run,
                },
                null,
                2,
            ),
        );
        const metrics = lastJson(run.stdout);
        if (
            run.limited ||
            run.rc !== 0 ||
            metrics?.check !== entry.expected(iterations) ||
            (entry.getter && metrics.reads !== iterations)
        )
            throw new Error(
                `${entry.id}: bounded trace failed or checksum mismatch`,
            );

        for await (const line of createInterface({
            input: createReadStream(log),
            crlfDelay: Infinity,
        }))
            reader.line(line);
        const counts = reader.result();
        if (!counts.executions || !counts.lookups.some((site) => site.entries))
            throw new Error("empty trace");
        results.push({
            id: entry.id,
            counts,
            checksums: Object.fromEntries(
                [script, binary, map, log].map((file) => [
                    file.slice(dir.length + 1),
                    hash(readFileSync(file)),
                ]),
            ),
        });
        save(false);
        console.log(`${entry.id}: per-site counts retained`);
    }
    save(true);
} catch (error) {
    save(false, String(error));
    throw error;
}
