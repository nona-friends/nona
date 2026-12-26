// Shared by the recursive and iterative compilers and the Node oracle.
const kind = process.env.JSON_CASE;
const size = Number(process.env.JSON_SIZE);
const iterations = Number(process.env.JSON_ITERATIONS);
let calls = 0;
let value;
if (kind === "shallow") {
    value = { id: 1, name: "small", ok: true, data: null, score: -0.5 };
} else if (kind === "wide") {
    value = [];
    for (let i = 0; i < size; i++) value.push(i);
} else if (kind === "mixed") {
    const shared = { name: "shared", valid: true, tags: ["a", "é", null] };
    value = [];
    for (let i = 0; i < size; i++) {
        value.push({
            id: i,
            left: shared,
            right: shared,
            numbers: [i, 1.5, NaN],
        });
    }
} else if (kind === "fallback" || kind === "generic") {
    const shared = { name: "shared" };
    const row = {
        first: shared,
        hook: {
            toJSON(key) {
                calls++;
                row.last = key;
                return undefined;
            },
        },
        last: "before",
        again: shared,
    };
    value = row;
    for (let i = 0; i < size; i++) value = [value];
} else {
    value = 1;
    for (let i = 0; i < size; i++) {
        if (kind === "array" || (kind === "alternating" && i % 2 === 1))
            value = [value];
        else value = { d: value };
    }
}
const diagnostic = globalThis.__nonaMemoryDiagnostic;
// Both revisions' snapshot layouts fit. The runner decodes each revision's ABI.
const words = new Uint32Array(128);
if (diagnostic) diagnostic(words, 1);
let elapsedMs = 0;
let text;
try {
    for (let i = 0; i < iterations; i++) {
        const start = performance.now();
        const result =
            kind === "generic"
                ? JSON.stringify(value, null, 1)
                : JSON.stringify(value);
        elapsedMs += performance.now() - start;
        if (i > 0 && result !== text) throw new Error("unstable result");
        text = result;
    }
} catch (e) {
    console.log("error " + e.name);
}
if (diagnostic) {
    diagnostic(words, 0);
    const raw = [];
    for (let i = 0; i < words.length; i++) raw.push(words[i]);
    console.log("diagnostic " + raw.join(","));
}
console.log("timing " + elapsedMs + " " + calls);
if (text !== undefined) console.log(text);
