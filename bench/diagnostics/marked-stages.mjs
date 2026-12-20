import { marked } from "../real/vendor/marked/lib/marked.esm.js";
import { markdownDocument, scaled, unicodeInputs } from "./string-inputs.mjs";

// The separate bounded QEMU profile uses one original section. Timing and
// full-counter/verification processes leave PROFILE_SECTIONS unset (200).
const doc = markdownDocument(Number(process.env.PROFILE_SECTIONS) || 200);
const stage = process.env.MARKED_STAGE || "lex";
const count = scaled(5, Number(process.env.SCALE) || 1);
let tokens = marked.lexer(doc);
if (process.env.VERIFY === "1") {
    console.log(
        JSON.stringify({
            tokens,
            html: marked.parser(tokens),
            direct: marked.parse(doc),
            unicode: unicodeInputs.map((s) => [
                s,
                marked.parse("# " + s + "\n\n*" + s + "*\n"),
            ]),
        }),
    );
} else {
    let html = "";
    if (globalThis.__stringProfileStart) globalThis.__stringProfileStart();
    const start = performance.now();
    if (process.env.PROFILE_CONTROL === "1") {
        // Retain the same prebuilt tokens and library initialization.
    } else if (stage === "lex")
        for (let i = 0; i < count; i++) tokens = marked.lexer(doc);
    else if (stage === "parse")
        for (let i = 0; i < count; i++) html = marked.parser(tokens);
    else throw new Error("Unknown stage: " + stage);
    const elapsed = performance.now() - start;
    if (globalThis.__stringProfileEnd) globalThis.__stringProfileEnd();
    // Render/validation are outside the lexing interval.
    if (stage === "lex") html = marked.parser(tokens);
    console.log(
        JSON.stringify({ stage, elapsed, check: html.length, calls: count }),
    );
}
