// Fast 6. Analyses operate on Nona's bound nodes, never on source text.
// The ABI has only whole contiguous views. A slice or a shared buffer would
// require byte interval guards instead of a comparison of allocation bases.
const integer = (t) => ["I", "B", "L", "U"].includes(t);
const limits = {
    I: [-2147483648, 2147483647],
    B: [0, 255],
    U: [0, 4294967295],
};
const fits = ([a, b]) => a >= -2147483648 && b <= 2147483647;
const children = (n) =>
    Object.entries(n)
        .filter(([k, v]) => k !== "span" && v && typeof v === "object")
        .map(([, v]) => v);
function walk(n, f, parent = null) {
    if (!n || typeof n !== "object") return;
    if (n.kind) f(n, parent);
    for (const c of children(n)) walk(c, f, n);
}
function pure(n) {
    let ok = true;
    walk(n, (x) => {
        if (["Assignment", "Update", "New", "Await"].includes(x.kind))
            ok = false;
        if (
            x.kind === "Call" &&
            !(
                x.callee.kind === "Member" &&
                x.callee.property.value === "charCodeAt"
            )
        )
            ok = false;
    });
    return ok;
}
function single(n) {
    if (n?.kind === "Block" && n.body.length === 1) n = n.body[0];
    const expr = n?.kind === "ExpressionStatement" && n.expression;
    return expr?.kind === "Assignment" && expr.operator === "=" ? expr : null;
}
function mutations(body, slot) {
    const writes = new Set(),
        local = new Set(),
        stores = new Set();
    let barrier = false;
    walk(body, (x) => {
        if (x.kind === "Var")
            for (const d of x.declarations) local.add(slot(d.id));
        const left =
            x.kind === "Update"
                ? x.argument
                : x.kind === "Assignment"
                  ? x.left
                  : null;
        if (left?.kind === "Identifier") writes.add(slot(left));
        if (left?.kind === "Member") stores.add(left);
        if (
            [
                "For",
                "While",
                "Break",
                "Continue",
                "Return",
                "Throw",
                "New",
            ].includes(x.kind) ||
            (x.kind === "Call" && !pure(x))
        )
            barrier = true;
    });
    return { writes, local, stores, barrier };
}
function equivalent(a, b, slot) {
    if (!a || !b || a.kind !== b.kind) return false;
    switch (a.kind) {
        case "Literal":
            return a.value === b.value;
        case "Identifier":
            return slot(a) !== undefined && slot(a) === slot(b);
        case "Member":
            return (
                equivalent(a.object, b.object, slot) &&
                equivalent(a.property, b.property, slot)
            );
        case "Binary":
            return (
                a.operator === b.operator &&
                equivalent(a.left, b.left, slot) &&
                equivalent(a.right, b.right, slot)
            );
        default:
            return false;
    }
}
export function initAnalysis(s, slot) {
    s.changed = mutations(s.fn.body, slot).writes;
    s.origins = new Map();
    s.defs = new Map();
    s.plans = [];
    s.pending = new Map();
}
export function declaration(s, d, k, a, t) {
    if (s.changed.has(k)) return;
    s.defs.set(k, d.init);
    if (a.range || limits[a.t]) s.vars.get(k).range = a.range || limits[a.t];
    if (d.init.kind === "New" && t.startsWith("Arr<")) s.origins.set(k, d.id);
}
// Interval transfer functions for the integer subset. Do not narrow intermediate
// floating arithmetic or infer signed wraparound from JS addition.
export function arithmetic(s, n, a, b) {
    if (!integer(a.t) || !integer(b.t)) return;
    const op = n.operator,
        x = a.range || limits[a.t],
        y = b.range || limits[b.t];
    if (!x || !y || !["+", "-", "*"].includes(op)) return;
    const points = x.flatMap((i) =>
        y.map((j) => (op === "+" ? i + j : op === "-" ? i - j : i * j)),
    );
    if (!points.every(Number.isSafeInteger)) return;
    const range = [Math.min(...points), Math.max(...points)];
    if (fits(range)) {
        s.events?.push("range: i32 " + op);
        return { t: "I", c: "(I(" + a.c + ")" + op + "I(" + b.c + "))", range };
    }
    return { t: "L", c: "(L(" + a.c + ")" + op + "L(" + b.c + "))", range };
}
// Pure triangle/diamond conversion. Only replace stores to plain integer
// views. An adjacent immutable load may supply the old value, provided
// nothing since the load can write to memory or change its subscript.
export function convert(n, s, slot, emit, prior) {
    const eq = (a, b) => equivalent(a, b, slot);
    const writable = (x) =>
        x.kind === "Member" &&
        x.object.kind === "Identifier" &&
        s.vars.get(slot(x.object))?.t === "Arr<I>" &&
        typeof x.property.value !== "string";
    const priorLoad = (x, dst) => {
        if (x.kind !== "Identifier" || prior?.kind !== "Var") return false;
        const d = prior.declarations.at(-1);
        return slot(x) === slot(d.id) && eq(d.init, dst);
    };
    const choose = (q) => {
        const dst = single(q?.consequent),
            test = q?.test;
        if (
            !dst ||
            q.alternate ||
            test?.kind !== "Binary" ||
            !["<", ">", "<=", ">="].includes(test.operator)
        )
            return;
        if (
            !writable(dst.left) ||
            !pure(dst.left) ||
            !pure(test) ||
            !pure(dst.right)
        )
            return;
        let u = test.left,
            v = test.right;
        if (test.operator.startsWith("<")) [u, v] = [v, u];
        for (const [cand, old, op] of [
            [u, v, "max"],
            [v, u, "min"],
        ]) {
            if (
                !eq(cand, dst.right) ||
                !(eq(old, dst.left) || priorLoad(old, dst.left))
            )
                continue;
            const left = emit(dst.left),
                x = emit(cand),
                y = emit(old);
            if (left.t !== "I" || !integer(x.t) || !integer(y.t)) return;
            const cast = x.t === "I" && y.t === "I" ? "I" : "L";
            return {
                dest: dst.left,
                cand,
                old,
                op,
                c:
                    "std::" +
                    op +
                    "(" +
                    cast +
                    "(" +
                    x.c +
                    ")," +
                    cast +
                    "(" +
                    y.c +
                    "))",
            };
        }
    };
    const yes = single(n.consequent);
    if (
        n.alternate &&
        yes &&
        writable(yes.left) &&
        pure(n.test) &&
        pure(yes.left) &&
        pure(yes.right)
    ) {
        const other = single(n.alternate);
        let rhs;
        if (other && eq(yes.left, other.left) && pure(other.right)) {
            const b = emit(other.right);
            if (integer(b.t)) rhs = b.c;
        } else if (n.alternate.kind === "If") {
            const m = choose(n.alternate);
            if (m && eq(yes.left, m.dest)) rhs = m.c;
        }
        if (rhs) {
            const dst = emit(yes.left),
                a = emit(yes.right);
            if (dst.t === "I" && integer(a.t)) {
                s.events.push("if-conversion: select");
                return (
                    dst.c +
                    "=I(" +
                    emit(n.test).c +
                    "?L(" +
                    a.c +
                    "):L(" +
                    rhs +
                    "));"
                );
            }
        }
    }
    const m = choose(n);
    if (m) {
        if (s.loop) s.loop.selects.set(n, m);
        s.events.push("if-conversion: min/max");
        return emit(m.dest).c + "=I(" + m.c + ");";
    }
}
// Compute both endpoints of an affine subscript in a widened guard.
// Coefficients are integral. Only add/subtract and frozen atoms are accepted.
// No expression evaluated by the guard may read an array element.
function affine(x, p, depth = 0) {
    if (!x || depth > 8) return;
    if (x.kind === "Literal" && Number.isSafeInteger(x.value))
        return { slope: 0, c: "Wide(" + x.value + "L)" };
    if (x.kind === "Identifier") {
        const k = p.slot(x),
            v = p.before.get(k);
        if (k === p.iv) return { slope: 1, c: "Wide(0)" };
        if (p.writes.has(k)) return;
        if (p.local.has(k)) return affine(p.s.defs.get(k), p, depth + 1);
        if (v && integer(v.t)) return { slope: 0, c: "Wide(" + v.c + ")" };
    }
    if (
        x.kind === "Member" &&
        x.property.value === "length" &&
        x.object.kind === "Identifier"
    ) {
        const k = p.slot(x.object),
            v = p.before.get(k);
        if (
            v &&
            !p.writes.has(k) &&
            !p.local.has(k) &&
            (v.t.startsWith("Arr<") || v.t === "Str")
        )
            return { slope: 0, c: "Wide(length(" + v.c + "))" };
    }
    if (x.kind === "Binary" && ["+", "-"].includes(x.operator)) {
        const a = affine(x.left, p, depth + 1),
            b = affine(x.right, p, depth + 1);
        if (a && b)
            return {
                slope: a.slope + (x.operator === "+" ? 1 : -1) * b.slope,
                c: "(" + a.c + x.operator + b.c + ")",
            };
    }
}
export function begin(n, s, slot) {
    if (
        n.kind !== "For" ||
        n.init?.kind !== "Var" ||
        n.init.declarations.length !== 1
    )
        return;
    const iv = slot(n.init.declarations[0].id),
        update = n.update,
        test = n.test;
    if (
        !s.vars.has(iv) ||
        s.vars.get(iv).t !== "L" ||
        update?.kind !== "Update" ||
        update.argument.kind !== "Identifier" ||
        slot(update.argument) !== iv ||
        test?.kind !== "Binary" ||
        test.left.kind !== "Identifier" ||
        slot(test.left) !== iv
    )
        return;
    const dir =
        update.operator === "++" ? 1 : update.operator === "--" ? -1 : 0;
    if (!dir || !(dir > 0 ? ["<", "<="] : [">", ">="]).includes(test.operator))
        return;
    const effects = mutations(n.body, slot);
    if (effects.barrier || effects.writes.has(iv)) return;
    const p = {
        ...effects,
        s,
        slot,
        iv,
        dir,
        n,
        before: new Map(s.vars),
        guards: new Set(),
        accesses: [],
        opaque: false,
        selects: new Map(),
    };
    const bound = affine(test.right, p);
    if (!bound || bound.slope) return;
    const start = "Wide(" + s.vars.get(iv).c + ")";
    const last =
        "(" +
        bound.c +
        (test.operator.length === 1 ? (dir > 0 ? "-1" : "+1") : "") +
        ")";
    p.lo = dir > 0 ? start : last;
    p.hi = dir > 0 ? last : start;
    p.guards.add(
        p.lo + ">=INT32_MIN&&" + p.hi + "<=INT32_MAX&&" + p.lo + "<=" + p.hi,
    );
    return p;
}
export function access(p, node, obj, key, array, index) {
    if (!p) return;
    const k = p.slot(obj),
        a = affine(key, p);
    if (
        obj.kind !== "Identifier" ||
        !p.before.has(k) ||
        p.local.has(k) ||
        p.writes.has(k) ||
        !a ||
        !integer(index.t) ||
        a.slope !== 1
    ) {
        p.opaque = true;
        return;
    }
    p.guards.add(
        "(" +
            p.lo +
            "+" +
            a.c +
            ">=0&&" +
            p.hi +
            "+" +
            a.c +
            "<Wide(length(" +
            array.c +
            ")))",
    );
    p.accesses.push({ k, offset: a.c, store: p.stores.has(node), array });
    if (array.t === "Str")
        return "L(B(" + array.c + "[size_t(" + index.c + ")]))";
    return array.c + ".data[" + index.c + "]";
}

// A fresh zeroed view with a sole writer has lower and upper bounds carried
// across traversals. For a unit-stride store, a read at the current or a
// not-yet-written address still sees the incoming interval. Track its growth
// for invariant integer translations. Lose the fact on any escape or other
// store. This applies to both directions and any guard on the store.
function soleWriter(p, id, store) {
    const fn = p.s.fn.body.body;
    let ok = true;
    for (const stmt of fn) {
        if (stmt.kind === "Return" && stmt === fn.at(-1)) continue;
        walk(stmt, (n, parent) => {
            if (
                n.kind === "Identifier" &&
                p.slot(n) === id &&
                n !== p.s.origins.get(id)
            ) {
                if (parent?.kind !== "Member" || parent.object !== n)
                    ok = false;
            }
            const a =
                n.kind === "Assignment"
                    ? n.left
                    : n.kind === "Update"
                      ? n.argument
                      : null;
            if (a?.kind === "Member" && p.slot(a.object) === id && a !== store)
                ok = false;
        });
    }
    return ok;
}
export function growth(p) {
    if (!p || p.stores.size !== 1) return;
    const [dst] = p.stores,
        k = p.slot(dst.object),
        view = p.before.get(k);
    if (
        view?.t !== "Arr<I>" ||
        !p.s.origins.has(k) ||
        dst.property.kind !== "Identifier" ||
        p.slot(dst.property) !== p.iv
    )
        return;
    if (!soleWriter(p, k, dst)) return;
    let write;
    walk(p.n.body, (x) => {
        if (x.kind === "Assignment" && x.left === dst) write = x;
    });
    if (write?.operator !== "=") return;
    let expr = write.right,
        decl;
    if (
        expr.kind === "Identifier" &&
        p.local.has(p.slot(expr)) &&
        !p.writes.has(p.slot(expr))
    ) {
        decl = p.slot(expr);
        walk(p.n.body, (x) => {
            if (x.kind === "Var")
                for (const d of x.declarations)
                    if (p.slot(d.id) === decl) expr = d.init;
        });
    }
    if (expr.kind !== "Binary" || !["+", "-"].includes(expr.operator)) return;
    const src = expr.left;
    if (src.kind !== "Member" || p.slot(src.object) !== k) return;
    const offset = affine(src.property, p),
        delta = affine(expr.right, p);
    if (!offset || offset.slope !== 1 || !delta || delta.slope !== 0) return;
    const name = "extent" + k;
    const amount = "(" + (expr.operator === "-" ? "-" : "") + delta.c + ")";
    p.guards.add("(" + offset.c + (p.dir > 0 ? ">=0" : "<=0") + ")");
    p.guards.add(
        "(" +
            amount +
            ">=INT32_MIN&&" +
            amount +
            "<=INT32_MAX&&" +
            name +
            ".fits(" +
            amount +
            "))",
    );
    p.s.pending.set(k, name);
    p.fastUpdate = name + ".include(" + amount + ");";
    p.slowUpdate = name + ".invalidate();";
    p.narrowExpr = expr;
    p.narrowVar = decl;
}
export function finish(p, fast, slow) {
    if (!p.accesses.length) return slow;
    const s = p.s;
    const stores = p.accesses.filter((x) => x.store);
    let independent =
        stores.length > 0 &&
        !p.opaque &&
        [...p.writes].every((k) => p.local.has(k));
    const checks = new Set();
    for (const w of stores)
        for (const r of p.accesses) {
            if (w.k === r.k) {
                // Non-identical offsets may carry a dependency. Let the backend
                // decide on versioning. Never assert independence in that case.
                if (w.offset !== r.offset) {
                    // One unit-stride store, all inputs read before it. A read of
                    // a later iteration's destination is a WAR edge. In each
                    // vector chunk all operand loads precede its single store.
                    if (
                        p.stores.size === 1 &&
                        p.narrowExpr &&
                        w.offset === "Wide(0)"
                    )
                        checks.add(
                            "(" + r.offset + (p.dir > 0 ? ">=0" : "<=0") + ")",
                        );
                    else independent = false;
                }
            } else if (w.array.t === r.array.t) {
                if (s.origins.has(w.k) && s.origins.has(r.k)) {
                    s.events.push("alias: separate allocations");
                } else {
                    const [a, b] = [w.array.c, r.array.c].sort();
                    checks.add(a + ".data!=" + b + ".data");
                }
            }
        }
    if (independent) for (const guard of checks) p.guards.add(guard);
    const simd = independent;
    const lanes = simd ? packedLoop(p) : null;
    if (lanes) s.events.push("vector: AVX2 expression");
    if (p.narrowExpr) s.events.push("range: i32 traversal");
    if (simd) s.events.push("vector: independent");
    if (simd && checks.size) s.events.push("alias: versioned");
    s.events.push("range: affine", "bounds: versioned");
    const id = s.plans.length;
    s.plans.push({
        id,
        direction: p.dir,
        accesses: p.accesses.length,
        storeCount: stores.length,
        packed: !!lanes,
        aliasGuards: simd ? [...checks] : [],
        independent: simd,
        narrow: !!p.narrowExpr,
    });
    // GCC performs the final vector lowering and profitability checks. Missing
    // the short path always preserves the ordered, fully checked original.
    return (
        "if(" +
        [...p.guards].join("&&") +
        "){\n" +
        (p.fastUpdate || "") +
        "\n" +
        (lanes
            ? lanes + "\n"
            : simd && !p.narrowExpr
              ? "#pragma GCC ivdep\n"
              : "") +
        fast +
        "\n}else{" +
        (p.slowUpdate || "") +
        slow +
        "}"
    );
}

// Lower an independent, single-store integer expression DAG in groups of
// eight. Signed comparisons require a proof for both operands. A typed
// integer store may use the low 32 bits of exact integral +, -, *, &, |, ^.
// Inputs are loaded before the store, including for descending traversals.
function packedLoop(p) {
    const body = p.n.body.kind === "Block" ? p.n.body.body : [p.n.body];
    if (!body.length || p.stores.size !== 1) return;
    const defs = new Map();
    for (const v of body.slice(0, -1)) {
        if (v.kind !== "Var") return;
        for (const d of v.declarations) {
            if (!pure(d.init)) return;
            defs.set(p.slot(d.id), d.init);
        }
    }
    const last = body.at(-1),
        assign = single(last);
    const m = p.selects?.get(last);
    if (!assign && !m && last.kind !== "ExpressionStatement") return;
    const [dst] = p.stores;
    if ((m ? m.dest : (last.expression?.left ?? assign?.left)) !== dst) return;
    if (p.before.get(p.slot(dst.object))?.t !== "Arr<I>") return;
    const iv = p.before.get(p.iv).c;
    const start = p.dir > 0 ? iv : "(" + iv + "-7)";
    const ptr = (x) => {
        const a = affine(x.property, p);
        if (
            a?.slope !== 1 ||
            p.before.get(p.slot(x.object))?.t !== "Arr<I>" ||
            !p.accesses.some(
                (r) => r.k === p.slot(x.object) && r.offset === a.c,
            )
        )
            return;
        return (
            p.before.get(p.slot(x.object)).c +
            ".data+(" +
            start +
            "+L(" +
            a.c +
            "))"
        );
    };
    const load = (x) => {
        const address = ptr(x);
        if (address)
            return {
                i: true,
                c: "_mm256_loadu_si256((const __m256i*)(" + address + "))",
            };
    };
    const splat = (c, i) => ({ i, c: "_mm256_set1_epi32(I(" + c + "))" });
    const opcodes = {
        "+": "add_epi32",
        "-": "sub_epi32",
        "*": "mullo_epi32",
        "&": "and_si256",
        "|": "or_si256",
        "^": "xor_si256",
    };
    function pack(x, depth = 0) {
        if (!x || depth > 10) return;
        if (x.kind === "Literal" && Number.isSafeInteger(x.value))
            return splat(x.value + "L", fits([x.value, x.value]));
        if (x.kind === "Identifier") {
            const k = p.slot(x);
            if (k === p.iv || p.writes.has(k)) return;
            if (defs.has(k)) return pack(defs.get(k), depth + 1);
            const v = p.before.get(k);
            if (v && integer(v.t))
                return splat(v.c, v.t === "I" || !!(v.range && fits(v.range)));
        }
        if (x.kind === "Member") return load(x);
        if (x.kind === "Binary" && opcodes[x.operator]) {
            const a = pack(x.left, depth + 1),
                b = pack(x.right, depth + 1);
            if (a && b)
                return {
                    i:
                        x === p.narrowExpr ||
                        ["&", "|", "^"].includes(x.operator),
                    c:
                        "_mm256_" +
                        opcodes[x.operator] +
                        "(" +
                        a.c +
                        "," +
                        b.c +
                        ")",
                };
        }
    }
    let code;
    if (m) {
        const a = pack(m.cand),
            b = pack(m.old);
        if (a?.i && b?.i)
            code = "_mm256_" + m.op + "_epi32(" + a.c + "," + b.c + ")";
    } else {
        const x = assign ?? last.expression;
        if (x.kind !== "Assignment") return;
        const v = pack(x.right);
        if (!v) return;
        if (x.operator === "=") code = v.c;
        else if (["+=", "-=", "*="].includes(x.operator) && load(dst))
            code =
                "_mm256_" +
                opcodes[x.operator[0]] +
                "(" +
                load(dst).c +
                "," +
                v.c +
                ")";
    }
    const target = ptr(dst);
    if (!code || !target) return;
    const test =
        p.dir > 0
            ? "Wide(" + iv + ")+7<=" + p.hi
            : "Wide(" + iv + ")-7>=" + p.lo;
    // Both endpoints and their offsets have already been range checked.
    return (
        "for(;" +
        test +
        ";" +
        iv +
        (p.dir > 0 ? "+=8" : "-=8") +
        "){\n" +
        "const __m256i lanes=" +
        code +
        ";\n_mm256_storeu_si256((__m256i*)(" +
        target +
        "),lanes);\n}"
    );
}
