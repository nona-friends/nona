__nonaPromiseDrainJobs = (function (fullDrain) {
    // Cloned realms (Test262) have no host primitives; they share the first realm's loop.
    if (typeof __nonaHostNow !== "function") return fullDrain;
    // fullDrain (process.js) also decides whether the program is done
    // (beforeExit, exit); after a callback only the tick and job queues are
    // flushed, and fullDrain runs when the loop finds nothing left (quit).
    var drain =
        typeof __nonaRegexpVm.flushTicks === "function"
            ? __nonaRegexpVm.flushTicks
            : fullDrain;
    var hostNow = __nonaHostNow,
        hostWait = __nonaHostWait;
    // Internal receive deadlines share the scheduler clock, independent of
    // application changes to the public performance object.
    __nonaRegexpVm.receiveNow = hostNow;
    delete globalThis.__nonaHostNow;
    delete globalThis.__nonaHostWait;
    var defineProperty = Object.defineProperty,
        hasOwn = Object.prototype.hasOwnProperty,
        reflectApply = Reflect.apply,
        floor = Math.floor,
        ceil = Math.ceil,
        toNumber = Number;
    var enqueueJob = __nonaRegexpVm.enqueueJob;
    var MapConstructor = Map,
        mapGet = Map.prototype.get,
        mapSet = Map.prototype.set,
        mapDelete = Map.prototype["delete"],
        mapForEach = Map.prototype.forEach;
    var heap = [],
        active = new MapConstructor(),
        retired = 0,
        count = 0,
        referenced = 0,
        nextId = 1,
        seq = 0,
        origin = hostNow();
    var immediates = [],
        immediateHead = 0,
        immediateStates = new WeakMap();
    var immediateGet = WeakMap.prototype.get.bind(immediateStates),
        immediateSet = WeakMap.prototype.set.bind(immediateStates);
    __nonaRegexpVm.hasPendingTimers = function () {
        return referenced !== 0;
    };
    __nonaRegexpVm.activeTimerResources = function () {
        var resources = [];
        reflectApply(mapForEach, active, [
            function (timer) {
                if (timer.referenced)
                    append(
                        resources,
                        timer.immediate ? "Immediate" : "Timeout",
                    );
            },
        ]);
        return resources;
    };
    var nativeAppend =
        __nonaRegexpVm.append ||
        function (array, value) {
            defineProperty(array, array.length, {
                value: value,
                writable: true,
                enumerable: true,
                configurable: true,
            });
        };
    function append(array, value) {
        nativeAppend(array, value);
    }
    function less(x, y) {
        return x.when < y.when || (x.when === y.when && x.seq < y.seq);
    }
    function siftUp(i) {
        while (i > 0) {
            var p = floor((i - 1) / 2);
            if (!less(heap[i], heap[p])) return;
            var t = heap[i];
            heap[i] = heap[p];
            heap[p] = t;
            i = p;
        }
    }
    function siftDown(i) {
        var n = heap.length;
        for (;;) {
            var l = 2 * i + 1,
                r = l + 1,
                m = i;
            if (l < n && less(heap[l], heap[m])) m = l;
            if (r < n && less(heap[r], heap[m])) m = r;
            if (m === i) return;
            var t = heap[i];
            heap[i] = heap[m];
            heap[m] = t;
            i = m;
        }
    }
    function push(timer) {
        append(heap, timer);
        siftUp(heap.length - 1);
    }
    function pop() {
        var top = heap[0],
            last = heap[heap.length - 1];
        heap.length = heap.length - 1;
        if (heap.length > 0) {
            heap[0] = last;
            siftDown(0);
        }
        return top;
    }
    function retireTimer(timer, compactHeap) {
        reflectApply(mapDelete, active, [timer.id]);
        count--;
        if (timer.referenced) referenced--;
        // Map keeps its insertion-order records after entries are deleted.
        // Rebuild this private registry when retired records dominate its live
        // entries, keeping a small allowance to amortize the copying cost.
        retired++;
        if (retired > 64 && retired > count) {
            var registry = new MapConstructor();
            reflectApply(mapForEach, active, [
                function (record, id) {
                    reflectApply(mapSet, registry, [id, record]);
                },
            ]);
            active = registry;
            retired = 0;
        }
        // Cancelled heap timers are removed lazily; rebuild when they dominate.
        if (!compactHeap || heap.length <= 64 || heap.length <= 2 * count)
            return;
        var live = [];
        for (var i = 0; i < heap.length; i++)
            if (!heap[i].cancelled) append(live, heap[i]);
        heap = live;
        for (var j = floor(heap.length / 2) - 1; j >= 0; j--) siftDown(j);
    }
    function delayOf(delay) {
        delay = toNumber(delay);
        return delay >= 1 && delay <= 2147483647 ? delay : 1;
    }
    function schedule(callback, delay, args, repeat, unreferenced) {
        if (typeof callback !== "function")
            throw new TypeError(
                'The "callback" argument must be of type function',
            );
        var context = __nonaRegexpVm.asyncContext;
        var d = delayOf(delay),
            id = nextId++;
        var timer = {
            id: id,
            when: hostNow() + d,
            seq: ++seq,
            delay: d,
            callback: callback,
            args: args,
            repeat: repeat,
            cancelled: false,
            referenced: !unreferenced,
            context: context ? context.activeRecord : undefined,
        };
        reflectApply(mapSet, active, [id, timer]);
        count++;
        if (timer.referenced) referenced++;
        push(timer);
        return id;
    }
    function rest(list) {
        var args = [];
        for (var i = 2; i < list.length; i++) append(args, list[i]);
        return args;
    }
    function cancel(id) {
        if (typeof id !== "number" && typeof id !== "string") return;
        var timer = reflectApply(mapGet, active, [toNumber(id)]);
        if (timer === undefined) return;
        timer.cancelled = true;
        retireTimer(timer, true);
    }
    function setTimeout(callback, delay) {
        return schedule(callback, delay, rest(arguments), false);
    }
    function setInterval(callback, delay) {
        return schedule(callback, delay, rest(arguments), true);
    }
    function clearTimeout(id) {
        cancel(id);
    }
    function clearInterval(id) {
        cancel(id);
    }
    function immediateState(handle) {
        var state = immediateGet(handle);
        if (!state) throw new TypeError("Invalid Immediate receiver");
        return state;
    }
    function Immediate() {}
    function immediateRef() {
        var state = immediateState(this);
        if (!state.cancelled && !state.referenced) {
            state.referenced = true;
            referenced++;
        }
        return this;
    }
    function immediateUnref() {
        var state = immediateState(this);
        if (!state.cancelled && state.referenced) {
            state.referenced = false;
            referenced--;
        }
        return this;
    }
    function immediateHasRef() {
        return immediateState(this).referenced;
    }
    function clearImmediate(handle) {
        if (
            (typeof handle !== "object" && typeof handle !== "function") ||
            handle === null
        )
            return;
        var state = immediateGet(handle);
        if (!state || state.cancelled) return;
        state.cancelled = true;
        retireTimer(state);
        state.referenced = false;
    }
    function immediateDispose() {
        clearImmediate(this);
    }
    function immediateMethod(key, value) {
        defineProperty(Immediate.prototype, key, {
            value: value,
            writable: true,
            configurable: true,
        });
    }
    immediateMethod("ref", immediateRef);
    immediateMethod("unref", immediateUnref);
    immediateMethod("hasRef", immediateHasRef);
    immediateMethod(Symbol.dispose, immediateDispose);
    function setImmediate(callback) {
        if (typeof callback !== "function") {
            var error = new TypeError(
                'The "callback" argument must be of type function',
            );
            error.code = "ERR_INVALID_ARG_TYPE";
            throw error;
        }
        var args = [];
        for (var i = 1; i < arguments.length; i++) append(args, arguments[i]);
        var context = __nonaRegexpVm.asyncContext,
            handle = new Immediate(),
            id = nextId++;
        var state = {
            id: id,
            callback: callback,
            args: args,
            repeat: false,
            immediate: true,
            handle: handle,
            cancelled: false,
            referenced: true,
            context: context ? context.activeRecord : undefined,
        };
        immediateSet(handle, state);
        reflectApply(mapSet, active, [id, state]);
        count++;
        referenced++;
        append(immediates, state);
        return handle;
    }
    __nonaRegexpVm.scheduleUnreferencedTimeout = function (callback, delay) {
        return schedule(callback, delay, [], false, true);
    };
    __nonaRegexpVm.scheduleUnreferencedInterval = function (callback, delay) {
        return schedule(callback, delay, [], true, true);
    };
    function queueMicrotask(callback) {
        if (typeof callback !== "function")
            throw new TypeError(
                'The "callback" argument must be of type function',
            );
        var context = __nonaRegexpVm.asyncContext;
        // Without async_hooks there is no context to carry: the callback is
        // the job (no closure per call).
        if (context === undefined) {
            enqueueJob(callback);
            return;
        }
        var snapshot = context.activeRecord;
        enqueueJob(function () {
            var active = __nonaRegexpVm.asyncContext,
                previous = active ? active.activeRecord : undefined,
                captured =
                    snapshot || (active ? active.defaultRecord : undefined);
            try {
                if (active && captured !== previous)
                    active.runCapturedNullary(captured, callback);
                else callback();
            } finally {
                if (!active) {
                    active = __nonaRegexpVm.asyncContext;
                    previous = active ? active.defaultRecord : undefined;
                }
                if (active && active.activeRecord !== previous)
                    active.restoreRecord(previous);
            }
        });
    }
    function now() {
        return hostNow() - origin;
    }
    var performance = {};
    defineProperty(performance, "now", {
        value: now,
        writable: true,
        enumerable: true,
        configurable: true,
    });
    var timeOrigin = Date.now() - now();
    var entries = [];
    class PerformanceEntry {
        constructor(name, entryType, startTime, duration, detail) {
            defineProperty(this, "name", {
                value: String(name),
                enumerable: true,
                configurable: true,
            });
            defineProperty(this, "entryType", {
                value: entryType,
                enumerable: true,
                configurable: true,
            });
            defineProperty(this, "startTime", {
                value: startTime,
                enumerable: true,
                configurable: true,
            });
            defineProperty(this, "duration", {
                value: duration,
                enumerable: true,
                configurable: true,
            });
            defineProperty(this, "detail", {
                value: detail === undefined ? null : detail,
                enumerable: true,
                configurable: true,
            });
        }
        toJSON() {
            return {
                name: this.name,
                entryType: this.entryType,
                startTime: this.startTime,
                duration: this.duration,
                detail: this.detail,
            };
        }
    }
    class PerformanceMark extends PerformanceEntry {
        constructor(name, options) {
            var startTime =
                options && options.startTime !== undefined
                    ? toNumber(options.startTime)
                    : now();
            super(name, "mark", startTime, 0, options && options.detail);
        }
    }
    class PerformanceMeasure extends PerformanceEntry {}
    function markTime(name) {
        for (var i = entries.length - 1; i >= 0; i--) {
            if (entries[i].entryType === "mark" && entries[i].name === name)
                return entries[i].startTime;
        }
        var error = new SyntaxError(
            'The "' + name + '" performance mark has not been set',
        );
        error.code = "ERR_INVALID_PERFORMANCE_MARK";
        throw error;
    }
    function timeOf(value, fallback) {
        if (value === undefined) return fallback;
        if (typeof value === "number") return value;
        return markTime(String(value));
    }
    function mark(name, options) {
        var entry = new PerformanceMark(name, options);
        entries.push(entry);
        return entry;
    }
    function measure(name, startOrOptions, endMark) {
        var start, end, detail;
        if (startOrOptions !== null && typeof startOrOptions === "object") {
            var hasStart = startOrOptions.start !== undefined,
                hasEnd = startOrOptions.end !== undefined,
                duration = startOrOptions.duration;
            detail = startOrOptions.detail;
            if (duration !== undefined && hasStart && hasEnd)
                throw new TypeError(
                    'The "options" argument cannot have start, end and duration together',
                );
            if (hasStart) {
                start = timeOf(startOrOptions.start);
                end = hasEnd
                    ? timeOf(startOrOptions.end)
                    : duration !== undefined
                      ? start + toNumber(duration)
                      : now();
            } else if (hasEnd) {
                end = timeOf(startOrOptions.end);
                start = duration !== undefined ? end - toNumber(duration) : 0;
            } else {
                end = now();
                start = duration !== undefined ? end - toNumber(duration) : 0;
            }
        } else {
            end = timeOf(endMark, now());
            start = timeOf(startOrOptions, 0);
        }
        var entry = new PerformanceMeasure(
            name,
            "measure",
            start,
            end - start,
            detail,
        );
        entries.push(entry);
        return entry;
    }
    function getEntries() {
        return entries.slice().sort(function (a, b) {
            return a.startTime - b.startTime;
        });
    }
    function clearEntries(type, name) {
        entries = entries.filter(function (entry) {
            return !(
                entry.entryType === type &&
                (name === undefined || entry.name === String(name))
            );
        });
    }
    var performanceMethods = {
        mark: mark,
        measure: measure,
        getEntries: getEntries,
        getEntriesByName: function (name, type) {
            name = String(name);
            return getEntries().filter(function (entry) {
                return (
                    entry.name === name &&
                    (type === undefined || entry.entryType === type)
                );
            });
        },
        getEntriesByType: function (type) {
            return getEntries().filter(function (entry) {
                return entry.entryType === type;
            });
        },
        clearMarks: function (name) {
            clearEntries("mark", name);
        },
        clearMeasures: function (name) {
            clearEntries("measure", name);
        },
        toJSON: function () {
            return {
                nodeTiming: {},
                timeOrigin: timeOrigin,
                eventLoopUtilization: {},
            };
        },
    };
    for (var methodName in performanceMethods) {
        defineProperty(performance, methodName, {
            value: performanceMethods[methodName],
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    defineProperty(performance, "timeOrigin", {
        value: timeOrigin,
        writable: true,
        enumerable: true,
        configurable: true,
    });
    function install(name, value) {
        defineProperty(globalThis, name, {
            value: value,
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    install("PerformanceEntry", PerformanceEntry);
    install("PerformanceMark", PerformanceMark);
    install("PerformanceMeasure", PerformanceMeasure);
    install("setTimeout", setTimeout);
    install("setInterval", setInterval);
    install("clearTimeout", clearTimeout);
    install("clearInterval", clearInterval);
    install("setImmediate", setImmediate);
    install("clearImmediate", clearImmediate);
    install("queueMicrotask", queueMicrotask);
    install("performance", performance);
    function run(timer) {
        if (timer.repeat) {
            timer.when = hostNow() + timer.delay;
            timer.seq = ++seq;
            push(timer);
        } else {
            retireTimer(timer);
            if (timer.immediate) {
                timer.cancelled = true;
                timer.referenced = false;
            }
        }
        var context = __nonaRegexpVm.asyncContext,
            previous = context ? context.activeRecord : undefined;
        var captured =
            timer.context || (context ? context.defaultRecord : undefined);
        try {
            if (context && captured && captured !== previous)
                context.runCaptured(
                    captured,
                    timer.callback,
                    timer.handle,
                    timer.args,
                );
            else reflectApply(timer.callback, timer.handle, timer.args);
        } catch (error) {
            if (typeof __nonaRegexpVm.dispatchUncaught !== "function")
                throw error;
            __nonaRegexpVm.dispatchUncaught(error, "uncaughtException");
        } finally {
            if (!context) {
                context = __nonaRegexpVm.asyncContext;
                previous = context ? context.defaultRecord : undefined;
            }
            if (context && context.activeRecord !== previous)
                context.restoreRecord(previous);
        }
    }
    function immediatePhase() {
        var limit = immediates.length;
        while (immediateHead < limit) {
            var state = immediates[immediateHead++];
            if (!state.cancelled) {
                run(state);
                serviceIO();
                drain();
                serviceIO();
            }
        }
        if (immediateHead === immediates.length) {
            immediates = [];
            immediateHead = 0;
        }
    }
    // Native I/O modules register a readiness
    // poller on first use: {active(), total(), poll(timeout), run(i)}. active()
    // counts what keeps the program alive, total() everything to watch, poll()
    // waits at most timeout ms (-1: forever) and returns the number of ready
    // entries, and run(i) dispatches one of them. Optional service() only pumps
    // native protocols without invoking application code or taking ready work.
    // Optional close() releases idle native resources at normal loop exit.
    // The hook stays installed so
    // that every module can register.
    var pollers = [],
        services = [],
        servicing = false,
        serviceAt = 0,
        livePollers = [],
        IO_SLICE = 10;
    defineProperty(globalThis, "__nonaIoLoop", {
        value: function (poller) {
            for (var i = 0; i < pollers.length; i++)
                if (pollers[i] === poller) return;
            append(pollers, poller);
            if (typeof poller.service === "function") append(services, poller);
        },
        writable: true,
        configurable: true,
    });
    function networkAlive() {
        for (var i = 0; i < pollers.length; i++)
            if (pollers[i].active() > 0) return true;
        return false;
    }
    function ioWatching() {
        for (var i = 0; i < pollers.length; i++)
            if (pollers[i].total() > 0) return true;
        return false;
    }
    __nonaRegexpVm.hasPendingNetworkIO = networkAlive;
    // Service-only hooks may pump native protocols, never dispatch JS or take
    // ready entries. Check elapsed time at callback/drain boundaries instead of
    // waiting for a complete mixed I/O/timer turn. No per-checkpoint allocation.
    function serviceIO() {
        if (services.length === 0 || servicing || hostNow() < serviceAt) return;
        servicing = true;
        try {
            for (var i = 0; i < services.length; i++) services[i].service();
        } finally {
            serviceAt = hostNow() + IO_SLICE;
            servicing = false;
        }
    }
    function runReady(poller, ready) {
        for (var i = 0; i < ready; i++) {
            try {
                poller.run(i);
            } catch (error) {
                if (typeof __nonaRegexpVm.dispatchUncaught !== "function")
                    throw error;
                __nonaRegexpVm.dispatchUncaught(error, "uncaughtException");
            }
            serviceIO();
            drain();
            serviceIO();
        }
    }
    // Only one poller can block. With several, the others are polled without
    // waiting first and the blocking wait is cut into short slices, so that no
    // poller starves while another one sleeps.
    // The pollers fire socket inactivity timeouts only when they are due
    // before the earliest timer: Node.js runs both from one timer queue.
    function pollNetwork(timeout) {
        // One poller (node:net alone): no list of the live ones.
        if (pollers.length === 1) {
            var only = pollers[0];
            if (only.total() === 0) {
                if (timeout !== 0) hostWait(timeout < 0 ? IO_SLICE : timeout);
                return;
            }
            var count = only.poll(
                timeout,
                heap.length > 0 ? heap[0].when - origin : Infinity,
            );
            serviceIO();
            if (count > 0) runReady(only, count);
            return;
        }
        // Reuse only outside a nested poll. Keep the current enumeration stable
        // when callbacks register/dispose watches or reenter the loop.
        var live = livePollers;
        livePollers = null;
        if (live === null) live = [];
        try {
            for (var i = 0; i < pollers.length; i++)
                if (pollers[i].total() > 0) append(live, pollers[i]);
            if (live.length === 0) {
                if (timeout !== 0) hostWait(timeout < 0 ? IO_SLICE : timeout);
                return;
            }
            if (live.length > 1 && (timeout < 0 || timeout > IO_SLICE))
                timeout = IO_SLICE;
            var any = false;
            for (var j = 0; j < live.length; j++) {
                var ready = live[j].poll(
                    j === live.length - 1 && !any ? timeout : 0,
                    heap.length > 0 ? heap[0].when - origin : Infinity,
                );
                serviceIO();
                if (ready > 0) {
                    any = true;
                    runReady(live[j], ready);
                }
            }
        } finally {
            live.length = 0;
            livePollers = live;
        }
    }
    // Nothing is left to do: the full drain emits beforeExit and exit; work
    // scheduled by beforeExit (which counts as referenced) continues the loop.
    function quit() {
        fullDrain();
        var finished =
            referenced === 0 &&
            !networkAlive() &&
            !(
                typeof __nonaRegexpVm.hasPendingIO === "function" &&
                __nonaRegexpVm.hasPendingIO()
            );
        if (finished)
            for (var i = 0; i < pollers.length; i++) {
                var poller = pollers[i];
                if (!reflectApply(hasOwn, poller, ["close"])) continue;
                var close = poller.close;
                if (typeof close === "function")
                    reflectApply(close, poller, []);
            }
        return finished;
    }
    return function eventLoop() {
        drain();
        if (
            referenced === 0 &&
            !networkAlive() &&
            !(
                typeof __nonaRegexpVm.hasPendingIO === "function" &&
                __nonaRegexpVm.hasPendingIO()
            ) &&
            quit()
        )
            return;
        for (;;) {
            if (typeof __nonaRegexpVm.pumpSignals === "function") {
                try {
                    __nonaRegexpVm.pumpSignals();
                } catch (error) {
                    if (typeof __nonaRegexpVm.dispatchUncaught !== "function")
                        throw error;
                    __nonaRegexpVm.dispatchUncaught(error, "uncaughtException");
                }
                drain();
            }
            var pendingIO =
                typeof __nonaRegexpVm.hasPendingIO === "function" &&
                __nonaRegexpVm.hasPendingIO();
            var readableIO =
                typeof __nonaRegexpVm.hasReadableIO === "function" &&
                __nonaRegexpVm.hasReadableIO();
            while (heap.length > 0 && heap[0].cancelled) pop();
            if (readableIO && (referenced > 0 || pendingIO || networkAlive())) {
                __nonaRegexpVm.pumpIO();
                serviceIO();
                drain();
                serviceIO();
                pendingIO = __nonaRegexpVm.hasPendingIO();
                readableIO = __nonaRegexpVm.hasReadableIO();
            }
            if (
                ioWatching() &&
                (heap.length === 0 || heap[0].when > hostNow())
            ) {
                pollNetwork(0);
                pendingIO =
                    typeof __nonaRegexpVm.hasPendingIO === "function" &&
                    __nonaRegexpVm.hasPendingIO();
                readableIO =
                    typeof __nonaRegexpVm.hasReadableIO === "function" &&
                    __nonaRegexpVm.hasReadableIO();
            }
            if (heap.length === 0) {
                if (
                    immediateHead < immediates.length &&
                    (referenced > 0 || pendingIO || networkAlive())
                ) {
                    immediatePhase();
                    continue;
                }
                if (networkAlive()) {
                    var watchingSignals =
                        typeof __nonaRegexpVm.hasSignalWatches === "function" &&
                        __nonaRegexpVm.hasSignalWatches();
                    pollNetwork(pendingIO || watchingSignals ? 5 : -1);
                    continue;
                }
                if (pendingIO) {
                    hostWait(5);
                    continue;
                }
                if (quit()) return;
                continue;
            }
            var timer = heap[0];
            if (timer.cancelled) {
                pop();
                continue;
            }
            var remaining = timer.when - hostNow();
            if (remaining > 0) {
                if (referenced === 0 && !pendingIO && !networkAlive()) {
                    if (quit()) return;
                    continue;
                }
                if (immediateHead < immediates.length) {
                    immediatePhase();
                    continue;
                }
                var signals =
                        typeof __nonaRegexpVm.hasSignalWatches === "function" &&
                        __nonaRegexpVm.hasSignalWatches(),
                    timeout =
                        readableIO || signals
                            ? Math.min(5, ceil(remaining))
                            : ceil(remaining);
                if (ioWatching()) pollNetwork(timeout);
                else hostWait(timeout);
                continue;
            }
            // Finish timers already due in this phase even if its last reference expires.
            var phaseTime = hostNow();
            while (heap.length > 0) {
                timer = heap[0];
                if (timer.cancelled) {
                    pop();
                    continue;
                }
                if (timer.when > phaseTime) break;
                pop();
                run(timer);
                serviceIO();
                drain();
                serviceIO();
            }
            if (immediateHead < immediates.length) immediatePhase();
            if (
                referenced === 0 &&
                !networkAlive() &&
                !(
                    typeof __nonaRegexpVm.hasPendingIO === "function" &&
                    __nonaRegexpVm.hasPendingIO()
                ) &&
                quit()
            )
                return;
            // A repeating callback can take longer than its interval. Give
            // native I/O one nonblocking turn after each due-timer batch even
            // when the next timer is already overdue (modeless GUI, #649).
            // Preserve the exit decision above for unreferenced I/O watches.
            if (ioWatching()) pollNetwork(0);
        }
    };
})(__nonaPromiseDrainJobs);
