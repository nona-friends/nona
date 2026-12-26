import {
    detectHostTarget,
    getTarget,
    supportedNativeTargets,
} from "./target.js";
import { fileBaseImageCache } from "./cache.js";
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
import {
    packageLabel,
    resolutionMessage,
    type ResolutionEvent,
} from "./diagnostics.js";
import { NodeResolver, nodeConditions } from "./frontend/node-resolution.js";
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
    "       [--trace-resolution] [--dependency-report]\n" +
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
            traceResolution = false,
            dependencyReport = false,
            printLink = false;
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
                flag === "--trace-resolution" ||
                flag === "--dependency-report" ||
                flag === "--print-link"
            ) {
                if (seen.has(flag))
                    throw new Error("Duplicate option: " + flag);
                seen.add(flag);
                if (flag === "--module") module = true;
                else if (flag === "--call-stats") callStats = true;
                else if (flag === "--print-asm") printAsm = true;
                else if (flag === "--trace-resolution") traceResolution = true;
                else if (flag === "--dependency-report")
                    dependencyReport = true;
                else if (flag === "--print-link") printLink = true;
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
        if (dependencyReport && (printAsm || printLink))
            throw new Error(
                "--dependency-report cannot share stdout with --print-asm or --print-link",
            );
        if (!outputArg && !printAsm && !printLink && !dependencyReport)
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
        const resolvedFiles = new Set<string>();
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
        if (inputArg.endsWith(".node"))
            throw new Error(
                `Native addon ${inputArg} is unsupported. Use a JavaScript implementation`,
            );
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
        // NONA_CACHE=0 disables the on-disk runtime cache; NONA_CACHE_DIR moves it.
        const baseCache =
            process.env.NONA_CACHE === "0" ? undefined : fileBaseImageCache();
        const requests: ResolutionEvent[] = [];
        const observe = (event: ResolutionEvent) => {
            if (dependencyReport) requests.push(event);
            if (traceResolution) {
                const where = event.position
                    ? `:${event.position.line}:${event.position.column}`
                    : "";
                const origin = [
                    nativePath(event.importer) + where,
                    packageLabel(event.importerPackage),
                ]
                    .filter(Boolean)
                    .join(" ");
                const outcome = [
                    event.path && nativePath(event.path),
                    resolutionMessage(event),
                ]
                    .filter(Boolean)
                    .join(" ");
                process.stderr.write(
                    `${origin} ${event.kind} ${event.specifier === null ? "<computed>" : JSON.stringify(event.specifier)} -> ${outcome}\n`,
                );
                if (!event.path && event.importChain.length > 1)
                    process.stderr.write(
                        "  Import chain: " +
                            event.importChain.map(nativePath).join(" -> ") +
                            "\n",
                    );
            }
        };
        const result = compile(source, {
            fileName: inputArg,
            target: descriptor.target,
            module,
            onResolution:
                traceResolution || dependencyReport ? observe : undefined,
            onReadFile,
            onResolvedFile: (path) => resolvedFiles.add(resolve(path)),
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
        if (dependencyReport)
            process.stdout.write(
                JSON.stringify(
                    {
                        entry: input,
                        target: descriptor.target,
                        conditions: [...conditions, ...nodeConditions],
                        ok: result.ok,
                        inputs: [...inputs],
                        requests,
                        ...(result.ok
                            ? {}
                            : { diagnostics: result.diagnostics }),
                    },
                    null,
                    2,
                ) + "\n",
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
                if (d.importerPackage)
                    process.stderr.write(
                        "  Package: " + packageLabel(d.importerPackage) + "\n",
                    );
                if (d.importChain)
                    process.stderr.write(
                        "  Import chain: " + d.importChain.join(" -> ") + "\n",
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
        // Resolved filenames are protected too, but are not dependency-report reads.
        for (const path of resolvedFiles) inputs.add(path);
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
