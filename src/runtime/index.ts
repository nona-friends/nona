import { realmTableIntrinsics } from "./constructor-prototype.js";
import { emitStrict } from "./strict.js";
import { emitErrors, emitErrorBrand } from "./errors.js";
import { emitExceptions } from "./exceptions.js";
import { emitContextSwitch } from "./context-switch.js";
import { emitGeneratorStack } from "./generator-stack.js";
import { emitPrologue } from "./prologue.js";
import { emitGenerators } from "./generator.js";
import { emitAsync } from "./async.js";
import { emitTailCalls } from "./tail-calls.js";
import { emitFunctionRealm } from "./function-realm.js";
import { emitAgents } from "./agents.js";
import { emitHost } from "./host.js";
import { emitUtf8 } from "./utf8.js";
import { emitHttpNative } from "./http-native.js";
import { emitHttpHeadersNative } from "./http-headers-native.js";
import { emitHttpFieldCache } from "./http-field-cache.js";
import { emitRegExpAscii } from "./regexp-ascii.js";
import { emitRegExpScan } from "./regexp-scan.js";
import { emitRegExpDigitExec } from "./regexp-digit-exec.js";
import { emitSuperProperties } from "./super-properties.js";
import { emitLiteralAccessor } from "./literal-accessor.js";
import { emitObjectIntegrity } from "./object-integrity.js";
import { orderIntrinsicProperties } from "./intrinsic-order.js";
import { emitObjectCollections } from "./object-collections.js";
import { emitForIn } from "./for-in.js";
import { emitPropertyDescriptors } from "./property-descriptors.js";
import { emitObjectIntrospection } from "./object-introspection.js";
import { emitStreamIntrinsics } from "./stream-source.js";
import {
    RuntimeBuilder,
    type RuntimeRequest,
    type RuntimeBundle,
} from "./abi.js";
import { emitMemory } from "./memory.js";
import { emitIo } from "./io.js";
import { emitStrings } from "./strings.js";
import { emitPrimitives } from "./primitives.js";
import { emitNumericRuntime } from "./numeric.js";
import { emitBitwise } from "./bitwise.js";
import { emitObjects } from "./objects.js";
import { emitPropertyIndex } from "./property-index.js";
import { emitArrayElements } from "./array-elements.js";
import { emitNamedProperties } from "./named-properties.js";
import { emitShapes, shapeGuardSites } from "./shapes.js";
import { emitPropertyCache } from "./property-cache.js";
import { emitHasCaches } from "./has-cache.js";
import { emitStringBuilder } from "./string-builder.js";
import { emitObjectCoercion } from "./object-coercion.js";
import { emitGc } from "./gc.js";
import { emitGcProfile } from "./gc-profile.js";
import { emitFunctions } from "./functions.js";
import { emitCallSites } from "./call-sites.js";
import { emitEnvironments } from "./environments.js";
import { emitGlobals } from "./globals.js";
import { emitArguments } from "./arguments.js";
import { emitBoxing } from "./boxing.js";
import { emitFunctionCall } from "./function-call.js";
import { emitFunctionApply } from "./function-apply.js";
import { emitInvokeArray } from "./invoke-array.js";
import { emitFunctionBind } from "./function-bind.js";
import { emitBoundCalls } from "./function-bound-call.js";
import { emitFunctionSource } from "./function-source.js";
import { emitProxy } from "./proxy.js";
import { emitObjectMethods } from "./object-methods.js";
import { emitWrapperMethods } from "./wrapper-methods.js";
import { emitRadix } from "./numeric/radix.js";
import { emitBuiltinConstructors } from "./builtin-constructors.js";
import { emitSymbols } from "./symbols.js";
import { emitIterators } from "./iterators.js";
import { emitArrayBuiltins } from "./array-builtins.js";
import { emitArraySplice } from "./array-splice.js";
import { emitArrayOf } from "./array-of.js";
import { emitArrayFrom } from "./array-from.js";
import { emitArrayConcat } from "./array-concat.js";
import { emitArrayFlat } from "./array-flat.js";
import { emitArrayLocale } from "./array-locale.js";
import { emitArraySort } from "./array-sort.js";
import { emitArrayUnscopables } from "./array-unscopables.js";
import { emitStringBuiltins } from "./string-builtins.js";
import { emitNumberBuiltins } from "./number-builtins.js";
import { emitRestArguments } from "./rest-arguments.js";
import { emitMath } from "./math.js";
import { emitFloat16 } from "./float16.js";
import { emitUri } from "./uri.js";
import { emitStringSplit } from "./string-split.js";
import { emitStringReplaceAll } from "./string-replace-all.js";
import { emitStringReplace } from "./string-replace.js";
import { emitStringNormalize } from "./string-normalize.js";
import { emitStringLocaleCompare } from "./string-locale-compare.js";
import { emitDateClock } from "./date-clock.js";
import { emitDatePrototype, emitDate } from "./date.js";
import { emitDateCalendar } from "./date-calendar.js";
import { emitDateComponents } from "./date-components.js";
import { emitDateSecondSetters } from "./date-second-setters.js";
import { emitDateMinuteSetters } from "./date-minute-setters.js";
import { emitDateHourSetters } from "./date-hour-setters.js";
import { emitDateDaySetters } from "./date-day-setters.js";
import { emitDateMonthSetters } from "./date-month-setters.js";
import { emitDateYearSetters } from "./date-year-setters.js";
import { emitDateIso } from "./date-iso.js";
import { emitDateJson } from "./date-json.js";
import { emitDatePrimitive } from "./date-primitive.js";
import { emitDateStrings } from "./date-strings.js";
import { emitDateParse } from "./date-parse.js";
import { emitJson } from "./json.js";
import { emitJsonComposite } from "./json-composite.js";
import { emitJsonParser } from "./json-parser.js";
import { emitJsonReviver } from "./json-reviver.js";
import { emitJsonStringify } from "./json-stringify.js";
import { emitBigInt } from "./bigint.js";
import { emitBigIntMul } from "./bigint-mul.js";
import { emitRegExpPrototype, emitRegExp } from "./regexp.js";
import { emitArrayBufferPrototype, emitArrayBuffer } from "./array-buffer.js";
import {
    emitSharedArrayBufferPrototype,
    emitSharedArrayBuffer,
} from "./shared-array-buffer.js";
import { emitAtomics } from "./atomics.js";
import { emitMapPrototype, emitMap } from "./map.js";
import { emitMapIterators } from "./map-iterator.js";
import { emitSetPrototype, emitSet } from "./set.js";
import { emitMapIndex } from "./map-index.js";
import { emitSetIterators } from "./set-iterator.js";
import {
    emitWeakCollectionPrototypes,
    emitWeakCollections,
} from "./weak-collections.js";
import { emitDataViewPrototype, emitDataView } from "./data-view.js";
import { emitTypedArrayPrototype, emitTypedArray } from "./typed-array.js";
import { emitTypedArrayIsProxy } from "./typed-array-proxy.js";
import { emitViewBounds } from "./view-bounds.js";
import { emitTypedLoopGuard } from "./typed-loop-guard.js";
import { emitArrayPipelines } from "./array-pipelines.js";
import { emitTypedArrayKernels } from "./typed-array-kernels.js";
import { emitConsole } from "./console.js";
/** Per-realm intrinsic tables indexed by realm (see constructor-prototype.ts), and the default (empty) agent entry list. */
function emitRealmTables(b: RuntimeBuilder, realms: number): void {
    const emitted = new Set(b.bundle.fragments.map((f) => f.name));
    // The set is shared by every runtime built in this process: a part that
    // is not linked here (float16) may have added its intrinsics.
    for (const intrinsic of realmTableIntrinsics) {
        if (!emitted.has(intrinsic)) continue;
        b.bundle.fragments.push({
            name: "realm.table." + intrinsic,
            section: ".rdata",
            alignment: 8,
            bytes: new Uint8Array(8 * (realms + 1)),
            symbols: {},
            fixups: Array.from({ length: realms + 1 }, (_, realm) => ({
                offset: 8 * realm,
                kind: "va64" as const,
                target: realm === 0 ? intrinsic : `R${realm}$${intrinsic}`,
                addend: 0,
            })),
        });
    }
    b.bundle.fragments.push({
        name: "agent.entryCount",
        section: ".rdata",
        alignment: 8,
        bytes: new Uint8Array(8),
        symbols: {},
        fixups: [],
    });
    b.bundle.fragments.push({
        name: "agent.entries",
        section: ".rdata",
        alignment: 8,
        bytes: new Uint8Array(8),
        symbols: {},
        fixups: [],
    });
}
export function emitRuntime(
    request: RuntimeRequest = { operations: new Set() },
): RuntimeBundle {
    const b = new RuntimeBuilder();
    b.propertyCache = request.propertyCache ?? {};
    const float16 = request.float16 !== false;
    b.float16 = float16;
    b.gcProfile = request.gcProfile !== undefined;
    emitMemory(b);
    emitDateClock(b);
    emitDateCalendar(b);
    emitDateComponents(b);
    emitDateSecondSetters(b);
    emitDateMinuteSetters(b);
    emitDateHourSetters(b);
    emitDateDaySetters(b);
    emitDateMonthSetters(b);
    emitDateYearSetters(b);
    emitDateIso(b);
    emitDateJson(b);
    emitDateStrings(b);
    emitDateParse(b);
    emitExceptions(b);
    emitContextSwitch(b);
    emitGeneratorStack(b);
    emitPrologue(b);
    emitStrings(b);
    emitStringBuilder(b);
    emitPrimitives(b);
    emitBitwise(b);
    emitObjects(b);
    emitPropertyIndex(b);
    emitArrayElements(b);
    emitNamedProperties(b);
    emitShapes(b);
    emitPropertyCache(b);
    emitHasCaches(b);
    emitGlobals(b);
    emitEnvironments(b);
    emitFunctions(b);
    emitCallSites(b);
    emitConsole(b);
    emitFunctionCall(b);
    emitFunctionApply(b);
    emitInvokeArray(b);
    emitFunctionBind(b);
    emitBoundCalls(b);
    emitFunctionSource(b);
    emitProxy(b);
    emitObjectMethods(b);
    emitWrapperMethods(b);
    emitRadix(b);
    emitArguments(b);
    emitRestArguments(b);
    emitBoxing(b);
    emitErrors(b);
    emitDatePrototype(b);
    emitDatePrimitive(b);
    emitRegExpPrototype(b);
    emitMapPrototype(b);
    emitSetPrototype(b);
    emitWeakCollectionPrototypes(b);
    emitArrayBufferPrototype(b);
    emitSharedArrayBufferPrototype(b);
    emitDataViewPrototype(b);
    emitTypedArrayPrototype(b);
    emitBuiltinConstructors(b);
    emitErrorBrand(b);
    emitDate(b);
    emitRegExp(b);
    emitMap(b);
    emitSet(b);
    emitMapIndex(b);
    emitWeakCollections(b);
    emitArrayBuffer(b);
    emitSharedArrayBuffer(b);
    emitDataView(b, float16);
    emitTypedArray(b);
    if (request.streamIntrinsics) emitStreamIntrinsics(b);
    emitTypedArrayIsProxy(b);
    emitTypedArrayKernels(b);
    emitViewBounds(b);
    emitTypedLoopGuard(b);
    emitArrayPipelines(b);
    emitNumberBuiltins(b);
    emitUri(b);
    emitSymbols(b);
    emitIterators(b);
    emitMapIterators(b);
    emitSetIterators(b);
    emitGenerators(b);
    emitAsync(b);
    emitTailCalls(b);
    emitFunctionRealm(b);
    emitAgents(b);
    emitHost(b);
    emitUtf8(b);
    emitHttpNative(b);
    emitHttpHeadersNative(b);
    emitHttpFieldCache(b);
    if (request.regexpEngine !== false) {
        emitRegExpScan(b);
        emitRegExpAscii(b);
        emitRegExpDigitExec(b);
    }
    emitArrayBuiltins(b);
    emitArraySplice(b);
    emitArrayOf(b);
    emitArrayFrom(b);
    emitArrayConcat(b);
    emitArrayFlat(b);
    emitArrayLocale(b);
    emitArraySort(b);
    emitArrayUnscopables(b);
    emitStringBuiltins(b);
    emitStringSplit(b);
    if (request.regexpReplaceAll !== false) emitStringReplaceAll(b);
    emitStringReplace(b);
    emitStringNormalize(b, request.unicodeNormalization !== false);
    emitStringLocaleCompare(b);
    emitMath(b, float16);
    if (float16) emitFloat16(b);
    emitAtomics(b);
    emitJson(b);
    emitJsonComposite(b);
    emitJsonParser(b);
    emitJsonReviver(b);
    emitJsonStringify(b);
    emitBigInt(b);
    emitBigIntMul(b);
    emitObjectIntrospection(b);
    emitPropertyDescriptors(b);
    emitObjectCollections(b);
    emitForIn(b);
    emitLiteralAccessor(b);
    emitSuperProperties(b);
    emitObjectIntegrity(b);
    emitStrict(b);
    orderIntrinsicProperties(b);
    emitObjectCoercion(b);
    emitGc(b, request.realms ?? 0, float16);
    emitIo(b);
    emitRealmTables(b, request.realms ?? 0);
    if (request.gcProfile !== undefined) emitGcProfile(b, request.gcProfile);
    const n = emitNumericRuntime();
    b.bundle.fragments.push(...n.fragments);
    b.bundle.functions.push(...n.functions);
    if (process.env.NONA_SHAPE_STATS)
        for (const counter of shapeGuardSites)
            b.data(counter, new Uint8Array(8), ".data");
    return b.bundle;
}
export type { RuntimeRequest, RuntimeBundle } from "./abi.js";
