// Decoder and encoder for the asymmetric subset of RFC 7517, 7518 and
// 8037. The key factories own the returned records. Only the public part
// is ever associated with a PublicKeyObject.
import {
    copyKeyBytes,
    fillKeyBytes,
    keyBufferFrom,
    keyBufferString,
} from "nona:internal/crypto-key-bytes";
import {
    clearPrivateKey,
    ecMaterial,
    ed25519Material,
    rsaMaterial,
} from "nona:internal/crypto-key-material";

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
    const bytes = keyBufferFrom(text, "base64url");
    try {
        if (keyBufferString(bytes, "base64url") !== text) invalid();
        return new Uint8Array(bytes);
    } finally {
        fillKeyBytes(bytes, 0);
    }
}
function fixedBytes(jwk, name, size) {
    const bytes = component(jwk, name, size);
    if (bytes.length !== size) {
        fillKeyBytes(bytes, 0);
        invalid();
    }
    return bytes;
}
function unsignedInteger(jwk, name, max) {
    const bytes = component(jwk, name, max);
    if (bytes[0] === 0) {
        fillKeyBytes(bytes, 0);
        invalid();
    }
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
    if (!hasPrivate) return rsaMaterial(n, e);
    // Own each magnitude as soon as it decodes. A later field or the
    // provider can reject the key before the caller receives a record.
    const privateKey = Object.create(null);
    const names = ["d", "p", "q", "dp", "dq", "qi"];
    try {
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            privateKey[name] = unsignedInteger(jwk, name, n.length);
        }
        return rsaMaterial(n, e, privateKey);
    } catch (error) {
        clearPrivateKey(privateKey);
        throw error;
    }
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
    const d = hasPrivate ? fixedBytes(jwk, "d", size) : undefined;
    try {
        return ecMaterial(crv, { x, y }, d);
    } catch (error) {
        if (d) fillKeyBytes(d, 0);
        throw error;
    }
}

function edKey(jwk, crv, hasPrivate, sha512) {
    if (crv !== "Ed25519" || Object.hasOwn(jwk, "y")) invalid();
    checkAlgorithm(jwk, ["EdDSA", "Ed25519"]);
    const x = fixedBytes(jwk, "x", 32);
    const d = hasPrivate ? fixedBytes(jwk, "d", 32) : undefined;
    try {
        return ed25519Material(x, d, sha512);
    } catch (error) {
        // A rejected seed never reaches the caller's record cleanup.
        if (d) fillKeyBytes(d, 0);
        throw error;
    }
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
    const copy = copyKeyBytes(bytes);
    try {
        return keyBufferString(copy, "base64url");
    } finally {
        fillKeyBytes(copy, 0);
    }
}

export function exportSecretJwk(bytes) {
    return { kty: "oct", k: encode(bytes) };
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
