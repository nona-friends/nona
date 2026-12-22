import type { Operation } from "../../ir/model.js";
import { checkAscii8 } from "../../runtime/strings.js";
import type { Assembler, Condition, Mem } from "./assembler.js";
import {
    integerRemainder,
    maskableDivisor,
    toInt32Operand,
} from "./integer-ops.js";

interface PrimitiveFrame {
    a: Assembler;
    functionId: string;
    constants: ReadonlyMap<number, unknown>;
    staticConstant: (n: number) => string | undefined;
    stringConstant: (n: number) => boolean;
    value: (n: number) => Mem;
    payload: (n: number) => Mem;
}

/** Emit primitive fast paths using the current function's boxed frame slots. */
export function primitiveOperations({
    a,
    functionId,
    constants,
    staticConstant,
    stringConstant,
    value,
    payload,
}: PrimitiveFrame) {
    // Share the instruction tables with operations on proven Numbers.
    const knownArithmetic: Record<
        string,
        "addsd" | "subsd" | "mulsd" | "divsd"
    > = { "+": "addsd", "-": "subsd", "*": "mulsd", "/": "divsd" };
    const knownRelation: Record<string, Condition> = {
        "<": "b",
        "<=": "be",
        ">": "a",
        ">=": "ae",
        "==": "e",
        "===": "e",
        "!=": "e",
        "!==": "e",
    };

    const setNumber = (dest: number) => {
        a.storesd(payload(dest), "xmm0");
        a.mov("rax", 3);
        a.store(value(dest), "rax");
    };
    const setBoolean = (dest: number) => {
        a.store(payload(dest), "rax");
        a.mov("rax", 2);
        a.store(value(dest), "rax");
    };
    // Number operands are the common case of every arithmetic and relational
    // operator, and the runtime's generic path (ToPrimitive, ToNumeric,
    // BigInt dispatch, string comparison) costs a call plus several hundred
    // instructions to reach the same addsd. Test both tags inline and run
    // the SSE instruction in place; anything else falls through to the call.
    // Returns the label the caller places after the generic call, or undefined
    // when the operator has no inline form.
    const emitPrimitiveBinary = (
        dest: number,
        operator: string,
        left: number,
        right: number,
    ): { slow: string; done: string } | undefined => {
        const arithmetic = knownArithmetic,
            relation = knownRelation;
        const bitwise = ["&", "|", "^", "<<", ">>", ">>>"];
        if (
            !(operator in arithmetic) &&
            !(operator in relation) &&
            !bitwise.includes(operator) &&
            operator !== "%"
        )
            return undefined;
        const slow = a.unique("generic"),
            done = a.unique("fastDone");
        // A static ASCII operand rules out the Number pair. Prepack it
        // once and guard the dynamic string before reading its eight units.
        if (operator in relation && !functionId.startsWith("js.regexpVm.")) {
            const literal = stringConstant(right) ? right : left;
            const text = constants.get(literal);
            if (
                typeof text === "string" &&
                text.length === 8 &&
                staticConstant(literal) &&
                !/[^\x00-\x7f]/.test(text)
            ) {
                let key = 0n;
                for (let i = 0; i < 8; i++)
                    key = (key << 8n) | BigInt(text.charCodeAt(i));
                const other = literal === right ? left : right;
                a.load("rax", value(other));
                a.cmp("rax", 4);
                a.jcc("ne", slow);
                a.load("r11", payload(other));
                a.load("rax", { base: "r11" });
                a.cmp("rax", 8);
                a.jcc("ne", slow);
                a.loadXmm128("xmm1", { base: "r11", disp: 8 });
                checkAscii8(a, slow);
                a.loadXmm128("xmm1", { base: "r11", disp: 8 });
                a.packAscii8("r10", "xmm1");
                a.mov("r11", key);
                if (literal === right) a.cmp("r10", "r11");
                else a.cmp("r11", "r10");
                a.setCondition(operator === "!=" ? "ne" : relation[operator]!);
                setBoolean(dest);
                a.jmp(done);
                return { slow, done };
            }
        }
        a.load("rax", value(left));
        a.cmp("rax", 3);
        a.jcc("ne", slow);
        a.load("rax", value(right));
        a.cmp("rax", 3);
        a.jcc("ne", slow);
        if (operator in arithmetic) {
            a.movsd("xmm0", payload(left));
            a[arithmetic[operator]!]("xmm0", payload(right));
            setNumber(dest);
        } else if (operator in relation) {
            // ucomisd sets the parity flag for unordered (NaN) operands, where
            // every relation but != is false.
            const negated = operator === "!=" || operator === "!==",
                holds = a.unique("holds"),
                store = a.unique("store");
            a.movsd("xmm0", payload(left));
            a.ucomisd("xmm0", payload(right));
            a.mov("rax", 0);
            a.jcc("p", store);
            a.jcc(relation[operator]!, holds);
            a.jmp(store);
            a.label(holds);
            a.mov("rax", 1);
            a.label(store);
            if (negated) a.xor("rax", 1);
            setBoolean(dest);
        } else if (operator === "%") {
            const mask =
                staticConstant(right) !== undefined
                    ? maskableDivisor(constants.get(right))
                    : undefined;
            integerRemainder(a, payload(left), mask ?? payload(right), slow);
            setNumber(dest);
        } else {
            // ToInt32 inline for integral operands in the int64 range (#402);
            // fractions, NaN, ±Infinity and larger values take the runtime.
            toInt32Operand(a, payload(left), "r10", slow);
            toInt32Operand(a, payload(right), "rcx", slow);
            switch (operator) {
                case "&":
                    a.and("r10", "rcx");
                    break;
                case "|":
                    a.or("r10", "rcx");
                    break;
                case "^":
                    a.xor("r10", "rcx");
                    break;
                case "<<":
                    a.and("rcx", 31);
                    a.shl("r10", "cl");
                    break;
                case ">>":
                    a.movsxd("r10", "r10");
                    a.and("rcx", 31);
                    a.sar("r10", "cl");
                    break;
                case ">>>":
                    a.and("rcx", 31);
                    a.mov("r11", 0xffffffff);
                    a.and("r10", "r11");
                    a.shr("r10", "cl");
                    break;
            }
            // The result is the low 32 bits as an int32; for >>> it is the
            // zero-extended uint32.
            if (operator === ">>>") a.cvtsi2sd("xmm0", "r10");
            else a.cvtsi2sd32("xmm0", "r10");
            setNumber(dest);
        }
        a.jmp(done);
        return { slow, done };
    };
    // x === c where c is a static undefined, null, Boolean or Number constant
    // (#146): a tag test (and a payload test for Booleans, ucomisd for
    // Numbers: NaN equals nothing, -0 equals 0) instead of rt.strictEquals.
    // testConstant jumps to `differ` unless the value equals the constant.
    const comparand = (
        left: number,
        right: number,
    ): { other: number; k: number } | undefined => {
        const known = (n: number) =>
            staticConstant(n) !== undefined &&
            (constants.get(n) === null ||
                ["undefined", "boolean", "number"].includes(
                    typeof constants.get(n),
                ));
        return known(right)
            ? { other: left, k: right }
            : known(left)
              ? { other: right, k: left }
              : undefined;
    };
    // Calls nothing and reads only the tag of a string (so a rope stays one).
    const constantEquality = (op: Operation) =>
        op.kind === "binary" &&
        (op.operator === "===" || op.operator === "!==") &&
        !!comparand(op.left, op.right);
    const testConstant = (
        { other, k }: { other: number; k: number },
        differ: string,
    ) => {
        const v = constants.get(k),
            tag =
                v === undefined
                    ? 0
                    : v === null
                      ? 1
                      : typeof v === "boolean"
                        ? 2
                        : 3;
        a.load("r10", value(other));
        a.cmp("r10", tag);
        a.jcc("ne", differ);
        if (tag === 2) {
            a.load("r10", payload(other));
            a.test("r10", "r10");
            a.jcc(v ? "e" : "ne", differ);
        }
        if (tag === 3) {
            a.movsd("xmm0", payload(other));
            a.ucomisd("xmm0", payload(k));
            a.jcc("p", differ);
            a.jcc("ne", differ);
        }
    };
    return {
        knownArithmetic,
        knownRelation,
        setNumber,
        setBoolean,
        emitPrimitiveBinary,
        comparand,
        constantEquality,
        testConstant,
    };
}
