// Both key codecs supply owned, fixed-width curve components or minimal
// unsigned RSA magnitudes. Keep provider checks and KeyObject records in
// one place, including when only the public part of a private key is wanted.
import { equalBytes } from "nona:internal/x509-core";
import { rsaDetails, validRsaPrivateKey } from "nona:internal/crypto-key-rsa";
import {
    ecPublicKey,
    ed25519PublicKey,
    validEcPoint,
    validEd25519Point,
} from "nona:internal/crypto-key-curves";

export function rsaMaterial(n, e, privateKey) {
    const publicKey = { algorithm: "rsa", n, e, details: rsaDetails(n, e) };
    if (privateKey && !validRsaPrivateKey(publicKey, privateKey))
        throw new Error("Invalid RSA private key");
    return { publicKey, privateKey };
}

export function ecMaterial(crv, point, d) {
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
    const publicKey = { algorithm: "ec", crv, x: point.x, y: point.y, details };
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
