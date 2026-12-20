import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { fullRuntimeLink, type IntlLocale } from "../src/link.js";
import { intlSharedData as shared } from "../src/runtime/data/intl-shared-data.js";
import { intlPreludeSource } from "../src/runtime/intl-source.js";
import { runOnHost } from "./helpers/host.js";
import { runOracle } from "./helpers/oracle.js";

// Exercise the complete pinned tables in an isolated realm, keeping native
// tests small enough for GC stress. Node's ICU can have a different CLDR.
function localeConstructor(locales: IntlLocale[]): typeof Intl.Locale {
    return runInNewContext(
        "Function.prototype.__nonaMarkNativeInternal = function () {};\n" +
            intlPreludeSource(locales) +
            "\nIntl.Locale",
    );
}

test("Locale is opt-in and matches CLDR 48.2 aliases and likely subtags", () => {
    assert.equal(localeConstructor([]), undefined);
    const Locale = localeConstructor(["ru"]);
    for (const [from, to] of Object.entries(shared.languageAlias))
        assert.equal(String(new Locale(from)), to, from);
    for (const [from, to] of Object.entries(shared.regionAlias))
        assert.equal(new Locale("en-" + from).region, to.split(" ")[0], from);
    for (const [from, to] of Object.entries(shared.scriptAlias))
        assert.equal(new Locale("en-" + from).script, to, from);
    for (const [from, to] of Object.entries(shared.variantAlias))
        assert.equal(new Locale("en-" + from).baseName, "en-" + to, from);
    for (const [from, to] of Object.entries(shared.likelySubtags)) {
        // The table includes tl, which aliases to fil before maximization.
        const expected = String(new Locale(to));
        const maximal = new Locale(from).maximize();
        assert.equal(String(maximal), expected, from);
        assert.equal(String(maximal.minimize().maximize()), expected, from);
    }
});

function native(
    source: string,
    intlLocales: IntlLocale[] = ["en", "ru"],
    gcStress = false,
) {
    const run = runOnHost(source, {
        link: { ...fullRuntimeLink, intlLocales },
        gcStress,
    });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
}

for (const locales of [[], ["en", "ru"]] satisfies IntlLocale[][]) {
    test(`Locale parsing ignores inherited properties with ${locales.join() || "no"} locale data`, () => {
        const source = `
Object.defineProperty(Object.prototype, "keys", {value: 42});
console.log(Intl.getCanonicalLocales("en").join(), new Intl.NumberFormat("en").resolvedOptions().locale);
for (const key of ["attributes", "keywords", "extensions", "privateUse"]) {
    Object.defineProperty(Object.prototype, key, {set() { throw Error(key); }});
}
console.log(Intl.getCanonicalLocales("EN-u-attr-kn-true-a-bb-x-id").join());
`;
        assert.equal(native(source, locales), runOracle(source).stdout);
    });
}

test("Locale canonicalization, extension precedence and round trips agree with Node", () => {
    const source = `
for (const tag of ["RU-cyRL-ru", "iw", "sh", "sh-Cyrl-SU", "hy-SU", "cnr", "en-qaai-bu",
    "en-variant-heploc", "zh-hant-tw", "zz-GB", "sr-Latn-RS-variant-u-hc-h12-x-abc",
    "EN-U-zzz-aaa-KN-true-CA-gregory-ca-buddhist-A-bb-x-u-kn", "de-t-en-us-z0-bar-a0-foo"]) {
    const l = new Intl.Locale(tag);
    console.log(l.toString(), l.baseName, l.language, l.script, l.region,
        l.maximize().toString(), l.minimize().toString(), new Intl.Locale(l).toString(),
        Intl.getCanonicalLocales([tag, l, l.toString()]).join());
}
const x = new Intl.Locale("sh-UK-u-attr-ca-buddhist-hc-h12-kf-upper-kn-nu-latn-zz-abc-x-id", {
    language: "FR", region: "ca", calendar: "GREGORY", collation: "phonebk", hourCycle: "h23",
    caseFirst: "lower", numeric: false, numberingSystem: "arab"
});
console.log(x.toString(), x.calendar, x.collation, x.hourCycle, x.caseFirst, x.numeric, x.numberingSystem);
console.log(new Intl.Locale("en", {numeric: "false"}).toString());
`;
    assert.equal(native(source), runOracle(source).stdout);
});

// ECMA-402 edition 13 §15.5.2 returns the first subtag, including "und".
// Node 22.22.3 returns undefined for this language getter.
test("Locale keeps und as the language until maximization", () => {
    assert.equal(
        native(`
const l = new Intl.Locale("und-Cyrl");
console.log(l.toString(), l.baseName, l.language, l.script, l.region,
    l.maximize().toString(), l.minimize().toString(), new Intl.Locale(l).toString(),
    Intl.getCanonicalLocales(["und-Cyrl", l, l.toString()]).join());
`),
        "und-Cyrl und-Cyrl und Cyrl undefined ru-Cyrl-RU ru und-Cyrl und-Cyrl\n",
    );
});

test("Locale internal slots survive subclassing and bypass user coercion", () => {
    const source = `
class Sub extends Intl.Locale { toString() { throw Error("not called"); } }
const sub = new Sub("EN-us-u-kn");
const proto = Intl.Locale.prototype;
console.log(sub instanceof Sub, sub instanceof Intl.Locale, sub.maximize() instanceof Sub,
    Object.prototype.toString.call(sub), Object.keys(sub).length);
console.log(Intl.getCanonicalLocales(sub).join(), Intl.getCanonicalLocales([sub, "EN-US-u-kn"]).join(),
    new Intl.Locale(sub).toString(), Intl.NumberFormat.supportedLocalesOf(sub).join());
console.log(Intl.Locale.length, Intl.Locale.name, proto.constructor === Intl.Locale,
    Object.getOwnPropertyDescriptor(Intl.Locale, "prototype").writable);
for (const key of ["language", "script", "baseName", "region", "calendar", "numeric", "toString", "maximize", "minimize"]) {
    const d = Object.getOwnPropertyDescriptor(proto, key);
    const fn = d.get || d.value;
    console.log(fn.name, fn.length, "prototype" in fn, d.writable, d.enumerable, d.configurable, d.set);
    try { fn.call(Object.create(proto)); console.log("accepted"); } catch(e) { console.log(e.name); }
}
`;
    assert.equal(native(source, ["en"]), runOracle(source).stdout);
});

test("Segmenter negotiates Locale requests directly and in locale lists", () => {
    const source = `
class Sub extends Intl.Locale { toString() { throw Error("coerced"); } }
const direct = new Intl.Locale("en-u-kn");
const list = [new Sub("zz-ZZ"), new Sub("EN-us"), "en-US"];
Intl.getCanonicalLocales = () => { throw Error("replaced"); };
for (const locales of [direct, list]) {
    console.log(Intl.Segmenter.supportedLocalesOf(locales, {localeMatcher: "lookup"}).join(),
        new Intl.Segmenter(locales).resolvedOptions().locale);
}
for (const options of [{localeMatcher: "invalid"}, null]) {
    try { Intl.Segmenter.supportedLocalesOf(direct, options); console.log("accepted"); }
    catch (e) { console.log(e.name); }
}
`;
    assert.equal(native(source, ["en"]), runOracle(source).stdout);
});

test("Locale validates tags and options in edition 13 order", () => {
    const source = `
let expected = "TypeError";
function check(fn, input) {
    try { fn(); console.log("accepted", input); }
    catch (e) { if (e.name !== expected) console.log(e.name, input); }
}
check(() => Intl.Locale("en"));
for (const tag of [null, undefined, 1, true, Symbol()]) check(() => new Intl.Locale(tag), typeof tag);
check(() => new Intl.Locale("bad_tag", null));
check(() => new Intl.Locale("en", {language:Symbol()}));
expected = "RangeError";
for (const tag of ["", "en_", "root", "en--US", "en-a", "en-u", "en-u-a1", "en-t-z0", "en-x",
    "en-variant-VARIANT", "en-b-foo-B-bar", "en-u-kn-u-ca", "x-private"]) {
    check(() => new Intl.Locale(tag), tag);
    check(() => Intl.getCanonicalLocales(tag), tag);
}
for (const opts of [{language:"abcd"}, {script:"1234"}, {region:"USA"}, {variants:""},
    {variants:"test"}, {variants:"fonipa-FONIPA"}, {calendar:"a"}, {collation:"ok"},
    {firstDayOfWeek:8}, {hourCycle:"H12"}, {caseFirst:"bad"}, {numberingSystem:"latn-"}])
    check(() => new Intl.Locale("en", opts), JSON.stringify(opts));
const log = [];
const opts = {};
for (const key of ["language","script","region","variants","calendar","collation","firstDayOfWeek",
    "hourCycle","caseFirst","numeric","numberingSystem"])
    Object.defineProperty(opts, key, { get() { log.push(key); } });
new Intl.Locale("ru", opts);
console.log(log.join());
check(() => new Intl.Locale("en", { language:"x", get region() { throw Error(); } }));
`;
    assert.equal(
        native(source),
        "language,script,region,variants,calendar,collation,firstDayOfWeek,hourCycle,caseFirst,numeric,numberingSystem\n",
    );
});

test("Locale variants, requested keywords and CLDR metadata stay independent of formatters", () => {
    const source = `
const l = new Intl.Locale("sh-variant-u-fw-mon-hc-h23", {
    script:"CYRL", variants:"FONIPA-1abc", firstDayOfWeek:0, hourCycle:"h11",
    calendar:"buddhist", numberingSystem:"arab"
});
console.log(l.toString(), l.variants, l.firstDayOfWeek, l.getCalendars().join(),
    l.getNumberingSystems().join(), l.getHourCycles().join(), JSON.stringify(l.getWeekInfo()));
for (const tag of ["en","ru","fr-CA","ar-AF","ar-Latn-US-u-fw-tue","zz"]) {
    const loc = new Intl.Locale(tag);
    console.log(loc.getTextInfo().direction, loc.getHourCycles().join(), JSON.stringify(loc.getWeekInfo()));
}
const ru = new Intl.Locale("ru");
ru.getWeekInfo().weekend[0] = 1;
console.log(ru.variants, ru.firstDayOfWeek, ru.getCalendars().join(), ru.getNumberingSystems().join(),
    ru.getWeekInfo().weekend.join(), new Intl.NumberFormat(ru).resolvedOptions().locale,
    Intl.NumberFormat.supportedLocalesOf([ru]).length);
console.log(typeof ru.getCollations, typeof ru.getTimeZones, typeof ru.weekInfo);
`;
    assert.equal(
        native(source, ["ru"]),
        `sr-Cyrl-1abc-fonipa-u-ca-buddhist-fw-sun-hc-h11-nu-arab 1abc-fonipa sun buddhist arab h11 {"firstDay":7,"weekend":[6,7]}
ltr h12 {"firstDay":7,"weekend":[6,7]}
ltr h23 {"firstDay":1,"weekend":[6,7]}
ltr h23 {"firstDay":7,"weekend":[6,7]}
rtl h23 {"firstDay":6,"weekend":[4,5]}
ltr h12 {"firstDay":2,"weekend":[6,7]}
undefined h23 {"firstDay":1,"weekend":[6,7]}
undefined undefined gregory latn 6,7 en-US 0
undefined undefined undefined
`,
    );
});

test("Locale exposes undefined direction for unknown or unlisted scripts", () => {
    assert.equal(
        native(`
for (const script of ["Brai", "Zinh", "Zyyy", "Zzzz", "Qaaa"]) {
    const info = new Intl.Locale("en-" + script).getTextInfo();
    if (Object.keys(info).join() !== "direction" || info.direction !== undefined)
        console.log(script, info.direction);
}`),
        "",
    );
});

test("Locale region, calendar and keyword preferences follow override order", () => {
    assert.equal(
        native(`
for (const tag of ["en-US-u-rg-ruzzzz", "en-u-sd-rumow", "en-US-u-sd-rumow",
    "en-US-u-ca-iso8601", "en-US-u-ca-iso8601-rg-afzzzz",
    "en-US-u-fw-tue-hc-h11-rg-afzzzz", "en-US-u-rg-ukzzzz",
    "en-US-u-rg-643zzzz", "en-US-u-rg-ruabcde", "en-US-u-rg-rus-foo"]) {
    const loc = new Intl.Locale(tag);
    const week = loc.getWeekInfo();
    console.log(loc.region, week.firstDay, week.weekend.join(), loc.getHourCycles().join());
}`),
        `US 1 6,7 h23
undefined 1 6,7 h23
US 7 6,7 h12
US 1 6,7 h12
US 6 4,5 h23
US 2 4,5 h11
US 1 6,7 h23
US 1 6,7 h23
US 7 6,7 h12
US 7 6,7 h12
`,
    );
});

test("Locale aliases and likely subtags under GC stress", () => {
    assert.equal(
        native(
            `
const l = new Intl.Locale("sh-u-kn");
console.log(l.maximize().toString(), l.numeric, Intl.getCanonicalLocales(l).join());`,
            ["en"],
            true,
        ),
        "sr-Latn-RS-u-kn true sr-Latn-u-kn\n",
    );
});
