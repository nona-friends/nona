// Imported only by the generated diagnostic workers. In particular, emitting
// the first marker must not stringify anything before a cold parse.
const phase = process.env.JSON_PHASE;
const native = globalThis.__nonaMemoryDiagnostic;
const words = native ? new Uint32Array(Number(process.env.JSON_WORDS)) : null;

export function begin() {
    console.error(
        '@json-memory {"event":"begin","phase":"' +
            phase +
            '","at":' +
            Date.now() +
            "}",
    );
    if (native) native(words, 1);
}

export function end() {
    if (native) native(words, 0);
    const at = Date.now();
    const counters = [];
    if (native) for (let i = 0; i < words.length; i++) counters.push(words[i]);
    console.error(
        "@json-memory " +
            JSON.stringify({
                event: "end",
                phase,
                at,
                words: native ? counters : null,
            }),
    );
}
