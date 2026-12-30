// RFC 8017 signature encodings and RSAVP1 shared by TLS and node:crypto.
// The caller supplies the digest so this provider never imports node:crypto.
import {
    bytesBitLength,
    MontgomeryField,
    stripZeros,
} from "nona:internal/crypto-field";
import {
    fillKeyBytes as fill,
    keyBufferFrom,
    keySubarray as subarray,
    setKeyBytes as set,
} from "nona:internal/crypto-key-bytes";

const digestInfoPrefixes = {
    md5: "3020300c06082a864886f70d020505000410",
    sha1: "3021300906052b0e03021a05000414",
    sha256: "3031300d060960864801650304020105000420",
    sha384: "3041300d060960864801650304020205000430",
    sha512: "3051300d060960864801650304020305000440",
};

function equal(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

// RSAVP1. Reject out-of-range representatives without reducing modulo n.
function rsaOpen(pub, signature) {
    const n = stripZeros(pub.n);
    if (
        !(n[n.length - 1] & 1) ||
        n.length < 64 ||
        signature.length !== n.length
    )
        return null;
    const field = new MontgomeryField(n);
    const s = field.fromBytes(signature);
    if (!s) return null;
    return field.toBytes(field.fromMont(field.pow(field.toMont(s), pub.e)));
}

export function encodePkcs1(length, name, digest) {
    const prefix = keyBufferFrom(digestInfoPrefixes[name], "hex");
    const start = length - digest.length - prefix.length;
    if (start < 11) return null;
    const em = new Uint8Array(length);
    em[1] = 1;
    fill(em, 0xff, 2, start - 1);
    set(em, prefix, start);
    set(em, digest, length - digest.length);
    return em;
}

export function verifyPkcs1(pub, name, digest, signature) {
    const em = rsaOpen(pub, signature);
    if (!em) return false;
    const expected = encodePkcs1(em.length, name, digest);
    if (!expected) return false;
    const valid = equal(em, expected);
    fill(expected, 0);
    return valid;
}

// MGF1 with the message digest. XOR in place for both encoding and decoding.
function maskDb(hash, db, h) {
    const input = new Uint8Array(h.length + 4);
    set(input, h);
    try {
        for (let counter = 0, at = 0; at < db.length; counter++) {
            for (let i = 0; i < 4; i++)
                input[h.length + 3 - i] = counter >>> (8 * i);
            const block = hash(input);
            for (let j = 0; j < block.length && at < db.length; j++)
                db[at++] ^= block[j];
            fill(block, 0);
        }
    } finally {
        fill(input, 0);
    }
}

function pssHash(hash, digest, salt) {
    const input = new Uint8Array(8 + digest.length + salt.length);
    try {
        set(input, digest, 8);
        set(input, salt, 8 + digest.length);
        return hash(input);
    } finally {
        fill(input, 0);
    }
}

// emBits = modBits - 1. For modBits = 8k + 1 the encoded message is one
// byte shorter than the signature. The private operation pads the result.
export function encodePss(bits, hash, digest, saltLength, randomBytes) {
    const length = Math.ceil((bits - 1) / 8);
    const max = length - digest.length - 2;
    if (saltLength > max || saltLength < 0) return null;
    const em = new Uint8Array(length);
    const db = subarray(em, 0, max + 1);
    const salt = saltLength ? randomBytes(saltLength) : new Uint8Array(0);
    let h;
    try {
        db[max - saltLength] = 1;
        set(db, salt, max - saltLength + 1);
        h = pssHash(hash, digest, salt);
        maskDb(hash, db, h);
        db[0] &= 255 >> (8 * length - bits + 1);
        set(em, h, db.length);
        em[length - 1] = 0xbc;
        return em;
    } catch (error) {
        fill(em, 0);
        throw error;
    } finally {
        fill(salt, 0);
        if (h) fill(h, 0);
    }
}

// An omitted salt length requests automatic detection. TLS always supplies
// an exact length, including the digest-size default for handshake signatures.
export function verifyPss(pub, hash, digest, signature, saltLength) {
    const opened = rsaOpen(pub, signature);
    if (!opened) return false;
    const bits = bytesBitLength(pub.n) - 1;
    const length = Math.ceil(bits / 8);
    if (
        length < digest.length + 2 ||
        (opened.length > length && opened[0] !== 0)
    )
        return false;
    const em = subarray(opened, opened.length - length);
    if (em[length - 1] !== 0xbc) return false;
    const db = subarray(em, 0, length - digest.length - 1);
    const h = subarray(em, db.length, length - 1);
    const topMask = 255 >> (8 * length - bits);
    if (db[0] & ~topMask) return false;
    maskDb(hash, db, h);
    db[0] &= topMask;
    let i = 0;
    while (i < db.length && db[i] === 0) i++;
    if (i === db.length || db[i] !== 1) return false;
    const salt = subarray(db, i + 1);
    if (saltLength !== undefined && salt.length !== saltLength) return false;
    const expected = pssHash(hash, digest, salt);
    const valid = equal(expected, h);
    fill(expected, 0);
    return valid;
}
