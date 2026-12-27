// util and assert must work without loading node:crypto. The factories install
// these checks when they first create a key, keeping the records in crypto.
let hasKey, differ;
export function installKeyChecks(has, different) {
    hasKey = has;
    differ = different;
}
export function isKeyObject(value) {
    return hasKey !== undefined && hasKey(value);
}
// Equal keys still need the caller's normal enumerable property comparison.
export function keyObjectsDiffer(a, b) {
    return differ !== undefined && differ(a, b);
}
