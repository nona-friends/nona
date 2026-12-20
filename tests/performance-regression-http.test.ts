import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const load = (name: string) => import(pathToFileURL(resolve("bench/regression", name)).href);
function scratch(t: any) {
    mkdirSync("work", { recursive: true });
    const dir = mkdtempSync(resolve("work/regression-http-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}
const smoke = { connections: 1, warmupMs: 30, durationMs: 100, requestTimeoutMs: 500, startupTimeoutMs: 2000, sampleMs: 20, settleMs: 30 };

test("HTTP pair uses identical validated bytes and excludes first invocation and warm-up", async (t) => {
    const { prepareHttpWorkloads, measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    const workloads = prepareHttpWorkloads(join(dir, "inputs"));
    assert.deepEqual(workloads.map((w: any) => w.id), ["http-json", "http-bytes"]);
    const observations = [];
    for (const w of workloads) {
        const result = await measureHttp({ ...smoke, command: [process.execPath, w.entry], cwd: dir, env: process.env, directory: join(dir, w.id), timeoutSeconds: 6 });
        assert.equal(result.ok, result.cleanupComplete, JSON.stringify(result.criteria));
        if (process.platform === "linux") assert.equal(result.cleanupComplete, true);
        assert.ok(result.criteria.filter((c: any) => c.name !== "process-tree cleanup").every((c: any) => c.pass));
        assert.ok(result.firstInvocation.wallMs >= 0);
        assert.ok(result.warmup.requests > 0);
        assert.ok(result.measured.requests > 0);
        assert.equal(result.measured.histogram.n, result.measured.ok);
        assert.equal(result.measured.failed, 0);
        assert.ok(result.measured.throughput > 0);
        assert.equal(result.measured.elapsedMs >= smoke.durationMs, true);
        assert.equal(result.measured.p99.gating, false);
        assert.equal(result.health.availability, "not-measured");
        assert.ok(existsSync(join(dir, w.id, "server-stdout.txt")));
        observations.push(result.firstInvocation.response);
    }
    assert.deepEqual(observations[0], observations[1]);
    assert.equal(observations[0].status, 200);
    assert.equal(observations[0].headers["content-type"], "application/json");
    assert.equal(observations[0].bodySha256.length, 64);
});

test("HTTP validation rejects wrong status, headers and body independently", async () => {
    const { validateHttpResponse, expectedHttpBody, expectedHttpHeaders } = await load("http.mjs");
    const response = { statusCode: 200, headers: expectedHttpHeaders };
    assert.equal(validateHttpResponse(response, expectedHttpBody), null);
    assert.match(validateHttpResponse({ ...response, statusCode: 500 }, expectedHttpBody), /status/);
    assert.match(validateHttpResponse({ ...response, headers: { ...expectedHttpHeaders, "content-type": "text/plain" } }, expectedHttpBody), /header/);
    assert.match(validateHttpResponse(response, Buffer.from("{}")), /body|JSON/);
});

function healthyEvidence() {
    const stat = { rss: 1000, openSockets: 1, fds: 5, activeResources: 2, errors: 0 };
    return { crash: null, error: null, timedOut: false, interrupted: [], cleanupComplete: true,
        measured: { requests: 8, ok: 8, failed: 0, elapsedMs: 100, histogram: { n: 8, counts: Array.from({length: 2000}, (_,i) => i === 0 ? 8 : 0) } },
        warmup: { requests: 1, ok: 1, failed: 0 },
        health: { availability: "available", baseline: { ...stat }, after: { ...stat }, samples: [20, 40, 60, 80, 100].map(t => ({ t, ...stat })) } };
}

for (const failure of ["crash", "request", "body", "memory", "resource", "coverage", "cleanup", "timeout", "interruption", "server-error"]) {
    test(`HTTP ${failure} failure stays fatal while short p99 is observational`, async () => {
        const { evaluateHttpBlock } = await load("http.mjs");
        const evidence: any = healthyEvidence();
        assert.equal(evaluateHttpBlock(evidence, { ...smoke, health: true }).ok, true);
        switch (failure) {
            case "crash": evidence.crash = { code: 7 }; break;
            case "request": evidence.measured.failed = 1; break;
            case "body": evidence.warmup.failed = 1; break;
            case "memory": evidence.health.samples.at(-1).rss = 9000; evidence.health.samples.at(-2).rss = 9000; break;
            case "resource": evidence.health.after.fds = 99; break;
            case "coverage": evidence.health.samples.splice(2, 1); break;
            case "cleanup": evidence.cleanupComplete = false; break;
            case "timeout": evidence.timedOut = true; break;
            case "interruption": evidence.interrupted = ["SIGINT"]; break;
            case "server-error": evidence.health.after.errors = 1; break;
        }
        assert.equal(evaluateHttpBlock(evidence, { ...smoke, health: true }).ok, false);
    });
}

test("raw request errors and bad response evidence survive failed HTTP startup", async (t) => {
    const { measureHttp } = await load("http.mjs");
    const dir = scratch(t);
    const server = join(dir, "bad.mjs");
    writeFileSync(server, `import http from 'node:http';const port=+process.env.PORT;http.createServer((q,s)=>{s.end('wrong');}).listen(port,'127.0.0.1',()=>console.log('ready '+port));`);
    const bad = await measureHttp({ ...smoke, command: [process.execPath, server], cwd: dir, env: process.env, directory: join(dir, "bad"), timeoutSeconds: 5 });
    assert.equal(bad.ok, false);
    assert.match(JSON.stringify(bad), /wrong|JSON|header/);
    const missing = await measureHttp({ ...smoke, command: [join(dir, "absent")], cwd: dir, env: process.env, directory: join(dir, "missing"), timeoutSeconds: 5 });
    assert.equal(missing.ok, false);
    assert.match(JSON.stringify(missing), /ENOENT/);
});

test("allocation parser distinguishes missing, malformed and exact cumulative counts", async () => {
    const { parseAllocations, gcPauseCapability } = await load("diagnostic.mjs");
    assert.equal(parseAllocations("NONA_COMPLETED_ALLOCATIONS=123\n"), 123);
    for (const raw of ["", "NONA_COMPLETED_ALLOCATIONS=1\nNONA_COMPLETED_ALLOCATIONS=2\n", "NONA_COMPLETED_ALLOCATIONS=NaN\n", "NONA_COMPLETED_ALLOCATIONS=9007199254740993\n"])
        assert.throws(() => parseAllocations(raw), /allocation/i);
    assert.equal(gcPauseCapability().availability, "unavailable");
    assert.match(gcPauseCapability().reason, /validated.*adapter/);
});

test("historical missing diagnostic capability is unavailable; supported build failures remain failed", async (t) => {
    const { runAllocationDiagnostic } = await load("diagnostic.mjs");
    const dir = scratch(t);
    const missing = await runAllocationDiagnostic({ root: dir, entry: join(dir, "fixture.cjs"), cwd: dir, env: process.env, directory: join(dir, "missing"), timeoutSeconds: 3 });
    assert.equal(missing.availability, "unavailable");
    assert.equal(missing.included, false);
    assert.equal(missing.allocations, null);
    assert.match(missing.reason, /missing|capability/i);
    assert.equal(missing.error, null);
});

test("instrumented samples never enter ordinary timing summaries", async () => {
    const { summarizeSamples } = await load("protocol.mjs");
    const samples = ["base", "candidate"].map(revision => ({ revision, kind: "allocations", diagnostic: true, included: true, pair: 0, workload: "hello", ok: true, wallMs: 99999 }));
    assert.deepEqual(summarizeSamples(samples).groups, []);
});

test("HTTP and diagnostic extension plan alternates each adjacent revision block", async () => {
    const { extensionPlan, profiles } = await load("protocol.mjs");
    const plan = [...extensionPlan(["http-json", "http-bytes"], ["hello"], profiles.pr, 7)];
    for (let i=0; i<plan.length; i+=2) {
        const pair=plan.slice(i,i+2);
        assert.equal(pair[0].pair, 7+i/2);
        assert.deepEqual(pair.map((s:any)=>s.revision), (7+i/2)%2 ? ["candidate","base"] : ["base","candidate"]);
    }
    assert.ok(plan.some((s:any)=>s.kind === "http-first" && !s.included));
    assert.equal(plan.filter((s:any)=>s.kind === "http-timing").length, 12);
    assert.ok(plan.filter((s:any)=>s.diagnostic).every((s:any)=>!s.included));
    assert.ok(plan.some((s:any)=>s.kind === "allocations"));
});

for (const reason of ["supported-build", "probe-count", "missing-counter", "timeout", "cleanup"]) {
    test(`supported diagnostic ${reason} is a failure rather than unavailable`, async (t) => {
        const { runAllocationDiagnostic } = await load("diagnostic.mjs");
        const dir = scratch(t);
        const files = ["compiler.js", "frontend/lexer.js", "backend/x64/codegen.js", "runtime/abi.js", "runtime/function-builtin.js", "link.js", "backend/linux/index.js"];
        for (const name of files) { const file = join(dir,"dist/src", name); mkdirSync(resolve(file,".."),{recursive:true}); writeFileSync(file, "capability placeholder; never loaded by test adapter"); }
        const result = await runAllocationDiagnostic({ root: dir, entry: join(dir,"input.cjs"), directory: join(dir,"attempt"), cwd: dir, env: {}, timeoutSeconds: 2 }, {
            measure: async (c:any) => {
                if (c.command.includes("--build")) {
                    const build = JSON.parse(readFileSync(c.command.at(-1),"utf8"));
                    writeFileSync(join(build.directory,"capability.json"),JSON.stringify({availability:"available"}));
                    writeFileSync(build.binary,"diagnostic image");
                    if (reason === "supported-build") return {status:7,cleanupComplete:true,stderr:"compiler failure"};
                    return {status:0,cleanupComplete:true};
                }
                return { status:0, cleanupComplete: reason !== "cleanup", timedOut: reason === "timeout", stdout: reason === "probe-count" ? "5\n" : "4\n", stderr: reason === "missing-counter" ? "" : "NONA_COMPLETED_ALLOCATIONS=10\n" };
            }
        });
        assert.equal(result.availability,"failed");
        assert.equal(result.allocations,null);
        assert.equal(result.included,false);
        assert.ok(result.error);
        assert.ok(result.samples.length > 0);
    });
}

async function until(check:()=>boolean, ms=4000) {
    const end=performance.now()+ms;
    while(!check()) { if(performance.now()>end) throw new Error("fixture readiness timeout"); await sleep(10); }
}
function alive(pid:number) { try { process.kill(pid,0); return true; } catch { return false; } }

for (const failure of ["startup", "timeout", "interruption"]) {
    test(`Linux subreaper verifies HTTP process-tree cleanup after ${failure}`, {skip:process.platform!=="linux"}, async (t) => {
        const dir=scratch(t);
        const pids=join(dir,"pids.json");
        const server=join(dir,"tree.mjs");
        writeFileSync(server, `import {spawn} from 'node:child_process';import {writeFileSync} from 'node:fs';const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});c.unref();writeFileSync(${JSON.stringify(pids)},JSON.stringify([process.pid,c.pid]));setInterval(()=>{},1000);`);
        const config={...smoke,startupTimeoutMs: failure === "startup" ? 300 : 20000,command:[process.execPath,server],cwd:dir,env:process.env,directory:join(dir,"attempt"),timeoutSeconds: failure === "timeout" ? .7 : 8};
        const wrapper=join(dir,"wrapper.mjs"), configFile=join(dir,"config.json"), receipt=join(dir,"receipt.json");
        writeFileSync(configFile,JSON.stringify(config));
        writeFileSync(wrapper, `import {measureHttp} from ${JSON.stringify(pathToFileURL(resolve("bench/regression/http.mjs")).href)};import {readFileSync,writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(receipt)},JSON.stringify(await measureHttp(JSON.parse(readFileSync(${JSON.stringify(configFile)},'utf8')))));`);
        const worker=spawn(process.execPath,[wrapper],{stdio:["ignore","pipe","pipe"],windowsHide:true});
        t.after(()=>{if(worker.exitCode===null) worker.kill("SIGKILL");});
        let stderr="";worker.stderr.on("data",x=>{stderr+=x;});
        const closed=new Promise<void>((done,reject)=>{worker.on("error",reject);worker.on("close",code=>code===0?done():reject(new Error(stderr)));});
        await until(()=>existsSync(pids));
        const ids=JSON.parse(readFileSync(pids,"utf8"));
        t.after(()=>{for(const pid of ids) if(alive(pid)) process.kill(pid,"SIGKILL");});
        if(failure==="interruption") worker.kill("SIGTERM");
        await closed;
        const result=JSON.parse(readFileSync(receipt,"utf8"));
        assert.equal(result.ok,false);
        assert.equal(result.cleanupComplete,true,JSON.stringify(result));
        if(failure==="timeout") assert.equal(result.timedOut,true);
        if(failure==="interruption") assert.ok(result.interrupted.length>0);
        for(const pid of ids) assert.equal(alive(pid),false,`leaked process ${pid}`);
    });
}
