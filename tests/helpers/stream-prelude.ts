import { runInContext, type Context } from "node:vm";

/** Supply the original view intrinsics normally installed by the native runtime. */
export function installStreamViewIntrinsics(context: Context): void {
    runInContext(
        `{
            const typed = Object.getPrototypeOf(Uint8Array.prototype);
            const getters = [typed, DataView.prototype].flatMap(prototype =>
                ["buffer", "byteOffset", "byteLength"].map(key =>
                    Object.getOwnPropertyDescriptor(prototype, key).get));
            getters.push(Object.getOwnPropertyDescriptor);
            Object.defineProperty(ArrayBuffer, "__nonaStreamIntrinsicInternal", {
                value: index => getters[index], configurable: true
            });
            __nonaRegexpVm.isTypedArray = value =>
                ArrayBuffer.isView(value) && !(value instanceof DataView);
        }`,
        context,
    );
}
