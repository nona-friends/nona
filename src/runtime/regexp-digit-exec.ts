import { RuntimeBuilder, slot } from "./abi.js";
import { ElementsLayout as E } from "./array-elements.js";
import { CellTag } from "./environment-layout.js";
import {
    ObjectLayout as O,
    PropertyAttributes as A,
    PropertyLayout as P,
} from "./object-layout.js";
import { rootedFn } from "./root-scope.js";
import { skipToFirstUnit } from "./string-scan.js";

/**
 * The private VM's ordinary result for literal-prefix and literal-suffix
 * patterns with one greedy ASCII digit capture. Named captures and indices
 * stay in the VM. The VM supplies normalized inputs after RegExpBuiltinExec
 * has coerced the subject and lastIndex.
 */
export function emitRegExpDigitExec(b: RuntimeBuilder): void {
    const output = 40,
        testOnly = 48,
        subject = 64,
        prefix = 80,
        suffix = 96,
        receiver = 112,
        fullMatch = 128,
        capture = 144,
        result = 160,
        key = 176,
        number = 192,
        subjectLength = 208,
        prefixLength = 216,
        suffixLength = 224,
        position = 232,
        captureStart = 240,
        captureEnd = 248,
        end = 256,
        sticky = 264,
        updateLastIndex = 272;
    rootedFn(
        b,
        "rt.regexpDigitExec.code",
        280,
        [
            { kind: "output", register: "rcx" },
            { kind: "range", register: "r8", count: "rdx" },
            { kind: "locals", offset: subject, count: 9 },
        ],
        (a) => {
            const invalid = a.unique("invalid"),
                missing = a.unique("missing"),
                search = a.unique("search"),
                tryPrefix = a.unique("tryPrefix"),
                next = a.unique("next"),
                digits = a.unique("digits"),
                trySuffix = a.unique("trySuffix"),
                rejectedRun = a.unique("rejectedRun"),
                done = a.unique("done");
            a.store(slot(output), "rcx");
            // Older callers supply seven arguments and need full results.
            const modeReady = a.unique("modeReady");
            a.mov("rax", 0);
            a.store(slot(testOnly), "rax");
            a.cmp("rdx", 8);
            a.jcc("b", modeReady);
            a.load("rax", { base: "r8", disp: 112 });
            a.cmp("rax", 2);
            a.jcc("ne", modeReady);
            a.load("rax", { base: "r8", disp: 120 });
            a.store(slot(testOnly), "rax");
            a.label(modeReady);
            a.cmp("rdx", 7);
            a.jcc("b", invalid);
            for (const [arg, value, size] of [
                [0, subject, subjectLength],
                [3, prefix, prefixLength],
                [4, suffix, suffixLength],
            ] as const) {
                a.load("rax", { base: "r8", disp: arg * 16 });
                a.cmp("rax", 4);
                a.jcc("ne", invalid);
                a.store(slot(value), "rax");
                a.load("rax", { base: "r8", disp: arg * 16 + 8 });
                a.store(slot(value + 8), "rax");
                a.load("rax", { base: "rax" });
                a.store(slot(size), "rax");
            }
            a.load("rax", { base: "r8", disp: 16 });
            a.cmp("rax", 3);
            a.jcc("ne", invalid);
            a.movsd("xmm0", { base: "r8", disp: 24 });
            a.cvttsd2si("rax", "xmm0");
            a.cmp("rax", 0);
            a.jcc("l", invalid);
            a.store(slot(position), "rax");
            a.load("rax", { base: "r8", disp: 40 });
            a.store(slot(sticky), "rax");
            a.load("rax", { base: "r8", disp: 80 });
            a.cmp("rax", 5);
            a.jcc("ne", invalid);
            a.store(slot(receiver), "rax");
            a.load("rax", { base: "r8", disp: 88 });
            a.store(slot(receiver + 8), "rax");
            a.load("rax", { base: "r8", disp: 104 });
            a.store(slot(updateLastIndex), "rax");
            a.load("rax", slot(prefixLength));
            a.test("rax", "rax");
            a.jcc("e", invalid);
            a.load("r10", slot(suffixLength));
            a.test("r10", "r10");
            a.jcc("e", invalid);
            a.add("rax", "r10");
            a.add("rax", 1);
            a.load("r10", slot(subjectLength));
            a.cmp("rax", "r10");
            a.jcc("a", missing);

            // The prefix and suffix are literal UTF-16 code units. RCX is
            // the position immediately after the compared literal.
            const compareLiteral = (
                offset: number,
                literal: number,
                size: number,
                mismatch: string,
            ) => {
                const loop = a.unique("compare"),
                    equal = a.unique("equal");
                a.load("rcx", slot(offset));
                a.load("r9", slot(size));
                a.mov("rax", "rcx");
                a.add("rax", "r9");
                a.load("r10", slot(subjectLength));
                a.cmp("rax", "r10");
                a.jcc("a", mismatch);
                a.load("rdx", slot(subject + 8));
                a.add("rdx", 8);
                a.mov("rax", "rcx");
                a.shl("rax", 1);
                a.add("rdx", "rax");
                a.load("r8", slot(literal + 8));
                a.add("r8", 8);
                a.label(loop);
                a.load("r10", { base: "rdx" }, 16);
                a.load("rax", { base: "r8" }, 16);
                a.cmp("r10", "rax");
                a.jcc("ne", mismatch);
                a.add("rcx", 1);
                a.sub("r9", 1);
                a.jcc("e", equal);
                a.add("rdx", 2);
                a.add("r8", 2);
                a.jmp(loop);
                a.label(equal);
            };
            a.label(search);
            a.load("rax", slot(sticky));
            a.test("rax", "rax");
            a.jcc("ne", tryPrefix);
            skipToFirstUnit(
                a,
                [
                    position,
                    subject + 8,
                    subjectLength,
                    prefix + 8,
                    prefixLength,
                ],
                missing,
            );
            a.label(tryPrefix);
            // A candidate without space for the prefix cannot be followed
            // by a valid candidate either. Check this before comparing it.
            a.load("rax", slot(position));
            a.load("r10", slot(prefixLength));
            a.add("rax", "r10");
            a.load("r10", slot(subjectLength));
            a.cmp("rax", "r10");
            a.jcc("a", missing);
            compareLiteral(position, prefix, prefixLength, next);
            a.store(slot(captureStart), "rcx");
            a.load("r8", slot(subject + 8));
            a.add("r8", 8);
            a.load("r9", slot(subjectLength));
            a.label(digits);
            a.cmp("rcx", "r9");
            a.jcc("ae", trySuffix);
            a.mov("rax", "rcx");
            a.shl("rax", 1);
            a.add("rax", "r8");
            a.load("rax", { base: "rax" }, 16);
            a.sub("rax", 48);
            a.cmp("rax", 9);
            a.jcc("a", trySuffix);
            a.add("rcx", 1);
            a.jmp(digits);
            a.label(trySuffix);
            a.load("rax", slot(captureStart));
            a.cmp("rcx", "rax");
            a.jcc("e", next);
            a.store(slot(captureEnd), "rcx");
            compareLiteral(captureEnd, suffix, suffixLength, rejectedRun);
            a.store(slot(end), "rcx");

            const storeNumber = () => {
                a.mov("rax", 3);
                a.store(slot(number), "rax");
                a.storesd(slot(number + 8), "xmm0");
            };
            const setProperty = (
                object: number,
                name: string,
                value: number | null,
                mode: number,
            ) => {
                a.mov("rax", 4);
                a.store(slot(key), "rax");
                a.lea("rax", { rip: name });
                a.store(slot(key + 8), "rax");
                a.lea("rcx", slot(object));
                a.lea("rdx", slot(key));
                if (value === null) a.lea("r8", { rip: "rt.undefinedValue" });
                else a.lea("r8", slot(value));
                a.mov("r9", mode);
                a.call("rt.setProperty");
            };
            const writeLastIndex = (matched: boolean) => {
                const skip = a.unique("skipLastIndex"),
                    generic = a.unique("setLastIndex");
                a.load("rax", slot(updateLastIndex));
                a.test("rax", "rax");
                a.jcc("e", skip);
                if (matched) a.load("rax", slot(end));
                else a.mov("rax", 0);
                a.cvtsi2sd("xmm0", "rax");
                // RegExp allocation installs lastIndex as the first own
                // property node. A custom own property can precede it, and
                // defineProperty can make it read-only between calls.
                a.load("r10", slot(receiver + 8));
                a.load("rax", { base: "r10", disp: O.properties });
                a.test("rax", "rax");
                a.jcc("e", generic);
                a.lea("r11", { rip: "rt.str.lastIndex" });
                a.load("r10", { base: "rax", disp: P.key });
                a.cmp("r10", "r11");
                a.jcc("ne", generic);
                a.load("r10", { base: "rax", disp: P.attributes });
                a.cmp("r10", A.writable);
                a.jcc("ne", generic);
                a.load("r10", { base: "rax", disp: P.value });
                a.cmp("r10", CellTag);
                a.jcc("e", generic);
                a.mov("r10", 3);
                a.store({ base: "rax", disp: P.value }, "r10");
                a.storesd({ base: "rax", disp: P.value + 8 }, "xmm0");
                a.jmp(skip);
                a.label(generic);
                storeNumber();
                setProperty(receiver, "rt.str.lastIndex", number, 2);
                a.label(skip);
            };
            // As in RegExpBuiltinExec, a read-only lastIndex throws before
            // the fresh match and its captures are created.
            writeLastIndex(true);
            const materialize = a.unique("materialize");
            a.load("rax", slot(testOnly));
            a.test("rax", "rax");
            a.jcc("e", materialize);
            a.load("rcx", slot(output));
            for (const offset of [0, 8]) {
                a.load("rax", slot(receiver + offset));
                a.store({ base: "rcx", disp: offset }, "rax");
            }
            a.jmp(done);
            a.label(materialize);
            const copySubstring = (from: number, to: number, local: number) => {
                a.load("rcx", slot(to));
                a.subMemory("rcx", slot(from));
                a.shl("rcx", 1);
                a.add("rcx", 8);
                a.call("rt.alloc");
                a.store(slot(local + 8), "rax");
                a.mov("r10", 4);
                a.store(slot(local), "r10");
                a.load("r8", slot(to));
                a.subMemory("r8", slot(from));
                a.store({ base: "rax" }, "r8");
                a.lea("rcx", { base: "rax", disp: 8 });
                a.load("rdx", slot(subject + 8));
                a.load("r10", slot(from));
                a.shl("r10", 1);
                a.add("rdx", 8);
                a.add("rdx", "r10");
                a.call("rt.copyUnits");
            };
            copySubstring(position, end, fullMatch);
            copySubstring(captureStart, captureEnd, capture);
            a.lea("rcx", slot(result));
            a.mov("rdx", 2);
            a.call("rt.newArrayLiteral");
            a.load("r10", slot(result + 8));
            a.load("r10", { base: "r10", disp: O.elements });
            for (const [index, local] of [fullMatch, capture].entries())
                for (const offset of [0, 8]) {
                    a.load("rax", slot(local + offset));
                    a.store(
                        { base: "r10", disp: E.values + 16 * index + offset },
                        "rax",
                    );
                }
            a.load("rax", slot(position));
            a.cvtsi2sd("xmm0", "rax");
            storeNumber();
            for (const [name, value] of [
                ["index", number],
                ["input", subject],
                ["groups", null],
            ] as const) {
                // CreateDataProperty must bypass inherited setters.
                setProperty(result, "rt.regexpKey." + name, value, 1);
            }
            a.load("rcx", slot(output));
            a.load("rax", slot(result));
            a.store({ base: "rcx" }, "rax");
            a.load("rax", slot(result + 8));
            a.store({ base: "rcx", disp: 8 }, "rax");
            a.jmp(done);

            a.label(rejectedRun);
            // Every capture beginning inside the same digit run reaches
            // this rejected suffix. Preserve prefixes reaching past it.
            a.load("rax", slot(captureEnd));
            a.subMemory("rax", slot(prefixLength));
            a.store(slot(position), "rax");
            a.label(next);
            a.load("rax", slot(sticky));
            a.test("rax", "rax");
            a.jcc("ne", missing);
            a.load("rax", slot(position));
            a.add("rax", 1);
            a.store(slot(position), "rax");
            a.jmp(search);

            a.label(missing);
            writeLastIndex(false);
            a.mov("rax", 1);
            const returnEmpty = a.unique("returnEmpty");
            a.jmp(returnEmpty);
            a.label(invalid);
            a.mov("rax", 0);
            a.label(returnEmpty);
            a.load("rcx", slot(output));
            a.store({ base: "rcx" }, "rax");
            a.mov("rax", 0);
            a.store({ base: "rcx", disp: 8 }, "rax");
            a.label(done);
        },
    );
}
