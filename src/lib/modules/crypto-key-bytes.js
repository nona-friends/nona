// Capture conversions before application code can instrument them. Both
// the codecs and the arithmetic providers handle private components.
import { Buffer } from "node:buffer";

const alloc = Buffer.alloc;
export const keyBufferFrom = Buffer.from;
export const compareKeyBytes = Buffer.compare;
export const keySubarray = Function.prototype.call.bind(
    Uint8Array.prototype.subarray,
);
export const setKeyBytes = Function.prototype.call.bind(
    Uint8Array.prototype.set,
);
export const fillKeyBytes = Function.prototype.call.bind(
    Uint8Array.prototype.fill,
);
export const reverseKeyBytes = Function.prototype.call.bind(
    Uint8Array.prototype.reverse,
);
export const keyBufferString = Function.prototype.call.bind(
    Buffer.prototype.toString,
);
export const bigIntString = Function.prototype.call.bind(
    BigInt.prototype.toString,
);
const toBigInt = BigInt;

// Buffer.from(view) can call the view's valueOf, even if Buffer.from itself
// was captured. Copy directly into owned storage before exporting a component.
export function copyKeyBytes(bytes) {
    const copy = alloc(bytes.length);
    setKeyBytes(copy, bytes);
    return copy;
}

// Borrow exactly the component's range so the caller can erase it in place.
export function keyInteger(bytes) {
    const view = keyBufferFrom(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
    );
    return toBigInt("0x" + keyBufferString(view, "hex"));
}
