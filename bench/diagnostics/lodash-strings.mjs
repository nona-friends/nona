import _ from "../real/vendor/lodash/lodash.js";
import { lodashUsers, unicodeInputs } from "./string-inputs.mjs";
import { replacementReceipts } from "./string-receipts.mjs";

const scale = Number(process.env.SCALE) || 1;
const helper = process.env.STRING_HELPER || "camelCase";
const users = lodashUsers(scale);
if (process.env.VERIFY === "1") {
    const strings = [];
    for (const u of users)
        strings.push([
            _.camelCase(u.name + " " + u.city),
            _.kebabCase(u.city + "_" + u.id),
            _.capitalize(u.name),
        ]);
    console.log(
        JSON.stringify({
            strings,
            unicode: unicodeInputs.map((s) => [
                s,
                _.camelCase(s),
                _.kebabCase(s),
                _.capitalize(s),
                s.toLowerCase(),
                s.toUpperCase(),
            ]),
            replacement: replacementReceipts(),
        }),
    );
} else {
    let check = 0;
    // Optional hooks are installed only in separately generated diagnostic entries.
    if (globalThis.__stringProfileStart) globalThis.__stringProfileStart();
    const start = performance.now();
    if (process.env.PROFILE_CONTROL === "1") {
        // Matched QEMU control: retain library initialization and input generation.
    } else if (helper === "camelCase") {
        for (const u of users)
            check += _.camelCase(u.name + " " + u.city).length;
    } else if (helper === "kebabCase") {
        for (const u of users) check += _.kebabCase(u.city + "_" + u.id).length;
    } else if (helper === "capitalize") {
        for (const u of users) check += _.capitalize(u.name).length;
    } else throw new Error("Unknown helper: " + helper);
    const elapsed = performance.now() - start;
    if (globalThis.__stringProfileEnd) globalThis.__stringProfileEnd();
    console.log(
        JSON.stringify({ helper, elapsed, check, calls: users.length }),
    );
}
