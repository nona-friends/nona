// Source text module records, namespaces and import() (#278): linked only when the lowered program, an agent or a
// linked prelude calls one of these rt.prelude helpers (src/link.ts).
(function () {
    var core = __nonaRegexpVm.moduleCore,
        newPromise = core.newPromise,
        enqueueCallback = core.enqueue,
        settle = core.settle,
        resolvePromise = core.resolve,
        append = core.append,
        objectCreate = Object.create,
        defineProperty = Object.defineProperty,
        hasOwn = Object.prototype.hasOwnProperty,
        moduleTable = [],
        modulePaths = objectCreate(null),
        builtinModules = objectCreate(null);
    core.table = moduleTable;
    core.builtins = builtinModules;
    core.linkError = graphLinkError;
    core.instantiate = instantiateModule;
    // Top-level await replaces the entry and import() handlers. Builtins,
    // fetch and require() still use the synchronous evaluator.
    core.evaluate = evaluateModule;
    __nonaRegexpVm.evaluateModule = evaluateModule;
    // Link errors anywhere in the static graph of an imported module.
    function graphLinkError(index, seen, requiring) {
        if (seen[index]) return undefined;
        seen[index] = true;
        var record = moduleTable[index];
        // Finish checking siblings for early and link errors before rejecting
        // a graph with top-level await. The visited keys are numeric indices.
        if (requiring && record.hasTLA) seen.hasTLA = true;
        // An active back edge is a cycle error only for a synchronous
        // graph. A module can require itself before its first await.
        if (requiring && record.status === 1 && seen.cycle === undefined)
            seen.cycle = record.path;
        if (record.linkError !== undefined) {
            // Syntax/link errors are strings. Deferred resolution failures
            // carry [code, message] and throw before any module body runs.
            if (typeof record.linkError === "string") return record.linkError;
            var missing = new Error(record.linkError[1]);
            missing.code = record.linkError[0];
            throw missing;
        }
        // A require() can start a CommonJS factory before its ESM facade
        // runs. Check that factory during linking, before any sibling body.
        if (requiring && record.status === 0) {
            var factoryIndex = record.resolved[record.path + "?commonjs"];
            if (factoryIndex !== undefined) {
                var factory = moduleTable[factoryIndex];
                if (factory.status === 2 && !factory.failed)
                    factory.namespace.default.checkImport();
            }
        }
        for (var i = 0; i < record.requests.length; i++) {
            var error = graphLinkError(record.requests[i], seen, requiring);
            if (error !== undefined) return error;
        }
        return undefined;
    }
    function instantiateModule(index) {
        var record = moduleTable[index];
        if (record.instantiated) return;
        if (record.failed) throw record.error;
        try {
            if (record.namespaceFactory) {
                record.namespace = record.namespaceFactory();
                record.namespaceFactory = undefined;
            }
        } catch (error) {
            record.status = 2;
            record.failed = true;
            record.error = error;
            throw error;
        }
        record.instantiated = true;
        // The whole static graph must exist before bodies run, including siblings
        // that a cyclic dependency can reach through a re-exported namespace.
        for (var i = 0; i < record.requests.length; i++)
            instantiateModule(record.requests[i]);
    }
    function evaluateModule(index) {
        var stack = [];
        try {
            evaluateSync(index, stack);
        } catch (error) {
            // Only unfinished components share the failure. Dependencies
            // popped before the throw keep their successful evaluation.
            for (var i = 0; i < stack.length; i++) {
                var failed = stack[i];
                failed.status = 2;
                failed.failed = true;
                failed.error = error;
            }
            throw error;
        }
    }
    // As in top-level-await.js, a cycle completes at its earliest member.
    // Stack positions suffice as DFS indices while the members are pending.
    function evaluateSync(index, stack) {
        var record = moduleTable[index];
        if (record.status === 2) {
            if (record.failed) throw record.error;
            return;
        }
        // Evaluating, or evaluating-async (3, see top-level-await.js).
        if (record.status !== 0) return;
        record.status = 1;
        record.dfsIndex = record.dfsAncestorIndex = stack.length;
        append(stack, record);
        instantiateModule(index);
        for (var i = 0; i < record.requests.length; i++) {
            var child = record.requests[i],
                required = moduleTable[child];
            evaluateSync(child, stack);
            if (
                required.status === 1 &&
                stack[required.dfsIndex] === required &&
                required.dfsAncestorIndex < record.dfsAncestorIndex
            )
                record.dfsAncestorIndex = required.dfsAncestorIndex;
        }
        record.body.call(undefined);
        if (record.dfsAncestorIndex === record.dfsIndex) {
            while (stack.length > record.dfsIndex) {
                stack[stack.length - 1].status = 2;
                stack.length--;
            }
        }
    }
    // Source text modules: namespace exotic objects, evaluation and import().
    var reflectGetOwn = Reflect.getOwnPropertyDescriptor,
        reflectDefine = Reflect.defineProperty,
        reflectDelete = Reflect.deleteProperty,
        reflectGet = Reflect.get;
    var proxyCreate = Function.prototype.__nonaProxyCreateInternal,
        preventExtensions = Object.preventExtensions,
        toStringTagSymbol = Symbol.toStringTag;
    function sameValue(a, b) {
        return a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b;
    }
    // Classic scripts can hoist declarations over globals before registration.
    // Capture the providers in one literal before that happens. Keep the
    // process factory itself so capture never invokes the global getter.
    var bindings = {
        process: __nonaRegexpVm.processBuiltin,
        buffer: __nonaRegexpVm.bufferModule,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        setInterval: globalThis.setInterval,
        clearInterval: globalThis.clearInterval,
        setImmediate: globalThis.setImmediate,
        clearImmediate: globalThis.clearImmediate,
        URL: globalThis.URL,
        URLSearchParams: globalThis.URLSearchParams,
        TextEncoder: globalThis.TextEncoder,
        TextDecoder: globalThis.TextDecoder,
        MessageChannel: globalThis.MessageChannel,
        MessagePort: globalThis.MessagePort,
        BroadcastChannel: globalThis.BroadcastChannel,
        performance: globalThis.performance,
        PerformanceEntry: globalThis.PerformanceEntry,
        PerformanceMark: globalThis.PerformanceMark,
        PerformanceMeasure: globalThis.PerformanceMeasure,
    };
    __nonaRegexpVm.createImportMeta = (url, filename, dirname) => {
        var meta = objectCreate(null);
        if (typeof url === "number") {
            // Only public builtin namespace factories pass a record index.
            // Give each provider just its own bindings on first instantiation.
            var path = moduleTable[url].path;
            if (path === "node:process")
                meta.host = { process: bindings.process };
            else if (path === "node:buffer")
                meta.host = { buffer: bindings.buffer };
            else if (path === "node:timers" || path === "node:timers/promises")
                meta.host = {
                    setTimeout: bindings.setTimeout,
                    clearTimeout: bindings.clearTimeout,
                    setInterval: bindings.setInterval,
                    clearInterval: bindings.clearInterval,
                    setImmediate: bindings.setImmediate,
                    clearImmediate: bindings.clearImmediate,
                };
            else if (path === "node:url")
                meta.host = {
                    URL: bindings.URL,
                    URLSearchParams: bindings.URLSearchParams,
                };
            else if (path === "node:util")
                meta.host = {
                    TextEncoder: bindings.TextEncoder,
                    TextDecoder: bindings.TextDecoder,
                };
            else if (path === "node:worker_threads")
                meta.host = {
                    MessageChannel: bindings.MessageChannel,
                    MessagePort: bindings.MessagePort,
                    BroadcastChannel: bindings.BroadcastChannel,
                };
            else if (path === "node:perf_hooks")
                meta.host = {
                    performance: bindings.performance,
                    PerformanceEntry: bindings.PerformanceEntry,
                    PerformanceMark: bindings.PerformanceMark,
                    PerformanceMeasure: bindings.PerformanceMeasure,
                };
        } else if (url !== undefined) {
            meta.dirname = dirname;
            meta.filename = filename;
            meta.url = url;
        }
        return meta;
    };
    __nonaRegexpVm.createNamespace = (names, getters) => {
        var target = objectCreate(null),
            lookup = objectCreate(null),
            keys = [];
        for (var i = 0; i < names.length; i++) {
            defineProperty(target, names[i], {
                value: undefined,
                writable: true,
                enumerable: true,
                configurable: false,
            });
            lookup[names[i]] = getters[i];
            append(keys, names[i]);
        }
        defineProperty(target, toStringTagSymbol, {
            value: "Module",
            writable: false,
            enumerable: false,
            configurable: false,
        });
        preventExtensions(target);
        // These private helpers need no constructor prototypes per namespace.
        var exported = (key) =>
            typeof key === "string" && hasOwn.call(lookup, key);
        var ownDescriptor = (key) => ({
            value: lookup[key](),
            writable: true,
            enumerable: true,
            configurable: false,
        });
        return proxyCreate(target, {
            get(t, key) {
                if (typeof key === "symbol") return reflectGet(t, key);
                return exported(key) ? lookup[key]() : undefined;
            },
            set() {
                return false;
            },
            has(t, key) {
                return typeof key === "symbol" ? key in t : exported(key);
            },
            deleteProperty(t, key) {
                return typeof key === "symbol"
                    ? reflectDelete(t, key)
                    : !exported(key);
            },
            getOwnPropertyDescriptor(t, key) {
                if (typeof key === "symbol") return reflectGetOwn(t, key);
                return exported(key) ? ownDescriptor(key) : undefined;
            },
            defineProperty(t, key, descriptor) {
                if (typeof key === "symbol")
                    return reflectDefine(t, key, descriptor);
                if (!exported(key)) return false;
                var current = ownDescriptor(key);
                if (
                    descriptor.configurable === true ||
                    descriptor.enumerable === false ||
                    "get" in descriptor ||
                    "set" in descriptor ||
                    descriptor.writable === false
                )
                    return false;
                return "value" in descriptor
                    ? sameValue(descriptor.value, current.value)
                    : true;
            },
            ownKeys(t) {
                var result = [];
                for (var i = 0; i < keys.length; i++) append(result, keys[i]);
                append(result, toStringTagSymbol);
                return result;
            },
            getPrototypeOf() {
                return null;
            },
            setPrototypeOf(t, prototype) {
                return prototype === null;
            },
            isExtensible() {
                return false;
            },
            preventExtensions() {
                return true;
            },
        });
    };
    __nonaRegexpVm.registerModule = function (
        index,
        path,
        body,
        requests,
        namespace,
        specifiers,
        targets,
        linkError,
        aliases,
        namespaceFactory,
    ) {
        var resolved = objectCreate(null);
        for (var i = 0; i < specifiers.length; i++)
            resolved[specifiers[i]] = targets[i];
        moduleTable[index] = {
            path: path,
            body: body,
            requests: requests,
            namespace: namespace,
            namespaceFactory: namespaceFactory,
            instantiated: false,
            resolved: resolved,
            status: 0,
            dfsIndex: 0,
            dfsAncestorIndex: 0,
            error: undefined,
            failed: false,
            linkError: linkError,
        };
        modulePaths[path] = index;
        if (aliases)
            for (var i = 0; i < aliases.length; i++) {
                builtinModules[aliases[i]] = index;
                if (aliases[i] === "node:crypto") installWebCrypto();
            }
        if (path === "nona:internal/fetch") installFetch(index);
    };
    // The global crypto (Web Crypto) is node:crypto's webcrypto. The compiler
    // links node:crypto when a program names crypto (builtinModuleRequests),
    // and the module is evaluated on first access, as Node.js does.
    function installWebCrypto() {
        if (hasOwn.call(globalThis, "crypto")) return;
        var accessor = reflectGetOwn(
            {
                get crypto() {
                    return __nonaRegexpVm.getBuiltinModule("node:crypto")
                        .webcrypto;
                },
            },
            "crypto",
        );
        accessor.enumerable = true;
        defineProperty(globalThis, "crypto", accessor);
    }
    function installFetch(index) {
        if (hasOwn.call(globalThis, "fetch")) return;
        var accessor = reflectGetOwn(
            {
                get fetch() {
                    var failure = graphLinkError(index, objectCreate(null));
                    if (failure !== undefined) throw new SyntaxError(failure);
                    evaluateModule(index);
                    return moduleTable[index].namespace.default;
                },
                set fetch(value) {
                    defineProperty(globalThis, "fetch", {
                        value: value,
                        writable: true,
                        enumerable: true,
                        configurable: true,
                    });
                },
            },
            "fetch",
        );
        accessor.enumerable = true;
        defineProperty(globalThis, "fetch", accessor);
    }
    var scriptRecord;
    __nonaRegexpVm.registerScript = function (path, specifiers, targets) {
        var resolved = objectCreate(null);
        for (var i = 0; i < specifiers.length; i++)
            resolved[specifiers[i]] = targets[i];
        scriptRecord = { path: path, resolved: resolved };
    };
    function resolveSpecifier(specifier, referrerPath) {
        if (!(
            specifier.slice(0, 2) === "./" ||
            specifier.slice(0, 3) === "../" ||
            specifier.slice(0, 1) === "/"
        ))
            return undefined;
        var parts = [],
            segments = specifier.split("/"),
            i;
        if (specifier.slice(0, 1) !== "/") {
            var base = referrerPath.split("/");
            for (i = 1; i < base.length - 1; i++) append(parts, base[i]);
        }
        for (i = 0; i < segments.length; i++) {
            var segment = segments[i];
            if (segment === "" || segment === ".") continue;
            if (segment === "..")
                parts.length = parts.length > 0 ? parts.length - 1 : 0;
            else append(parts, segment);
        }
        return "/" + parts.join("/");
    }
    // Replaced by the asynchronous module evaluation (top-level-await.js).
    core.evaluateImport = function (target, promise) {
        try {
            evaluateModule(target);
        } catch (error) {
            settle(promise, 2, error);
            return;
        }
        resolvePromise(promise, moduleTable[target].namespace);
    };
    __nonaRegexpVm.dynamicImport = function (specifier, referrer, requireSync) {
        // Use one entry point so ESM-only programs do not allocate a second
        // function at startup. Only generated require getters pass this flag.
        if (requireSync) {
            var index = moduleTable[referrer].resolved[specifier],
                record = moduleTable[index];
            // Even a graph already evaluated by import() may be async.
            if (record.status !== 2 || !record.requiredSync) {
                var seen = objectCreate(null),
                    failure = graphLinkError(index, seen, true);
                if (failure !== undefined) throw new SyntaxError(failure);
                // Only the require getter uses this sentinel. The caller
                // supplies both native filenames in ERR_REQUIRE_ASYNC_MODULE.
                if (seen.hasTLA) return undefined;
                if (seen.cycle !== undefined) {
                    var cycle = new Error(
                        "Cannot require() ES Module " +
                            seen.cycle +
                            " in a cycle.",
                    );
                    cycle.code = "ERR_REQUIRE_CYCLE_MODULE";
                    throw cycle;
                }
                record.requiredSync = true;
            }
            evaluateModule(index);
            return record.namespace;
        }
        var promise = newPromise();
        try {
            if (typeof specifier === "symbol")
                throw new TypeError(
                    "Cannot convert a Symbol value to a string",
                );
            var text = String(specifier);
            var target,
                record = referrer >= 0 ? moduleTable[referrer] : scriptRecord;
            if (record && hasOwn.call(record.resolved, text))
                target = record.resolved[text];
            else if (record) {
                var path = resolveSpecifier(text, record.path);
                if (path !== undefined && hasOwn.call(modulePaths, path))
                    target = modulePaths[path];
            }
        } catch (error) {
            settle(promise, 2, error);
            return promise;
        }
        // Report resolution and link failures asynchronously, before the
        // evaluation job of a subsequent import runs its module body.
        enqueueCallback(function () {
            try {
                if (target === undefined) {
                    var missing = new Error(
                        "Cannot find module '" +
                            text +
                            "'" +
                            (record
                                ? " from " +
                                  (record.path.slice(-9) === "?commonjs"
                                      ? record.path.slice(0, -9)
                                      : record.path)
                                : "") +
                            ". Check the specifier and include the target at build time",
                    );
                    missing.code = "ERR_MODULE_NOT_FOUND";
                    throw missing;
                }
                var failure = graphLinkError(target, objectCreate(null));
                if (failure !== undefined) throw new SyntaxError(failure);
                enqueueCallback(function () {
                    core.evaluateImport(target, promise);
                });
            } catch (error) {
                settle(promise, 2, error);
            }
        });
        return promise;
    };
})();
