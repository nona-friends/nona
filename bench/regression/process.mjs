// Shared by the suite, HTTP probes and allocation diagnostics. Importing the
// CLI here would wait for the very measurement that it is running.
import { spawn } from "node:child_process";
import {
    closeSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { measureAttempt } from "../compiler/run.mjs";
import { successful } from "./protocol.mjs";
import { hash } from "./workloads.mjs";

const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");

function outputReceipt(directory) {
    const stdout = readFileSync(join(directory, "stdout.txt"));
    const stderr = readFileSync(join(directory, "stderr.txt"));
    return {
        stdout: stdout.toString("utf8"),
        stderr: stderr.toString("utf8"),
        stdoutBytes: stdout.length,
        stderrBytes: stderr.length,
        stdoutSha256: hash(stdout),
        stderrSha256: hash(stderr),
    };
}

// Ordinary wall timings use hrtime from immediately before spawn to exit, with
// output directed to files. No GNU time rounding, polling or stderr truncation.
// Hosted measurements use Linux process groups; wait4 RSS/descendant accounting
// is deliberately a separate attempt using the existing compiler supervisor.
export async function measureDirect(config) {
    config = { ...config, directory: resolve(config.directory) };
    const { command, directory, cwd, env, timeoutSeconds } = config;
    if (!command?.length || !(timeoutSeconds > 0 && timeoutSeconds <= 900))
        throw new Error("Invalid bounded process attempt");
    mkdirSync(dirname(directory), { recursive: true });
    mkdirSync(directory);
    save(join(directory, "started.json"), {
        ...config,
        startedAt: new Date().toISOString(),
    });
    const stdout = openSync(join(directory, "stdout.txt"), "wx");
    const stderr = openSync(join(directory, "stderr.txt"), "wx");
    const start = process.hrtime.bigint();
    let child, timer, killTimer;
    let errorDetails = null;
    let timedOut = false,
        error = null,
        wallMs = null,
        status = null,
        signal = null;
    let cleanupComplete = true;
    const interrupted = [],
        cleanup = [],
        cleanupJobs = [];
    const kill = () => {
        if (!child?.pid) return;
        if (process.platform === "win32") {
            if (!timedOut && !interrupted.length) return;
            cleanupJobs.push(
                new Promise((done) => {
                    const taskkill = spawn(
                        join(
                            process.env.SystemRoot ?? "C:\\Windows",
                            "System32/taskkill.exe",
                        ),
                        ["/PID", String(child.pid), "/T", "/F"],
                        {
                            stdio: ["ignore", stdout, stderr],
                            windowsHide: true,
                        },
                    );
                    const bound = setTimeout(() => {
                        cleanupComplete = false;
                        taskkill.kill();
                        child.kill("SIGKILL");
                    }, 2000);
                    taskkill.on("error", (e) => {
                        cleanup.push(String(e));
                        cleanupComplete = false;
                        child.kill("SIGKILL");
                    });
                    taskkill.on("close", (code) => {
                        clearTimeout(bound);
                        cleanup.push({ taskkill: code });
                        if (code !== 0) {
                            cleanupComplete = false;
                            child.kill("SIGKILL");
                        }
                        done();
                    });
                }),
            );
        } else {
            try {
                process.kill(-child.pid, "SIGKILL");
                cleanup.push({ group: child.pid, signal: "SIGKILL" });
            } catch (e) {
                if (e.code !== "ESRCH") {
                    cleanupComplete = false;
                    cleanup.push(String(e));
                }
            }
        }
    };
    const interrupt = (name) => {
        interrupted.push(name);
        kill();
    };
    const onTerm = () => interrupt("SIGTERM"),
        onInt = () => interrupt("SIGINT");
    process.on("SIGTERM", onTerm);
    process.on("SIGINT", onInt);
    try {
        await new Promise((done) => {
            try {
                child = spawn(command[0], command.slice(1), {
                    cwd,
                    env,
                    stdio: ["ignore", stdout, stderr],
                    detached: process.platform !== "win32",
                    windowsHide: true,
                });
            } catch (e) {
                error = String(e);
                errorDetails = {
                    message: e.message,
                    stack: e.stack,
                    code: e.code,
                    errno: e.errno,
                    syscall: e.syscall,
                    path: e.path,
                    spawnargs: e.spawnargs,
                };
                done();
                return;
            }
            child.on("error", (e) => {
                error = String(e);
                errorDetails = {
                    message: e.message,
                    stack: e.stack,
                    code: e.code,
                    errno: e.errno,
                    syscall: e.syscall,
                    path: e.path,
                    spawnargs: e.spawnargs,
                };
            });
            child.on("exit", (code, sig) => {
                wallMs = Number(process.hrtime.bigint() - start) / 1e6;
                status = code;
                signal = sig;
                clearTimeout(timer);
                if (!timedOut && !interrupted.length) kill(); // Dispose of descendants after a successful Linux leader.
            });
            child.on("close", done);
            timer = setTimeout(() => {
                timedOut = true;
                kill();
                // A second bound handles failure of taskkill or a wedged process.
                killTimer = setTimeout(() => {
                    cleanupComplete = false;
                    child.kill("SIGKILL");
                }, 2000);
            }, timeoutSeconds * 1000);
        });
    } finally {
        clearTimeout(timer);
        clearTimeout(killTimer);
        await Promise.all(cleanupJobs);
        process.off("SIGTERM", onTerm);
        process.off("SIGINT", onInt);
        closeSync(stdout);
        closeSync(stderr);
    }
    const result = {
        status,
        signal,
        error,
        errorDetails,
        timedOut,
        interrupted,
        cleanupComplete,
        cleanup,
        cleanupScope:
            process.platform === "win32"
                ? "direct child; taskkill tree on timeout/interruption"
                : "Linux process group; independent wait4 attempt verifies descendant cleanup",
        wallMs,
        peakRssBytes: null,
        rssAvailability: "not-measured",
        ...outputReceipt(directory),
    };
    save(join(directory, "result.json"), result);
    return result;
}

export async function measureProcess(config) {
    if (
        !config.command?.length ||
        !(config.timeoutSeconds > 0 && config.timeoutSeconds <= 900)
    )
        throw new Error("Invalid bounded process attempt");
    if (process.platform !== "linux") return measureDirect(config);
    // The outer wait4/subreaper supervisor verifies cleanup even if a program
    // creates a new session. Its polling elapsed time and wrapper RSS are not
    // ordinary timing metrics: the inner Node child times only the real command.
    const directory = resolve(config.directory);
    mkdirSync(dirname(directory), { recursive: true });
    mkdirSync(directory);
    const childConfig = { ...config, directory: join(directory, "timing") };
    const configPath = join(directory, "timing-config.json");
    save(configPath, childConfig);
    save(join(directory, "started.json"), {
        ...config,
        startedAt: new Date().toISOString(),
    });
    const supervisor = await measureAttempt({
        command: [
            process.execPath,
            fileURLToPath(new URL("./run.mjs", import.meta.url)),
            "--timing-child",
            configPath,
        ],
        directory: join(directory, "supervisor"),
        cwd: config.cwd,
        env: config.env,
        timeoutSeconds: config.timeoutSeconds + 1,
    });
    const childResult = join(childConfig.directory, "result.json");
    const result = existsSync(childResult)
        ? JSON.parse(readFileSync(childResult, "utf8"))
        : {
              status: null,
              signal: supervisor.signal,
              wallMs: null,
              error: "Timing child did not write a receipt",
              timedOut: supervisor.timedOut,
              interrupted: supervisor.interrupted,
              cleanupComplete: supervisor.cleanupComplete,
          };
    for (const name of ["stdout.txt", "stderr.txt"]) {
        const source = join(childConfig.directory, name);
        copyFileSync(
            existsSync(source) ? source : join(directory, "supervisor", name),
            join(directory, name),
        );
    }
    result.cleanupComplete =
        result.cleanupComplete === true && supervisor.cleanupComplete === true;
    result.timedOut = result.timedOut || supervisor.timedOut;
    result.interrupted = [
        ...(result.interrupted ?? []),
        ...(supervisor.interrupted ?? []),
    ];
    result.error =
        result.error ||
        supervisor.error ||
        (!successful(supervisor) ? "Timing supervisor failed" : null);
    result.timingSupervisor = {
        ...supervisor,
        timingUse: "cleanup only; wrapper elapsed/RSS excluded",
    };
    result.peakRssBytes = null;
    result.rssAvailability = "not-measured";
    Object.assign(result, outputReceipt(directory));
    save(join(directory, "result.json"), result);
    return result;
}

export async function measureRss(config) {
    if (process.platform !== "linux") {
        mkdirSync(dirname(config.directory), { recursive: true });
        mkdirSync(config.directory);
        const result = {
            availability: "unavailable",
            peakRssBytes: null,
            reason: "Linux wait4/subreaper supervisor required",
            cleanupComplete: true,
        };
        save(join(config.directory, "result.json"), result);
        return result;
    }
    const result = await measureAttempt(config);
    return {
        ...result,
        availability: "available",
        rssAvailability: result.peakRssKiB > 0 ? "available" : "unavailable",
        peakRssBytes: result.peakRssKiB > 0 ? result.peakRssKiB * 1024 : null,
        timingUse:
            "RSS diagnostic only; elapsedSeconds includes supervisor polling and cleanup",
    };
}
