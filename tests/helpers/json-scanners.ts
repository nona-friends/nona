import { test } from "node:test";
import { baseImages } from "../../src/backend/x64/base-image.js";
import { jsonBufferStrategies, withJsonBuffers } from "./json-buffers.js";

export const jsonScannerVariants = ["scalar", "swar", "simd", "auto"] as const;

export function withJsonScanner<T>(
    scanner: (typeof jsonScannerVariants)[number],
    body: () => T,
): T {
    const previous = process.env.NONA_JSON_SCANNER;
    if (scanner === "auto") delete process.env.NONA_JSON_SCANNER;
    else process.env.NONA_JSON_SCANNER = scanner;
    try {
        return body();
    } finally {
        if (previous === undefined) delete process.env.NONA_JSON_SCANNER;
        else process.env.NONA_JSON_SCANNER = previous;
    }
}

export function testJsonScanners(name: string, run: (source: string) => void) {
    for (const [growth, reservation] of jsonBufferStrategies)
        for (const scanner of jsonScannerVariants)
            test(`${name} ${scanner} ${growth}/${reservation}`, (t) => {
                // Retaining a full runtime image per case exhausted the
                // macOS ARM64 runner's Node heap. The separate cache-key
                // test still shares images across its scanner variants.
                t.after(() => baseImages.clear());
                withJsonBuffers(growth, reservation, () =>
                    withJsonScanner(scanner, () => run(jsonScannerSource)),
                );
            });
}

// Generate the same source for both serializers and all compiler variants.
const cases: string[] = [];
for (const length of [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 31, 32, 33]) {
    for (const unit of ["a", "é", "ж", "中", "龍"])
        cases.push(unit.repeat(length));
}
const specials = [
    '"',
    "\\",
    "\u0000",
    "\u001f",
    "\n",
    "😀",
    "\ud800\udc00",
    "\udbff\udfff",
    "\ud800",
    "\udbff",
    "\udc00",
    "\udfff",
];
for (const edge of [0, 3, 4, 7, 8, 15, 16, 31, 32]) {
    for (const special of specials) {
        // Starting at the last lane splits a pair across the next block.
        // The long safe suffix permits a scan restart at a different alignment.
        cases.push("a".repeat(edge) + special + "bcdefghijklmnopqr");
        cases.push("a".repeat(edge) + special);
    }
}
cases.push(
    "\u001f\u0020\u0021\u0022\u0023\u005b\u005c\u005d",
    "\u007f\u0080\u00ff\u0100\u07ff\u0800\u7fff\u8000\ud7ff\ue000\uffff",
    'ascii é Кириллица 中文 龍 😀\ud800x\udc00\\"\t'.repeat(3),
    "\u0000\b\t\n\f\r",
);

// Keep the oracle command line ASCII, including the U+10FFFF test pair.
const caseLiteral = JSON.stringify([...new Set(cases)]).replace(
    /[\u0080-\uffff]/g,
    (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"),
);
export const jsonScannerSource = `
const cases = ${caseLiteral};
// Hit each lane, then load a full vector starting 1..8 units later.
// The suffix ends exactly on the last input unit at each alignment.
for (let lane = 0; lane < 8; lane++) {
    for (const special of ['"', '\\\\', '\\x1f', '\\udfff', '😀', 'é', '龍']) {
        cases.push('a'.repeat(lane) + special + '01234567');
    }
}
// Cross one and two vectors with a pair straddling a rejected block.
// Follow it with enough safe text to restart the vector loop.
for (const cutoff of [8,16]) {
    for (const delta of [-1,0,1]) {
        const n = cutoff + delta;
        cases.push('"'.repeat(n), '龍'.repeat(n), 'a'.repeat(n - 1) + '\\ud800');
        cases.push('x"' + 'a'.repeat(5) + '😀' + 'b'.repeat(n));
    }
}
// The same text occurs as a key and a value, alongside a root string.
const records = [];
for (const s of cases) {
    const obj = {};
    obj[s] = s;
    records.push(obj);
}
run('');
run('abcdefghi');
// Six output units for the quotes in the payload and two delimiters.
// Adaptive reservation fills 4096 units/bytes exactly, including the final
// unaligned vector store immediately before the closing quote.
run('"""' + 'abcdefgh'.repeat(511));
run(records);
// Large pretty arrays select the contiguous Latin-1 builder. A later wide
// string promotes it after escaped Latin-1 content has already been written.
const latin = Array(4096).fill(0);
latin[0] = 'abcdefghié"\\\\';
latin[1] = 'éééééééé';
run(latin, null, 1);
latin[4095] = 'abcdefgh龍😀\\ud800';
run(latin, null, 1);
`;
