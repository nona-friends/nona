import {
    detectHostTarget,
    getTarget,
    supportedNativeTargets,
} from "./target.js";
import { compilerFingerprint, fileBaseImageCache } from "./cache.js";
import { buildStageCache } from "./incremental-cache-history.js";
import { sourceContentHash } from "./incremental-cache-keys.js";
import type {
    InvalidationReason,
    StageStatistics,
} from "./incremental-cache.js";
import {
    readFileSync,
    writeFileSync,
    renameSync,
    unlinkSync,
    mkdirSync,
    realpathSync,
    statSync,
    existsSync,
} from "node:fs";
import { resolve, dirname, basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { compile } from "./compiler.js";
import { NodeResolver } from "./frontend/node-resolution.js";
import { hostFileSystem, nativePath } from "./frontend/commonjs.js";
import { position } from "./source.js";
import { nonaVersion } from "./version.js";

const help =
    "Nona " +
    nonaVersion +
    " — JavaScript subset to native executables\n" +
    "Usage: nona build <input.js|package directory> -o <output> [--target " +
    supportedNativeTargets.join("|") +
    "] [--module]\n" +
    "       [--conditions name]... [--full-runtime] [--link part,...] [--print-link]\n" +
    "       [--cache-stats] [--cache-cleanup]\n" +
    "       [--call-stats] [--coverage dir] [--gc-profile path] [--print-asm]\n" +
    "       [--subsystem console|windows] [--icon app.ico] [--manifest app.manifest]\n" +
    "       [--version-info version.json]\n       (.mjs inputs are compiled as modules)\n       nona --help | --version\n";
function canonical(path: string): string {
    const absolute = resolve(path);
    if (existsSync(absolute)) {
        const real = realpathSync(absolute);
        return process.platform === "win32" ? real.toLowerCase() : real;
    }
    const parent = dirname(absolute);
    const result =
        parent === absolute
            ? absolute
            : join(canonical(parent), basename(absolute));
    return process.platform === "win32" ? result.toLowerCase() : result;
}
function assertDifferent(inputs: ReadonlySet<string>, output: string): void {
    const path = canonical(output),
        identity = existsSync(output)
            ? statSync(output, { bigint: true })
            : undefined;
    for (const input of inputs) {
        if (canonical(input) === path)
            throw new Error(
                "Output must not overwrite compilation input " + input,
            );
        if (identity !== undefined && existsSync(input)) {
            const source = statSync(input, { bigint: true });
            if (source.dev === identity.dev && source.ino === identity.ino)
                throw new Error(
                    "Output is an alias of compilation input " + input,
                );
        }
    }
}
export function main(args: string[]): number {
    let temporary: string | undefined;
    try {
        if (args.length === 1 && args[0] === "--help") {
            process.stdout.write(help);
            return 0;
        }
        if (args.length === 1 && args[0] === "--version") {
            process.stdout.write(nonaVersion + "\n");
            return 0;
        }
        if (args[0] !== "build")
            throw new Error("Expected build command; use --help");
        let inputArg = args[1];
        if (!inputArg || inputArg.startsWith("-"))
            throw new Error("An input JavaScript file is required");
        let outputArg: string | undefined,
            coverage: string | undefined,
            gcProfile: string | undefined,
            icon: string | undefined,
            manifest: string | undefined,
            versionInfo: string | undefined,
            subsystem: "console" | "windows" | undefined,
            target: string | undefined = detectHostTarget(),
            module = inputArg.endsWith(".mjs"),
            fullRuntime = false,
            callStats = false,
            printAsm = false,
            printLink = false,
            cacheStats = false,
            cacheCleanup = false;
        const linkParts: string[] = [];
        const seen = new Set<string>(),
            conditions: string[] = [];
        for (let i = 2; i < args.length; i += 2) {
            const flag = args[i]!,
                value = args[i + 1];
            if (
                flag === "--module" ||
                flag === "--full-runtime" ||
                flag === "--call-stats" ||
                flag === "--print-asm" ||
                flag === "--print-link" ||
                flag === "--cache-stats" ||
                flag === "--cache-cleanup"
            ) {
                if (seen.has(flag))
                    throw new Error("Duplicate option: " + flag);
                seen.add(flag);
                if (flag === "--module") module = true;
                else if (flag === "--call-stats") callStats = true;
                else if (flag === "--print-asm") printAsm = true;
                else if (flag === "--print-link") printLink = true;
                else if (flag === "--cache-stats") cacheStats = true;
                else if (flag === "--cache-cleanup") cacheCleanup = true;
                else fullRuntime = true;
                i--;
                continue;
            }
            if (flag === "--link" || flag.startsWith("--link=")) {
                const list = flag === "--link" ? value : flag.slice(7);
                if (!list || list.startsWith("-"))
                    throw new Error("Missing value for --link");
                linkParts.push(
                    ...list
                        .split(",")
                        .map((part) => part.trim())
                        .filter(Boolean),
                );
                if (flag !== "--link") i--;
                continue;
            }
            if (flag === "--conditions" || flag === "-C") {
                if (!value || value.startsWith("-"))
                    throw new Error("Missing value for " + flag);
                conditions.push(value);
                continue;
            }
            if (flag.startsWith("--conditions=")) {
                if (flag.length === 13)
                    throw new Error("Missing value for --conditions");
                conditions.push(flag.slice(13));
                i--;
                continue;
            }
            if (
                ![
                    "-o",
                    "--target",
                    "--subsystem",
                    "--icon",
                    "--manifest",
                    "--version-info",
                    "--coverage",
                    "--gc-profile",
                ].includes(flag)
            )
                throw new Error("Unknown option: " + flag);
            if (seen.has(flag)) throw new Error("Duplicate option: " + flag);
            seen.add(flag);
            if (!value || value.startsWith("-"))
                throw new Error("Missing value for " + flag);
            if (flag === "-o") outputArg = value;
            else if (flag === "--coverage") coverage = value;
            else if (flag === "--gc-profile") gcProfile = value;
            else if (flag === "--icon") icon = value;
            else if (flag === "--manifest") manifest = value;
            else if (flag === "--version-info") versionInfo = value;
            else if (flag === "--subsystem") {
                if (value !== "console" && value !== "windows")
                    throw new Error("Unsupported subsystem: " + value);
                subsystem = value;
            } else target = value;
        }
        // --print-asm and --print-link alone only print; with -o they also write the executable.
        if (!outputArg && !printAsm && !printLink)
            throw new Error("Output is required (-o <output>)");
        if (target === undefined)
            throw new Error(
                "Unsupported native host; supply --target explicitly",
            );
        const descriptor = getTarget(target);
        if (!descriptor) throw new Error("Unsupported target: " + target);
        // One collection for physical reads by resolution, compilation and CLI resources.
        // Builtin and synthesized module IDs never pass through these read boundaries.
        const inputs = new Set<string>();
        const onReadFile = (path: string) => {
            inputs.add(resolve(path));
        };
        const readText = (path: string) => {
            const text = readFileSync(resolve(path), "utf8");
            onReadFile(path);
            return text;
        };
        const readBytes = (path: string) => {
            const bytes = readFileSync(resolve(path));
            onReadFile(path);
            return bytes;
        };
        // A package directory builds its command ("bin") or its main module.
        if (
            statSync(resolve(inputArg), {
                throwIfNoEntry: false,
            })?.isDirectory()
        ) {
            const directory = resolve(inputArg).split("\\").join("/"),
                resolver = new NodeResolver(
                    hostFileSystem(
                        { readFileSync, statSync, realpathSync },
                        onReadFile,
                    ),
                );
            const entry = resolver.packageEntry(
                directory.startsWith("/") ? directory : "/" + directory,
            );
            if (entry === undefined)
                throw new Error(
                    "The directory " +
                        inputArg +
                        ' has no package.json "bin" or "main" file and no index.js',
                );
            inputArg = nativePath(entry);
            if (inputArg.endsWith(".mjs")) module = true;
        }
        const input = resolve(inputArg),
            output = outputArg === undefined ? undefined : resolve(outputArg),
            source = readText(input);
        if (output !== undefined) assertDifferent(inputs, output);
        if (subsystem !== undefined && target !== "win32-x64")
            throw new Error("--subsystem requires --target win32-x64");
        let versionFields;
        if (versionInfo !== undefined) {
            try {
                versionFields = JSON.parse(readText(versionInfo));
            } catch (error) {
                throw new Error(
                    "Cannot read version information " +
                        versionInfo +
                        ": " +
                        (error instanceof Error
                            ? error.message
                            : String(error)),
                );
            }
            if (
                versionFields === null ||
                typeof versionFields !== "object" ||
                Array.isArray(versionFields)
            )
                throw new Error("Version information must be a JSON object");
        }
        // All persistent stages share the existing location and disabling controls.
        const stages = buildStageCache(canonical(input));
        const frontendCache = stages.supported
            ? {
                  store: stages,
                  freshReader: stages.get,
                  compiler: {
                      version: nonaVersion,
                      // An empty build cannot form a persistent key.
                      build:
                          stages.enabled === false ? "" : compilerFingerprint(),
                  },
                  hash: sourceContentHash,
              }
            : undefined;
        stages.recordRead("parsing", "source", Buffer.byteLength(source));
        const runtimeBase: StageStatistics & {
            memoryHits: number;
            diskHits: number;
        } = {
            hits: 0,
            misses: 0,
            bypasses: 0,
            reasons: {},
            bytesRead: { source: 0, metadata: 0, cache: 0 },
            memoryHits: 0,
            diskHits: 0,
        };
        let diskReason: InvalidationReason | undefined;
        const baseCache =
            process.env.NONA_CACHE === "0"
                ? undefined
                : fileBaseImageCache(undefined, (bytes, reason) => {
                      runtimeBase.bytesRead.cache += bytes;
                      diskReason = reason;
                  });
        const result = compile(source, {
            fileName: inputArg,
            frontendCache,
            emissionCache: frontendCache,
            onBaseImage(event) {
                if (event === "memory" || event === "disk") {
                    runtimeBase.hits++;
                    if (event === "memory") runtimeBase.memoryHits++;
                    else runtimeBase.diskHits++;
                } else {
                    const reason =
                        event === "bypass"
                            ? "instrumentation"
                            : process.env.NONA_CACHE === "0"
                              ? "disabled"
                              : (diskReason ?? "missing");
                    if (event === "bypass" || reason === "disabled")
                        runtimeBase.bypasses++;
                    else runtimeBase.misses++;
                    runtimeBase.reasons[reason] =
                        (runtimeBase.reasons[reason] ?? 0) + 1;
                }
                diskReason = undefined;
            },
            target: descriptor.target,
            module,
            onReadFile,
            ...(conditions.length ? { conditions } : {}),
            ...(fullRuntime ? { fullRuntime } : {}),
            ...(linkParts.length ? { link: linkParts } : {}),
            ...(printLink ? { reportLink: true } : {}),
            ...(callStats ? { callStats } : {}),
            ...(gcProfile !== undefined
                ? { gcProfile: resolve(gcProfile) }
                : {}),
            ...(printAsm ? { printAsm } : {}),
            ...(coverage !== undefined
                ? {
                      coverage: {
                          directory: resolve(coverage),
                          url: pathToFileURL(input).href,
                      },
                  }
                : {}),
            ...(baseCache ? { baseCache } : {}),
            ...(subsystem ? { subsystem } : {}),
            ...(icon !== undefined ? { icon: readBytes(icon) } : {}),
            ...(manifest !== undefined ? { manifest: readText(manifest) } : {}),
            ...(versionFields !== undefined
                ? { versionInfo: versionFields }
                : {}),
        });
        if (result.ok) stages.flushHistory();
        const cleanup = cacheCleanup ? stages.cleanup() : undefined;
        if (cacheStats)
            process.stderr.write(
                JSON.stringify({
                    kind: "nona-cache-statistics",
                    version: 1,
                    stages: {
                        ...stages.statistics(),
                        "runtime-base": runtimeBase,
                    },
                    evidenceBytesRead: stages.evidenceBytesRead,
                    ...(cleanup ? { cleanup } : {}),
                }) + "\n",
            );
        if (!result.ok) {
            // Each diagnostic is positioned in its own file (an imported module has its own text).
            const texts = new Map<string, string | undefined>([
                [inputArg, source],
            ]);
            const text = (file: string) => {
                if (!texts.has(file)) {
                    let read: string | undefined;
                    try {
                        read = readFileSync(resolve(file), "utf8");
                    } catch {
                        read = undefined;
                    }
                    texts.set(file, read);
                }
                return texts.get(file);
            };
            for (const d of result.diagnostics) {
                const t = text(d.file);
                const where =
                    t !== undefined && d.span.start <= t.length
                        ? ((p) => `:${p.line}:${p.column}`)(
                              position(t, d.span.start),
                          )
                        : "";
                process.stderr.write(
                    `${d.file}${where} ${d.code}: ${d.message}\n`,
                );
            }
            return 1;
        }
        if (result.assembly !== undefined)
            process.stdout.write(result.assembly);
        if (result.linked !== undefined) {
            const width = Math.max(
                0,
                ...result.linked.map((p) => p.part.length),
            );
            process.stdout.write(
                result.linked.length
                    ? "Linked runtime parts:\n" +
                          result.linked
                              .map(
                                  (p) =>
                                      `  ${p.part.padEnd(width)}  ${p.reason}\n`,
                              )
                              .join("")
                    : "No optional runtime parts are linked.\n",
            );
        }
        if (output === undefined) return 0;
        // Include every successful read before creating even a temporary output.
        assertDifferent(inputs, output);
        mkdirSync(dirname(output), { recursive: true });
        temporary = join(dirname(output), ".nona-" + randomUUID() + ".tmp");
        writeFileSync(temporary, result.image, {
            flag: "wx",
            mode: descriptor.fileMode,
        });
        // Recheck aliases immediately before the atomic replacement as well.
        assertDifferent(inputs, output);
        renameSync(temporary, output);
        temporary = undefined;
        return 0;
    } catch (error) {
        process.stderr.write(
            "nona: " +
                (error instanceof Error ? error.message : String(error)) +
                "\n",
        );
        return 1;
    } finally {
        if (temporary) {
            try {
                unlinkSync(temporary);
            } catch {
                /* Preserve the original error. */
            }
        }
    }
}
process.exitCode = main(process.argv.slice(2));
