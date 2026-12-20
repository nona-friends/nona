import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compile } from "../src/compiler.js";
import type { IntlLocale } from "../src/link.js";
import { intlEnData as en } from "../src/runtime/data/intl-en-data.js";
import { intlRuData as ru } from "../src/runtime/data/intl-ru-data.js";
import { requireHostTarget } from "../src/target.js";
import { runNative } from "./helpers/native.js";
import { runOracle } from "./helpers/oracle.js";

// Exercise the compiler's public locale selection with normal prelude linking.
function native(source: string, intlLocales?: IntlLocale[], gcStress = false) {
    const result = compile(source, {
        fileName: "picker.js",
        target: requireHostTarget(),
        intlLocales,
        gcStress,
    });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.diagnostics));
    const run = runNative(result.image, gcStress ? 180_000 : 60_000);
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr.toString());
    return run.stdout.toString();
}

test("DisplayNames is opt-in and the language picker uses only selected languages", () => {
    assert.equal(
        native("console.log(typeof Intl.DisplayNames)"),
        "undefined\n",
    );
    const source = readFileSync("examples/language-picker.js", "utf8");
    const english = `en
en-US English - United States
en-GB English - United Kingdom
ru-RU Russian - Russia
`;
    const russian = `ru
en-US английский - Соединенные Штаты
en-GB английский - Великобритания
ru-RU русский - Россия
`;
    assert.equal(native(source, ["en"]), english);
    assert.equal(native(source, ["ru"]), russian);
    assert.equal(native(source, ["ru", "en"]), english + russian);
});

test("DisplayNames negotiates canonical requests independently of other services", () => {
    const source = `
const D = Intl.DisplayNames;
const ru = new Intl.Locale("RU-ru-u-kn-true-x-ABC");
ru.toString = () => { throw Error(); };
const list = ["fr", ru, "ru-RU-u-kn-x-abc", "EN-us-u-nu-latn"];
for (const localeMatcher of ["lookup", "best fit"]) {
    const opts = {type:"language", localeMatcher};
    console.log(D.supportedLocalesOf(list, opts).join(), new D(list, opts).resolvedOptions().locale,
        new D("de", opts).resolvedOptions().locale, new D(undefined, opts).of("en"));
}
console.log(D.supportedLocalesOf(ru).length);
`;
    assert.equal(
        native(source, ["en"]),
        "en-US-u-nu-latn en en English\n".repeat(2) + "0\n",
    );
    assert.equal(
        native(source, ["ru"]),
        "ru-RU-u-kn-x-abc ru ru английский\n".repeat(2) + "1\n",
    );
    assert.equal(
        native(
            source +
                `
for (const F of [Intl.NumberFormat, Intl.DateTimeFormat, Intl.Collator, Intl.Segmenter, Intl.PluralRules]) {
    console.log(F.supportedLocalesOf(list).join(), new F(ru).resolvedOptions().locale);
}
console.log(new Intl.NumberFormat(list).resolvedOptions().locale,
    new Intl.Collator(["ru","en-u-kn"]).resolvedOptions().locale);
`,
            ["en", "ru"],
        ),
        "ru-RU-u-kn-x-abc,en-US-u-nu-latn ru en English\n".repeat(2) +
            "1\n" +
            "en-US-u-nu-latn en-US\n".repeat(4) +
            "en-US-u-nu-latn en\nen-US-u-nu-latn en-u-kn\n",
    );
});

test("DisplayNames resolves its locale despite inherited setters and read-only properties", () => {
    const source = `
let calls = 0;
for (const descriptor of [{set() { calls++; }}, {value: "ru", writable: false}]) {
    Object.defineProperty(Object.prototype, "locale", {...descriptor, configurable: true});
    const names = new Intl.DisplayNames("en", {type: "language"});
    console.log(names.resolvedOptions().locale, names.of("ru"), calls);
    delete Object.prototype.locale;
}
`;
    assert.equal(native(source, ["en", "ru"]), runOracle(source).stdout);
});

test("DisplayNames uses CLDR 48.2 dialects, contextual scripts, widths and aliases", () => {
    const source = `
function names(type, locale = "en", style = "long", languageDisplay = "dialect") {
    return new Intl.DisplayNames(locale, {type, style, languageDisplay});
}
const en = names("language"), ru = names("language", "ru");
console.log(JSON.stringify(en.resolvedOptions()));
console.log(JSON.stringify(names("region", "ru", "short").resolvedOptions()));
console.log(en.of("EN-gb"), en.of("en-Latn-GB"), en.of("zh-hANS-cn"));
console.log(en.of("iw"), en.of("sh"), ru.of("en-GB"), ru.of("aeb"), en.of("aeb"));
const standard = names("language", "en", "long", "standard");
console.log(standard.of("en-GB"), standard.of("zh-Hans-CN"), names("script").of("hANS"));
console.log(names("region", "ru").of(419), names("script", "ru").of("CYRL"));
for (const style of ["short", "narrow"]) {
    const language = names("language", "en", style);
    console.log(language.of("en-GB"), language.of("ru"), names("region", "ru", style).of("us"),
        names("script", "en", style).of("cans"), names("currency", "ru", style).of("rUb"));
}
`;
    assert.equal(
        native(source, ["en", "ru"]),
        `{"locale":"en","style":"long","type":"language","fallback":"code","languageDisplay":"dialect"}
{"locale":"ru","style":"short","type":"region","fallback":"code"}
British English British English (Latin) Simplified Chinese (China)
Hebrew Serbian (Latin) британский английский aeb Tunisian Arabic
English (United Kingdom) Chinese (Simplified, China) Simplified Han
Латинская Америка кириллица
UK English Russian США UCAS российский рубль
UK English Russian США UCAS российский рубль
`,
    );
});

test("DisplayNames replaces only nested parentheses in language names", () => {
    const source = `
for (const locale of ["en", "ru"]) {
    const language = new Intl.DisplayNames(locale, {type: "language"});
    const region = new Intl.DisplayNames(locale, {type: "region"});
    console.log(region.of("MM"), language.of("en-MM"), language.of("en-Latn-MM"));
}`;
    assert.equal(
        native(source, ["en", "ru"]),
        `Myanmar (Burma) English (Myanmar [Burma]) English (Latin, Myanmar [Burma])
Мьянма (Бирма) английский (Мьянма [Бирма]) английский (латиница, Мьянма [Бирма])
`,
    );
});

test("DisplayNames distinguishes invalid codes from absent names and components", () => {
    const source = `
for (const [type, unknown, malformed] of [
    ["language", ["Qaa", "SH-xx", "en-Qaaa", "EN-variant-1ABC"], ["", "root", "en_US", "en-u-kn", "en-x-id", "en-fonipa-FONIPA"]],
    ["region", ["xx", "999"], ["USA", "42", "u1", "uK"]],
    ["script", ["QAaa"], ["Lat", "Abc1", "Kore"]],
    ["currency", ["xYz", "bdt"], ["EU", "USD ", "u$d", "uſd"]]
]) {
    const code = new Intl.DisplayNames("en", {type});
    const none = new Intl.DisplayNames("en", {type, fallback:"none"});
    for (const s of unknown) console.log(code.of(s), none.of(s));
    for (const s of malformed) {
        try { console.log("accepted", none.of(s)); }
        catch(e) { if (e.name !== "RangeError") console.log(s, e.name); }
    }
}
`;
    assert.equal(
        native(source, ["en"]),
        `qaa undefined
sr-Latn-XX undefined
en-Qaaa undefined
en-1abc-variant undefined
XX undefined
999 undefined
Qaaa undefined
XYZ undefined
BDT undefined
`,
    );
});

test("DisplayNames validates options in order and checks receivers before code coercion", () => {
    // Use canonical GB for the Node oracle. Node 22 returns "gb" unchanged
    // for lowercase input, tested separately against the edition 13 rules.
    const source = `
const D = Intl.DisplayNames, proto = D.prototype;
class Sub extends D {}
const log = [], opts = {};
for (const key of ["type","localeMatcher","style","fallback","languageDisplay"])
    Object.defineProperty(opts, key, {get(){ log.push(key); return key === "type" ? "region" : undefined; }});
const sub = new Sub([{toString(){ log.push("locale"); return "en"; }}], opts);
console.log(log.join(), sub instanceof Sub, sub instanceof D, Object.prototype.toString.call(sub));
console.log(D.length, D.name, proto.constructor === D, Object.keys(sub).length);
for (const fn of [proto.of, proto.resolvedOptions, D.supportedLocalesOf])
    console.log(fn.name, fn.length, "prototype" in fn);
sub.resolvedOptions().type = "language";
console.log(sub.of({toString(){return "GB";}}), sub.resolvedOptions().type);
function check(fn) {
    try { fn(); console.log("accepted"); } catch (e) { console.log(e.name); }
}
check(() => D("en", opts));
check(() => new D("en"));
check(() => new D("bad_tag", null));
check(() => new D("en", null));
check(() => new D("en", {get fallback(){throw Error()}}));
check(() => new D("en", {style:"bad",get type(){throw Error()}}));
for (const bad of [{type:"other"},{type:Symbol()},{localeMatcher:"other"},{fallback:"other"},{languageDisplay:"other"}])
    check(() => new D("en", {type:"region", ...bad}));
check(() => D.supportedLocalesOf("en", {localeMatcher:"other"}));
check(() => D.supportedLocalesOf([1]));
check(() => proto.of.call(Object.create(proto), {toString(){throw Error()}}));
check(() => proto.resolvedOptions.call(sub.resolvedOptions()));
check(() => sub.of(Symbol()));
`;
    assert.equal(native(source, ["en"]), runOracle(source).stdout);
    assert.equal(
        native(
            `
for (const type of ["calendar","dateTimeField"]) {
    try { new Intl.DisplayNames("en", {type}); } catch(e) { console.log(e.name); }
}`,
            ["en"],
        ),
        "RangeError\nRangeError\n",
    );
});

test("native names and likely subtags match the upstream CLDR 48.2.0 fixtures", () => {
    // Compare directly to the inputs, independently of the generator and host ICU.
    const read = (path: string) =>
        JSON.parse(
            readFileSync("scripts/cldr/48.2.0/" + path + ".json", "utf8"),
        );
    const likely = read("cldr-core/supplemental/likelySubtags").supplemental
        .likelySubtags;
    const expected = ["en", "ru"].map((locale) => {
        const names = (key: string) =>
            read(`cldr-localenames-full/main/${locale}/${key}`).main[locale]
                .localeDisplayNames[key];
        return [
            likely[locale],
            names("languages")[locale === "en" ? "saz" : "en"],
            names("territories").GB,
            names("scripts").Cyrl,
            read(`cldr-numbers-full/main/${locale}/currencies`).main[locale]
                .numbers.currencies.RUB.displayName,
        ].join("|");
    });
    const source = `
for (const locale of ["en", "ru"]) {
    const name = (type, code) => new Intl.DisplayNames(locale, {type, fallback:"none"}).of(code);
    console.log([new Intl.Locale(locale).maximize().toString(),
        name("language", locale === "en" ? "saz" : "en"), name("region","GB"),
        name("script","Cyrl"), name("currency","RUB")].join("|"));
}`;
    assert.equal(native(source, ["en", "ru"]), expected.join("\n") + "\n");
});

test("DisplayNames covers every supported currency in both languages", () => {
    const source = `
const codes = Intl.supportedValuesOf("currency");
console.log(codes.join());
for (const locale of ["en", "ru"]) {
    const names = new Intl.DisplayNames(locale, {type:"currency", fallback:"none"});
    console.log(codes.map(c => names.of(c)).join("|"));
}`;
    assert.equal(
        native(source, ["en", "ru"]),
        [
            Object.keys(en.currency).join(),
            Object.values(en.currency).join("|"),
            Object.values(ru.currency).join("|"),
            "",
        ].join("\n"),
    );
});

test("DisplayNames keeps slots and name tables alive under GC stress", () => {
    assert.equal(
        native(
            `
const names = new Intl.DisplayNames("ru", {type:"region"});
console.log(names.of("us"), names.resolvedOptions().locale, names.of("gb"));`,
            ["en"],
            true,
        ),
        "United States en United Kingdom\n",
    );
});
