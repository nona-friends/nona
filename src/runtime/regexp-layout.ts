import { ObjectLayout as O } from "./object-layout.js";

export const RegExpKind = 10;
// Creation order. The replacement guard walks these nodes newest first.
export const regexpAccessors = [
    "dotAll",
    "flags",
    "global",
    "hasIndices",
    "ignoreCase",
    "multiline",
    "source",
    "sticky",
    "unicode",
    "unicodeSets",
];
export const RegExpLayout = {
    pattern: O.size,
    flags: O.size + 8,
    // Optional GC-traced string from the rooted VM compilation result.
    rejectUnits: O.size + 16,
    size: O.size + 24,
} as const;
export const flagGetters = [
    ["hasIndices", "d"],
    ["global", "g"],
    ["ignoreCase", "i"],
    ["multiline", "m"],
    ["dotAll", "s"],
    ["unicode", "u"],
    ["unicodeSets", "v"],
    ["sticky", "y"],
] as const;
// Flag bits of rt.validateRegExpFlags, in stored-flags order.
export const constructorFlagBits = [
    ["d", 64],
    ["g", 1],
    ["i", 2],
    ["m", 4],
    ["s", 8],
    ["u", 16],
    ["v", 128],
    ["y", 32],
] as const;
