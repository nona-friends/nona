import type {
    PackageIdentity,
    Resolution,
} from "./frontend/node-resolution.js";
import type { Span, SourcePosition } from "./source.js";

/**
 * Every diagnostic code the compiler reports (documented in
 * site/src/reference/cli.md). E_INTERNAL is a failed compiler invariant: a
 * bug in Nona, not in the program.
 */
export type DiagnosticCode =
    | "E_LEX"
    | "E_SYNTAX"
    | "E_BIND"
    | "E_MODULE"
    | "E_HOST_MODULE"
    | "E_FFI_STATIC"
    | "E_FFI_TARGET"
    | "E_RESOURCE"
    | "E_TARGET"
    | "E_OPTION"
    | "E_INTERNAL";

/** The compiler phases named by E_INTERNAL diagnostics. */
export type CompilerPhase =
    | "parse"
    | "dynamic-functions"
    | "eval"
    | "module-requests"
    | "module-graph"
    | "bind"
    | "lower"
    | "codegen"
    | "link"
    | "compile";

export interface ResolutionEvent extends Resolution {
    importer: string;
    kind: "import" | "import()" | "require" | "require.resolve";
    specifier: string | null;
    span: Span;
    position?: SourcePosition;
    importChain: string[];
    importerPackage?: PackageIdentity;
}

export function packageLabel(pkg?: PackageIdentity): string {
    return pkg?.name
        ? pkg.name + (pkg.version ? "@" + pkg.version : "")
        : (pkg?.path ?? "");
}

export function resolutionMessage(result: Resolution): string {
    return [packageLabel(result.package), result.reason]
        .filter(Boolean)
        .join(": ");
}

export function resolutionErrorCode(
    failure: Resolution["failure"],
    kind: "import" | "require",
): string {
    switch (failure) {
        case "invalid-config":
            return "ERR_INVALID_PACKAGE_CONFIG";
        case "invalid-target":
            return "ERR_INVALID_PACKAGE_TARGET";
        case "invalid-specifier":
            return "ERR_INVALID_MODULE_SPECIFIER";
        case "invalid-url-scheme":
            return "ERR_INVALID_URL_SCHEME";
        case "blocked-exports":
            return "ERR_PACKAGE_PATH_NOT_EXPORTED";
        case "undefined-import":
            return "ERR_PACKAGE_IMPORT_NOT_DEFINED";
        default:
            return kind === "require"
                ? "MODULE_NOT_FOUND"
                : "ERR_MODULE_NOT_FOUND";
    }
}

export interface Diagnostic {
    importChain?: string[];
    importerPackage?: PackageIdentity;
    resolution?: Resolution;
    code: DiagnosticCode;
    message: string;
    file: string;
    span: Span;
}

export class CompileError extends Error {
    readonly diagnostics: Diagnostic[];

    constructor(diagnostics: Diagnostic[]) {
        super(diagnostics.map((diagnostic) => diagnostic.message).join("\n"));
        this.name = "CompileError";
        this.diagnostics = diagnostics;
    }
}

/** An E_INTERNAL diagnostic for a failed invariant in `phase`; an empty file is the entry file. */
export function internalError(
    phase: CompilerPhase,
    message: string,
    span: Span = { start: 0, end: 0 },
    file = "",
): CompileError {
    return new CompileError([
        {
            code: "E_INTERNAL",
            message: `Internal compiler error in ${phase}: ${message}`,
            file,
            span,
        },
    ]);
}

/** Runs one compiler phase; any failure other than a CompileError becomes an E_INTERNAL diagnostic naming the phase. */
export function inPhase<T>(phase: CompilerPhase, run: () => T): T {
    try {
        // Fault injection for tests: NONA_DEBUG_FAIL_PHASE=<phase> fails that
        // phase the way a broken invariant would.
        if (process.env.NONA_DEBUG_FAIL_PHASE === phase)
            throw new Error("Injected failure (NONA_DEBUG_FAIL_PHASE)");
        return run();
    } catch (error) {
        if (error instanceof CompileError) throw error;
        throw internalError(
            phase,
            error instanceof Error ? error.message : String(error),
        );
    }
}
