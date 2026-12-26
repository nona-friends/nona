// The historical compiler still supports both policies. Bring only its
// diagnostic slice wrapper up to date, leaving the tracked checkout clean.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runtimeRegexpVm } from "../../dist/src/lib/sources.generated.js";
import { replaceOnce } from "../../scripts/string-profile-instrument.mjs";

const file = resolve(process.argv[2], "dist/src/lib/sources.generated.js");
const { runtimeRegexpVm: original } = await import(pathToFileURL(file));
const wrapper = /  exec=diagnosticWrap[\s\S]*?(?=  pikeCompile=diagnosticWrap)/;
const corrected = replaceOnce(
    original,
    original.match(wrapper)[0],
    runtimeRegexpVm.match(wrapper)[0],
);
const digest = createHash("sha256").update(corrected).digest("hex");
assert.equal(
    digest,
    "2b04b1ef168fdfd3b27bb990182d9cd6f209ca247729b1026ae32caf0094657a",
);
writeFileSync(
    file,
    replaceOnce(
        readFileSync(file, "utf8"),
        JSON.stringify(original),
        JSON.stringify(corrected),
    ),
);
console.log("Pinned candidate RegExp VM SHA-256", digest);
