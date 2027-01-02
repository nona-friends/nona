// Shared by the TLS verifier and KeyObject providers. Keep this module
// independent of node:crypto (the TLS code imports its hashes and HMAC).
function bytesOf(value) {
    if (value === undefined || value === null) return new Uint8Array(0);
    if (typeof value === "string") return new TextEncoder().encode(value);
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value))
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError("Expected a string, ArrayBuffer or typed array");
}

// ------------------------------------------------ Montgomery arithmetic

// Residues modulo an odd number on 24-bit limbs (little-endian) in
// Float64Arrays: a product of two limbs stays below 2^48, so every sum in
// the Montgomery multiplication is an exact double. This keeps BigInt
// division out of the point multiplication loops.
const LIMB = 16777216;
// Neither scratch space nor carries containing private RSA residues should
// be passed to application overrides of fill or floor.
const floor = Math.floor;
export const fillLimbs = Function.prototype.call.bind(
    Float64Array.prototype.fill,
);
function limbsFromBytes(bytes, n) {
    const out = new Float64Array(n);
    for (let k = 0; k < bytes.length; k++) {
        const value = bytes[bytes.length - 1 - k];
        if (value) out[(k / 3) | 0] += value * (1 << (8 * (k % 3)));
    }
    return out;
}
function limbsToBytes(limbs, length) {
    const out = new Uint8Array(length);
    for (let k = 0; k < length; k++)
        out[length - 1 - k] = (limbs[(k / 3) | 0] >>> (8 * (k % 3))) & 255;
    return out;
}
function limbsCompare(a, b, n) {
    for (let i = n - 1; i >= 0; i--)
        if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
    return 0;
}
function limbsIsZero(a) {
    for (let i = 0; i < a.length; i++) if (a[i] !== 0) return false;
    return true;
}
/** out = a - b over n limbs; returns the borrow (0 or 1). */
function limbsSub(a, b, out, n) {
    let borrow = 0;
    for (let i = 0; i < n; i++) {
        const v = a[i] - b[i] - borrow;
        borrow = v < 0 ? 1 : 0;
        out[i] = v + borrow * LIMB;
    }
    return borrow;
}
function limbsAdd(a, b, out, n) {
    let carry = 0;
    for (let i = 0; i < n; i++) {
        const v = a[i] + b[i] + carry;
        carry = v >= LIMB ? 1 : 0;
        out[i] = v - carry * LIMB;
    }
    return carry;
}

// RSA validation passes the private exponent to stripZeros. Capture the
// method before application code can wrap it and retain the input.
const subarray = Function.prototype.call.bind(Uint8Array.prototype.subarray);

/** The big-endian bytes without leading zeros. */
function stripZeros(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    return subarray(bytes, i);
}
function bytesBitLength(bytes) {
    bytes = stripZeros(bytes);
    let top = bytes[0],
        bits = 0;
    while (top) {
        bits++;
        top >>= 1;
    }
    return (bytes.length - 1) * 8 + bits;
}
/** Big-endian bytes minus a small number (the value must be larger). */
function bytesMinus(bytes, small) {
    const out = new Uint8Array(bytes);
    for (let i = out.length - 1; i >= 0 && small; i--) {
        const v = out[i] - small;
        out[i] = v;
        small = v < 0 ? 1 : 0;
    }
    return out;
}
function bitOf(bytes, i) {
    const at = bytes.length - 1 - (i >> 3);
    return at < 0 ? 0 : (bytes[at] >> (i & 7)) & 1;
}

class MontgomeryField {
    constructor(modulus) {
        modulus = stripZeros(bytesOf(modulus));
        if (!(modulus[modulus.length - 1] & 1) || bytesBitLength(modulus) < 2)
            throw new RangeError("Montgomery modulus must be odd");
        const n = Math.ceil(modulus.length / 3);
        this.n = n;
        this.modulus = modulus;
        this.byteLength = modulus.length;
        this.m = limbsFromBytes(modulus, n);
        // mPrime = -m^-1 mod 2^24 (Newton iteration doubles the correct bits).
        const m0 = this.m[0];
        let x = 1;
        for (let i = 0; i < 5; i++) {
            const p = (m0 * x) % LIMB;
            x = (x * ((2 - p + LIMB) % LIMB)) % LIMB;
        }
        this.mPrime = (LIMB - x) % LIMB;
        this.t = new Float64Array(n + 2);
        // R^2 mod m, R = 2^(24n), by doubling 1.
        const r2 = new Float64Array(n);
        r2[0] = 1;
        for (let i = 0; i < 48 * n; i++) this.add(r2, r2, r2);
        this.r2 = r2;
        this.unit = new Float64Array(n);
        this.unit[0] = 1;
        this.one = this.toMont(this.unit);
    }
    element() {
        return new Float64Array(this.n);
    }
    /** out = a * b / R mod m (inputs below m; out may alias them). */
    mul(a, b, out) {
        const n = this.n,
            m = this.m,
            t = this.t,
            mp = this.mPrime;
        fillLimbs(t, 0);
        for (let i = 0; i < n; i++) {
            const ai = a[i];
            let c = 0,
                v;
            if (ai !== 0) {
                for (let j = 0; j < n; j++) {
                    v = t[j] + ai * b[j] + c;
                    c = floor(v / LIMB);
                    t[j] = v - c * LIMB;
                }
                v = t[n] + c;
                c = floor(v / LIMB);
                t[n] = v - c * LIMB;
                t[n + 1] += c;
            }
            v = t[0] * mp;
            const q = v - floor(v / LIMB) * LIMB;
            v = t[0] + q * m[0];
            c = floor(v / LIMB);
            for (let j = 1; j < n; j++) {
                v = t[j] + q * m[j] + c;
                c = floor(v / LIMB);
                t[j - 1] = v - c * LIMB;
            }
            v = t[n] + c;
            c = floor(v / LIMB);
            t[n - 1] = v - c * LIMB;
            t[n] = t[n + 1] + c;
            t[n + 1] = 0;
        }
        if (t[n] !== 0 || limbsCompare(t, m, n) >= 0) limbsSub(t, m, out, n);
        else for (let i = 0; i < n; i++) out[i] = t[i];
        return out;
    }
    add(a, b, out) {
        if (
            limbsAdd(a, b, out, this.n) ||
            limbsCompare(out, this.m, this.n) >= 0
        )
            limbsSub(out, this.m, out, this.n);
        return out;
    }
    sub(a, b, out) {
        if (limbsSub(a, b, out, this.n)) limbsAdd(out, this.m, out, this.n);
        return out;
    }
    toMont(a) {
        return this.mul(a, this.r2, this.element());
    }
    fromMont(a) {
        return this.mul(a, this.unit, this.element());
    }
    /** base^exponent for a Montgomery-form base and big-endian exponent bytes. */
    pow(base, exponent) {
        const result = new Float64Array(this.one);
        for (let i = exponent.length * 8 - 1, started = false; i >= 0; i--) {
            if (started) this.mul(result, result, result);
            if (bitOf(exponent, i)) {
                this.mul(result, base, result);
                started = true;
            }
        }
        return result;
    }
    /** a^-1 for a prime modulus (Fermat), in Montgomery form. */
    invert(a) {
        if (!this._minusTwo) this._minusTwo = bytesMinus(this.modulus, 2);
        return this.pow(a, this._minusTwo);
    }
    /** The limbs of big-endian bytes, or null when the value is not below the modulus. */
    fromBytes(bytes) {
        bytes = stripZeros(bytesOf(bytes));
        if (bytes.length > this.byteLength) return null;
        const limbs = limbsFromBytes(bytes, this.n);
        return limbsCompare(limbs, this.m, this.n) < 0 ? limbs : null;
    }
    toBytes(limbs) {
        return limbsToBytes(limbs, this.byteLength);
    }
}

Object.freeze(MontgomeryField.prototype);

// SEC 2 domain parameters, also used by noble-curves p256 and p384.
function nistParameters(name) {
    if (name === "P-256")
        return {
            p: "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff",
            n: "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
            b: "5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b",
            gx: "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
            gy: "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
        };
    if (name === "P-384")
        return {
            p: "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff",
            n: "ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973",
            b: "b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef",
            gx: "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7",
            gy: "3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f",
        };
    throw new RangeError("Unsupported curve");
}

export {
    bytesOf,
    stripZeros,
    bytesBitLength,
    bytesMinus,
    bitOf,
    limbsFromBytes,
    limbsSub,
    limbsCompare,
    limbsIsZero,
    MontgomeryField,
    nistParameters,
};
