import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    baseImages,
    type BaseImageCache,
} from "../src/backend/x64/base-image.js";
import { fileBaseImageCache } from "../src/cache.js";
import { compile, type CompileOptions } from "../src/compiler.js";
import { intlEnData } from "../src/runtime/data/intl-en-data.js";
import { intlRuData } from "../src/runtime/data/intl-ru-data.js";
import { intlSharedData } from "../src/runtime/data/intl-shared-data.js";

const options = {
    fileName: "/app.js",
    target: "win32-x64",
    reportLink: true,
} as const;
const source = 'console.log(new Intl.NumberFormat("en").format(1234));';

// Inspect the linked executable, including a distinctive fragment of each
// table so a partial leak also fails the negative checks.
function build(
    program: string,
    extra: Partial<CompileOptions>,
    expected: string,
) {
    const result = compile(program, { ...options, ...extra });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const image = Buffer.from(
        result.image.buffer,
        result.image.byteOffset,
        result.image.byteLength,
    );
    for (const [name, table, marker, present] of [
        ["shared", intlSharedData, "likelySubtags", !!expected],
        [
            "en",
            intlEnData,
            "United Arab Emirates Dirham",
            expected.includes("en"),
        ],
        ["ru", intlRuData, "дирхам ОАЭ", expected.includes("ru")],
    ] as const) {
        for (const text of [marker, JSON.stringify(table)])
            assert.equal(
                image.includes(Buffer.from(text, "utf16le")),
                present,
                name + " in " + expected,
            );
    }
    const intl = result.linked?.find(({ part }) => part === "intl");
    if (expected)
        assert.ok(
            intl?.reason.endsWith(`(--intl-locales=${expected})`),
            intl?.reason ?? "missing intl",
        );
    else assert.doesNotMatch(intl?.reason ?? "", /--intl-locales/);
    return {
        reason: intl?.reason,
        digest: createHash("sha256").update(image).digest("hex"),
    };
}

test("invalid locale selections are option errors even without Intl or with fullRuntime", () => {
    for (const intlLocales of [
        [],
        [""],
        ["en", " "],
        ["en-US"],
        ["en", "fr"],
    ]) {
        for (const fullRuntime of [false, true]) {
            const result = compile("", {
                ...options,
                intlLocales,
                fullRuntime,
            });
            assert.ok(!result.ok);
            assert.equal(result.diagnostics[0]?.code, "E_OPTION");
            assert.match(result.diagnostics[0]!.message, /--intl-locales/);
        }
    }
});

test("locale data and Intl prelude selection are independent", () => {
    const intlLocales = ["en", "ru"];
    const plain = build("", {}, "");
    assert.equal(plain.reason, undefined);
    assert.deepEqual(build("", { intlLocales }, ""), plain);
    assert.match(
        build("Object.getOwnPropertyNames({})", {}, "").reason!,
        /getOwnPropertyNames/,
    );
    for (const forced of [{ link: ["intl"] }, { fullRuntime: true }]) {
        const reason = forced.link ? "requested with --link" : "--full-runtime";
        assert.equal(build("", forced, "").reason, reason);
        assert.equal(
            build("", { ...forced, intlLocales: ["en"] }, "en").reason,
            reason + " (--intl-locales=en)",
        );
    }
});

test("alternating Intl builds isolate sources, lowered preludes and memory and disk images", () => {
    const directory = mkdtempSync(join(tmpdir(), "nona-intl-"));
    try {
        const disk = fileBaseImageCache(directory);
        let reads = 0,
            hits = 0;
        const baseCache: BaseImageCache = {
            get(key) {
                reads++;
                const image = disk.get(key);
                if (image) hits++;
                return image;
            },
            set: disk.set,
        };
        const compileSet = (
            intlLocales: string[] | undefined,
            expected: string,
        ) => build(source, { intlLocales, baseCache }, expected);
        const plain = compileSet(undefined, "");
        const both = compileSet([" RU ", "en", "EN"], "en,ru");
        const english = compileSet(["en"], "en");
        const russian = compileSet(["ru"], "ru");
        const repeat = () => {
            assert.deepEqual(compileSet(["EN"], "en"), english);
            assert.deepEqual(compileSet(undefined, ""), plain);
            assert.deepEqual(compileSet(["en", "ru"], "en,ru"), both);
            assert.deepEqual(compileSet(["ru"], "ru"), russian);
        };
        repeat();
        assert.deepEqual([reads, hits], [4, 0]);
        baseImages.clear();
        repeat();
        assert.deepEqual([reads, hits], [8, 4]);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
