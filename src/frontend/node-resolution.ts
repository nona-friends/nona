/**
 * Node.js module resolution at compile time (issue #249).
 *
 * Nona compiles a program and everything it loads into one executable, so
 * `node_modules` is read when the program is built, never when it runs. This
 * file implements the parts of Node's resolver that decide which file a
 * specifier names:
 *
 * - relative and absolute specifiers, with the CommonJS extension and
 *   directory probing (`./x` -> `./x.js`, `./x/index.js`, `./x/package.json`
 *   "main"), which ES modules get too: Nona is lenient where Node's ESM
 *   resolver would demand the full file name;
 * - bare specifiers (`pkg`, `pkg/sub`, `@scope/pkg/sub`), looked up in every
 *   `node_modules` directory from the referrer up to the root, then through
 *   the package's `exports` (subpaths, `*` patterns, conditions, arrays) or,
 *   without `exports`, its `main` or the subpath as a file;
 * - package imports (`#name`) through the nearest package.json `imports`;
 * - self-reference: a package importing its own name through `exports`;
 * - symbolic links (pnpm stores packages under `.pnpm` and links them), which
 *   resolve to the real path so that one package is one module.
 *
 * Paths are the compiler's canonical form: `/`-separated and `/`-rooted, with
 * a Windows drive as `/C:/...`. The file system is reached through
 * `NodeFileSystem`, so that tests can resolve against a virtual tree.
 */

export interface NodeFileSystem {
    /** File contents, or undefined when it is not a readable file. */
    read(path: string): string | undefined;
    /** Undecoded contents for explicit resource imports. */
    readBytes?(path: string): Uint8Array | undefined;
    isFile(path: string): boolean;
    isDirectory(path: string): boolean;
    /** The path with symbolic links resolved (the path itself when it has none). */
    realpath(path: string): string;
}

type FileProbe = Pick<NodeFileSystem, "isFile">;

/** `import`/`import()` versus `require()`: they select different `exports` conditions. */
export type ResolutionKind = "import" | "require";

export const resourceKind = (specifier: string) =>
    specifier.startsWith("nona:text:")
        ? "nona:text:"
        : specifier.startsWith("nona:bytes:")
          ? "nona:bytes:"
          : undefined;

// Node 26.9.0 module.builtinModules, excluding node:-only names. Reserve
// these bare specifiers even when the compiler itself runs under Nona,
// whose node:module lists only the builtins it implements.
const nodeBuiltins = new Set([
    "_http_agent",
    "_http_client",
    "_http_common",
    "_http_incoming",
    "_http_outgoing",
    "_http_server",
    "_tls_common",
    "_tls_wrap",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
]);

/** Conditions Nona matches in `exports`/`imports`, in addition to "import" or "require". */
export const nodeConditions = [
    "nona",
    "node",
    "module-sync",
    "default",
] as const;

export interface PackageJson {
    path: string;
    name?: string;
    version?: string;
    main?: string;
    type?: string;
    exports?: unknown;
    imports?: unknown;
    bin?: unknown;
}

export type PackageIdentity = Pick<PackageJson, "path" | "name" | "version">;

export interface Resolution {
    path?: string;
    /** A require lookup belongs to a package scope or a node_modules search directory. */
    packageBase?: { directory: string; scoped: boolean };
    /** A successful filename lookup whose target cannot be loaded. */
    addonPath?: string;
    package?: PackageIdentity;
    failure?:
        | "missing-package"
        | "missing-entry"
        | "blocked-exports"
        | "undefined-import"
        | "invalid-config"
        | "invalid-target"
        | "invalid-specifier"
        | "invalid-url-scheme"
        | "unavailable-builtin"
        | "unsupported-builtin"
        | "invalid-resource"
        | "native-addon";
    reason?: string;
}

export class PackageConfigError extends Error {}

function identify(pkg: PackageJson): PackageIdentity {
    return { path: pkg.path, name: pkg.name, version: pkg.version };
}

const dirname = (path: string): string => {
    const at = path.lastIndexOf("/");
    return at <= 0 ? "/" : path.slice(0, at);
};
const join = (directory: string, name: string): string =>
    (directory.endsWith("/") ? directory : directory + "/") + name;

/** Normalizes `.` and `..` segments of a canonical path. */
export function normalizePath(path: string): string {
    const parts: string[] = [];
    for (const segment of path.split("/")) {
        if (segment === "" || segment === ".") continue;
        if (segment === "..") {
            if (parts.length && !/^[A-Za-z]:$/.test(parts[parts.length - 1]!))
                parts.pop();
            continue;
        }
        parts.push(segment);
    }
    return "/" + parts.join("/");
}

/** Splits a bare specifier into the package name and the subpath (`.` or `./...`). */
export function parsePackageSpecifier(
    specifier: string,
): { name: string; subpath: string } | undefined {
    if (
        !specifier ||
        specifier.startsWith(".") ||
        specifier.startsWith("/") ||
        specifier.startsWith("#") ||
        specifier.includes("\\") ||
        specifier.includes("%")
    )
        return undefined;
    const parts = specifier.split("/");
    const nameParts = specifier.startsWith("@")
        ? parts.slice(0, 2)
        : parts.slice(0, 1);
    if (specifier.startsWith("@") && (parts.length < 2 || !parts[1]))
        return undefined;
    const name = nameParts.join("/"),
        rest = parts.slice(nameParts.length);
    if (rest.some((segment) => segment === "." || segment === ".."))
        return undefined;
    return { name, subpath: rest.length ? "./" + rest.join("/") : "." };
}

export class NodeResolver {
    private packages = new Map<string, PackageJson | null>();
    private linkedFiles = new Map<string, string>();
    constructor(
        readonly fs: NodeFileSystem,
        readonly extraConditions: readonly string[] = [],
        private readonly isBuiltin?: (specifier: string) => boolean,
    ) {}

    /** The package.json in this directory, if any. */
    packageAt(directory: string): PackageJson | undefined {
        const path = join(directory, "package.json");
        let cached = this.packages.get(path);
        if (cached === undefined) {
            const text = this.fs.read(path);
            cached = null;
            if (text !== undefined) {
                try {
                    const value = JSON.parse(text) as Record<string, unknown>;
                    if (value && typeof value === "object") {
                        cached = { path };
                        if (typeof value.name === "string")
                            cached.name = value.name;
                        if (typeof value.version === "string")
                            cached.version = value.version;
                        if (typeof value.main === "string")
                            cached.main = value.main;
                        if (typeof value.type === "string")
                            cached.type = value.type;
                        if (value.exports != null)
                            cached.exports = value.exports;
                        if (value.imports !== undefined)
                            cached.imports = value.imports;
                        if (value.bin !== undefined) cached.bin = value.bin;
                    }
                } catch {
                    throw new PackageConfigError(
                        `Invalid package configuration ${path}`,
                    );
                }
            }
            this.packages.set(path, cached);
        }
        return cached ?? undefined;
    }

    /** A package main can be outside the directory that selected it. */
    knownMainDirectories(): string[] {
        const directories: string[] = [];
        for (const pkg of this.packages.values())
            if (pkg?.main) directories.push(dirname(pkg.path));
        return directories;
    }

    /** The nearest package.json at or above a file's directory (the package scope). */
    packageScope(path: string): PackageJson | undefined {
        return this.scopeAt(dirname(path));
    }

    scopeAt(directory: string): PackageJson | undefined {
        for (;;) {
            if (directory.endsWith("/node_modules")) return undefined;
            const found = this.packageAt(directory);
            if (found) return found;
            const parent = dirname(directory);
            if (parent === directory) return undefined;
            directory = parent;
        }
    }

    /** Direct builtins are handled by the host. An imports alias can also name a builtin. */
    resolve(
        specifier: string,
        referrer: string,
        kind: ResolutionKind,
    ): string | undefined {
        return this.resolveRequest(specifier, referrer, kind).path;
    }

    /** Carry the selected manifest and the reason a lookup stopped through the same traversal. */
    resolveRequest(
        specifier: string,
        referrer: string,
        kind: ResolutionKind | "resource" | "require.resolve",
    ): Resolution {
        const result: Resolution = {};
        try {
            const found = this.lookup(
                specifier,
                referrer,
                kind === "require.resolve" ? "require" : kind,
                result,
            );
            if (found !== undefined) {
                if (found.endsWith(".node") && kind !== "require.resolve")
                    return {
                        ...result,
                        addonPath: found,
                        failure: "native-addon",
                        reason: `Native addon ${found} is unsupported. Use a JavaScript implementation`,
                    };
                const resolved: Resolution = {
                    path: found,
                    package: result.package,
                };
                if (result.packageBase)
                    resolved.packageBase = result.packageBase;
                return resolved;
            }
        } catch (error) {
            if (!(error instanceof PackageConfigError)) throw error;
            return {
                ...result,
                failure: "invalid-config",
                reason: error.message,
            };
        }
        return result;
    }

    private lookup(
        specifier: string,
        referrer: string,
        kind: ResolutionKind | "resource",
        result: Resolution,
    ): string | undefined {
        let found: string | undefined;
        result.failure = "missing-entry";
        result.reason = "File or directory entry was not found";
        if (kind === "resource") {
            // No main, index or extension probing. Public package subpaths
            // still use the ordinary import conditions and exports map.
            const relative =
                specifier.startsWith("./") || specifier.startsWith("../");
            const parsed = relative
                ? undefined
                : parsePackageSpecifier(specifier);
            if (
                /[\\:*?#\0]/.test(specifier) ||
                /(?:^|\/)\.{0,2}$/.test(specifier) ||
                (!relative && (!parsed || parsed.subpath === "."))
            ) {
                result.failure = "invalid-resource";
                result.reason =
                    "Expected a relative file or package subpath for a resource";
                return undefined;
            }
            if (relative) {
                const path = normalizePath(join(dirname(referrer), specifier));
                result.reason = `Resource file not found: ${path}`;
                if (this.fs.isFile(path)) found = path;
            } else
                found = this.resolvePackage(
                    specifier,
                    referrer,
                    "import",
                    result,
                    true,
                );
        } else if (
            specifier.startsWith("./") ||
            specifier.startsWith("../") ||
            specifier === "." ||
            specifier === ".." ||
            specifier.startsWith("/")
        ) {
            const path = specifier.startsWith("/")
                ? normalizePath(specifier)
                : normalizePath(join(dirname(referrer), specifier));
            // Preserve require's directory intent across path normalization.
            found =
                kind === "require" && /(?:^|\/)\.{0,2}$/.test(specifier)
                    ? this.loadDirectory(path)
                    : this.loadFileOrDirectory(path);
        } else if (specifier.startsWith("#"))
            found = this.resolveImports(specifier, referrer, kind, result);
        else found = this.resolvePackage(specifier, referrer, kind, result);
        return found?.startsWith("/") ? this.real(found) : found;
    }

    /** Reuse resolved symlinks without probing the disk during graph linking. */
    knownFileLinks(): ReadonlyMap<string, string> {
        return this.linkedFiles;
    }

    private real(path: string): string {
        try {
            const real = this.fs.realpath(path);
            if (real !== path) this.linkedFiles.set(path, real);
            return real;
        } catch {
            return path;
        }
    }

    /**
     * The program a package directory builds into an executable: its "bin"
     * when it names one command (or one named after the package), otherwise
     * what `require(directory)` loads ("main", then index.js). Throws when
     * "bin" names several commands, none of them the package's own name.
     */
    packageEntry(directory: string): string | undefined {
        const pkg = this.packageAt(directory);
        let bin = pkg?.bin;
        if (bin !== null && typeof bin === "object") {
            const commands = bin as Record<string, unknown>,
                names = Object.keys(commands).filter(
                    (name) => typeof commands[name] === "string",
                );
            const own = pkg?.name?.split("/").pop();
            if (own !== undefined && typeof commands[own] === "string")
                bin = commands[own];
            else if (names.length === 1) bin = commands[names[0]!];
            else if (names.length > 1)
                throw new Error(
                    `${pkg!.path} names several commands in "bin" (${names.join(", ")}); build one of their files`,
                );
            else bin = undefined;
        }
        if (typeof bin === "string") {
            const path = normalizePath(join(directory, bin));
            const found = this.loadFile(path) ?? this.extraFile(path);
            if (found) return this.real(found);
        }
        const found = this.loadDirectory(directory);
        return found === undefined ? undefined : this.real(found);
    }

    /** LOAD_AS_FILE then LOAD_AS_DIRECTORY. */
    loadFileOrDirectory(path: string): string | undefined {
        return this.loadFile(path) ?? this.loadDirectory(path, true);
    }

    private loadFile(
        path: string,
        files: FileProbe = this.fs,
    ): string | undefined {
        return files.isFile(path) ? path : this.loadWithExtension(path, files);
    }

    private loadWithExtension(
        path: string,
        files: FileProbe,
    ): string | undefined {
        for (const extension of [".js", ".json", ".node"])
            if (files.isFile(path + extension)) return path + extension;
        return undefined;
    }

    private extraFile(
        path: string,
        files: FileProbe = this.fs,
    ): string | undefined {
        for (const extension of [".mjs", ".cjs"])
            if (files.isFile(path + extension)) return path + extension;
        return undefined;
    }

    private loadDirectory(
        path: string,
        probeSibling = false,
    ): string | undefined {
        if (!this.fs.isDirectory(path))
            return probeSibling ? this.extraFile(path) : undefined;
        return this.directoryEntry(path, probeSibling, this.fs);
    }

    /** Probe a known directory, optionally within just the linked program's files. */
    directoryEntry(
        path: string,
        probeSibling: boolean,
        files: FileProbe,
    ): string | undefined {
        const pkg = this.packageAt(path);
        const main = pkg?.main
            ? normalizePath(join(path, pkg.main))
            : undefined;
        const index = (directory: string) =>
            this.loadWithExtension(join(directory, "index"), files);
        if (main !== undefined) {
            const found = this.loadFile(main, files) ?? index(main);
            if (found) return found;
        }
        // A sibling x.mjs must not hide a Node-resolvable x/index.js.
        return (
            index(path) ??
            (probeSibling ? this.extraFile(path, files) : undefined) ??
            (main === undefined
                ? undefined
                : (this.extraFile(main, files) ??
                  this.extraFile(join(main, "index"), files))) ??
            this.extraFile(join(path, "index"), files)
        );
    }

    private resolvePackage(
        specifier: string,
        referrer: string,
        kind: ResolutionKind,
        result: Resolution,
        exactFile = false,
    ): string | undefined {
        // The host already handled supported builtins. Neither direct
        // requests nor imports aliases may fall through to shadow packages.
        if (!exactFile && nodeBuiltins.has(specifier)) {
            result.failure = "unsupported-builtin";
            result.reason = `Unsupported builtin '${specifier}' for this target`;
            return undefined;
        }
        result.package = undefined;
        result.failure = "missing-package";
        result.reason = `Package '${specifier}' was not found. Check the installed dependencies`;
        const parsed = parsePackageSpecifier(specifier);
        if (!parsed) return undefined;
        // Self-reference: the referrer's own package by name, through its exports.
        const scope = this.packageScope(referrer);
        if (
            scope &&
            scope.name === parsed.name &&
            scope.exports !== undefined
        ) {
            result.package = identify(scope);
            if (kind === "require")
                result.packageBase ??= {
                    directory: dirname(scope.path),
                    scoped: true,
                };
            return this.resolveExports(
                dirname(scope.path),
                parsed.subpath,
                scope.exports,
                kind,
                result,
            );
        }
        let directory = dirname(referrer);
        for (;;) {
            if (!directory.endsWith("/node_modules")) {
                const packageDirectory = join(
                    join(directory, "node_modules"),
                    parsed.name,
                );
                if (this.fs.isDirectory(packageDirectory)) {
                    if (kind === "require")
                        result.packageBase ??= { directory, scoped: false };
                    const pkg = this.packageAt(packageDirectory);
                    if (pkg) result.package = identify(pkg);
                    if (pkg?.exports !== undefined)
                        return this.resolveExports(
                            packageDirectory,
                            parsed.subpath,
                            pkg.exports,
                            kind,
                            result,
                        );
                    result.failure = "missing-entry";
                    result.reason =
                        parsed.subpath === "."
                            ? `Package entry not found (main ${JSON.stringify(pkg?.main ?? "(unset)")} or index)`
                            : `Package subpath '${parsed.subpath}' not found`;
                    if (parsed.subpath === ".")
                        return this.loadDirectory(packageDirectory);
                    const path = normalizePath(
                        join(packageDirectory, parsed.subpath.slice(2)),
                    );
                    if (exactFile)
                        return this.fs.isFile(path) ? path : undefined;
                    return this.loadFileOrDirectory(path);
                }
            }
            const parent = dirname(directory);
            if (parent === directory) return undefined;
            directory = parent;
        }
    }

    private resolveImports(
        specifier: string,
        referrer: string,
        kind: ResolutionKind,
        result: Resolution,
    ): string | undefined {
        result.failure = "undefined-import";
        result.reason = `Package imports do not define '${specifier}' for ${kind}`;
        if (specifier === "#" || specifier.startsWith("#/")) return undefined;
        const scope = this.packageScope(referrer);
        // Keep the imports scope even when the alias selects an external package.
        if (scope && kind === "require")
            result.packageBase = {
                directory: dirname(scope.path),
                scoped: true,
            };
        if (
            !scope ||
            scope.imports === null ||
            typeof scope.imports !== "object"
        )
            return undefined;
        result.package = identify(scope);
        return this.resolveMap(
            dirname(scope.path),
            specifier,
            scope.imports as Record<string, unknown>,
            kind,
            result,
            true,
        );
    }

    /** PACKAGE_EXPORTS_RESOLVE. */
    private resolveExports(
        packageDirectory: string,
        subpath: string,
        exports: unknown,
        kind: ResolutionKind,
        result: Resolution,
    ): string | undefined {
        result.failure = "blocked-exports";
        result.reason = `Package exports do not expose '${subpath}' for ${kind}. Check the public subpaths and active conditions`;
        // A string, an array or an object of conditions is the "." export alone.
        if (exports && typeof exports === "object" && !Array.isArray(exports)) {
            const keys = Object.keys(exports);
            if (keys.some((key) => key.startsWith("."))) {
                // A subpath map cannot also be a conditions object.
                if (keys.some((key) => !key.startsWith(".")))
                    throw new PackageConfigError(
                        `Invalid package configuration ${result.package!.path}: exports cannot mix subpaths and conditions`,
                    );
                return this.resolveMap(
                    packageDirectory,
                    subpath,
                    exports as Record<string, unknown>,
                    kind,
                    result,
                    false,
                );
            }
        }
        return subpath === "."
            ? this.resolveTarget(
                  packageDirectory,
                  exports,
                  undefined,
                  kind,
                  result,
                  false,
              )
            : undefined;
    }

    /** PACKAGE_IMPORTS_EXPORTS_RESOLVE: an exact key, else the longest matching `*` pattern. */
    private resolveMap(
        packageDirectory: string,
        key: string,
        map: Record<string, unknown>,
        kind: ResolutionKind,
        result: Resolution,
        imports: boolean,
    ): string | undefined {
        if (Object.hasOwn(map, key) && !key.includes("*"))
            return this.resolveTarget(
                packageDirectory,
                map[key],
                undefined,
                kind,
                result,
                imports,
            );
        let best: string | undefined;
        for (const candidate of Object.keys(map)) {
            const star = candidate.indexOf("*");
            if (star < 0 || candidate.indexOf("*", star + 1) >= 0) continue;
            const base = candidate.slice(0, star),
                trailer = candidate.slice(star + 1);
            if (
                !key.startsWith(base) ||
                key.length < candidate.length ||
                !key.endsWith(trailer)
            )
                continue;
            if (best === undefined || patternKeyCompare(best, candidate) > 0)
                best = candidate;
        }
        if (best === undefined) return undefined;
        const star = best.indexOf("*"),
            match = key.slice(star, key.length - (best.length - star - 1));
        return this.resolveTarget(
            packageDirectory,
            map[best],
            match,
            kind,
            result,
            imports,
        );
    }

    /** PACKAGE_TARGET_RESOLVE. */
    private resolveTarget(
        packageDirectory: string,
        target: unknown,
        match: string | undefined,
        kind: ResolutionKind,
        result: Resolution,
        imports: boolean,
    ): string | undefined {
        // An imports target can be invalid through another package's exports.
        // Keep that failure for the array, but retry from the original scope.
        const scope = { ...result };
        const selected = this.selectTarget(target, kind, (value) => {
            const path = this.resolveTargetValue(
                packageDirectory,
                value,
                match,
                kind,
                result,
                imports,
            );
            if (path !== undefined) return { path };
            if (result.failure !== "invalid-target") return result;
            const invalid = { ...result };
            Object.assign(result, scope);
            return invalid;
        });
        if (selected?.failure === "invalid-target")
            Object.assign(result, selected);
        return selected?.path;
    }

    private resolveTargetValue(
        packageDirectory: string,
        selected: unknown,
        match: string | undefined,
        kind: ResolutionKind,
        result: Resolution,
        imports: boolean,
    ): string | undefined {
        if (
            typeof selected !== "string" ||
            (selected.startsWith("./")
                ? invalidSegments(selected.slice(2))
                : !imports ||
                  selected.startsWith("../") ||
                  selected.startsWith("/") ||
                  /^[a-z][a-z\d+.-]*:/i.test(selected))
        ) {
            result.failure = "invalid-target";
            result.reason = `Invalid package ${imports ? "imports" : "exports"} target ${JSON.stringify(selected)}`;
            return undefined;
        }
        const name =
            match === undefined ? selected : selected.split("*").join(match);
        // A capture can complete an encoded traversal segment in the template.
        if (
            match !== undefined &&
            (invalidSegments(match) ||
                (name.startsWith("./") && invalidSegments(name.slice(2))))
        ) {
            result.failure = "invalid-specifier";
            result.reason = `Invalid package pattern match '${match}'`;
            return undefined;
        }
        if (/%2f|%5c/i.test(name)) {
            result.failure = "invalid-specifier";
            result.reason = `Encoded path separator in package target '${name}'`;
            return undefined;
        }
        if (!name.startsWith("./")) {
            // Only imports can select another package. Node's ESM loader can
            // also load a bare builtin here, but require rejects its node: URL.
            if (this.isBuiltin?.(name)) {
                if (kind === "import") return "node:" + name;
                result.failure = "invalid-url-scheme";
                result.reason = `require expects a file URL but the imports target resolved to 'node:${name}'`;
                return undefined;
            }
            return this.resolvePackage(
                name,
                result.package!.path,
                kind,
                result,
            );
        }
        // Local targets are URL paths. Decode once, leaving the filesystem
        // path of the package itself untouched.
        let local: string;
        try {
            local = decodeURIComponent(name);
        } catch {
            result.failure = "invalid-specifier";
            result.reason = `Invalid percent encoding in package target '${name}'`;
            return undefined;
        }
        if (local.includes("\0")) {
            result.failure = "invalid-specifier";
            result.reason = `Null byte in package target '${name}'`;
            return undefined;
        }
        const resolved = normalizePath(join(packageDirectory, local));
        result.failure = "missing-entry";
        result.reason = `Selected package target '${name}' was not found`;
        return this.fs.isFile(resolved) ? resolved : undefined;
    }

    /** Undefined skips unmatched conditions. Null blocks a target. Arrays
     * can skip both blocked and invalid targets, retaining the last failure. */
    private selectTarget(
        target: unknown,
        kind: ResolutionKind,
        resolve: (value: unknown) => Resolution,
    ): Resolution | null | undefined {
        if (Array.isArray(target)) {
            let fallback: Resolution | null | undefined = target.length
                ? undefined
                : null;
            for (const item of target) {
                const found = this.selectTarget(item, kind, resolve);
                // Missing files and packages are terminal, even in an array.
                if (found && found.failure !== "invalid-target") return found;
                if (found !== undefined) fallback = found;
            }
            return fallback;
        }
        if (target === null) return null;
        if (typeof target !== "object") return resolve(target);
        // Array-index keys would be enumerated before the declared conditions.
        const entries = Object.entries(target);
        for (const [key] of entries) {
            if (/^(0|[1-9]\d*)$/.test(key) && Number(key) < 0xffffffff)
                throw new PackageConfigError(
                    `Invalid package configuration: numeric condition '${key}'`,
                );
        }
        const conditions = [...this.extraConditions, ...nodeConditions, kind];
        for (const [condition, value] of entries) {
            if (!conditions.includes(condition)) continue;
            const found = this.selectTarget(value, kind, resolve);
            if (found !== undefined) return found;
        }
        return undefined;
    }
}

/** Check both the target template and the wildcard capture before normalization. */
function invalidSegments(path: string): boolean {
    return path.split(/[\\/]/).some((segment) => {
        // Percent-encoded ASCII counts when checking reserved segments.
        if (segment.includes("%"))
            segment = segment.replace(/%([0-9a-f]{2})/gi, (_, hex) =>
                String.fromCharCode(parseInt(hex, 16)),
            );
        return (
            segment === ".." ||
            segment === "." ||
            segment.toLowerCase() === "node_modules"
        );
    });
}

/** PATTERN_KEY_COMPARE: a positive number when `b` is the more specific pattern. */
function patternKeyCompare(a: string, b: string): number {
    const aBase = a.indexOf("*"),
        bBase = b.indexOf("*");
    const aLength = aBase < 0 ? a.length : aBase + 1,
        bLength = bBase < 0 ? b.length : bBase + 1;
    if (aLength > bLength) return -1;
    if (bLength > aLength) return 1;
    if (aBase < 0) return 1;
    if (bBase < 0) return -1;
    if (a.length > b.length) return -1;
    if (b.length > a.length) return 1;
    return 0;
}
