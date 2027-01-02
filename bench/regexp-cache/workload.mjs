export const pairCounts = [1, 32, 255, 256, 257, 512];
export const accessPatterns = ["cyclic", "skewed", "hot-plus-one-off"];

// The default corpus has one source per pair. With sharedSources, groups of
// four pairs have identical sources but different exact flag strings.
export function boundaryWorkload(size, access, sharedSources = false) {
    if (!pairCounts.includes(size) || !accessPatterns.includes(access))
        throw new Error("Unknown RegExp cache workload");
    const flags = ["", "g", "i", "dg"];
    const pairs = Array.from({ length: size }, (_, index) => {
        const id = sharedSources ? Math.floor(index / flags.length) : index;
        return {
            source: `tag${id}:([a-z]+)`,
            flags: sharedSources ? flags[index % flags.length] : "g",
            subject: `prefix tag${id}:abc suffix`,
        };
    });
    const trace = [];
    const hot = Math.max(1, Math.min(8, Math.floor(size / 4)));
    if (access === "hot-plus-one-off") {
        for (let index = hot; index < size; index++) {
            for (let h = 0; h < hot; h++) trace.push(h, h);
            trace.push(index);
        }
        for (let h = 0; h < hot; h++) trace.push(h, h);
    } else {
        for (let round = 0; round < 3; round++) {
            for (let index = 0; index < size; index++) {
                if (access === "skewed") {
                    const h = (index + round) % hot;
                    trace.push(h, h, h, h);
                }
                trace.push(index);
            }
        }
    }
    return { size, access, sharedSources, pairs, trace };
}

export function* boundaryWorkloads() {
    for (const size of pairCounts)
        for (const access of accessPatterns)
            for (const sharedSources of [false, true])
                yield boundaryWorkload(size, access, sharedSources);
}

// Each generated program starts with a fresh core and issues exactly one
// compile lookup per trace entry. The same program can use an ordinary or a
// diagnostic core. The checksum depends on matching and captured text.
export function workloadSource(workload, vmSource, mode = "exec") {
    if (mode !== "exec" && mode !== "compile")
        throw new Error("Unknown RegExp cache operation");
    return `const vm=${vmSource};
const pairs=${JSON.stringify(workload.pairs)},trace=${JSON.stringify(workload.trace)};
const re={lastIndex:0};let check=0;
const started=performance.now();
for(const index of trace){
  const pair=pairs[index];
  ${
      mode === "compile"
          ? "check+=vm.compile(pair.source,pair.flags).groups;"
          : `re.lastIndex=0;
  const match=vm.exec(re,pair.subject,0,false,pair.source,pair.flags);
  if(match===null||match[1]!=='abc')throw new Error('RegExp cache checksum mismatch');
  check+=match.index+match[0].length+match[1].length;`
  }
}
const elapsedMs=performance.now()-started;
console.log(JSON.stringify({requests:trace.length,check,elapsedMs,profile:vm.diagnostics?vm.diagnostics.snapshot():null}));`;
}
