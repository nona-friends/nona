// Shared table-based AES for TLS-GCM and encrypted PKCS#8. Variable time.
// Decryption and CBC adapted from Go 1.24.6 aes_generic.go and cbc.go.
// Copyright 2009 The Go Authors. See THIRD_PARTY_NOTICES.md.

// CBC views contain private plaintext. Keep them and the round keys out of
// application wrappers, including when copying and clearing the working state.
const getInt32 = Function.prototype.call.bind(DataView.prototype.getInt32);
const setInt32 = Function.prototype.call.bind(DataView.prototype.setInt32);
const setWords = Function.prototype.call.bind(Int32Array.prototype.set);
const fillWords = Function.prototype.call.bind(Int32Array.prototype.fill);

// Compute the forward and inverse tables from the same S-box.
const aesSbox = new Uint8Array(256);
const inverseSbox = new Uint8Array(256);
const aesT0 = new Int32Array(256),
    aesT1 = new Int32Array(256),
    aesT2 = new Int32Array(256),
    aesT3 = new Int32Array(256);
const td0 = new Int32Array(256),
    td1 = new Int32Array(256),
    td2 = new Int32Array(256),
    td3 = new Int32Array(256);
function doubleByte(b) {
    return ((b << 1) ^ (b & 0x80 ? 0x11b : 0)) & 255;
}
(function () {
    const exp = new Uint8Array(256),
        log = new Uint8Array(256);
    for (let i = 0, x = 1; i < 255; i++) {
        exp[i] = x;
        log[x] = i;
        x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); // x *= 3
        x &= 255;
    }
    for (let i = 0; i < 256; i++) {
        let b = i === 0 ? 0 : exp[(255 - log[i]) % 255];
        let s = b;
        for (let r = 0; r < 4; r++) {
            b = ((b << 1) | (b >> 7)) & 255;
            s ^= b;
        }
        aesSbox[i] = s ^ 0x63;
        inverseSbox[s ^ 0x63] = i;
    }
    for (let i = 0; i < 256; i++) {
        const s = aesSbox[i],
            s2 = doubleByte(s),
            s3 = s2 ^ s;
        const t = (s2 << 24) | (s << 16) | (s << 8) | s3;
        aesT0[i] = t;
        aesT1[i] = (t >>> 8) | (t << 24);
        aesT2[i] = (t >>> 16) | (t << 16);
        aesT3[i] = (t >>> 24) | (t << 8);

        // InvMixColumns multiplies the substituted byte by 0e,09,0d,0b.
        const x = inverseSbox[i],
            x2 = doubleByte(x),
            x4 = doubleByte(x2),
            x8 = doubleByte(x4);
        const d =
            ((x8 ^ x4 ^ x2) << 24) |
            ((x8 ^ x) << 16) |
            ((x8 ^ x4 ^ x) << 8) |
            (x8 ^ x2 ^ x);
        td0[i] = d;
        td1[i] = (d >>> 8) | (d << 24);
        td2[i] = (d >>> 16) | (d << 16);
        td3[i] = (d >>> 24) | (d << 8);
    }
})();

export function aesExpandKey(key) {
    const nk = key.length / 4;
    if (nk !== 4 && nk !== 6 && nk !== 8)
        throw new RangeError("Invalid AES key length");
    const rounds = nk + 6,
        words = new Int32Array(4 * (rounds + 1));
    for (let i = 0; i < nk; i++)
        words[i] =
            (key[4 * i] << 24) |
            (key[4 * i + 1] << 16) |
            (key[4 * i + 2] << 8) |
            key[4 * i + 3];
    let rcon = 1;
    for (let i = nk; i < words.length; i++) {
        let t = words[i - 1];
        if (i % nk === 0) {
            t =
                ((aesSbox[(t >>> 16) & 255] << 24) |
                    (aesSbox[(t >>> 8) & 255] << 16) |
                    (aesSbox[t & 255] << 8) |
                    aesSbox[t >>> 24]) ^
                (rcon << 24);
            rcon = doubleByte(rcon);
        } else if (nk > 6 && i % nk === 4) {
            t =
                (aesSbox[t >>> 24] << 24) |
                (aesSbox[(t >>> 16) & 255] << 16) |
                (aesSbox[(t >>> 8) & 255] << 8) |
                aesSbox[t & 255];
        }
        words[i] = words[i - nk] ^ t;
    }
    return { words, rounds };
}
/** Encrypt the block in state (four big-endian words) in place. */
export function aesEncryptBlock(schedule, state) {
    const rk = schedule.words,
        rounds = schedule.rounds;
    let s0 = state[0] ^ rk[0],
        s1 = state[1] ^ rk[1],
        s2 = state[2] ^ rk[2],
        s3 = state[3] ^ rk[3];
    let k = 4;
    for (let r = 1; r < rounds; r++) {
        const t0 =
                aesT0[s0 >>> 24] ^
                aesT1[(s1 >>> 16) & 255] ^
                aesT2[(s2 >>> 8) & 255] ^
                aesT3[s3 & 255] ^
                rk[k],
            t1 =
                aesT0[s1 >>> 24] ^
                aesT1[(s2 >>> 16) & 255] ^
                aesT2[(s3 >>> 8) & 255] ^
                aesT3[s0 & 255] ^
                rk[k + 1],
            t2 =
                aesT0[s2 >>> 24] ^
                aesT1[(s3 >>> 16) & 255] ^
                aesT2[(s0 >>> 8) & 255] ^
                aesT3[s1 & 255] ^
                rk[k + 2],
            t3 =
                aesT0[s3 >>> 24] ^
                aesT1[(s0 >>> 16) & 255] ^
                aesT2[(s1 >>> 8) & 255] ^
                aesT3[s2 & 255] ^
                rk[k + 3];
        s0 = t0;
        s1 = t1;
        s2 = t2;
        s3 = t3;
        k += 4;
    }
    const S = aesSbox;
    state[0] =
        ((S[s0 >>> 24] << 24) |
            (S[(s1 >>> 16) & 255] << 16) |
            (S[(s2 >>> 8) & 255] << 8) |
            S[s3 & 255]) ^
        rk[k];
    state[1] =
        ((S[s1 >>> 24] << 24) |
            (S[(s2 >>> 16) & 255] << 16) |
            (S[(s3 >>> 8) & 255] << 8) |
            S[s0 & 255]) ^
        rk[k + 1];
    state[2] =
        ((S[s2 >>> 24] << 24) |
            (S[(s3 >>> 16) & 255] << 16) |
            (S[(s0 >>> 8) & 255] << 8) |
            S[s1 & 255]) ^
        rk[k + 2];
    state[3] =
        ((S[s3 >>> 24] << 24) |
            (S[(s0 >>> 16) & 255] << 16) |
            (S[(s1 >>> 8) & 255] << 8) |
            S[s2 & 255]) ^
        rk[k + 3];
}

// Go's expandKeyGeneric and decryptBlockGeneric. Walk the original round
// keys backwards, applying InvMixColumns only to the intermediate keys.
function inverseKeys(words) {
    for (let i = 4; i < words.length - 4; i++) {
        const x = words[i];
        words[i] =
            td0[aesSbox[x >>> 24]] ^
            td1[aesSbox[(x >>> 16) & 255]] ^
            td2[aesSbox[(x >>> 8) & 255]] ^
            td3[aesSbox[x & 255]];
    }
}

function aesDecryptBlock(words, state, tmp) {
    const last = words.length - 4;
    for (let j = 0; j < 4; j++) state[j] ^= words[last + j];
    for (let k = last - 4; k >= 0; k -= 4) {
        setWords(tmp, state);
        for (let j = 0; j < 4; j++) {
            const a = tmp[j] >>> 24,
                b = (tmp[(j + 3) & 3] >>> 16) & 255,
                c = (tmp[(j + 2) & 3] >>> 8) & 255,
                d = tmp[(j + 1) & 3] & 255;
            const mixed =
                k === 0
                    ? (inverseSbox[a] << 24) |
                      (inverseSbox[b] << 16) |
                      (inverseSbox[c] << 8) |
                      inverseSbox[d]
                    : td0[a] ^ td1[b] ^ td2[c] ^ td3[d];
            state[j] = words[k + j] ^ mixed;
        }
    }
}

// One-shot CBC over owned whole blocks. As in Go's CryptBlocks, decrypt
// backwards so the previous ciphertext block is still available in place.
export function aesCbc(key, iv, bytes, decrypt) {
    if (iv.length !== 16 || !bytes.length || bytes.length % 16 !== 0)
        throw new RangeError("Invalid AES-CBC input");
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const initial = new DataView(iv.buffer, iv.byteOffset, 16);
    const state = new Int32Array(4);
    const tmp = new Int32Array(4);
    const schedule = aesExpandKey(key);
    try {
        if (decrypt) inverseKeys(schedule.words);
        for (let i = 0; i < bytes.length; i += 16) {
            const at = decrypt ? bytes.length - i - 16 : i;
            for (let j = 0; j < 4; j++) state[j] = getInt32(data, at + 4 * j);
            if (decrypt) aesDecryptBlock(schedule.words, state, tmp);
            for (let j = 0; j < 4; j++)
                state[j] ^=
                    at === 0
                        ? getInt32(initial, 4 * j)
                        : getInt32(data, at - 16 + 4 * j);
            if (!decrypt) aesEncryptBlock(schedule, state);
            for (let j = 0; j < 4; j++) setInt32(data, at + 4 * j, state[j]);
        }
    } finally {
        fillWords(schedule.words, 0);
        fillWords(state, 0);
        fillWords(tmp, 0);
    }
}
