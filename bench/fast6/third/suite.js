function numbers(n) {
    let a = new Int32Array(n);
    let s = 712367;
    for (let i = 0; i < n; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        a[i] = 1 + (s & 63);
    }
    return a;
}
function bytes(n) {
    let a = new Uint8Array(n);
    let s = 712367;
    for (let i = 0; i < n; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        a[i] = 65 + ((s >>> 8) & 31);
    }
    return a;
}
function digest(a, n) {
    let h = 0;
    for (let i = 0; i < n; i++) {
        h = (h * 31 + a[i]) & 16777215;
    }
    return h;
}
function insertion(a, n) {
    for (let i = 1; i < n; i++) {
        let v = a[i];
        let j = i;
        while (j > 0 && a[j - 1] > v) {
            a[j] = a[j - 1];
            j--;
        }
        a[j] = v;
    }
    return digest(a, n);
}
function heapSort(a, n) {
    let start = n >> 1;
    let end = n;
    while (end > 1) {
        let k = 0;
        if (start > 0) {
            start--;
            k = start;
        } else {
            end--;
            let v = a[end];
            a[end] = a[0];
            a[0] = v;
        }
        while (2 * k + 1 < end) {
            let p = 2 * k + 1;
            if (p + 1 < end && a[p] < a[p + 1]) {
                p++;
            }
            if (a[k] >= a[p]) {
                break;
            }
            let t = a[k];
            a[k] = a[p];
            a[p] = t;
            k = p;
        }
    }
    return digest(a, n);
}
function shellSort(a, n) {
    let gap = n >> 1;
    while (gap > 0) {
        for (let i = gap; i < n; i++) {
            let v = a[i];
            let j = i;
            while (j >= gap && a[j - gap] > v) {
                a[j] = a[j - gap];
                j -= gap;
            }
            a[j] = v;
        }
        gap = gap >> 1;
    }
    return digest(a, n);
}
function countingSort(a, n) {
    let c = new Int32Array(128);
    for (let i = 0; i < n; i++) {
        c[a[i]]++;
    }
    let p = 0;
    for (let j = 0; j < 128; j++) {
        for (let k = 0; k < c[j]; k++) {
            a[p] = j;
            p++;
        }
    }
    return digest(a, n);
}
function quickSelect(a, n) {
    let lo = 0;
    let hi = n - 1;
    let k = n >> 1;
    while (lo < hi) {
        let x = a[(lo + hi) >> 1];
        let i = lo;
        let j = hi;
        while (i <= j) {
            while (a[i] < x) {
                i++;
            }
            while (a[j] > x) {
                j--;
            }
            if (i <= j) {
                let tmp = a[i];
                a[i] = a[j];
                a[j] = tmp;
                i++;
                j--;
            }
        }
        if (k <= j) {
            hi = j;
        } else {
            if (k >= i) {
                lo = i;
            } else {
                break;
            }
        }
    }
    return a[k];
}
function lis(a, n) {
    let tail = new Int32Array(n);
    let len = 0;
    for (let i = 0; i < n; i++) {
        let l = 0;
        let r = len;
        while (l < r) {
            let mid = (l + r) >> 1;
            if (tail[mid] < a[i]) {
                l = mid + 1;
            } else {
                r = mid;
            }
        }
        tail[l] = a[i];
        if (l === len) {
            len++;
        }
    }
    return len * 1000 + tail[len - 1];
}
function nextGreater(a, n) {
    let st = new Int32Array(n);
    let out = new Int32Array(n);
    let top = 0;
    for (let i = 0; i < n; i++) {
        while (top > 0 && a[st[top - 1]] < a[i]) {
            top--;
            out[st[top]] = i + 1;
        }
        st[top] = i;
        top++;
    }
    return digest(out, n);
}
function rainWater(a, n) {
    let l = 0;
    let r = n - 1;
    let x = 0;
    let y = 0;
    let total = 0;
    while (l <= r) {
        if (a[l] <= a[r]) {
            if (a[l] > x) {
                x = a[l];
            }
            total += x - a[l];
            l++;
        } else {
            if (a[r] > y) {
                y = a[r];
            }
            total += y - a[r];
            r--;
        }
    }
    return total;
}
function pairCount(a, n) {
    let c = new Int32Array(128);
    let target = 65;
    if (a[0] > 64) {
        target = 161;
    }
    let total = 0;
    for (let i = 0; i < n; i++) {
        total += c[target - a[i]];
        c[a[i]]++;
    }
    return total;
}
function majority(a, n) {
    let votes = 0;
    let v = 0;
    for (let i = 0; i < n; i++) {
        if (votes === 0) {
            v = a[i];
        }
        if (a[i] === v) {
            votes++;
        } else {
            votes--;
        }
    }
    let count = 0;
    for (let j = 0; j < n; j++) {
        if (a[j] === v) {
            count++;
        }
    }
    if (count * 2 > n) {
        return v;
    }
    return 0 - count;
}
function zFunction(a, n) {
    let z = new Int32Array(n);
    let l = 0;
    let r = 0;
    for (let i = 1; i < n; i++) {
        let len = 0;
        if (i < r) {
            len = z[i - l];
            if (len > r - i) {
                len = r - i;
            }
        }
        while (i + len < n && a[len] === a[i + len]) {
            len++;
        }
        z[i] = len;
        if (i + len > r) {
            l = i;
            r = i + len;
        }
    }
    return digest(z, n);
}
function manacher(a, n) {
    let d = new Int32Array(n);
    let l = 0;
    let r = 0;
    for (let i = 0; i < n; i++) {
        let k = 1;
        if (i < r) {
            k = d[l + r - i - 1];
            if (k > r - i) {
                k = r - i;
            }
        }
        while (k <= i && i + k < n && a[i - k] === a[i + k]) {
            k++;
        }
        d[i] = k;
        if (i + k > r) {
            l = i - k + 1;
            r = i + k;
        }
    }
    return digest(d, n);
}
function palSubsequence(a, n) {
    let dp = new Int32Array(n);
    let i = n;
    while (i > 0) {
        i--;
        let prev = 0;
        dp[i] = 1;
        for (let j = i + 1; j < n; j++) {
            let t = dp[j];
            if (a[i] === a[j]) {
                dp[j] = prev + 2;
            } else {
                if (dp[j - 1] > t) {
                    dp[j] = dp[j - 1];
                }
            }
            prev = t;
        }
    }
    return dp[n - 1];
}
function commonSubstring(a, n) {
    let half = n >> 1;
    let dp = new Int32Array(half + 1);
    let best = 0;
    for (let i = 0; i < half; i++) {
        let j = half;
        while (j > 0) {
            if (a[i] === a[half + j - 1]) {
                dp[j] = dp[j - 1] + 1;
                if (dp[j] > best) {
                    best = dp[j];
                }
            } else {
                dp[j] = 0;
            }
            j--;
        }
    }
    return best;
}
function coinChange(a, n) {
    let dp = new Int32Array(70001);
    for (let i = 1; i < 70001; i++) {
        let best = i;
        for (let j = 0; j < n; j++) {
            let v = a[j];
            if (i >= v && dp[i - v] + 1 < best) {
                best = dp[i - v] + 1;
            }
        }
        dp[i] = best;
    }
    return digest(dp, 70001);
}
function rodCut(a, n) {
    let dp = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
        let best = 0;
        for (let j = 1; j <= i; j++) {
            let v = a[j - 1] + dp[i - j];
            if (v > best) {
                best = v;
            }
        }
        dp[i] = best;
    }
    return digest(dp, n + 1);
}
function matrixChain(a, n) {
    let dp = new Int32Array(n * n);
    for (let width = 2; width < n; width++) {
        for (let i = 0; i < n - width; i++) {
            let j = i + width;
            let best = 1000000000;
            for (let k = i + 1; k < j; k++) {
                let v = dp[i * n + k] + dp[k * n + j] + a[i] * a[k] * a[j];
                if (v < best) {
                    best = v;
                }
            }
            dp[i * n + j] = best;
        }
    }
    return dp[n - 1];
}
function endGame(a, n) {
    let dp = new Int32Array(n);
    for (let i = 0; i < n; i++) {
        dp[i] = a[i];
    }
    for (let width = 1; width < n; width++) {
        for (let j = 0; j < n - width; j++) {
            let x = a[j] - dp[j + 1];
            let y = a[j + width] - dp[j];
            if (x > y) {
                dp[j] = x;
            } else {
                dp[j] = y;
            }
        }
    }
    return dp[0];
}
function trianglePath(a, n) {
    let dp = new Int32Array(1701);
    let p = n;
    let best = 0;
    let i = 1700;
    while (i > 0) {
        i--;
        for (let j = 0; j <= i; j++) {
            let v = dp[j];
            if (dp[j + 1] > v) {
                v = dp[j + 1];
            }
            p--;
            dp[j] = v + a[p];
            if (dp[j] > best) {
                best = dp[j];
            }
        }
    }
    return best;
}
function gridCost(a, n) {
    let dp = new Int32Array(1024);
    for (let i = 0; i < n; i++) {
        let j = i & 1023;
        let v = dp[j];
        if (j > 0 && (i < 1024 || dp[j - 1] < v)) {
            v = dp[j - 1];
        }
        dp[j] = a[i] + v;
    }
    return dp[1023];
}
function components(a, n) {
    let q = new Int32Array(n);
    let count = 0;
    for (let i = 0; i < n; i++) {
        if ((a[i] & 1) === 1) {
            let front = 0;
            let end = 1;
            q[0] = i;
            a[i] = 0;
            count++;
            while (front < end) {
                let k = q[front];
                front++;
                for (let j = 0; j < 4; j++) {
                    let b = k;
                    if (j === 0 && (k & 511) > 0) {
                        b = k - 1;
                    }
                    if (j === 1 && (k & 511) < 511) {
                        b = k + 1;
                    }
                    if (j === 2 && k >= 512) {
                        b = k - 512;
                    }
                    if (j === 3 && k + 512 < n) {
                        b = k + 512;
                    }
                    if ((a[b] & 1) === 1) {
                        a[b] = 0;
                        q[end] = b;
                        end++;
                    }
                }
            }
        }
    }
    return count;
}
function depthFirst(a, n) {
    let st = new Int32Array(2 * n + 1);
    let used = new Int32Array(n);
    let top = 1;
    let h = 0;
    while (top > 0) {
        top--;
        let k = st[top];
        if (used[k] === 0) {
            used[k] = 1;
            h = (h * 31 + k) & 16777215;
            st[top] = (k + 1) % n;
            st[top + 1] = (k + a[k]) % n;
            top += 2;
        }
    }
    return h;
}
function prim(a, n) {
    let cost = new Int32Array(1024);
    let seen = new Int32Array(1024);
    for (let i = 1; i < 1024; i++) {
        cost[i] = 999;
    }
    let sum = 0;
    for (let t = 0; t < 1024; t++) {
        let v = 0;
        let best = 1000;
        for (let j = 0; j < 1024; j++) {
            if (seen[j] === 0 && cost[j] < best) {
                v = j;
                best = cost[j];
            }
        }
        seen[v] = 1;
        sum += best;
        for (let k = 0; k < 1024; k++) {
            let w = a[v * 1024 + k] + a[k * 1024 + v];
            if (w < cost[k]) {
                cost[k] = w;
            }
        }
    }
    return sum;
}
function bellmanFord(a, n) {
    let d = new Int32Array(n);
    for (let i = 1; i < n; i++) {
        d[i] = 10000000;
    }
    for (let pass = 1; pass < n; pass++) {
        let changed = 0;
        let k = n;
        while (k > 0) {
            k--;
            let j = (k + 1) % n;
            let b = (k + 7) % n;
            if (d[j] > d[k] + a[k]) {
                d[j] = d[k] + a[k];
                changed = 1;
            }
            if (d[b] > d[k] + a[j]) {
                d[b] = d[k] + a[j];
                changed = 1;
            }
        }
        if (changed === 0) {
            break;
        }
    }
    return digest(d, n);
}
function weightedSchedule(a, n) {
    let dp = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
        let start = i - a[i - 1];
        if (start < 0) {
            start = 0;
        }
        let v = dp[start] + a[n - i];
        if (v > dp[i - 1]) {
            dp[i] = v;
        } else {
            dp[i] = dp[i - 1];
        }
    }
    return dp[n];
}
function histogram(a, n) {
    let st = new Int32Array(n + 1);
    let top = 0;
    let best = 0;
    for (let i = 0; i <= n; i++) {
        while (top > 0 && (i === n || a[st[top - 1]] > a[i])) {
            top--;
            let l = 0;
            if (top > 0) {
                l = st[top - 1] + 1;
            }
            let area = a[st[top]] * (i - l);
            if (area > best) {
                best = area;
            }
        }
        st[top] = i;
        top++;
    }
    return best;
}
function sparseMin(a, n) {
    let table = new Int32Array(n * 18);
    for (let i = 0; i < n; i++) {
        table[i] = a[i];
    }
    for (let k = 1; k <= 17; k++) {
        let step = 1 << (k - 1);
        for (let j = 0; j <= n - 2 * step; j++) {
            let x = table[(k - 1) * n + j];
            let y = table[(k - 1) * n + j + step];
            if (y < x) {
                x = y;
            }
            table[k * n + j] = x;
        }
    }
    let sum = 0;
    for (let t = 0; t < n; t++) {
        let level = a[t] % 16;
        let width = 1 << level;
        let l = t % (n - 2 * width);
        let x = table[level * n + l];
        let y = table[level * n + l + (width >> 1)];
        if (y < x) {
            x = y;
        }
        sum += x;
    }
    return sum;
}
function distinctWindow(a, n) {
    let freq = new Int32Array(128);
    let count = 0;
    let total = 0;
    for (let i = 0; i < n; i++) {
        if (i >= 48) {
            let v = a[i - 48];
            freq[v]--;
            if (freq[v] === 0) {
                count--;
            }
        }
        if (freq[a[i]] === 0) {
            count++;
        }
        freq[a[i]]++;
        if (i >= 47) {
            total += count;
        }
    }
    return total;
}
function main(which) {
    if (which === "insertion") {
        let n = 5200;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(insertion(x, n), insertion(y, n));
    } else if (which === "heapSort") {
        let n = 100000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(heapSort(x, n), heapSort(y, n));
    } else if (which === "shellSort") {
        let n = 110000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(shellSort(x, n), shellSort(y, n));
    } else if (which === "countingSort") {
        let n = 1000000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(countingSort(x, n), countingSort(y, n));
    } else if (which === "quickSelect") {
        let n = 420000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(quickSelect(x, n), quickSelect(y, n));
    } else if (which === "lis") {
        let n = 240000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(lis(x, n), lis(y, n));
    } else if (which === "nextGreater") {
        let n = 450000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(nextGreater(x, n), nextGreater(y, n));
    } else if (which === "rainWater") {
        let n = 1000000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(rainWater(x, n), rainWater(y, n));
    } else if (which === "pairCount") {
        let n = 300000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(pairCount(x, n), pairCount(y, n));
    } else if (which === "majority") {
        let n = 1200000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(majority(x, n), majority(y, n));
    } else if (which === "zFunction") {
        let n = 800000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(zFunction(x, n), zFunction(y, n));
    } else if (which === "manacher") {
        let n = 650000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(manacher(x, n), manacher(y, n));
    } else if (which === "palSubsequence") {
        let n = 3200;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(palSubsequence(x, n), palSubsequence(y, n));
    } else if (which === "commonSubstring") {
        let n = 5500;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(commonSubstring(x, n), commonSubstring(y, n));
    } else if (which === "coinChange") {
        let n = 100;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(coinChange(x, n), coinChange(y, n));
    } else if (which === "rodCut") {
        let n = 4000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(rodCut(x, n), rodCut(y, n));
    } else if (which === "matrixChain") {
        let n = 300;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(matrixChain(x, n), matrixChain(y, n));
    } else if (which === "endGame") {
        let n = 3800;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(endGame(x, n), endGame(y, n));
    } else if (which === "trianglePath") {
        let n = 1445850;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(trianglePath(x, n), trianglePath(y, n));
    } else if (which === "gridCost") {
        let n = 1048576;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(gridCost(x, n), gridCost(y, n));
    } else if (which === "components") {
        let n = 262144;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(components(x, n), components(y, n));
    } else if (which === "depthFirst") {
        let n = 350000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(depthFirst(x, n), depthFirst(y, n));
    } else if (which === "prim") {
        let n = 1048576;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(prim(x, n), prim(y, n));
    } else if (which === "bellmanFord") {
        let n = 4096;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(bellmanFord(x, n), bellmanFord(y, n));
    } else if (which === "weightedSchedule") {
        let n = 900000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(weightedSchedule(x, n), weightedSchedule(y, n));
    } else if (which === "histogram") {
        let n = 400000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(histogram(x, n), histogram(y, n));
    } else if (which === "sparseMin") {
        let n = 131072;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(sparseMin(x, n), sparseMin(y, n));
    } else if (which === "distinctWindow") {
        let n = 800000;
        let x = new Int32Array(n);
        let y = new Uint8Array(n);
        let s = 712367;
        for (let i = 0; i < n; i++) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            x[i] = 1 + (s & 63);
            y[i] = 65 + ((s >>> 8) & 31);
        }
        console.log(distinctWindow(x, n), distinctWindow(y, n));
    } else throw new Error("case");
}
main(process.argv[2]);
