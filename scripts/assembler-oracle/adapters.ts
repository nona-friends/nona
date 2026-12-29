import { Arm64Assembler } from "../../src/backend/arm64/assembler.js";
import {
    Assembler,
    setAssemblyListing,
    setCallCounter,
} from "../../src/backend/x64/assembler.js";
import {
    encodeMovRegImm32,
    encodeSubRsp,
} from "../../src/backend/x64/encoder.js";

// Only typed entry points. In particular no emit, rel32, nativeWord or
// reflective dispatch from fixture data.
type Method =
    | "mov"
    | "load"
    | "store"
    | "lea"
    | "add"
    | "addMemory"
    | "shl"
    | "storeByte"
    | "cmpByte"
    | "movsd"
    | "storesd"
    | "addsd"
    | "cvtsi2sd32"
    | "loadXmm128"
    | "jcc"
    | "jmp"
    | "callUnless";
export type Call = { [K in Method]: [K, ...Parameters<Assembler[K]>] }[Method];
export type EncoderCall =
    | ["encodeMovRegImm32", ...Parameters<typeof encodeMovRegImm32>]
    | ["encodeSubRsp", ...Parameters<typeof encodeSubRsp>];

export function encode(c: EncoderCall): Uint8Array {
    switch (c[0]) {
        case "encodeMovRegImm32":
            return encodeMovRegImm32(c[1], c[2]);
        case "encodeSubRsp":
            return encodeSubRsp(c[1]);
    }
}

export function applyCall(a: Assembler, c: Call): void {
    switch (c[0]) {
        case "mov":
            return a.mov(c[1], c[2]);
        case "load":
            return a.load(c[1], c[2], c[3]);
        case "store":
            return a.store(c[1], c[2], c[3]);
        case "lea":
            return a.lea(c[1], c[2]);
        case "add":
            return a.add(c[1], c[2]);
        case "addMemory":
            return a.addMemory(c[1], c[2]);
        case "shl":
            return a.shl(c[1], c[2]);
        case "storeByte":
            return a.storeByte(c[1], c[2]);
        case "cmpByte":
            return a.cmpByte(c[1], c[2]);
        case "movsd":
            return a.movsd(c[1], c[2]);
        case "storesd":
            return a.storesd(c[1], c[2]);
        case "addsd":
            return a.addsd(c[1], c[2]);
        case "cvtsi2sd32":
            return a.cvtsi2sd32(c[1], c[2]);
        case "loadXmm128":
            return a.loadXmm128(c[1], c[2]);
        case "jcc":
            return a.jcc(c[1], c[2]);
        case "jmp":
            return a.jmp(c[1]);
        case "callUnless":
            return a.callUnless(c[1], c[2]);
    }
    throw Error("Unknown assembler fixture method");
}

export type Target = "x64" | "arm64";

export function assemble(
    target: Target,
    listed: boolean,
    emit: (a: Assembler) => void,
    counter?: string,
) {
    const priorListing = setAssemblyListing(listed);
    const priorCounter = setCallCounter(counter ? () => counter : undefined);
    try {
        const a = target === "arm64" ? new Arm64Assembler() : new Assembler();
        emit(a);
        return a.finish();
    } finally {
        setCallCounter(priorCounter);
        setAssemblyListing(priorListing);
    }
}
