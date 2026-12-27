// Decoder and encoder for the asymmetric subset of RFC 7517, 7518 and
// 8037. The key factories own the returned records. Only the public part
// is ever associated with a PublicKeyObject.
import { Buffer } from "node:buffer";
import { equalBytes } from "nona:internal/x509-core";
import { rsaDetails, validRsaPrivateKey } from "nona:internal/crypto-key-rsa";
import {
    ecPublicKey,
    ed25519PublicKey,
    validEcPoint,
    validEd25519Point,
} from "nona:internal/crypto-key-curves";

function invalid() {
    const error = new TypeError("Invalid JSON Web Key");
    error.code = "ERR_CRYPTO_INVALID_JWK";
    throw error;
}

// Buffer accepts padding, alternate alphabets, ignored characters and
// nonzero pad bits. Round-trip before accepting any component. Limit RSA
// integers before decoding or doing arbitrary-precision arithmetic.
function component(jwk, name, max) {
    if (!Object.hasOwn(jwk, name)) invalid();
    const text = jwk[name];
    if (
        typeof text !== "string" ||
        !text.length ||
        text.length > Math.ceil((max * 4) / 3)
    )
        invalid();
    const bytes = Buffer.from(text, "base64url");
    if (bytes.toString("base64url") !== text) invalid();
    return new Uint8Array(bytes);
}
function fixedBytes(jwk, name, size) {
    const bytes = component(jwk, name, size);
    if (bytes.length !== size) invalid();
    return bytes;
}
function unsignedInteger(jwk, name, max) {
    const bytes = component(jwk, name, max);
    if (bytes[0] === 0) invalid();
    return bytes;
}
function rejectFields(jwk, names) {
    for (const name of names) if (Object.hasOwn(jwk, name)) invalid();
}

// Restrict declared JOSE algorithms to the indicated key family. This
// checks labels only. KeyObject does not retain JOSE usage policy.
function checkAlgorithm(jwk, allowed) {
    if (Object.hasOwn(jwk, "alg") && !allowed.includes(jwk.alg)) invalid();
}

function rsaKey(jwk, hasPrivate) {
    rejectFields(jwk, ["crv", "x", "y", "oth"]);
    if (!hasPrivate) rejectFields(jwk, ["p", "q", "dp", "dq", "qi"]);
    checkAlgorithm(jwk, [
        "RS256",
        "RS384",
        "RS512",
        "PS256",
        "PS384",
        "PS512",
        "RSA1_5",
        "RSA-OAEP",
        "RSA-OAEP-256",
        "RSA-OAEP-384",
        "RSA-OAEP-512",
    ]);
    const n = unsignedInteger(jwk, "n", 2048);
    const e = unsignedInteger(jwk, "e", 4);
    const publicKey = { algorithm: "rsa", n, e, details: rsaDetails(n, e) };
    if (!hasPrivate) return { publicKey, privateKey: undefined };
    const privateKey = {
        d: unsignedInteger(jwk, "d", n.length),
        p: unsignedInteger(jwk, "p", n.length),
        q: unsignedInteger(jwk, "q", n.length),
        dp: unsignedInteger(jwk, "dp", n.length),
        dq: unsignedInteger(jwk, "dq", n.length),
        qi: unsignedInteger(jwk, "qi", n.length),
    };
    if (!validRsaPrivateKey(publicKey, privateKey)) invalid();
    return { publicKey, privateKey };
}

function ecKey(jwk, crv, hasPrivate) {
    const p256 = crv === "P-256";
    checkAlgorithm(jwk, [
        p256 ? "ES256" : "ES384",
        "ECDH-ES",
        "ECDH-ES+A128KW",
        "ECDH-ES+A192KW",
        "ECDH-ES+A256KW",
    ]);
    const size = p256 ? 32 : 48;
    const x = fixedBytes(jwk, "x", size);
    const y = fixedBytes(jwk, "y", size);
    const details = { namedCurve: p256 ? "prime256v1" : "secp384r1" };
    const publicKey = { algorithm: "ec", crv, x, y, details };
    if (!hasPrivate) {
        if (!validEcPoint(crv, x, y)) invalid();
        return { publicKey, privateKey: undefined };
    }
    const d = fixedBytes(jwk, "d", size);
    const derived = ecPublicKey(crv, d);
    if (!equalBytes(derived.x, x) || !equalBytes(derived.y, y)) invalid();
    return { publicKey, privateKey: { d } };
}

function edKey(jwk, crv, hasPrivate, sha512) {
    if (crv !== "Ed25519" || Object.hasOwn(jwk, "y")) invalid();
    checkAlgorithm(jwk, ["EdDSA", "Ed25519"]);
    const x = fixedBytes(jwk, "x", 32);
    const publicKey = { algorithm: "ed25519", crv, x, details: {} };
    if (!hasPrivate) {
        if (!validEd25519Point(x)) invalid();
        return { publicKey, privateKey: undefined };
    }
    const d = fixedBytes(jwk, "d", 32);
    if (!equalBytes(ed25519PublicKey(d, sha512), x)) invalid();
    return { publicKey, privateKey: { d } };
}

export function importJwk(jwk, requirePrivate, sha512) {
    const kty = Object.hasOwn(jwk, "kty") ? jwk.kty : undefined;
    const crv = Object.hasOwn(jwk, "crv") ? jwk.crv : undefined;
    if (
        kty === "EC" &&
        typeof crv === "string" &&
        crv !== "P-256" &&
        crv !== "P-384"
    ) {
        const error = new TypeError("Unsupported EC curve");
        error.code = "ERR_CRYPTO_INVALID_CURVE";
        throw error;
    }
    const hasPrivate = Object.hasOwn(jwk, "d");
    if ((requirePrivate && !hasPrivate) || Object.hasOwn(jwk, "k")) invalid();
    // Never silently truncate a multi-prime key, a partial private key
    // or a mixture of key types, even when importing for public use.
    try {
        if (kty === "RSA") return rsaKey(jwk, hasPrivate);
        rejectFields(jwk, ["n", "e", "p", "q", "dp", "dq", "qi", "oth"]);
        if (kty === "EC" && (crv === "P-256" || crv === "P-384"))
            return ecKey(jwk, crv, hasPrivate);
        if (kty === "OKP") return edKey(jwk, crv, hasPrivate, sha512);
    } catch {
        // Never include provider diagnostics or a supplied component.
        invalid();
    }
    invalid();
}

function encode(bytes) {
    return Buffer.from(bytes).toString("base64url");
}

export function exportJwk(pub, priv) {
    if (pub.algorithm === "rsa") {
        const n = encode(pub.n);
        const e = encode(pub.e);
        if (!priv) return { kty: "RSA", n, e };
        return {
            kty: "RSA",
            n,
            e,
            d: encode(priv.d),
            p: encode(priv.p),
            q: encode(priv.q),
            dp: encode(priv.dp),
            dq: encode(priv.dq),
            qi: encode(priv.qi),
        };
    }
    const crv = pub.crv;
    const x = encode(pub.x);
    if (pub.algorithm === "ec") {
        const y = encode(pub.y);
        return priv
            ? { kty: "EC", x, y, crv, d: encode(priv.d) }
            : { kty: "EC", x, y, crv };
    }
    return priv
        ? { crv, d: encode(priv.d), x, kty: "OKP" }
        : { crv, x, kty: "OKP" };
}

export function samePublicKey(a, b) {
    if (a.algorithm !== b.algorithm) return false;
    if (a.algorithm === "rsa")
        return equalBytes(a.n, b.n) && equalBytes(a.e, b.e);
    return (
        a.crv === b.crv &&
        equalBytes(a.x, b.x) &&
        (a.algorithm === "ed25519" || equalBytes(a.y, b.y))
    );
}
