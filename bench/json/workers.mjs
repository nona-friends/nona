import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The baseline fingerprints the complete timing programs. Instrument only
// private copies and fail if an edit no longer matches the intended site.
function instrument(source, anchor, replacement, count = 1) {
    const parts = source.split(anchor);
    if (parts.length !== count + 1)
        throw new Error("Unexpected worker anchor count: " + anchor);
    return parts.join(replacement);
}

export function prepareWorkers(dir, probe) {
    mkdirSync(dir);
    for (const file of ["fixtures", "worker", "native"])
        copyFileSync(
            new URL(file + ".mjs", import.meta.url),
            join(dir, file + ".mjs"),
        );
    const source = (file) =>
        readFileSync(new URL(file, import.meta.url), "utf8").replaceAll(
            "\r\n",
            "\n",
        );
    let operations = source("operations.mjs");
    let http = source("http.mjs");
    // Neither replay nor diagnostics should collect HTTP timing samples.
    http = instrument(
        http,
        "const start = performance.now();",
        probe ? "begin();" : "",
        2,
    );
    http = instrument(
        http,
        "times.push(performance.now() - start);",
        probe ? "end();" : "",
        2,
    );
    let prefix;
    if (probe) {
        copyFileSync(new URL(probe, import.meta.url), join(dir, "probe.mjs"));
        prefix = 'import { begin, end } from "./probe.mjs";\n';
        operations = instrument(
            operations,
            "if (verify) {\n        const result = perform();",
            "if (verify) {\n        begin();\n        const result = perform();\n        end();",
        );
    } else {
        // Reuse the same prepared operation across the cold call, warmups and
        // warmed calls. Keep overwriting the same file as the timed worker.
        operations = instrument(
            operations,
            "if (verify) {",
            `if (verify) {
        const reference = phase === "parse"
            ? Number(process.env.JSON_EXPECTED_CHECKSUM)
            : readFileSync("input.json");
        for (let i = 0; i < count; i++)
            if (!verifyOnce(reference)) break;
        return;
    }
    function verifyOnce(reference) {`,
        );
        operations = instrument(
            operations,
            "console.log(valueChecksum(result));\n            return;",
            `const checksum = valueChecksum(result);
            console.log(checksum);
            return checksum === reference;`,
        );
        // Check each result against the Node-staged bytes before the next
        // operation overwrites it. The host also hashes the final file.
        prefix = `function checkBytes(expected) {
    const actual = readFileSync("output.json");
    let same = actual.length === expected.length;
    for (let i = 0; same && i < actual.length; i++)
        same = actual[i] === expected[i];
    console.log(same ? "verified" : "mismatch");
    return same;
}
`;
        operations = instrument(
            operations,
            'console.log("verified");\n        return;',
            "return checkBytes(reference);",
        );
        http = instrument(
            http,
            "import { writeFileSync }",
            "import { readFileSync, writeFileSync }",
        );
        http = instrument(
            http,
            "for (let i = 0; i < count; i++) {",
            `const reference = verify ? readFileSync("input.json") : null;
    let valid = true;
    for (let i = 0; valid && i < count; i++) {`,
        );
        http = instrument(
            http,
            "                    resolve();",
            "                    if (verify) valid = checkBytes(reference);\n                    resolve();",
        );
        http = instrument(
            http,
            'server.close(() => console.log(verify ? "verified" : times.join(",")));',
            'server.close(() => { if (!verify) console.log(times.join(",")); });',
        );
    }
    writeFileSync(join(dir, "operations.mjs"), prefix + operations);
    writeFileSync(join(dir, "http.mjs"), prefix + http);
}
