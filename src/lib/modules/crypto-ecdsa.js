// ECDSA over P-256 and P-384. Signing adapts @noble/curves 1.6.0
// abstract/weierstrass.ts (c) 2022 Paul Miller, MIT. See THIRD_PARTY_NOTICES.md.
// TLS and node:crypto supply digests and validated public points.
import {
    MontgomeryField,
    fillLimbs,
    limbsCompare,
    limbsFromBytes,
    limbsIsZero,
    limbsSub,
    nistParameters,
} from "nona:internal/crypto-field";
import {
    fillKeyBytes,
    keyBufferFrom,
    keySubarray,
    setKeyBytes,
} from "nona:internal/crypto-key-bytes";
import { ecPublicKey, validEcScalar } from "nona:internal/crypto-key-curves";
import { encodeEcdsaDer } from "nona:internal/crypto-key-der";
import {
    nistCurve,
    pointAffine,
    pointMultiplyTwo,
} from "nona:internal/crypto-nist";
import { derRead, derPositive } from "nona:internal/der";

// Both orders are byte-aligned. A truncated digest or x coordinate is
// less than twice the order, so at most one subtraction is needed.
function reduce(N, x) {
    if (limbsCompare(x, N.m, N.n) >= 0) limbsSub(x, N.m, x, N.n);
    return x;
}
function digestScalar(N, digest) {
    return reduce(N, limbsFromBytes(keySubarray(digest, 0, N.byteLength), N.n));
}

function encodeSignature(N, r, s, encoding) {
    const a = N.toBytes(r);
    const b = N.toBytes(s);
    if (encoding === "der") return encodeEcdsaDer(a, b);
    const out = new Uint8Array(2 * N.byteLength);
    setKeyBytes(out, a);
    setKeyBytes(out, b, N.byteLength);
    return keyBufferFrom(out.buffer);
}

// prepSig.k2sig with fresh OS randomness and rejection sampling. Use the
// complete base multiplication from key derivation, never the public ladder.
export function signEcdsa(pub, priv, digest, encoding, randomBytes) {
    const N = new MontgomeryField(
        keyBufferFrom(nistParameters(pub.crv).n, "hex"),
    );
    const e = digestScalar(N, digest);
    try {
        for (let attempt = 0; attempt < 128; attempt++) {
            const draw = randomBytes(N.byteLength);
            let k, point, inverse, s;
            try {
                if (!validEcScalar(draw, N.modulus)) continue;
                point = ecPublicKey(pub.crv, draw);
                const r = reduce(N, limbsFromBytes(point.x, N.n));
                if (limbsIsZero(r)) continue;
                // mul(normal, Montgomery) gives a normal product. Reuse
                // the copy of d for r*d, e+r*d and finally s.
                k = limbsFromBytes(draw, N.n);
                N.mul(k, N.r2, k);
                inverse = N.invert(k);
                s = limbsFromBytes(priv.d, N.n);
                N.mul(s, N.toMont(r), s);
                N.add(s, e, s);
                N.mul(s, inverse, s);
                if (!limbsIsZero(s)) return encodeSignature(N, r, s, encoding);
            } finally {
                fillKeyBytes(draw, 0);
                if (k) fillLimbs(k, 0);
                if (inverse) fillLimbs(inverse, 0);
                if (s) fillLimbs(s, 0);
                if (point) {
                    fillKeyBytes(point.x, 0);
                    fillKeyBytes(point.y, 0);
                }
            }
        }
        throw new Error("Cannot sample ECDSA nonce");
    } finally {
        fillLimbs(e, 0);
        fillLimbs(N.t, 0);
    }
}

function decodeSignature(bytes, size, encoding) {
    if (encoding === "ieee-p1363") {
        if (bytes.length !== 2 * size) return null;
        return [keySubarray(bytes, 0, size), keySubarray(bytes, size)];
    }
    // Two INTEGERs, each with at most one sign byte. All lengths fit
    // in short form. Require exact consumption of both containers.
    if (bytes.length > 2 * size + 8) return null;
    try {
        const sequence = derRead(bytes);
        if (sequence.tag !== 0x30 || sequence.end !== bytes.length) return null;
        const r = derRead(bytes, sequence.start, sequence.end);
        const s = derRead(bytes, r.end, sequence.end);
        if (s.end !== sequence.end) return null;
        return [derPositive(bytes, r), derPositive(bytes, s)];
    } catch {
        return null;
    }
}

export function verifyEcdsaDigest(c, Q, digest, signature, encoding) {
    const N = c.N;
    const rs = decodeSignature(signature, c.size, encoding);
    if (!rs) return false;
    const r = N.fromBytes(rs[0]),
        s = N.fromBytes(rs[1]);
    if (!r || !s || limbsIsZero(r) || limbsIsZero(s)) return false;
    const e = digestScalar(N, digest);
    const w = N.invert(N.toMont(s));
    const u1 = N.toBytes(N.mul(e, w, N.element())),
        u2 = N.toBytes(N.mul(r, w, N.element()));
    const R = pointAffine(c, pointMultiplyTwo(c, u1, u2, Q));
    return !!R && limbsCompare(reduce(N, R[0]), r, N.n) === 0;
}

export function verifyEcdsa(pub, digest, signature, encoding) {
    // ecMaterial validated the affine coordinates at import or generation.
    const c = nistCurve(pub.crv);
    const F = c.F;
    const Q = [
        F.toMont(F.fromBytes(pub.x)),
        F.toMont(F.fromBytes(pub.y)),
        F.one,
    ];
    return verifyEcdsaDigest(c, Q, digest, signature, encoding);
}
