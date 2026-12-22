// Separate generated programs keep every timed loop and source site independent.
// No harness callbacks, eval, spread, or argument arrays enter the timed loop.
export const cases = [];
const sum = (n, term) => {
    let value = 0;
    for (let i = 0; i < n; i++) value += term(i);
    return value;
};

for (const targets of [1, 2, 3, 5]) {
    for (const mode of ["shared", "nested", "lookup", "preread"]) {
        cases.push({
            id: `${mode}-${targets}`,
            family: "methods",
            targets,
            mode,
            expected: (n) =>
                sum(n, (i) =>
                    mode === "lookup"
                        ? i & 7
                        : mode === "shared"
                          ? 2 * ((i & 7) + (i % targets) + 1)
                          : 2 * ((i & 7) + (i % targets) + 1 + (i % targets)),
                ),
        });
    }
}
for (const mode of ["lookup", "call"]) {
    cases.push({
        id: `getter-${mode}`,
        family: "getter",
        mode,
        getter: true,
        expected: (n) =>
            sum(n, (i) => (mode === "lookup" ? i & 7 : (i & 7) + 3)),
    });
}
for (const supplied of [0, 1, 2, 4, 8]) {
    for (const declared of [
        ...new Set([supplied, supplied + 1, Math.max(0, supplied - 1)]),
    ]) {
        for (const mode of ["direct", "indirect"]) {
            cases.push({
                id: `${mode}-args-${supplied}-params-${declared}`,
                family: "arity",
                mode,
                supplied,
                declared,
                expected: (n) =>
                    sum(n, (i) => {
                        let value = 1;
                        for (let p = 0; p < Math.min(supplied, declared); p++)
                            value += p === 0 ? i & 7 : p + 1;
                        return value;
                    }),
            });
        }
    }
}
for (const mode of [
    "method-unused",
    "method-this",
    "method-bound",
    "call-object",
    "call-strict-primitive",
    "call-sloppy-primitive",
    "bound",
    "bare-strict",
    "loop",
]) {
    cases.push({
        id: `receiver-${mode}`,
        family: "receiver",
        mode,
        expected: (n) => sum(n, (i) => (i & 7) + 3),
    });
}

export function sourceFor(entry, iterations) {
    if (!Number.isSafeInteger(iterations) || iterations < 1)
        throw new Error("iterations must be a positive safe integer");
    let setup, expression;
    if (entry.family === "methods") {
        setup = `class Base {
    constructor(w) { this.w = w; }
    shared(x) { return (this.w + x) * 2; }
    scaled(x) { return this.area(x) * 2; }
}
${Array.from(
    { length: entry.targets },
    (_, i) => `class C${i} extends Base {
    area(x) { return this.w + x + ${i}; }
}`,
).join("\n")}
const receivers = [${Array.from({ length: entry.targets }, (_, i) => `new C${i}(${i + 1})`).join(",")}];
const expected = Base.prototype.scaled;
const callees = receivers.map(o => o.scaled);`;
        const receiver = `receivers[i % ${entry.targets}]`;
        expression =
            entry.mode === "lookup"
                ? `(${receiver}.scaled === expected ? (i & 7) : -1)`
                : entry.mode === "preread"
                  ? `callees[i % ${entry.targets}].call(${receiver}, i & 7)`
                  : `${receiver}.${entry.mode === "shared" ? "shared" : "scaled"}(i & 7)`;
    } else if (entry.family === "getter") {
        setup = `let reads = 0;
function body(x) { "use strict"; return this.w + x; }
const receiver = { w: 3, get method() { reads++; return body; } };
const expected = body;`;
        expression =
            entry.mode === "lookup"
                ? `(receiver.method === expected ? (i & 7) : -1)`
                : `receiver.method(i & 7)`;
    } else if (entry.family === "arity") {
        const parameters = Array.from(
            { length: entry.declared },
            (_, i) => `p${i}`,
        );
        const body = `return 1${parameters.map((p) => ` + (${p} === undefined ? 0 : ${p})`).join("")};`;
        setup = `function target(${parameters.join(",")}) { "use strict"; ${body} }
function other(${parameters.join(",")}) { "use strict"; ${body} }
const callee = process.env.CALL_TARGET === "other" ? other : target;`;
        const args = Array.from({ length: entry.supplied }, (_, i) =>
            i === 0 ? "i & 7" : String(i + 1),
        );
        expression = `${entry.mode === "direct" ? "target" : "callee"}(${args.join(",")})`;
    } else {
        setup = `function strictBody(x) { "use strict"; return this.w + x; }
function strictPrimitive(x) { "use strict"; return Number(this) + x; }
function sloppyPrimitive(x) { return Number(this) + x; }
function bare(x) { "use strict"; return (this === undefined ? 3 : -100) + x; }
class Receiver {
    constructor() { this.w = 3; }
    unused(x) { return 3 + x; }
    used(x) { return this.w + x; }
}
const receiver = new Receiver();
const bound = strictBody.bind(receiver);
receiver.bound = bound;`;
        expression = {
            "method-unused": "receiver.unused(i & 7)",
            "method-this": "receiver.used(i & 7)",
            "method-bound": "receiver.bound(i & 7)",
            "call-object": "strictBody.call(receiver, i & 7)",
            "call-strict-primitive": "strictPrimitive.call(3, i & 7)",
            "call-sloppy-primitive": "sloppyPrimitive.call(3, i & 7)",
            bound: "bound(i & 7)",
            "bare-strict": "bare(i & 7)",
            loop: "(i & 7) + 3",
        }[entry.mode];
    }
    return `${setup}
const iterations = ${iterations};
let check = 0;
const start = performance.now();
for (let i = 0; i < iterations; i++) check += ${expression};
const elapsedMs = performance.now() - start;
console.log(JSON.stringify({ iterations, elapsedMs, check${entry.getter ? ", reads" : ""} }));
`;
}
