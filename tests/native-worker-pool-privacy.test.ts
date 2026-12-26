import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { compile } from "../src/compiler.js";
import { timersPreludeSource } from "../src/runtime/timers-source.js";
import { detectHostTarget } from "../src/target.js";
import { runNative } from "./helpers/native.js";

const target = detectHostTarget();

test(
    "dynamic worker-pool import never exposes or reads a global native bridge",
    { skip: target !== "win32-x64" && target !== "linux-x64" },
    () => {
        const result = compile(
            `
console.log(typeof __nonaWorkerPool, Object.hasOwn(globalThis, "__nonaWorkerPool"));
let reads = 0;
Object.defineProperty(globalThis, "__nonaWorkerPool", {
    get() { reads++; return 42; }
});
import("nona:internal/worker-pool").then(({ configure, stats }) => {
    configure(1, 1);
    console.log(stats().threads, reads);
    console.log(globalThis.__nonaWorkerPool, reads);
});
`,
            { fileName: "worker-pool-privacy.mjs", target: target! },
        );
        assert.ok(
            result.ok,
            result.ok ? "" : JSON.stringify(result.diagnostics),
        );
        const run = runNative(result.image);
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0, run.stderr.toString());
        assert.equal(
            run.stdout.toString().replaceAll("\r\n", "\n"),
            "undefined false\n0 0\n42 1\n",
        );
    },
);

test("loop shutdown skips inherited close and reads an own hook once", () => {
    const result = runInNewContext(
        "var __nonaPromiseDrainJobs = function() {};" +
            timersPreludeSource +
            `
const idle = { active: () => 0, total: () => 0 };
let reads = 0, closed = 0;
const pool = {
    active: () => 0,
    total: () => 0,
    get close() {
        reads++;
        return function () { if (this === pool) closed++; };
    }
};
__nonaIoLoop(idle);
__nonaIoLoop(pool);
Object.defineProperty(Object.prototype, "close", {
    get() { throw Error("inherited close"); }
});
__nonaPromiseDrainJobs();
reads + ":" + closed;
`,
        {
            __nonaRegexpVm: {},
            __nonaHostNow: () => 0,
            __nonaHostWait: () => assert.fail("unexpected wait"),
        },
    );
    assert.equal(result, "1:1");
});
