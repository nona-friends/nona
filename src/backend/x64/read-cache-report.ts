import type { NamedFragment, NativeProgram } from "../machine/model.js";
import type { FunctionIR } from "../../ir/model.js";
import {
    FieldCacheLayout,
    fieldCacheEvents,
    readCacheEvents,
    readCacheLayout,
    methodCacheLayout,
    type ReadCacheOptions,
} from "../../runtime/read-cache-layout.js";

const fieldCachePrefix = "fc.";

export function hasFieldCache(fragments: readonly NamedFragment[]): boolean {
    return fragments.some((f) => f.name.startsWith(fieldCachePrefix));
}

export interface PropertyCacheSite {
    kind: string;
    keyName?: string;
    sourceOffset?: number;
    sourceScript?: number;
    method?: boolean;
}

/** Per-site records and optional attribution for reads and field definitions. */
export function appendPropertyCache(
    context: {
        fragments: NamedFragment[];
        options: { propertyCache?: ReadCacheOptions };
        sourceName?: string;
        scripts?: string[];
    },
    fn: FunctionIR,
    block: number,
    index: number,
    op: PropertyCacheSite,
): string {
    const options = context.options.propertyCache;
    const field = op.kind === "defineField";
    const cache = (field ? fieldCachePrefix : "ic.") + context.fragments.length;
    context.fragments.push({
        name: cache,
        section: ".data",
        alignment: 8,
        bytes: new Uint8Array(
            field
                ? FieldCacheLayout.size +
                      (options?.diagnostics ? fieldCacheEvents.length * 8 : 0)
                : op.method
                  ? methodCacheLayout(options).size
                  : readCacheLayout(options).size,
        ),
        fixups: [],
        symbols: {},
    });
    if (options?.diagnostics) {
        const source = fn.id.startsWith("js.regexpVm.")
            ? "<runtime-prelude>"
            : context.scripts?.[op.sourceScript ?? 0] ||
              context.sourceName ||
              "<script>";
        const location = `${source}:${op.sourceOffset ?? fn.origin?.start ?? 0}`;
        const site = `${location} fn=${fn.id} b=${block} op=${index} key=${op.keyName}`;
        context.fragments.push(cacheMetadata(cache, site, field));
    }
    return cache;
}

/** Metadata is kept out of production images; it names the actual emitted site. */
function cacheMetadata(
    cache: string,
    site: string,
    field: boolean,
): NamedFragment {
    return {
        name: cache + (field ? ".field-site" : ".read-site"),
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
    const sites = program.fragments.filter(
        (f) => f.name.endsWith(".read-site") || f.name.endsWith(".field-site"),
    );
    const count = sites.reduce(
        (n, site) =>
            n +
            (site.name.endsWith(".field-site")
                ? fieldCacheEvents.length
                : readCacheEvents.length),
        0,
    );
    const oldCount = Number(
        new DataView(table.bytes.buffer, table.bytes.byteOffset).getBigUint64(
            0,
            true,
        ),
    );
    const bytes = new Uint8Array(table.bytes.length + count * 16);
    bytes.set(table.bytes);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(oldCount + count), true);
    let index = oldCount;
    for (const meta of sites) {
        const field = meta.name.endsWith(".field-site");
        const cache = meta.name.slice(0, meta.name.lastIndexOf("."));
        const events = field ? fieldCacheEvents : readCacheEvents;
        const diagnostic = field
            ? FieldCacheLayout.size
            : readCacheLayout(options).diagnostic;
        // Keep the full source in metadata, but leave room for the event suffix
        // in the exit printer's 256-byte name limit, even on long Windows paths.
        const site =
            meta.bytes.length > 190
                ? "..." + new TextDecoder().decode(meta.bytes.slice(-190))
                : new TextDecoder().decode(meta.bytes);
        for (const [eventIndex, event] of events.entries()) {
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
                    addend: diagnostic + eventIndex * 8,
                },
            );
            index++;
        }
    }
    table.bytes = bytes;
    return program;
}
