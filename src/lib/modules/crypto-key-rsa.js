// Copyright 2009 The Go Authors. All rights reserved.
// Copyright 2024 The Go Authors. All rights reserved.
// Two-prime checks and generation adapted from Go crypto/internal/fips140/rsa,
// rsa.go and keygen.go. See THIRD_PARTY_NOTICES.md for license and scope.
// Both BigInt and the shared Montgomery field are variable time.
import {
    bigIntString,
    fillKeyBytes,
    keyBufferFrom,
    keyInteger as integer,
    setKeyBytes,
} from "nona:internal/crypto-key-bytes";
import {
    bytesBitLength,
    fillLimbs,
    limbsCompare,
    limbsIsZero,
    MontgomeryField,
} from "nona:internal/crypto-field";

// checkPublicKey, with bounded input sizes enforced by the decoder.
export function rsaDetails(n, e) {
    const publicExponent = integer(e);
    const modulusLength = bytesBitLength(n);
    if (
        modulusLength < 512 ||
        (n[n.length - 1] & 1) === 0 ||
        publicExponent < 3n ||
        (publicExponent & 1n) === 0n ||
        publicExponent > 0x7fffffffn
    )
        throw new Error("Invalid RSA public key");
    return { modulusLength, publicExponent };
}

// NewPrivateKeyWithPrecomputation and checkPrivateKey. Verify the supplied
// CRT exponents against newPrivateKey's reductions of d as well, since the
// JWK exporter also consumes d.
export function validRsaPrivateKey(pub, key) {
    const { modulusLength, publicExponent: e } = pub.details;
    const n = integer(pub.n);
    const p = integer(key.p);
    const q = integer(key.q);
    const d = integer(key.d);
    if (p <= 2n || q <= 2n || p === q || p * q !== n || d >= n) return false;

    const dp = integer(key.dp);
    const dq = integer(key.dq);
    const qi = integer(key.qi);
    const pMinus1 = p - 1n;
    const qMinus1 = q - 1n;
    if (d % pMinus1 !== dp || d % qMinus1 !== dq) return false;
    if ((dp * e) % pMinus1 !== 1n || (dq * e) % qMinus1 !== 1n) return false;
    if (qi >= p || (qi * q) % p !== 1n) return false;

    const diff = p > q ? p - q : q - p;
    const half = Math.floor(modulusLength / 2);
    return (
        bigIntString(diff, 2).length > half - 100 &&
        bytesBitLength(key.d) > half
    );
}

function generationError(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

// Go's trial division table, generated only when RSA generation is requested.
// Each group of three odd primes has a product below 2^32.
function smallPrimes() {
    const primes = [];
    const composite = new Uint8Array(1620);
    for (let p = 3; p < composite.length; p += 2) {
        if (composite[p]) continue;
        primes.push(p);
        for (let i = p * p; i < composite.length; i += 2 * p) composite[i] = 1;
    }
    return primes;
}
function remainder(bytes, divisor) {
    let r = 0;
    for (let i = 0; i < bytes.length; i++) r = (r * 256 + bytes[i]) % divisor;
    return r;
}
function passesTrialDivision(bytes, primes) {
    for (let i = 0; i < primes.length; i += 3) {
        const a = primes[i],
            b = primes[i + 1],
            c = primes[i + 2];
        const r = remainder(bytes, a * b * c);
        if (r % a === 0 || r % b === 0 || r % c === 0) return false;
    }
    return true;
}

// Go's isPrime iteration counts for independently sampled *random* candidates
// of at least 256 bits. Never use this to test externally supplied numbers.
function rounds(bits) {
    if (bits >= 3747) return 3;
    if (bits >= 1345) return 4;
    if (bits >= 476) return 5;
    if (bits >= 400) return 6;
    if (bits >= 347) return 7;
    if (bits >= 308) return 8;
    return 27;
}

// millerRabinSetup and millerRabinIteration, FIPS 186-5 B.3.1.
function probablyPrime(bytes, bits, randomBytes) {
    const field = new MontgomeryField(bytes);
    const n = field.n;
    const minusOne = field.sub(field.element(), field.one, field.element());
    // candidate - 1 = odd * 2^s. Keep the exponent in big-endian bytes.
    const odd = new Uint8Array(bytes);
    odd[odd.length - 1]--;
    let s = 0;
    while (!(odd[odd.length - 1] & 1)) {
        for (let i = odd.length - 1; i > 0; i--)
            odd[i] = (odd[i] >> 1) | (odd[i - 1] << 7);
        odd[0] >>= 1;
        s++;
    }
    try {
        let remaining = rounds(bits);
        // Bound retries even if the entropy source stops producing usable bases.
        for (let tries = 0; tries < 256; tries++) {
            const sample = randomBytes(bytes.length);
            sample[0] &= 255 >> (sample.length * 8 - bits);
            const b = field.fromBytes(sample);
            fillKeyBytes(sample, 0);
            if (!b || limbsIsZero(b) || !limbsCompare(b, field.unit, n))
                continue;
            const base = field.toMont(b);
            if (!limbsCompare(base, minusOne, n)) continue;
            const z = field.pow(base, odd);
            if (limbsCompare(z, field.one, n) !== 0) {
                for (
                    let j = 1;
                    j < s && limbsCompare(z, minusOne, n) !== 0;
                    j++
                )
                    field.mul(z, z, z);
                if (limbsCompare(z, minusOne, n) !== 0) return false;
            }
            if (--remaining === 0) return true;
        }
        throw new Error("Cannot sample RSA primality test bases");
    } finally {
        fillKeyBytes(odd, 0);
    }
}

function gcd(a, b) {
    while (b !== 0n) {
        const r = a % b;
        a = b;
        b = r;
    }
    return a;
}
function inverse(value, modulus) {
    let a = modulus,
        b = value,
        x = 0n,
        y = 1n;
    while (b !== 0n) {
        const q = a / b;
        const r = a - q * b;
        const next = x - q * y;
        a = b;
        b = r;
        x = y;
        y = next;
    }
    if (a !== 1n) return null;
    return x < 0n ? x + modulus : x;
}

// Go crypto/rsa decrypt and decryptAndCheck (two-prime case). Never cache
// blinders or fields on the key. BigInt values themselves cannot be erased.
function modPow(base, exponent, modulus) {
    const field = new MontgomeryField(modulus);
    const bytes = magnitude(base);
    let limbs, power, result;
    try {
        limbs = field.fromBytes(bytes);
        field.mul(limbs, field.r2, limbs);
        power = field.pow(limbs, exponent);
        field.mul(power, field.unit, power);
        result = field.toBytes(power);
        return integer(result);
    } finally {
        fillKeyBytes(bytes, 0);
        if (result) fillKeyBytes(result, 0);
        if (limbs) fillLimbs(limbs, 0);
        if (power) fillLimbs(power, 0);
        fillLimbs(field.m, 0);
        fillLimbs(field.t, 0);
        fillLimbs(field.r2, 0);
        fillLimbs(field.one, 0);
    }
}

function blindedPower(message, prime, factor, exponent, randomBytes) {
    // Randomize each CRT exponent as well as the message. The shared
    // Montgomery exponentiation branches on the bits of its exponent.
    const mask = randomBytes(32);
    let power;
    try {
        power = magnitude(integer(exponent) + integer(mask) * (factor - 1n));
        return modPow(message % factor, power, prime);
    } finally {
        fillKeyBytes(mask, 0);
        if (power) fillKeyBytes(power, 0);
    }
}

export function rsaPrivate(pub, priv, encoded, randomBytes) {
    const n = integer(pub.n);
    const message = integer(encoded);
    const excess = pub.n.length * 8 - pub.details.modulusLength;
    for (let attempt = 0; attempt < 128; attempt++) {
        const sample = randomBytes(pub.n.length);
        let r;
        try {
            sample[0] &= 255 >> excess;
            r = integer(sample);
        } finally {
            fillKeyBytes(sample, 0);
        }
        if (r <= 1n || r >= n) continue;
        const unblind = inverse(r, n);
        if (unblind === null) continue;
        const blinded = (message * modPow(r, pub.e, pub.n)) % n;
        const p = integer(priv.p),
            q = integer(priv.q);
        const a = blindedPower(blinded, priv.p, p, priv.dp, randomBytes);
        const b = blindedPower(blinded, priv.q, q, priv.dq, randomBytes);
        let h = ((a - b) * integer(priv.qi)) % p;
        if (h < 0n) h += p;
        const s = ((b + q * h) * unblind) % n;
        if (modPow(s, pub.e, pub.n) !== message)
            throw new Error("RSA signature check failed");
        const bytes = magnitude(s);
        try {
            const out = new Uint8Array(pub.n.length);
            setKeyBytes(out, bytes, out.length - bytes.length);
            return out;
        } finally {
            fillKeyBytes(bytes, 0);
        }
    }
    throw new Error("Cannot sample RSA blinding factor");
}
function magnitude(value) {
    const hex = bigIntString(value, 16);
    const bytes = keyBufferFrom(hex.length % 2 ? "0" + hex : hex, "hex");
    try {
        // Public and private records must never share a Buffer allocation.
        return new Uint8Array(bytes);
    } finally {
        fillKeyBytes(bytes, 0);
    }
}

// randomPrime, FIPS 186-5 A.1.3. Check coprimality before Miller-Rabin
// because Node also allows small and composite public exponents.
function randomPrime(bits, e, primes, randomBytes) {
    const size = Math.ceil(bits / 8);
    const excess = size * 8 - bits;
    for (let tries = 0; tries < 128 * bits; tries++) {
        const bytes = randomBytes(size);
        try {
            // Two leading ones guarantee a full-width product for odd and even sizes.
            bytes[0] = (bytes[0] & (255 >> excess)) | (192 >> excess);
            if (excess === 7) bytes[1] |= 128;
            bytes[size - 1] |= 1;
            if (!passesTrialDivision(bytes, primes)) continue;
            const candidate = integer(bytes);
            if (gcd(candidate - 1n, e) !== 1n) continue;
            if (probablyPrime(bytes, bits, randomBytes)) return candidate;
        } finally {
            fillKeyBytes(bytes, 0);
        }
    }
    throw new Error("Cannot generate RSA prime");
}

export function generateRsa(bits, exponent, randomBytes) {
    if (bits < 512)
        generationError(
            "ERR_OSSL_KEY_SIZE_TOO_SMALL",
            "RSA key size too small",
        );
    if (exponent === 0) throw new Error("Key generation job failed");
    if (exponent < 3 || exponent > 0x7fffffff || exponent % 2 === 0)
        generationError(
            "ERR_OSSL_RSA_PUB_EXPONENT_OUT_OF_RANGE",
            "RSA public exponent out of range",
        );
    const e = BigInt(exponent);
    const primes = smallPrimes();
    const p = randomPrime(Math.ceil(bits / 2), e, primes, randomBytes);
    const q = randomPrime(Math.floor(bits / 2), e, primes, randomBytes);
    if (p === q) throw new Error("Repeated RSA prime");
    const a = p - 1n,
        b = q - 1n;
    const lambda = (a / gcd(a, b)) * b;
    const d = inverse(e, lambda);
    const qi = inverse(q, p);
    if (d === null || qi === null)
        throw new Error("Invalid RSA key parameters");
    return {
        n: magnitude(p * q),
        e: magnitude(e),
        privateKey: {
            d: magnitude(d),
            p: magnitude(p),
            q: magnitude(q),
            dp: magnitude(d % a),
            dq: magnitude(d % b),
            qi: magnitude(qi),
        },
    };
}
