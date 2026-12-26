function countPrimes(limit) {
    const composite = new Uint8Array(limit + 1);
    for (let p = 2; p * p <= limit; p++) {
        if (composite[p]) continue;
        for (let i = p * p; i <= limit; i += p) {
            composite[i] = 1;
        }
    }

    let count = 0;
    for (let i = 2; i <= limit; i++) {
        if (!composite[i]) count++;
    }
    return count;
}
function sieveWide(limit) {
    const composite = new Uint32Array(limit + 1);
    for (let p = 2; p * p <= limit; p++) {
        if (composite[p]) continue;
        for (let i = p * p; i <= limit; i += p) {
            composite[i] = 1;
        }
    }

    let count = 0;
    for (let i = 2; i <= limit; i++) {
        if (!composite[i]) count++;
    }
    return count;
}
function quicksort(values, lo, hi) {
    while (lo < hi) {
        const pivot = values[(lo + hi) >>> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const temp = values[i];
                values[i] = values[j];
                values[j] = temp;
                i++;
                j--;
            }
        }

        // Recurse on the smaller partition to limit stack depth.
        if (j - lo < hi - i) {
            if (lo < j) quicksort(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quicksort(values, i, hi);
            hi = j;
        }
    }
}
function quickText(values, lo, hi) {
    while (lo < hi) {
        const pivot = values[(lo + hi) >>> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const temp = values[i];
                values[i] = values[j];
                values[j] = temp;
                i++;
                j--;
            }
        }

        // Recurse on the smaller partition to limit stack depth.
        if (j - lo < hi - i) {
            if (lo < j) quickText(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quickText(values, i, hi);
            hi = j;
        }
    }
}
function quickItem(values, lo, hi) {
    while (lo < hi) {
        const pivot = values[(lo + hi) >>> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (values[i].key < pivot.key) i++;
            while (values[j].key > pivot.key) j--;
            if (i <= j) {
                const temp = values[i];
                values[i] = values[j];
                values[j] = temp;
                i++;
                j--;
            }
        }

        // Recurse on the smaller partition to limit stack depth.
        if (j - lo < hi - i) {
            if (lo < j) quickItem(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quickItem(values, i, hi);
            hi = j;
        }
    }
}
function makeGraph(n, degree, seed, to, weight) {
    let x = seed;
    for (let u = 0; u < n; u++) {
        for (let k = 0; k < degree; k++) {
            const e = u * degree + k;
            x ^= x << 13;
            x ^= x >>> 17;
            x ^= x << 5;
            to[e] = k === 0 ? (u + 1) % n : (x >>> 0) % n;
            x ^= x << 13;
            x ^= x >>> 17;
            x ^= x << 5;
            weight[e] = 1 + ((x >>> 0) % 1000);
        }
    }
}
function dijkstra(n, degree, to, weight, source) {
    const dist = new Int32Array(n);
    const keys = new Int32Array(to.length + 1);
    const nodes = new Int32Array(to.length + 1);
    for (let i = 0; i < n; i++) dist[i] = 2147483647;
    dist[source] = 0;
    keys[0] = 0;
    nodes[0] = source;
    let size = 1;

    while (size > 0) {
        const d = keys[0];
        const u = nodes[0];
        size--;
        if (size > 0) {
            const lastKey = keys[size];
            const lastNode = nodes[size];
            let i = 0;
            while (2 * i + 1 < size) {
                let child = 2 * i + 1;
                if (child + 1 < size && keys[child + 1] < keys[child]) child++;
                if (lastKey <= keys[child]) break;
                keys[i] = keys[child];
                nodes[i] = nodes[child];
                i = child;
            }
            keys[i] = lastKey;
            nodes[i] = lastNode;
        }
        if (d !== dist[u]) continue; // A shorter path was queued later.

        const end = (u + 1) * degree;
        for (let e = u * degree; e < end; e++) {
            const v = to[e];
            const next = d + weight[e];
            if (next >= dist[v]) continue;
            dist[v] = next;
            let pos = size;
            size++;
            while (pos > 0) {
                const parent = (pos - 1) >>> 1;
                if (keys[parent] <= next) break;
                keys[pos] = keys[parent];
                nodes[pos] = nodes[parent];
                pos = parent;
            }
            keys[pos] = next;
            nodes[pos] = v;
        }
    }
    return dist;
}
function djEdges(n, degree, edges, source) {
    const dist = new Int32Array(n);
    const keys = new Int32Array(edges.length + 1);
    const nodes = new Int32Array(edges.length + 1);
    for (let i = 0; i < n; i++) dist[i] = 2147483647;
    dist[source] = 0;
    keys[0] = 0;
    nodes[0] = source;
    let size = 1;

    while (size > 0) {
        const d = keys[0];
        const u = nodes[0];
        size--;
        if (size > 0) {
            const lastKey = keys[size];
            const lastNode = nodes[size];
            let i = 0;
            while (2 * i + 1 < size) {
                let child = 2 * i + 1;
                if (child + 1 < size && keys[child + 1] < keys[child]) child++;
                if (lastKey <= keys[child]) break;
                keys[i] = keys[child];
                nodes[i] = nodes[child];
                i = child;
            }
            keys[i] = lastKey;
            nodes[i] = lastNode;
        }
        if (d !== dist[u]) continue; // A shorter path was queued later.

        const end = (u + 1) * degree;
        for (let e = u * degree; e < end; e++) {
            const v = edges[e].to;
            const next = d + edges[e].weight;
            if (next >= dist[v]) continue;
            dist[v] = next;
            let pos = size;
            size++;
            while (pos > 0) {
                const parent = (pos - 1) >>> 1;
                if (keys[parent] <= next) break;
                keys[pos] = keys[parent];
                nodes[pos] = nodes[parent];
                pos = parent;
            }
            keys[pos] = next;
            nodes[pos] = v;
        }
    }
    return dist;
}
function randomWord(x) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x | 0;
}
function input(n, seed, mask) {
    const a = new Int32Array(n);
    let x = seed;
    for (let i = 0; i < n; i++) {
        x = randomWord(x);
        a[i] = x & mask;
    }
    return a;
}
function hash(a) {
    let h = 0;
    for (let i = 0; i < a.length; i++) h = (h * 31 + a[i]) | 0;
    return h >>> 0;
}
function radix(a) {
    let src = a;
    let dst = new Int32Array(a.length);
    const count = new Int32Array(256);
    for (let shift = 0; shift < 32; shift += 8) {
        for (let k = 0; k < 256; k++) count[k] = 0;
        const sign = shift === 24 ? 128 : 0;
        for (let i = 0; i < src.length; i++) {
            const k = ((src[i] >>> shift) & 255) ^ sign;
            count[k]++;
        }
        let pos = 0;
        for (let k = 0; k < 256; k++) {
            const n = count[k];
            count[k] = pos;
            pos += n;
        }
        for (let i = 0; i < src.length; i++) {
            const x = src[i];
            const k = ((x >>> shift) & 255) ^ sign;
            dst[count[k]] = x;
            count[k]++;
        }
        const tmp = src;
        src = dst;
        dst = tmp;
    }
    return src;
}
function multiply(a, bt, n) {
    const c = new Int32Array(n * n);
    for (let i = 0; i < n; i++) {
        const ai = i * n;
        for (let j = 0; j < n; j++) {
            const bj = j * n;
            let s = 0;
            for (let k = 0; k < n; k++) s += a[ai + k] * bt[bj + k];
            c[ai + j] = s;
        }
    }
    return c;
}
function multiplyReal(a, bt, n) {
    const c = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
        const ai = i * n;
        for (let j = 0; j < n; j++) {
            const bj = j * n;
            let s = 0;
            for (let k = 0; k < n; k++) s += a[ai + k] * bt[bj + k];
            c[ai + j] = s;
        }
    }
    return c;
}
function graph(n) {
    const to = new Int32Array(n * 4);
    let x = 0x12345678;
    for (let i = 0; i < n; i++) {
        to[i * 4] = (i + 1) % n;
        for (let j = 1; j < 4; j++) {
            x = randomWord(x);
            to[i * 4 + j] = (x >>> 0) % n;
        }
    }
    return to;
}
function bfs(to, n) {
    const dist = new Int32Array(n);
    for (let i = 0; i < n; i++) dist[i] = -1;
    const queue = new Int32Array(n);
    let head = 0,
        tail = 1;
    queue[0] = 0;
    dist[0] = 0;
    while (head < tail) {
        const v = queue[head++];
        const next = dist[v] + 1;
        for (let e = v * 4; e < v * 4 + 4; e++) {
            const w = to[e];
            if (dist[w] === -1) {
                dist[w] = next;
                queue[tail++] = w;
            }
        }
    }
    if (tail !== n) throw new Error("unreachable vertex");
    return dist;
}
function bfsEdges(to, n) {
    const dist = new Int32Array(n);
    for (let i = 0; i < n; i++) dist[i] = -1;
    const queue = new Int32Array(n);
    let head = 0,
        tail = 1;
    queue[0] = 0;
    dist[0] = 0;
    while (head < tail) {
        const v = queue[head++];
        const next = dist[v] + 1;
        for (let e = v * 4; e < v * 4 + 4; e++) {
            const w = to[e].to;
            if (dist[w] === -1) {
                dist[w] = next;
                queue[tail++] = w;
            }
        }
    }
    if (tail !== n) throw new Error("unreachable vertex");
    return dist;
}
function floyd(dist, n) {
    for (let k = 0; k < n; k++) {
        const kr = k * n;
        for (let i = 0; i < n; i++) {
            const ir = i * n;
            const dik = dist[ir + k];
            for (let j = 0; j < n; j++) {
                const alt = dik + dist[kr + j];
                if (alt < dist[ir + j]) dist[ir + j] = alt;
            }
        }
    }
}
function floydReal(dist, n) {
    for (let k = 0; k < n; k++) {
        const kr = k * n;
        for (let i = 0; i < n; i++) {
            const ir = i * n;
            const dik = dist[ir + k];
            for (let j = 0; j < n; j++) {
                const alt = dik + dist[kr + j];
                if (alt < dist[ir + j]) dist[ir + j] = alt;
            }
        }
    }
}
function levenshtein(a, b) {
    let prev = new Int32Array(b.length + 1);
    let curr = new Int32Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
        curr[0] = i;
        const ch = a[i - 1];
        for (let j = 1; j <= b.length; j++) {
            const replace = prev[j - 1] + (ch === b[j - 1] ? 0 : 1);
            const remove = prev[j] + 1;
            const insert = curr[j - 1] + 1;
            const best = replace < remove ? replace : remove;
            curr[j] = best < insert ? best : insert;
        }
        const tmp = prev;
        prev = curr;
        curr = tmp;
    }
    return prev;
}
function levText(a, b) {
    let prev = new Int32Array(b.length + 1);
    let curr = new Int32Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
        curr[0] = i;
        const ch = a.charCodeAt(i - 1);
        for (let j = 1; j <= b.length; j++) {
            const replace = prev[j - 1] + (ch === b.charCodeAt(j - 1) ? 0 : 1);
            const remove = prev[j] + 1;
            const insert = curr[j - 1] + 1;
            const best = replace < remove ? replace : remove;
            curr[j] = best < insert ? best : insert;
        }
        const tmp = prev;
        prev = curr;
        curr = tmp;
    }
    return prev;
}
function convolution(a, n) {
    const out = new Int32Array(n * n);
    for (let y = 1; y < n - 1; y++) {
        const row = y * n;
        for (let x = 1; x < n - 1; x++) {
            const i = row + x;
            const s =
                a[i - n - 1] +
                2 * a[i - n] +
                a[i - n + 1] +
                2 * a[i - 1] +
                4 * a[i] +
                2 * a[i + 1] +
                a[i + n - 1] +
                2 * a[i + n] +
                a[i + n + 1];
            out[i] = s >> 4;
        }
    }
    return out;
}
function convolutionReal(a, n) {
    const out = new Float64Array(n * n);
    for (let y = 1; y < n - 1; y++) {
        const row = y * n;
        for (let x = 1; x < n - 1; x++) {
            const i = row + x;
            const s =
                a[i - n - 1] +
                2 * a[i - n] +
                a[i - n + 1] +
                2 * a[i - 1] +
                4 * a[i] +
                2 * a[i + 1] +
                a[i + n - 1] +
                2 * a[i + n] +
                a[i + n + 1];
            out[i] = s / 16;
        }
    }
    return out;
}
function searches(a, queries) {
    const result = new Int32Array(queries.length);
    for (let i = 0; i < queries.length; i++) {
        const key = queries[i];
        let lo = 0,
            hi = a.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (a[mid] < key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
function searchItem(a, queries) {
    const result = new Int32Array(queries.length);
    for (let i = 0; i < queries.length; i++) {
        const key = queries[i];
        let lo = 0,
            hi = a.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (a[mid].key < key.key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
function searchText(a, queries) {
    const result = new Int32Array(queries.length);
    for (let i = 0; i < queries.length; i++) {
        const key = queries[i];
        let lo = 0,
            hi = a.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (a[mid] < key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
function fft(real, imag, wr, wi, n) {
    let j = 0;
    for (let i = 1; i < n; i++) {
        let bit = n >>> 1;
        while ((j & bit) !== 0) {
            j ^= bit;
            bit >>>= 1;
        }
        j ^= bit;
        if (i < j) {
            const r = real[i],
                v = imag[i];
            real[i] = real[j];
            imag[i] = imag[j];
            real[j] = r;
            imag[j] = v;
        }
    }
    for (let len = 2; len <= n; len *= 2) {
        const half = len >>> 1,
            step = n / len;
        for (let base = 0; base < n; base += len) {
            for (let k = 0; k < half; k++) {
                const a = base + k,
                    b = a + half;
                const w = k * step;
                const r = real[b] * wr[w] - imag[b] * wi[w];
                const v = real[b] * wi[w] + imag[b] * wr[w];
                real[b] = real[a] - r;
                imag[b] = imag[a] - v;
                real[a] += r;
                imag[a] += v;
            }
        }
    }
}

function hex(x) {
    let s = "";
    for (let j = 28; j >= 0; j -= 4) s += "0123456789abcdef"[(x >>> j) & 15];
    return s;
}
function texts(a) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push(hex(a[i]));
    return v;
}
function records(a) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push({ key: a[i], id: i });
    return v;
}
function edges(a, w) {
    const v = [];
    for (let i = 0; i < a.length; i++) v.push({ to: a[i], weight: w[i] });
    return v;
}
function radixOther(a, str) {
    let dst = new Array(a.length);
    const count = new Int32Array(256);
    for (let j = 0; j < (str ? 8 : 4); j++) {
        for (let k = 0; k < 256; k++) count[k] = 0;
        for (let i = 0; i < a.length; i++) {
            const k = str
                ? a[i].charCodeAt(7 - j)
                : ((a[i].key >>> (8 * j)) & 255) ^ (j === 3 ? 128 : 0);
            count[k]++;
        }
        let pos = 0;
        for (let k = 0; k < 256; k++) {
            let r = count[k];
            count[k] = pos;
            pos += r;
        }
        for (let i = 0; i < a.length; i++) {
            const k = str
                ? a[i].charCodeAt(7 - j)
                : ((a[i].key >>> (8 * j)) & 255) ^ (j === 3 ? 128 : 0);
            dst[count[k]++] = a[i];
        }
        const t = a;
        a = dst;
        dst = t;
    }
    return a;
}
function sortSuite(useRadix) {
    const nums = input(500000, 1234567, -1),
        small = input(32000, 7654321, -1);
    let a = texts(small),
        b = records(small);
    if (useRadix) {
        radix(nums);
        a = radixOther(a, true);
        b = radixOther(b, false);
    } else {
        quicksort(nums, 0, nums.length - 1);
        quickText(a, 0, a.length - 1);
        quickItem(b, 0, b.length - 1);
    }
    for (let i = 1; i < nums.length; i++)
        if (nums[i] < nums[i - 1]) throw new Error("int order");
    let x = 0,
        y = 0;
    for (let i = 0; i < a.length; i++) {
        if (i > 0 && (a[i] < a[i - 1] || b[i].key < b[i - 1].key))
            throw new Error("order");
        if (small[b[i].id] !== b[i].key) throw new Error("payload");
        for (let j = 0; j < 8; j++) x = (31 * x + a[i].charCodeAt(j)) | 0;
        y = (31 * ((31 * y + b[i].key) | 0) + b[i].id) | 0;
    }
    console.log(hash(nums), x >>> 0, y >>> 0);
}
function searchSuite() {
    const a = new Int32Array(65536),
        q = input(500000, 98765, 131071);
    for (let i = 0; i < a.length; i++) a[i] = 2 * i;
    const small = input(32000, 7665, 131071);
    console.log(
        hash(searches(a, q)),
        hash(searchText(texts(a), texts(small))),
        hash(searchItem(records(a), records(small))),
    );
}
function graphs(dj) {
    const n = 60000,
        m = 8000;
    if (dj) {
        const a = new Int32Array(n * 10),
            w = new Int32Array(n * 10);
        makeGraph(n, 10, 321, a, w);
        const b = new Int32Array(m * 10),
            c = new Int32Array(m * 10);
        makeGraph(m, 10, 322, b, c);
        console.log(
            hash(dijkstra(n, 10, a, w, 0)),
            hash(djEdges(m, 10, edges(b, c), 0)),
        );
    } else {
        const a = graph(400000),
            b = graph(32000);
        console.log(hash(bfs(a, 400000)), hash(bfsEdges(edges(b, b), 32000)));
    }
}
function realInput(n, seed) {
    const a = input(n, seed, 255),
        b = new Float64Array(n);
    for (let i = 0; i < n; i++) b[i] = a[i] / 4;
    return b;
}
function digestReal(a) {
    let v = 0;
    for (let i = 0; i < a.length; i++) v = (31 * v + a[i] * 64) | 0;
    return v >>> 0;
}
function editString(n, seed) {
    const a = input(n, seed, 15);
    let s = "";
    for (let i = 0; i < n; i++) s += "abcdefghijklmnop"[a[i]];
    return s;
}
function transform(n, complex) {
    const re = realInput(n, 201),
        im = complex ? realInput(n, 202) : new Float64Array(n);
    const wr = new Float64Array(n / 2),
        wi = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
        const angle = (-2 * Math.PI * i) / n;
        wr[i] = Math.cos(angle);
        wi[i] = Math.sin(angle);
    }
    fft(re, im, wr, wi, n);
    let energy = 0;
    for (let i = 0; i < n; i++) energy += re[i] * re[i] + im[i] * im[i];
    console.log(
        re[0],
        im[0],
        re[1],
        im[1],
        re[n / 4],
        im[n / 4],
        re[n / 2],
        im[n / 2],
        energy / n,
    );
}
function mainMixed(which) {
    if (which === "sieve")
        console.log(countPrimes(6000000), sieveWide(2000000));
    else if (which === "quick" || which === "radix")
        sortSuite(which === "radix");
    else if (which === "dijkstra" || which === "bfs")
        graphs(which === "dijkstra");
    else if (which === "matrix")
        console.log(
            hash(
                multiply(
                    input(384 * 384, 123, 15),
                    input(384 * 384, 456, 15),
                    384,
                ),
            ),
            digestReal(
                multiplyReal(
                    realInput(128 * 128, 123),
                    realInput(128 * 128, 456),
                    128,
                ),
            ),
        );
    else if (which === "floyd") {
        const a = input(320 * 320, 123, 1023),
            b = realInput(128 * 128, 456);
        for (let i = 0; i < 320; i++) a[i * 321] = 0;
        for (let i = 0; i < 128; i++) b[i * 129] = 0;
        floyd(a, 320);
        floydReal(b, 128);
        console.log(hash(a), digestReal(b));
    } else if (which === "lev")
        console.log(
            hash(levenshtein(input(4096, 123, 15), input(4096, 456, 15))),
            hash(levText(editString(1024, 123), editString(1024, 456))),
        );
    else if (which === "conv")
        console.log(
            hash(convolution(input(2048 * 2048, 123, 255), 2048)),
            digestReal(convolutionReal(realInput(512 * 512, 456), 512)),
        );
    else if (which === "search") searchSuite();
    else if (which === "fft") {
        transform(262144, false);
        transform(131072, true);
    } else throw new Error("unknown case");
}
mainMixed(process.argv[2]);
