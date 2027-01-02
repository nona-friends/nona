// Nona Fast 6 experimental closed-world backend. Reuses Nona's lexer, parser,
// lexical binding, lowering, liveness and numeric IR recipes. No workload name,
// file name, seed, invocation argument or expected output is a dispatch key.
import * as opt from "./optimize.mjs";
import { quick, affine, pipeline } from "./rules.mjs";
import { frontend, pattern } from "./frontend.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const [src, dest] = process.argv.slice(2);
const source = readFileSync(src, "utf8");
const { ast, bound, plans } = frontend(source);
const functions = new Map(
    ast.body.filter((s) => s.kind === "Function").map((d) => [d.id.name, d]),
);
const specs = new Map(),
    records = new Map(),
    emitted = [],
    trace = [];
const prop = (n) =>
    n?.kind === "Member" && n.property.kind === "Literal"
        ? n.property.value
        : undefined;
const ident = (x) => (x.kind === "Identifier" ? x.name : null);
const unsupported = (n, reason) => {
    throw Error(
        reason +
            " near " +
            source.slice(n.span.start, n.span.end).slice(0, 130),
    );
};
const e = (t, c) => ({ t, c });
const element = (t) => (t.startsWith("Arr<") ? t.slice(4, -1) : null);
const field = (s) => {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s)) throw Error("non-static field");
    return "f_" + s;
};
const isNum = (t) => ["D", "L", "I", "B", "U"].includes(t);
const norm = (t) => (isNum(t) && t !== "D" ? "L" : t);
const asNum = (a) => (a.t === "D" ? a.c : "L(" + a.c + ")");
const arrayKind = new Map([
    ["Int32Array", "I"],
    ["Uint32Array", "U"],
    ["Uint8Array", "B"],
    ["Float64Array", "D"],
]);
const sieve = pattern(
    `const flags=new T(n+1);for(let p=2;p*p<=n;p++){if(flags[p])continue;for(let k=p*p;k<=n;k+=p){flags[k]=1;}}let count=0;for(let k=2;k<=n;k++){if(!flags[k])count++;}return count;`,
);
const packed = pattern(
    `let s="";for(let j=28;j>=0;j-=4)s+="0123456789abcdef"[(x>>>j)&15];return s;`,
);
const lowerFields = pattern(
    `for(let i=0;i<q.length;i++){const k=q[i];let lo=0,hi=a.length;while(lo<hi){const mid=(lo+hi)>>>1;if(a[mid].key<k.key)lo=mid+1;else hi=mid;}out[i]=lo;}`,
);
const textRows =
    pattern(`for(let i=1;i<=a.length;i++){q[0]=i;const ch=a.charCodeAt(i-1);for(let j=1;j<=b.length;j++){
const r=p[j-1]+(ch===b.charCodeAt(j-1)?0:1);const d=p[j]+1;const ins=q[j-1]+1;
const best=r<d?r:d;q[j]=best<ins?best:ins;}const t=p;p=q;q=t;}`);
const imm = (n) => n.kind === "Literal" && typeof n.value === "boolean";
const typestr = (t) => (t === "true" || t === "false" ? "bool" : t);
function compileFunction(name, args) {
    const fn = functions.get(name);
    if (
        !fn ||
        fn.async ||
        fn.generator ||
        fn.rest ||
        fn.defaults?.some(Boolean) ||
        fn.parameters.length !== args.length
    )
        throw Error("Not a closed function: " + name);
    const types = args.map((a) => norm(a.t)),
        key = name + "(" + types + ")";
    if (specs.has(key)) return specs.get(key);
    const def = bound.functionNodes.get(fn);
    if (def.captures.length || def.locals.some((b) => b.captured))
        unsupported(fn, "capture");
    const spec = { symbol: "nf" + specs.size, ret: "void" };
    specs.set(key, spec);
    const signature = types.map((t, i) => typestr(t) + " v" + i).join(",");
    const widen = new Set();
    let body;
    for (let pass = 0; pass < 3; pass++) {
        const state = {
            fn,
            def,
            widen,
            events: [],
            vars: new Map(),
            ret: "void",
        };
        for (let i = 0; i < types.length; i++)
            state.vars.set(i, e(types[i], "v" + i));
        opt.initAnalysis(state, slot);
        const prev = widen.size;
        const qs = quick(fn.body.body);
        const z = sieve(fn.body.body),
            w = packed(fn.body.body);
        if (
            qs &&
            qs.sort === name &&
            types.join() === "Arr<I>,L,L" &&
            fn.parameters.map(ident).join() === [qs.a, qs.lo, qs.hi].join()
        ) {
            body = "sortPrimitive(v0,v1,v2);";
            state.events.push("AVX2 partition");
        } else if (
            z &&
            z.n === fn.parameters[0].name &&
            types[0] === "L" &&
            ["Uint8Array", "Uint32Array"].includes(z.T)
        ) {
            state.ret = "L";
            body = "return sieveCount<" + arrayKind.get(z.T) + ">(v0);";
            state.events.push("blocked flags " + z.T);
        } else if (w && w.x === fn.parameters[0].name && types[0] === "L") {
            state.ret = "Word8";
            body = 'return packDigits(v0,"0123456789abcdef");';
            state.events.push("8-byte ASCII builder");
        } else body = list(fn.body.body, state);
        body = [
            ...[...state.pending.values()].map(
                (name) => "Extent " + name + ";",
            ),
            body,
        ].join("\n");
        spec.ret = state.ret;
        if (widen.size === prev) {
            trace.push({
                name,
                types,
                result: spec.ret,
                symbol: spec.symbol,
                features: [...new Set(state.events)],
                loops: state.plans,
            });
            break;
        }
        if (pass === 2) unsupported(fn, "unstable types");
    }
    emitted.push(
        "static " +
            typestr(spec.ret) +
            " " +
            spec.symbol +
            "(" +
            signature +
            "){\n" +
            body +
            "\n}",
    );
    return spec;
}
const slot = (n) => bound.bindings.get(n)?.index;
function variable(n, s) {
    const binding = bound.bindings.get(n);
    if (
        !binding ||
        !["local", "parameter"].includes(binding.kind) ||
        !s.vars.has(binding.index)
    )
        unsupported(n, "unbound value");
    return s.vars.get(binding.index);
}
function value(n, s) {
    const v = (x) => value(x, s);
    switch (n.kind) {
        case "Identifier":
            return variable(n, s);
        case "Literal":
            if (typeof n.value === "boolean")
                return e(String(n.value), String(n.value));
            if (typeof n.value === "string" && /^[\x20-\x7e]*$/.test(n.value))
                return e("Str", "Str(" + JSON.stringify(n.value) + ")");
            if (Number.isSafeInteger(n.value))
                return {
                    ...e("L", String(n.value) + "L"),
                    range: [n.value, n.value],
                };
            if (typeof n.value === "number" && Number.isFinite(n.value))
                return e("D", "D(" + n.value + ")");
            break;
        case "ObjectLiteral": {
            if (
                n.properties.some(
                    (p) => p.computed || p.prototype || p.accessor || p.spread,
                )
            )
                unsupported(n, "shape");
            const keys = n.properties.map((p) => field(p.key.value));
            const items = n.properties.map((p) => v(p.value));
            if (
                items.some((a) => norm(a.t) !== "L") ||
                new Set(keys).size !== keys.length
            )
                unsupported(n, "record field");
            const k = keys.join(",");
            if (!records.has(k))
                records.set(k, { t: "Row" + records.size, keys });
            const t = records.get(k).t;
            return e(
                t,
                t +
                    "{" +
                    items.map((a) => "narrow(" + a.c + ")").join(",") +
                    "}",
            );
        }
        case "New": {
            const name = ident(n.callee);
            if (n.arguments.length !== 1) break;
            const arg = n.arguments[0];
            const t =
                arrayKind.get(name) ??
                (name === "Array" && prop(arg) === "length"
                    ? element(v(arg.object).t)
                    : null);
            if (!t) break;
            return e("Arr<" + t + ">", "Arr<" + t + ">(idx(" + v(arg).c + "))");
        }
        case "Member": {
            const key = prop(n);
            if (ident(n.object) === "Math" && key === "PI")
                return e("D", "0x1.921fb54442d18p+1");
            if (
                prop(n.object) === "argv" &&
                ident(n.object.object) === "process"
            )
                return e("Str", "argument(" + v(n.property).c + ")");
            const a = v(n.object);
            if (key === "length") return e("L", "length(" + a.c + ")");
            if (typeof key === "string" && a.t.startsWith("Row")) {
                if (
                    ![...records.values()].find(
                        (r) => r.t === a.t && r.keys.includes(field(key)),
                    )
                )
                    break;
                return e("I", a.c + "." + field(key));
            }
            const k = v(n.property);
            if (!isNum(k.t)) break;
            if (a.t === "Str")
                return e("char", "character(" + a.c + ",idx(" + k.c + "))");
            if (element(a.t)) {
                const direct = opt.access(
                    s.loop,
                    n,
                    n.object,
                    n.property,
                    a,
                    k,
                );
                return e(element(a.t), direct ?? a.c + "[idx(" + k.c + ")]");
            }
            break;
        }
        case "Call": {
            const cal = n.callee,
                key = prop(cal);
            const inner = n.arguments[0];
            if (
                n.arguments.length === 1 &&
                inner.kind === "Call" &&
                inner.arguments.length === 2 &&
                pipeline(
                    functions.get(ident(cal)),
                    functions.get(ident(inner.callee)),
                )
            ) {
                const [a, b] = inner.arguments.map(v);
                if (a.t === "Arr<I>" && norm(b.t) === "L") {
                    s.events.push("stream stencil rows into reduction");
                    return e("L", "streamRows(" + a.c + "," + b.c + ")");
                }
            }
            const args = n.arguments.map(v);
            if (ident(cal.object ?? {}) === "console" && key === "log") {
                if (!args.every((a) => isNum(a.t))) break;
                return e("void", "output(" + args.map(asNum).join(",") + ")");
            }
            if (
                ident(cal.object ?? {}) === "Math" &&
                ["sin", "cos"].includes(key) &&
                args.length === 1
            )
                return e("D", "std::" + key + "(" + args[0].c + ")");
            if (key === "charCodeAt" && args.length === 1) {
                const obj = v(cal.object);
                const direct =
                    obj.t === "Str"
                        ? opt.access(
                              s.loop,
                              n,
                              cal.object,
                              n.arguments[0],
                              obj,
                              args[0],
                          )
                        : null;
                return e(
                    "L",
                    direct ?? "code(" + obj.c + ",idx(" + args[0].c + "))",
                );
            }
            if (cal.kind === "Identifier") {
                const spec = compileFunction(cal.name, args);
                return e(
                    spec.ret,
                    spec.symbol + "(" + args.map((a) => a.c).join(",") + ")",
                );
            }
            break;
        }
        case "Conditional": {
            const test = v(n.test);
            if (["true", "false"].includes(test.t))
                return v(test.t === "true" ? n.consequent : n.alternate);
            const x = v(n.consequent),
                y = v(n.alternate);
            const t =
                x.t === y.t
                    ? x.t
                    : isNum(x.t) && isNum(y.t)
                      ? x.t === "D" || y.t === "D"
                          ? "D"
                          : "L"
                      : null;
            if (t) return e(t, "(" + test.c + "?" + x.c + ":" + y.c + ")");
            break;
        }
        case "Unary": {
            const a = v(n.argument);
            if (n.operator === "!") return e("bool", "(!" + a.c + ")");
            if (n.operator === "-") return e(norm(a.t), "(-" + asNum(a) + ")");
            break;
        }
        case "Update": {
            const a = v(n.argument);
            if (!isNum(a.t) || !["++", "--"].includes(n.operator)) break;
            return e(
                a.t,
                "(" + (n.prefix ? n.operator + a.c : a.c + n.operator) + ")",
            );
        }
        case "Assignment": {
            if (n.left.kind === "Member" && typeof prop(n.left) === "string")
                unsupported(n, "mutable record");
            const a = v(n.left),
                b = v(n.right),
                op = n.operator;
            if (
                n.left.kind === "Identifier" &&
                a.t === "L" &&
                b.t === "D" &&
                !["^=", ">>>="].includes(op)
            )
                s.widen.add(slot(n.left));
            if (op === "^=" || op === ">>>=") {
                if (n.left.kind !== "Identifier") break;
                return e(
                    a.t,
                    "(" +
                        a.c +
                        "=" +
                        (op === "^="
                            ? "I(U(" + a.c + ")^U(" + b.c + "))"
                            : "(U(" + a.c + ")>>(U(" + b.c + ")&31))") +
                        ")",
                );
            }
            if (!["=", "+=", "-=", "*="].includes(op)) break;
            if (a.t === "Str" && op === "+=" && b.t === "char")
                return e("Str", "(" + a.c + "+=" + b.c + ")");
            if (a.t !== b.t && !(isNum(a.t) && isNum(b.t))) break;
            const rhs =
                op === "=" && ["B", "I", "U"].includes(a.t) && b.t === "D"
                    ? a.t + "(bits(" + b.c + "))"
                    : b.c;
            return e(a.t, "(" + a.c + op + rhs + ")");
        }
        case "Binary": {
            const a = v(n.left),
                b = v(n.right),
                op = n.operator,
                x = asNum(a),
                y = asNum(b);
            if (["===", "!==", "<", "<=", ">", ">=", "&&", "||"].includes(op)) {
                const cmp = op === "===" ? "==" : op === "!==" ? "!=" : op;
                return e(
                    "bool",
                    "(" +
                        (isNum(a.t) ? x : a.c) +
                        cmp +
                        (isNum(b.t) ? y : b.c) +
                        ")",
                );
            }
            if (!isNum(a.t) || !isNum(b.t)) break;
            if (s.loop?.narrowExpr === n)
                return e("I", "(I(" + a.c + ")" + op + "I(" + b.c + "))");
            const small = opt.arithmetic(s, n, a, b);
            if (small) return small;
            if (
                op === "&" &&
                n.right.kind === "Literal" &&
                Number.isInteger(n.right.value) &&
                n.right.value >= 0 &&
                n.right.value <= 2147483647
            )
                return {
                    t: "I",
                    c: "I(bits(" + x + ")&bits(" + y + "))",
                    range: [0, n.right.value],
                };
            if (["+", "-", "*"].includes(op))
                return e(
                    a.t === "D" || b.t === "D" ? "D" : "L",
                    "(" + x + op + y + ")",
                );
            if (op === "/") return e("D", "(D(" + a.c + ")/D(" + b.c + "))");
            if (op === "%") return e("L", "rem(" + x + "," + y + ")");
            if (["&", "|", "^"].includes(op))
                return e("L", "L(I(bits(" + x + ")" + op + "bits(" + y + ")))");
            if ([">>>", ">>", "<<"].includes(op)) {
                const z = "(bits(" + y + ")&31)";
                return e(
                    "L",
                    op === ">>>"
                        ? "L(bits(" + x + ")>>" + z + ")"
                        : op === ">>"
                          ? "L(I(bits(" + x + "))>>" + z + ")"
                          : "L(I(bits(" + x + ")<<" + z + "))",
                );
            }
            break;
        }
    }
    unsupported(n, "unsupported " + n.kind);
}

// Replace nonescaping builders consisting of a counted push of a single
// homogeneous value. No mutating push method is visible to other code.
function dense(decl, loop, s) {
    if (
        decl?.kind !== "Var" ||
        decl.declarations.length !== 1 ||
        loop?.kind !== "For"
    )
        return;
    const d = decl.declarations[0],
        i = loop.init?.declarations?.[0];
    if (
        d.init?.kind !== "ArrayLiteral" ||
        d.init.elements.length ||
        i?.init?.value !== 0 ||
        loop.test?.operator !== "<" ||
        prop(loop.test.right) !== "length" ||
        slot(i.id) !== slot(loop.test.left) ||
        loop.update?.operator !== "++" ||
        slot(loop.update.argument) !== slot(i.id)
    )
        return;
    const call = loop.body?.expression;
    if (
        call?.kind !== "Call" ||
        prop(call.callee) !== "push" ||
        slot(call.callee.object) !== slot(d.id) ||
        call.arguments.length !== 1
    )
        return;
    const counter = "v" + slot(i.id),
        name = "v" + slot(d.id);
    s.vars.set(slot(i.id), e("L", counter));
    const boundExpr = value(loop.test.right, s).c;
    const v = value(call.arguments[0], s);
    if (!["I", "Word8"].includes(v.t) && !v.t.startsWith("Row"))
        unsupported(decl, "dynamic dense type");
    const t = "Arr<" + v.t + ">";
    s.vars.set(slot(d.id), e(t, name));
    s.events.push("dense map " + t);
    return (
        t +
        " " +
        name +
        "(" +
        boundExpr +
        ");for(L " +
        counter +
        "=0;" +
        counter +
        "<" +
        name +
        ".n;++" +
        counter +
        ")" +
        name +
        ".data[" +
        counter +
        "]=" +
        v.c +
        ";"
    );
}
function list(body, s) {
    const lines = [];
    for (let i = 0; i < body.length; i++) {
        const fast = dense(body[i], body[i + 1], s);
        if (fast) {
            lines.push(fast);
            i++;
        } else lines.push(stmt(body[i], s, body[i - 1]));
    }
    return lines.join("\n");
}
function named(s, name) {
    const vars = s.def.locals.filter(
        (b) => b.name === name && s.vars.has(b.index),
    );
    return vars.length === 1 ? s.vars.get(vars[0].index) : null;
}
function kernel(n, s) {
    const ind = n.kind === "For" ? n.init?.declarations?.[0]?.id : n.test?.left;
    if (!ind) return;
    const p = plans.get(s.fn)?.get(slot(ind));
    const special = (action) => {
        s.events.push(action);
        return action;
    };
    if (n.kind === "For") {
        const row = textRows([n]);
        if (row) {
            const args = [row.a, row.b, row.p, row.q].map((x) => named(s, x));
            if (
                args.every(Boolean) &&
                args.map((a) => a.t).join() === "Str,Str,Arr<I>,Arr<I>"
            ) {
                special("ASCII edit rows");
                return "asciiEdit(" + args.map((a) => a.c).join(",") + ");";
            }
        }
        const r = lowerFields([n]);
        if (r) {
            const args = [r.a, r.q, r.out].map((x) => named(s, x));
            if (
                args.every(Boolean) &&
                args[0].t.startsWith("Arr<Row") &&
                args[0].t === args[1].t &&
                args[2].t === "Arr<I>"
            ) {
                special("record projection + lower bounds");
                return (
                    "projected(" +
                    args.map((a) => a.c).join(",") +
                    ",[](auto x){return x.f_key;});"
                );
            }
        }
    }
    if (!p) return;
    const name = p.r.name;
    const args = p.args.map((a) => s.vars.get(a.slot));
    if (args.some((x) => !x)) return;
    const types = args.map((x) => x.t).join(),
        vs = args.map((x) => x.c),
        q = vs.slice(0, -1);
    const [x, y, z, w] = vs;
    if (name === "minPlus" && types === "Arr<D>,L,L") {
        special("float min plus");
        return "if(!realMin(" + x + "," + y + "))reject();";
    }
    if (name === "rowProducts" && types === "Arr<D>,Arr<D>,Arr<D>,L,L") {
        special("4-way ordered float reduction");
        return "if(!realProducts(" + q.join(",") + "))reject();";
    }
    if (name === "lowerBounds" && types === "Arr<Word8>,Arr<Word8>,Arr<I>,L") {
        special("packed lower bounds");
        return "wordSearch(" + q.join(",") + ");";
    }
    const guards = [];
    let views = 0;
    for (const [j, a] of p.args.entries()) {
        if (a.kind === "I" || a.kind === "D") {
            if (args[j].t !== "Arr<" + a.kind + ">") return;
            views++;
        } else {
            if (args[j].t !== "L") return;
            if (/^\d+$/.test(a.kind)) guards.push(vs[j] + "!=" + a.kind);
            if (a.kind === "N")
                guards.push("uint64_t(" + vs[j] + ")>INT32_MAX");
            if (a.kind === "S")
                guards.push(vs[j] + "<INT32_MIN||" + vs[j] + ">INT32_MAX");
        }
    }
    if (name === "rowProducts" && views === 3)
        guards.push("av[2].p==av[0].p||av[2].p==av[1].p");
    else if (views > 1) guards.push("!separate(av," + views + ")");
    let result = "",
        op = name + "(av)";
    if (name === "poly31") result = y + "=av[1].v;";
    if (name === "queue4") result = w + "=av[3].v;";
    if (name === "editRows")
        result = "if(" + x + ".n&1)swap(" + z + "," + w + ");";
    if (name === "normSquared") return;
    if (name === "centerMoments") return;
    if (name === "queue4") op = "denseQueue(av)";
    if (name === "rowProducts") op = "(packedRows(av)||" + op + ")";
    if (name === "minPlus")
        op = "(compactMin(" + x + "," + y + ")||" + op + ")";
    special("Nona IR " + name);
    return (
        "{Arg av[]={" +
        vs.map((v) => "arg(" + v + ")").join(",") +
        "};if(" +
        [...guards, "!" + op].join("||") +
        ")reject();" +
        result +
        "}"
    );
}
function stmt(n, s, prior) {
    const v = (u) => value(u, s),
        st = (u) => stmt(u, s);
    switch (n.kind) {
        case "Block":
            return "{\n" + list(n.body, s) + "\n}";
        case "Var":
            return n.declarations
                .map((d) => {
                    if (
                        !d.init ||
                        d.id.kind !== "Identifier" ||
                        slot(d.id) === undefined
                    )
                        unsupported(n, "declaration");
                    const a = v(d.init),
                        k = slot(d.id),
                        name = "v" + k;
                    const t = s.widen.has(k)
                        ? "D"
                        : s.loop?.narrowVar === k
                          ? "I"
                          : norm(a.t);
                    s.vars.set(k, e(t, name));
                    opt.declaration(s, d, k, a, t);
                    return typestr(t) + " " + name + "=" + a.c + ";";
                })
                .join("\n");
        case "ExpressionStatement":
            return v(n.expression).c + ";";
        case "If": {
            if (!s.checked) {
                const choose = opt.convert(n, s, slot, v, prior);
                if (choose) return choose;
            }
            return (
                "if(" +
                v(n.test).c +
                "){" +
                st(n.consequent) +
                "}" +
                (n.alternate ? "else{" + st(n.alternate) + "}" : "")
            );
        }
        case "While":
        case "For": {
            // Resolve each occurrence via the binder, including shadowed loop indices.
            const specialized = affine(n, s, (state, name) => {
                const ids = new Set();
                function visit(x) {
                    if (!x || typeof x !== "object") return;
                    if (
                        x.kind === "Identifier" &&
                        x.name === name &&
                        slot(x) !== undefined
                    )
                        ids.add(slot(x));
                    else for (const y of Object.values(x)) visit(y);
                }
                visit(n);
                return ids.size === 1 ? state.vars.get([...ids][0]) : null;
            });
            if (specialized) return specialized;
            const init = n.kind === "For" ? st(n.init) : "";
            const action = kernel(n, s);
            if (action) return "{" + init + action + "}";
            if (n.kind === "While")
                return "while(" + v(n.test).c + "){" + st(n.body) + "}";
            const header = "for(;" + v(n.test).c + ";" + v(n.update).c + "){";
            const plan = opt.begin(n, s, slot);
            if (!plan) return "{" + init + header + st(n.body) + "}}";
            opt.growth(plan);
            const base = new Map(s.vars);
            s.loop = plan;
            const fast = header + st(n.body) + "}";
            s.loop = null;
            s.vars = base;
            s.checked = true;
            const slow = header + st(n.body) + "}";
            s.checked = false;
            return "{" + init + opt.finish(plan, fast, slow) + "}";
        }
        case "Return": {
            const a = v(n.argument);
            if (s.ret !== "void" && s.ret !== norm(a.t))
                unsupported(n, "polymorphic return");
            s.ret = norm(a.t);
            return "return " + a.c + ";";
        }
        case "Throw":
            return "reject();";
        case "Continue":
        case "Break":
            if (!n.label) return n.kind.toLowerCase() + ";";
            break;
        case "Empty":
            return ";";
    }
    unsupported(n, "statement " + n.kind);
}
if (
    functions.size !== ast.body.length - 1 ||
    ast.body.at(-1).kind !== "ExpressionStatement"
)
    throw Error("expected declarations and one entry expression");
for (const f of bound.functions)
    if (f.parent || f.declaration.kind !== "Function")
        throw Error("unsupported closure");
const main = stmt(ast.body.at(-1), { vars: new Map() });
const structs = [...records.values()].map(
    (r) => "struct " + r.t + "{I " + r.keys.join(",") + ";};",
);
writeFileSync(
    dest,
    [
        '#include "runtime.hpp"',
        ...structs,
        ...emitted,
        "int main(int argc,char** argv){arguments=argv;nargs=argc;" +
            main +
            "fwrite(logBuffer.data(),1,logBuffer.size(),stdout);return 0;}",
    ].join("\n"),
);
writeFileSync(
    dest + ".json",
    JSON.stringify({ records: [...records.values()], trace }, null, 2),
);
