// ECMA-402 edition 13, section 12. Installed inside intl.js only when the
// build selects name data. Decode each table on its first lookup.
(function () {
    "use strict";
    var available = [],
        parseJSON = JSON.parse,
        tables = objectCreate(null),
        displaySlots = new WeakMapConstructor(),
        proto = objectCreate(ObjectPrototype);
    if (lookup(intlLocaleData, "en")) push(available, "en");
    if (lookup(intlLocaleData, "ru")) push(available, "ru");

    function DisplayNames(locales, options) {
        if (new.target === undefined)
            throw new TypeErrorConstructor("Intl.DisplayNames requires new");
        var object = createFrom(new.target, proto),
            requested = canonicalizeLocaleList(locales);
        if (!isObject(options))
            throw new TypeErrorConstructor("DisplayNames requires options");
        localeMatcherOption(options);
        var locale = resolveLocale(
            requested,
            options,
            [],
            {},
            available,
        ).locale;
        var style = getOption(
            options,
            "style",
            "string",
            ["long", "short", "narrow"],
            "long",
        );
        var type = getOption(options, "type", "string", [
            "language",
            "region",
            "script",
            "currency",
        ]);
        if (type === undefined)
            throw new TypeErrorConstructor("DisplayNames requires a type");
        var fallback = getOption(
            options,
            "fallback",
            "string",
            ["code", "none"],
            "code",
        );
        var languageDisplay = getOption(
            options,
            "languageDisplay",
            "string",
            ["dialect", "standard"],
            "dialect",
        );
        call(weakMapSet, displaySlots, object, {
            locale: locale,
            style: style,
            type: type,
            fallback: fallback,
            languageDisplay: languageDisplay,
        });
        return object;
    }

    function nameFor(table, style, type, key) {
        if (style !== "long" && type !== "currency") {
            var short = lookup(table.short[type], key);
            if (short !== undefined) return short;
        }
        return lookup(table[type], key);
    }
    // Both pinned CLDR patterns place {0} before {1}.
    function compose(pattern, first, second) {
        var a = call(stringIndexOf, pattern, "{0}"),
            b = call(stringIndexOf, pattern, "{1}");
        return (
            slice(pattern, 0, a) +
            first +
            slice(pattern, a + 3, b) +
            second +
            slice(pattern, b + 3)
        );
    }
    function languageName(table, slots, id) {
        // No variant names are included. Never silently discard an unknown
        // component or return a mixture of translated names and raw codes.
        if (id.variants.length) return undefined;
        var language = id.language,
            script = id.script,
            region = id.region,
            style = slots.style,
            name;
        if (slots.languageDisplay === "dialect") {
            if (script && region) {
                name = nameFor(
                    table,
                    style,
                    "language",
                    languageBase(language, script, region),
                );
                if (name) return name;
            }
            if (script) {
                name = nameFor(
                    table,
                    style,
                    "language",
                    language + "-" + script,
                );
                if (name) script = undefined;
            }
            if (!name && region) {
                name = nameFor(
                    table,
                    style,
                    "language",
                    language + "-" + region,
                );
                if (name) region = undefined;
            }
        }
        if (!name) name = nameFor(table, style, "language", language);
        if (!name) return undefined;
        var detail;
        if (script) {
            detail = nameFor(table, style, "script", script);
            if (!detail) return undefined;
        }
        if (region) {
            var territory = nameFor(table, style, "region", region);
            if (!territory) return undefined;
            detail = detail
                ? compose(table.localeSeparator, detail, territory)
                : territory;
        }
        if (!detail) return name;
        // Both CLDR locale patterns wrap only the detail in parentheses.
        if (call(stringIndexOf, detail, "(") >= 0) {
            detail = join(split(detail, "("), "[");
            detail = join(split(detail, ")"), "]");
        }
        return compose(table.localePattern, name, detail);
    }

    function displayName(slots, input) {
        var type = slots.type,
            key = asciiLower(input),
            id;
        if (type === "language") {
            var parts = split(key, "-");
            id = languageId(parts, 0);
            if (!id || id.end !== parts.length)
                throw new RangeErrorConstructor("Invalid language code");
            canonicalizeId(id);
            key = baseName(id);
        } else if (type === "script" && isScript(key)) {
            key = titleCaseScript(key);
        } else if (
            (type === "region" && isRegion(key)) ||
            (type === "currency" && isWellFormedCurrencyCode(key))
        ) {
            key = upper(key);
        } else throw new RangeErrorConstructor("Invalid " + type + " code");

        var locale = slots.locale,
            table = tables[locale],
            name;
        if (table === undefined) {
            table = parseJSON(intlLocaleData[locale]);
            tables[locale] = table;
        }
        if (type === "language") name = languageName(table, slots, id);
        else {
            if (type === "script") name = lookup(table.standaloneScript, key);
            if (!name) name = nameFor(table, slots.style, type, key);
        }
        return name === undefined && slots.fallback === "code" ? key : name;
    }

    installConstructor(
        "DisplayNames",
        DisplayNames,
        proto,
        "Intl.DisplayNames",
        2,
    );
    installSupportedLocalesOf(DisplayNames, available);
    var methods = {
        of(code) {
            var slots = slotsOf(displaySlots, this, "Intl.DisplayNames");
            return displayName(slots, toStr(code));
        },
        resolvedOptions() {
            var slots = slotsOf(displaySlots, this, "Intl.DisplayNames");
            var result = {
                locale: slots.locale,
                style: slots.style,
                type: slots.type,
                fallback: slots.fallback,
            };
            if (slots.type === "language")
                dataProperty(result, "languageDisplay", slots.languageDisplay);
            return result;
        },
    };
    method(proto, "of", 1, methods.of);
    method(proto, "resolvedOptions", 0, methods.resolvedOptions);
    defineProperty(Intl, "DisplayNames", {
        value: DisplayNames,
        writable: true,
        configurable: true,
        enumerable: false,
    });
})();
