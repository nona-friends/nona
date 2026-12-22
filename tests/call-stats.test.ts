import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile, hostTarget, type CompileOptions } from "../src/compiler.js";
import { removeTemporaryDirectory } from "./helpers/cleanup.js";

// Call statistics (roadmap item 18): every direct call is counted by target
// and the counts are printed to stderr at exit, most frequent first.

function run(
    source: string,
    options: Partial<CompileOptions> = {},
): { status: number | null; stdout: string; stderr: string } {
    const result = compile(source, {
        fileName: "/app.js",
        target: hostTarget,
        ...options,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const directory = mkdtempSync(join(tmpdir(), "nona-stats-"));
    try {
        const executable = join(
            directory,
            hostTarget === "win32-x64" ? "app.exe" : "app",
        );
        writeFileSync(executable, result.image);
        chmodSync(executable, 0o755);
        const child = spawnSync(executable, [], {
            encoding: "utf8",
            timeout: 60_000,
            windowsHide: true,
        });
        assert.equal(child.error, undefined);
        return {
            status: child.status,
            stdout: child.stdout,
            stderr: child.stderr,
        };
    } finally {
        removeTemporaryDirectory(directory);
    }
}
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean);
const entry = /^ *(\d+) {2}(\S+)$/;

test("721: Promise diagnostics distinguish allocations, queues and handoffs", () => {
    const counts = (source: string) => {
        const plain = run(source),
            diagnostic = run(source, { callStats: true });
        assert.equal(plain.status, 0, plain.stderr);
        assert.equal(plain.stderr, "");
        assert.equal(diagnostic.status, 0, diagnostic.stderr);
        assert.equal(diagnostic.stdout, plain.stdout);
        const events = new Map(
            lines(diagnostic.stderr).map((line) => {
                const match = entry.exec(line);
                assert.ok(match, line);
                return [match[2]!, Number(match[1])] as const;
            }),
        );
        return (key: string) => events.get("event.promise." + key) ?? 0;
    };
    const settled = counts(
        "Promise.resolve(1).then(v=>v+1).then(v=>console.log(v));",
    );
    assert.equal(settled("allocation.standalone"), 1);
    assert.equal(settled("allocation.reactionTotal"), 2);
    assert.equal(settled("allocation.derivedReaction"), 2);
    assert.equal(settled("delivery.native"), 2);
    assert.equal(settled("queue.dequeue"), 2);
    assert.equal(settled("handoff.prelude"), 0);
    const pending = counts(
        "var resolve,p=new Promise(r=>resolve=r);p.then(v=>console.log(v));resolve(7);",
    );
    assert.equal(pending("resolving.function"), 2);
    assert.equal(pending("resolving.array"), 1);
    assert.equal(pending("resolving.cell"), 1);
    assert.equal(pending("queue.pendingAppend"), 1);
    assert.equal(pending("queue.splice"), 1);
    const foreign = counts(
        "function F(e){e(v=>console.log(v),e=>console.log(e))}var p=Promise.resolve(1);p.constructor={[Symbol.species]:F};p.then(v=>v+1);",
    );
    assert.equal(foreign("capability.record"), 1);
    assert.equal(foreign("allocation.derivedReaction"), 0);
    assert.equal(foreign("allocation.reactionTotal"), 1);
    assert.equal(foreign("handoff.prelude"), 1);
    const adoption = counts(
        "Promise.resolve(1).then(()=>({then:r=>r(2)})).then(v=>console.log(v));",
    );
    assert.equal(adoption("handoff.objectResult"), 1);
    assert.equal(
        adoption("queue.dequeue"),
        adoption("delivery.native") +
            adoption("handoff.prelude") -
            adoption("handoff.objectResult"),
    );
    const async = counts(
        "(async function(){await 1;await 2;console.log('done')})();",
    );
    assert.equal(async("awaitValue"), 2);
    assert.equal(
        async("allocation.reactionTotal") - async("allocation.derivedReaction"),
        2,
    );
    assert.equal(async("continuation.function"), 3);
    assert.equal(async("continuation.cell"), 4);
});

test("a call-statistics build prints every called target with its count, most frequent first", () => {
    const source =
        "function f(n){return n<2?n:f(n-1)+f(n-2)}console.log(f(12),[3,1,2].sort().join());";
    const plain = run(source),
        counted = run(source, { callStats: true });
    assert.equal(plain.stderr, "");
    assert.equal(counted.status, 0);
    assert.equal(counted.stdout, plain.stdout);
    const rows = lines(counted.stderr).map((line) => {
        const match = entry.exec(line);
        assert.ok(match, line);
        return { count: Number(match[1]), name: match[2] };
    });
    assert.ok(rows.length > 20, String(rows.length));
    for (let i = 1; i < rows.length; i++)
        assert.ok(rows[i - 1]!.count >= rows[i]!.count, "sorted");
    assert.equal(
        new Set(rows.map((row) => row.name)).size,
        rows.length,
        "one line per target",
    );
    // f(12) makes 465 calls: direct calls to its code (js.fn.0, see src/ir/calls.ts) or through rt.invoke.
    const count = (name: string) =>
        rows.find((row) => row.name === name)?.count ?? 0;
    assert.ok(count("js.fn.0") + count("rt.invoke") >= 465);
    assert.ok(!rows.some((row) => row.name === "rt.callStatsReport"));
});

test("the counts are printed before an uncaught error ends the program", () => {
    const counted = run('console.log("before");null.x;', { callStats: true });
    assert.equal(counted.status, 1);
    assert.equal(counted.stdout, "before\n");
    const output = lines(counted.stderr);
    // The prelude reports the error before the exit prints the counts (#501).
    assert.match(output[0]!, /^TypeError/);
    assert.ok(output.slice(1).every((line) => entry.test(line)));
    assert.ok(output.some((line) => / rt\.throwNullishGet$/.test(line)));
});
