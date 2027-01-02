// Portable fixture code shared by Node's oracle and benchmark programs.
// Construct only the requested case, outside the measured operation.
function event(i) {
    return {
        id: i,
        cameraId: i % 64,
        timestamp: 1700000000000 + i,
        type: i % 2 === 0 ? "motion" : "heartbeat",
        confidence: (i % 101) / 100,
        active: i % 3 === 0,
    };
}

// Non-index data keys, inserted in slot order. The stringify snapshot limit
// is 64, below shapes.ts's 128-property limit. Never delete to change a key:
// deletion would materialize the dictionary before reaching stringify.
function fields(i, width, changed) {
    const row = {};
    for (let j = 0; j < width; j++) {
        const prefix = changed && j === Math.floor(width / 2) ? "g" : "f";
        row[prefix + j] = i + j;
    }
    return row;
}

export function pairedRecord(width, padding) {
    const row = {};
    // Keep the multibyte character count constant across the pair.
    for (let j = 0; j < width; j++) {
        row["f" + j] = (j === 0 ? "é" : "") + "x".repeat(padding);
    }
    return row;
}

function polymorphic(spec, i, random) {
    if (spec.shapes) {
        const row = { id: i, active: true };
        row["kind" + (i % spec.shapes)] = i;
        return row;
    }
    if (spec.variant === "random-order") {
        const keys = ["id", "camera", "time", "score", "count", "zone"];
        const row = {};
        for (let j = keys.length; j > 0; j--) {
            const k = Math.floor(random() * j);
            const key = keys[k];
            keys[k] = keys[j - 1];
            row[key] = i;
        }
        return row;
    }
    const row = { id: i };
    if (spec.variant === "missing-extra") {
        if (i % 3 !== 1) row.name = "name";
        if (i % 3 === 2) row.extra = true;
    } else if (spec.variant === "mostly-unique") {
        row[i % 10 === 0 ? "common" : "key" + i] = i;
    } else throw new Error(spec.variant);
    return row;
}

function stringSample(variant) {
    switch (variant) {
        case "short-ascii":
            return "camera";
        case "long-ascii":
            return "0123456789abcdef".repeat(256);
        case "cyrillic":
            return "Привет мир";
        case "cjk":
            return "你好世界 東京 한글";
        case "emoji":
            return "📷🎥🚀";
        case "mixed-unicode":
            return "abc é Привет 東京 📷";
        case "escaping":
            return '"\\'.repeat(32);
        case "controls":
            return "\0\b\t\n\f\r\u001f";
        case "lone-surrogates":
            return "\ud800x\udfff";
        default:
            throw new Error(variant);
    }
}

function numeric(variant, i) {
    switch (variant) {
        case "small-integers":
            return i - 5000;
        case "large-integers":
            return 9007199254740991 - i;
        case "floats":
            return (i + 0.5) / 7;
        case "scientific":
            return i % 2 ? (i + 1) * 1e25 : (i + 1) * 1e-15;
        case "mixed":
            return {
                id: i,
                at: 1700000000000 + i,
                rate: i / 7,
                delta: (i + 1) * 1e-15,
            };
        case "telemetry":
            return [1700000000000 + i, i % 32, i / 100, -i / 10];
        case "coordinates":
            return [48 + i / 100000, -122 + i / 200000];
        default:
            throw new Error(variant);
    }
}

function nested(spec, i, shared) {
    if (spec.variant === "shallow-wide") return fields(i, spec.width, false);
    if (spec.variant === "shared") return { id: i, a: shared, b: shared };
    let result = i;
    for (let j = 0; j < spec.depth; j++) {
        const array =
            spec.variant === "deep-arrays" ||
            (spec.variant === "mixed" && j % 2 === 0);
        result = array ? [result] : { child: result };
    }
    return result;
}

function project() {
    return { value: this.id * 2 };
}

function replace(key, value) {
    return key === "internal" ? undefined : value;
}

function generic(variant, i) {
    switch (variant) {
        case "toJSON":
            return { id: i, toJSON: project };
        case "getters":
            return {
                id: i,
                get value() {
                    return this.id * 2;
                },
            };
        case "dictionary": {
            const row = { id: i, temporary: true, value: i * 2 };
            delete row.temporary;
            return row;
        }
        default:
            return { id: i, internal: true, value: i * 2 };
    }
}

function box(i) {
    return {
        x: i % 1920,
        y: i % 1080,
        width: 80,
        height: 60,
        score: (i % 101) / 100,
    };
}

function application(variant, i) {
    switch (variant) {
        case "rest":
            return {
                id: i,
                user: { name: "user-" + i },
                links: { self: "/users/" + i },
            };
        case "database":
            return {
                id: i,
                customer_id: i % 200,
                total: i / 100,
                deleted_at: null,
            };
        case "logs":
            return {
                time: 1700000000000 + i,
                level: "info",
                message: 'GET "/health"',
                requestId: "req-" + i,
            };
        case "telemetry":
            return {
                sensor: "s" + (i % 16),
                at: 1700000000000 + i,
                readings: [i / 10, i % 100],
                unit: "C",
            };
        case "video-events":
            return { event: event(i), frame: i, detections: [box(i)] };
        case "bounding-boxes":
            return box(i);
        case "configuration":
            return {
                name: "service-" + i,
                enabled: i % 2 === 0,
                retry: { attempts: 3, delay: 100 },
                hosts: ["a", "b"],
            };
        case "http":
            return { id: i, title: "Café 東京 " + i, available: true };
        default:
            throw new Error(variant);
    }
}

// Six-digit IDs keep both independently generated documents at 1000*N+1
// bytes, including the brackets. All payload characters are unescaped ASCII.
function payload(i) {
    return (
        "x".repeat(999 - '{"id":100000,"data":""}'.length - 6) + (100000 + i)
    );
}

export function makeFixture(spec) {
    if (spec.operation !== "stringify")
        throw new Error("Expected a stringify case");
    const rows = [];
    const variant = spec.variant;
    let seed = spec.seed;
    function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    }
    const sample = spec.group === "strings" ? stringSample(variant) : "";
    const shared = { tags: ["one", "two"], active: true };
    for (let i = 0; i < spec.rows; i++) {
        switch (spec.group) {
            case "homogeneous":
                if (variant === "events") rows.push(event(i));
                else if (variant === "narrow")
                    rows.push({ id: i, active: i % 3 === 0 });
                else rows.push(fields(i, spec.width, false));
                break;
            case "boundary": {
                const changed =
                    spec.pattern === "alternating"
                        ? i % 2 === 1
                        : spec.pattern === "midpoint" &&
                          i === Math.floor(spec.rows / 2);
                rows.push(fields(i, spec.width, changed));
                break;
            }
            case "paired":
                rows.push(pairedRecord(spec.width, spec.padding));
                break;
            case "polymorphic":
                rows.push(polymorphic(spec, i, random));
                break;
            case "strings":
                rows.push(sample + i);
                break;
            case "numbers":
                rows.push(numeric(variant, i));
                break;
            case "nested":
                rows.push(nested(spec, i, shared));
                break;
            case "generic":
                rows.push(generic(variant, i));
                break;
            case "application":
                rows.push(application(variant, i));
                break;
            case "memory":
                rows.push({ id: 100000 + i, data: payload(i) });
                break;
            default:
                throw new Error(spec.group);
        }
    }
    let value = rows;
    if (spec.group === "application") {
        if (variant === "rest") value = { total: rows.length, results: rows };
        if (variant === "configuration") value = { version: 1, services: rows };
        if (variant === "http") value = { ok: true, items: rows };
    }
    let replacer;
    if (variant === "replacer-function") replacer = replace;
    if (variant === "replacer-array") replacer = ["value", "id"];
    return { value, replacer, space: variant === "pretty" ? 2 : undefined };
}

// Build the input on the host before starting a parse-only process. Keep the
// raw backslash in escaped keys: json-parser.ts bypasses its key cache there.
// Reuse the same decoded names and values across the cache controls.
export function prepareParseInput(spec) {
    if (spec.operation !== "parse") throw new Error("Expected a parse case");
    const rows = [];
    for (let i = 0; i < spec.rows; i++) {
        const normal = `{"id":${i},"value":${i + 1}}`;
        switch (spec.variant) {
            case "repeated-keys":
                rows.push(i % 2 ? `{"value":${i + 1},"id":${i}}` : normal);
                break;
            case "repeated-sequence":
            case "reviver":
                rows.push(normal);
                break;
            case "unique-sequences":
                rows.push(`{"id${i}":${i},"value${i}":${i + 1}}`);
                break;
            case "escaped-keys":
                rows.push(`{"\\u0069d":${i},"v\\u0061lue":${i + 1}}`);
                break;
            case "numeric-array":
                rows.push(String(i) + ".25");
                break;
            case "nested":
                rows.push(`{"items":[${normal}],"meta":{"ok":true}}`);
                break;
            case "records":
                rows.push(`{"id":${100000 + i},"data":"${payload(i)}"}`);
                break;
            default:
                throw new Error(spec.variant);
        }
    }
    return "[" + rows.join(",") + "]";
}

export function reviver(key, value) {
    return key === "value" ? value * 2 : value;
}

// Portable FNV-1a over framed UTF-16 tokens, for use outside timed regions.
// Visit every key and value in enumeration order without calling stringify.
// Counts delimit containers, lengths delimit strings (including lone surrogates).
export function valueChecksum(value) {
    let hash = 2166136261;
    function feed(text) {
        for (let i = 0; i < text.length; i++) {
            hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
        }
    }
    function visit(item) {
        if (item === null) feed("n");
        else if (typeof item === "boolean") feed(item ? "t" : "f");
        else if (typeof item === "number")
            feed("d" + (Object.is(item, -0) ? "-0" : String(item)) + ";");
        else if (typeof item === "string") {
            feed("s" + item.length + ":");
            feed(item);
        } else if (Array.isArray(item)) {
            feed("a" + item.length + ":");
            for (let i = 0; i < item.length; i++) visit(item[i]);
        } else if (typeof item === "object") {
            const keys = Object.keys(item);
            feed("o" + keys.length + ":");
            for (let i = 0; i < keys.length; i++) {
                visit(keys[i]);
                visit(item[keys[i]]);
            }
        } else throw new Error("Expected a JSON value");
    }
    visit(value);
    return hash >>> 0;
}
