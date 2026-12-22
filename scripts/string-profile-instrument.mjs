// Patches a COPY of a built compiler, never src/ or the timing compiler.
// Exact anchors deliberately reject integration/source drift (notably #713).
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const nativeCounters = [
    "allocCalls",
    "allocPayloadBytes",
    "copyBytes",
    "copyUnits",
    "concatCopyUnits",
    "flattenCopyUnits",
    "builderCopyUnits",
    "builderUnitStores",
    "heapAllocCalls",
    "heapAllocBytes",
    "heapReAllocCalls",
    "heapReAllocBytes",
    "virtualAllocCalls",
    "virtualAllocBytes",
    "concat",
    "concatLazy",
    "flatten",
    "caseInputUnits",
    "caseCodePoints",
];

export function replaceOnce(source, anchor, replacement) {
    const first = source.indexOf(anchor);
    if (first < 0 || source.indexOf(anchor, first + anchor.length) >= 0)
        throw new Error(
            "Diagnostic anchor missing or ambiguous: " + anchor.slice(0, 100),
        );
    return (
        source.slice(0, first) +
        replacement +
        source.slice(first + anchor.length)
    );
}

// Preserve every register; no calls, allocations or safepoints. The temporary
// push is paired before any stack-relative access in the original routine.
const bump = (name, amount = "1") => `
    a.push("rax");
    a.load("rax", {rip: "profile.${name}"});
    a.add("rax", ${amount});
    a.store({rip: "profile.${name}"}, "rax");
    a.pop("rax");
`;

export function instrumentSources(input) {
    const sources = { ...input };
    const patch = (file, anchor, replacement) => {
        sources[file] = replaceOnce(sources[file], anchor, replacement);
    };
    // Count raw OS allocation requests separately from managed payload requests.
    // Instrument fn and raw after construction. The pinned compiler builds
    // both directly. The JSON diagnostic compiler shares a factory instead.
    const abi = sources["runtime/abi.js"];
    const direct = "const a = createAssembler(name);";
    const shared = "const a = this.assembler(name);";
    const assembler = abi.includes(shared) ? shared : direct;
    if (
        abi.split(assembler).length !== 3 ||
        (assembler === shared && abi.split(direct).length !== 2)
    )
        throw new Error("Diagnostic assembler anchor drift");
    sources["runtime/abi.js"] = sources["runtime/abi.js"].replaceAll(
        assembler,
        assembler +
            `
        const callImport=a.callImport.bind(a);
        a.callImport=(...args)=>{
            if(args[0]==='HeapAlloc'){${bump("heapAllocCalls")}${bump("heapAllocBytes", '"r8"')}}
            if(args[0]==='HeapReAlloc'){${bump("heapReAllocCalls")}${bump("heapReAllocBytes", '"r9"')}}
            if(args[0]==='VirtualAlloc'){${bump("virtualAllocCalls")}${bump("virtualAllocBytes", '"rdx"')}}
            return callImport(...args);
        };
    `,
    );
    patch(
        "runtime/abi.js",
        "const p = a.offset;",
        `const p = a.offset;
        if(name === "rt.alloc") { ${bump("allocCalls")} ${bump("allocPayloadBytes", '"rcx"')} }
        for(const [routine,counter] of [["rt.concat","concat"],["rt.concatLazy","concatLazy"],["rt.flattenValue","flatten"]])
            if(name === routine) { ${bump('" + counter + "')} }
    `,
    );
    const memory = "export function emitMemory(b) {";
    patch(
        "runtime/memory.js",
        memory,
        memory +
            nativeCounters
                .map(
                    (name) =>
                        `\nb.data("profile.${name}",new Uint8Array(8),".data");`,
                )
                .join(""),
    );
    // Count the raw allocator's successful fast path only: the slow path calls
    // rt.alloc and is already counted there. Count requested payload bytes.
    patch(
        "runtime/memory.js",
        'a.add("rax", H.size);\n        a.ret();',
        `${bump("allocCalls")}${bump("allocPayloadBytes", '"rcx"')}a.add("rax", H.size);\n        a.ret();`,
    );
    for (const [routine, counter] of [
        ["copyBytes", "copyBytes"],
        ["copyUnits", "copyUnits"],
    ]) {
        const anchor = `b.fn("rt.${routine}", ${routine === "copyBytes" ? 56 : 40}, (a) => {`;
        patch("runtime/strings.js", anchor, anchor + bump(counter, '"r8"'));
    }
    patch(
        "runtime/strings.js",
        'a.load("r8", { base: "rdx" });\n            a.add("r8", "r8");',
        `a.load("r8", { base: "rdx" });${bump("concatCopyUnits", '"r8"')}\n            a.add("r8", "r8");`,
    );
    patch(
        "runtime/strings.js",
        'a.label(leaf);\n        a.load("r8", { base: "r10" });',
        `a.label(leaf);\n        a.load("r8", { base: "r10" });${bump("flattenCopyUnits", '"r8"')}`,
    );
    patch(
        "runtime/string-builder.js",
        "const copyUnits = (a) => {",
        "const copyUnits = (a) => {" + bump("builderCopyUnits", '"r9"'),
    );
    for (const register of ["rax", "rdx", "r8"]) {
        const anchor = `a.store({ base: "r11" }, "${register}", 16);`;
        patch(
            "runtime/string-builder.js",
            anchor,
            bump("builderUnitStores") + anchor,
        );
    }
    // v0.38.0 emits casing in string-builtins. The current compiler keeps the
    // same native instructions and counter anchors in a separate module.
    const caseFile =
        sources["runtime/string-case.js"] !== undefined
            ? "runtime/string-case.js"
            : "runtime/string-builtins.js";
    patch(
        caseFile,
        'a.store(slot(160), "rax");\n            a.mov("r11", 0x15555555);',
        `a.store(slot(160), "rax");${bump("caseInputUnits", '"rax"')}\n            a.mov("r11", 0x15555555);`,
    );
    // bump(..., rax) cannot use rax as both amount and accumulator.
    sources[caseFile] = sources[caseFile].replace(
        bump("caseInputUnits", '"rax"'),
        'a.push("r11"); a.mov("r11","rax");' +
            bump("caseInputUnits", '"r11"') +
            'a.pop("r11");',
    );
    patch(
        caseFile,
        "a.label(lookup);",
        "a.label(lookup);" + bump("caseCodePoints"),
    );
    // The candidate's proven-ASCII path maps units directly (or returns the
    // unchanged input). The pinned baseline has only the Unicode loop above.
    if (sources[caseFile].includes("a.label(asciiReady);"))
        patch(
            caseFile,
            "a.label(asciiReady);",
            "a.label(asciiReady);" + bump("caseCodePoints", '"rdx"'),
        );
    patch(
        "runtime/process-source.js",
        '["heapSnapshot", "nona.internal", "heapSnapshot", "void(buf)"],',
        '["heapSnapshot", "nona.internal", "heapSnapshot", "void(buf)"],\n["profileSnapshot", "nona.internal", "profileSnapshot", "void(buf)"],',
    );
    patch(
        "runtime/process-memory.js",
        "export function emitProcessMemory(b) {",
        `export function emitProcessMemory(b) {
        b.fn("process.profileSnapshot.code",40,(a)=>{
            ${nativeCounters.map((name, i) => `a.load("rax",{rip:"profile.${name}"});a.store({base:"rcx",disp:${i * 8}},"rax");`).join("\n")}
            a.load("rax",{rip:"rt.blocks"});a.store({base:"rcx",disp:${nativeCounters.length * 8}},"rax");
            a.load("rax",{rip:"rt.liveBytes"});a.store({base:"rcx",disp:${(nativeCounters.length + 1) * 8}},"rax");
        });`,
    );
    return sources;
}

export function instrumentLibraries(input) {
    const sources = { ...input };
    let vm = sources.runtimeRegexpVm;
    const names = [
        "searchCalls",
        "candidates",
        "engineRuns",
        "captureArrays",
        "captureSlots",
        "resultArrays",
        "matchStringArrays",
        "matchRecords",
        "captureUnits",
        "replacementCollections",
        "replacementPieceArrays",
        "replacementMatches",
        "replacementCaptureArrays",
        "callbackArrays",
        "callbacks",
    ];
    vm = replaceOnce(
        vm,
        "(function(){",
        `(function(){\nvar profile={${names.map((n) => n + ":0").join(",")}};if(typeof __nonaRegexpVm==='function')__nonaRegexpVm.stringProfile=profile;`,
    );
    vm = replaceOnce(
        vm,
        "function search(compiled,stateSize,start,sticky){",
        "function search(compiled,stateSize,start,sticky){profile.searchCalls++;",
    );
    vm = replaceOnce(
        vm,
        "for(var candidate=start;candidate<=length;candidate++){",
        "for(var candidate=start;candidate<=length;candidate++){profile.candidates++;",
    );
    vm = replaceOnce(
        vm,
        "var end=run(0,candidate);",
        "profile.engineRuns++;var end=run(0,candidate);",
    );
    vm = replaceOnce(
        vm,
        "var stateSize=prepare(compiled,subject),result=[],at=start;",
        "profile.matchStringArrays++;var stateSize=prepare(compiled,subject),result=[],at=start;",
    );
    vm = replaceOnce(
        vm,
        "if(!collecting)return {end:end,captures:captures,start:start};",
        "if(!collecting){profile.matchRecords++;return {end:end,captures:captures,start:start};}",
    );
    for (const anchor of [
        "var captures=new PositionArray(compiled.groups*2+2);",
        "captures=new PositionArray(searchGroups*2+2);",
    ]) {
        vm = replaceOnce(
            vm,
            anchor,
            anchor +
                "profile.captureArrays++;profile.captureSlots+=captures.length;",
        );
    }
    vm = replaceOnce(
        vm,
        "var result=[slice(subject,matched.start,matched.end)],captures=matched.captures;",
        "profile.resultArrays++;var result=[slice(subject,matched.start,matched.end)],captures=matched.captures;",
    );
    vm = replaceOnce(
        vm,
        "append(result,begin===NONE?undefined:slice(subject,begin,captures[i*2+1]))",
        "if(begin!==NONE)profile.captureUnits+=captures[i*2+1]-begin;append(result,begin===NONE?undefined:slice(subject,begin,captures[i*2+1]))",
    );
    sources.runtimeRegexpVm = vm;
    let protocol = sources.runtimeRegexpProtocol;
    protocol = replaceOnce(
        protocol,
        "var results = [];",
        "__nonaRegexpVm.stringProfile.replacementCollections++;var results = [];",
    );
    protocol = replaceOnce(
        protocol,
        "var pieces = [],",
        "__nonaRegexpVm.stringProfile.replacementPieceArrays++;var pieces = [],",
    );
    protocol = replaceOnce(
        protocol,
        "var item = results[i],",
        "__nonaRegexpVm.stringProfile.replacementMatches++;__nonaRegexpVm.stringProfile.replacementCaptureArrays++;\nvar item = results[i],",
    );
    protocol = replaceOnce(
        protocol,
        "safe.replaceApply.call(",
        "(__nonaRegexpVm.stringProfile.callbacks++, safe.replaceApply).call(",
    );
    protocol = replaceOnce(
        protocol,
        "var args = [match];",
        "__nonaRegexpVm.stringProfile.callbackArrays++;var args = [match];",
    );
    sources.runtimeRegexpProtocol = protocol;
    const system = sources.runtimeProcessSystem;
    const fields = [...nativeCounters, "survivingBlocks", "survivingCellBytes"];
    sources.runtimeProcessSystem = system; // process-system is a template object.
    const raw = [...system.raw];
    raw[raw.length - 1] +=
        `\nvalue('__nonaStringProfile',function(words){host.profileSnapshot(words);return __nonaRegexpVm.stringProfile||{};});\n`;
    sources.runtimeProcessSystem = { raw };
    return sources;
}

export async function diagnosticCompiler(root, destination) {
    root = resolve(root);
    destination = resolve(destination);
    if (
        !destination.startsWith(root + "/") &&
        !destination.startsWith(root + "\\")
    )
        throw new Error("Diagnostic compiler must stay inside its checkout");
    cpSync(join(root, "dist"), join(destination, "dist"), {
        recursive: true,
        errorOnExist: true,
        force: false,
    });
    const files = [
        "runtime/abi.js",
        "runtime/memory.js",
        "runtime/strings.js",
        "runtime/string-builder.js",
        existsSync(join(destination, "dist/src/runtime/string-case.js"))
            ? "runtime/string-case.js"
            : "runtime/string-builtins.js",
        "runtime/process-memory.js",
        "runtime/process-source.js",
    ];
    const input = Object.fromEntries(
        files.map((file) => [
            file,
            readFileSync(join(destination, "dist/src", file), "utf8").replace(
                /\r\n/g,
                "\n",
            ),
        ]),
    );
    const patched = instrumentSources(input);
    for (const [file, source] of Object.entries(patched))
        writeFileSync(join(destination, "dist/src", file), source);
    const libraries = await import(
        pathToFileURL(join(root, "dist/src/lib/sources.generated.js")).href
    );
    const transformed = instrumentLibraries(libraries);
    writeFileSync(
        join(destination, "dist/src/lib/sources.generated.js"),
        Object.entries(transformed)
            .map(
                ([name, value]) =>
                    `export const ${name}=${JSON.stringify(value)};`,
            )
            .join("\n"),
    );
    return join(destination, "dist/cli.js");
}

// A separate entry imports this module BEFORE the benchmark. All counter and
// sampling overhead is confined to diagnostic executables, outside timing runs.
export const hookSource = `
const names=${JSON.stringify([...nativeCounters, "survivingBlocks", "survivingCellBytes"])};
const beforeWords=new Uint32Array(names.length*2),afterWords=new Uint32Array(names.length*2);
let beforeSource;
globalThis.__stringProfileStart=function(){beforeSource=JSON.parse(JSON.stringify(process.__nonaStringProfile(beforeWords)));process.__nonaStringProfile(beforeWords);};
globalThis.__stringProfileEnd=function(){
    const afterSource=process.__nonaStringProfile(afterWords);
    const delta={native:{},source:{}},after={native:{},source:{}};
    for(let i=0;i<names.length;i++){
        const start=beforeWords[i*2]+beforeWords[i*2+1]*4294967296,end=afterWords[i*2]+afterWords[i*2+1]*4294967296;
        after.native[names[i]]=end;delta.native[names[i]]=end-start;
    }
    for(const name of Object.keys(afterSource)){after.source[name]=afterSource[name];delta.source[name]=afterSource[name]-(beforeSource[name]||0);}
    console.log(JSON.stringify({diagnostic:{delta,after}}));
};
`;
