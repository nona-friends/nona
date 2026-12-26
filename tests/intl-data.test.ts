import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { intlEnData as en } from "../src/runtime/data/intl-en-data.js";
import { intlRuData as ru } from "../src/runtime/data/intl-ru-data.js";
import { intlSharedData as shared } from "../src/runtime/data/intl-shared-data.js";

const { generateIntlTables } = await import(
    pathToFileURL(resolve("scripts/generate-intl.mjs")).href
);

test("CLDR regeneration is byte-identical to all committed modules", () => {
    const generated: Record<string, string> = generateIntlTables();
    assert.deepEqual(Object.keys(generated).sort(), [
        "intl-en-data.ts",
        "intl-ru-data.ts",
        "intl-shared-data.ts",
    ]);
    for (const [file, source] of Object.entries(generated)) {
        const committed = readFileSync(resolve("src/runtime/data", file));
        assert.ok(committed.equals(Buffer.from(source)), file);
    }
});

test("every CLDR input is checked before parsing, even for valid JSON", () => {
    const manifest = JSON.parse(
        readFileSync("scripts/cldr/sha256.json", "utf8"),
    );
    for (const path of Object.keys(manifest)) {
        assert.throws(
            () =>
                generateIntlTables((url: URL) => {
                    const bytes = readFileSync(url);
                    return url.pathname.endsWith("/" + path)
                        ? Buffer.concat([bytes, Buffer.from(" ")])
                        : bytes;
                }),
            (error: Error) => error.message.includes("SHA-256 for " + path),
        );
    }
});

// Fixed CLDR JSON 48.2.0 examples. The installed ICU may have other data.
test("English and Russian names retain dialects, short forms and script context", () => {
    assert.equal(en.language.ru, "Russian");
    assert.equal(ru.language.en, "английский");
    assert.equal(ru.language.ru, "русский");
    assert.equal(en.language["en-GB"], "British English");
    assert.equal(en.short.language["en-GB"], "UK English");
    assert.equal(ru.language["en-GB"], "британский английский");
    assert.equal(en.region.RU, "Russia");
    assert.equal(ru.region.US, "Соединенные Штаты");
    assert.equal(ru.short.region.US, "США");
    assert.equal(ru.region["419"], "Латинская Америка");
    assert.equal(en.script.Cyrl, "Cyrillic");
    assert.equal(ru.script.Cyrl, "кириллица");
    assert.equal(en.script.Hans, "Simplified");
    assert.equal(en.standaloneScript.Hans, "Simplified Han");
    assert.equal(en.currency.RUB, "Russian Ruble");
    assert.equal(ru.currency.RUB, "российский рубль");
    assert.equal(ru.currency.USD, "доллар США");
});

const tag = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-[0-9]{3})?$/;
const region = /^(?:[A-Z]{2}|[0-9]{3})$/;
const script = /^[A-Z][a-z]{3}$/;

test("name keys are well formed and currency coverage matches supportedValuesOf", () => {
    const prelude = readFileSync("src/lib/runtime/intl.js", "utf8");
    const codes = Array.from(
        prelude.matchAll(/^\s*"([A-Z]{3})\|/gm),
        (match) => match[1],
    ).sort();
    assert.equal(codes.length, 59);
    for (const data of [en, ru]) {
        assert.deepEqual(Object.keys(data.currency), codes);
        assert.equal(data.localePattern, "{0} ({1})");
        assert.equal(data.localeSeparator, "{0}, {1}");
        for (const [type, pattern] of Object.entries({
            language: tag,
            region,
            script,
            currency: /^[A-Z]{3}$/,
        }) as ["language" | "region" | "script" | "currency", RegExp][]) {
            const names: Record<string, string> = data[type];
            for (const [code, name] of Object.entries(names)) {
                assert.match(code, pattern);
                assert.ok(name.trim(), code);
            }
            if (type === "currency") continue;
            for (const [code, name] of Object.entries(data.short[type])) {
                assert.ok(Object.hasOwn(names, code), code);
                assert.notEqual(name, names[code]);
            }
        }
        for (const code of Object.keys(data.standaloneScript))
            assert.ok(Object.hasOwn(data.script, code));
    }
});

test("alias replacements are terminal and likely subtags retain exceptions", () => {
    assert.equal(shared.languageAlias.iw, "he");
    assert.equal(shared.languageAlias.sh, "sr-Latn");
    assert.equal(shared.scriptAlias.Qaai, "Zinh");
    assert.equal(shared.variantAlias.heploc, "alalc97");
    assert.equal(shared.regionAlias.UK, "GB");
    assert.match(shared.regionAlias.SU, /^RU .* UA /);
    for (const [key, value] of Object.entries(shared.languageAlias)) {
        assert.match(key, /^[a-z]{2,3}$/);
        assert.match(value, tag);
        assert.ok(!Object.hasOwn(shared.languageAlias, value.split("-")[0]!));
    }
    for (const [key, value] of Object.entries(shared.regionAlias)) {
        assert.match(key, region);
        for (const replacement of value.split(" ")) {
            assert.match(replacement, region);
            assert.ok(!Object.hasOwn(shared.regionAlias, replacement));
        }
    }
    const likely = shared.likelySubtags;
    assert.equal(likely.en, "en-Latn-US");
    assert.equal(likely.ru, "ru-Cyrl-RU");
    assert.equal(likely["und-Cyrl"], "ru-Cyrl-RU");
    assert.equal(likely["zh-TW"], "zh-Hant-TW");
    const upstream = JSON.parse(
        readFileSync(
            "scripts/cldr/48.2.0/cldr-core/supplemental/likelySubtags.json",
            "utf8",
        ),
    ).supplemental.likelySubtags;
    for (const key of Object.keys(upstream)) {
        if (
            key.includes("-") ||
            Object.hasOwn(en.language, key) ||
            Object.hasOwn(ru.language, key)
        )
            assert.ok(Object.hasOwn(likely, key), key);
    }
    for (const [key, value] of Object.entries(likely)) {
        assert.match(key, tag);
        assert.match(value, /^[a-z]{2,3}-[A-Z][a-z]{3}-(?:[A-Z]{2}|[0-9]{3})$/);
        assert.equal(value, upstream[key]);
        assert.ok(Object.hasOwn(likely, value.split("-")[0]!));
    }
});

test("territory and script metadata preserve world defaults and local overrides", () => {
    const weeks: Record<string, number[]> = shared.week;
    assert.deepEqual(weeks.US, [7, 6, 7]);
    assert.deepEqual(weeks.RU ?? weeks["001"], [1, 6, 7]);
    assert.deepEqual(weeks.AF, [6, 4, 5]);
    for (const [code, row] of Object.entries(weeks)) {
        assert.match(code, region);
        assert.equal(row.length, 3);
        assert.ok(
            row.every((day) => Number.isInteger(day) && day >= 1 && day <= 7),
        );
    }
    assert.equal(shared.hourCycle.US, "h12");
    assert.equal(shared.hourCycle.RU, "h23");
    assert.equal(shared.hourCycle["fr-CA"], "h23");
    assert.ok(shared.rtlScripts.includes("Arab"));
    assert.ok(shared.ltrScripts.includes("Cyrl"));
    assert.ok(shared.ltrScripts.includes("Latn"));
    for (const script of ["Brai", "Zinh", "Zyyy", "Zzzz"]) {
        assert.ok(!shared.rtlScripts.includes(script));
        assert.ok(!shared.ltrScripts.includes(script));
    }
});
