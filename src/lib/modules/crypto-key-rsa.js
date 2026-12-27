// Copyright 2024 The Go Authors. All rights reserved.
// Port of the two-prime checks in Go 1.24.6 crypto/internal/fips140/rsa,
// rsa.go. See THIRD_PARTY_NOTICES.md for license and scope. BigInt here
// is variable time. This module handles import checks only.
import { Buffer } from "node:buffer";
import { bytesBitLength } from "nona:internal/crypto-field";

function integer(bytes) {
    // Keep the bytes in the decoder's buffer so it can erase them in place.
    const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return BigInt("0x" + view.toString("hex"));
}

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
    return diff.toString(2).length > half - 100 && bytesBitLength(key.d) > half;
}
