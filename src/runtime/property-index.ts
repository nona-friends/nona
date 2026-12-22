import { RuntimeBuilder, slot } from "./abi.js";
import { ObjectLayout as O, PropertyLayout as P } from "./object-layout.js";
import type { Assembler } from "../backend/machine/context.js";

/**
 * Hash index for property lists.
 *
 * Own properties live in a singly linked list, so a lookup walked the whole
 * list: finding an element of a large array, or any named key of an object
 * with many elements, was linear, and building such objects quadratic. An
 * object whose lookups walk a long list gets an open-addressing hash table
 * (raw heap, outside the GC) from key to property node. The list stays the
 * source of truth for key order and for the GC; the table only speeds up
 * rt.findOwnProperty. Node creation (rt.propIndexAdd) and unlinking
 * (rt.propIndexDrop) keep an existing table in sync; the GC frees the table
 * with its object.
 *
 * Table: capacity (power of two), live entries, used slots (live +
 * tombstones), then capacity entries of {hash, node, link, 0}. Hash 0 marks
 * an empty slot and -1 a removed one; key hashes are odd and non-negative.
 * Used slots stay at most half the capacity, so probing terminates.
 *
 * link is the address of the word that points at the node: the object's
 * ObjectLayout.properties for the head, otherwise the next field of the node
 * before it, or 0 when unknown. It lets rt.deleteProperty unlink a node
 * without walking the list from the head; deleting the oldest keys first
 * used to be quadratic. Every list change keeps it right: nodes are only
 * linked at the head (rt.propIndexAdd updates the old head's link) and an
 * unlinked node's successor inherits its link (rt.propIndexDrop). A user
 * still checks that the word holds the node and walks the list otherwise.
 */
export const PropertyIndexLayout = {
    capacity: 0,
    live: 8,
    used: 16,
    entries: 24,
} as const;
/** Entries are 32 bytes: a slot number shifted by this is its offset. */
const entryShift = 5;
const T = PropertyIndexLayout;
/** Linear scans at least this long build a table for the object. */
export const propertyIndexThreshold = 32;

const keyHashCacheEntries = 1024;
/** R10 = the rt.keyHashCache entry {record, hash} for the key record in RCX. Clobbers R11. */
const keyHashEntry = (a: Assembler) => {
    a.mov("r10", "rcx");
    a.shr("r10", 4);
    a.and("r10", keyHashCacheEntries - 1);
    a.shl("r10", 4);
    a.lea("r11", { rip: "rt.keyHashCache" });
    a.add("r10", "r11");
};

/** The bit rt.keyFilterBit gives the string key `name` (the same arithmetic, at build time). */
export function keyFilterBitOf(name: string): bigint {
    const mask = (1n << 64n) - 1n,
        k = 0x9e3779b1n,
        mix = (h: bigint, unit: number) => ((h ^ BigInt(unit)) * k) & mask;
    const length = name.length;
    let h = BigInt(length);
    if (length) {
        h = (h * k) & mask;
        h = mix(h, name.charCodeAt(0));
        h = mix(h, name.charCodeAt(length - 1));
        h = mix(h, name.charCodeAt(length >> 1));
    }
    let bit = (h >> 20n) & 63n;
    if (bit === 63n) bit = 62n;
    return 1n << bit;
}

export function emitPropertyIndex(b: RuntimeBuilder): void {
    // RCX key (string or symbol record) -> RAX hash. Pure, no calls.
    // String keys remember their hash in rt.keyHashCache, a direct-mapped table
    // keyed by the record's address: the same few key records (literals, field
    // names) are looked up over and over, and hashing them cost more than the
    // probe. Strings are immutable and only the collector frees them, so an
    // entry stays right until a collection, which empties the table.
    b.data(
        "rt.keyHashCache",
        new Uint8Array(keyHashCacheEntries * 16),
        ".data",
    );
    b.fn("rt.propKeyHash", 40, (a) => {
        const symbol = a.unique("symbol"),
            loop = a.unique("loop"),
            done = a.unique("done"),
            miss = a.unique("miss"),
            hit = a.unique("hit");
        a.load("r8", { base: "rcx" });
        a.cmp("r8", -1);
        a.jcc("e", symbol);
        keyHashEntry(a);
        a.load("r11", { base: "r10" });
        a.cmp("r11", "rcx");
        a.jcc("ne", miss);
        a.load("rax", { base: "r10", disp: 8 });
        a.jmp(hit);
        a.label(miss);
        a.mov("rax", 0xcbf29ce484222325n);
        a.load("r9", { rip: "rt.hashSeed" });
        a.xor("rax", "r9");
        a.xor("rax", "r8");
        a.mov("r9", 0x100000001b3n);
        a.lea("r10", { base: "rcx", disp: 8 });
        a.label(loop);
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("r11", { base: "r10" }, 16);
        a.xor("rax", "r11");
        a.imul("rax", "r9");
        a.add("r10", 2);
        a.sub("r8", 1);
        a.jmp(loop);
        a.label(symbol);
        a.mov("rax", "rcx");
        a.mov("r9", 0x9e3779b97f4a7c15n);
        a.imul("rax", "r9");
        a.label(done);
        a.shl("rax", 1);
        a.shr("rax", 1);
        a.or("rax", 1);
        {
            const stored = a.unique("stored");
            a.load("r8", { base: "rcx" });
            a.cmp("r8", -1);
            a.jcc("e", stored);
            keyHashEntry(a);
            a.store({ base: "r10" }, "rcx");
            a.store({ base: "r10", disp: 8 }, "rax");
            a.label(stored);
        }
        a.label(hit);
    });
    // RCX key record -> RAX its bit in an object's key filter (keyFilterBitOf
    // computes it at build time for a string key): one of bits
    // 0-62 (bit 63 is keyFilterValid), chosen from the length and the first,
    // middle and last code units of a string (a symbol: from its address), so
    // equal keys always get the same bit without hashing the whole name.
    // Clobbers RCX, R8-R10.
    b.fn("rt.keyFilterBit", 40, (a) => {
        const symbol = a.unique("symbol"),
            mixed = a.unique("mixed"),
            fine = a.unique("fine");
        a.load("r8", { base: "rcx" });
        a.cmp("r8", -1);
        a.jcc("e", symbol);
        a.mov("rax", "r8");
        a.test("r8", "r8");
        a.jcc("e", mixed);
        a.mov("r9", 0x9e3779b1);
        a.imul("rax", "r9");
        a.load("r10", { base: "rcx", disp: 8 }, 16);
        a.xor("rax", "r10");
        a.imul("rax", "r9");
        a.mov("r10", "r8");
        a.add("r10", "r10");
        a.add("r10", "rcx");
        a.load("r10", { base: "r10", disp: 6 }, 16);
        a.xor("rax", "r10");
        a.imul("rax", "r9");
        a.mov("r10", "r8");
        a.and("r10", -2);
        a.add("r10", "rcx");
        a.load("r10", { base: "r10", disp: 8 }, 16);
        a.xor("rax", "r10");
        a.imul("rax", "r9");
        a.jmp(mixed);
        a.label(symbol);
        a.mov("rax", "rcx");
        a.mov("r9", 0x9e3779b97f4a7c15n);
        a.imul("rax", "r9");
        a.label(mixed);
        a.shr("rax", 20);
        a.and("rax", 63);
        a.cmp("rax", 63);
        a.jcc("ne", fine);
        a.mov("rax", 62);
        a.label(fine);
        a.mov("rcx", "rax");
        a.mov("rax", 1);
        a.shl("rax", "cl");
    });
    // Called by the collector after a sweep: freed records may be reused.
    b.fn("rt.keyHashCacheClear", 40, (a) => {
        a.push("rdi");
        a.lea("rdi", { rip: "rt.keyHashCache" });
        a.mov("rcx", keyHashCacheEntries * 2);
        a.mov("rax", 0);
        a.repStosq();
        a.pop("rdi");
    });
    // RCX table, RDX hash, R8 key or 0. RAX entry address of the key (R10 = 1)
    // or of the first empty slot (R10 = 0). With R8 = 0 it only finds a slot.
    b.fn("rt.propIndexProbe", 88, (a) => {
        const loop = a.unique("loop"),
            found = a.unique("found"),
            empty = a.unique("empty"),
            next = a.unique("next"),
            done = a.unique("done");
        // RCX table, RDX hash, R8 key, R9 mask, RAX slot, R11 entry address.
        a.load("r9", { base: "rcx", disp: T.capacity });
        a.sub("r9", 1);
        a.mov("rax", "rdx");
        a.shr("rax", 7);
        a.and("rax", "r9");
        a.label(loop);
        a.mov("r11", "rax");
        a.shl("r11", entryShift);
        a.add("r11", "rcx");
        a.load("r10", { base: "r11", disp: T.entries });
        a.test("r10", "r10");
        a.jcc("e", empty);
        a.test("r8", "r8");
        a.jcc("e", next);
        a.cmp("r10", "rdx");
        a.jcc("ne", next);
        // Same hash: the same key record (the usual case), else compare contents.
        a.load("r10", { base: "r11", disp: T.entries + 8 });
        a.load("r10", { base: "r10", disp: P.key });
        a.cmp("r10", "r8");
        a.jcc("e", found);
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.store(slot(64), "rax");
        a.store(slot(72), "r11");
        a.mov("rcx", "r10");
        a.mov("rdx", "r8");
        a.call("rt.compareStrings");
        a.mov("r10", "rax");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r8", slot(56));
        a.load("rax", slot(64));
        a.load("r11", slot(72));
        a.load("r9", { base: "rcx", disp: T.capacity });
        a.sub("r9", 1);
        a.test("r10", "r10");
        a.jcc("e", found);
        a.label(next);
        a.add("rax", 1);
        a.and("rax", "r9");
        a.jmp(loop);
        a.label(found);
        a.lea("rax", { base: "r11", disp: T.entries });
        a.mov("r10", 1);
        a.jmp(done);
        a.label(empty);
        a.lea("rax", { base: "r11", disp: T.entries });
        a.mov("r10", 0);
        a.label(done);
    });
    // RCX object, RDX key. RAX property node or 0.
    b.fn("rt.propIndexFind", 56, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const missing = a.unique("missing"),
            done = a.unique("done");
        a.mov("rcx", "rdx");
        a.call("rt.propKeyHash");
        a.mov("rdx", "rax");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r8", slot(48));
        a.call("rt.propIndexProbe");
        a.test("r10", "r10");
        a.jcc("e", missing);
        a.load("rax", { base: "rax", disp: 8 });
        a.jmp(done);
        a.label(missing);
        a.mov("rax", 0);
        a.label(done);
    });
    // RCX table, RDX hash, R8 node whose key is absent from the table, R9 its
    // link (0 when unknown).
    b.fn("rt.propIndexPlace", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.store(slot(64), "r9");
        a.mov("r8", 0);
        a.call("rt.propIndexProbe");
        a.load("rdx", slot(48));
        a.store({ base: "rax" }, "rdx");
        a.load("r8", slot(56));
        a.store({ base: "rax", disp: 8 }, "r8");
        a.load("r9", slot(64));
        a.store({ base: "rax", disp: 16 }, "r9");
        a.load("rcx", slot(40));
        a.load("r11", { base: "rcx", disp: T.live });
        a.add("r11", 1);
        a.store({ base: "rcx", disp: T.live }, "r11");
        a.load("r11", { base: "rcx", disp: T.used });
        a.add("r11", 1);
        a.store({ base: "rcx", disp: T.used }, "r11");
    });
    // RCX object, RDX live entries to hold. Allocates a fresh table sized for
    // them, moves the live entries of the old table and frees it.
    b.fn("rt.propIndexResize", 104, (a) => {
        a.store(slot(40), "rcx");
        a.add("rdx", 1);
        a.shl("rdx", 2);
        a.mov("rax", 16);
        const grow = a.unique("grow"),
            sized = a.unique("sized");
        a.label(grow);
        a.cmp("rax", "rdx");
        a.jcc("ae", sized);
        a.shl("rax", 1);
        a.jmp(grow);
        a.label(sized);
        a.store(slot(48), "rax");
        a.mov("r8", "rax");
        a.shl("r8", entryShift);
        a.add("r8", T.entries);
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 8);
        if (b.gcProfile) a.call("rt.gcProfileTableAlloc.property");
        else a.callImport("HeapAlloc");
        a.test("rax", "rax");
        const ok = a.unique("ok");
        a.jcc("ne", ok);
        a.call("rt.fail");
        a.label(ok);
        a.load("r10", slot(48));
        a.store({ base: "rax", disp: T.capacity }, "r10");
        a.mov("r10", 0);
        a.store({ base: "rax", disp: T.live }, "r10");
        a.store({ base: "rax", disp: T.used }, "r10");
        a.store(slot(56), "rax");
        const noOld = a.unique("noOld"),
            loop = a.unique("loop"),
            skip = a.unique("skip"),
            moved = a.unique("moved");
        a.load("rcx", slot(40));
        a.load("r10", { base: "rcx", disp: O.index });
        a.store(slot(64), "r10");
        a.test("r10", "r10");
        a.jcc("e", noOld);
        a.mov("rax", 0);
        a.store(slot(72), "rax");
        a.label(loop);
        a.load("r10", slot(64));
        a.load("rax", slot(72));
        a.load("r11", { base: "r10", disp: T.capacity });
        a.cmp("rax", "r11");
        a.jcc("ae", moved);
        a.shl("rax", entryShift);
        a.add("rax", "r10");
        a.load("rdx", { base: "rax", disp: T.entries });
        a.test("rdx", "rdx");
        a.jcc("e", skip);
        a.cmp("rdx", -1);
        a.jcc("e", skip);
        a.load("r8", { base: "rax", disp: T.entries + 8 });
        a.load("r9", { base: "rax", disp: T.entries + 16 });
        a.load("rcx", slot(56));
        a.call("rt.propIndexPlace");
        a.label(skip);
        a.load("rax", slot(72));
        a.add("rax", 1);
        a.store(slot(72), "rax");
        a.jmp(loop);
        a.label(moved);
        a.load("r8", slot(64));
        a.load("rcx", { rip: "rt.heap" });
        a.mov("rdx", 0);
        if (b.gcProfile) a.call("rt.gcProfileTableFree.property");
        else a.callImport("HeapFree");
        a.label(noOld);
        a.load("rcx", slot(40));
        a.load("rax", slot(56));
        a.store({ base: "rcx", disp: O.index }, "rax");
    });
    // RCX object, RDX property node just linked into its list (its key was not
    // an own key before). Keeps an existing table in sync; returns the node.
    b.fn("rt.propIndexAdd", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const done = a.unique("done"),
            room = a.unique("room");
        // The key's bit joins the object's key filter (named-properties.ts).
        a.load("rcx", { base: "rdx", disp: P.key });
        a.call("rt.keyFilterBit");
        a.load("rcx", slot(40));
        a.load("r10", { base: "rcx", disp: O.keys });
        a.or("r10", "rax");
        a.store({ base: "rcx", disp: O.keys }, "r10");
        a.load("rdx", slot(48));
        a.call("rt.elementsNoteNode");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r10", { base: "rcx", disp: O.index });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("rdx", { base: "r10", disp: T.used });
        a.add("rdx", 1);
        a.shl("rdx", 1);
        a.load("r11", { base: "r10", disp: T.capacity });
        a.cmp("rdx", "r11");
        a.jcc("be", room);
        a.load("rdx", { base: "r10", disp: T.live });
        a.call("rt.propIndexResize");
        a.label(room);
        a.load("rcx", slot(48));
        a.load("rcx", { base: "rcx", disp: P.key });
        a.call("rt.propKeyHash");
        // Linked at the head: its link is the object's list word, and the old head
        // now hangs from its next field.
        {
            const head = a.unique("head"),
                placed = a.unique("placed");
            a.mov("r9", 0);
            a.load("rcx", slot(40));
            a.load("r8", { base: "rcx", disp: O.properties });
            a.load("r10", slot(48));
            a.cmp("r8", "r10");
            a.jcc("ne", head);
            a.lea("r9", { base: "rcx", disp: O.properties });
            a.label(head);
            a.mov("rdx", "rax");
            a.load("rcx", { base: "rcx", disp: O.index });
            a.load("r8", slot(48));
            a.call("rt.propIndexPlace");
            a.load("rcx", slot(40));
            a.load("r10", slot(48));
            a.load("r8", { base: "rcx", disp: O.properties });
            a.cmp("r8", "r10");
            a.jcc("ne", placed);
            a.load("r8", { base: "r10", disp: P.next });
            a.test("r8", "r8");
            a.jcc("e", placed);
            a.lea("rdx", { base: "r10", disp: P.next });
            a.call("rt.propIndexSetLink");
            a.label(placed);
        }
        a.label(done);
        a.load("rax", slot(48));
    });
    // RCX object, RDX key of a node being unlinked.
    b.fn("rt.propIndexDrop", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const done = a.unique("done");
        a.call("rt.elementsDropNode");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r10", { base: "rcx", disp: O.index });
        a.test("r10", "r10");
        a.jcc("e", done);
        a.mov("rcx", "rdx");
        a.call("rt.propKeyHash");
        a.mov("rdx", "rax");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r8", slot(48));
        a.call("rt.propIndexProbe");
        a.test("r10", "r10");
        a.jcc("e", done);
        // The unlinked node's successor (its next field is still intact) now hangs
        // from the word that held the node.
        a.load("r10", { base: "rax", disp: 8 });
        a.load("r11", { base: "rax", disp: 16 });
        a.store(slot(56), "r11");
        a.load("r8", { base: "r10", disp: P.next });
        a.store(slot(64), "r8");
        a.mov("r10", -1);
        a.store({ base: "rax" }, "r10");
        a.mov("r10", 0);
        a.store({ base: "rax", disp: 8 }, "r10");
        a.store({ base: "rax", disp: 16 }, "r10");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r10", { base: "rcx", disp: T.live });
        a.sub("r10", 1);
        a.store({ base: "rcx", disp: T.live }, "r10");
        a.load("r8", slot(64));
        a.test("r8", "r8");
        a.jcc("e", done);
        a.load("rcx", slot(40));
        a.load("rdx", slot(56));
        a.call("rt.propIndexSetLink");
        a.label(done);
    });
    // RCX object with a table, RDX link (or 0), R8 node in its list: records the
    // node's link. Nothing happens when the node's key is not in the table.
    b.fn("rt.propIndexSetLink", 72, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        const done = a.unique("done");
        a.load("rcx", { base: "r8", disp: P.key });
        a.call("rt.propKeyHash");
        a.mov("rdx", "rax");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r8", slot(56));
        a.load("r8", { base: "r8", disp: P.key });
        a.call("rt.propIndexProbe");
        a.test("r10", "r10");
        a.jcc("e", done);
        a.load("r10", { base: "rax", disp: 8 });
        a.load("r11", slot(56));
        a.cmp("r10", "r11");
        a.jcc("ne", done);
        a.load("rdx", slot(48));
        a.store({ base: "rax", disp: 16 }, "rdx");
        a.label(done);
    });
    // RCX object with a table, RDX key. RAX the verified link of the key's node
    // (the word holding it), or 0 when the link is unknown; R10 is 0 when the
    // key is not an own key at all.
    b.fn("rt.propIndexLink", 56, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        const done = a.unique("done"),
            unknown = a.unique("unknown");
        a.mov("rcx", "rdx");
        a.call("rt.propKeyHash");
        a.mov("rdx", "rax");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r8", slot(48));
        a.call("rt.propIndexProbe");
        a.test("r10", "r10");
        const missing = a.unique("missing");
        a.jcc("e", missing);
        a.load("r11", { base: "rax", disp: 8 });
        a.load("rax", { base: "rax", disp: 16 });
        a.mov("r10", 1);
        a.test("rax", "rax");
        a.jcc("e", done);
        a.load("r8", { base: "rax" });
        a.cmp("r8", "r11");
        a.jcc("e", done);
        a.label(unknown);
        a.mov("rax", 0);
        a.mov("r10", 1);
        a.jmp(done);
        a.label(missing);
        a.mov("rax", 0);
        a.mov("r10", 0);
        a.label(done);
    });
    // RCX object: build a table from the whole property list.
    b.fn("rt.propIndexBuild", 72, (a) => {
        a.store(slot(40), "rcx");
        const count = a.unique("count"),
            counted = a.unique("counted"),
            fill = a.unique("fill"),
            filled = a.unique("filled");
        a.load("rax", { base: "rcx", disp: O.properties });
        a.mov("rdx", 0);
        a.label(count);
        a.test("rax", "rax");
        a.jcc("e", counted);
        a.add("rdx", 1);
        a.load("rax", { base: "rax", disp: P.next });
        a.jmp(count);
        a.label(counted);
        a.load("rcx", slot(40));
        a.call("rt.propIndexResize");
        a.load("rcx", slot(40));
        a.load("rax", { base: "rcx", disp: O.properties });
        a.store(slot(48), "rax");
        a.lea("rax", { base: "rcx", disp: O.properties });
        a.store(slot(56), "rax");
        a.label(fill);
        a.load("rax", slot(48));
        a.test("rax", "rax");
        a.jcc("e", filled);
        a.load("rcx", { base: "rax", disp: P.key });
        a.call("rt.propKeyHash");
        a.mov("rdx", "rax");
        a.load("rcx", slot(40));
        a.load("rcx", { base: "rcx", disp: O.index });
        a.load("r8", slot(48));
        a.load("r9", slot(56));
        a.call("rt.propIndexPlace");
        a.load("rax", slot(48));
        a.lea("r10", { base: "rax", disp: P.next });
        a.store(slot(56), "r10");
        a.load("rax", { base: "rax", disp: P.next });
        a.store(slot(48), "rax");
        a.jmp(fill);
        a.label(filled);
    });
}
