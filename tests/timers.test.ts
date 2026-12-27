import { test } from "node:test";
import assert from "node:assert/strict";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

function expectOracle(source: string): void {
    const native = runOnHost(source);
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, runOracle(source).stdout);
}

test("timers run after microtasks in deadline and registration order", () =>
    expectOracle(`
console.log('sync start');
setTimeout(function(){ console.log('a', typeof performance.now()); }, 1);
setTimeout(function(x, y){ console.log('b', x, y, arguments.length); }, 0, 1, 2);
setTimeout(function(){ console.log('c'); }, NaN);
setTimeout(function(){ console.log('d'); }, -5);
Promise.resolve().then(function(){ console.log('job'); });
queueMicrotask(function(){ console.log('microtask'); });
console.log('sync end');
`));

test("timers scheduled from jobs and callbacks drain microtasks between callbacks", () =>
    expectOracle(`
setTimeout(function(){
  console.log('first');
  Promise.resolve().then(function(){ console.log('job after first'); });
  setTimeout(function(){ console.log('nested'); }, 0);
}, 0);
setTimeout(function(){ console.log('second'); }, 0);
Promise.resolve().then(function(){ setTimeout(function(){ console.log('from job'); }, 0); });
async function later(){ await null; console.log('async'); setTimeout(function(){ console.log('async timer'); }, 1); }
later();
`));

test("clearTimeout and self-clearing setInterval", () =>
    expectOracle(`
var cancelled = setTimeout(function(){ console.log('never'); }, 500);
setTimeout(function(){ clearTimeout(cancelled); console.log('cleared'); }, 1);
clearTimeout(setTimeout(function(){ console.log('never either'); }, 0));
clearTimeout(undefined); clearTimeout({}); clearInterval(12345);
var sameTick = setTimeout(function(){ console.log('same tick cancelled'); }, 0);
setTimeout(function(){ clearTimeout(sameTick); console.log('canceller'); }, 0);
setTimeout(function(){
  var n = 0, iv = setInterval(function(){ n++; console.log('tick', n); if (n === 3) clearInterval(iv); }, 2);
}, 600);
`));

const elapsedNumber = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/;
const timerOutput = new RegExp(
    `^(true\\ntrue\\nelapsed )(${elapsedNumber.source}) (${elapsedNumber.source})(\\n)$`,
);

function parseTimerOutput(stdout: string) {
    const match = timerOutput.exec(stdout);
    assert.ok(match, `Unexpected timer output: ${JSON.stringify(stdout)}`);
    const [, prefix, monotonicText, wallClockText, suffix] = match;
    const monotonicMs = Number(monotonicText);
    const wallClockMs = Number(wallClockText);
    assert.ok(
        Number.isFinite(monotonicMs) && Number.isFinite(wallClockMs),
        `Nonfinite timer output: ${JSON.stringify(stdout)}`,
    );
    return {
        monotonicMs,
        wallClockMs,
        normalized: `${prefix}<ms> <ms>${suffix}`,
    };
}

function assertTimerOutput(nativeStdout: string, oracleStdout: string): void {
    const native = parseTimerOutput(nativeStdout);
    const oracle = parseTimerOutput(oracleStdout);
    assert.equal(native.normalized, oracle.normalized);
    assert.ok(
        native.monotonicMs >= 39,
        `Expected at least 39 ms of native monotonic time, got ${native.monotonicMs} ms`,
    );
    assert.ok(
        native.wallClockMs > 0,
        `Expected native wall-clock progress, got ${native.wallClockMs} ms`,
    );
}

test("timer argument validation and elapsed time", () => {
    const source = `
try { setTimeout('code', 0); } catch (e) { console.log(e instanceof TypeError); }
try { queueMicrotask(1); } catch (e) { console.log(e instanceof TypeError); }
var wallClockStart = Date.now(), monotonicStart = performance.now();
setTimeout(function(){
  var monotonicMs = performance.now() - monotonicStart;
  var wallClockMs = Date.now() - wallClockStart;
  console.log('elapsed', monotonicMs, wallClockMs);
}, 40);
clearTimeout(setTimeout(function(){ console.log('never'); }, 0));
`;
    const native = runOnHost(source);
    const oracle = runOracle(source);
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(oracle.status, 0, oracle.stderr);
    assertTimerOutput(native.stdout, oracle.stdout);
});

test("timer argument validation and elapsed time output fixtures", () => {
    const native = "true\ntrue\nelapsed 39 40\n";
    const oracle = "true\ntrue\nelapsed 3.95e+1 39\n";
    assertTimerOutput(native, oracle);
    assert.throws(
        () => assertTimerOutput("true\ntrue\nelapsed 38.99 40\n", oracle),
        /native monotonic time/,
    );
    assert.throws(
        () => assertTimerOutput("true\ntrue\nelapsed 39 0\n", oracle),
        /native wall-clock progress/,
    );

    for (const invalid of [
        "true\ntrue\n",
        native + "elapsed 39 40\n",
        native + "never\n",
        "true\nfalse\nelapsed 39 40\n",
        "true\ntrue\nelapsed 39ms 40\n",
        "true\ntrue\nelapsed NaN 40\n",
        "true\ntrue\nelapsed 39 Infinity\n",
        "true\ntrue\nelapsed 1e309 40\n",
        native + "extra\n",
        native + "\n",
    ]) {
        assert.throws(() => assertTimerOutput(invalid, oracle), /timer output/);
        assert.throws(() => assertTimerOutput(native, invalid), /timer output/);
    }
});

test("many timers survive GC stress and preserve order", () =>
    expectOracle(`
var out = [];
for (var i = 0; i < 40; i++) (function(i){ setTimeout(function(){ out.push(i); if (out.length === 40) console.log(out.join(',')); }, i % 2); })(i);
var ticks = 0, iv = setInterval(function(){ var garbage = []; for (var j = 0; j < 10; j++) garbage.push({j: j}); if (++ticks === 10) { clearInterval(iv); console.log('ticks', ticks); } }, 1);
`));

test("cancelled timers release registry storage during GC stress", () => {
    const run = runOnHost(
        `
function noop(){}
var live=setTimeout(function(){throw Error("live timer was not cancelled")}, 60000);
for(var i=0;i<128;i++)clearTimeout(setTimeout(noop,60000));
var before=process.memoryUsage().heapUsed;
for(var i=0;i<768;i++)clearTimeout(setTimeout(noop,60000));
var after=process.memoryUsage().heapUsed;
var resources=process.getActiveResourcesInfo().filter(function(name){return name==="Timeout"});
console.log(after-before<24576,resources.length);
clearTimeout(String(live));
console.log(process.getActiveResourcesInfo().filter(function(name){return name==="Timeout"}).length);
`,
        { gcStress: true },
    );
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "true 1\n0\n");
});

test("an uncaught exception in a timer callback fails the process", () => {
    const native = runOnHost(
        `setTimeout(function(){ console.log('before'); throw new Error('boom'); }, 1); setTimeout(function(){ console.log('never'); }, 50);`,
    );
    assert.equal(native.stdout, "before\n");
    assert.notEqual(native.status, 0);
});

test("host primitives are not visible to user code", () =>
    expectOracle(`
console.log(typeof __nonaHostNow, typeof __nonaHostWait, typeof setTimeout, typeof clearInterval);
var d = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
console.log(d.writable, d.enumerable, d.configurable);
`));
