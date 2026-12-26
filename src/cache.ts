/**
 * On-disk cache of the compiled runtime and preludes (the "base image" of
 * codegen). Generating it is most of the time of a first compile; with the
 * cache a CLI build only compiles the program itself. Node.js only: the
 * browser playground keeps the in-memory cache.
 *
 * Entries are keyed by the code generation options and a fingerprint of the
 * compiler's own files, so a different compiler build never reads an entry
 * written by another one. A missing, foreign or damaged entry is a miss.
 */
import { createHash, randomUUID } from "node:crypto";
import {
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    statSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BaseImage, BaseImageCache } from "./backend/x64/base-image.js";
import type { Fixup } from "./backend/machine/model.js";
import type { InvalidationReason } from "./incremental-cache.js";

const magic = "NONABAS2";
// The order is part of this private cache version. Keep all machine targets.
const fixupKinds: Fixup["kind"][] = [
    "rel32",
    "rva32",
    "va64",
    "arm64-page21",
    "arm64-pageoff12",
    "arm64-branch26",
];

/** Windows may return ENOENT for a child of a regular file as well as absence. */
export function cacheReadFailure(
    path: string,
    error: unknown,
): InvalidationReason {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        return "inaccessible";
    let parent = dirname(path);
    for (;;) {
        try {
            return statSync(parent).isDirectory() ? "missing" : "inaccessible";
        } catch (probe) {
            if ((probe as NodeJS.ErrnoException).code !== "ENOENT")
                return "inaccessible";
            const next = dirname(parent);
            if (next === parent) return "inaccessible";
            parent = next;
        }
    }
}

/** The default cache directory: NONA_CACHE_DIR, else the platform's user cache directory. */
export function defaultCacheDirectory(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
): string {
    if (env.NONA_CACHE_DIR) return env.NONA_CACHE_DIR;
    if (platform === "win32")
        return join(
            env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
            "nona",
            "cache",
        );
    if (platform === "darwin")
        return join(homedir(), "Library", "Caches", "nona");
    return join(env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "nona");
}

let fingerprint: string | undefined;
/** Hash of every JavaScript file of the compiler (the directory of this module). */
export function compilerFingerprint(): string {
    if (fingerprint !== undefined) return fingerprint;
    const root = dirname(fileURLToPath(import.meta.url)),
        hash = createHash("sha256");
    const walk = (directory: string): void => {
        for (const entry of readdirSync(directory, {
            withFileTypes: true,
        }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (entry.name.endsWith(".js")) {
                hash.update(path.slice(root.length));
                hash.update("\0");
                hash.update(readFileSync(path));
                hash.update("\0");
            }
        }
    };
    walk(root);
    return (fingerprint = hash.digest("hex"));
}

interface StoredFragment {
    name: string;
    section: BaseImage["fragments"][number]["section"];
    alignment?: number;
    // Flat groups of offset, target index, addend and relocation kind.
    fixups: number[];
    syscalls?: BaseImage["fragments"][number]["syscalls"];
    symbols: Record<string, number>;
    offset: number;
    length: number;
}
interface StoredImage {
    targets: string[];
    fragments: StoredFragment[];
    functions: BaseImage["functions"];
    imports: BaseImage["imports"];
    literals: [string, string][];
    serial: number;
}

export function encodeBaseImage(image: BaseImage): Uint8Array {
    // Runtime images contain hundreds of thousands of relocations. Intern
    // repeated symbols once rather than parsing each target for every use.
    const targets: string[] = [];
    const ids = new Map<string, number>();
    let offset = 0;
    const fragments: StoredFragment[] = image.fragments.map((f) => {
        const fixups: number[] = [];
        for (const fixup of f.fixups) {
            let id = ids.get(fixup.target);
            if (id === undefined) {
                id = targets.length;
                ids.set(fixup.target, id);
                targets.push(fixup.target);
            }
            const kind = fixupKinds.indexOf(fixup.kind);
            if (kind < 0) throw new Error("unknown fixup kind");
            fixups.push(fixup.offset, id, fixup.addend, kind);
        }
        const stored: StoredFragment = {
            name: f.name,
            section: f.section,
            fixups,
            symbols: f.symbols,
            offset,
            length: f.bytes.length,
        };
        if (f.alignment !== undefined) stored.alignment = f.alignment;
        if (f.syscalls !== undefined) stored.syscalls = f.syscalls;
        offset += f.bytes.length;
        return stored;
    });
    const header = Buffer.from(
        JSON.stringify({
            fragments,
            targets,
            functions: image.functions,
            imports: image.imports,
            literals: [...image.literals],
            serial: image.serial,
        } satisfies StoredImage),
    );
    const out = Buffer.alloc(12 + header.length + offset);
    out.write(magic, 0, "latin1");
    out.writeUInt32LE(header.length, 8);
    header.copy(out, 12);
    let at = 12 + header.length;
    for (const f of image.fragments) {
        out.set(f.bytes, at);
        at += f.bytes.length;
    }
    return out;
}

export function decodeBaseImage(data: Uint8Array): BaseImage | undefined {
    const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (buffer.length < 12 || buffer.toString("latin1", 0, 8) !== magic)
        return undefined;
    const length = buffer.readUInt32LE(8);
    if (12 + length > buffer.length) return undefined;
    const stored = JSON.parse(
            buffer.toString("utf8", 12, 12 + length),
        ) as StoredImage,
        blob = 12 + length;
    const fragments = stored.fragments.map((f) => {
        if (blob + f.offset + f.length > buffer.length)
            throw new Error("truncated");
        const packed = f.fixups;
        if (!Array.isArray(packed) || packed.length % 4 !== 0)
            throw new Error("invalid fixup table");
        const fixups = new Array<Fixup>(packed.length / 4);
        for (let i = 0; i < packed.length; i += 4) {
            const offset = packed[i]!,
                id = packed[i + 1]!,
                addend = packed[i + 2]!,
                index = packed[i + 3]!;
            const target = stored.targets[id],
                kind = fixupKinds[index];
            if (
                !Number.isSafeInteger(offset) ||
                offset < 0 ||
                !Number.isInteger(id) ||
                typeof target !== "string" ||
                !Number.isSafeInteger(addend) ||
                !Number.isInteger(index) ||
                !kind
            )
                throw new Error("invalid cached fixup");
            fixups[i / 4] = { offset, target, addend, kind };
        }
        const fragment: BaseImage["fragments"][number] = {
            name: f.name,
            section: f.section,
            fixups,
            symbols: f.symbols,
            bytes: Uint8Array.from(
                buffer.subarray(blob + f.offset, blob + f.offset + f.length),
            ),
        };
        if (f.alignment !== undefined) fragment.alignment = f.alignment;
        if (f.syscalls !== undefined)
            fragment.syscalls = f.syscalls.map((call) => ({ ...call }));
        return fragment;
    });
    return {
        fragments,
        functions: stored.functions,
        imports: stored.imports,
        literals: new Map(stored.literals),
        serial: stored.serial,
    };
}

/** A BaseImageCache in `directory` (created on first write). */
export function fileBaseImageCache(
    directory: string = defaultCacheDirectory(),
    onRead?: (bytes: number, reason?: InvalidationReason) => void,
): BaseImageCache {
    const file = (key: string) =>
        join(
            directory,
            createHash("sha256")
                .update(compilerFingerprint())
                .update("\0")
                .update(key)
                .digest("hex")
                .slice(0, 40) + ".bin",
        );
    return {
        get(key) {
            let bytes = 0;
            try {
                const data = readFileSync(file(key));
                bytes = data.byteLength;
                const image = decodeBaseImage(data);
                onRead?.(bytes, image ? undefined : "incompatible");
                return image;
            } catch (error) {
                onRead?.(
                    bytes,
                    bytes ? "corrupt" : cacheReadFailure(file(key), error),
                );
                return undefined;
            }
        },
        set(key, image) {
            // Best effort: a read-only or full disk only costs the next build time.
            const target = file(key),
                temporary = target + "." + randomUUID() + ".tmp";
            try {
                mkdirSync(directory, { recursive: true });
                writeFileSync(temporary, encodeBaseImage(image));
                renameSync(temporary, target);
            } catch {
                try {
                    unlinkSync(temporary);
                } catch {
                    /* nothing was written */
                }
            }
        },
    };
}
