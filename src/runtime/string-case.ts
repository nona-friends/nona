import { RuntimeBuilder, slot, failIf } from "./abi.js";
import { rootedFn } from "./root-scope.js";
import { prependFunctionBuiltin } from "./function-builtin.js";
import {
    unicodeUpperCount,
    unicodeUpperData,
    unicodeLowerCount,
    unicodeLowerData,
    unicodeCasedCount,
    unicodeCasedData,
    unicodeCaseIgnorableCount,
    unicodeCaseIgnorableData,
} from "./data/unicode-upper-data.js";

/** Emit the Unicode tables and contextual sigma predicates before string methods. */
export function emitStringCaseData(b: RuntimeBuilder): void {
    b.data("rt.unicodeUpper", unicodeUpperData);
    b.data("rt.unicodeLower", unicodeLowerData);
    b.data("rt.unicodeCased", unicodeCasedData);
    b.data("rt.unicodeCaseIgnorable", unicodeCaseIgnorableData);
    const finalSigma = new Uint8Array(12);
    const sigmaView = new DataView(finalSigma.buffer);
    sigmaView.setUint32(0, 0x03a3, true);
    sigmaView.setUint16(4, 1, true);
    sigmaView.setUint16(6, 0x03c2, true);
    b.data("rt.sigmaFinal", finalSigma);
    for (const [name, count] of [
        ["Cased", unicodeCasedCount],
        ["CaseIgnorable", unicodeCaseIgnorableCount],
    ] as const) {
        b.fn("rt.is" + name, 40, (a) => {
            a.mov("r8", 0);
            a.mov("r9", count);
            const loop = a.unique("classLoop"),
                less = a.unique("classLess"),
                yes = a.unique("classYes"),
                no = a.unique("classNo");
            a.label(loop);
            a.cmp("r8", "r9");
            a.jcc("ae", no);
            a.mov("rax", "r8");
            a.add("rax", "r9");
            a.shr("rax", 1);
            a.mov("r10", "rax");
            a.shl("r10", 3);
            a.lea("r11", { rip: "rt.unicode" + name });
            a.add("r10", "r11");
            a.load("r11", { base: "r10" }, 32);
            a.cmp("rcx", "r11");
            a.jcc("b", less);
            a.load("r11", { base: "r10", disp: 4 }, 32);
            a.cmp("rcx", "r11");
            a.jcc("be", yes);
            a.add("rax", 1);
            a.mov("r8", "rax");
            a.jmp(loop);
            a.label(less);
            a.mov("r9", "rax");
            a.jmp(loop);
            a.label(yes);
            a.mov("rax", 1);
            a.jmp(no + "Return");
            a.label(no);
            a.mov("rax", 0);
            a.label(no + "Return");
        });
    }
    for (const direction of ["Previous", "Next"] as const) {
        b.fn("rt.sigma" + direction, 88, (a) => {
            a.store(slot(40), "rcx");
            a.store(slot(48), "rdx");
            const loop = a.unique("sigmaLoop"),
                end = a.unique("sigmaEnd"),
                classify = a.unique("sigmaClassify"),
                found = a.unique("sigmaFound"),
                skip = a.unique("sigmaSkip");
            a.label(loop);
            a.load("rax", slot(48));
            a.load("r10", slot(40));
            if (direction === "Previous") {
                a.test("rax", "rax");
                a.jcc("e", end);
                a.sub("rax", 1);
                a.store(slot(48), "rax");
            } else {
                a.load("r11", { base: "r10" });
                a.cmp("rax", "r11");
                a.jcc("ae", end);
            }
            a.shl("rax", 1);
            a.add("r10", 8);
            a.add("r10", "rax");
            a.load("rcx", { base: "r10" }, 16);
            if (direction === "Previous") {
                a.cmp("rcx", 0xdc00);
                a.jcc("b", classify);
                a.cmp("rcx", 0xdfff);
                a.jcc("a", classify);
                a.load("rax", slot(48));
                a.test("rax", "rax");
                a.jcc("e", classify);
                a.load("rdx", { base: "r10", disp: -2 }, 16);
                a.cmp("rdx", 0xd800);
                a.jcc("b", classify);
                a.cmp("rdx", 0xdbff);
                a.jcc("a", classify);
                a.sub("rcx", 0xdc00);
                a.sub("rdx", 0xd800);
                a.shl("rdx", 10);
                a.add("rcx", "rdx");
                a.add("rcx", 0x10000);
                a.load("rax", slot(48));
                a.sub("rax", 1);
                a.store(slot(48), "rax");
            } else {
                a.load("rax", slot(48));
                a.add("rax", 1);
                a.store(slot(48), "rax");
                a.cmp("rcx", 0xd800);
                a.jcc("b", classify);
                a.cmp("rcx", 0xdbff);
                a.jcc("a", classify);
                a.load("rax", slot(40));
                a.load("r11", { base: "rax" });
                a.load("rax", slot(48));
                a.cmp("rax", "r11");
                a.jcc("ae", classify);
                a.load("rdx", { base: "r10", disp: 2 }, 16);
                a.cmp("rdx", 0xdc00);
                a.jcc("b", classify);
                a.cmp("rdx", 0xdfff);
                a.jcc("a", classify);
                a.sub("rcx", 0xd800);
                a.shl("rcx", 10);
                a.sub("rdx", 0xdc00);
                a.add("rcx", "rdx");
                a.add("rcx", 0x10000);
                a.load("rax", slot(48));
                a.add("rax", 1);
                a.store(slot(48), "rax");
            }
            a.label(classify);
            a.store(slot(56), "rcx");
            a.call("rt.isCaseIgnorable");
            a.test("rax", "rax");
            a.jcc("ne", skip);
            a.load("rcx", slot(56));
            a.call("rt.isCased");
            a.test("rax", "rax");
            a.jcc("ne", found);
            a.jmp(end);
            a.label(skip);
            a.jmp(loop);
            a.label(found);
            a.mov("rax", 1);
            a.jmp(end + "Return");
            a.label(end);
            a.mov("rax", 0);
            a.label(end + "Return");
        });
    }
}

/** Keep the casing methods together in String.prototype registration order. */
export function emitStringCaseMethods(b: RuntimeBuilder): void {
    for (const [name, table, count] of [
        ["toUpperCase", "rt.unicodeUpper", unicodeUpperCount],
        ["toLowerCase", "rt.unicodeLower", unicodeLowerCount],
    ] as const) {
        const symbol =
            "rt.string" + name[0]!.toUpperCase() + name.slice(1) + ".fn";
        prependFunctionBuiltin(b, symbol, name, 0, "rt.stringPrototype");
        rootedFn(
            b,
            symbol + ".code",
            200,
            [
                { kind: "output", register: "rcx" },
                { kind: "locals", offset: 64, count: 3 },
            ],
            (a, frame) => {
                a.store(slot(40), "rcx");
                a.load("rdx", slot(frame + 40));
                for (const n of [0, 8]) {
                    a.load("rax", { base: "rdx", disp: n });
                    a.store(slot(96 + n), "rax");
                }
                a.load("rax", slot(96));
                a.cmp("rax", 1);
                failIf(a, "be", "rt.throwTypeError");
                a.lea("rcx", slot(64));
                a.lea("rdx", slot(96));
                a.call("rt.toString");
                a.load("r10", slot(72));
                a.load("rax", { base: "r10" });
                a.store(slot(160), "rax");
                a.mov("r11", 0x15555555);
                a.cmp("rax", "r11");
                failIf(a, "a", "rt.throwRangeError");
                // Prove the entire input is ASCII before bypassing Unicode
                // mapping. Keep the coerced source rooted across allocation.
                const asciiScan = a.unique("caseAsciiScan"),
                    asciiNext = a.unique("caseAsciiNext"),
                    asciiReady = a.unique("caseAsciiReady"),
                    asciiChanged = a.unique("caseAsciiChanged"),
                    asciiMap = a.unique("caseAsciiMap"),
                    asciiStore = a.unique("caseAsciiStore"),
                    unicode = a.unique("caseUnicode"),
                    finish = a.unique("caseFinish");
                const asciiFirst = name === "toLowerCase" ? 65 : 97;
                a.mov("rdx", "rax");
                a.mov("r9", "rax"); // First changed unit, or length.
                a.mov("r8", 0);
                a.load("r10", slot(72));
                a.add("r10", 8);
                a.label(asciiScan);
                a.cmp("r8", "rdx");
                a.jcc("ae", asciiReady);
                a.load("rax", { base: "r10" }, 16);
                a.cmp("rax", 0x80);
                a.jcc("ae", unicode);
                a.sub("rax", asciiFirst);
                a.cmp("rax", 25);
                a.jcc("a", asciiNext);
                a.cmp("r9", "rdx");
                a.jcc("ne", asciiNext);
                a.mov("r9", "r8");
                a.label(asciiNext);
                a.add("r10", 2);
                a.add("r8", 1);
                a.jmp(asciiScan);
                a.label(asciiReady);
                a.cmp("r9", "rdx");
                a.jcc("ne", asciiChanged);
                a.load("rcx", slot(40));
                for (const n of [0, 8]) {
                    a.load("rax", slot(64 + n));
                    a.store({ base: "rcx", disp: n }, "rax");
                }
                a.jmp(finish);
                a.label(asciiChanged);
                a.store(slot(112), "r9");
                a.mov("rcx", "rdx");
                a.shl("rcx", 1);
                a.add("rcx", 8);
                a.call("rt.alloc");
                a.mov("r10", 4);
                a.store(slot(80), "r10");
                a.store(slot(88), "rax");
                a.load("r10", slot(160));
                a.store({ base: "rax" }, "r10");
                // Copy the unchanged prefix with the shared bulk copier.
                a.lea("rcx", { base: "rax", disp: 8 });
                a.load("rdx", slot(72));
                a.add("rdx", 8);
                a.load("r8", slot(112));
                a.call("rt.copyUnits");
                a.load("r9", slot(112));
                a.load("r8", slot(160));
                a.label(asciiMap);
                a.load("rdx", slot(72));
                a.load("r10", slot(88));
                a.mov("r11", "r9");
                a.shl("r11", 1);
                a.add("rdx", "r11");
                a.add("r10", "r11");
                a.load("rax", { base: "rdx", disp: 8 }, 16);
                a.mov("r11", "rax");
                a.sub("r11", asciiFirst);
                a.cmp("r11", 25);
                a.jcc("a", asciiStore);
                a.add("rax", name === "toLowerCase" ? 32 : -32);
                a.label(asciiStore);
                a.store({ base: "r10", disp: 8 }, "rax", 16);
                a.add("r9", 1);
                a.cmp("r9", "r8");
                a.jcc("b", asciiMap);
                a.load("rcx", slot(40));
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + n));
                    a.store({ base: "rcx", disp: n }, "rax");
                }
                a.jmp(finish);
                a.label(unicode);
                a.load("rax", slot(160));
                a.mov("r10", 6);
                a.imul("rax", "r10");
                a.add("rax", 8);
                a.mov("rcx", "rax");
                a.call("rt.alloc");
                a.mov("r10", 4);
                a.store(slot(80), "r10");
                a.store(slot(88), "rax");
                a.mov("rax", 0);
                a.store(slot(112), "rax");
                a.store(slot(120), "rax");
                const loop = a.unique("upperLoop"),
                    done = a.unique("upperDone"),
                    one = a.unique("upperOne"),
                    lookup = a.unique("upperLookup"),
                    search = a.unique("upperSearch"),
                    less = a.unique("upperLess"),
                    found = a.unique("upperFound"),
                    copy = a.unique("upperCopy"),
                    write = a.unique("upperWrite"),
                    next = a.unique("upperNext");
                a.label(loop);
                a.load("rax", slot(112));
                a.load("r10", slot(160));
                a.cmp("rax", "r10");
                a.jcc("ae", done);
                a.mov("r10", 1);
                a.store(slot(176), "r10");
                a.shl("rax", 1);
                a.load("r10", slot(72));
                a.add("r10", 8);
                a.add("r10", "rax");
                a.load("rax", { base: "r10" }, 16);
                a.store(slot(128), "rax");
                a.cmp("rax", 0xd800);
                a.jcc("b", lookup);
                a.cmp("rax", 0xdbff);
                a.jcc("a", lookup);
                a.load("r11", slot(112));
                a.add("r11", 1);
                a.load("rdx", slot(160));
                a.cmp("r11", "rdx");
                a.jcc("ae", lookup);
                a.load("rdx", { base: "r10", disp: 2 }, 16);
                a.cmp("rdx", 0xdc00);
                a.jcc("b", lookup);
                a.cmp("rdx", 0xdfff);
                a.jcc("a", lookup);
                a.sub("rax", 0xd800);
                a.shl("rax", 10);
                a.sub("rdx", 0xdc00);
                a.add("rax", "rdx");
                a.add("rax", 0x10000);
                a.store(slot(128), "rax");
                a.mov("r10", 2);
                a.store(slot(176), "r10");
                a.label(lookup);
                a.mov("rax", 0);
                a.store(slot(144), "rax");
                a.mov("rax", count);
                a.store(slot(152), "rax");
                a.label(search);
                a.load("rax", slot(144));
                a.load("r10", slot(152));
                a.cmp("rax", "r10");
                a.jcc("ae", copy);
                a.add("rax", "r10");
                a.shr("rax", 1);
                a.store(slot(136), "rax");
                // scripts/generate-unicode-upper.mjs emits 12-byte records.
                const recordAddress = () => {
                    a.mov("r10", 12);
                    a.imul("rax", "r10");
                    a.lea("r10", { rip: table });
                    a.add("r10", "rax");
                };
                recordAddress();
                a.load("rax", { base: "r10" }, 32);
                a.load("r11", slot(128));
                a.cmp("rax", "r11");
                a.jcc("e", found);
                a.jcc("a", less);
                a.load("rax", slot(136));
                a.add("rax", 1);
                a.store(slot(144), "rax");
                a.jmp(search);
                a.label(less);
                a.load("rax", slot(136));
                a.store(slot(152), "rax");
                a.jmp(search);
                a.label(found);
                if (name === "toLowerCase") {
                    const normal = a.unique("normalSigma");
                    a.load("rax", slot(128));
                    a.cmp("rax", 0x03a3);
                    a.jcc("ne", normal);
                    a.load("rcx", slot(72));
                    a.load("rdx", slot(112));
                    a.call("rt.sigmaPrevious");
                    a.test("rax", "rax");
                    a.jcc("e", normal);
                    a.load("rcx", slot(72));
                    a.load("rdx", slot(112));
                    a.add("rdx", 1);
                    a.call("rt.sigmaNext");
                    a.test("rax", "rax");
                    a.jcc("ne", normal);
                    a.lea("r10", { rip: "rt.sigmaFinal" });
                    a.jmp(normal + "Ready");
                    a.label(normal);
                    a.load("rax", slot(136));
                    recordAddress();
                    a.label(normal + "Ready");
                }
                a.load("rax", { base: "r10", disp: 4 }, 16);
                a.store(slot(168), "rax");
                a.store(slot(184), "r10");
                a.mov("rax", 0);
                a.store(slot(192), "rax");
                a.jmp(write);
                a.label(copy);
                a.load("rax", slot(176));
                a.store(slot(168), "rax");
                a.mov("rax", 0);
                a.store(slot(192), "rax");
                a.mov("r10", 0);
                a.store(slot(184), "r10");
                a.label(write);
                a.load("rax", slot(192));
                a.load("r10", slot(168));
                a.cmp("rax", "r10");
                a.jcc("ae", next);
                a.load("r10", slot(184));
                a.test("r10", "r10");
                a.jcc("e", one);
                a.shl("rax", 1);
                a.add("r10", "rax");
                a.load("r11", { base: "r10", disp: 6 }, 16);
                a.jmp(write + "Value");
                a.label(one);
                a.load("r10", slot(112));
                a.add("r10", "rax");
                a.shl("r10", 1);
                a.load("rdx", slot(72));
                a.add("rdx", 8);
                a.add("rdx", "r10");
                a.load("r11", { base: "rdx" }, 16);
                a.label(write + "Value");
                a.load("r10", slot(120));
                a.shl("r10", 1);
                a.load("rdx", slot(88));
                a.add("rdx", 8);
                a.add("rdx", "r10");
                a.store({ base: "rdx" }, "r11", 16);
                a.load("rax", slot(120));
                a.add("rax", 1);
                a.store(slot(120), "rax");
                a.load("rax", slot(192));
                a.add("rax", 1);
                a.store(slot(192), "rax");
                a.jmp(write);
                a.label(next);
                a.load("rax", slot(112));
                a.load("r10", slot(176));
                a.add("rax", "r10");
                a.store(slot(112), "rax");
                a.jmp(loop);
                a.label(done);
                a.load("r10", slot(88));
                a.load("rax", slot(120));
                a.store({ base: "r10" }, "rax");
                a.load("rcx", slot(40));
                for (const n of [0, 8]) {
                    a.load("rax", slot(80 + n));
                    a.store({ base: "rcx", disp: n }, "rax");
                }
                a.label(finish);
            },
        );
    }
    for (const [localeName, baseName] of [
        ["toLocaleUpperCase", "toUpperCase"],
        ["toLocaleLowerCase", "toLowerCase"],
    ] as const) {
        const symbol =
            "rt.string" +
            localeName[0]!.toUpperCase() +
            localeName.slice(1) +
            ".fn";
        prependFunctionBuiltin(b, symbol, localeName, 0, "rt.stringPrototype");
        b.fn(symbol + ".code", 56, (a) => {
            a.load("rax", slot(96));
            a.store(slot(32), "rax");
            a.call(
                "rt.string" +
                    baseName[0]!.toUpperCase() +
                    baseName.slice(1) +
                    ".fn.code",
            );
        });
    }
}
