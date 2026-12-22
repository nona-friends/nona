// Imported only by the generated diagnostic workers. In particular, emitting
// the first marker must not stringify anything before a cold parse.
const phase = process.env.JSON_PHASE;
const native = globalThis.__nonaMemoryDiagnostic;
const words = native ? new Uint32Array(Number(process.env.JSON_WORDS)) : null;
let startedAt = 0;

export function begin() {
    startedAt = Date.now();
    if (native) native(words, 1);
}

export function end() {
    if (native) native(words, 0);
    const at = Date.now();
    // Keep even the first stderr write outside the RSS window.
    console.error(
        "@json-memory " +
            JSON.stringify({ event: "begin", phase, at: startedAt }),
    );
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
