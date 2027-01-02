import { CompileError } from "../../diagnostics.js";
import type { RuntimeLink } from "../../link.js";
import type { FunctionIR, ModuleIR } from "../../ir/model.js";
import {
    diagnosticLayoutId,
    nativeBuildId,
    maxProfileBytes,
    sourceDigest,
    type NativeProfileMap,
    type ProfileDiagnostics,
    type ProfileSite,
} from "../../ir/profile.js";
import { RuntimeBuilder, slot } from "../../runtime/abi.js";
import { BoundDataLayout } from "../../runtime/bound-layout.js";
import { FunctionKind, FunctionLayout } from "../../runtime/functions.js";
import { ObjectLayout } from "../../runtime/object-layout.js";
import type { NativeProgram } from "../machine/model.js";
import { originalRealmSymbol } from "../realms.js";
import type { Assembler, Mem } from "./assembler.js";
import {
    readCacheEventVersion,
    type ReadCacheOptions,
} from "../../runtime/read-cache-layout.js";
import { readCacheSnapshot } from "./read-cache-report.js";
import { addExitFile } from "./coverage.js";

export interface ProfileOptions {
    directory: string;
    /** Maximum distinct (site, target) pairs. A power of two up to 65536. */
    capacity?: number;
    /** Last observed GC epoch per recorded pair. */ epochs?: boolean;
}
const maxCapacity = 65536;
const unknown = 0xffffffff;

export function profileOptionError(options: {
    profile?: ProfileOptions;
    callStats?: boolean;
    coverage?: object;
    agents?: string[];
    agentPrograms?: NativeProgram[];
}): string | undefined {
    if (!options.profile) return;
    if (options.coverage || options.callStats)
        return "--profile cannot be combined with --coverage or --call-stats";
    if (options.agents?.length || options.agentPrograms?.length)
        return "--profile requires a single agent";
    const { directory, capacity } = options.profile;
    if (!directory || directory.includes("\0"))
        return "Invalid profile directory";
    if (
        capacity !== undefined &&
        (!Number.isInteger(capacity) ||
            capacity < 1 ||
            capacity > maxCapacity ||
            capacity & (capacity - 1))
    )
        return "Profile capacity must be a power of two from 1 to 65536";
}

interface BlockProfile {
    reads: Map<number, number>;
    calls: Map<number, ProfileSite>;
    before: Map<number, ProfileSite[]>;
    edges: Map<number, ProfileSite[]>;
}
export interface FunctionProfile {
    entry: ProfileSite;
    readSites: Map<string, number>;
    blocks: Map<number, BlockProfile>;
}

// Key by the actual function, so the independently lowered runtime prelude
// never receives a user site (including on a cold base-cache build).
export function indexProfile(module: ModuleIR, readSites: Map<string, number>) {
    const profiles = new Map<FunctionIR, FunctionProfile>();
    for (const site of module.profile!.sites) {
        const fn = module.functions[site.owner]!;
        if (site.kind === "entry") {
            profiles.set(fn, { readSites, entry: site, blocks: new Map() });
            continue;
        }
        const { blocks } = profiles.get(fn)!;
        let block = blocks.get(site.block);
        if (!block) {
            block = {
                reads: new Map(),
                calls: new Map(),
                before: new Map(),
                edges: new Map(),
            };
            blocks.set(site.block, block);
        }
        if (site.kind === "read") {
            block.reads.set(site.before, site.id);
            continue;
        }
        if (site.kind === "call") {
            block.calls.set(site.before, site);
            continue;
        }
        const [points, key] =
            "to" in site ? [block.edges, site.to] : [block.before, site.before];
        const list = points.get(key) ?? [];
        list.push(site);
        points.set(key, list);
    }
    return profiles;
}

// Counter leaves never reach a safepoint. Bind the original call emitter
// before operation lowering wraps calls with stack maps and register spills.
export function bindProfileEvents(
    a: Assembler,
    originalCall: (name: string) => void,
) {
    return (events: readonly ProfileSite[] | undefined) => {
        if (events)
            for (const site of events) emitProfileEvent(a, originalCall, site);
    };
}

// Only at operation boundaries, after frame entry or on an already selected
// edge. No flags or volatile GPRs are live there. Both leaves preserve every
// XMM and nonvolatile register, never allocate, throw, or call out.
export function emitProfileEvent(
    a: Assembler,
    call: (name: string) => void,
    site: ProfileSite,
    callee?: Mem,
) {
    a.mov("rcx", site.id + 1);
    if (site.kind === "call") {
        a.lea("rdx", callee!);
        call("profile.call");
    } else {
        a.mov(
            "rdx",
            site.kind === "inline"
                ? site.target
                : site.kind === "entry"
                  ? site.owner
                  : unknown,
        );
        call("profile.count");
    }
}

function emitTargets(
    b: RuntimeBuilder,
    module: ModuleIR,
    program: NativeProgram,
    link: RuntimeLink,
    baseKey: string,
) {
    // Linkers preserve text fragment order. Binary search the relocated
    // addresses, keeping the address table private to the image. Other
    // callable code (builtins and prelude) has a separate high-bit ID space.
    const ids = new Map(module.functions.map((fn, i) => [fn.id, i]));
    const mapping: [string, number][] = [];
    for (const { section, name } of program.fragments) {
        if (section !== ".text") continue;
        // Keep every relocated address in text order, but attribute clones
        // to the same function as the original entry.
        const original = originalRealmSymbol(name);
        // Exclude OS adapters, which Darwin can replace after code generation.
        if (original.startsWith("linux.")) continue;
        let id = ids.get(original);
        if (id === undefined) {
            if (
                !original.endsWith(".code") &&
                !original.includes("js.regexpVm.") &&
                original !== "rt.emptyFunction"
            )
                continue;
            id = 0x80000000 + mapping.length;
            ids.set(original, id);
        }
        mapping.push([name, id]);
    }
    const bytes = new Uint8Array(16 * mapping.length);
    const view = new DataView(bytes.buffer);
    program.fragments.push({
        name: "profile.targets",
        section: ".rdata",
        alignment: 8,
        bytes,
        symbols: {},
        fixups: mapping.map(([name, id], i) => {
            view.setUint32(16 * i + 8, id, true);
            return { offset: 16 * i, kind: "va64", target: name, addend: 0 };
        }),
    });
    // RCX = site+1, RDX = callee Value address. Resolve the actual function
    // before dispatch (including direct guard misses, spread and tail calls).
    b.raw("profile.call", (a) => {
        const resolve = a.unique("resolve"),
            other = a.unique("other"),
            lookup = a.unique("lookup"),
            search = a.unique("search"),
            lower = a.unique("lower"),
            found = a.unique("found");
        a.label(resolve);
        a.load("rax", { base: "rdx" });
        a.cmp("rax", 5);
        a.jcc("ne", other);
        a.load("rax", { base: "rdx", disp: 8 });
        a.load("r10", { base: "rax", disp: ObjectLayout.kind });
        a.cmp("r10", FunctionKind);
        a.jcc("ne", other);
        a.load("rdx", { base: "rax", disp: FunctionLayout.bound });
        a.test("rdx", "rdx");
        a.jcc("e", lookup);
        a.add("rdx", BoundDataLayout.target);
        a.jmp(resolve);
        a.label(lookup);
        a.load("rdx", { base: "rax", disp: FunctionLayout.code });
        a.lea("r11", { rip: "profile.targets" });
        a.mov("r8", 0);
        a.mov("r9", mapping.length);
        a.label(search);
        a.cmp("r8", "r9");
        a.jcc("ae", other);
        a.mov("r10", "r8");
        a.add("r10", "r9");
        a.shr("r10", 1);
        a.mov("rax", "r10");
        a.shl("rax", 4);
        a.add("rax", "r11");
        a.cmpMemory("rdx", { base: "rax" });
        a.jcc("e", found);
        a.jcc("b", lower);
        a.lea("r8", { base: "r10", disp: 1 });
        a.jmp(search);
        a.label(lower);
        a.mov("r9", "r10");
        a.jmp(search);
        a.label(found);
        a.load("rdx", { base: "rax", disp: 8 }, 32);
        a.jmp("profile.count");
        a.label(other);
        a.mov("rdx", unknown);
        a.jmp("profile.count");
    });
    // Optional preludes can reuse the same numbered js.regexpVm symbols.
    // Bind the table to both the link selection and the effective runtime
    // configuration used to build the base image, even on a cache hit.
    return sourceDigest(JSON.stringify({ link, baseKey, mapping }));
}

// Fixed-size open addressing with bounded probes even when completely full.
// Empty keys are zero. A saturated count never wraps back to zero.
function emitCounters(b: RuntimeBuilder, capacity: number, epochs: boolean) {
    const epochOffset = 16 + 16 * capacity;
    b.raw("profile.count", (a) => {
        const probe = a.unique("probe"),
            hit = a.unique("hit"),
            insert = a.unique("insert"),
            drop = a.unique("drop"),
            done = a.unique("done");
        // Mix both halves before packing (site+1, target) into RCX.
        a.mov("r8", "rdx");
        a.mov("rax", 0x9e3779b1);
        a.imul("r8", "rax");
        a.add("r8", "rcx");
        a.imul("r8", "rax");
        a.shl("rcx", 32);
        a.or("rcx", "rdx");
        a.lea("r11", { rip: "profile.counts" });
        a.mov("r9", Math.min(16, capacity));
        a.label(probe);
        a.and("r8", capacity - 1);
        a.mov("r10", "r8");
        a.shl("r10", 4);
        a.add("r10", "r11");
        a.load("rax", { base: "r10", disp: 16 });
        a.cmp("rax", "rcx");
        a.jcc("e", hit);
        a.test("rax", "rax");
        a.jcc("e", insert);
        a.add("r8", 1);
        a.sub("r9", 1);
        a.cmp("r9", 0);
        a.jcc("ne", probe);
        a.jmp(drop);
        a.label(insert);
        a.store({ base: "r10", disp: 16 }, "rcx");
        a.label(hit);
        a.load("rax", { base: "r10", disp: 24 });
        a.cmp("rax", -1);
        a.jcc("e", drop);
        a.add("rax", 1);
        a.store({ base: "r10", disp: 24 }, "rax");
        if (epochs) {
            // R8 still holds the bucket index. Each epoch takes eight bytes.
            a.shl("r8", 3);
            a.add("r8", "r11");
            a.load("rax", { rip: "rt.gcEpoch" });
            a.store({ base: "r8", disp: epochOffset }, "rax");
        }
        a.ret();
        a.label(drop);
        a.mov("rax", 1);
        a.store({ base: "r11", disp: 8 }, "rax");
        a.load("rax", { base: "r11" });
        a.cmp("rax", -1);
        a.jcc("e", done);
        a.add("rax", 1);
        a.store({ base: "r11" }, "rax");
        a.label(done);
        a.ret();
    });
    return epochOffset + (epochs ? 8 * (capacity + 1) : 0);
}

export function checkProfileSize(mapBytes: number, dataBytes: number) {
    if (16 + mapBytes + dataBytes > maxProfileBytes)
        throw new CompileError([
            {
                code: "E_RESOURCE",
                file: "",
                span: { start: 0, end: 0 },
                message:
                    "Profile exceeds the 64 MiB file limit. Reduce the program size, counter capacity or optional diagnostics.",
            },
        ]);
}

export function addProfile(
    module: ModuleIR,
    program: NativeProgram,
    options: ProfileOptions,
    link: RuntimeLink,
    baseKey: string,
    cache: ReadCacheOptions = {},
    readSites: ReadonlyMap<string, number> = new Map(),
): NativeProgram {
    const b = new RuntimeBuilder();
    const nativeTargets = emitTargets(b, module, program, link, baseKey);
    const map: NativeProfileMap = {
        ...module.profile!,
        nativeTargets,
        buildId: nativeBuildId(module.profile!.buildId, nativeTargets),
    };
    program.profileBuildId = map.buildId;
    const capacity =
        options.capacity ??
        Math.min(
            maxCapacity,
            2 ** Math.ceil(Math.log2(Math.max(256, 4 * map.sites.length))),
        );
    const epochs = !!options.epochs;
    const offset = emitCounters(b, capacity, epochs);
    const snapshot = readCacheSnapshot(program, cache, readSites, capacity);
    const size = offset + snapshot.size;
    b.data("profile.counts", new Uint8Array(size), ".data");
    const diagnostics: ProfileDiagnostics | undefined =
        epochs || cache.diagnostics
            ? {
                  version: 1,
                  epochs,
                  cache: cache.diagnostics
                      ? {
                            version: readCacheEventVersion,
                            sites: snapshot.sites,
                            omitted: snapshot.omitted,
                        }
                      : undefined,
              }
            : undefined;
    const json = new TextEncoder().encode(
        JSON.stringify({
            ...map,
            diagnostics: diagnostics && {
                ...diagnostics,
                layoutId: diagnosticLayoutId(
                    map.buildId,
                    capacity,
                    diagnostics,
                ),
            },
        }),
    );
    checkProfileSize(json.length, size);
    const header = new Uint8Array(16 + json.length);
    header.set(new TextEncoder().encode("NONAPRF1"));
    const view = new DataView(header.buffer);
    view.setUint32(8, json.length, true);
    view.setUint32(12, capacity, true);
    header.set(json, 16);
    b.data("profile.header", header);
    program.fragments.push(...b.bundle.fragments);
    program.functions.push(...b.bundle.functions);
    return addExitFile(
        program,
        options.directory,
        "profile",
        "profile-",
        ".bin",
        (a, write, _digits, close) => {
            // A failed or short write produces at most a truncated file. Never
            // continue past a partial header or disturb the program's exit code.
            a.lea("rdx", { rip: "profile.header" });
            a.mov("r8", header.length);
            write(a);
            a.test("rax", "rax");
            a.jcc("e", close);
            a.load("rax", slot(48), 32);
            a.cmp("rax", header.length);
            a.jcc("ne", close);
            if (epochs) {
                a.load("rax", { rip: "rt.gcEpoch" });
                a.lea("r11", { rip: "profile.counts" });
                a.store({ base: "r11", disp: offset - 8 }, "rax");
            }
            snapshot.emit(a, offset);
            a.lea("rdx", { rip: "profile.counts" });
            a.mov("r8", size);
            write(a);
        },
    );
}
