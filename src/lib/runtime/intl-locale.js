// Inserted inside intl.js only for builds with locale data. The tables
// describe identifiers independently of the selected display languages.
(function () {
    "use strict";
    var parseJSON = JSON.parse,
        shared;
    function data() {
        if (shared === undefined) shared = parseJSON(intlLocaleData.shared);
        return shared;
    }

    // CLDR Add Likely Subtags. Try the most specific key first and retain
    // explicit components. An omitted language mapping is not a match for und.
    function maximize(language, script, region) {
        var likely = data().likelySubtags;
        if (script === "Zzzz") script = undefined;
        if (region === "ZZ") region = undefined;
        var match = lookup(likely, languageBase(language, script, region));
        if (!match && script && region)
            match = lookup(likely, language + "-" + script);
        if (!match && region) match = lookup(likely, language + "-" + region);
        if (!match) match = lookup(likely, language);
        if (!match) return undefined;
        var parts = split(match, "-");
        return [
            language === "und" ? parts[0] : language,
            script || parts[1],
            region || parts[2],
        ];
    }
    function minimizesTo(maximal, language, script, region) {
        var trial = maximize(language, script, region);
        return (
            trial !== undefined &&
            trial[0] === maximal[0] &&
            trial[1] === maximal[1] &&
            trial[2] === maximal[2]
        );
    }
    function changeLikelySubtags(object, minimize) {
        var record = localeOf(object),
            maximal = maximize(record.language, record.script, record.region);
        if (!maximal) return new Locale(record.tag);
        var language = maximal[0],
            script = maximal[1],
            region = maximal[2];
        if (minimize) {
            // Prefer retaining the region when either subtag would suffice.
            if (minimizesTo(maximal, language)) {
                region = undefined;
                script = undefined;
            } else if (minimizesTo(maximal, language, undefined, region)) {
                script = undefined;
            } else if (minimizesTo(maximal, language, script)) {
                region = undefined;
            }
        }
        var prefix = languageBase(
            record.language,
            record.script,
            record.region,
        );
        return new Locale(
            languageBase(language, script, region) +
                slice(record.tag, prefix.length),
        );
    }
    applyLocaleAliases = function (id) {
        var tables = data(),
            alias = lookup(tables.languageAlias, id.language);
        if (alias) {
            var parts = split(alias, "-");
            id.language = parts[0];
            if (parts.length > 1) {
                var hasScript = parts[1].length === 4;
                if (hasScript && !id.script) id.script = parts[1];
                if (!id.region) id.region = parts[hasScript ? 2 : 1];
            }
        }
        if (id.script)
            id.script = lookup(tables.scriptAlias, id.script) || id.script;
        if (id.region) {
            var replacement = lookup(tables.regionAlias, id.region);
            if (replacement) {
                var regions = split(replacement, " ");
                var likely =
                    regions.length > 1 && maximize(id.language, id.script);
                id.region =
                    likely && contains(regions, likely[2])
                        ? likely[2]
                        : regions[0];
            }
        }
        var variants = [];
        for (var i = 0; i < id.variants.length; i++) {
            var variant = id.variants[i];
            variant = lookup(tables.variantAlias, variant) || variant;
            if (!contains(variants, variant)) push(variants, variant);
        }
        id.variants = variants;
    };

    // ECMA-402 15.1.2. Input aliases are already resolved. Validate each
    // override before accessing the next option, then canonicalize again.
    function subtagOption(options, name, validate, fallback) {
        var value = getOption(options, name, "string");
        if (value === undefined) return fallback;
        value = asciiLower(value);
        if (!validate(value))
            throw new RangeErrorConstructor("Invalid " + name);
        return value;
    }
    function updateLanguageId(id, options) {
        id.language = subtagOption(
            options,
            "language",
            isLanguage,
            id.language,
        );
        id.script = subtagOption(options, "script", isScript, id.script);
        id.region = subtagOption(options, "region", isRegion, id.region);
        var variants = getOption(options, "variants", "string");
        if (variants !== undefined) {
            var parts = split(asciiLower(variants), "-");
            id.variants = [];
            for (var i = 0; i < parts.length; i++) {
                if (!isVariant(parts[i]) || contains(id.variants, parts[i]))
                    throw new RangeErrorConstructor("Invalid variants");
                push(id.variants, parts[i]);
            }
        }
        canonicalizeId(id);
    }
    var weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    function keywordOption(id, options, name, key, values) {
        var value = getOption(
            options,
            name,
            key === "kn" ? "boolean" : "string",
            values,
        );
        if (value === undefined) return;
        if (key === "kn") value = value ? "true" : "false";
        if (key === "fw" && value.length === 1 && value >= "0" && value <= "7")
            value = weekdays[+value];
        if (!isUnicodeType(value))
            throw new RangeErrorConstructor("Invalid " + name);
        setKeyword(id, key, asciiLower(value));
    }
    // ECMA-402 15.5.7: a region and one to four alphanumeric characters.
    // Resolve region aliases against und, independently of the base language.
    function subdivisionRegion(value) {
        if (!value) return undefined;
        var size = isDigits(slice(value, 0, 1)) ? 3 : 2,
            region = slice(value, 0, size);
        if (isRegion(region) && isAlnum(slice(value, size), 1, 4))
            return checkedTag("und-" + region).region;
    }
    function makeLocaleRecord(tag, options) {
        var id = checkedTag(tag);
        updateLanguageId(id, options);
        keywordOption(id, options, "calendar", "ca");
        keywordOption(id, options, "collation", "co");
        keywordOption(id, options, "firstDayOfWeek", "fw");
        keywordOption(id, options, "hourCycle", "hc", [
            "h11",
            "h12",
            "h23",
            "h24",
        ]);
        keywordOption(id, options, "caseFirst", "kf", [
            "upper",
            "lower",
            "false",
        ]);
        keywordOption(id, options, "numeric", "kn");
        keywordOption(id, options, "numberingSystem", "nu");
        var tagText = serializeTag(id),
            keywords = id.keywords;
        return {
            tag: tagText,
            baseName: baseName(id),
            language: id.language,
            script: id.script,
            region: id.region,
            regionOverride: subdivisionRegion(keywords.rg),
            subdivisionRegion: subdivisionRegion(keywords.sd),
            variants: id.variants.length ? join(id.variants, "-") : undefined,
            calendar: keywords.ca,
            collation: keywords.co,
            firstDayOfWeek: keywords.fw,
            hourCycle: keywords.hc,
            caseFirst: keywords.kf,
            numeric: keywords.kn === "",
            numberingSystem: keywords.nu,
        };
    }

    localeSlots = new WeakMapConstructor();
    var proto = objectCreate(ObjectPrototype);
    function localeOf(object) {
        return slotsOf(localeSlots, object, "Intl.Locale");
    }
    function Locale(tag) {
        if (new.target === undefined)
            throw new TypeErrorConstructor("Intl.Locale requires new");
        var object = createFrom(new.target, proto);
        if (typeof tag !== "string" && !isObject(tag))
            throw new TypeErrorConstructor("Invalid locale argument");
        var record = localeRecord(tag);
        tag = record === undefined ? toStr(tag) : record.tag;
        var options = coerceOptions(arguments[1]);
        call(weakMapSet, localeSlots, object, makeLocaleRecord(tag, options));
        return object;
    }
    installConstructor("Locale", Locale, proto, "Intl.Locale", 1);
    function localeGetter(name) {
        var read = {
            read() {
                return localeOf(this)[name];
            },
        }.read;
        defineProperty(read, "name", {
            value: "get " + name,
            configurable: true,
        });
        getter(proto, name, read);
    }
    var properties = [
        "baseName",
        "language",
        "script",
        "region",
        "variants",
        "calendar",
        "collation",
        "firstDayOfWeek",
        "hourCycle",
        "caseFirst",
        "numeric",
        "numberingSystem",
    ];
    for (var p = 0; p < properties.length; p++) localeGetter(properties[p]);

    function localeRegion(record) {
        if (record.region) return record.region;
        if (record.subdivisionRegion) return record.subdivisionRegion;
        var likely = maximize(record.language, record.script);
        return likely ? likely[2] : "001";
    }
    function preferredCycle(language, region) {
        var cycles = data().hourCycle;
        return (
            lookup(cycles, language + "-" + region) || lookup(cycles, region)
        );
    }
    var methods = {
        toString() {
            return localeOf(this).tag;
        },
        maximize() {
            return changeLikelySubtags(this, false);
        },
        minimize() {
            return changeLikelySubtags(this, true);
        },
        getCalendars() {
            var value = localeOf(this).calendar;
            return [value === undefined ? "gregory" : value];
        },
        getNumberingSystems() {
            var value = localeOf(this).numberingSystem;
            return [value === undefined ? "latn" : value];
        },
        getHourCycles() {
            var record = localeOf(this);
            if (record.hourCycle !== undefined) return [record.hourCycle];
            var override = record.regionOverride;
            return [
                (override && preferredCycle(record.language, override)) ||
                    preferredCycle(record.language, localeRegion(record)) ||
                    data().hourCycle["001"],
            ];
        },
        getTextInfo() {
            var record = localeOf(this),
                script = record.script;
            if (!script) {
                var likely = maximize(
                    record.language,
                    undefined,
                    record.region,
                );
                if (likely) script = likely[1];
            }
            var direction;
            if (contains(data().rtlScripts, script)) direction = "rtl";
            else if (contains(data().ltrScripts, script)) direction = "ltr";
            return { direction: direction };
        },
        getWeekInfo() {
            var record = localeOf(this),
                weeks = data().week,
                region = record.regionOverride || localeRegion(record),
                row = lookup(weeks, region) || weeks["001"],
                // UTS 35 first day precedence: fw, rg, calendar, base region.
                firstDay =
                    !record.regionOverride && record.calendar === "iso8601"
                        ? 1
                        : row[0],
                weekend = [];
            for (var day = 1; day <= 7; day++) {
                if (weekdays[day] === record.firstDayOfWeek) firstDay = day;
                if (
                    row[1] <= row[2]
                        ? day >= row[1] && day <= row[2]
                        : day >= row[1] || day <= row[2]
                )
                    push(weekend, day);
            }
            return { firstDay: firstDay, weekend: weekend };
        },
    };
    for (var name in methods)
        if (call(hasOwnProperty, methods, name))
            method(proto, name, 0, methods[name]);
    defineProperty(Intl, "Locale", {
        value: Locale,
        writable: true,
        configurable: true,
        enumerable: false,
    });
})();
