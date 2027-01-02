import type { ReadCacheOptions } from "./read-cache-layout.js";
import { getTarget } from "../target.js";
import { maxInlineCapacity, maxShapes } from "../shape-limits.js";
import {
    createAssembler,
    currentNativeTarget,
    Assembler,
} from "../backend/machine/context.js";
import type {
    NamedFragment,
    ImportSymbol,
    UnwindFunction,
} from "../backend/machine/model.js";
export interface RuntimeRequest {
    operations: ReadonlySet<string>;
    propertyCache?: ReadCacheOptions;
    /** Link the native RegExp engine hooks (default true). */ regexpEngine?: boolean;
    /** Link the native literal replaceAll hook (default true). */ regexpReplaceAll?: boolean;
    realms?: number;
    /** Link the normalization tables (default true). */ unicodeNormalization?: boolean;
    /** Link the half-precision built-ins (default true). */ float16?: boolean;
    /** Write bounded collection diagnostics at process exit. */ gcProfile?: string;
}
export interface RuntimeBundle {
    fragments: NamedFragment[];
    imports: ImportSymbol[];
    functions: UnwindFunction[];
}
/** This private instrumentation uses the x64 native allocation boundary. */
export function memoryDiagnosticsEnabled(): boolean {
    if (globalThis.process?.env?.NONA_MEMORY_DIAGNOSTICS !== "1") return false;
    const target = currentNativeTarget() ?? "win32-x64";
    if (target !== "win32-x64" && target !== "linux-x64")
        throw new Error(
            "Memory diagnostics support only Windows x64 and Linux x64",
        );
    return true;
}
/** Compiler-side experiment switches; no process environment lookup in native code. */
export function constructorCapacityOptions() {
    const env = globalThis.process?.env;
    const policy = env?.NONA_CONSTRUCTOR_CAPACITY ?? "current";
    const limit = env?.NONA_CONSTRUCTOR_SHAPE_LIMIT;
    if (policy === "current" && limit === undefined)
        return { policy, shapeLimit: maxShapes };
    // Reserve a root for every possible literal capacity even at exhaustion.
    const ceiling = maxShapes - (maxInlineCapacity + 1);
    const shapeLimit = Number(limit ?? ceiling);
    if (
        policy !== "repeated" ||
        !Number.isInteger(shapeLimit) ||
        shapeLimit < 1 ||
        shapeLimit > ceiling
    )
        throw new Error("Invalid constructor capacity experiment options");
    return { policy, shapeLimit };
}

export function jsonBufferOptions() {
    const env = globalThis.process?.env;
    const growth = env?.NONA_JSON_BUFFER ?? "contiguous";
    const reservation = env?.NONA_JSON_RESERVATION ?? "adaptive";
    const numberOutput = env?.NONA_JSON_NUMBER_OUTPUT ?? "direct";
    const segmentBytes = Number(env?.NONA_JSON_SEGMENT_BYTES ?? 16384);
    if (
        !["contiguous", "segmented"].includes(growth) ||
        !["current", "adaptive"].includes(reservation) ||
        !["direct", "managed"].includes(numberOutput) ||
        ![4096, 16384, 65536, 262144].includes(segmentBytes)
    )
        throw new Error("Invalid JSON buffer experiment options");
    return {
        segmented: growth === "segmented",
        adaptive: reservation === "adaptive",
        managedNumbers: numberOutput === "managed",
        segmentBytes,
    };
}

/** Private compile-time selection. Forced SIMD starts at one complete vector. */
export function jsonScannerOptions() {
    const scanner = globalThis.process?.env?.NONA_JSON_SCANNER;
    switch (scanner) {
        case "scalar":
        case "swar":
            return { swar: scanner === "swar", simdMinUnits: 0 };
        case "simd":
            return { swar: true, simdMinUnits: 8 };
        case undefined: {
            const arch = getTarget(currentNativeTarget() ?? "")?.arch;
            // Both native writers cross over at one vector (docs/simd.md).
            // Only x64 measured a benefit from finishing rejected blocks.
            return {
                swar: true,
                simdMinUnits: 8,
                finishBlock: arch !== "arm64",
            };
        }
        default:
            throw new Error("Invalid JSON scanner experiment option");
    }
}

export class RuntimeBuilder {
    bundle: RuntimeBundle = { fragments: [], imports: [], functions: [] };
    /** The float16 part is linked: Float16Array (element type 12) exists. */
    float16 = true;
    propertyCache: ReadCacheOptions = {};
    gcProfile = false;
    readonly gcProfileSites = new Map<string, number>();
    private profileAssembler(a: Assembler, name: string): void {
        if (!this.gcProfile) return;
        a.allocationProfileSite = () => {
            const previous = this.gcProfileSites.get(name);
            if (previous !== undefined) return previous;
            const id =
                this.gcProfileSites.size < 2047
                    ? this.gcProfileSites.size + 1
                    : 0;
            this.gcProfileSites.set(name, id);
            return id;
        };
    }
    /** Private benchmark build; absent from production machine code. */
    memoryDiagnostics = memoryDiagnosticsEnabled();
    constructorCapacity = constructorCapacityOptions();
    private assembler(name: string): Assembler {
        const a = createAssembler(name);
        this.profileAssembler(a, name);
        if (this.memoryDiagnostics && !name.startsWith("rt.memdiag")) {
            const callImport = a.callImport.bind(a);
            a.callImport = (symbol: string) => {
                if (symbol === "HeapAlloc" || symbol === "HeapFree")
                    a.call("rt.memdiag." + symbol);
                else callImport(symbol);
            };
        }
        return a;
    }
    fn(name: string, size: number, body: (a: Assembler) => void): void {
        const a = this.assembler(name);
        a.sub("rsp", size);
        const p = a.offset;
        body(a);
        a.add("rsp", size);
        a.ret();
        a.label(name + ".end");
        this.bundle.fragments.push({ ...a.finish(), name, section: ".text" });
        this.bundle.functions.push({
            begin: name,
            end: name + ".end",
            prologSize: p,
            stackAllocation: size,
            savedRegisters: [],
        });
    }
    /** A function without a frame of its own (a stub that works on its caller's stack); body ends with a jump. */
    raw(name: string, body: (a: Assembler) => void): void {
        const a = this.assembler(name);
        body(a);
        a.label(name + ".end");
        this.bundle.fragments.push({ ...a.finish(), name, section: ".text" });
        this.bundle.functions.push({
            begin: name,
            end: name + ".end",
            prologSize: 0,
            stackAllocation: 0,
            savedRegisters: [],
        });
    }
    data(
        name: string,
        bytes: Uint8Array,
        section: ".rdata" | ".data" = ".rdata",
    ): void {
        this.bundle.fragments.push({
            name,
            section,
            alignment: 8,
            bytes,
            fixups: [],
            symbols: {},
        });
    }
}
export const slot = (disp: number) => ({ base: "rsp" as const, disp });

/** Compose native exit writers; neither writer may allocate or change exit status. */
export function appendExitHook(bundle: RuntimeBundle, target: string): void {
    const hook = bundle.fragments.find((f) => f.name === "rt.exitHook")!;
    const previous = hook.fixups[0]?.target;
    if (previous) {
        const b = new RuntimeBuilder();
        const chain = target + ".exitChain";
        b.fn(chain, 40, (a) => {
            a.call(previous);
            a.call(target);
        });
        bundle.fragments.push(...b.bundle.fragments);
        bundle.functions.push(...b.bundle.functions);
        target = chain;
    }
    hook.fixups = [{ offset: 0, kind: "va64", target, addend: 0 }];
}
/** Conditional failure keeps the caller's aligned frame and unwind chain. */
export function failIf(
    a: Assembler,
    c: import("../backend/machine/context.js").Condition,
    target = "rt.fail",
): void {
    const inverse = {
        e: "ne",
        ne: "e",
        l: "ge",
        le: "g",
        g: "le",
        ge: "l",
        b: "ae",
        be: "a",
        a: "be",
        ae: "b",
        p: "np",
        np: "p",
        s: "ns",
        ns: "s",
        o: "no",
        no: "o",
    } as const;
    const skip = a.unique("noError");
    a.jcc(inverse[c], skip);
    a.call(target);
    a.label(skip);
}
