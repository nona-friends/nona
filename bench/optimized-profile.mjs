// Hosted-only paired timing of the original real-world workloads (#743).
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
    existsSync,
    unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    compile,
    compileModuleToIR,
    loweringOptions,
    modulePath,
} from "../dist/src/compiler.js";
import { readProfile } from "../dist/src/profile-reader.js";
import {
    workloads,
    repetitions,
    settings,
    hash,
    json,
    order,
    profileName,
    inputReceipt,
    semanticResult,
    hostReceipt,
    sourceLabels,
} from "../scripts/verify-optimized-profile.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cwd = join(root, "bench/real");
const target = `${process.platform}-x64`;
const output = join(root, "bench/results/optimized-profile");
const scratch = join(root, "work/optimized-profile/measurements");
const env = Object.fromEntries(
    Object.entries(process.env).filter(
        ([key]) =>
            !/^(NONA_|NODE_OPTIONS$|NODE_V8_COVERAGE$|SCALE$)/i.test(key),
    ),
);
Object.assign(env, { NONA_CACHE: "0", SCALE: String(settings.scale) });

function plan(name) {
    const file = `${name}.mjs`,
        source = readFileSync(file, "utf8");
    const plain = compileModuleToIR(
        source,
        file,
        undefined,
        "",
        target,
        loweringOptions({}),
    );
    const ir = compileModuleToIR(
        source,
        file,
        undefined,
        "",
        target,
        loweringOptions({ profile: { directory: "." } }),
    );
    const map = ir.profile;
    assert.ok(map);
    // Same comparison as profile-sites.test.ts, on the complete workload graph.
    delete ir.profile;
    for (const fn of ir.functions) {
        delete fn.profileEntry;
        for (const block of fn.blocks) {
            delete block.profileLoop;
            delete block.terminator.profileEdges;
            delete block.profileCallbacks;
            if (block.terminator.kind === "branch")
                delete block.terminator.profileGuard;
            for (const op of block.operations)
                if ("profile" in op) delete op.profile;
        }
    }
    assert.deepEqual(ir, plain, "Profile changed optimized workload IR");
    const known = sourceLabels(name);
    const sources = map.digests.map(
        (_, i) => known.find((f) => modulePath(f) === ir.scripts[i]) ?? null,
    );
    // The final ID also depends on the native target table. Plan it in
    // this untimed process, independently of the measured CLI builds.
    const result = compile(source, {
        fileName: file,
        module: true,
        target,
        profile: { directory: "." },
    });
    assert.ok(result.ok && result.profileBuildId);
    console.log(
        json({
            buildId: result.profileBuildId,
            digests: map.digests,
            sources,
            ordinaryIR: hash(json(plain)),
            profiledIR: hash(json(ir)),
        }),
    );
}

function child(command, args, timeout = 630000) {
    const result = spawnSync(command, args, {
        cwd,
        env,
        timeout,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
    });
    if (result.error || result.status !== 0)
        throw new Error(
            `Child failed (${result.status}): ${result.error?.message ?? result.stderr}`,
        );
    return result.stdout;
}
function measure(command, args) {
    const { stdout, stderr, ...measurement } = JSON.parse(
        child("python", [
            join(root, "bench/lib/profile-measure.py"),
            command,
            ...args,
        ]),
    );
    assert.equal(measurement.status, 0, stderr || stdout);
    assert.ok(measurement.wallMs > 0 && measurement.peakRssBytes > 0);
    return { measurement, stdout, stderr };
}
function run(name, command, args) {
    const { measurement, stdout, stderr } = measure(command, args);
    assert.equal(stderr, "", `${name}: unexpected runtime stderr`);
    const result = JSON.parse(stdout);
    semanticResult(name, result);
    return { ...measurement, output: result };
}
function paired(name, expected, i) {
    const directory = join(scratch, `${name}-${i}`);
    const profiles = join(directory, "profiles");
    mkdirSync(profiles, { recursive: true });
    const file = `${name}.mjs`;
    const sample = {
        iteration: i,
        order: order(i),
        node: run(name, process.execPath, [file]),
    };
    for (const mode of sample.order) {
        const profiled = mode === "profiled";
        const binary = join(
            directory,
            `${mode}${process.platform === "win32" ? ".exe" : ""}`,
        );
        assert.deepEqual(readdirSync(profiles), []);
        const { measurement } = measure(process.execPath, [
            join(root, "dist/cli.js"),
            "build",
            file,
            "-o",
            binary,
            "--module",
            "--target",
            target,
            ...(profiled ? ["--profile", profiles] : []),
        ]);
        const image = readFileSync(binary);
        const header = image.indexOf("NONAPRF1");
        const profileBuildId =
            header < 0
                ? null
                : JSON.parse(
                      image.toString(
                          "utf8",
                          header + 16,
                          header + 16 + image.readUInt32LE(header + 8),
                      ),
                  ).buildId;
        const build = {
            ...measurement,
            bytes: image.length,
            sha256: hash(image),
            profilePayload: header >= 0,
            profileBuildId,
            inputSha256: hash(readFileSync(join(cwd, file))),
        };
        assert.equal(build.profilePayload, profiled);
        if (profiled)
            assert.ok(
                profileBuildId === expected.buildId,
                "Executable lacks the independently planned build ID",
            );
        const result = run(name, binary, []);
        assert.equal(
            result.output.check,
            sample.node.output.check,
            `${name}: checksum differs from Node.js`,
        );
        const files = readdirSync(profiles);
        result.profileFiles = files.length;
        assert.equal(files.length, profiled ? 1 : 0);
        if (profiled) {
            assert.match(files[0], /^profile-\d+-\d+\.bin$/);
            const path = join(profiles, files[0]);
            // Validate before retaining a binary artifact; the reader whitelists
            // the map fields and validates every counter, including loss.
            const snapshot = readProfile(path, expected.buildId);
            assert.equal(snapshot.map.target, target);
            const bytes = readFileSync(path);
            result.profileSha256 = hash(bytes);
            writeFileSync(join(output, profileName(name, i)), bytes);
            // Outside the timed region, leave the directory empty for the next run.
            // Each pair has its own directory compiled into the image.
            unlinkSync(path);
        }
        sample[mode] = { build, run: result };
    }
    return sample;
}

function main() {
    const host = hostReceipt();
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    assert.equal(host.environment, "github-hosted");
    assert.equal(host.arch, "x64");
    assert.ok(["linux", "win32"].includes(host.platform));
    assert.match(host.source, /^[a-f0-9]{40}$/);
    assert.equal(
        execFileSync("git", ["rev-parse", "HEAD"], {
            cwd: root,
            encoding: "utf8",
        }).trim(),
        host.source,
    );
    assert.equal(host.node, "v26.9.0");
    assert.ok(
        !existsSync(output) && !existsSync(scratch),
        "Use fresh measurement directories",
    );
    mkdirSync(output, { recursive: true });
    const evidence = { version: 1, host, settings, workloads: {} };
    const save = () =>
        writeFileSync(join(output, "raw.json"), json(evidence) + "\n");
    for (const name of Object.keys(workloads)) {
        const input = inputReceipt(name, cwd);
        const expected = JSON.parse(
            child(process.execPath, [
                fileURLToPath(import.meta.url),
                "--plan",
                name,
            ]),
        );
        const workload = { input, plan: expected, samples: [] };
        evidence.workloads[name] = workload;
        for (let i = 0; i < repetitions; i++) {
            console.log(`${name}: pair ${i + 1}/${repetitions}`);
            workload.samples.push(paired(name, expected, i));
            save();
        }
        assert.deepEqual(
            inputReceipt(name, cwd),
            input,
            "Inputs changed during measurement",
        );
    }
}

if (process.argv[2] === "--plan") plan(process.argv[3]);
else main();
