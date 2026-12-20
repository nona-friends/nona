// This source is compiled by Nona itself for the native RegExp fallback.
// It deliberately uses only language features implemented by the frontend.
import { regexpUnicodeData } from "./data/regexp-unicode-data.js";
import { regexpEmojiData } from "./data/regexp-emoji-data.js";
import { fullRuntimeHint, type RuntimeLink } from "../link.js";
import {
    runtimeBinaryData,
    runtimeRegexpProtocol,
    runtimeRegexpVm,
    runtimeRegexpVmPrelude,
} from "../lib/sources.generated.js";

const regexpVmTemplate = runtimeRegexpVm;

/** Which optional parts of the RegExp engine an executable contains (see RuntimeLink). */
export interface RegExpLink {
    regexpCache?: RuntimeLink["regexpCache"];
    regexp: boolean;
    unicodeProperties: boolean;
    unicodeSets: boolean;
    unicodeStringProperties: boolean;
}
const fullRegExpLink: RegExpLink = {
    regexp: true,
    unicodeProperties: true,
    unicodeSets: true,
    unicodeStringProperties: true,
};
const rebuild = fullRuntimeHint;
const missingEngine =
    "Nona: this program was compiled without the RegExp engine because its source contains no RegExp literal and does not mention RegExp, match, matchAll or search. " +
    rebuild;
const missingProperties =
    "Nona: this program was compiled without the Unicode property tables for \\p{...} because its source does not mention them. " +
    rebuild;
const missingUnicodeSets =
    "Nona: this program was compiled without the v flag (unicodeSets) syntax of regular expressions because its source has no v flag literal or flags string. " +
    rebuild;
const missingStringProperties =
    "Nona: this program was compiled without the emoji data for the properties of strings (\\p{RGI_Emoji} …) because its source does not name them. " +
    rebuild;

// The v-mode class syntax (set operations, nested classes, \q{} and the
// properties of strings) between these markers of regexp-vm.js.
const unicodeSetsRegion =
    /\/\*@@UNICODE_SETS\{\*\/[\s\S]*?\/\*\}@@UNICODE_SETS\*\//g;

function vmCore(link: RegExpLink, diagnostics = false, memory = false): string {
    if (!link.regexp)
        return (
            "(function(){throw new Error(" +
            JSON.stringify(missingEngine) +
            ")})()"
        );
    const data = link.unicodeProperties
        ? regexpUnicodeData
        : JSON.stringify({
              names: null,
              values: [],
              folds: (JSON.parse(regexpUnicodeData) as { folds: string }).folds,
          });
    const unicodeSets = link.unicodeSets || link.unicodeStringProperties;
    // Select the policy before lowering, including in the native prelude.
    // The two optional instrumentation modes are for separate passes.
    const selected = link.regexpCache ?? "clear";
    if (selected !== "clear" && selected !== "protect")
        throw new Error("Unknown RegExp cache policy");
    let template = regexpVmTemplate.replace(
        /\/\*@@(CLEAR|PROTECT)\{\*\/([\s\S]*?)\/\*\}@@\1\*\//g,
        (_, policy: string, body: string) =>
            policy === selected.toUpperCase() ? body : "",
    );
    if (!memory)
        template = template.replace(
            /\/\*@@MEMORY\{\*\/[\s\S]*?\/\*\}@@MEMORY\*\//g,
            "",
        );
    if (!diagnostics)
        template = template.replace(
            /\/\*@@DIAGNOSTICS\{\*\/[\s\S]*?\/\*\}@@DIAGNOSTICS\*\//g,
            "",
        );
    return (unicodeSets ? template : template.replace(unicodeSetsRegion, ""))
        .replace("@@UNICODE_DATA@@", () => data)
        .replace("@@NO_PROPERTIES@@", () => JSON.stringify(missingProperties))
        .replace("@@EMOJI_DATA@@", () =>
            link.unicodeStringProperties ? regexpEmojiData : "null",
        )
        .replace("@@NO_STRING_PROPERTIES@@", () =>
            JSON.stringify(missingStringProperties),
        )
        .replaceAll("@@NO_UNICODE_SETS@@", () =>
            unicodeSets ? "null" : JSON.stringify(missingUnicodeSets),
        );
}

/** The complete engine: validates RegExp literals in the compiler and backs every executable that may use RegExp. */
export const regexpVmSource = vmCore(fullRegExpLink);

/** Opt-in bench/test source only. No diagnostic branches enter ordinary preludes. */
export const regexpVmDiagnosticSource = vmCore(fullRegExpLink, true);

/** Standalone cores for bench/regexp-cache. Only memory probes can release the cache. */
export function regexpVmCacheSource(
    regexpCache: NonNullable<RegExpLink["regexpCache"]>,
    pass: "timing" | "counts" | "memory" = "timing",
): string {
    return vmCore(
        { ...fullRegExpLink, regexpCache },
        pass === "counts",
        pass === "memory",
    );
}

/**
 * The RegExp prelude. Its helpers (Symbol.match, String.prototype.match and
 * the intrinsics other preludes use) are always present; the engine itself
 * (__nonaRegexpVm.core, created on the first match) only when linked.
 */
const engineIntrinsicsRegion =
    /^\/\*@@REGEXP_ENGINE_INTRINSICS\{\*\/\r?\n([\s\S]*?)^\/\*\}@@REGEXP_ENGINE_INTRINSICS\*\/\r?\n/m;

export function regexpVmPrelude(link: RegExpLink): string {
    return vmPrelude(link, false);
}

/** Explicit bench/test prelude for profiling calls made through the native RegExp protocol. */
export function regexpVmDiagnosticPrelude(link: RegExpLink): string {
    return vmPrelude(link, true);
}

function vmPrelude(link: RegExpLink, diagnostics: boolean): string {
    return regexpVmPreludeTemplate
        .replace(engineIntrinsicsRegion, (_region, capture: string) =>
            link.regexp ? capture : "",
        )
        .replace("@@CORE@@", () => vmCore(link, diagnostics));
}

/**
 * The RegExp prelude with the optional parts a hand-assembled test context
 * needs (the compiler links them separately, see lowerRuntimePrelude): the
 * protocol methods with the engine, and the binary data methods.
 */
export function fullRegexpVmPrelude(link: RegExpLink): string {
    return [
        regexpVmPrelude(link),
        link.regexp ? runtimeRegexpProtocol : "",
        runtimeBinaryData,
    ].join("\n");
}

const regexpVmPreludeTemplate =
    'var __nonaRegexpVm=function(re,input,start,sticky,pattern,flags,testOnly){"use strict";if(__nonaRegexpVm.core===undefined)__nonaRegexpVm.core=@@CORE@@' +
    runtimeRegexpVmPrelude;
