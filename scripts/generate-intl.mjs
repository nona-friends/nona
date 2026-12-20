import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import checksums from "./cldr/sha256.json" with { type: "json" };

const version = "48.2.0";
const input = new URL(`./cldr/${version}/`, import.meta.url);

// Verify the upstream bytes before decoding. Neither generation nor the
// committed modules consult the host's Intl implementation.
function loadInputs(read) {
    const files = {};
    for (const [path, expected] of Object.entries(checksums)) {
        const bytes = read(new URL(path, input));
        const actual = createHash("sha256").update(bytes).digest("hex");
        if (actual !== expected)
            throw new Error(`Unexpected CLDR SHA-256 for ${path}: ${actual}`);
        files[path] = JSON.parse(bytes);
    }
    return files;
}

// supportedValuesOf("currency") collects the first field of every row.
// Parse the literal without evaluating the prelude. Fail on a format change
// rather than silently deriving a partial list.
function currencyCodes() {
    const prelude = readFileSync(
        new URL("../src/lib/runtime/intl.js", import.meta.url),
        "utf8",
    );
    const rows = /var currencyRows = (\[[^;]*\]);/.exec(prelude);
    if (!rows) throw new Error("Missing Intl currencyRows");
    const codes = JSON.parse(rows[1].replace(/,\s*\]$/, "]")).map(
        (row) => row.split("|")[0],
    );
    if (
        !codes.length ||
        codes.some((code) => !/^[A-Z]{3}$/.test(code)) ||
        new Set(codes).size !== codes.length
    )
        throw new Error("Invalid Intl currencyRows");
    return codes.sort();
}

function displayNames(files, locale, codes) {
    const names = (key) =>
        files[`cldr-localenames-full/main/${locale}/${key}.json`].main[locale]
            .localeDisplayNames;
    const { localePattern, localeSeparator } =
        names("localeDisplayNames").localeDisplayPattern;
    const data = {
        localePattern,
        localeSeparator,
        short: {},
        standaloneScript: {},
    };
    for (const [type, key] of Object.entries({
        language: "languages",
        script: "scripts",
        region: "territories",
    })) {
        const table = names(key)[key];
        data[type] = {};
        data.short[type] = {};
        for (const code of Object.keys(table).sort()) {
            if (code.includes("-alt-") || code.includes("-menu-")) continue;
            data[type][code] = table[code];
            const short = table[code + "-alt-short"];
            if (short && short !== table[code]) data.short[type][code] = short;
            const standalone = table[code + "-alt-stand-alone"];
            if (type === "script" && standalone)
                data.standaloneScript[code] = standalone;
        }
    }
    const currencies =
        files[`cldr-numbers-full/main/${locale}/currencies.json`].main[locale]
            .numbers.currencies;
    data.currency = {};
    for (const code of codes) {
        const name = currencies[code]?.displayName;
        if (!name)
            throw new Error(`Missing CLDR currency name: ${locale}/${code}`);
        data.currency[code] = name;
    }
    return data;
}

function aliases(table, pattern) {
    return Object.fromEntries(
        Object.keys(table)
            .sort()
            .filter((key) => pattern.test(key))
            .map((key) => [key, table[key]._replacement]),
    );
}

// Keep the world default and only differing territory records. ECMA-402
// edition 13 reports firstDay and weekend, with Monday numbered 1.
function weeks({ firstDay, weekendStart, weekendEnd }) {
    const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    const day = (field, region) =>
        days.indexOf(field[region] ?? field["001"]) + 1;
    const row = (region) => [
        day(firstDay, region),
        day(weekendStart, region),
        day(weekendEnd, region),
    ];
    const world = row("001");
    const result = { "001": world };
    const regions = new Set([
        ...Object.keys(firstDay),
        ...Object.keys(weekendStart),
        ...Object.keys(weekendEnd),
    ]);
    for (const region of [...regions].sort()) {
        if (!/^[A-Z]{2}$/.test(region)) continue;
        const value = row(region);
        if (value.some((n, i) => n !== world[i])) result[region] = value;
    }
    return result;
}

function sharedData(files, locales) {
    const supplemental = (key) =>
        files[`cldr-core/supplemental/${key}.json`].supplemental;
    const { alias } = supplemental("aliases").metadata;
    const languageAlias = aliases(alias.languageAlias, /^[a-z]{2,3}$/);
    const { likelySubtags } = supplemental("likelySubtags");
    // Most of CLDR's 7,000+ bare language mappings have no display name
    // in either locale. Keep named languages, alias targets, and every
    // script/region exception (including und) with its base language.
    const languages = new Set(["und"]);
    for (const locale of locales)
        for (const tag of Object.keys(locale.language))
            languages.add(tag.split("-")[0]);
    for (const tag of Object.values(languageAlias))
        languages.add(tag.split("-")[0]);
    for (const [key, value] of Object.entries(likelySubtags)) {
        if (!key.includes("-")) continue;
        languages.add(key.split("-")[0]);
        languages.add(value.split("-")[0]);
    }
    const likely = {};
    for (const tag of Object.keys(likelySubtags).sort())
        if (languages.has(tag.split("-")[0])) likely[tag] = likelySubtags[tag];

    const { scriptMetadata } = files["cldr-core/scriptMetadata.json"];
    // Keep only known directions. UNKNOWN and unlisted scripts match neither.
    const scripts = (rtl) =>
        Object.keys(scriptMetadata)
            .filter((key) => scriptMetadata[key].rtl === rtl)
            .sort();
    const { timeData } = supplemental("timeData");
    const hourCycle = {};
    for (const key of Object.keys(timeData).sort()) {
        const preferred = timeData[key]._preferred;
        if (preferred !== "h" && preferred !== "H")
            throw new Error(`Unknown hour cycle: ${preferred}`);
        hourCycle[key] = preferred === "h" ? "h12" : "h23";
    }
    return {
        languageAlias,
        scriptAlias: aliases(alias.scriptAlias, /^[A-Z][a-z]{3}$/),
        regionAlias: aliases(alias.territoryAlias, /^(?:[A-Z]{2}|[0-9]{3})$/),
        variantAlias: aliases(alias.variantAlias, /^[a-z0-9]{5,8}$/),
        likelySubtags: likely,
        rtlScripts: scripts("YES"),
        ltrScripts: scripts("NO"),
        week: weeks(supplemental("weekData").weekData),
        hourCycle,
    };
}

export function generateIntlTables(read = readFileSync) {
    const files = loadInputs(read);
    const codes = currencyCodes();
    const en = displayNames(files, "en", codes);
    const ru = displayNames(files, "ru", codes);
    const sources = {};
    for (const [name, data] of Object.entries({
        en,
        ru,
        shared: sharedData(files, [en, ru]),
    })) {
        const suffix = name[0].toUpperCase() + name.slice(1);
        const fields = Object.entries(data).map(
            ([key, value]) => `    ${key}: ${JSON.stringify(value)},\n`,
        );
        sources[`intl-${name}-data.ts`] =
            `// Generated by scripts/generate-intl.mjs from CLDR JSON ${version}. Do not edit.\n` +
            "// Unicode-3.0. See THIRD_PARTY_NOTICES.md.\n" +
            `export const intl${suffix}Data = {\n${fields.join("")}};\n`;
    }
    return sources;
}

if (import.meta.main) {
    for (const [file, source] of Object.entries(generateIntlTables())) {
        writeFileSync(
            new URL("../src/runtime/data/" + file, import.meta.url),
            source,
        );
        console.log(`Generated ${file} (${Buffer.byteLength(source)} bytes)`);
    }
}
