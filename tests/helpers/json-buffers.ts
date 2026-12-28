import { requireHostTarget } from "../../src/target.js";

export const jsonBufferStrategies = [
    ["contiguous", "current"],
    ["contiguous", "adaptive"],
    ["segmented", "current"],
    ["segmented", "adaptive"],
] as const;

// The closing quote of head ends at byte 4092 (UTF-16) or 4094 (UTF-8).
// Rollback must discard the long key and its comma across a segment boundary.
export const jsonRollbackSource = `
function rollbackValue(n) {
    const value = {head:'a'.repeat(n)};
    value['😀'.repeat(3000)] = undefined;
    value.tail = ['é中😀', 42];
    return value;
}
`;

// Other targets still run the same serializers and exception paths.
const target = requireHostTarget();
export const diagnostics = target === "win32-x64" || target === "linux-x64";
export function configureDiagnostics(): void {
    if (diagnostics) process.env.NONA_MEMORY_DIAGNOSTICS = "1";
    else delete process.env.NONA_MEMORY_DIAGNOSTICS;
}

export function withJsonBuffers<T>(
    growth: string,
    reservation: string,
    body: () => T,
): T {
    const changes = {
        NONA_JSON_BUFFER: growth,
        NONA_JSON_RESERVATION: reservation,
        NONA_JSON_SEGMENT_BYTES: "4096",
    };
    const previous = Object.fromEntries(
        Object.keys(changes).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, changes);
    try {
        return body();
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

// Shared edge cases for both output sinks; decimal literals specify adjacent
// doubles without depending on native DataView operations in these tests.
export const jsonNumberSource = String.raw`
const numbers=[0,-0,NaN,Infinity,-Infinity,5e-324,-5e-324,
Number.MIN_VALUE,Number.MAX_VALUE,-Number.MAX_VALUE,
9.999999999999997e-7,0.000001,0.0000010000000000000002,
999999999999999900000,1e21,1.0000000000000001e21,
9007199254740990,9007199254740991,9007199254740992,9007199254740994,
-9007199254740992,0.1,1.005,2.675,1.2345678901234567,
-0.0000012345678901234567,1.0000000000000002,1000000000000000100,1000000000000000300];
for(const value of numbers){
console.log(serialize(value));
console.log(serialize(new Number(value)));
console.log(serialize({toJSON(){return value}}));
console.log(serialize({n:1},(k,v)=>k==='n'?new Number(value):v));
}
console.log(serialize(numbers));
for(const n of [101,102,103,2021,2022,2023,4069,4070,4071,8189]){
const value={head:'é'.repeat(n),numbers:numbers,tail:'中',again:numbers};
console.log(serialize(value));console.log(serialize(value,null,2));
}
const many=[];for(let i=0;i<240;i++)many.push(numbers[i%numbers.length]);
console.log(serialize(many));
`;
