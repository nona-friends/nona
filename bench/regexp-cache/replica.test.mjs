import assert from "node:assert/strict";
import test from "node:test";
import { regexpVmCacheSource } from "./experiment.mjs";
import { fingerprint, verifyReplica } from "./replica.mjs";

for (const pass of ["timing", "counts", "memory"]) {
    test(pass + " pins indices separately from the cache policy", () => {
        const clear = regexpVmCacheSource("clear", pass);
        const protect = regexpVmCacheSource("protect", pass);
        const a = fingerprint(clear, "driver", pass);
        const b = fingerprint(protect, "driver", pass);
        assert.equal(a.indices, b.indices);
        assert.notEqual(a.before, b.before);
        assert.notEqual(
            fingerprint(clear + "x", "driver", pass).after,
            a.after,
        );
        assert.throws(
            () => verifyReplica(clear, clear, pass),
            /candidate indices drift/,
        );
    });
}

test("reject changed pair logic, diagnostics and ambiguous boundaries", () => {
    const source = regexpVmCacheSource("clear", "counts");
    for (const changed of [
        source.replace("pair!==undefined", "false"),
        source.replace("diagnosticCounts.indexPairs++", "0"),
        source.replace("function indices(", "function other("),
        source + "function indices(result,compiled,matched){",
        source + "// RegExpBuiltinExec after the native part",
    ])
        assert.throws(
            () => fingerprint(changed, "driver", "counts"),
            /indices/,
        );
});
