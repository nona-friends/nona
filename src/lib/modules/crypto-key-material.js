// Codecs and generators supply fixed-width curve components or minimal unsigned RSA
// magnitudes. Private DER components can be borrowed during validation.
// Keep public results independent of the secret input buffer.
import { Buffer } from "node:buffer";
import { equalBytes } from "nona:internal/x509-core";
import { limbsIsZero, nistParameters } from "nona:internal/crypto-field";
import {
    generateRsa,
    rsaDetails,
    validRsaPrivateKey,
} from "nona:internal/crypto-key-rsa";
import {
    ecPublicKey,
    ed25519PublicKey,
    validEcPoint,
    validEd25519Point,
} from "nona:internal/crypto-key-curves";

// Buffer.from(view) can call the view's valueOf, even if Buffer.from itself
// was captured. Copy directly into owned storage before encoding a component.
const alloc = Buffer.alloc;
export const setKeyBytes = Function.prototype.call.bind(
    Uint8Array.prototype.set,
);
export const fillKeyBytes = Function.prototype.call.bind(
    Uint8Array.prototype.fill,
);
export const keyBufferString = Function.prototype.call.bind(
    Buffer.prototype.toString,
);
export function copyKeyBytes(bytes) {
    const copy = alloc(bytes.length);
    setKeyBytes(copy, bytes);
    return copy;
}

export function rsaMaterial(n, e, privateKey) {
    const publicKey = { algorithm: "rsa", n, e, details: rsaDetails(n, e) };
    if (privateKey && !validRsaPrivateKey(publicKey, privateKey))
        throw new Error("Invalid RSA private key");
    return { publicKey, privateKey };
}

export function ecMaterial(crv, point, d, explicit = false) {
    if (d) {
        const derived = ecPublicKey(crv, d);
        if (
            point &&
            (!equalBytes(derived.x, point.x) || !equalBytes(derived.y, point.y))
        )
            throw new Error("Inconsistent EC key");
        point = derived;
    } else if (!validEcPoint(crv, point.x, point.y)) {
        throw new Error("Invalid EC public key");
    }
    const details = {
        namedCurve: crv === "P-256" ? "prime256v1" : "secp384r1",
    };
    const publicKey = {
        algorithm: "ec",
        crv,
        x: point.x,
        y: point.y,
        details,
        explicit,
    };
    return { publicKey, privateKey: d ? { d } : undefined };
}

export function ed25519Material(x, d, sha512) {
    if (d) {
        const derived = ed25519PublicKey(d, sha512);
        if (x && !equalBytes(derived, x))
            throw new Error("Inconsistent Ed25519 key");
        x = derived;
    } else if (!validEd25519Point(x)) {
        throw new Error("Invalid Ed25519 public key");
    }
    const publicKey = { algorithm: "ed25519", crv: "Ed25519", x, details: {} };
    return { publicKey, privateKey: d ? { d } : undefined };
}

// The same rejection sampling as TLS ECDH. Both supported orders are
// byte-aligned. Reject zero and values >= n without reducing modulo n.
const compareBytes = Buffer.compare;
function ecScalar(crv, randomBytes) {
    const order = Buffer.from(nistParameters(crv).n, "hex");
    for (let tries = 0; tries < 128; tries++) {
        const d = randomBytes(order.length);
        if (!limbsIsZero(d) && compareBytes(d, order) < 0) return d;
        d.fill(0);
    }
    throw new Error("Cannot sample EC private key");
}

const components = Object.values;
export function clearPrivateKey(key) {
    const bytes = components(key);
    for (let i = 0; i < bytes.length; i++) fillKeyBytes(bytes[i], 0);
}

export function generateKeyMaterial(options, randomBytes, sha512) {
    let privateKey;
    try {
        if (options.type === "rsa") {
            const rsa = generateRsa(
                options.modulusLength,
                options.publicExponent,
                randomBytes,
            );
            privateKey = rsa.privateKey;
            const material = rsaMaterial(rsa.n, rsa.e, privateKey);
            if (
                material.publicKey.details.modulusLength !==
                options.modulusLength
            )
                throw new Error("Incorrect RSA modulus length");
            return material;
        }
        if (options.type === "ec") {
            privateKey = { d: ecScalar(options.crv, randomBytes) };
            return ecMaterial(
                options.crv,
                undefined,
                privateKey.d,
                options.explicit,
            );
        }
        privateKey = { d: randomBytes(32) };
        return ed25519Material(undefined, privateKey.d, sha512);
    } catch (error) {
        if (privateKey) clearPrivateKey(privateKey);
        throw error;
    }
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
