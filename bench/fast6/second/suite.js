// Same deterministic input stream as the previous mixed benchmark.
function data(n, seed, mask) {
    const a = new Int32Array(n);
    let x = seed;
    for (let i = 0; i < n; i++) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        a[i] = x & mask;
    }
    return a;
}
function signed(n, seed) {
    const a = data(n, seed, 1023);
    for (let i = 0; i < n; i++) a[i] -= 512;
    return a;
}
function real(n, seed) {
    const a = signed(n, seed);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i++) b[i] = a[i] / 4;
    return b;
}
function text(a) {
    let s = "";
    for (let i = 0; i < a.length; i++) s += "abcd"[a[i]];
    return s;
}
function hex(x) {
    let s = "";
    for (let j = 28; j >= 0; j -= 4) s += "0123456789abcdef"[(x >>> j) & 15];
    return s;
}
function words(a) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push(hex(a[i]));
    return v;
}
function items(a) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push({ key: a[i], id: i });
    return v;
}
function pairs(a, b) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push({ x: a[i], y: b[i] });
    return v;
}
function digest(a) {
    let h = 0;
    for (let i = 0; i < a.length; i++) h = (33 * h + a[i]) | 0;
    return h >>> 0;
}
function merge(a, b, record) {
    const n = a.length;
    for (let w = 1; w < n; w *= 2) {
        for (let l = 0; l < n; l += 2 * w) {
            const m = l + w < n ? l + w : n,
                r = l + 2 * w < n ? l + 2 * w : n;
            let i = l,
                j = m;
            for (let k = l; k < r; k++) {
                if (
                    j === r ||
                    (i < m && !(record ? a[j].key < a[i].key : a[j] < a[i]))
                ) {
                    b[k] = a[i];
                    i++;
                } else {
                    b[k] = a[j];
                    j++;
                }
            }
        }
        const t = a;
        a = b;
        b = t;
    }
    return a;
}
function sorting() {
    const a = data(160000, 11, 16777215),
        s = data(30000, 12, 4095);
    const m = merge(a, new Int32Array(a.length), false);
    const t = words(s),
        p = items(s);
    const y = merge(t, new Array(t.length), false),
        z = merge(p, new Array(p.length), true);
    let u = 0,
        v = 0;
    for (let i = 0; i < s.length; i++) {
        for (let j = 0; j < 8; j++) u = (33 * u + y[i].charCodeAt(j)) | 0;
        v = (33 * ((33 * v + z[i].key) | 0) + z[i].id) | 0;
    }
    console.log(digest(m), u >>> 0, v >>> 0);
}
function kmp(a, b, str) {
    const f = new Int32Array(b.length);
    let j = 0;
    for (let i = 1; i < b.length; i++) {
        const x = str ? b.charCodeAt(i) : b[i];
        while (j > 0 && x !== (str ? b.charCodeAt(j) : b[j])) j = f[j - 1];
        if (x === (str ? b.charCodeAt(j) : b[j])) j++;
        f[i] = j;
    }
    let h = 0;
    j = 0;
    for (let i = 0; i < a.length; i++) {
        const x = str ? a.charCodeAt(i) : a[i];
        while (j > 0 && x !== (str ? b.charCodeAt(j) : b[j])) j = f[j - 1];
        if (x === (str ? b.charCodeAt(j) : b[j])) j++;
        if (j === b.length) {
            h = (h * 33 + i) | 0;
            j = f[j - 1];
        }
    }
    return h >>> 0;
}
function lcs(a, b, str) {
    const dp = new Int32Array(b.length + 1);
    for (let i = 0; i < a.length; i++) {
        const x = str ? a.charCodeAt(i) : a[i];
        let prev = 0;
        for (let j = 1; j <= b.length; j++) {
            const old = dp[j];
            if (x === (str ? b.charCodeAt(j - 1) : b[j - 1])) dp[j] = prev + 1;
            else if (dp[j - 1] > old) dp[j] = dp[j - 1];
            prev = old;
        }
    }
    return digest(dp);
}
function bag(a, b, cap, obj) {
    const dp = new Int32Array(cap + 1);
    for (let i = 0; i < a.length; i++) {
        const w = 1 + (obj ? a[i].x : a[i]),
            v = 1 + (obj ? a[i].y : b[i]);
        for (let j = cap; j >= w; j--) {
            const x = dp[j - w] + v;
            if (x > dp[j]) dp[j] = x;
        }
    }
    return digest(dp);
}
function root(p, x) {
    while (p[x] >= 0) {
        if (p[p[x]] >= 0) p[x] = p[p[x]];
        x = p[x];
    }
    return x;
}
function unionFind(n, a, b, obj) {
    const p = new Int32Array(n);
    for (let i = 0; i < n; i++) p[i] = -1;
    for (let i = 0; i < a.length; i++) {
        let x = root(p, obj ? a[i].x : a[i]),
            y = root(p, obj ? a[i].y : b[i]);
        if (x !== y) {
            if (p[x] > p[y]) {
                const t = x;
                x = y;
                y = t;
            }
            p[x] += p[y];
            p[y] = x;
        }
    }
    return digest(p);
}
function topo(n, a, obj) {
    const deg = new Int32Array(n),
        q = new Int32Array(n);
    for (let i = 0; i < a.length; i++) deg[obj ? a[i].y : a[i]]++;
    let end = 0;
    for (let i = 0; i < n; i++)
        if (deg[i] === 0) {
            q[end] = i;
            end++;
        }
    for (let i = 0; i < end; i++) {
        const u = q[i];
        if (u < n - 1) {
            for (let k = 3 * u; k < 3 * u + 3; k++) {
                const v = obj ? a[k].y : a[k];
                deg[v]--;
                if (deg[v] === 0) {
                    q[end] = v;
                    end++;
                }
            }
        }
    }
    if (end !== n) throw new Error("cycle");
    return digest(q);
}
function dag(n, obj) {
    const a = data((n - 1) * 3, 55, 16777215),
        b = new Int32Array(a.length);
    for (let u = 0; u < n - 1; u++) {
        for (let k = 3 * u; k < 3 * u + 3; k++) {
            a[k] = u + 1 + (a[k] % (n - u - 1));
            b[k] = u;
        }
    }
    return obj ? topo(n, pairs(b, a), true) : topo(n, a, false);
}
function kadane(a) {
    let sum = a[0],
        best = sum;
    for (let i = 1; i < a.length; i++) {
        sum = sum > 0 ? sum + a[i] : a[i];
        if (sum > best) best = sum;
    }
    return best * 4;
}
function windowMax(a, w) {
    const q = new Int32Array(a.length);
    let l = 0,
        r = 0,
        h = 0;
    for (let i = 0; i < a.length; i++) {
        if (l < r && q[l] <= i - w) l++;
        while (l < r && a[q[r - 1]] <= a[i]) r--;
        q[r] = i;
        r++;
        if (i >= w - 1) h = (h * 33 + a[q[l]] * 4) | 0;
    }
    return h >>> 0;
}
function prefix(a, n) {
    for (let y = 0; y < n; y++) {
        let sum = 0;
        for (let x = 0; x < n; x++) {
            const i = y * n + x;
            sum += a[i];
            a[i] = y === 0 ? sum : sum + a[i - n];
        }
    }
    let h = 0;
    for (let i = 0; i < a.length; i++) h = (h * 33 + a[i] * 4) | 0;
    return h >>> 0;
}
function fenwick(a, idx, tree) {
    const n = tree.length - 1;
    let h = 0;
    for (let i = 0; i < a.length; i++) {
        let k = idx[i] + 1;
        while (k <= n) {
            tree[k] += a[i];
            k += k & -k;
        }
        k = idx[a.length - 1 - i] + 1;
        let s = 0;
        while (k > 0) {
            s += tree[k];
            k -= k & -k;
        }
        h = (33 * h + 4 * s) | 0;
    }
    return h >>> 0;
}
function expand(a) {
    const b = new Int32Array(a.length * 4);
    for (let i = 0; i < b.length; i++) b[i] = a[i >>> 2];
    return b;
}
function rle(a, str) {
    const vals = new Int32Array(a.length),
        lens = new Int32Array(a.length);
    let n = 0;
    for (let i = 0; i < a.length; i++) {
        const x = str ? a.charCodeAt(i) : a[i];
        if (n > 0 && x === vals[n - 1]) lens[n - 1]++;
        else {
            vals[n] = x;
            lens[n] = 1;
            n++;
        }
    }
    let h = n;
    for (let i = 0; i < n; i++)
        h = (33 * ((33 * h + vals[i]) | 0) + lens[i]) | 0;
    return h >>> 0;
}
function main(c) {
    if (c === "merge") sorting();
    else if (c === "kmp")
        console.log(
            kmp(data(1400000, 21, 3), data(6, 22, 3), false),
            kmp(text(data(900000, 23, 3)), text(data(5, 24, 3)), true),
        );
    else if (c === "lcs")
        console.log(
            lcs(data(2400, 25, 15), data(2200, 26, 15), false),
            lcs(text(data(1600, 27, 3)), text(data(1500, 28, 3)), true),
        );
    else if (c === "bag") {
        const a = data(450, 33, 255),
            b = data(450, 34, 1023);
        console.log(
            bag(data(850, 31, 255), data(850, 32, 1023), 16384, false),
            bag(pairs(a, b), b, 8192, true),
        );
    } else if (c === "union") {
        const a = data(145000, 43, 65535),
            b = data(145000, 44, 65535);
        console.log(
            unionFind(
                262144,
                data(550000, 41, 262143),
                data(550000, 42, 262143),
                false,
            ),
            unionFind(65536, pairs(a, b), b, true),
        );
    } else if (c === "topo") console.log(dag(220000, false), dag(90000, true));
    else if (c === "kadane")
        console.log(kadane(signed(2100000, 61)), kadane(real(1050000, 62)));
    else if (c === "window")
        console.log(
            windowMax(signed(900000, 63), 128),
            windowMax(real(450000, 64), 63),
        );
    else if (c === "prefix")
        console.log(
            prefix(signed(1536 * 1536, 65), 1536),
            prefix(real(896 * 896, 66), 896),
        );
    else if (c === "fenwick")
        console.log(
            fenwick(
                signed(350000, 67),
                data(350000, 68, 262143),
                new Int32Array(262145),
            ),
            fenwick(
                real(160000, 69),
                data(160000, 70, 65535),
                new Float64Array(65537),
            ),
        );
    else if (c === "rle")
        console.log(
            rle(expand(data(400000, 71, 255)), false),
            rle(text(expand(data(240000, 72, 3))), true),
        );
    else throw new Error("case");
}
main(process.argv[2]);
