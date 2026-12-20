// #737. Keep this driver usable with the pre-specialization compiler too.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { cpus, release } from "node:os";
import { resolve } from "node:path";
import { compileToIR } from "../dist/src/compiler.js";
import { collectSourceUsage } from "../dist/src/frontend/lexer.js";
import { requestLink } from "../dist/src/link.js";
import { generate } from "../dist/src/backend/x64/codegen.js";
import { linkHost, hostTarget } from "../dist/tests/helpers/program.js";
import {
    reportObjectAllocations,
    allocationMarker,
} from "../dist/tests/helpers/object-allocation-counter.js";

export const modes = ["generic", "retained-template", "elided-template"];
export const digest = (data) => createHash("sha256").update(data).digest("hex");
const exe = process.platform === "win32" ? ".exe" : "";

// Eight input values cover each branch twice. Print the entire first period
// and consume every result, without making stdout grow with the timed loop.
function literal(name, expressions, setup = "") {
    const body = expressions
        .map(
            (fields, i) =>
                `if (x % ${expressions.length} === ${i}) return JSON.stringify({${fields}});`,
        )
        .join("\n");
    return {
        name,
        iterations: 200000,
        source: `
${setup}
function serialize(x) {
    ${body}
}
let total = 0;
const n = Number(process.env.JSON_ITERATIONS);
for (let i = 0; i < n; i++) {
    const text = serialize(i % 8);
    if (i < 8) console.log(text);
    total += text.length;
}
console.log(total);
`,
    };
}

// Same body and loopback client in both variants. Only the direct syntax
// should go through endJsonCall (#155).
function rest(direct) {
    const record = {
        id: 42,
        name: "Ada é",
        email: "ada@example.com",
        active: true,
    };
    const payload = JSON.stringify(record);
    const call = `JSON.stringify(${payload})`;
    return {
        name: direct ? "http-utf8" : "http-string",
        iterations: 500,
        source: `
import http from "node:http";
const n = Number(process.env.JSON_ITERATIONS);
const server = http.createServer((req,res)=>{
    res.setHeader("Content-Type","application/json");
    ${direct ? `res.end(${call});` : `const text = ${call}; res.end(text);`}
});
server.listen(0,"127.0.0.1",async ()=>{
    const port = server.address().port;
    for (let i=0; i<n; i++) {
        await new Promise(resolve=>http.get({host:"127.0.0.1",port,path:"/json"},res=>{
            const chunks=[];
            res.on("data",chunk=>chunks.push(chunk));
            res.on("end",()=>{
                const bytes=Buffer.concat(chunks);
                if (res.statusCode!==200 || bytes.length!==${Buffer.byteLength(payload)} || bytes.toString()!==${JSON.stringify(payload)}) throw Error("wrong response");
                if(i===0) console.log(bytes.toString("hex"));
                resolve();
            });
        }));
    }
    server.close(()=>console.log(n));
});
`,
    };
}

export function fixtures() {
    const fields = (width, prefix = "") =>
        Array.from(
            { length: width },
            (_, i) => prefix + String.fromCharCode(97 + i) + ":x",
        ).join(",");
    return [
        ...[1, 4, 8, 16, 17].map((width) =>
            literal("width-" + width, [fields(width)]),
        ),
        literal("reused", Array(4).fill(fields(4, "a"))),
        literal(
            "unique",
            ["a", "b", "c", "d"].map((p) => fields(4, p)),
        ),
        literal("escaped-omitted", [
            `first:undefined, ${JSON.stringify('a"\\\n')}:x, skip:undefined, active:x<4, name:"Ada", last:undefined`,
        ]),
        literal(
            "guard-miss",
            ["id:x, active:true"],
            'const original=JSON.stringify; JSON.stringify=function(v){return "miss:"+original(v)};',
        ),
        rest(false),
        rest(true),
    ];
}

export function inventory(ir, program) {
    const fragments = new Map(program.fragments.map((f) => [f.name, f]));
    const tables = program.fragments.filter((f) =>
        f.name.startsWith("json.template."),
    );
    const records = new Set(
        tables.flatMap((t) => t.fixups.map((f) => f.target)),
    );
    const size = (name) => fragments.get(name).bytes.length;
    const plan = ir.jsonSpecialization;
    const sites = plan?.sites ?? 0;
    const layouts = plan?.templates ?? [];
    assert.equal(tables.length, layouts.length);
    const helperBytes = fragments.get("rt.jsonTemplate")?.bytes.length ?? 0;
    assert.equal(helperBytes > 0, sites > 0);
    const ops = ir.functions.flatMap((fn) =>
        fn.blocks.flatMap((b) => b.operations),
    );
    return {
        accepted: sites,
        rejected: (plan?.candidates ?? 0) - sites,
        elided: ops.filter((op) => op.jsonMaterialize).length,
        direct: ops.filter((op) => op.target === "rt.prelude.endJson").length,
        uniqueTemplates: layouts.length,
        layouts,
        codeBytes: ir.functions.reduce((sum, fn) => sum + size(fn.id), 0),
        helperBytes,
        templateBytes:
            tables.reduce((sum, t) => sum + t.bytes.length, 0) +
            [...records].reduce((sum, name) => sum + size(name), 0),
        estimatedBytes: plan?.estimatedBytes ?? 0,
        estimatedInstructions: plan?.estimatedInstructions ?? 0,
    };
}

function build(source, file, jsonMode, count = false) {
    const start = performance.now();
    const { result: ir, usage } = collectSourceUsage(() =>
        compileToIR(source, file, undefined, hostTarget, {
            inline: true,
            jsonMode,
        }),
    );
    const program = generate(ir, {
        link: requestLink(usage, []),
        sourceName: file,
    });
    if (count) reportObjectAllocations(program);
    const image = linkHost(program);
    const compileMs = performance.now() - start;
    return { image, compileMs, ir, program };
}

function run(command, args, iterations) {
    const start = performance.now();
    const { stdout, stderr, status, error } = spawnSync(command, args, {
        env: { ...process.env, JSON_ITERATIONS: String(iterations) },
        encoding: "utf8",
        timeout: 120000,
        windowsHide: true,
    });
    const elapsedMs = performance.now() - start;
    if (error) throw error;
    assert.equal(status, 0, stderr);
    return { stdout, stderr, elapsedMs };
}

export function allocations(stderr) {
    const matches = [
        ...stderr.matchAll(new RegExp(allocationMarker + "(\\d+)", "g")),
    ];
    assert.equal(matches.length, 1, stderr);
    const n = Number(matches[0][1]);
    assert.ok(Number.isSafeInteger(n) && n > 0);
    return n;
}

export function measure({ source, name, iterations }, dir, variants, repeats) {
    const file = resolve(dir, name + ".mjs");
    writeFileSync(file, source);
    const expected = run(process.execPath, [file], iterations).stdout;
    assert.ok(expected.trim());
    const rows = [];
    for (const mode of variants) {
        const binary = resolve(dir, name + "-" + mode + exe);
        const emit = (count) => {
            const { ir, program, image } = build(source, file, mode, count);
            writeFileSync(binary, image, { mode: 0o755 });
            return count
                ? {}
                : { ...inventory(ir, program), binaryBytes: image.length };
        };
        emit(true);
        const counted = run(binary, [], iterations);
        assert.equal(counted.stdout, expected);
        const stats = emit(false);
        const warm = run(binary, [], iterations);
        assert.equal(warm.stdout, expected);
        assert.ok(!warm.stderr.includes(allocationMarker));
        rows.push({
            name,
            mode,
            iterations,
            input: digest(source),
            expected,
            ...stats,
            allocations: allocations(counted.stderr),
            countLog: counted.stderr,
            samples: [],
        });
    }
    // All images have passed the Node oracle. Rotate the starting mode.
    for (let round = 0; round < repeats; round++) {
        for (let i = 0; i < rows.length; i++) {
            const row = rows[(round + i) % rows.length];
            const binary = resolve(dir, name + "-" + row.mode + exe);
            const { elapsedMs, stdout } = run(binary, [], iterations);
            assert.equal(stdout, expected);
            const { compileMs, image } = build(source, file, row.mode);
            assert.equal(image.length, row.binaryBytes);
            row.samples.push({
                round,
                compileMs,
                elapsedMs,
                output: digest(stdout),
            });
            writeFileSync(
                resolve(dir, name + ".json"),
                JSON.stringify(rows, null, 2),
            );
        }
    }
    for (const row of rows)
        unlinkSync(resolve(dir, name + "-" + row.mode + exe));
    return rows;
}

// Compile only the application functions for the local cost probe. Discard
// this unlinked program; all executable samples use the real linked prelude.
function sizes() {
    const rows = [];
    for (const { source, name } of fixtures().filter(
        (f) => !f.name.startsWith("http-"),
    )) {
        for (const jsonMode of modes) {
            const ir = compileToIR(source, "/app.mjs", undefined, hostTarget, {
                inline: true,
                jsonMode,
            });
            const program = generate(
                { ...ir, runtimePrelude: false },
                { listing: true },
            );
            const { accepted, codeBytes, helperBytes, templateBytes } =
                inventory(ir, program);
            const ids = new Set(ir.functions.map((fn) => fn.id));
            const listingEntries = program.fragments.reduce(
                (sum, f) => sum + (ids.has(f.name) ? f.listing.length : 0),
                0,
            );
            rows.push({
                name,
                jsonMode,
                accepted,
                codeBytes,
                listingEntries,
                helperBytes,
                templateBytes,
            });
        }
    }
    console.table(rows);
}

if (import.meta.main && process.argv[2] === "--sizes") {
    assert.equal(process.arch, "x64");
    sizes();
} else if (import.meta.main) {
    assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
    const [stage, path, revision] = process.argv.slice(2);
    assert.ok(stage === "before" || stage === "after");
    assert.equal(
        execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
        revision,
    );
    const dir = resolve(path);
    mkdirSync(dir);
    const metadata = {
        revision,
        hostTarget,
        node: process.version,
        cpu: cpus()[0].model,
        release: release(),
        date: new Date().toISOString(),
    };
    writeFileSync(
        resolve(dir, "environment.json"),
        JSON.stringify(metadata, null, 2),
    );
    for (const fixture of fixtures()) {
        console.log(stage, fixture.name);
        measure(fixture, dir, stage === "before" ? ["generic"] : modes, 9);
    }
}
