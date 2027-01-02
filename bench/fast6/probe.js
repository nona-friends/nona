// Exercise the same functions on eligible views and on inputs that must
// retain scalar JavaScript semantics. This program is never timed.
function remap(words, n) {
    for (let i = 0; i < n; i++) words[i] = (words[i] * 5 + 7) >>> 0;
}

function clip(input, output) {
    for (let i = 10; i >= 0; i--) {
        const v = input[i];
        output[i] = v >= 0 ? v : 1;
    }
}

const words = new Uint32Array(17);
words.fill(0xffffffff);
for (const n of [0, 7, 8, 17, 16.5, 20]) {
    remap(words, n);
    console.log(n, words.join());
}
const fractions = new Float64Array(17);
fractions.fill(0.75);
remap(fractions, 17);
console.log(fractions.join());

const input = new Int32Array([-3, 4, -1, 0, 8, -6, 7, 9, -2, 3, 5, 33]);
const output = new Int32Array(11);
clip(input, output);
console.log(output.join());
// Mixed layouts pass the range check but cannot use either packed variant.
const mixed = new Float64Array(11);
clip(input, mixed);
console.log(mixed.join());
// A descending copy must observe the just-written higher element.
clip(input.subarray(1), input);
console.log(input.join());
clip(input.subarray(0, 2), output);
console.log(output.join());
const doubles = new Float64Array([-0, NaN, 3, 4, -5, 6, 7, 8, 9, 10, 11]);
clip(doubles, doubles);
console.log(doubles.join(), Object.is(doubles[0], -0));
