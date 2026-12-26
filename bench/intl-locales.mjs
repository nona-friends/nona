// Run after npm run build. Keep the program identical: measure startup,
// including prelude initialization, without triggering lazy name lookups.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
    buildNona,
    exe,
    machine,
    measure,
    root,
    target,
} from "./lib/measure.mjs";
import { readPe } from "../dist/tests/helpers/pe-reader.js";

assert.ok(
    ["linux", "win32"].includes(process.platform) && process.arch === "x64",
);
const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const report = {
    date: new Date().toISOString(),
    commit: git("rev-parse", "HEAD"),
    machine: machine(),
    node: process.version,
    target,
    repetitions: 21,
    results: [],
};
const variants = [
    ["no Intl", []],
    ["default Intl", ["--link", "intl"]],
    ["en", ["--link", "intl", "--intl-locales=en"]],
    ["en,ru", ["--link", "intl", "--intl-locales=en,ru"]],
];
const work = join(root, "work");
mkdirSync(work, { recursive: true });
const dir = mkdtempSync(join(work, "intl-cost-"));
const source = join(dir, "startup.js");
const binaries = [];
function dependencies(binary, image) {
    if (process.platform === "win32")
        return [
            ...new Set(
                readPe(image)
                    .imports()
                    .map((entry) => entry.split("!")[0]),
            ),
        ].sort();
    const elf = execFileSync("readelf", ["-lW", "-d", binary], {
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C" },
    });
    assert.doesNotMatch(elf, /\b(?:INTERP|NEEDED)\b/);
    return [];
}
function sample(binary) {
    const r = measure(binary, []);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.stdout.trim(), "ready");
    if (process.platform === "linux")
        assert.ok(Number.isFinite(r.rss), "Install GNU time at /usr/bin/time");
    return { startupMs: +(1000 * r.wall).toFixed(1), peakRssMiB: r.rss };
}
function median(values) {
    return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
}
try {
    writeFileSync(source, 'console.log("ready");\n');
    for (const [name, extra] of variants) {
        const binary = join(dir, "case" + binaries.length + exe);
        const build = buildNona(source, binary, { extra });
        assert.ok(build.ok, build.error);
        const image = readFileSync(binary);
        for (const [marker, present] of [
            ["likelySubtags", name.includes("en")],
            ["United Arab Emirates Dirham", name.includes("en")],
            ["дирхам ОАЭ", name.includes("ru")],
        ])
            assert.equal(
                image.includes(Buffer.from(marker, "utf16le")),
                present,
                name + " " + marker,
            );
        const libraries = dependencies(binary, image);
        if (report.results.length)
            assert.deepEqual(libraries, report.results[0].libraries);
        binaries.push(binary);
        report.results.push({
            name,
            extra,
            bytes: build.bytes,
            libraries,
            samples: [],
        });
        sample(binary); // Discard one warm-up per image.
    }
    // Rotate the first variant to distribute host drift across the cases.
    for (let round = 0; round < report.repetitions; round++) {
        for (let offset = 0; offset < binaries.length; offset++) {
            const i = (round + offset) % binaries.length;
            report.results[i].samples.push(sample(binaries[i]));
        }
    }
    for (const result of report.results) {
        result.medianStartupMs = median(result.samples.map((s) => s.startupMs));
        result.medianPeakRssMiB = median(
            result.samples.map((s) => s.peakRssMiB),
        );
    }
    console.log(JSON.stringify(report, null, 2));
} finally {
    rmSync(dir, { recursive: true, force: true });
}
