import { writeFileSync } from "node:fs";
import { patchSource } from "../../source-patch.js";
import { currentNativeTarget } from "../machine/context.js";
import type { ModuleIR } from "../../ir/model.js";
import {
    optionalPreludes,
    preludeDependencies,
    requiredSyntaxParts,
    type IntlLocale,
    type OptionalPrelude,
    type RuntimeLink,
} from "../../link.js";
import {
    regexpVmPrelude,
    type RegExpLink,
} from "../../runtime/regexp-vm-source.js";
import { reflectPreludeSource } from "../../runtime/reflect-source.js";
import {
    proxyPreludeSource,
    preludeCleanupSource,
} from "../../runtime/proxy-source.js";
import {
    classElementsPreludeSource,
    evalCodePreludeSource,
    jsonResponsePreludeSource,
    moduleRecordsPreludeSource,
    promisePreludeSource,
    topLevelAwaitPreludeSource,
    withStatementPreludeSource,
} from "../../runtime/promise-source.js";
import { encodingPreludeSource } from "../../runtime/encoding-source.js";
import {
    bufferCorePreludeSource,
    bufferPreludeSource,
} from "../../runtime/buffer-source.js";
import { urlPreludeSource } from "../../runtime/url-source.js";
import { processPreludeForTarget } from "../../runtime/process-source.js";
import { eventsPreludeSource } from "../../runtime/events-source.js";
import { asyncHooksPreludeSource } from "../../runtime/async-hooks-source.js";
import { eventEmitterPreludeSource } from "../../runtime/event-emitter-source.js";
import { streamPreludeForTarget } from "../../runtime/stream-source.js";
import { timersPreludeSource } from "../../runtime/timers-source.js";
import { networkPreludeSource } from "../../runtime/network-source.js";
import { objectAnnexBPreludeSource } from "../../runtime/object-annexb-source.js";
import { errorStackPreludeSource } from "../../runtime/error-stack-source.js";
import { regexpProtocolPreludeSource } from "../../runtime/regexp-protocol-source.js";
import { regexpEscapePreludeSource } from "../../runtime/regexp-escape-source.js";
import { binaryDataPreludeSource } from "../../runtime/binary-data-source.js";
import { arraySortPreludeSource } from "../../runtime/array-sort-source.js";
import { objectIntegrityPreludeSource } from "../../runtime/object-integrity-source.js";
import { arrayFromAsyncPreludeSource } from "../../runtime/array-from-async-source.js";
import { es2021PreludeSource } from "../../runtime/es2021-source.js";
import { iteratorHelpersPreludeSource } from "../../runtime/iterator-helpers-source.js";
import { setMethodsPreludeSource } from "../../runtime/set-methods-source.js";
import { wellFormedPreludeSource } from "../../runtime/well-formed-source.js";
import { structuredClonePreludeSource } from "../../runtime/structured-clone-source.js";
import { weakRefPreludeSource } from "../../runtime/weakref-source.js";
import { finalizationRegistryPreludeSource } from "../../runtime/finalization-registry-source.js";
import { intlPreludeSource } from "../../runtime/intl-source.js";
import { annexBBuiltinsPreludeSource } from "../../runtime/annexb-builtins-source.js";
import { lex } from "../../frontend/lexer.js";
import { parse } from "../../frontend/parser.js";
import { bind } from "../../frontend/binder.js";
import { lower } from "../../ir/lower.js";

const cachedRuntimePreludes = new Map<string, ModuleIR>();
/** The optional preludes `link` selects, with their dependencies, in declaration order. */
export function linkedPreludes(link: RuntimeLink): OptionalPrelude[] {
    const selected = new Set(
        optionalPreludes.filter((name) => link.preludes[name]),
    );
    for (const name of selected)
        for (const dependency of preludeDependencies[name] ?? [])
            selected.add(dependency);
    return optionalPreludes.filter((name) => selected.has(name));
}
/**
 * The runtime prelude as IR: the JavaScript preludes `linked` selects for
 * the active target, concatenated and lowered once per set of options.
 */
export function lowerRuntimePrelude(
    rejectionPolicy: "throw" | "ignore",
    regexpLink: RegExpLink,
    linked: readonly OptionalPrelude[],
    intlLocales: readonly IntlLocale[] = [],
): ModuleIR {
    const preludeKey = JSON.stringify({
        target: currentNativeTarget(),
        rejectionPolicy,
        regexpLink,
        linked,
        intlLocales,
    });
    let prelude = cachedRuntimePreludes.get(preludeKey);
    if (!prelude) {
        const promiseSource = promisePreludeSource.replace(
            "__NONA_FAIL_ON_UNHANDLED__",
            rejectionPolicy === "throw" ? "true" : "false",
        );
        // Order matters: later preludes capture intrinsics installed by earlier ones.
        const parts: [OptionalPrelude | null, string][] = [
            [null, regexpVmPrelude(regexpLink)],
            ["regexpProtocol", regexpProtocolPreludeSource],
            ["regexpEscape", regexpEscapePreludeSource],
            ["binaryData", binaryDataPreludeSource],
            [null, reflectPreludeSource],
            ["objectAnnexB", objectAnnexBPreludeSource],
            ["errorStack", errorStackPreludeSource],
            ["arraySort", arraySortPreludeSource],
            ["objectIntegrity", objectIntegrityPreludeSource],
            ["annexB", annexBBuiltinsPreludeSource],
            ["es2021", es2021PreludeSource],
            ["iteratorHelpers", iteratorHelpersPreludeSource],
            ["setMethods", setMethodsPreludeSource],
            ["wellFormed", wellFormedPreludeSource],
            // After binaryData: it replaces BigInt.prototype.toLocaleString.
            [
                "intl",
                linked.includes("intl") ? intlPreludeSource(intlLocales) : "",
            ],
            [null, promiseSource],
            ["arrayFromAsync", arrayFromAsyncPreludeSource],
            ["weakRef", weakRefPreludeSource],
            // Wraps the drain before timers does, so it sees every checkpoint.
            ["finalizationRegistry", finalizationRegistryPreludeSource],
            ["withStatement", withStatementPreludeSource],
            ["evalCode", evalCodePreludeSource],
            ["classElements", classElementsPreludeSource],
            ["moduleRecords", moduleRecordsPreludeSource],
            ["topLevelAwait", topLevelAwaitPreludeSource],
            ["encoding", encodingPreludeSource],
            ["url", urlPreludeSource],
            [
                "bufferCore",
                linked.includes("buffer") ? "" : bufferCorePreludeSource,
            ],
            [
                "buffer",
                currentNativeTarget()?.startsWith("win32")
                    ? patchSource(
                          bufferPreludeSource,
                          `nativeNewline = "\\n"`,
                          `nativeNewline = "\\r\\n"`,
                      )
                    : bufferPreludeSource,
            ],
            ["events", eventsPreludeSource],
            ["asyncHooks", asyncHooksPreludeSource],
            ["eventEmitter", eventEmitterPreludeSource],
            ["structuredClone", structuredClonePreludeSource],
            ["stream", streamPreludeForTarget(currentNativeTarget())],
            ["process", processPreludeForTarget(currentNativeTarget())],
            ["timers", timersPreludeSource],
            ["network", networkPreludeSource],
            ["jsonResponse", jsonResponsePreludeSource],
            ["proxy", proxyPreludeSource],
            [null, preludeCleanupSource],
        ];
        const build = (selected: readonly OptionalPrelude[]) => {
            const source = parts
                .filter(
                    ([name]) =>
                        name === null ||
                        selected.includes(name) ||
                        (name === "regexpProtocol" && regexpLink.regexp),
                )
                .map(([, source]) => source)
                .join("\n");
            // NONA_FN_NAMES (function-names.ts): the prelude's text, so that the
            // offsets of its functions can be resolved.
            if (process.env.NONA_FN_NAMES)
                writeFileSync(
                    process.env.NONA_FN_NAMES + ".prelude.js",
                    source,
                );
            return lower(bind(parse(lex(source))));
        };
        // The preludes themselves may need syntax helper parts (a class with
        // fields in a stream prelude): add them until nothing is missing.
        let selected = [...linked];
        prelude = build(selected);
        for (let round = 0; round < 4; round++) {
            const missing = [...requiredSyntaxParts([prelude])].filter(
                (part) => !selected.includes(part),
            );
            if (!missing.length) break;
            selected = optionalPreludes.filter(
                (name) => selected.includes(name) || missing.includes(name),
            );
            prelude = build(selected);
        }
        cachedRuntimePreludes.set(preludeKey, prelude);
    }
    return prelude;
}
