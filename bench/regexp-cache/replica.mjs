import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const digest = (s) => createHash("sha256").update(s).digest("hex");
export const normalize = (s) =>
    s
        .replaceAll("/*@@MEMORY{*/", "")
        .replaceAll("/*}@@MEMORY*/", "")
        .replace(/\s/g, "");

// #742 changed named-pair identity and its counter after both compiler pins.
// Check the exact functions before comparing the rest of the two VMs.
const pins = {
    driver: {
        plain: "6dbfc306ecb6fa15b1c6956a53c5cc49f8caea13c5c05c00ea5284246e86a993",
        counts: "50c5a7f526c2417dc6715a12362fb138145c4425aa3558089788af7393dea2b8",
    },
    candidate: {
        plain: "e7186f93f61c32f380e790dfe436389d0954ea8f8068bfe693b84db5ca75856c",
        counts: "0c566b1a9e7e52991ec54437ecbb7b831dad34d2f115eb53e9fe3d77bf4c9435",
    },
};

export function fingerprint(source, revision, pass) {
    assert.ok(["timing", "counts", "memory"].includes(pass));
    const start = "function indices(result,compiled,matched){";
    const end = "// RegExpBuiltinExec after the native part";
    const i = source.indexOf(start),
        j = source.indexOf(end);
    assert.ok(i >= 0 && j > i, "Missing or reversed indices boundaries");
    assert.equal(source.lastIndexOf(start), i, "Duplicate indices start");
    assert.equal(source.lastIndexOf(end), j, "Duplicate indices end");
    const indices = digest(source.slice(i, j));
    assert.equal(
        indices,
        pins[revision][pass === "counts" ? "counts" : "plain"],
        revision + " indices drift in " + pass,
    );
    return {
        indices,
        before: digest(normalize(source.slice(0, i))),
        after: digest(normalize(source.slice(j))),
    };
}

export function verifyReplica(driver, candidate, pass) {
    const a = fingerprint(driver, "driver", pass);
    const b = fingerprint(candidate, "candidate", pass);
    assert.equal(a.before, b.before, pass + " drift before indices");
    assert.equal(a.after, b.after, pass + " drift after indices");
    return { driver: a.indices, candidate: b.indices };
}
