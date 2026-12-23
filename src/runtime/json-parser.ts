import { RuntimeBuilder, slot } from "./abi.js";
import { minimumGcThreshold } from "./memory.js";
import { emptyLiteralCapacity, ShapeLayout as S } from "./shapes.js";
import { ObjectLayout as O } from "./object-layout.js";
import { collectAtArrayComma, countJsonParse } from "./memory-diagnostics.js";
import { rootedFn } from "./root-scope.js";
import { stringLiteral } from "./value.js";
import type { Assembler } from "../backend/machine/context.js";

const keyCacheEntries = 64,
    valueCacheEntries = 256;
export const jsonKeyCacheBytes = 8 * (1 + keyCacheEntries),
    jsonValueCacheBytes = 8 * (1 + valueCacheEntries);
export const largeJsonInputUnits = minimumGcThreshold / 2;

// After the string caches: current object depth (in bytes), then two
// null-terminated vectors of immutable child shapes per depth.
const depthOffset = jsonKeyCacheBytes + jsonValueCacheBytes;
const plansOffset = depthOffset + 8;
const maxKeys = 16;
const missOffset = 8 * (maxKeys + 1);
const planBytes = missOffset + 8;
const skipRows = 16;
const levelBytes = 2 * planBytes;
export const jsonPlanBytes = 4 * levelBytes;

export function initJsonPlans(a: Assembler, cache: number): void {
    a.mov("rax", 0);
    a.store(slot(cache + depthOffset), "rax");
    for (let i = 0; i < jsonPlanBytes; i += planBytes) {
        a.store(slot(cache + plansOffset + i), "rax");
        a.store(slot(cache + plansOffset + i + missOffset), "rax");
    }
}

// Object-only locals in rt.jsonParseAt. The cursor points at the next
// predicted child, or is zero for the entire remaining ordinary suffix.
const plan = slot(144),
    members = slot(152),
    cursor = slot(160),
    caches = slot(168);

function beginObject(a: Assembler, diagnostics: boolean): void {
    const selected = a.unique("selected"),
        done = a.unique("noPlan");
    a.mov("rax", 0);
    a.store(members, "rax");
    a.store(cursor, "rax");
    a.store(plan, "rax");
    a.load("r9", caches);
    a.load("rcx", { base: "r9", disp: depthOffset });
    a.lea("rdx", { base: "rcx", disp: levelBytes });
    a.store({ base: "r9", disp: depthOffset }, "rdx");
    a.cmp("rcx", jsonPlanBytes);
    a.jcc("ae", done);
    a.add("r9", "rcx");
    a.add("r9", plansOffset);
    // Select a bucket by the first two units after the presumed quote.
    // This is only a hint. The parser still checks the entire key.
    a.load("rax", slot(56));
    a.add("rax", 2);
    a.cmpMemory("rax", slot(64));
    a.jcc("ae", selected);
    a.shl("rax", 1);
    a.load("rcx", slot(72));
    a.add("rcx", "rax");
    a.load("rdx", { base: "rcx", disp: 6 }, 16);
    a.load("rax", { base: "rcx", disp: 8 }, 16);
    a.add("rax", "rdx");
    a.and("rax", 1);
    a.test("rax", "rax");
    a.jcc("e", selected);
    a.add("r9", planBytes);
    a.label(selected);
    // 0 and 1 count consecutive first-key misses. Higher values skip
    // both prediction and learning for this bucket until the next probe.
    const probe = a.unique("probePlan");
    a.load("rax", { base: "r9", disp: missOffset });
    a.cmp("rax", 2);
    a.jcc("b", probe);
    a.sub("rax", 1);
    a.cmp("rax", 1);
    const cooling = a.unique("cooling");
    a.jcc("ne", cooling);
    a.mov("rax", 0);
    a.label(cooling);
    a.store({ base: "r9", disp: missOffset }, "rax");
    a.jmp(done);
    a.label(probe);
    a.store(plan, "r9");
    a.load("rax", { base: "r9" });
    a.test("rax", "rax");
    a.jcc("e", done);
    a.store(cursor, "r9");
    if (diagnostics) countJsonParse(a, "sequencePredictions");
    a.label(done);
}

// The caller has checked the opening quote. Never commit a speculative
// position: the normal decoder must see it unchanged on every mismatch.
function predictKey(a: Assembler, diagnostics: boolean): void {
    const ordinary = a.unique("ordinaryKey"),
        mismatch = a.unique("mismatch"),
        compare = a.unique("compareKey"),
        quote = a.unique("closingQuote"),
        ready = a.unique("keyReady");
    a.load("rax", cursor);
    a.test("rax", "rax");
    a.jcc("e", ordinary);
    a.load("rax", { base: "rax" });
    a.test("rax", "rax");
    a.jcc("e", mismatch);
    a.load("rcx", slot(88));
    a.load("rdx", { base: "rax", disp: S.parent });
    a.cmpMemory("rdx", { base: "rcx", disp: O.shape });
    a.jcc("ne", mismatch);
    a.load("r8", { base: "rax", disp: S.key });
    a.load("rcx", { base: "r8" });
    a.load("rax", slot(56));
    a.add("rax", 1);
    a.mov("rdx", "rax");
    a.add("rdx", "rcx");
    a.cmpMemory("rdx", slot(64));
    a.jcc("ae", mismatch);
    a.shl("rax", 1);
    a.load("r9", slot(72));
    a.add("r9", "rax");
    a.label(compare);
    a.test("rcx", "rcx");
    a.jcc("e", quote);
    a.load("r10", { base: "r9", disp: 8 }, 16);
    a.load("r11", { base: "r8", disp: 8 }, 16);
    a.cmp("r10", "r11");
    a.jcc("ne", mismatch);
    // The learned key may itself have been decoded from escapes.
    a.cmp("r10", 32);
    a.jcc("b", mismatch);
    a.cmp("r10", 34);
    a.jcc("e", mismatch);
    a.cmp("r10", 92);
    a.jcc("e", mismatch);
    a.add("r8", 2);
    a.add("r9", 2);
    a.sub("rcx", 1);
    a.jmp(compare);
    a.label(quote);
    a.load("r10", { base: "r9", disp: 8 }, 16);
    a.cmp("r10", 34);
    a.jcc("ne", mismatch);
    if (diagnostics) countJsonParse(a, "sequenceMatchedKeys");
    a.lea("rax", { base: "rdx", disp: 1 });
    a.jmp(ready);
    a.label(mismatch);
    if (diagnostics) countJsonParse(a, "sequenceMismatches");
    a.load("rax", members);
    a.test("rax", "rax");
    const fallback = a.unique("fallbackKey");
    const firstMiss = a.unique("firstMiss");
    a.jcc("e", firstMiss);
    a.load("r9", plan);
    a.mov("rax", 0);
    a.store({ base: "r9", disp: missOffset }, "rax");
    a.jmp(fallback);
    a.label(firstMiss);
    a.load("r9", plan);
    a.load("rax", { base: "r9", disp: missOffset });
    a.add("rax", 1);
    a.store({ base: "r9", disp: missOffset }, "rax");
    a.cmp("rax", 2);
    a.jcc("b", fallback);
    a.mov("rax", skipRows + 1);
    a.store({ base: "r9", disp: missOffset }, "rax");
    a.mov("rax", 0);
    a.store({ base: "r9" }, "rax");
    a.store(plan, "rax");
    a.label(fallback);
    a.mov("rax", 0);
    a.store(cursor, "rax");
    a.label(ordinary);
    a.lea("rcx", slot(96));
    a.load("rdx", slot(48));
    a.load("r8", slot(56));
    a.load("r9", caches);
    a.call("rt.jsonParseKeyAt");
    a.label(ready);
    a.store(slot(56), "rax");
}

function finishObject(a: Assembler, diagnostics: boolean): void {
    const learn = a.unique("learn"),
        copy = a.unique("copyPlan"),
        done = a.unique("planDone");
    a.load("r9", caches);
    a.load("rax", { base: "r9", disp: depthOffset });
    a.sub("rax", levelBytes);
    a.store({ base: "r9", disp: depthOffset }, "rax");
    a.load("rax", cursor);
    a.test("rax", "rax");
    a.jcc("e", learn);
    a.load("r9", plan);
    a.mov("rdx", 0);
    a.store({ base: "r9", disp: missOffset }, "rdx");
    a.load("rax", { base: "rax" });
    a.test("rax", "rax");
    a.jcc("e", done); // Exact match, keep the existing vector.
    if (diagnostics) countJsonParse(a, "sequenceMismatches");
    a.label(learn);
    a.load("r9", plan);
    a.test("r9", "r9");
    a.jcc("e", done);
    a.load("rcx", members);
    a.cmp("rcx", maxKeys);
    a.jcc("a", done);
    a.load("rax", slot(88));
    a.load("rax", { base: "rax", disp: O.shape });
    a.test("rax", "rax");
    a.jcc("e", done);
    // Each unique shaped key adds exactly one child. A duplicate overwrites
    // its old slot, leaving fewer children than parsed members.
    a.cmpMemory("rcx", { base: "rax", disp: S.count });
    a.jcc("ne", done);
    a.shl("rcx", 3);
    a.add("rcx", "r9");
    a.mov("rdx", 0);
    a.store({ base: "rcx" }, "rdx");
    a.label(copy);
    a.sub("rcx", 8);
    a.store({ base: "rcx" }, "rax");
    a.load("rax", { base: "rax", disp: S.parent });
    a.cmp("rcx", "r9");
    a.jcc("ne", copy);
    a.label(done);
}

/**
 * JSON.parse as a recursive-descent parser over the source text.
 *
 * The first parser worked on slices: for every value it scanned ahead to the
 * end of the value's text, copied that text into a new string, and parsed
 * the copy, so a nested document was copied once per level of nesting and
 * every key, string and number cost an extra allocation before its result
 * existed. rt.jsonParseAt reads the value at a position of the source string
 * and returns the position after it; strings are decoded straight into
 * their records (one scan for the length, one to decode), keys are defined
 * on the object as they are read, array elements are appended through the
 * dense element path, and numbers that are plain integers are converted
 * in place while the rest go through ToNumber on their text. The result
 * objects and the source are the only managed values it holds, in rooted
 * slots; the recursion keeps one frame per level of nesting.
 */
export function emitJsonParser(b: RuntimeBuilder): void {
    const whitespace = (a: Assembler, reg: "r11", next: string) => {
        for (const code of [9, 10, 13, 32]) {
            a.cmp(reg, code);
            a.jcc("e", next);
        }
    };

    // RCX source string Value* (rooted by the caller), RDX position, R8 kind
    // (0: the code unit at the position is wrong, 1: data after the value).
    // Throws a SyntaxError that names what was found and where.
    // Frame: 40 source Value*, 48 position, 56 kind, 64 message Value, 80 part
    // Value, 96 number Value, 112 error Value.
    b.bundle.fragments.push(
        stringLiteral("rt.json.error.end", "Unexpected end of JSON input"),
        stringLiteral("rt.json.error.token", "Unexpected token '"),
        stringLiteral("rt.json.error.tokenAt", "' in JSON at position "),
        stringLiteral(
            "rt.json.error.trailing",
            "Unexpected non-whitespace character after JSON at position ",
        ),
    );
    rootedFn(
        b,
        "rt.jsonThrowSyntaxError",
        136,
        [{ kind: "locals", offset: 64, count: 3 }],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            const literal = (offset: number, name: string) => {
                a.mov("rax", 4);
                a.store(slot(offset), "rax");
                a.lea("rax", { rip: name });
                a.store(slot(offset + 8), "rax");
            };
            const append = () => {
                a.lea("rcx", slot(64));
                a.lea("rdx", slot(64));
                a.lea("r8", slot(80));
                a.call("rt.concat");
            };
            const end = a.unique("end"),
                trailing = a.unique("trailing"),
                position = a.unique("position"),
                raise = a.unique("raise");
            a.load("r10", { base: "rcx", disp: 8 });
            a.load("r10", { base: "r10" });
            a.cmp("rdx", "r10");
            a.jcc("ae", end);
            a.test("r8", "r8");
            a.jcc("ne", trailing);
            literal(64, "rt.json.error.token");
            a.mov("rcx", 10);
            a.call("rt.allocRaw");
            a.mov("r10", 1);
            a.store({ base: "rax" }, "r10");
            a.load("r10", slot(40));
            a.load("r10", { base: "r10", disp: 8 });
            a.load("r11", slot(48));
            a.shl("r11", 1);
            a.add("r10", "r11");
            a.load("r11", { base: "r10", disp: 8 }, 16);
            a.store({ base: "rax", disp: 8 }, "r11", 16);
            a.mov("r10", 4);
            a.store(slot(80), "r10");
            a.store(slot(88), "rax");
            append();
            literal(80, "rt.json.error.tokenAt");
            append();
            a.jmp(position);
            a.label(trailing);
            literal(64, "rt.json.error.trailing");
            a.label(position);
            a.mov("rax", 3);
            a.store(slot(96), "rax");
            a.load("rax", slot(48));
            a.cvtsi2sd("xmm0", "rax");
            a.storesd(slot(104), "xmm0");
            a.lea("rcx", slot(80));
            a.lea("rdx", slot(96));
            a.call("rt.toString");
            append();
            a.jmp(raise);
            a.label(end);
            literal(64, "rt.json.error.end");
            a.label(raise);
            a.lea("rcx", slot(112));
            a.mov("rdx", 1);
            a.lea("r8", slot(64));
            a.call("rt.SyntaxError.code");
            a.lea("rcx", slot(112));
            a.call("rt.throw");
        },
    );

    // RCX out Value*, RDX source string Value* (rooted by the caller), R8
    // position -> RAX position after the value. Throws a SyntaxError.
    // Frame: 40 out, 48 source Value*, 56 position, 64 length, 72 record, 80
    // current composite Value, 96 key Value, 112 element Value, 128 index key
    // Value, 144..160 scratch, 168 per-call caches, 176 diagnostic shape.
    rootedFn(
        b,
        "rt.jsonParseAt",
        184,
        [
            { kind: "output", register: "rcx" },
            { kind: "locals", offset: 80, count: 4 },
        ],
        (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            a.store(slot(56), "r8");
            a.store(slot(168), "r9");
            a.load("rax", { base: "rdx", disp: 8 });
            a.store(slot(72), "rax");
            a.load("rax", { base: "rax" });
            a.store(slot(64), "rax");
            const invalid = a.unique("invalid"),
                done = a.unique("done");
            // R11 = code unit at the position (invalid at the end).
            const peek = () => {
                a.load("rax", slot(56));
                a.load("r10", slot(64));
                a.cmp("rax", "r10");
                a.jcc("ae", invalid);
                a.shl("rax", 1);
                a.load("r10", slot(72));
                a.add("r10", "rax");
                a.load("r11", { base: "r10", disp: 8 }, 16);
            };
            const advance = () => {
                a.load("rax", slot(56));
                a.add("rax", 1);
                a.store(slot(56), "rax");
            };
            const skipWhitespace = () => {
                const scan = a.unique("ws"),
                    next = a.unique("wsNext"),
                    ready = a.unique("wsReady");
                a.label(scan);
                peek();
                whitespace(a, "r11", next);
                a.jmp(ready);
                a.label(next);
                advance();
                a.jmp(scan);
                a.label(ready);
            };
            const expectWord = (word: string) => {
                for (const c of word) {
                    peek();
                    a.cmp("r11", c.charCodeAt(0));
                    a.jcc("ne", invalid);
                    advance();
                }
            };
            const result = (tag: number, payloadSlot?: number) => {
                a.load("rcx", slot(40));
                a.mov("rax", tag);
                a.store({ base: "rcx" }, "rax");
                if (payloadSlot === undefined) a.mov("rax", 0);
                else a.load("rax", slot(payloadSlot));
                a.store({ base: "rcx", disp: 8 }, "rax");
            };
            skipWhitespace();
            const string = a.unique("string"),
                object = a.unique("object"),
                array = a.unique("array"),
                number = a.unique("number"),
                literal = a.unique("literal");
            a.cmp("r11", 34);
            a.jcc("e", string);
            a.cmp("r11", 123);
            a.jcc("e", object);
            a.cmp("r11", 91);
            a.jcc("e", array);
            a.cmp("r11", 116);
            a.jcc("e", literal);
            a.cmp("r11", 102);
            a.jcc("e", literal);
            a.cmp("r11", 110);
            a.jcc("e", literal);
            a.jmp(number);

            // Literals.
            a.label(literal);
            {
                const f = a.unique("false"),
                    n = a.unique("null");
                a.cmp("r11", 102);
                a.jcc("e", f);
                a.cmp("r11", 110);
                a.jcc("e", n);
                expectWord("true");
                a.load("rcx", slot(40));
                a.mov("rax", 2);
                a.store({ base: "rcx" }, "rax");
                a.mov("rax", 1);
                a.store({ base: "rcx", disp: 8 }, "rax");
                a.jmp(done);
                a.label(f);
                expectWord("false");
                result(2);
                a.jmp(done);
                a.label(n);
                expectWord("null");
                result(1);
                a.jmp(done);
            }

            // Strings: the opening quote is at the position.
            a.label(string);
            a.lea("rcx", slot(96));
            a.load("rdx", slot(48));
            a.load("r8", slot(56));
            const decodeValue = a.unique("decodeValue"),
                valueReady = a.unique("valueReady");
            a.load("rax", slot(64));
            a.cmp("rax", largeJsonInputUnits);
            a.jcc("b", decodeValue);
            a.load("r9", slot(168));
            a.add("r9", jsonKeyCacheBytes);
            a.call("rt.jsonParseShortValueAt");
            a.jmp(valueReady);
            a.label(decodeValue);
            a.call("rt.jsonParseStringAt");
            a.label(valueReady);
            a.store(slot(56), "rax");
            a.load("rcx", slot(40));
            for (const n of [0, 8]) {
                a.load("rax", slot(96 + n));
                a.store({ base: "rcx", disp: n }, "rax");
            }
            a.jmp(done);

            // Objects.
            // A parsed object starts shaped (shapes.ts) like an empty literal.
            a.label(object);
            advance();
            a.lea("rcx", slot(80));
            a.mov("rdx", 0);
            a.mov("r8", 0);
            a.mov("r9", emptyLiteralCapacity);
            a.call("rt.newObjectSlots");
            {
                const member = a.unique("member"),
                    first = a.unique("firstMember"),
                    ordinary = a.unique("ordinaryWrite"),
                    result = a.unique("objectResult"),
                    close = a.unique("objectClose");
                skipWhitespace();
                a.cmp("r11", 125);
                a.jcc("e", result);
                beginObject(a, b.memoryDiagnostics);
                a.jmp(first);
                a.label(member);
                skipWhitespace();
                a.cmp("r11", 44);
                a.jcc("e", "rt.jsonParseAt.nextMember");
                a.cmp("r11", 125);
                a.jcc("ne", invalid);
                a.jmp(close);
                a.label("rt.jsonParseAt.nextMember");
                advance();
                skipWhitespace();
                a.label(first);
                a.call("rt.safepoint");
                peek();
                a.cmp("r11", 34);
                a.jcc("ne", invalid);
                predictKey(a, b.memoryDiagnostics);
                skipWhitespace();
                a.cmp("r11", 58);
                a.jcc("ne", invalid);
                advance();
                a.lea("rcx", slot(112));
                a.load("rdx", slot(48));
                a.load("r8", slot(56));
                a.load("r9", slot(168));
                a.call("rt.jsonParseAt");
                a.store(slot(56), "rax");
                a.load("rax", members);
                a.add("rax", 1);
                a.store(members, "rax");
                a.load("rax", cursor);
                a.test("rax", "rax");
                a.jcc("e", ordinary);
                // Parsing the value cannot mutate this private object or
                // overwrite the active vector at its parent's depth.
                a.load("rdx", { base: "rax" });
                a.add("rax", 8);
                a.store(cursor, "rax");
                a.load("rcx", slot(88));
                a.lea("r8", slot(112));
                a.call("rt.shapeApplyTransition");
                if (b.memoryDiagnostics)
                    countJsonParse(a, "reusedShapeTransitions");
                a.jmp(member);
                a.label(ordinary);
                if (b.memoryDiagnostics) {
                    // Save the immutable shape, not a managed pointer, across the call.
                    a.load("rax", slot(88));
                    a.load("rax", { base: "rax", disp: O.shape });
                    a.store(slot(176), "rax");
                }
                a.lea("rcx", slot(80));
                a.lea("rdx", slot(96));
                a.lea("r8", slot(112));
                a.mov("r9", 1);
                a.call("rt.setProperty");
                if (b.memoryDiagnostics) {
                    // Overwrites and dictionary writes do not advance a shape.
                    const skip = a.unique("noTransition");
                    a.load("rax", slot(88));
                    a.load("rax", { base: "rax", disp: O.shape });
                    a.test("rax", "rax");
                    a.jcc("e", skip);
                    a.cmpMemory("rax", slot(176));
                    a.jcc("e", skip);
                    countJsonParse(a, "ordinaryShapeTransitions");
                    a.label(skip);
                }
                a.jmp(member);
                a.label(close);
                finishObject(a, b.memoryDiagnostics);
                a.label(result);
                advance();
                a.load("rcx", slot(40));
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + n));
                    a.store({ base: "rcx", disp: n }, "rax");
                }
                a.jmp(done);
            }

            // Arrays.
            a.label(array);
            advance();
            a.lea("rcx", slot(80));
            a.mov("rdx", 1);
            a.mov("r8", 0);
            a.call("rt.newObject");
            a.mov("rax", 0);
            a.store(slot(144), "rax");
            {
                const element = a.unique("element"),
                    first = a.unique("firstElement"),
                    close = a.unique("arrayClose");
                skipWhitespace();
                a.cmp("r11", 93);
                a.jcc("e", close);
                a.jmp(first);
                a.label(element);
                skipWhitespace();
                a.cmp("r11", 44);
                a.jcc("e", "rt.jsonParseAt.nextElement");
                a.cmp("r11", 93);
                a.jcc("ne", invalid);
                a.jmp(close);
                a.label("rt.jsonParseAt.nextElement");
                if (b.memoryDiagnostics) {
                    // The previous element is already in the rooted array. Leave
                    // cache epochs untouched to exercise normal invalidation.
                    const skip = a.unique("noCollection");
                    a.load("rax", { rip: collectAtArrayComma });
                    a.test("rax", "rax");
                    a.jcc("e", skip);
                    a.mov("rax", 0);
                    a.store({ rip: collectAtArrayComma }, "rax");
                    a.call("rt.collect");
                    countJsonParse(a, "forcedCollections");
                    a.label(skip);
                }
                advance();
                a.label(first);
                a.call("rt.safepoint");
                a.lea("rcx", slot(112));
                a.load("rdx", slot(48));
                a.load("r8", slot(56));
                a.load("r9", slot(168));
                a.call("rt.jsonParseAt");
                a.store(slot(56), "rax");
                a.load("rax", slot(144));
                a.cvtsi2sd("xmm0", "rax");
                a.storesd(slot(136), "xmm0");
                a.mov("r10", 3);
                a.store(slot(128), "r10");
                a.add("rax", 1);
                a.store(slot(144), "rax");
                a.lea("rcx", slot(80));
                a.lea("rdx", slot(128));
                a.lea("r8", slot(112));
                a.mov("r9", 1);
                a.call("rt.setProperty");
                a.jmp(element);
                a.label(close);
                advance();
                a.load("rcx", slot(40));
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + n));
                    a.store({ base: "rcx", disp: n }, "rax");
                }
                a.jmp(done);
            }

            // Numbers: the JSON grammar, then the value. Slot 144 = start, 152 = plain
            // integer flag, 160 = negative flag.
            a.label(number);
            a.load("rax", slot(56));
            a.store(slot(144), "rax");
            a.mov("rax", 1);
            a.store(slot(152), "rax");
            a.mov("rax", 0);
            a.store(slot(160), "rax");
            {
                const integer = a.unique("integer"),
                    nonzero = a.unique("nonzero"),
                    digitsDone = a.unique("digitsDone"),
                    integerLoop = a.unique("integerLoop"),
                    numberEnd = a.unique("numberEnd"),
                    fraction = a.unique("fraction"),
                    fractionLoop = a.unique("fractionLoop"),
                    exponent = a.unique("exponent"),
                    exponentSign = a.unique("exponentSign"),
                    exponentLoop = a.unique("exponentLoop"),
                    exponentDigit = a.unique("exponentDigit");
                // After the end of the text the number is complete.
                const peekOrEnd = (end: string) => {
                    a.load("rax", slot(56));
                    a.load("r10", slot(64));
                    a.cmp("rax", "r10");
                    a.jcc("ae", end);
                    a.shl("rax", 1);
                    a.load("r10", slot(72));
                    a.add("r10", "rax");
                    a.load("r11", { base: "r10", disp: 8 }, 16);
                };
                a.cmp("r11", 45);
                a.jcc("ne", integer);
                a.mov("rax", 1);
                a.store(slot(160), "rax");
                advance();
                peek();
                a.label(integer);
                a.cmp("r11", 48);
                a.jcc("ne", nonzero);
                advance();
                peekOrEnd(numberEnd);
                a.cmp("r11", 48);
                a.jcc("b", digitsDone);
                a.cmp("r11", 57);
                a.jcc("be", invalid);
                a.jmp(digitsDone);
                a.label(nonzero);
                a.cmp("r11", 49);
                a.jcc("b", invalid);
                a.cmp("r11", 57);
                a.jcc("a", invalid);
                a.label(integerLoop);
                advance();
                peekOrEnd(numberEnd);
                a.cmp("r11", 48);
                a.jcc("b", digitsDone);
                a.cmp("r11", 57);
                a.jcc("be", integerLoop);
                a.label(digitsDone);
                a.cmp("r11", 46);
                a.jcc("e", fraction);
                a.cmp("r11", 101);
                a.jcc("e", exponent);
                a.cmp("r11", 69);
                a.jcc("e", exponent);
                a.jmp(numberEnd);
                a.label(fraction);
                a.mov("rax", 2);
                a.store(slot(152), "rax");
                a.load("rax", slot(56));
                a.store(slot(176), "rax");
                advance();
                peek();
                a.cmp("r11", 48);
                a.jcc("b", invalid);
                a.cmp("r11", 57);
                a.jcc("a", invalid);
                a.label(fractionLoop);
                advance();
                peekOrEnd(numberEnd);
                a.cmp("r11", 48);
                a.jcc("b", "rt.jsonParseAt.afterFraction");
                a.cmp("r11", 57);
                a.jcc("be", fractionLoop);
                a.label("rt.jsonParseAt.afterFraction");
                a.cmp("r11", 101);
                a.jcc("e", exponent);
                a.cmp("r11", 69);
                a.jcc("e", exponent);
                a.jmp(numberEnd);
                a.label(exponent);
                a.mov("rax", 0);
                a.store(slot(152), "rax");
                advance();
                peek();
                a.cmp("r11", 43);
                a.jcc("e", exponentSign);
                a.cmp("r11", 45);
                a.jcc("ne", exponentDigit);
                a.label(exponentSign);
                advance();
                peek();
                a.label(exponentDigit);
                a.cmp("r11", 48);
                a.jcc("b", invalid);
                a.cmp("r11", 57);
                a.jcc("a", invalid);
                a.label(exponentLoop);
                advance();
                peekOrEnd(numberEnd);
                a.cmp("r11", 48);
                a.jcc("b", numberEnd);
                a.cmp("r11", 57);
                a.jcc("be", exponentLoop);
                a.label(numberEnd);
            }
            // A plain integer of at most 15 digits is exact as a double and is
            // accumulated directly; everything else is converted from its text.
            {
                const slow = a.unique("viaText"),
                    loop = a.unique("accumulate"),
                    accumulated = a.unique("accumulated"),
                    positive = a.unique("positive");
                // A decimal of at most 15 significant digits (no exponent) is the exact
                // integer of its digits divided by an exact power of ten: one correctly
                // rounded division, the same double as ToNumber of the text.
                const scaled = a.unique("scaled"),
                    skipDot = a.unique("skipDot");
                a.load("rax", slot(152));
                a.test("rax", "rax");
                a.jcc("e", slow);
                a.load("rcx", slot(144));
                a.load("rax", slot(160));
                a.add("rcx", "rax");
                a.load("rdx", slot(56));
                a.sub("rdx", "rcx");
                {
                    const limit = a.unique("limit");
                    a.mov("r9", 15);
                    a.load("rax", slot(152));
                    a.cmp("rax", 2);
                    a.jcc("ne", limit);
                    a.mov("r9", 16);
                    a.label(limit);
                    a.cmp("rdx", "r9");
                    a.jcc("a", slow);
                }
                a.mov("rax", 0);
                a.load("r10", slot(72));
                a.shl("rcx", 1);
                a.add("r10", "rcx");
                a.add("r10", 8);
                a.label(loop);
                a.test("rdx", "rdx");
                a.jcc("e", accumulated);
                a.load("r11", { base: "r10" }, 16);
                a.cmp("r11", 46);
                a.jcc("e", skipDot);
                a.sub("r11", 48);
                a.mov("r9", "rax");
                a.shl("rax", 3);
                a.add("rax", "r9");
                a.add("rax", "r9");
                a.add("rax", "r11");
                a.label(skipDot);
                a.add("r10", 2);
                a.sub("rdx", 1);
                a.jmp(loop);
                a.label(accumulated);
                a.cvtsi2sd("xmm0", "rax");
                a.load("rax", slot(152));
                a.cmp("rax", 2);
                a.jcc("ne", scaled);
                a.load("rax", slot(56));
                a.load("r10", slot(176));
                a.sub("rax", "r10");
                a.sub("rax", 1);
                a.shl("rax", 3);
                a.lea("r10", { rip: "rt.json.powersOfTen" });
                a.add("r10", "rax");
                a.movsd("xmm1", { base: "r10" });
                a.divsd("xmm0", "xmm1");
                a.label(scaled);
                a.load("rax", slot(160));
                a.test("rax", "rax");
                a.jcc("e", positive);
                // -0 for "-0", otherwise the negated value.
                a.mov("rax", 0x8000000000000000n);
                a.movqToXmm("xmm1", "rax");
                a.movqFromXmm("r10", "xmm0");
                a.xor("r10", "rax");
                a.movqToXmm("xmm0", "r10");
                a.label(positive);
                a.load("rcx", slot(40));
                a.mov("rax", 3);
                a.store({ base: "rcx" }, "rax");
                a.storesd({ base: "rcx", disp: 8 }, "xmm0");
                a.jmp(done);
                a.label(slow);
                a.lea("rcx", slot(96));
                a.load("rdx", slot(72));
                a.load("r8", slot(144));
                a.load("r9", slot(56));
                a.call("rt.jsonSlice");
                a.load("rcx", slot(40));
                a.lea("rdx", slot(96));
                a.call("rt.toNumber");
                a.jmp(done);
            }
            a.label(invalid);
            a.load("rcx", slot(48));
            a.load("rdx", slot(56));
            a.mov("r8", 0);
            a.call("rt.jsonThrowSyntaxError");
            a.label(done);
            a.load("rax", slot(56));
        },
    );

    // RCX out Value*, RDX source string Value* (rooted by the caller), R8
    // position of the opening quote -> RAX position after the closing quote. Two passes: one for the length
    // (validating the escapes), one to decode into the exactly sized record.
    rootedFn(
        b,
        "rt.jsonParseStringAt",
        120,
        [{ kind: "output", register: "rcx" }],
        (a) => {
            a.store(slot(40), "rcx");
            a.load("rax", { base: "rdx", disp: 8 });
            a.store(slot(48), "rax");
            a.load("rax", { base: "rax" });
            a.store(slot(56), "rax");
            a.store(slot(64), "r8");
            a.store(slot(104), "rdx");
            const invalid = a.unique("invalid"),
                unterminated = a.unique("unterminated"),
                report = a.unique("report"),
                done = a.unique("done");
            // Pass over the text: RCX position, R8 units counted / write cursor, R10
            // chars base, R11 length. Slot 72 = record (0 while counting).
            a.mov("rax", 0);
            a.store(slot(72), "rax");
            const pass = a.unique("pass");
            a.label(pass);
            a.load("rcx", slot(64));
            a.add("rcx", 1);
            a.load("r10", slot(48));
            a.add("r10", 8);
            a.load("r11", slot(56));
            a.load("r8", slot(72));
            {
                const ready = a.unique("cursorReady");
                a.test("r8", "r8");
                a.jcc("e", ready);
                a.add("r8", 8);
                a.label(ready);
            }
            a.store(slot(80), "r8");
            a.mov("r8", 0);
            const loop = a.unique("loop"),
                end = a.unique("end"),
                escape = a.unique("escape"),
                emit = a.unique("emit"),
                plain = a.unique("plain");
            const put = () => {
                const skip = a.unique("skip");
                a.load("rax", slot(80));
                a.test("rax", "rax");
                a.jcc("e", skip);
                a.store({ base: "rax" }, "rdx", 16);
                a.add("rax", 2);
                a.store(slot(80), "rax");
                a.label(skip);
                a.add("r8", 1);
            };
            a.label(loop);
            a.cmp("rcx", "r11");
            a.jcc("ae", unterminated);
            a.mov("rax", "rcx");
            a.add("rax", "rax");
            a.add("rax", "r10");
            a.load("rdx", { base: "rax" }, 16);
            a.add("rcx", 1);
            a.cmp("rdx", 34);
            a.jcc("e", end);
            a.cmp("rdx", 92);
            a.jcc("e", escape);
            a.cmp("rdx", 32);
            a.jcc("b", invalid);
            a.jmp(emit);
            a.label(escape);
            a.cmp("rcx", "r11");
            a.jcc("ae", unterminated);
            a.mov("rax", "rcx");
            a.add("rax", "rax");
            a.add("rax", "r10");
            a.load("rdx", { base: "rax" }, 16);
            a.add("rcx", 1);
            for (const [escaped, decoded] of [
                [34, 34],
                [92, 92],
                [47, 47],
                [98, 8],
                [102, 12],
                [110, 10],
                [114, 13],
                [116, 9],
            ] as const) {
                const next = a.unique("next");
                a.cmp("rdx", escaped);
                a.jcc("ne", next);
                a.mov("rdx", decoded);
                a.jmp(emit);
                a.label(next);
            }
            a.cmp("rdx", 117);
            a.jcc("ne", invalid);
            a.mov("rdx", 0);
            for (let i = 0; i < 4; i++) {
                const upper = a.unique("upper"),
                    lower = a.unique("lower"),
                    nibble = a.unique("nibble");
                a.cmp("rcx", "r11");
                a.jcc("ae", unterminated);
                a.mov("rax", "rcx");
                a.add("rax", "rax");
                a.add("rax", "r10");
                a.load("r9", { base: "rax" }, 16);
                a.add("rcx", 1);
                a.cmp("r9", 48);
                a.jcc("b", invalid);
                a.cmp("r9", 57);
                a.jcc("a", upper);
                a.sub("r9", 48);
                a.jmp(nibble);
                a.label(upper);
                a.cmp("r9", 65);
                a.jcc("b", invalid);
                a.cmp("r9", 70);
                a.jcc("a", lower);
                a.sub("r9", 55);
                a.jmp(nibble);
                a.label(lower);
                a.cmp("r9", 97);
                a.jcc("b", invalid);
                a.cmp("r9", 102);
                a.jcc("a", invalid);
                a.sub("r9", 87);
                a.label(nibble);
                a.shl("rdx", 4);
                a.or("rdx", "r9");
            }
            a.label(plain);
            a.label(emit);
            put();
            a.jmp(loop);
            a.label(end);
            {
                const written = a.unique("written");
                a.load("rax", slot(72));
                a.test("rax", "rax");
                a.jcc("ne", written);
                // Counting pass done: allocate the record and decode into it.
                a.store(slot(88), "r8");
                a.store(slot(96), "rcx");
                a.mov("rcx", "r8");
                a.shl("rcx", 1);
                a.add("rcx", 8);
                a.call("rt.allocRaw");
                a.store(slot(72), "rax");
                a.load("r8", slot(88));
                a.store({ base: "rax" }, "r8");
                a.jmp(pass);
                a.label(written);
            }
            a.store(slot(96), "rcx");
            a.load("rcx", slot(40));
            a.mov("rax", 4);
            a.store({ base: "rcx" }, "rax");
            a.load("rax", slot(72));
            a.store({ base: "rcx", disp: 8 }, "rax");
            a.load("rax", slot(96));
            a.jmp(done);
            // The text ends inside the string, or the unit before RCX is wrong.
            a.label(unterminated);
            a.mov("rdx", "r11");
            a.jmp(report);
            a.label(invalid);
            a.mov("rdx", "rcx");
            a.sub("rdx", 1);
            a.label(report);
            a.load("rcx", slot(104));
            a.mov("r8", 0);
            a.call("rt.jsonThrowSyntaxError");
            a.label(done);
        },
    );
    // 10^0 … 10^22, all exact doubles.
    {
        const powers = new Uint8Array(23 * 8),
            view = new DataView(powers.buffer);
        for (let k = 0; k <= 22; k++)
            view.setFloat64(k * 8, Number("1e" + k), true);
        b.data("rt.json.powersOfTen", powers, ".rdata");
    }

    emitJsonStringCache(b, "rt.jsonParseKeyAt", keyCacheEntries, null);
    emitJsonStringCache(b, "rt.jsonParseShortValueAt", valueCacheEntries, 8);
}

// RCX output Value*, RDX rooted source Value*, R8 opening quote position and
// R9 cache. Return the position after the closing quote in RAX. The key and
// short-value caches share their algorithm and keep separate records so values
// cannot evict keys. Each stack cache starts with the GC count of its records.
function emitJsonStringCache(
    b: RuntimeBuilder,
    name: string,
    entries: number,
    maxUnits: number | null,
): void {
    b.fn(name, 88, (a) => {
        a.store(slot(40), "rcx");
        a.store(slot(48), "rdx");
        a.store(slot(56), "r8");
        a.store(slot(64), "r9");
        const slow = a.unique("slow"),
            scan = a.unique("scan"),
            found = a.unique("found"),
            epochOk = a.unique("epochOk"),
            clear = a.unique("clear"),
            miss = a.unique("miss"),
            compare = a.unique("compare"),
            hit = a.unique("hit"),
            done = a.unique("done");
        const resetIfStale = () => {
            const fresh = a.unique("fresh");
            a.load("r9", slot(64));
            a.load("r8", { rip: "rt.gcCount" });
            a.load("r10", { base: "r9" });
            a.cmp("r10", "r8");
            a.jcc("e", fresh);
            a.store({ base: "r9" }, "r8");
            a.mov("r10", 0);
            a.mov("rcx", entries);
            const zero = a.unique("zero");
            a.label(zero);
            a.store({ base: "r9", disp: 8 }, "r10");
            a.add("r9", 8);
            a.sub("rcx", 1);
            a.jcc("ne", zero);
            a.label(fresh);
        };
        a.load("r10", { base: "rdx", disp: 8 });
        a.load("r11", { base: "r10" });
        if (maxUnits !== null) {
            const within = a.unique("within");
            // The exclusive bound includes a closing quote after maxUnits.
            a.lea("rax", { base: "r8", disp: maxUnits + 2 });
            a.cmp("r11", "rax");
            a.jcc("be", within);
            a.mov("r11", "rax");
            a.label(within);
        }
        a.add("r10", 8);
        a.mov("rcx", "r8");
        a.add("rcx", 1);
        a.mov("rax", 0);
        a.mov("r9", 31);
        a.label(scan);
        a.cmp("rcx", "r11");
        a.jcc("ae", slow);
        a.mov("r8", "rcx");
        a.shl("r8", 1);
        a.add("r8", "r10");
        a.load("rdx", { base: "r8" }, 16);
        a.cmp("rdx", 34);
        a.jcc("e", found);
        a.cmp("rdx", 92);
        a.jcc("e", slow);
        a.cmp("rdx", 32);
        a.jcc("b", slow);
        a.imul("rax", "r9");
        a.add("rax", "rdx");
        a.add("rcx", 1);
        a.jmp(scan);
        // RCX closing quote, RAX hash; slot 72 = entry address, slot 80 = end.
        a.label(found);
        a.store(slot(80), "rcx");
        a.and("rax", entries - 1);
        a.shl("rax", 3);
        a.store(slot(72), "rax");
        resetIfStale();
        a.load("r9", slot(64));
        a.load("rax", slot(72));
        a.add("r9", "rax");
        a.add("r9", 8);
        a.store(slot(72), "r9");
        a.load("r11", { base: "r9" });
        a.test("r11", "r11");
        a.jcc("e", miss);
        // R11 cached record: same length and units?
        a.load("rcx", slot(80));
        a.load("r8", slot(56));
        a.sub("rcx", "r8");
        a.sub("rcx", 1);
        a.load("r10", { base: "r11" });
        a.cmp("r10", "rcx");
        a.jcc("ne", miss);
        a.load("r10", slot(48));
        a.load("r10", { base: "r10", disp: 8 });
        a.add("r10", 10);
        a.load("r8", slot(56));
        a.shl("r8", 1);
        a.add("r10", "r8");
        a.lea("r8", { base: "r11", disp: 8 });
        a.label(compare);
        a.test("rcx", "rcx");
        a.jcc("e", hit);
        a.load("rax", { base: "r8" }, 16);
        a.load("rdx", { base: "r10" }, 16);
        a.cmp("rax", "rdx");
        a.jcc("ne", miss);
        a.add("r8", 2);
        a.add("r10", 2);
        a.sub("rcx", 1);
        a.jmp(compare);
        a.label(hit);
        if (b.memoryDiagnostics && maxUnits === null)
            countJsonParse(a, "keyCacheHits");
        a.load("rcx", slot(40));
        a.mov("rax", 4);
        a.store({ base: "rcx" }, "rax");
        a.store({ base: "rcx", disp: 8 }, "r11");
        a.load("rax", slot(80));
        a.add("rax", 1);
        a.jmp(done);
        // Decode it, then remember the record (after any collection the decode ran).
        a.label(miss);
        if (b.memoryDiagnostics && maxUnits === null)
            countJsonParse(a, "keyCacheMisses");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r8", slot(56));
        a.call("rt.jsonParseStringAt");
        a.store(slot(80), "rax");
        {
            const same = a.unique("sameEpoch");
            a.load("r9", slot(64));
            a.load("r8", { rip: "rt.gcCount" });
            a.load("r10", { base: "r9" });
            a.cmp("r10", "r8");
            a.jcc("e", same);
            resetIfStale();
            a.label(same);
        }
        a.load("rcx", slot(40));
        a.load("r11", { base: "rcx", disp: 8 });
        a.load("r9", slot(72));
        a.store({ base: "r9" }, "r11");
        a.load("rax", slot(80));
        a.jmp(done);
        a.label(slow);
        if (b.memoryDiagnostics && maxUnits === null)
            countJsonParse(a, "keyCacheBypasses");
        a.load("rcx", slot(40));
        a.load("rdx", slot(48));
        a.load("r8", slot(56));
        a.call("rt.jsonParseStringAt");
        a.label(done);
    });
}
