import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Only the driver follows Nona releases. Both measured builds must still
// have byte-identical manifests, including all dependency metadata.
export function verifyPackages(driver, baseline, candidate) {
    const version = JSON.parse(driver["package.json"]).version;
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const files = {},
        measured = {};
    for (const file of ["package.json", "package-lock.json"]) {
        measured[file] = digest(baseline[file]);
        assert.equal(digest(candidate[file]), measured[file], file);
        const expected = JSON.parse(baseline[file]);
        assert.equal(expected.name, "nona");
        expected.version = version;
        if (file === "package-lock.json")
            expected.packages[""].version = version;
        files[file] = digest(driver[file]);
        assert.equal(
            files[file],
            digest(JSON.stringify(expected, null, 4) + "\n"),
            file,
        );
    }
    return { files, measured };
}
