// Bounded bench-only reader for QEMU -d in_asm,exec,nochain. Labels add no
// instructions. Site IDs are local to one map, never a persistent profile.
// The arity fixtures read process.env.CALL_TARGET. Importing all runner
// variables adds unrelated environment initialization to a bounded trace.
export const traceEnvironment = Object.freeze({
    PATH: "/usr/bin:/bin",
    LC_ALL: "C",
    CALL_TARGET: "",
});

export function traceReader(symbols) {
    const events = new Map();
    const lookups = new Map(),
        methods = new Map(),
        guards = new Map();
    for (const [name, address] of Object.entries(symbols)) {
        const lookup = /^(.*?)\$callbench\.lookup\.([^$]+)\$(.+)$/.exec(name);
        const method =
            /^(.*?)\$callbench\.method\.(enter|fast|fallback)\$(.+)$/.exec(
                name,
            );
        const guard = /^(.*?)\$callbench\.guard\.(enter|hit)\$(.+)$/.exec(name);
        let event;
        if (lookup) {
            const id = name;
            lookups.set(id, {
                id,
                key: lookup[2],
                entries: 0,
                methodEntries: 0,
                methodMisses: 0,
                methodBypasses: 0,
                slowLookups: 0,
            });
            event = { kind: "lookup", id };
        } else if (method) {
            const id = `${method[1]}$${method[3]}`;
            if (!methods.has(id))
                methods.set(id, { id, entries: 0, fast: 0, fallback: 0 });
            event = { kind: method[2], id };
        } else if (guard) {
            const id = `${guard[1]}$${guard[3]}`;
            if (!guards.has(id)) guards.set(id, { id, entries: 0, hits: 0 });
            event = { kind: "guard", phase: guard[2], id };
        } else if (name === "rt.icMethod") event = { kind: "methodEntry" };
        else if (name === "rt.icMethod.callbenchBypass")
            event = { kind: "methodBypass" };
        else if (name === "rt.icMethod.callbenchMiss")
            event = { kind: "methodMiss" };
        else if (name === "rt.icGet.callbenchSlow")
            event = { kind: "slowLookup" };
        if (event) events.set(address, [...(events.get(address) ?? []), event]);
    }
    const addresses = [...events.keys()].sort((a, b) => a - b);
    const blocks = new Map();
    let building, blockStart, bytePC, currentLookup;
    let executions = 0;
    const checkBytes = () => {
        if (bytePC !== undefined && bytePC === blockStart)
            throw new Error("empty byte trace translation block");
    };
    return {
        // QEMU 8.2 filters on the first PC of a translation block, for
        // disassembly and execution alike. An x86 block has at most 512
        // instructions of at most 15 bytes each. Include the full lookback
        // even when a mapped event is the last instruction in the block.
        addressFilter() {
            if (!addresses.length) throw new Error("no trace sites");
            const ranges = [];
            for (const pc of addresses) {
                if (!Number.isSafeInteger(pc) || pc < 0)
                    throw new Error("invalid trace address");
                const lo = Math.max(0, pc - 512 * 15);
                const last = ranges.at(-1);
                if (last && lo <= last.hi + 1) last.hi = pc;
                else ranges.push({ lo, hi: pc });
            }
            return ranges.map(({ lo, hi }) => `${lo}..${hi}`).join(",");
        },
        line(line) {
            if (line.startsWith("IN:")) {
                checkBytes();
                building = [];
                blockStart = bytePC = undefined;
                return;
            }
            const byteStart = /^0x([0-9a-f]+):\s*$/i.exec(line);
            if (byteStart) {
                if (!building || blockStart !== undefined)
                    throw new Error("unexpected byte trace translation block");
                blockStart = bytePC = parseInt(byteStart[1], 16);
                return;
            }
            if (line.startsWith("OBJD-T:")) {
                const bytes = /^OBJD-T: ([0-9a-f]+)\s*$/i.exec(line)?.[1];
                if (bytePC === undefined || !bytes || bytes.length % 2)
                    throw new Error("invalid byte trace payload");
                // QEMU's fallback prints all TB bytes in consecutive 32-byte
                // chunks. Every mapped label is an instruction boundary; only
                // its presence in this half-open TB range matters, not decoding.
                const end = bytePC + bytes.length / 2;
                for (const pc of addresses) {
                    if (pc >= end) break;
                    if (pc >= bytePC) building.push(pc);
                }
                bytePC = end;
                blocks.set(blockStart, building);
                return;
            }
            const instruction = /^0x([0-9a-f]+):/i.exec(line);
            if (instruction && building) {
                if (bytePC !== undefined)
                    throw new Error("mixed disassembly and byte trace payload");
                const address = parseInt(instruction[1], 16);
                blockStart ??= address;
                building.push(address);
                blocks.set(blockStart, building);
                return;
            }
            const trace = /^Trace \d+:.*\[[^/]+\/([0-9a-f]+)\//i.exec(line);
            if (!trace) return;
            checkBytes();
            const address = parseInt(trace[1], 16);
            const block = blocks.get(address);
            if (!block)
                throw new Error(`missing translation block ${trace[1]}`);
            executions++;
            for (const pc of block)
                for (const event of events.get(pc) ?? []) {
                    if (event.kind === "lookup") {
                        currentLookup = lookups.get(event.id);
                        currentLookup.entries++;
                    } else if (event.kind === "methodEntry") {
                        if (currentLookup) currentLookup.methodEntries++;
                    } else if (event.kind === "methodBypass") {
                        if (currentLookup) currentLookup.methodBypasses++;
                    } else if (event.kind === "methodMiss") {
                        if (currentLookup) currentLookup.methodMisses++;
                    } else if (event.kind === "slowLookup") {
                        if (currentLookup) currentLookup.slowLookups++;
                    } else if (event.kind === "guard")
                        guards.get(event.id)[
                            event.phase === "enter" ? "entries" : "hits"
                        ]++;
                    else
                        methods.get(event.id)[
                            event.kind === "enter" ? "entries" : event.kind
                        ]++;
                }
        },
        result() {
            checkBytes();
            for (const entry of methods.values()) {
                if (entry.entries !== entry.fast + entry.fallback)
                    throw new Error(
                        `incomplete method guard trace: ${entry.id}`,
                    );
            }
            return {
                executions,
                lookups: [...lookups.values()],
                methods: [...methods.values()],
                guards: [...guards.values()].map((entry) => ({
                    ...entry,
                    misses: entry.entries - entry.hits,
                })),
            };
        },
    };
}
