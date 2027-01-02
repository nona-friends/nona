const cache = Object.create(null);
let mainModule;

function invalidArgument(name, value) {
    const error = new TypeError(
        'The "' +
            name +
            '" argument must be of type string. Received ' +
            (value === null
                ? "null"
                : typeof value === "object" || typeof value === "function"
                  ? "an instance of " +
                    ((value.constructor && value.constructor.name) || "Object")
                  : "type " + typeof value + " (" + String(value) + ")"),
    );
    error.code = "ERR_INVALID_ARG_TYPE";
    return error;
}

function notFound(id, module, reason, code) {
    if (code === "ERR_INVALID_URL_SCHEME") {
        const error = new TypeError(reason);
        error.code = code;
        return error;
    }
    const stack = [];
    for (let current = module; current; current = current.parent)
        stack.push(current.filename);
    const error = new Error(
        "Cannot find module '" +
            id +
            "'\nRequire stack:\n- " +
            stack.join("\n- ") +
            "\n" +
            (reason ||
                "No compiled target for this request. Include a literal require() in this file"),
    );
    error.code = code || "MODULE_NOT_FOUND";
    error.requireStack = stack;
    return error;
}

// require() of an ES module graph with top-level await (#306).
function asyncModule(filename, module) {
    const error = new Error(
        "require() cannot be used on an ESM graph with top-level await. Use import() instead. To see where the top-level await comes from, use --experimental-print-required-tla.\n  From " +
            module.filename +
            " \n  Requiring " +
            filename +
            " ",
    );
    error.code = "ERR_REQUIRE_ASYNC_MODULE";
    return error;
}

// Only load() runs the wrapper and adds the module to require.cache.
const records = new Map();

export function define(filename, dirname, factory, table) {
    const record = { filename, dirname, factory, table, checkImport };
    if (!records.has(filename)) records.set(filename, record);
    return record;
}

// The require tables of ES modules that call module.createRequire, by file
// name: the literal requires through the functions it makes.
const moduleTables = new Map();

export function defineRequire(filename, table) {
    if (!moduleTables.has(filename)) moduleTables.set(filename, table);
}

const interopNamespaces = new WeakMap();

/**
 * require() of an ES module, as in Node.js 22.12 and later: its export named
 * "module.exports" when it has one; otherwise its namespace, which also has
 * __esModule: true when it has a default export (for code compiled to
 * CommonJS that checks __esModule).
 */
function requiredNamespace(namespace) {
    if ("module.exports" in namespace) return namespace["module.exports"];
    if (!("default" in namespace) || "__esModule" in namespace)
        return namespace;
    let object = interopNamespaces.get(namespace);
    if (object === undefined) {
        object = Object.create(null);
        for (const key of [...Object.keys(namespace), "__esModule"].sort())
            Object.defineProperty(
                object,
                key,
                key === "__esModule"
                    ? { value: true, enumerable: true }
                    : { get: () => namespace[key], enumerable: true },
            );
        Object.defineProperty(object, Symbol.toStringTag, { value: "Module" });
        Object.preventExtensions(object);
        interopNamespaces.set(namespace, object);
    }
    return object;
}

function makeRequire(record, module, getProgramModules) {
    const require = function require(id) {
        if (typeof id !== "string") throw invalidArgument("id", id);
        if (id === "") {
            const error = new TypeError(
                "The argument 'id' must be a non-empty string. Received ''",
            );
            error.code = "ERR_INVALID_ARG_VALUE";
            throw error;
        }
        let entry = record.table.get(id);
        if (entry !== undefined && entry[2] === 4)
            throw notFound(id, module, entry[0], entry[3]);
        // A resolve-only entry fixes the filename. For createRequire, a
        // different module may have already compiled that exact target.
        if (getProgramModules && entry !== undefined && entry[1] === undefined)
            entry =
                entry[2] === 2
                    ? getProgramModules().bySpecifier.get(id)
                    : getProgramModules().byName.get(entry[0]);
        if (entry === undefined || entry[1] === undefined)
            throw notFound(id, module);
        const target = entry[1]();
        if (entry[2] === 0) return load(target, module);
        // A builtin module's require() value is its default export (fs, events, path ...).
        if (entry[2] === 2)
            return "default" in target ? target.default : target;
        // A synchronous ESM getter returns no namespace for an async graph.
        if (target === undefined) throw asyncModule(entry[0], module);
        return requiredNamespace(target);
    };
    require.resolve = function resolve(id) {
        if (typeof id !== "string") throw invalidArgument("request", id);
        const entry = record.table.get(id);
        if (entry === undefined) throw notFound(id, module);
        if (entry[2] === 4) {
            if (entry[4] !== undefined) return entry[4];
            throw notFound(id, module, entry[0], entry[3]);
        }
        return entry[0];
    };
    require.resolve.paths = function paths(id) {
        return null;
    };
    require.cache = cache;
    require.main = mainModule;
    require.extensions = Object.create(null);
    return require;
}

function load(record, parent, main) {
    const cached = cache[record.filename];
    if (cached !== undefined) {
        if (parent && !parent.children.includes(cached))
            parent.children.push(cached);
        return cached.exports;
    }
    const module = {
        id: main ? "." : record.filename,
        path: record.dirname,
        exports: {},
        filename: record.filename,
        loaded: false,
        children: [],
        paths: [],
        parent: parent || null,
    };
    if (main) mainModule = module;
    if (parent) parent.children.push(module);
    cache[record.filename] = module;
    const require = makeRequire(record, module);
    module.require = require;
    try {
        record.factory.call(
            module.exports,
            module.exports,
            require,
            module,
            record.filename,
            record.dirname,
            globalThis,
        );
    } catch (error) {
        // A module that fails is forgotten, as in Node: a later require runs it again.
        delete cache[record.filename];
        if (parent) {
            const index = parent.children.indexOf(module);
            if (index >= 0) parent.children.splice(index, 1);
        }
        throw error;
    }
    module.loaded = true;
    return module.exports;
}

// The linker can check the factory record without running its facade.
function checkImport() {
    // Only a CommonJS require may observe a factory's partial exports.
    const cached = cache[this.filename];
    if (cached && cached.loaded === false) {
        const error = new Error(
            "Cannot import CommonJS Module " + this.filename + " in a cycle.",
        );
        error.code = "ERR_REQUIRE_CYCLE_MODULE";
        throw error;
    }
}

/** An import of a CommonJS file: its module.exports. */
export function importDefault(record) {
    record.checkImport();
    return load(record, null, false);
}

/** The program's entry when it is a CommonJS file. */
export function runMain(record) {
    load(record, null, true);
}

const windowsPath = (path) => /^[A-Za-z]:[\\/]/.test(path);
const relative = (id) => /^\.\.?([\\/]|$)/.test(id);
const isAbsolute = (path) => path.startsWith("/") || windowsPath(path);

/** path resolved against directory, with . and .. removed, in the directory's style. */
function resolvePath(directory, path) {
    const windows = windowsPath(directory);
    const separator = windows ? "\\" : "/";
    let root, rest;
    if (isAbsolute(path)) {
        root = windowsPath(path) ? path.slice(0, 3) : "/";
        rest = path.slice(root.length);
    } else {
        root = windows ? directory.slice(0, 3) : "/";
        rest = directory.slice(root.length) + "/" + path;
    }
    const parts = [];
    for (const part of rest.split(windows ? /[\\/]/ : "/")) {
        if (part === "" || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
    }
    return root.replace("/", separator) + parts.join(separator);
}

function fileUrlPath(url) {
    let path = decodeURIComponent(
        url.slice("file://".length).replace(/^[^/]*/, ""),
    );
    if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1).split("/").join("\\");
    return path;
}

// Read packTable's UTF-16 fields by index. Even before the loader runs,
// application code can replace methods on String.prototype.
function unpack(text, visit) {
    let at = 0;
    function read() {
        let length = 0;
        while (text[at] !== ":") length = length * 10 + +text[at++];
        at++;
        const end = at + length;
        let field = "";
        while (at < end) field += text[at++];
        return field;
    }
    while (text && at < text.length) visit(read(), read);
}

// The compiler supplies getters for compiled files, including those behind
// lazy imports. Building the index must not evaluate any of their imports.
let discover, compiled, hasInvalidScopes;
function programModules() {
    if (compiled) return compiled;
    const byName = new Map(),
        bySpecifier = new Map();
    const { data, get } = discover ? discover() : { data: {} };
    unpack(data.entries, (name, read) => {
        const value = read();
        if (value === "3") {
            byName.set(name, [name]);
            return;
        }
        const kind = value === "2" ? 2 : value === "1" ? 1 : 0;
        const entry = [
            name,
            () => {
                if (kind === 0 && value !== "0") throw new SyntaxError(value);
                if (kind === 0) return records.get(name) || get(name).default;
                return get(name);
            },
            kind,
        ];
        if (kind === 2) {
            bySpecifier.set(name, entry);
            const other = read();
            if (!bySpecifier.has(other))
                bySpecifier.set(other, [other, entry[1], kind]);
        } else byName.set(name, entry);
    });
    // Share the canonical entry, including its cache key and lazy getter.
    unpack(data.aliases, (alias, read) => {
        const entry = byName.get(read());
        if (entry) byName.set(alias, entry);
    });
    const failures = new Map();
    unpack(data.failures, (key, read) => {
        const detail = read(),
            code = read(),
            addon = read();
        failures.set(key, [detail, null, 4, code, addon || undefined]);
    });
    const scopes = new Map();
    unpack(data.scopes, (key, read) => scopes.set(key, read()));
    // Each decision names a compiled file, an importer-specific failure or
    // a resolve-only filename. Only compiled files have a getter.
    function table(lookups) {
        const result = new Map();
        unpack(lookups, (key, read) => {
            const name = read();
            result.set(key, byName.get(name) || failures.get(name) || [name]);
        });
        return result;
    }
    compiled = {
        byName,
        bySpecifier,
        failures,
        requests: table(data.requests),
        resolvedBuiltins: table(data.resolvedBuiltins),
        packages: table(data.packages),
        scoped: table(data.scoped),
        scopes,
        directories: table(data.directories),
        siblingOverrides: table(data.siblingOverrides),
    };
    return compiled;
}

/**
 * module.createRequire: a require function for a file. Modules are resolved
 * when the program is compiled: the function finds what the file itself
 * requires with a literal string through createRequire (its table, defined
 * by the compiler) or, for a CommonJS file, through its own require. Other
 * ids are looked up among the program's CommonJS files and the modules that
 * some file of the program requires; anything else throws MODULE_NOT_FOUND,
 * as a require(variable) does.
 */
export function createRequire(filename) {
    let path = filename;
    if (
        path !== null &&
        typeof path === "object" &&
        typeof path.href === "string" &&
        path.protocol === "file:"
    )
        path = path.href;
    if (typeof path === "string" && path.startsWith("file:"))
        path = fileUrlPath(path);
    else if (typeof path !== "string" || !isAbsolute(path)) {
        const error = new TypeError(
            "The argument 'filename' must be a file URL object, file URL string, or absolute path string. Received " +
                (typeof filename === "string"
                    ? "'" + filename + "'"
                    : String(filename)),
        );
        error.code = "ERR_INVALID_ARG_VALUE";
        throw error;
    }
    const directory = resolvePath(path, /[\\/]$/.test(path) ? "." : "..");
    const own = moduleTables.get(path) || (records.get(path) || {}).table;
    const table = {
        get(id) {
            const entry = own && own.get(id);
            // In a graph with valid importer scopes the caller's literal
            // table is conclusive. Leave discovery lazy for these requests.
            if (entry !== undefined && (!hasInvalidScopes || entry[2] === 2))
                return entry;
            const index = programModules();
            const key = "\0" + id;
            const builtin =
                index.bySpecifier.get(id) ||
                index.resolvedBuiltins.get(directory + key);
            if (builtin !== undefined) return builtin;
            const invalid = hasInvalidScopes && index.failures.get(directory);
            if (invalid) return invalid;
            const local =
                entry ||
                index.failures.get(path + key) ||
                index.requests.get(directory + key);
            if (local !== undefined) return local;
            if (!relative(id) && !isAbsolute(id)) {
                const scope = index.scopes.get(directory) || directory;
                const scoped = index.scoped.get(scope + key);
                if (scoped !== undefined) return scoped;
                let base = directory;
                for (;;) {
                    const lookup = index.packages.get(base + key);
                    if (lookup !== undefined) return lookup;
                    const parent = resolvePath(base, "..");
                    if (parent === base) return undefined;
                    base = parent;
                }
            }
            const base = resolvePath(directory, id);
            // Check the original spelling. Normalization discards trailing
            // separators and dot segments, which both rule out LOAD_AS_FILE.
            const end = id.length - 1;
            const last = id[end];
            if (
                last === "/" ||
                (last === "\\" && windowsPath(directory)) ||
                (last === "." &&
                    (end === 0 ||
                        id[end - 1] === "/" ||
                        (id[end - 1] === "." &&
                            (end === 1 || id[end - 2] === "/"))))
            )
                return index.directories.get(base);
            // LOAD_AS_FILE precedes the compiler's main/index decision.
            // Only then may a non-standard sibling extension match.
            return (
                index.byName.get(base) ||
                index.byName.get(base + ".js") ||
                index.byName.get(base + ".json") ||
                index.byName.get(base + ".node") ||
                index.siblingOverrides.get(base) ||
                index.directories.get(base) ||
                index.byName.get(base + ".mjs") ||
                index.byName.get(base + ".cjs")
            );
        },
    };
    const module = {
        id: path,
        filename: path,
        exports: {},
        loaded: false,
        children: [],
        paths: [],
        parent: null,
    };
    return makeRequire(
        { filename: path, dirname: directory, table },
        module,
        programModules,
    );
}
