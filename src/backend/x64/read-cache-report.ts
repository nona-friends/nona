import type { NamedFragment, NativeProgram } from "../machine/model.js";
import type { Assembler } from "./assembler.js";
import type { FunctionProfile } from "./profile.js";
import type { FunctionIR } from "../../ir/model.js";
import {
    readCacheEvents,
    readCacheLayout,
    methodCacheLayout,
    type ReadCacheOptions,
} from "../../runtime/read-cache-layout.js";

/** All read kinds share the same layout, including length and super sites. */
export function appendReadCache(
    context: {
        fragments: NamedFragment[];
        options: { propertyCache?: ReadCacheOptions };
        profile?: FunctionProfile;
        sourceName?: string;
        scripts?: string[];
    },
    fn: FunctionIR,
    block: number,
    index: number,
    op: {
        keyName?: string;
        sourceOffset?: number;
        sourceScript?: number;
        method?: boolean;
    },
): string {
    const options = context.options.propertyCache;
    const cache = "ic." + context.fragments.length;
    context.fragments.push({
        name: cache,
        section: ".data",
        alignment: 8,
        bytes: new Uint8Array(
            op.method
                ? methodCacheLayout(options).size
                : readCacheLayout(options).size,
        ),
        fixups: [],
        symbols: {},
    });
    if (options?.diagnostics && context.profile) {
        const site = context.profile.blocks.get(block)?.reads.get(index);
        if (site === undefined) throw new Error("Missing profile read site");
        context.profile.reads.push({ site, cache });
    } else if (options?.diagnostics) {
        const source = fn.id.startsWith("js.regexpVm.")
            ? "<runtime-prelude>"
            : context.scripts?.[op.sourceScript ?? 0] ||
              context.sourceName ||
              "<script>";
        const location = `${source}:${op.sourceOffset ?? fn.origin?.start ?? 0}`;
        const site = `${location} fn=${fn.id} b=${block} op=${index} key=${op.keyName}`;
        context.fragments.push(readCacheMetadata(cache, site));
    }
    return cache;
}

export interface ProfileRead {
    site: number;
    cache: string;
}

// Keep the relocation table private. Only contiguous event counters go to
// disk, excluding the cache's pointers, shape history and diagnostic labels.
export function readCacheSnapshot(
    program: NativeProgram,
    options: ReadCacheOptions,
    reads: ProfileRead[],
) {
    const stride = readCacheEvents.length * 8;
    if (reads.length) {
        const addend = readCacheLayout(options).diagnostic;
        program.fragments.push({
            name: "profile.reads",
            section: ".rdata",
            alignment: 8,
            bytes: new Uint8Array(8 * reads.length),
            symbols: {},
            fixups: reads.map(({ cache }, i) => ({
                offset: 8 * i,
                kind: "va64",
                target: cache,
                addend,
            })),
        });
    }
    return {
        size: stride * reads.length,
        emit(a: Assembler, offset: number) {
            if (!reads.length) return;
            const loop = a.unique("readCounters");
            a.lea("r8", { rip: "profile.reads" });
            a.lea("r9", { rip: "profile.counts" });
            a.add("r9", offset);
            a.mov("r10", reads.length);
            a.label(loop);
            a.load("r11", { base: "r8" });
            for (let disp = 0; disp < stride; disp += 8) {
                a.load("rax", { base: "r11", disp });
                a.store({ base: "r9", disp }, "rax");
            }
            a.add("r8", 8);
            a.add("r9", stride);
            a.sub("r10", 1);
            a.cmp("r10", 0);
            a.jcc("ne", loop);
        },
    };
}

/** Metadata is kept out of production images; it names the actual emitted site. */
export function readCacheMetadata(cache: string, site: string): NamedFragment {
    return {
        name: cache + ".read-site",
        // Realm cloning follows .data records; this diagnostic-only descriptor
        // must be cloned with the cache it describes, even without fixups.
        section: ".data",
        alignment: 1,
        bytes: new TextEncoder().encode(site),
        fixups: [],
        symbols: {},
    };
}

/** Share the exit counter printer with --call-stats, including combined builds. */
export function addReadCacheReport(
    program: NativeProgram,
    options: ReadCacheOptions,
): NativeProgram {
    if (!options.diagnostics) return program;
    const table = program.fragments.find(
        (f) => f.name === "rt.callStatsTable",
    )!;
    const sites = program.fragments.filter((f) =>
        f.name.endsWith(".read-site"),
    );
    const oldCount = Number(
        new DataView(table.bytes.buffer, table.bytes.byteOffset).getBigUint64(
            0,
            true,
        ),
    );
    const bytes = new Uint8Array(
        table.bytes.length + sites.length * readCacheEvents.length * 16,
    );
    bytes.set(table.bytes);
    new DataView(bytes.buffer).setBigUint64(
        0,
        BigInt(oldCount + sites.length * readCacheEvents.length),
        true,
    );
    let index = oldCount;
    for (const meta of sites) {
        const cache = meta.name.slice(0, -".read-site".length);
        // Keep the full source in metadata, but leave room for the event suffix
        // in the exit printer's 256-byte name limit, even on long Windows paths.
        const site =
            meta.bytes.length > 190
                ? "..." + new TextDecoder().decode(meta.bytes.slice(-190))
                : new TextDecoder().decode(meta.bytes);
        for (const [eventIndex, event] of readCacheEvents.entries()) {
            const name = `ic.report.${index}`;
            const text = new TextEncoder().encode(
                `ic ${cache} ${site} ${event}`,
            );
            const record = new Uint8Array(8 + text.length);
            new DataView(record.buffer).setBigUint64(
                0,
                BigInt(text.length),
                true,
            );
            record.set(text, 8);
            program.fragments.push({
                name,
                section: ".rdata",
                alignment: 8,
                bytes: record,
                fixups: [],
                symbols: {},
            });
            table.fixups.push(
                {
                    offset: 8 + index * 16,
                    kind: "va64",
                    target: name,
                    addend: 0,
                },
                {
                    offset: 16 + index * 16,
                    kind: "va64",
                    target: cache,
                    addend:
                        readCacheLayout(options).diagnostic + eventIndex * 8,
                },
            );
            index++;
        }
    }
    table.bytes = bytes;
    return program;
}
