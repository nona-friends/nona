import type { Target } from "../target.js";
import { failIf, type RuntimeBuilder } from "./abi.js";
import { prependFunctionBuiltin } from "./function-builtin.js";
import { streamWritableSource } from "./stream-writable-source.js";
import { streamReadableSource } from "./stream-readable-source.js";
import { streamPipeSource } from "./stream-pipe-source.js";
import { streamDuplexSource } from "./stream-duplex-source.js";
import { streamIteratorsSource } from "./stream-iterators-source.js";
import { streamHelpersSource } from "./stream-helpers-source.js";
import { streamOperatorsSource } from "./stream-operators-source.js";
import { streamWebSource } from "./stream-web-source.js";
import { streamConsumersSource } from "./stream-consumers-source.js";
import { streamComposeSource } from "./stream-compose-source.js";
import { runtimeStream } from "../lib/sources.generated.js";

/** The lazy stream constructors use the original intrinsic function objects. */
export function emitStreamIntrinsics(b: RuntimeBuilder): void {
    const symbol = "rt.streamIntrinsic.fn";
    prependFunctionBuiltin(
        b,
        symbol,
        "__nonaStreamIntrinsicInternal",
        1,
        "rt.ArrayBuffer",
    );
    const intrinsics = [
        "rt.typedArrayBuffer.fn",
        "rt.typedArrayByteOffset.fn",
        "rt.typedArrayByteLength.fn",
        "rt.dataViewBuffer.fn",
        "rt.dataViewByteOffset.fn",
        "rt.dataViewByteLength.fn",
        "rt.objectGetOwnDescriptor",
    ];
    b.fn(symbol + ".code", 40, (a) => {
        a.test("rdx", "rdx");
        failIf(a, "e", "rt.throwTypeError");
        a.load("rax", { base: "r8" });
        a.cmp("rax", 3);
        failIf(a, "ne", "rt.throwTypeError");
        a.movsd("xmm0", { base: "r8", disp: 8 });
        a.cvttsd2si("rdx", "xmm0");
        a.cmp("rdx", intrinsics.length);
        failIf(a, "ae", "rt.throwRangeError");
        const done = a.unique("streamIntrinsic");
        intrinsics.forEach((intrinsic, i) => {
            a.lea("rax", { rip: intrinsic });
            a.cmp("rdx", i);
            a.jcc("e", done);
        });
        a.label(done);
        a.mov("r10", 5);
        a.store({ base: "rcx" }, "r10");
        a.store({ base: "rcx", disp: 8 }, "rax");
    });
}

/** Shared original stream constructors; module providers expose this exact object. */
export const streamPreludeSource = String.raw(
    runtimeStream,
    streamWritableSource,
    streamReadableSource,
    streamPipeSource,
    streamDuplexSource,
    streamIteratorsSource,
    streamHelpersSource,
    streamOperatorsSource,
    streamWebSource,
    streamConsumersSource,
    streamComposeSource,
);

export function streamPreludeForTarget(target: Target = "win32-x64"): string {
    return streamPreludeSource.replace(
        "__NONA_STREAM_BYTE_HIGH_WATER_MARK__",
        target.startsWith("win32-") ? "16384" : "65536",
    );
}
