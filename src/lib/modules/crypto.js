// node:crypto, the part npm packages use most (issue #249): OS random bytes,
// random UUIDs and integers, the MD5/SHA-1/SHA-256/SHA-512 hashes and HMAC,
// timingSafeEqual, HKDF, KeyObject (#864), RSA, ECDSA and Ed25519 signatures (#866) and X.509
// inspection (#668). PBKDF2 and AES-CBC are private to PKCS#8.
// General cipher APIs and subtle are not provided. The module that
// includes this text defines randomBytes(size) using OS entropy.
import { isAnyArrayBuffer } from "node:util/types";
import { Writable } from "node:stream";
import { installKeyChecks } from "nona:internal/key-object";
import {
    importJwk,
    exportJwk,
    exportSecretJwk,
} from "nona:internal/crypto-jwk";
import { copyKeyBytes, keyBufferString } from "nona:internal/crypto-key-bytes";
import {
    clearPrivateKey,
    generateKeyMaterial,
    samePublicKey,
} from "nona:internal/crypto-key-material";
import { decodeKeyDer, encodeKeyDer } from "nona:internal/crypto-key-der";
import { decodeKeyPem, encodeKeyPem } from "nona:internal/crypto-key-pem";
import { rsaPrivate } from "nona:internal/crypto-key-rsa";
import { signEd25519, verifyEd25519 } from "nona:internal/crypto-key-curves";
import { signEcdsa, verifyEcdsa } from "nona:internal/crypto-ecdsa";
import {
    encodePkcs1,
    encodePss,
    verifyPkcs1,
    verifyPss,
} from "nona:internal/crypto-rsa";
import {
    keyCipher,
    encryptedKeyParameters,
    decryptPkcs8,
    encryptPkcs8,
} from "nona:internal/crypto-key-pbe";
import {
    parseCertificate,
    certificateList,
    formatTime,
    altNameText,
    toHex,
    parseIP,
    equalBytes,
} from "nona:internal/x509-core";

const nativeRandomBytes = randomBytes;
const encodeUtf8 = TextEncoder.prototype.encode.bind(new TextEncoder());
const bufferFrom = Buffer.from;
// Hash-only programs prune the key providers. Capture byte and word operations
// here so wrappers cannot retain keys, pads, schedules or intermediate digests.
const setBytes = Function.prototype.call.bind(Uint8Array.prototype.set);
const fillBytes = Function.prototype.call.bind(Uint8Array.prototype.fill);
const subarray = Function.prototype.call.bind(Uint8Array.prototype.subarray);
const getInt32 = Function.prototype.call.bind(DataView.prototype.getInt32);
const setInt32 = Function.prototype.call.bind(DataView.prototype.setInt32);
const getUint32 = Function.prototype.call.bind(DataView.prototype.getUint32);
const setUint32 = Function.prototype.call.bind(DataView.prototype.setUint32);
const fillWords = Function.prototype.call.bind(Int32Array.prototype.fill);
const fillArray = Function.prototype.call.bind(Array.prototype.fill);
const sliceArray = Function.prototype.call.bind(Array.prototype.slice);
const floor = Math.floor;

// A view can shadow its buffer and bounds. Read the internal slots with
// captured getters, including the typed array brand used to select them.
const isView = ArrayBuffer.isView;
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayTag = viewGetter(typedArrayPrototype, Symbol.toStringTag);
const typedArrayBytes = byteViewReader(typedArrayPrototype);
const dataViewBytes = byteViewReader(DataView.prototype);
function viewGetter(prototype, name) {
    return Function.prototype.call.bind(
        Object.getOwnPropertyDescriptor(prototype, name).get,
    );
}
function byteViewReader(prototype) {
    const buffer = viewGetter(prototype, "buffer");
    const offset = viewGetter(prototype, "byteOffset");
    const length = viewGetter(prototype, "byteLength");
    return (view) => new Uint8Array(buffer(view), offset(view), length(view));
}

function toBytes(value, encoding, name) {
    if (typeof value === "string")
        return encoding && encoding !== "utf8" && encoding !== "utf-8"
            ? new Uint8Array(bufferFrom(value, encoding))
            : encodeUtf8(value);
    if (isView(value))
        return typedArrayTag(value) === undefined
            ? dataViewBytes(value)
            : typedArrayBytes(value);
    if (isAnyArrayBuffer(value)) return new Uint8Array(value);
    const error = new TypeError(
        'The "' +
            name +
            '" argument must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView.',
    );
    error.code = "ERR_INVALID_ARG_TYPE";
    throw error;
}
function concat(chunks, length, prefix) {
    if (length === undefined) {
        length = 0;
        for (let i = 0; i < chunks.length; i++) length += chunks[i].length;
    }
    // A chunk can be the stored HKDF input. Avoid array iterators as well
    // as replaceable byte-copy methods when prepending the HMAC pad.
    let at = prefix ? prefix.length : 0;
    const out = new Uint8Array(at + length);
    if (prefix) setBytes(out, prefix);
    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        setBytes(out, chunk, at);
        at += chunk.length;
    }
    return out;
}
function pad(input, littleEndian, block) {
    const lengthBytes = block === 128 ? 16 : 8;
    const total = Math.ceil((input.length + 1 + lengthBytes) / block) * block;
    const out = new Uint8Array(total);
    setBytes(out, input);
    out[input.length] = 0x80;
    const bits = input.length * 8,
        low = bits >>> 0,
        high = floor(bits / 0x100000000) >>> 0;
    const view = new DataView(out.buffer);
    if (littleEndian) {
        setUint32(view, total - 8, low, true);
        setUint32(view, total - 4, high, true);
    } else {
        setUint32(view, total - 8, high);
        setUint32(view, total - 4, low);
    }
    return out;
}

const md5Shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
    9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
    16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10,
    15, 21,
];
const md5Table = [];
for (let i = 0; i < 64; i++)
    md5Table.push(Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
function md5(input) {
    const data = pad(input, true, 64);
    const m = new Array(16);
    try {
        return md5Blocks(data, m);
    } finally {
        fillBytes(data, 0);
        fillArray(m, 0);
    }
}
function md5Blocks(data, m) {
    const view = new DataView(data.buffer);
    let a0 = 0x67452301,
        b0 = 0xefcdab89,
        c0 = 0x98badcfe,
        d0 = 0x10325476;
    for (let offset = 0; offset < data.length; offset += 64) {
        for (let i = 0; i < 16; i++)
            m[i] = getUint32(view, offset + i * 4, true);
        let a = a0,
            b = b0,
            c = c0,
            d = d0;
        for (let i = 0; i < 64; i++) {
            let f, g;
            if (i < 16) {
                f = (b & c) | (~b & d);
                g = i;
            } else if (i < 32) {
                f = (d & b) | (~d & c);
                g = (5 * i + 1) % 16;
            } else if (i < 48) {
                f = b ^ c ^ d;
                g = (3 * i + 5) % 16;
            } else {
                f = c ^ (b | ~d);
                g = (7 * i) % 16;
            }
            const sum = (a + f + md5Table[i] + m[g]) | 0,
                s = md5Shifts[i];
            a = d;
            d = c;
            c = b;
            b = (b + ((sum << s) | (sum >>> (32 - s)))) | 0;
        }
        a0 = (a0 + a) | 0;
        b0 = (b0 + b) | 0;
        c0 = (c0 + c) | 0;
        d0 = (d0 + d) | 0;
    }
    const out = new Uint8Array(16),
        outView = new DataView(out.buffer);
    setUint32(outView, 0, a0, true);
    setUint32(outView, 4, b0, true);
    setUint32(outView, 8, c0, true);
    setUint32(outView, 12, d0, true);
    return out;
}
function shaOutput(words, length) {
    const out = new Uint8Array(length),
        view = new DataView(out.buffer);
    for (let i = 0; i < length; i += 4) setInt32(view, i, words[i / 4]);
    return out;
}
function sha1(input) {
    const data = pad(input, false, 64);
    const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    const w = new Int32Array(80);
    try {
        return sha1Blocks(data, h, w);
    } finally {
        fillBytes(data, 0);
        fillWords(w, 0);
        fillArray(h, 0);
    }
}
function sha1Blocks(data, h, w) {
    const view = new DataView(data.buffer);
    for (let offset = 0; offset < data.length; offset += 64) {
        for (let i = 0; i < 16; i++) w[i] = getInt32(view, offset + i * 4);
        for (let i = 16; i < 80; i++) {
            const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
            w[i] = (x << 1) | (x >>> 31);
        }
        let a = h[0],
            b = h[1],
            c = h[2],
            d = h[3],
            e = h[4];
        for (let i = 0; i < 80; i++) {
            const f =
                i < 20
                    ? (b & c) | (~b & d)
                    : i < 40
                      ? b ^ c ^ d
                      : i < 60
                        ? (b & c) | (b & d) | (c & d)
                        : b ^ c ^ d;
            const k =
                i < 20
                    ? 0x5a827999
                    : i < 40
                      ? 0x6ed9eba1
                      : i < 60
                        ? 0x8f1bbcdc
                        : 0xca62c1d6;
            const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
            e = d;
            d = c;
            c = (b << 30) | (b >>> 2);
            b = a;
            a = t;
        }
        h[0] = (h[0] + a) | 0;
        h[1] = (h[1] + b) | 0;
        h[2] = (h[2] + c) | 0;
        h[3] = (h[3] + d) | 0;
        h[4] = (h[4] + e) | 0;
    }
    return shaOutput(h, 20);
}
const sha256K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
function sha256(input) {
    const data = pad(input, false, 64);
    const h = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
        0x1f83d9ab, 0x5be0cd19,
    ];
    const w = new Int32Array(64);
    try {
        return sha256Blocks(data, h, w);
    } finally {
        fillBytes(data, 0);
        fillWords(w, 0);
        fillArray(h, 0);
    }
}
function sha256Blocks(data, h, w) {
    const view = new DataView(data.buffer);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < data.length; offset += 64) {
        for (let i = 0; i < 16; i++) w[i] = getInt32(view, offset + i * 4);
        for (let i = 16; i < 64; i++) {
            const s0 =
                    rotr(w[i - 15], 7) ^
                    rotr(w[i - 15], 18) ^
                    (w[i - 15] >>> 3),
                s1 =
                    rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
        }
        // Destructuring would pass the running state to the array iterator.
        let a = h[0],
            b = h[1],
            c = h[2],
            d = h[3],
            e = h[4],
            f = h[5],
            g = h[6],
            hh = h[7];
        for (let i = 0; i < 64; i++) {
            const t1 =
                (hh +
                    (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) +
                    ((e & f) ^ (~e & g)) +
                    sha256K[i] +
                    w[i]) |
                0;
            const t2 =
                ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) +
                    ((a & b) ^ (a & c) ^ (b & c))) |
                0;
            hh = g;
            g = f;
            f = e;
            e = (d + t1) | 0;
            d = c;
            c = b;
            b = a;
            a = (t1 + t2) | 0;
        }
        h[0] = (h[0] + a) | 0;
        h[1] = (h[1] + b) | 0;
        h[2] = (h[2] + c) | 0;
        h[3] = (h[3] + d) | 0;
        h[4] = (h[4] + e) | 0;
        h[5] = (h[5] + f) | 0;
        h[6] = (h[6] + g) | 0;
        h[7] = (h[7] + hh) | 0;
    }
    return shaOutput(h, 32);
}
// SHA-512 on pairs of 32-bit halves (hi, lo).
const sha512K = [
    0x428a2f98, 0xd728ae22, 0x71374491, 0x23ef65cd, 0xb5c0fbcf, 0xec4d3b2f,
    0xe9b5dba5, 0x8189dbbc, 0x3956c25b, 0xf348b538, 0x59f111f1, 0xb605d019,
    0x923f82a4, 0xaf194f9b, 0xab1c5ed5, 0xda6d8118, 0xd807aa98, 0xa3030242,
    0x12835b01, 0x45706fbe, 0x243185be, 0x4ee4b28c, 0x550c7dc3, 0xd5ffb4e2,
    0x72be5d74, 0xf27b896f, 0x80deb1fe, 0x3b1696b1, 0x9bdc06a7, 0x25c71235,
    0xc19bf174, 0xcf692694, 0xe49b69c1, 0x9ef14ad2, 0xefbe4786, 0x384f25e3,
    0x0fc19dc6, 0x8b8cd5b5, 0x240ca1cc, 0x77ac9c65, 0x2de92c6f, 0x592b0275,
    0x4a7484aa, 0x6ea6e483, 0x5cb0a9dc, 0xbd41fbd4, 0x76f988da, 0x831153b5,
    0x983e5152, 0xee66dfab, 0xa831c66d, 0x2db43210, 0xb00327c8, 0x98fb213f,
    0xbf597fc7, 0xbeef0ee4, 0xc6e00bf3, 0x3da88fc2, 0xd5a79147, 0x930aa725,
    0x06ca6351, 0xe003826f, 0x14292967, 0x0a0e6e70, 0x27b70a85, 0x46d22ffc,
    0x2e1b2138, 0x5c26c926, 0x4d2c6dfc, 0x5ac42aed, 0x53380d13, 0x9d95b3df,
    0x650a7354, 0x8baf63de, 0x766a0abb, 0x3c77b2a8, 0x81c2c92e, 0x47edaee6,
    0x92722c85, 0x1482353b, 0xa2bfe8a1, 0x4cf10364, 0xa81a664b, 0xbc423001,
    0xc24b8b70, 0xd0f89791, 0xc76c51a3, 0x0654be30, 0xd192e819, 0xd6ef5218,
    0xd6990624, 0x5565a910, 0xf40e3585, 0x5771202a, 0x106aa070, 0x32bbd1b8,
    0x19a4c116, 0xb8d2d0c8, 0x1e376c08, 0x5141ab53, 0x2748774c, 0xdf8eeb99,
    0x34b0bcb5, 0xe19b48a8, 0x391c0cb3, 0xc5c95a63, 0x4ed8aa4a, 0xe3418acb,
    0x5b9cca4f, 0x7763e373, 0x682e6ff3, 0xd6b2b8a3, 0x748f82ee, 0x5defb2fc,
    0x78a5636f, 0x43172f60, 0x84c87814, 0xa1f0ab72, 0x8cc70208, 0x1a6439ec,
    0x90befffa, 0x23631e28, 0xa4506ceb, 0xde82bde9, 0xbef9a3f7, 0xb2c67915,
    0xc67178f2, 0xe372532b, 0xca273ece, 0xea26619c, 0xd186b8c7, 0x21c0c207,
    0xeada7dd6, 0xcde0eb1e, 0xf57d4f7f, 0xee6ed178, 0x06f067aa, 0x72176fba,
    0x0a637dc5, 0xa2c898a6, 0x113f9804, 0xbef90dae, 0x1b710b35, 0x131c471b,
    0x28db77f5, 0x23047d84, 0x32caab7b, 0x40c72493, 0x3c9ebe0a, 0x15c9bebc,
    0x431d67c4, 0x9c100d4c, 0x4cc5d4be, 0xcb3e42b6, 0x597f299c, 0xfc657e2a,
    0x5fcb6fab, 0x3ad6faec, 0x6c44198c, 0x4a475817,
];
function sha512Like(input, initial, outputLength) {
    const data = pad(input, false, 128);
    const h = sliceArray(initial);
    const w = new Int32Array(160);
    try {
        return sha512Blocks(data, h, w, outputLength);
    } finally {
        fillBytes(data, 0);
        fillWords(w, 0);
        fillArray(h, 0);
    }
}
function sha512Blocks(data, h, w, outputLength) {
    const view = new DataView(data.buffer);
    // 64-bit helpers on (hi, lo) pairs; results through the temporaries rh/rl.
    let rh = 0,
        rl = 0;
    function add(ah, al, bh, bl) {
        const l = (al >>> 0) + (bl >>> 0);
        rh = (ah + bh + floor(l / 0x100000000)) | 0;
        rl = l | 0;
    }
    function rotrH(h, l, n) {
        return n < 32
            ? (h >>> n) | (l << (32 - n))
            : (l >>> (n - 32)) | (h << (64 - n));
    }
    function rotrL(h, l, n) {
        return n < 32
            ? (l >>> n) | (h << (32 - n))
            : (h >>> (n - 32)) | (l << (64 - n));
    }
    for (let offset = 0; offset < data.length; offset += 128) {
        for (let i = 0; i < 32; i++) w[i] = getInt32(view, offset + i * 4);
        for (let i = 16; i < 80; i++) {
            const xh = w[(i - 15) * 2],
                xl = w[(i - 15) * 2 + 1],
                yh = w[(i - 2) * 2],
                yl = w[(i - 2) * 2 + 1];
            const s0h = rotrH(xh, xl, 1) ^ rotrH(xh, xl, 8) ^ (xh >>> 7),
                s0l =
                    rotrL(xh, xl, 1) ^
                    rotrL(xh, xl, 8) ^
                    ((xl >>> 7) | (xh << 25));
            const s1h = rotrH(yh, yl, 19) ^ rotrH(yh, yl, 61) ^ (yh >>> 6),
                s1l =
                    rotrL(yh, yl, 19) ^
                    rotrL(yh, yl, 61) ^
                    ((yl >>> 6) | (yh << 26));
            add(w[(i - 16) * 2], w[(i - 16) * 2 + 1], s0h, s0l);
            add(rh, rl, w[(i - 7) * 2], w[(i - 7) * 2 + 1]);
            add(rh, rl, s1h, s1l);
            w[i * 2] = rh;
            w[i * 2 + 1] = rl;
        }
        let ah = h[0],
            al = h[1],
            bh = h[2],
            bl = h[3],
            ch = h[4],
            cl = h[5],
            dh = h[6],
            dl = h[7],
            eh = h[8],
            el = h[9],
            fh = h[10],
            fl = h[11],
            gh = h[12],
            gl = h[13],
            hh = h[14],
            hl = h[15];
        for (let i = 0; i < 80; i++) {
            const S1h =
                    rotrH(eh, el, 14) ^ rotrH(eh, el, 18) ^ rotrH(eh, el, 41),
                S1l = rotrL(eh, el, 14) ^ rotrL(eh, el, 18) ^ rotrL(eh, el, 41);
            const chh = (eh & fh) ^ (~eh & gh),
                chl = (el & fl) ^ (~el & gl);
            add(hh, hl, S1h, S1l);
            add(rh, rl, chh, chl);
            add(rh, rl, sha512K[i * 2], sha512K[i * 2 + 1]);
            add(rh, rl, w[i * 2], w[i * 2 + 1]);
            const t1h = rh,
                t1l = rl;
            const S0h =
                    rotrH(ah, al, 28) ^ rotrH(ah, al, 34) ^ rotrH(ah, al, 39),
                S0l = rotrL(ah, al, 28) ^ rotrL(ah, al, 34) ^ rotrL(ah, al, 39);
            const majh = (ah & bh) ^ (ah & ch) ^ (bh & ch),
                majl = (al & bl) ^ (al & cl) ^ (bl & cl);
            add(S0h, S0l, majh, majl);
            const t2h = rh,
                t2l = rl;
            hh = gh;
            hl = gl;
            gh = fh;
            gl = fl;
            fh = eh;
            fl = el;
            add(dh, dl, t1h, t1l);
            eh = rh;
            el = rl;
            dh = ch;
            dl = cl;
            ch = bh;
            cl = bl;
            bh = ah;
            bl = al;
            add(t1h, t1l, t2h, t2l);
            ah = rh;
            al = rl;
        }
        const v = [
            ah,
            al,
            bh,
            bl,
            ch,
            cl,
            dh,
            dl,
            eh,
            el,
            fh,
            fl,
            gh,
            gl,
            hh,
            hl,
        ];
        for (let i = 0; i < 16; i += 2) {
            add(h[i], h[i + 1], v[i], v[i + 1]);
            h[i] = rh;
            h[i + 1] = rl;
        }
    }
    return shaOutput(h, outputLength);
}
const sha512Initial = [
    0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b,
    0xa54ff53a, 0x5f1d36f1, 0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f,
    0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179,
];
const sha384Initial = [
    0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17,
    0x152fecd8, 0xf70e5939, 0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511,
    0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4,
];
const algorithms = {
    md5: { hash: md5, block: 64 },
    sha1: { hash: sha1, block: 64 },
    sha256: { hash: sha256, block: 64 },
    sha384: {
        hash: (input) => sha512Like(input, sha384Initial, 48),
        block: 128,
    },
    sha512: {
        hash: (input) => sha512Like(input, sha512Initial, 64),
        block: 128,
    },
};
const aliases = {
    "rsa-md5": "md5",
    "rsa-sha1": "sha1",
    "sha-1": "sha1",
    "rsa-sha256": "sha256",
    "sha-256": "sha256",
    "sha-384": "sha384",
    "rsa-sha384": "sha384",
    "rsa-sha512": "sha512",
    "sha-512": "sha512",
};
function algorithmOf(name) {
    const key = String(name).toLowerCase();
    const found = algorithms[aliases[key] || key];
    if (!found) {
        const error = new Error("Digest method not supported");
        error.code = "ERR_CRYPTO_INVALID_DIGEST";
        throw error;
    }
    return found;
}
function output(bytes, encoding) {
    const buffer = Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
    );
    return encoding === undefined || encoding === "buffer"
        ? buffer
        : buffer.toString(encoding);
}

// Only the factories can associate bytes with a key. In particular neither
// the prototype nor a user-supplied export method is proof of key ownership.
const keyRecords = new WeakMap();
// Do not pass private records through later WeakMap prototype overrides.
const lookupKey = keyRecords.get.bind(keyRecords);
const setKey = keyRecords.set.bind(keyRecords);
const hasKey = keyRecords.has.bind(keyRecords);
let checksInstalled = false;
function storeKey(key, record) {
    if (!checksInstalled) {
        installKeyChecks(hasKey, keyObjectsDiffer);
        checksInstalled = true;
    }
    setKey(key, record);
}
function keyObjectsDiffer(a, b) {
    const x = lookupKey(a);
    const y = lookupKey(b);
    if (x === undefined || y === undefined) return x !== y;
    return !equalKeyRecords(x, y);
}
function equalKeyRecords(record, other) {
    if (record.type !== other.type) return false;
    if (record.type !== "secret")
        return samePublicKey(record.publicKey, other.publicKey);
    return (
        record.bytes.length === other.bytes.length &&
        timingSafeEqualBytes(record.bytes, other.bytes)
    );
}
function keyError(code, message) {
    const error = new TypeError(message);
    error.code = code;
    throw error;
}
function keyRecord(key) {
    const record = lookupKey(key);
    if (record === undefined)
        keyError(
            "ERR_INVALID_THIS",
            'Value of "this" must be of type KeyObject',
        );
    return record;
}
function secretBytes(key) {
    const record = keyRecord(key);
    if (record.type !== "secret")
        keyError("ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE", "Expected a secret key");
    return record.bytes;
}
function checkKeyOptions(options, allowed) {
    if (
        options === null ||
        typeof options !== "object" ||
        Array.isArray(options)
    )
        keyError(
            "ERR_INVALID_ARG_TYPE",
            'The "options" argument must be of type object.',
        );
    for (const property of Reflect.ownKeys(options))
        if (!allowed.includes(property))
            keyError("ERR_INVALID_ARG_VALUE", "Unsupported key option");
}
function keyOption(options, name, ...extra) {
    checkKeyOptions(options, [name, ...extra]);
    return options[name];
}
export class KeyObject {
    constructor(type) {
        keyError(
            type === "secret" || type === "public" || type === "private"
                ? "ERR_INVALID_ARG_TYPE"
                : "ERR_INVALID_ARG_VALUE",
            "Use a crypto key factory to create a KeyObject",
        );
    }
    get type() {
        return keyRecord(this).type;
    }
    equals(otherKeyObject) {
        const record = keyRecord(this);
        const other = lookupKey(otherKeyObject);
        if (other === undefined)
            keyError(
                "ERR_INVALID_ARG_TYPE",
                'The "otherKeyObject" argument must be an instance of KeyObject.',
            );
        return equalKeyRecords(record, other);
    }
}
Object.defineProperty(KeyObject.prototype, Symbol.toStringTag, {
    value: "KeyObject",
    configurable: true,
});
class SecretKeyObject extends KeyObject {
    constructor() {
        super("secret");
    }
    get symmetricKeySize() {
        return secretBytes(this).byteLength;
    }
    export(options) {
        const bytes = secretBytes(this);
        const format =
            options === undefined ? undefined : keyOption(options, "format");
        if (options && ("cipher" in options || "passphrase" in options))
            keyError("ERR_INVALID_ARG_VALUE", "Cannot encrypt a secret key");
        if (format === "jwk") return exportSecretJwk(bytes);
        if (format === undefined || format === "buffer")
            return copyKeyBytes(bytes);
        keyError(
            "ERR_INVALID_ARG_VALUE",
            'The "options.format" property must be "buffer" or "jwk".',
        );
    }
}
function makeSecretKey(bytes) {
    const key = Object.create(SecretKeyObject.prototype);
    storeKey(key, { type: "secret", bytes });
    return key;
}
function rawKeyBytes(key, encoding) {
    return toBytes(key, encoding === "buffer" ? undefined : encoding, "key");
}
export function createSecretKey(key, encoding) {
    const bytes = rawKeyBytes(key, encoding);
    return makeSecretKey(
        typeof key === "string" ? bytes : new Uint8Array(bytes),
    );
}

function asymmetricRecord(key) {
    const record = keyRecord(key);
    if (record.type === "secret")
        keyError(
            "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
            "Expected an asymmetric key",
        );
    return record;
}
class AsymmetricKeyObject extends KeyObject {
    get asymmetricKeyType() {
        return asymmetricRecord(this).publicKey.algorithm;
    }
    get asymmetricKeyDetails() {
        return { ...asymmetricRecord(this).publicKey.details };
    }
}
function privateKeyType(type) {
    return type === "pkcs8" || type === "sec1" || type === "pkcs1";
}
function publicKeyType(type) {
    return type === "spki" || type === "pkcs1";
}
function encodedKeyBytes(text, encoding) {
    const bytes = bufferFrom(text, encoding);
    // Reject truncated hex, ignored base64 characters and lossy conversions.
    const canonical =
        encoding?.toLowerCase() === "hex" ? text.toLowerCase() : text;
    if (keyBufferString(bytes, encoding) !== canonical) {
        fillBytes(bytes, 0);
        keyError("ERR_INVALID_ARG_VALUE", "Invalid key encoding");
    }
    return bytes;
}
function passphraseBytes(value, encoding) {
    // Always own the bytes we clear. Hex needs at most two characters per
    // byte. Bound both the string and its decoded length before derivation.
    if (typeof value === "string" && value.length <= 2048) {
        const bytes =
            encoding === undefined
                ? encodeUtf8(value)
                : encodedKeyBytes(value, encoding);
        if (bytes.length <= 1024) return bytes;
        fillBytes(bytes, 0);
    } else if (Buffer.isBuffer(value) && isView(value)) {
        const bytes = rawKeyBytes(value);
        if (bytes.length <= 1024) return new Uint8Array(bytes);
    }
    keyError(
        "ERR_INVALID_ARG_VALUE",
        "Expected a string or Buffer passphrase of at most 1024 bytes",
    );
}
// Validate and snapshot the entire encoding before starting a generation
// job. The caller owns the password copy even when generation itself fails.
function keyEncoding(algorithm, isPrivate, options, operation) {
    const generation = operation === "generate";
    const format = keyOption(options, "format", "type", "cipher", "passphrase");
    const { type, cipher, passphrase } = options;
    const encoding = { format, type, cipher: undefined, password: undefined };
    const hasPassword = passphrase !== undefined;
    const hasCipher = cipher !== undefined;
    if (hasPassword || hasCipher) {
        if (!isPrivate || operation === "public")
            keyError("ERR_INVALID_ARG_VALUE", "Cannot encrypt a public key");
        if (generation && hasPassword !== hasCipher)
            keyError(
                "ERR_INVALID_ARG_VALUE",
                "Expected both cipher and passphrase",
            );
        if (
            type !== "pkcs8" ||
            (format !== "pem" && format !== "der") ||
            !hasPassword ||
            !hasCipher ||
            !Object.hasOwn(options, "passphrase") ||
            !Object.hasOwn(options, "cipher")
        ) {
            const error = new Error(
                "Encryption requires PKCS#8 PEM or DER, cipher and passphrase",
            );
            error.code = "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS";
            throw error;
        }
        if (typeof cipher !== "string")
            keyError("ERR_INVALID_ARG_VALUE", "Expected a cipher name");
        encoding.cipher = keyCipher(cipher);
        encoding.password = passphraseBytes(passphrase);
        return encoding;
    }
    // Node generation allows a redundant, compatible type on a JWK.
    if (
        format === "jwk" &&
        (generation ? type === undefined : !Object.hasOwn(options, "type"))
    )
        return encoding;
    if (
        format !== "der" &&
        format !== "pem" &&
        !(generation && format === "jwk")
    )
        keyError("ERR_INVALID_ARG_VALUE", "Unsupported key export format");
    // A borrowed export method and the actual receiver must both allow the
    // requested type. Generation has no method receiver to check.
    if (
        ((isPrivate || operation === "private") && !privateKeyType(type)) ||
        ((!isPrivate || operation === "public") && !publicKeyType(type))
    )
        keyError("ERR_INVALID_ARG_VALUE", "Invalid key export type");
    if (
        (type === "pkcs1" && algorithm !== "rsa") ||
        (type === "sec1" && algorithm !== "ec")
    ) {
        const error = new Error("Incompatible key export type");
        error.code = "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS";
        throw error;
    }
    return encoding;
}
function encodeAsymmetric(record, encoding) {
    const { format, type, cipher, password } = encoding;
    if (format === "jwk") return exportJwk(record.publicKey, record.privateKey);
    const der = encodeKeyDer(record.publicKey, record.privateKey, type);
    if (format === "der" && !cipher) return der;
    try {
        if (!cipher) return encodeKeyPem(der, type, record.type);
        const encrypted = encryptPkcs8(
            der,
            cipher,
            password,
            pbkdf2Sha256,
            keyRandomBytes,
        );
        return format === "der"
            ? encrypted
            : encodeKeyPem(encrypted, type, "encrypted");
    } finally {
        if (record.type === "private") fillBytes(der, 0);
    }
}
function exportAsymmetric(key, options, method) {
    const record = asymmetricRecord(key);
    const encoding = keyEncoding(
        record.publicKey.algorithm,
        record.type === "private",
        options,
        method,
    );
    try {
        return encodeAsymmetric(record, encoding);
    } finally {
        if (encoding.password) fillBytes(encoding.password, 0);
    }
}
class PrivateKeyObject extends AsymmetricKeyObject {
    constructor() {
        super("private");
    }
    export(options) {
        return exportAsymmetric(this, options, "private");
    }
}
class PublicKeyObject extends AsymmetricKeyObject {
    constructor() {
        super("public");
    }
    export(options) {
        return exportAsymmetric(this, options, "public");
    }
}

function isEncodedKey(value) {
    return (
        typeof value === "string" || isView(value) || isAnyArrayBuffer(value)
    );
}
function keyDataError(encrypted) {
    // Do not distinguish padding from inner key validation failures.
    const error = new Error(
        encrypted
            ? "Cannot decrypt private key"
            : "Invalid or unsupported key data",
    );
    error.code = encrypted ? "ERR_OSSL_BAD_DECRYPT" : "ERR_NONA_DER";
    throw error;
}
function readKeyContainer(
    key,
    format,
    type,
    encoding,
    requirePrivate,
    forSignature,
) {
    let bytes, container;
    try {
        bytes =
            typeof key === "string"
                ? encodedKeyBytes(key, encoding)
                : new Uint8Array(rawKeyBytes(key));
        container =
            format === "pem"
                ? decodeKeyPem(bytes, requirePrivate)
                : {
                      der: bytes,
                      type,
                      kind: requirePrivate ? "private" : undefined,
                  };
        // DER PKCS#8 admits both forms. A PEM label specifies exactly one.
        const params =
            container.type === "pkcs8"
                ? encryptedKeyParameters(container.der)
                : undefined;
        if (
            format === "pem" &&
            container.type === "pkcs8" &&
            container.encrypted !== !!params
        )
            throw new Error("Incorrect PKCS#8 PEM label");
        return { ...container, params };
    } catch {
        if (container) fillBytes(container.der, 0);
        if (forSignature && format === "pem")
            signatureError("ERR_OSSL_UNSUPPORTED", "Unsupported key data");
        keyDataError(false);
    } finally {
        if (format === "pem" && bytes) fillBytes(bytes, 0);
    }
}
function importEncodedKey(key, options, requirePrivate, forSignature) {
    const { format = "pem", type, encoding } = options;
    if (format !== "pem" && format !== "der")
        keyError("ERR_INVALID_ARG_VALUE", "Unsupported key import format");
    if (
        (format === "der" || type !== undefined) &&
        !privateKeyType(type) &&
        (requirePrivate || !publicKeyType(type))
    )
        keyError("ERR_INVALID_ARG_VALUE", "Invalid key import type");
    if (encoding !== undefined && !Buffer.isEncoding(encoding))
        keyError("ERR_INVALID_ARG_VALUE", "Unsupported key encoding");
    const passphrase = options.passphrase;
    const hasPassword = passphrase !== undefined;
    if (
        "cipher" in options ||
        (hasPassword && !Object.hasOwn(options, "passphrase")) ||
        (hasPassword && type !== undefined && type !== "pkcs8")
    )
        keyError(
            "ERR_INVALID_ARG_VALUE",
            "Invalid encryption options for key import",
        );
    const container = readKeyContainer(
        key,
        format,
        type,
        encoding,
        requirePrivate,
        forSignature,
    );
    const { der, params } = container;
    let password;
    try {
        if (hasPassword && !params)
            keyError(
                "ERR_INVALID_ARG_VALUE",
                "Passphrase requires an encrypted private key",
            );
        if (params && !hasPassword)
            keyError(
                "ERR_MISSING_PASSPHRASE",
                "Passphrase required for encrypted key",
            );
        if (params) password = passphraseBytes(passphrase, encoding);
        try {
            const plain = params
                ? decryptPkcs8(params, password, pbkdf2Sha256)
                : der;
            return decodeKeyDer(
                plain,
                container.type,
                container.kind,
                algorithms.sha512.hash,
                requirePrivate,
            );
        } catch {
            keyDataError(!!params);
        }
    } finally {
        if (password) fillBytes(password, 0);
        fillBytes(der, 0);
    }
}
function asymmetricInput(options, requirePrivate) {
    if (isEncodedKey(options))
        return importEncodedKey(options, {}, requirePrivate);
    const direct = lookupKey(options);
    const key = direct
        ? options
        : keyOption(options, "key", "format", "type", "encoding", "passphrase");
    if (isEncodedKey(key))
        return importEncodedKey(key, options, requirePrivate);
    if (
        !direct &&
        (Object.hasOwn(options, "type") ||
            Object.hasOwn(options, "encoding") ||
            options.passphrase !== undefined ||
            "cipher" in options)
    )
        keyError("ERR_INVALID_ARG_VALUE", "Unsupported key option");
    const record = direct ?? lookupKey(key);
    if (record !== undefined) {
        if (requirePrivate)
            keyError("ERR_INVALID_ARG_TYPE", "Expected key data");
        if (record.type !== "private")
            keyError(
                "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
                "Expected a private key",
            );
        if (!direct && Object.hasOwn(options, "format"))
            keyError(
                "ERR_INVALID_ARG_VALUE",
                "Unexpected format for KeyObject",
            );
        return record;
    }
    return importJwkInput(key, options, requirePrivate);
}
function importJwkInput(key, options, requirePrivate) {
    if (
        key === null ||
        typeof key !== "object" ||
        Array.isArray(key) ||
        options.format !== "jwk"
    )
        keyError("ERR_INVALID_ARG_TYPE", "Expected a JWK and format");
    return importJwk(key, requirePrivate, algorithms.sha512.hash);
}
function asymmetricResult(publicKey, privateKey, encoding) {
    const type = privateKey ? "private" : "public";
    const record = { type, publicKey, privateKey };
    if (encoding) return encodeAsymmetric(record, encoding);
    const key = Object.create(
        privateKey ? PrivateKeyObject.prototype : PublicKeyObject.prototype,
    );
    storeKey(key, record);
    return key;
}
export function createPrivateKey(options) {
    const { publicKey, privateKey } = asymmetricInput(options, true);
    return asymmetricResult(publicKey, privateKey);
}
export function createPublicKey(options) {
    // Keep only the independent public record, even for private input.
    // Never call key.export or retain a back-reference to its owner.
    const { publicKey } = asymmetricInput(options, false);
    return asymmetricResult(publicKey);
}

function keyRandomBytes(size) {
    const bytes = nativeRandomBytes(size);
    if (!(bytes instanceof Uint8Array) || bytes.length !== size) {
        if (bytes instanceof Uint8Array) fillBytes(bytes, 0);
        throw new Error("Cannot obtain OS entropy");
    }
    return bytes;
}
function uint32Option(value, name) {
    if (typeof value !== "number")
        keyError("ERR_INVALID_ARG_TYPE", name + " must be a number");
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
        const error = new RangeError(
            name + " must be an unsigned 32-bit integer",
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    return value;
}
function pairEncoding(type, isPrivate, options) {
    if (options === undefined || options === null) return undefined;
    if (typeof options !== "object")
        keyError("ERR_INVALID_ARG_VALUE", "Invalid key encoding");
    return keyEncoding(type, isPrivate, options, "generate");
}
function keyPairOptions(type, options) {
    if (typeof type !== "string")
        keyError(
            "ERR_INVALID_ARG_TYPE",
            'The "type" argument must be of type string.',
        );
    if (options === undefined) options = {};
    const allowed = ["publicKeyEncoding", "privateKeyEncoding"];
    if (type === "rsa") allowed.push("modulusLength", "publicExponent");
    if (type === "ec") allowed.push("namedCurve", "paramEncoding");
    checkKeyOptions(options, allowed);
    const job = Object.create(null);
    job.type = type;
    if (type === "rsa") {
        job.modulusLength = uint32Option(
            options.modulusLength,
            "modulusLength",
        );
        if (job.modulusLength > 16384) {
            const error = new RangeError(
                "RSA modulus length exceeds 16384 bits",
            );
            error.code = "ERR_OUT_OF_RANGE";
            throw error;
        }
        job.publicExponent = uint32Option(
            options.publicExponent ?? 65537,
            "publicExponent",
        );
    } else if (type === "ec") {
        const name = options.namedCurve;
        if (typeof name !== "string")
            keyError("ERR_INVALID_ARG_TYPE", "Expected a named curve");
        const param = options.paramEncoding ?? "named";
        if (param !== "named" && param !== "explicit")
            keyError("ERR_INVALID_ARG_VALUE", "Invalid EC parameter encoding");
        job.explicit = param === "explicit";
        if (name === "prime256v1" || name === "P-256") job.crv = "P-256";
        else if (name === "secp384r1" || name === "P-384") job.crv = "P-384";
        else keyError("ERR_CRYPTO_INVALID_CURVE", "Unsupported EC curve");
    } else if (type !== "ed25519") {
        keyError("ERR_INVALID_ARG_VALUE", "Unsupported key pair type");
    }
    job.publicEncoding = pairEncoding(type, false, options.publicKeyEncoding);
    job.privateEncoding = pairEncoding(type, true, options.privateKeyEncoding);
    return job;
}
function generatePair(job) {
    let unclaimed;
    try {
        const { publicKey, privateKey } = generateKeyMaterial(
            job,
            keyRandomBytes,
            algorithms.sha512.hash,
        );
        unclaimed = privateKey;
        const result = {
            publicKey: asymmetricResult(
                publicKey,
                undefined,
                job.publicEncoding,
            ),
            privateKey: asymmetricResult(
                publicKey,
                privateKey,
                job.privateEncoding,
            ),
        };
        // Only an unencoded private KeyObject takes ownership of these bytes.
        if (!job.privateEncoding) unclaimed = undefined;
        return result;
    } finally {
        if (job.privateEncoding?.password)
            fillBytes(job.privateEncoding.password, 0);
        if (unclaimed) clearPrivateKey(unclaimed);
    }
}
export function generateKeyPairSync(type, options) {
    return generatePair(keyPairOptions(type, options));
}
export function generateKeyPair(type, options, callback) {
    if (typeof options === "function") {
        callback = options;
        options = undefined;
    }
    if (typeof callback !== "function")
        keyError(
            "ERR_INVALID_ARG_TYPE",
            'The "callback" argument must be of type function.',
        );
    const job = keyPairOptions(type, options);
    setImmediate(() => {
        let pair;
        try {
            pair = generatePair(job);
        } catch (error) {
            callback(error);
            return;
        }
        callback(null, pair.publicKey, pair.privateKey);
    });
}
// util.promisify normally collects multiple success values in an array.
// Keep this next to generateKeyPair so built-in pruning can remove both.
Object.defineProperty(
    generateKeyPair,
    Symbol.for("nodejs.util.promisify.custom"),
    {
        value(type, options) {
            return new Promise((resolve, reject) => {
                generateKeyPair(
                    type,
                    options,
                    (error, publicKey, privateKey) => {
                        if (error) reject(error);
                        else resolve({ publicKey, privateKey });
                    },
                );
            });
        },
    },
);

function keyByteLength(type, options) {
    if (typeof type !== "string")
        keyError(
            "ERR_INVALID_ARG_TYPE",
            'The "type" argument must be of type string.',
        );
    const length = keyOption(options, "length");
    if (type === "aes") {
        if (length !== 128 && length !== 192 && length !== 256)
            keyError(
                "ERR_INVALID_ARG_VALUE",
                'The "options.length" property must be 128, 192 or 256.',
            );
    } else if (type === "hmac") {
        if (typeof length !== "number")
            keyError(
                "ERR_INVALID_ARG_TYPE",
                'The "options.length" property must be of type number.',
            );
        if (!Number.isInteger(length) || length < 8 || length > 2147483647) {
            const error = new RangeError(
                'The "options.length" property must be an integer between 8 and 2147483647.',
            );
            error.code = "ERR_OUT_OF_RANGE";
            throw error;
        }
    } else {
        keyError(
            "ERR_INVALID_ARG_VALUE",
            'The "type" argument must be "aes" or "hmac".',
        );
    }
    return Math.floor(length / 8);
}
export function generateKeySync(type, options) {
    return makeSecretKey(keyRandomBytes(keyByteLength(type, options)));
}
export function generateKey(type, options, callback) {
    if (typeof callback !== "function")
        keyError(
            "ERR_INVALID_ARG_TYPE",
            'The "callback" argument must be of type function.',
        );
    const size = keyByteLength(type, options);
    setImmediate(() => {
        let key;
        try {
            key = makeSecretKey(keyRandomBytes(size));
        } catch (error) {
            callback(error);
            return;
        }
        callback(null, key);
    });
}

// Keep signature options separate from the strict option sets accepted by
// createPrivateKey and createPublicKey.
function signatureError(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

const hasOwn = Object.hasOwn;
const signatureAliases = {
    "ssl3-md5": "md5",
    "ssl3-sha1": "sha1",
    "rsa-sha1-2": "sha1",
    "rsa-sha-1": "sha1",
    "sha2-256": "sha256",
    "sha2-384": "sha384",
    "sha2-512": "sha512",
    "rsa-sha2-256": "sha256",
    "rsa-sha2-384": "sha384",
    "rsa-sha2-512": "sha512",
    md5withrsaencryption: "md5",
    sha1withrsaencryption: "sha1",
    sha256withrsaencryption: "sha256",
    sha384withrsaencryption: "sha384",
    sha512withrsaencryption: "sha512",
};
function signatureDigest(algorithm) {
    if (algorithm === null || algorithm === undefined) return "sha256";
    const key = algorithm.toLowerCase();
    if (hasOwn(aliases, key)) return aliases[key];
    if (hasOwn(signatureAliases, key)) return signatureAliases[key];
    if (hasOwn(algorithms, key)) return key;
    keyError("ERR_CRYPTO_INVALID_DIGEST", "Invalid digest");
}
function signatureInteger(value, name) {
    if (
        value !== undefined &&
        (typeof value !== "number" || (value | 0) !== value)
    )
        keyError("ERR_INVALID_ARG_VALUE", "Invalid " + name);
    return value;
}
function signatureOptions(key, streaming) {
    const padding = signatureInteger(key.padding, "padding");
    const saltLength = signatureInteger(key.saltLength, "saltLength");
    const { dsaEncoding = "der" } = key;
    if (dsaEncoding !== "der" && dsaEncoding !== "ieee-p1363")
        keyError("ERR_INVALID_ARG_VALUE", "Invalid dsaEncoding");
    // Only the one-shot API accepts a context.
    const context = streaming ? undefined : key.context;
    let contextBytes;
    if (context !== undefined) {
        if (!isView(context))
            keyError("ERR_INVALID_ARG_TYPE", "Expected a context byte view");
        contextBytes = toBytes(context, undefined, "context");
    }
    return {
        padding,
        saltLength,
        dsaEncoding,
        context: contextBytes,
        streaming,
    };
}

function signatureData(algorithm, data, callback, signing) {
    if (algorithm != null && typeof algorithm !== "string")
        keyError("ERR_INVALID_ARG_TYPE", "Expected a digest name");
    if (callback !== undefined && typeof callback !== "function")
        keyError("ERR_INVALID_ARG_TYPE", "Expected a callback function");
    return {
        algorithm,
        bytes: toBytes(data, undefined, "data"),
        ownsBytes: typeof data === "string",
        callback,
        signing,
        streaming: false,
    };
}

// Resolve the key once, without consulting a user-visible type or export.
function signatureKey(input, signing) {
    if (input === undefined) keyError("ERR_INVALID_ARG_TYPE", "Expected a key");
    const direct = lookupKey(input);
    const raw = !direct && isEncodedKey(input);
    const key = direct || raw ? input : input.key;
    const record = direct ?? lookupKey(key);
    if (
        record &&
        (record.type === "secret" || (signing && record.type !== "private"))
    )
        keyError(
            "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
            "Invalid key type for signature",
        );
    return { key, record, params: raw ? {} : input };
}

function prepareSignature(job, state, input, signature, sigEncoding) {
    const { algorithm, signing, streaming } = state;
    if (signing && !input)
        signatureError(
            "ERR_CRYPTO_SIGN_KEY_REQUIRED",
            "No key provided to sign",
        );
    // Stream methods prepare the key before reading options. The one-shot
    // methods validate the options and signature first.
    const prepared = streaming ? signatureKey(input, signing) : undefined;
    const options = signatureOptions(input, streaming);
    job.options = options;
    if (!signing) {
        job.sig = toBytes(
            signature,
            sigEncoding === "buffer" ? undefined : sigEncoding,
            "signature",
        );
        job.ownsSig = typeof signature === "string";
    }
    const {
        key,
        record: existing,
        params,
    } = prepared ?? signatureKey(input, signing);
    const record =
        existing ??
        (isEncodedKey(key)
            ? importEncodedKey(key, params, signing, true)
            : importJwkInput(key, params, signing));
    // Only imported records transfer ownership. Verification never needs to
    // keep private components alive, even if given a private JWK or KeyObject.
    const pub = record.publicKey;
    if (!existing && hasOwn(record, "privateKey") && record.privateKey) {
        if (signing) job.privateKey = record.privateKey;
        else clearPrivateKey(record.privateKey);
    }
    job.record = signing ? record : { publicKey: pub };
    // An unknown digest is an argument error. A recognized digest used
    // with Ed25519 is instead a provider error, delivered on execution.
    if (algorithm != null || pub.algorithm !== "ed25519")
        job.name = streaming ? algorithm : signatureDigest(algorithm);
    // Node checks the context type with the options, but its size only
    // after validating the signature, key and digest, before queueing.
    if (options.context?.length > 255) {
        const error = new RangeError(
            "context string must be at most 255 bytes",
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    if (streaming) {
        if (pub.algorithm === "ed25519")
            signatureError(
                "ERR_CRYPTO_UNSUPPORTED_OPERATION",
                "Unsupported crypto operation",
            );
        if (
            !signing &&
            pub.algorithm === "ec" &&
            options.dsaEncoding === "ieee-p1363" &&
            job.sig.length !== 2 * pub.x.length
        )
            signatureError(
                "ERR_CRYPTO_OPERATION_FAILED",
                "Malformed signature",
            );
        // Argument failures leave the stream usable. Once taken, the chunks
        // are consumed even when the provider fails.
        const chunks = signatureChunks(state);
        state.chunks = null;
        try {
            job.bytes = concat(chunks);
            job.ownsBytes = true;
        } finally {
            for (let i = 0; i < chunks.length; i++) fillBytes(chunks[i], 0);
        }
    } else if (state.callback) {
        // Snapshot after option getters and key import, before returning.
        // Strings were already encoded into independent byte arrays.
        if (!job.ownsBytes) {
            job.bytes = new Uint8Array(job.bytes);
            job.ownsBytes = true;
        }
        if (!signing && !job.ownsSig) {
            job.sig = new Uint8Array(job.sig);
            job.ownsSig = true;
        }
        if (options.context) {
            options.context = new Uint8Array(options.context);
            job.ownsContext = true;
        }
    }
}

function clearSignatureJob(job) {
    if (job.privateKey) clearPrivateKey(job.privateKey);
    if (job.ownsBytes) fillBytes(job.bytes, 0);
    if (job.ownsSig) fillBytes(job.sig, 0);
    if (job.ownsContext) fillBytes(job.options.context, 0);
}

function executeSignature(job) {
    const { record, name, operation, options, bytes, sig } = job;
    const pub = record.publicKey;
    let digest;
    try {
        if (pub.algorithm === "ed25519") {
            if (name !== undefined)
                signatureError("ERR_OSSL_INVALID_DIGEST", "Invalid digest");
            const sha512 = algorithms.sha512.hash;
            return job.signing
                ? signEd25519(
                      pub,
                      record.privateKey,
                      bytes,
                      options.context,
                      sha512,
                  )
                : verifyEd25519(pub, bytes, sig, options.context, sha512);
        }
        if (pub.algorithm !== "rsa" && pub.algorithm !== "ec")
            signatureError(
                "ERR_NONA_UNSUPPORTED",
                "Unsupported signature key type",
            );
        if (options.context?.length)
            signatureError(
                "ERR_CRYPTO_OPERATION_FAILED",
                "Context parameter is unsupported",
            );
        const hash = algorithms[name].hash;
        digest = hash(bytes);
        return operation(record, name, hash, digest, options, sig);
    } finally {
        if (digest) fillBytes(digest, 0);
        clearSignatureJob(job);
    }
}

function queueSignature(job, callback) {
    setImmediate(() => {
        // A completed immediate can remain reachable. Take the job and its
        // callback out of the closure before invoking either one.
        if (!job) return;
        const pending = job;
        const done = callback;
        job = callback = undefined;
        let result;
        try {
            result = executeSignature(pending);
        } catch (error) {
            done(error);
            return;
        }
        done(null, result);
    });
}

function signatureOperation(state, input, operation, signature, sigEncoding) {
    const job = Object.create(null);
    job.operation = operation;
    job.signing = state.signing;
    if (!state.streaming) {
        job.bytes = state.bytes;
        job.ownsBytes = state.ownsBytes;
    }
    try {
        prepareSignature(job, state, input, signature, sigEncoding);
        if (!state.streaming && state.callback) {
            queueSignature(job, state.callback);
            return;
        }
    } catch (error) {
        clearSignatureJob(job);
        throw error;
    }
    return executeSignature(job);
}

// null selects PKCS#1 v1.5. For PSS, undefined requests automatic salt
// detection and a number specifies the exact salt length in bytes. A false
// result indicates a padding setup failure during streaming verification.
function rsaPadding({ padding, saltLength, streaming }, bits, hLen, signing) {
    if (
        padding === undefined ||
        (!streaming && padding < 0) ||
        padding === constants.RSA_PKCS1_PADDING
    )
        return null;
    if (padding !== constants.RSA_PKCS1_PSS_PADDING) {
        // Verify.verify returns false for provider padding setup failures.
        if (streaming && !signing) return false;
        if (streaming && padding === constants.RSA_X931_PADDING)
            signatureError(
                "ERR_OSSL_INVALID_X931_DIGEST",
                "Invalid X9.31 digest",
            );
        signatureError(
            padding === constants.RSA_NO_PADDING
                ? "ERR_OSSL_INVALID_PADDING_MODE"
                : "ERR_OSSL_ILLEGAL_OR_UNSUPPORTED_PADDING_MODE",
            "Unsupported RSA signature padding",
        );
    }
    const max = Math.ceil((bits - 1) / 8) - hLen - 2;
    if (
        saltLength === undefined ||
        saltLength === constants.RSA_PSS_SALTLEN_AUTO
    )
        return signing ? max : undefined;
    if (saltLength === constants.RSA_PSS_SALTLEN_DIGEST) return hLen;
    // OpenSSL also accepts MAX and AUTO_DIGEST_MAX as signed integers.
    if (saltLength === -3) return max;
    if (saltLength === -4) return signing ? Math.min(max, hLen) : undefined;
    if (saltLength < 0) {
        if (streaming && !signing) return false;
        signatureError(
            "ERR_OSSL_INVALID_SALT_LENGTH",
            "Invalid RSA salt length",
        );
    }
    return saltLength;
}

function signDigest(record, name, hash, digest, options) {
    const pub = record.publicKey;
    if (pub.algorithm === "ec")
        return signEcdsa(
            pub,
            record.privateKey,
            digest,
            options.dsaEncoding,
            keyRandomBytes,
        );
    const pss = rsaPadding(
        options,
        pub.details.modulusLength,
        digest.length,
        true,
    );
    const encoded =
        pss === null
            ? encodePkcs1(pub.n.length, name, digest)
            : encodePss(
                  pub.details.modulusLength,
                  hash,
                  digest,
                  pss,
                  keyRandomBytes,
              );
    if (!encoded)
        signatureError(
            pss === null
                ? "ERR_OSSL_RSA_DIGEST_TOO_BIG_FOR_RSA_KEY"
                : "ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE",
            "RSA key too small for signature",
        );
    try {
        const signature = rsaPrivate(
            pub,
            record.privateKey,
            encoded,
            keyRandomBytes,
        );
        return bufferFrom(
            signature.buffer,
            signature.byteOffset,
            signature.byteLength,
        );
    } finally {
        fillBytes(encoded, 0);
    }
}
function verifyDigest(record, name, hash, digest, options, signature) {
    const pub = record.publicKey;
    if (pub.algorithm === "ec")
        return verifyEcdsa(pub, digest, signature, options.dsaEncoding);
    const pss = rsaPadding(
        options,
        pub.details.modulusLength,
        digest.length,
        false,
    );
    if (pss === false) return false;
    return pss === null
        ? verifyPkcs1(pub, name, digest, signature)
        : verifyPss(pub, hash, digest, signature, pss);
}
export function sign(algorithm, data, key, callback) {
    return signatureOperation(
        signatureData(algorithm, data, callback, true),
        key,
        signDigest,
    );
}
export function verify(algorithm, data, key, signature, callback) {
    return signatureOperation(
        signatureData(algorithm, data, callback, false),
        key,
        verifyDigest,
        signature,
    );
}

// Writable completion (including autoDestroy) is independent of digest
// finalization. Keep the snapshots reachable only through their owner.
const signatureStates = new WeakMap();
const lookupSignature = signatureStates.get.bind(signatureStates);
const setSignature = signatureStates.set.bind(signatureStates);
const appendChunk = Function.prototype.call.bind(Array.prototype.push);
const isEncoding = Buffer.isEncoding;
function signatureState(stream, signing) {
    const state = lookupSignature(stream);
    if (!state || (signing !== undefined && state.signing !== signing))
        keyError("ERR_INVALID_THIS", "Expected a signature stream");
    return state;
}
function signatureChunks(state) {
    if (state.chunks === null)
        signatureError("ERR_CRYPTO_INVALID_STATE", "Not initialised");
    return state.chunks;
}

function initSignatureStream(stream, algorithm, options, signing) {
    if (typeof algorithm !== "string")
        keyError("ERR_INVALID_ARG_TYPE", "Expected a digest name");
    const name = signatureDigest(algorithm);
    const encoding = options?.defaultEncoding;
    if (encoding != null && !isEncoding(encoding))
        keyError("ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
    setSignature(stream, {
        algorithm: name,
        signing,
        streaming: true,
        chunks: [],
    });
    Writable.call(stream, options);
}
function update(data, encoding) {
    if (typeof data === "string") {
        if (!isEncoding(encoding)) encoding = undefined;
        else if (encoding.toLowerCase() === "hex" && data.length % 2)
            keyError("ERR_INVALID_ARG_VALUE", "Invalid hex string length");
    } else if (!isView(data)) {
        keyError("ERR_INVALID_ARG_TYPE", "Expected a string or byte view");
    }
    const chunks = signatureChunks(signatureState(this));
    const bytes = toBytes(data, encoding, "data");
    if (bytes.length)
        appendChunk(
            chunks,
            typeof data === "string" ? bytes : new Uint8Array(bytes),
        );
    return this;
}
function _write(chunk, encoding, callback) {
    this.update(chunk, encoding);
    callback();
}
// These two private initializers only modify their own constructor and
// prototype. The built-in pruner keeps each with its corresponding export.
function installSignaturePrototype(ctor, method, finish) {
    Object.setPrototypeOf(ctor, Writable);
    Object.setPrototypeOf(ctor.prototype, Writable.prototype);
    ctor.prototype.update = update;
    ctor.prototype._write = _write;
    ctor.prototype[method] = finish;
}
export function Sign(algorithm, options) {
    if (!(this instanceof Sign)) return new Sign(algorithm, options);
    initSignatureStream(this, algorithm, options, true);
}
installSignaturePrototype(Sign, "sign", function sign(key, encoding) {
    const signature = signatureOperation(
        signatureState(this, true),
        key,
        signDigest,
    );
    return encoding && encoding !== "buffer"
        ? signature.toString(encoding)
        : signature;
});
export function Verify(algorithm, options) {
    if (!(this instanceof Verify)) return new Verify(algorithm, options);
    initSignatureStream(this, algorithm, options, false);
}
installSignaturePrototype(
    Verify,
    "verify",
    function verify(key, signature, encoding) {
        return signatureOperation(
            signatureState(this, false),
            key,
            verifyDigest,
            signature,
            encoding,
        );
    },
);
export function createSign(algorithm, options) {
    return new Sign(algorithm, options);
}
export function createVerify(algorithm, options) {
    return new Verify(algorithm, options);
}

function hashFinalized() {
    const error = new Error("Digest already called");
    error.code = "ERR_CRYPTO_HASH_FINALIZED";
    throw error;
}
class Hash {
    constructor(algorithm, chunks, length) {
        this._hash = algorithmOf(algorithm).hash;
        this._name = algorithm;
        this._chunks = chunks || [];
        this._length = length || 0;
        this._finished = false;
    }
    update(data, encoding) {
        if (this._finished) hashFinalized();
        const bytes = toBytes(data, encoding, "data").slice();
        this._chunks.push(bytes);
        this._length += bytes.length;
        return this;
    }
    digest(encoding) {
        if (this._finished) hashFinalized();
        this._finished = true;
        return output(this._hash(concat(this._chunks, this._length)), encoding);
    }
    copy() {
        if (this._finished) hashFinalized();
        return new Hash(this._name, this._chunks.slice(), this._length);
    }
}
// Keep key-derived pads private. HKDF, PBKDF2 and HMAC share helpers so public
// Hash and Hmac methods never receive secret bytes or pads as internal updates.
function hmacPads(spec, key) {
    const inner = new Uint8Array(spec.block);
    const outer = new Uint8Array(spec.block);
    const digest = key.length > spec.block ? spec.hash(key) : undefined;
    try {
        setBytes(inner, digest ?? key);
        for (let i = 0; i < inner.length; i++) {
            outer[i] = inner[i] ^ 0x5c;
            inner[i] ^= 0x36;
        }
        return { hash: spec.hash, inner, outer };
    } finally {
        if (digest) fillBytes(digest, 0);
    }
}
function hmacDigest(pads, chunks) {
    const input = concat(chunks, undefined, pads.inner);
    let inner, outer;
    try {
        inner = pads.hash(input);
        outer = concat([pads.outer, inner]);
        return pads.hash(outer);
    } finally {
        fillBytes(input, 0);
        if (inner) fillBytes(inner, 0);
        if (outer) fillBytes(outer, 0);
    }
}

// Copyright 2012 The Go Authors. Adapted from Go 1.24.6 pbkdf2.Key
// (see THIRD_PARTY_NOTICES.md). All supported AES keys fit in T_1 of
// PBKDF2-HMAC-SHA256. The caller clears the full block even for AES-128/192.
function pbkdf2Sha256(password, salt, iterations) {
    const block = new Uint8Array(32);
    const pads = hmacPads(algorithms.sha256, password);
    let u;
    try {
        u = hmacDigest(pads, [salt, new Uint8Array([0, 0, 0, 1])]);
        setBytes(block, u);
        for (let n = 1; n < iterations; n++) {
            const previous = u;
            u = hmacDigest(pads, [previous]);
            fillBytes(previous, 0);
            for (let i = 0; i < 32; i++) block[i] ^= u[i];
        }
        return block;
    } catch (error) {
        fillBytes(block, 0);
        throw error;
    } finally {
        if (u) fillBytes(u, 0);
        fillBytes(pads.inner, 0);
        fillBytes(pads.outer, 0);
    }
}
const hmacStates = new WeakMap();
const lookupHmac = hmacStates.get.bind(hmacStates);
const setHmac = hmacStates.set.bind(hmacStates);
function hmacState(mac) {
    const state = lookupHmac(mac);
    if (state === undefined)
        keyError("ERR_INVALID_THIS", 'Value of "this" must be of type Hmac');
    return state;
}
class Hmac {
    constructor(algorithm, key, options) {
        const spec = algorithmOf(algorithm);
        const encoding = options?.encoding ?? undefined;
        if (encoding !== undefined && typeof encoding !== "string")
            keyError(
                "ERR_INVALID_ARG_TYPE",
                'The "options.encoding" property must be of type string.',
            );
        const bytes =
            lookupKey(key) !== undefined
                ? secretBytes(key)
                : rawKeyBytes(key, encoding);
        setHmac(this, { pads: hmacPads(spec, bytes), chunks: [] });
    }
    update(data, encoding) {
        const state = hmacState(this);
        if (state === null) hashFinalized();
        state.chunks.push(toBytes(data, encoding, "data").slice());
        return this;
    }
    digest(encoding) {
        const state = hmacState(this);
        if (state === null) return output(new Uint8Array(0), encoding);
        setHmac(this, null);
        return output(hmacDigest(state.pads, state.chunks), encoding);
    }
}

export function createHash(algorithm, options) {
    return new Hash(algorithm);
}
export function createHmac(algorithm, key, options) {
    return new Hmac(algorithm, key, options);
}
export function hash(algorithm, data, encoding = "hex") {
    return new Hash(algorithm).update(data).digest(encoding);
}
export function getHashes() {
    return [
        "md5",
        "rsa-md5",
        "rsa-sha1",
        "rsa-sha256",
        "rsa-sha384",
        "rsa-sha512",
        "sha1",
        "sha256",
        "sha384",
        "sha512",
    ];
}

function checkSize(size, name) {
    if (typeof size !== "number") {
        const error = new TypeError(
            'The "' +
                name +
                '" argument must be of type number. Received type ' +
                typeof size,
        );
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    }
    if (!(size >= 0 && size <= 2147483647) || size !== Math.floor(size)) {
        const error = new RangeError(
            'The value of "' +
                name +
                '" is out of range. It must be >= 0 && <= 2147483647. Received ' +
                size,
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
}
function randomBytes_(size, callback) {
    checkSize(size, "size");
    const bytes = nativeRandomBytes(size);
    const buffer = Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
    );
    if (typeof callback === "function") {
        queueMicrotask(() => callback(null, buffer));
        return;
    }
    return buffer;
}
export { randomBytes_ as randomBytes, randomBytes_ as pseudoRandomBytes };
export function randomFillSync(target, offset = 0, size) {
    const view = toBytes(target, undefined, "buf");
    if (size === undefined) size = view.length - offset;
    view.set(nativeRandomBytes(size), offset);
    return target;
}
export function randomFill(target, offset, size, callback) {
    if (typeof offset === "function") {
        callback = offset;
        offset = 0;
        size = undefined;
    } else if (typeof size === "function") {
        callback = size;
        size = undefined;
    }
    randomFillSync(target, offset, size);
    queueMicrotask(() => callback(null, target));
}
export function getRandomValues(array) {
    if (
        !ArrayBuffer.isView(array) ||
        (typeof Float16Array === "function" && array instanceof Float16Array) ||
        array instanceof Float32Array ||
        array instanceof Float64Array ||
        array instanceof DataView
    ) {
        const error = new TypeError(
            "The data argument must be an integer-type TypedArray",
        );
        error.name = "TypeMismatchError";
        error.code = 17;
        throw error;
    }
    if (array.byteLength > 65536) {
        const error = new RangeError(
            "The ArrayBufferView's byte length (" +
                array.byteLength +
                ") exceeds the number of bytes of entropy available via this API (65536)",
        );
        error.name = "QuotaExceededError";
        throw error;
    }
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(
        nativeRandomBytes(array.byteLength),
    );
    return array;
}
export function randomUUID() {
    const bytes = nativeRandomBytes(16);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    let text = "";
    for (let i = 0; i < 16; i++) {
        text += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
        if (i === 3 || i === 5 || i === 7 || i === 9) text += "-";
    }
    return text;
}
export function randomInt(min, max, callback) {
    if (max === undefined || typeof max === "function") {
        callback = max;
        max = min;
        min = 0;
    }
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
        const error = new TypeError(
            'The "min" and "max" arguments must be safe integers',
        );
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    }
    if (!(max > min)) {
        const error = new RangeError(
            'The value of "max" is out of range. It must be greater than the value of "min" (' +
                min +
                "). Received " +
                max,
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    const range = max - min;
    if (range > 0xffffffffffff) {
        const error = new RangeError(
            'The value of "max - min" is out of range. It must be <= 281474976710655. Received ' +
                range,
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    // Rejection sampling over 48 random bits.
    const limit = 0x1000000000000 - (0x1000000000000 % range);
    let value;
    do {
        const b = nativeRandomBytes(6);
        value =
            b[0] * 0x10000000000 +
            b[1] * 0x100000000 +
            b[2] * 0x1000000 +
            b[3] * 0x10000 +
            b[4] * 0x100 +
            b[5];
    } while (value >= limit);
    const result = min + (value % range);
    if (typeof callback === "function") {
        queueMicrotask(() => callback(null, result));
        return;
    }
    return result;
}
export function timingSafeEqual(a, b) {
    const x = toBytes(a, undefined, "buf1"),
        y = toBytes(b, undefined, "buf2");
    if (x.length !== y.length) {
        const error = new RangeError(
            "Input buffers must have the same byte length",
        );
        error.code = "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH";
        throw error;
    }
    return timingSafeEqualBytes(x, y);
}
// Key records already hold byte arrays. Keep them out of public input
// conversion hooks such as ArrayBuffer.isView.
function timingSafeEqualBytes(x, y) {
    let diff = 0;
    for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
}
// HKDF (RFC 5869): HKDF-Expand(HKDF-Extract(salt, ikm), info, keylen).
function received(value) {
    if (value === null || value === undefined) return String(value);
    if (typeof value === "function")
        return "function " + (value.name || "<anonymous>");
    if (typeof value === "object") {
        // Never inspect a supplied key or invoke its constructor getter.
        const record = lookupKey(value);
        if (record !== undefined) {
            if (record.type === "secret")
                return "an instance of SecretKeyObject";
            if (record.type === "public")
                return "an instance of PublicKeyObject";
            return "an instance of PrivateKeyObject";
        }
        return Array.isArray(value)
            ? "an instance of Array"
            : "an instance of Object";
    }
    const text =
        typeof value === "string"
            ? "'" + value + "'"
            : typeof value === "bigint"
              ? value + "n"
              : String(value);
    return "type " + typeof value + " (" + text + ")";
}
function hkdfKey(value, name) {
    if (name === "ikm" && lookupKey(value) !== undefined)
        return secretBytes(value);
    if (
        typeof value !== "string" &&
        !isView(value) &&
        !isAnyArrayBuffer(value)
    ) {
        const error = new TypeError(
            'The "' +
                name +
                '" argument must be of type string or an instance of ' +
                (name === "ikm" ? "SecretKeyObject, " : "") +
                "ArrayBuffer, TypedArray, DataView, or Buffer. Received " +
                received(value),
        );
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    }
    return toBytes(value, undefined, name);
}
function hkdfArguments(digest, ikm, salt, info, keylen) {
    const name = String(digest).toLowerCase();
    if (!algorithms[aliases[name] || name]) {
        const error = new TypeError("Invalid digest: " + digest);
        error.code = "ERR_CRYPTO_INVALID_DIGEST";
        throw error;
    }
    const spec = algorithmOf(name);
    ikm = hkdfKey(ikm, "ikm");
    salt = hkdfKey(salt, "salt");
    info = hkdfKey(info, "info");
    if (info.length > 1024) {
        const error = new RangeError(
            'The value of "info" is out of range. It must be must not contain more than 1024 bytes. Received ' +
                info.length,
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    if (typeof keylen !== "number") {
        const error = new TypeError(
            'The "length" argument must be of type number. Received ' +
                received(keylen),
        );
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    }
    if (!(keylen >= 0 && keylen <= 9007199254740991) || keylen % 1 !== 0) {
        const error = new RangeError(
            'The value of "length" is out of range. It must be >= 0 && <= 9007199254740991. Received ' +
                keylen,
        );
        error.code = "ERR_OUT_OF_RANGE";
        throw error;
    }
    const hashLength = spec.hash(new Uint8Array(0)).length;
    if (keylen > 255 * hashLength) {
        const error = new RangeError("Invalid key length");
        error.code = "ERR_CRYPTO_INVALID_KEYLEN";
        throw error;
    }
    return {
        spec,
        ikm,
        salt: salt.length ? salt : new Uint8Array(hashLength),
        info,
        keylen,
    };
}
function hkdfDerive({ spec, ikm, salt, info, keylen }) {
    // Node reports zero as a derivation failure, after callback validation.
    if (keylen === 0) throw new Error("HKDF derivation failed");
    const prk = hmacDigest(hmacPads(spec, salt), [ikm]);
    const pads = hmacPads(spec, prk);
    const out = new Uint8Array(keylen);
    let block = new Uint8Array(0);
    for (let at = 0, i = 1; at < keylen; i++) {
        block = hmacDigest(pads, [block, info, new Uint8Array([i])]);
        setBytes(
            out,
            subarray(block, 0, Math.min(block.length, keylen - at)),
            at,
        );
        at += block.length;
    }
    return out.buffer;
}
export function hkdfSync(digest, ikm, salt, info, keylen) {
    return hkdfDerive(hkdfArguments(digest, ikm, salt, info, keylen));
}
export function hkdf(digest, ikm, salt, info, keylen, callback) {
    const args = hkdfArguments(digest, ikm, salt, info, keylen);
    if (typeof callback !== "function") {
        const error = new TypeError(
            'The "callback" argument must be of type function. Received ' +
                (callback === undefined
                    ? "undefined"
                    : "type " + typeof callback),
        );
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    }
    // Copy validated byte ranges before returning control to the caller.
    // String encodings and secret key records already own their bytes.
    if (typeof ikm !== "string" && lookupKey(ikm) === undefined)
        args.ikm = args.ikm.slice();
    if (typeof salt !== "string") args.salt = args.salt.slice();
    if (typeof info !== "string") args.info = args.info.slice();
    setImmediate(() => {
        let result;
        try {
            result = hkdfDerive(args);
        } catch (error) {
            callback(error);
            return;
        }
        callback(null, result);
    });
}
// Keep parsed bytes private: neither constructor input nor returned Buffers
// can change the identity used by the inspection getters and checkIP.
const certificates = new WeakMap();
export class X509Certificate {
    constructor(buffer) {
        if (typeof buffer !== "string" && !ArrayBuffer.isView(buffer)) {
            const error = new TypeError(
                'The "buffer" argument must be a string, Buffer, TypedArray or DataView.',
            );
            error.code = "ERR_INVALID_ARG_TYPE";
            throw error;
        }
        let parsed;
        try {
            const raw = certificateList(buffer)[0];
            if (raw === undefined) throw new Error("No certificate found");
            parsed = parseCertificate(raw, true);
        } catch {
            const error = new Error("Invalid X.509 certificate");
            error.code = "ERR_NONA_DER";
            throw error;
        }
        certificates.set(this, parsed);
    }
    get raw() {
        return Buffer.from(certificates.get(this).raw);
    }
    get validFrom() {
        return formatTime(certificates.get(this).notBefore);
    }
    get validTo() {
        return formatTime(certificates.get(this).notAfter);
    }
    get validFromDate() {
        return new Date(certificates.get(this).notBefore);
    }
    get validToDate() {
        return new Date(certificates.get(this).notAfter);
    }
    get fingerprint256() {
        const der = certificates.get(this).raw;
        return toHex(
            createHash("sha256").update(der).digest(),
            ":",
        ).toUpperCase();
    }
    get subjectAltName() {
        const names = certificates
            .get(this)
            .altNames.map(altNameText)
            .filter((text) => text !== null);
        return names.length > 0 ? names.join(", ") : undefined;
    }
    checkIP(ip) {
        if (typeof ip !== "string") {
            const error = new TypeError('The "ip" argument must be a string.');
            error.code = "ERR_INVALID_ARG_TYPE";
            throw error;
        }
        const bytes = parseIP(ip);
        if (bytes === null) {
            const error = new TypeError(
                'The "ip" argument must be an IP address.',
            );
            error.code = "ERR_INVALID_ARG_VALUE";
            throw error;
        }
        for (const name of certificates.get(this).altNames)
            if (name.type === "IP Address" && equalBytes(bytes, name.bytes))
                return ip;
        return undefined;
    }
}

export const webcrypto = { getRandomValues, randomUUID };
export const constants = Object.freeze({
    RSA_PKCS1_PADDING: 1,
    RSA_SSLV23_PADDING: 2,
    RSA_NO_PADDING: 3,
    RSA_PKCS1_OAEP_PADDING: 4,
    RSA_X931_PADDING: 5,
    RSA_PKCS1_PSS_PADDING: 6,
    RSA_PSS_SALTLEN_DIGEST: -1,
    RSA_PSS_SALTLEN_AUTO: -2,
    RSA_PSS_SALTLEN_MAX_SIGN: -2,
});
export { Hash, Hmac };
export default {
    KeyObject,
    createPrivateKey,
    createPublicKey,
    createSecretKey,
    sign,
    verify,
    Sign,
    Verify,
    createSign,
    createVerify,
    generateKey,
    generateKeySync,
    generateKeyPair,
    generateKeyPairSync,
    X509Certificate,
    createHash,
    createHmac,
    hash,
    getHashes,
    randomBytes: randomBytes_,
    pseudoRandomBytes: randomBytes_,
    randomFillSync,
    randomFill,
    getRandomValues,
    randomUUID,
    randomInt,
    timingSafeEqual,
    hkdf,
    hkdfSync,
    webcrypto,
    constants,
    Hash,
    Hmac,
};
