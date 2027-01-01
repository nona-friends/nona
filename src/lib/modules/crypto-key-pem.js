// A key input names a single PEM object. The certificate bundle reader
// intentionally tolerates other objects and surrounding text, so keep its
// behavior separate from strict key import.
import {
    fillKeyBytes,
    keyBufferFrom,
    keyBufferString,
} from "nona:internal/crypto-key-bytes";
import { derError } from "nona:internal/der";
import { parseCertificate } from "nona:internal/x509-core";

function invalid() {
    throw derError("invalid PEM key");
}

export function decodeKeyPem(bytes, requirePrivate) {
    // Latin-1 preserves high bits, but trim() would discard 0xa0.
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > 127) invalid();
    const view = keyBufferFrom(bytes.buffer, bytes.byteOffset, bytes.length);
    const text = keyBufferString(view, "latin1").trim();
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
    const der = keyBufferFrom(body, "base64");
    try {
        // Buffer.from alone ignores non-alphabet characters and bad padding.
        if (!der.length || keyBufferString(der, "base64") !== body) invalid();
        return keyContainer(der, label, requirePrivate);
    } catch (error) {
        // The caller can only clear a buffer it received successfully.
        fillKeyBytes(der, 0);
        throw error;
    }
}

function keyContainer(der, label, requirePrivate) {
    if (label === "PRIVATE KEY" || label === "ENCRYPTED PRIVATE KEY")
        return {
            der,
            type: "pkcs8",
            kind: "private",
            encrypted: label === "ENCRYPTED PRIVATE KEY",
        };
    if (label === "RSA PRIVATE KEY")
        return { der, type: "pkcs1", kind: "private" };
    if (label === "EC PRIVATE KEY")
        return { der, type: "sec1", kind: "private" };
    if (requirePrivate) invalid();
    if (label === "PUBLIC KEY") return { der, type: "spki", kind: "public" };
    if (label === "RSA PUBLIC KEY")
        return { der, type: "pkcs1", kind: "public" };
    if (label === "CERTIFICATE") {
        const cert = parseCertificate(der, true);
        // Inspection reads just the first certificate. A key container
        // cannot have a second object or any other trailing bytes.
        if (cert.raw.length !== der.length) invalid();
        return { der: cert.subjectPublicKeyInfo, type: "spki", kind: "public" };
    }
    invalid();
}

export function encodeKeyPem(der, type, kind) {
    let label = kind === "public" ? "PUBLIC KEY" : "PRIVATE KEY";
    if (kind === "encrypted") label = "ENCRYPTED PRIVATE KEY";
    if (type === "pkcs1") label = "RSA " + label;
    if (type === "sec1") label = "EC " + label;
    const base64 = keyBufferString(der, "base64");
    let text = "-----BEGIN " + label + "-----\n";
    for (let i = 0; i < base64.length; i += 64)
        text += base64.slice(i, i + 64) + "\n";
    return text + "-----END " + label + "-----\n";
}
