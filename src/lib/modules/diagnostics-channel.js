const registry = new Map();
export class Channel {
    constructor(name) {
        this.name = name;
        this.listeners = [];
        this.stores = new Map();
    }
    get hasSubscribers() {
        return this.listeners.length > 0 || this.stores.size > 0;
    }
    subscribe(fn) {
        if (typeof fn !== "function")
            throw new TypeError("Expected a subscriber");
        this.listeners.push(fn);
    }
    unsubscribe(fn) {
        const i = this.listeners.indexOf(fn);
        if (i < 0) return false;
        this.listeners.splice(i, 1);
        return true;
    }
    publish(message) {
        for (const fn of this.listeners.slice()) {
            try {
                fn(message, this.name);
            } catch (error) {
                process.nextTick(() => {
                    throw error;
                });
            }
        }
    }
    bindStore(store, transform) {
        this.stores.set(store, transform);
    }
    unbindStore(store) {
        return this.stores.delete(store);
    }
    runStores(message, fn, receiver, ...args) {
        let run = () => {
            this.publish(message);
            return Reflect.apply(fn, receiver, args);
        };
        for (const [store, transform] of this.stores) {
            const next = run;
            run = () =>
                store.run(transform ? transform(message) : message, next);
        }
        return run();
    }
}
export function channel(name) {
    if (typeof name !== "string" && typeof name !== "symbol")
        throw new TypeError("Invalid channel name");
    if (!registry.has(name)) registry.set(name, new Channel(name));
    return registry.get(name);
}
export function subscribe(name, fn) {
    channel(name).subscribe(fn);
}
export function unsubscribe(name, fn) {
    return channel(name).unsubscribe(fn);
}
export function hasSubscribers(name) {
    return registry.has(name) && registry.get(name).hasSubscribers;
}
const phases = ["start", "end", "asyncStart", "asyncEnd", "error"];
class TracingChannel {
    constructor(name) {
        for (const phase of phases) {
            this[phase] =
                typeof name === "string"
                    ? channel("tracing:" + name + ":" + phase)
                    : name[phase];
            if (!(this[phase] instanceof Channel))
                throw new TypeError("Invalid tracing channel");
        }
    }
    get hasSubscribers() {
        return phases.some((key) => this[key].hasSubscribers);
    }
    subscribe(handlers) {
        for (const key of phases)
            if (handlers[key]) this[key].subscribe(handlers[key]);
    }
    unsubscribe(handlers) {
        let ok = true;
        for (const key of phases)
            if (handlers[key] && !this[key].unsubscribe(handlers[key]))
                ok = false;
        return ok;
    }
    traceSync(fn, context = {}, receiver, ...args) {
        if (!this.hasSubscribers) return Reflect.apply(fn, receiver, args);
        return this.start.runStores(context, () => {
            try {
                context.result = Reflect.apply(fn, receiver, args);
                return context.result;
            } catch (error) {
                context.error = error;
                this.error.publish(context);
                throw error;
            } finally {
                this.end.publish(context);
            }
        });
    }
}
export function tracingChannel(name) {
    return new TracingChannel(name);
}
export default {
    Channel,
    channel,
    subscribe,
    unsubscribe,
    hasSubscribers,
    tracingChannel,
};
