// A key input names a single PEM object. The certificate bundle reader
// intentionally tolerates other objects and surrounding text, so keep its
// behavior separate from strict key import.
import { Buffer } from "node:buffer";
import { derError } from "nona:internal/der";
import { parseCertificate } from "nona:internal/x509-core";
import { decodeKeyDer } from "nona:internal/crypto-key-der";

function invalid() {
    throw derError("invalid PEM key");
}

export function decodeKeyPem(bytes, requirePrivate, sha512) {
    // Latin-1 preserves high bits, but trim() would discard 0xa0.
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > 127) invalid();
    const text = Buffer.from(bytes).toString("latin1").trim();
    const newline = text.indexOf("\n");
    if (newline < 0) invalid();
    const header = text.slice(0, newline).trimEnd();
    if (!header.startsWith("-----BEGIN ") || !header.endsWith("-----"))
        invalid();
    const label = header.slice(11, -5);
    const footer = "\n-----END " + label + "-----";
    if (!text.endsWith(footer)) invalid();
    const body = text
        .slice(newline + 1, -footer.length)
        .replace(/[ \t\r\n]+/g, "");
    const der = Buffer.from(body, "base64");
    // Buffer.from alone ignores non-alphabet characters and bad padding.
    if (!der.length || der.toString("base64") !== body) invalid();

    if (label === "PRIVATE KEY")
        return decodeKeyDer(der, "pkcs8", "private", sha512);
    if (label === "RSA PRIVATE KEY")
        return decodeKeyDer(der, "pkcs1", "private");
    if (label === "EC PRIVATE KEY") return decodeKeyDer(der, "sec1", "private");
    if (requirePrivate) invalid();
    if (label === "PUBLIC KEY") return decodeKeyDer(der, "spki", "public");
    if (label === "RSA PUBLIC KEY") return decodeKeyDer(der, "pkcs1", "public");
    if (label === "CERTIFICATE") {
        const cert = parseCertificate(der, true);
        // Inspection reads just the first certificate. A key container
        // cannot have a second object or any other trailing bytes.
        if (cert.raw.length !== der.length) invalid();
        return decodeKeyDer(cert.subjectPublicKeyInfo, "spki", "public");
    }
    invalid();
}

export function encodeKeyPem(der, type, isPrivate) {
    let label = isPrivate ? "PRIVATE KEY" : "PUBLIC KEY";
    if (type === "pkcs1") label = "RSA " + label;
    if (type === "sec1") label = "EC " + label;
    const base64 = der.toString("base64");
    let text = "-----BEGIN " + label + "-----\n";
    for (let i = 0; i < base64.length; i += 64)
        text += base64.slice(i, i + 64) + "\n";
    return text + "-----END " + label + "-----\n";
}
