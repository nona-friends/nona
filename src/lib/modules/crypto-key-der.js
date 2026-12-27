// Unencrypted PKCS#8 (RFC 5208), SPKI, PKCS#1 and SEC1 (RFC 5915).
// Each embedded key must consume its entire OCTET STRING or BIT STRING.
import { Buffer } from "node:buffer";
import {
    derRead,
    derValue,
    derEncoding,
    derPositive,
    derBitString,
    derError,
} from "nona:internal/der";
import { equalBytes } from "nona:internal/x509-core";
import {
    rsaMaterial,
    ecMaterial,
    ed25519Material,
} from "nona:internal/crypto-key-material";

function invalid() {
    throw derError("invalid key");
}

// Even the largest supported two-prime RSA key has fewer than 2^16
// content bytes (seven 2048-byte magnitudes and a short exponent).
export function tlv(tag, ...parts) {
    let n = 0;
    for (const part of parts) n += part.length;
    if (n >= 65536) invalid();
    const header =
        n < 128
            ? [tag, n]
            : n < 256
              ? [tag, 0x81, n]
              : [tag, 0x82, n >> 8, n & 255];
    return Buffer.concat([Buffer.from(header), ...parts], header.length + n);
}

// Compare the complete, canonical AlgorithmIdentifier encodings. This
// checks the OID, its minimal encoding and all parameters in one step.
// rsaEncryption requires NULL. Ed25519 (RFC 8410) omits parameters.
const rsaId = Buffer.from("300d06092a864886f70d0101010500", "hex");
const edId = Buffer.from("300506032b6570", "hex");
const ecOid = Buffer.from("06072a8648ce3d0201", "hex");
const p256 = Buffer.from("06082a8648ce3d030107", "hex");
const p384 = Buffer.from("06052b81040022", "hex");
const p256Id = tlv(0x30, ecOid, p256);
const p384Id = tlv(0x30, ecOid, p384);

function algorithm(bytes, node) {
    const id = derEncoding(bytes, node);
    if (equalBytes(id, rsaId)) return "rsa";
    if (equalBytes(id, edId)) return "ed25519";
    if (equalBytes(id, p256Id)) return "P-256";
    if (equalBytes(id, p384Id)) return "P-384";
    invalid();
}

function single(bytes, tag) {
    const node = derRead(bytes);
    if (node.tag !== tag || node.end !== bytes.length) invalid();
    return node;
}

export function fields(bytes, max, sequence = single(bytes, 0x30)) {
    if (sequence.tag !== 0x30) invalid();
    const items = [];
    for (let at = sequence.start; at < sequence.end;) {
        if (items.length === max) invalid();
        const node = derRead(bytes, at, sequence.end);
        items.push(node);
        at = node.end;
    }
    return items;
}

function version(bytes, node, expected) {
    if (node.tag !== 2 || node.length !== 1 || bytes[node.start] !== expected)
        invalid();
}

function bits(bytes, node) {
    if (node.tag !== 3) invalid();
    const value = derBitString(bytes, node);
    if (value.unusedBits !== 0) invalid();
    return value.bytes;
}

function magnitude(bytes, node, max) {
    const value = derPositive(bytes, node);
    if (value.length > max) invalid();
    return value;
}

// Raw PKCS#1 DER uses the same type for public and private keys. The
// enclosing PEM label, PKCS#8 or SPKI, when present, fixes which one.
const rsaPrivateFields = ["d", "p", "q", "dp", "dq", "qi"];
function pkcs1(bytes, kind) {
    const items = fields(bytes, 9);
    const isPublic = items.length === 2 && kind !== "private";
    if (!isPublic) {
        if (items.length !== 9 || kind === "public") invalid();
        version(bytes, items[0], 0);
    }
    // Public records must never retain views into a private encoding.
    const n = new Uint8Array(magnitude(bytes, items[isPublic ? 0 : 1], 2048));
    const e = new Uint8Array(magnitude(bytes, items[isPublic ? 1 : 2], 4));
    if (isPublic) return rsaMaterial(n, e);
    return rsaMaterial(n, e, {
        d: magnitude(bytes, items[3], n.length),
        p: magnitude(bytes, items[4], n.length),
        q: magnitude(bytes, items[5], n.length),
        dp: magnitude(bytes, items[6], n.length),
        dq: magnitude(bytes, items[7], n.length),
        qi: magnitude(bytes, items[8], n.length),
    });
}

function ecPoint(bytes, crv) {
    const size = crv === "P-256" ? 32 : 48;
    if (bytes.length !== 1 + 2 * size || bytes[0] !== 4) invalid();
    return {
        x: new Uint8Array(bytes.subarray(1, 1 + size)),
        y: new Uint8Array(bytes.subarray(1 + size)),
    };
}

function sec1(bytes, crv) {
    const items = fields(bytes, 4);
    if (items.length < 2 || items[1].tag !== 4) invalid();
    version(bytes, items[0], 1);
    let i = 2;
    if (items[i]?.tag === 0xa0) {
        const params = derValue(bytes, items[i++]);
        const name = equalBytes(params, p256)
            ? "P-256"
            : equalBytes(params, p384)
              ? "P-384"
              : undefined;
        if (!name || (crv && name !== crv)) invalid();
        crv = name;
    }
    if (!crv || items[1].length !== (crv === "P-256" ? 32 : 48)) invalid();
    let point;
    if (items[i]?.tag === 0xa1) {
        const inner = derValue(bytes, items[i++]);
        point = ecPoint(bits(inner, single(inner, 3)), crv);
    }
    if (i !== items.length) invalid();
    return ecMaterial(crv, point, derValue(bytes, items[1]));
}

function pkcs8(bytes, sha512) {
    const items = fields(bytes, 3);
    if (items.length !== 3 || items[2].tag !== 4) invalid();
    version(bytes, items[0], 0);
    const name = algorithm(bytes, items[1]);
    const key = derValue(bytes, items[2]);
    if (name === "rsa") return pkcs1(key, "private");
    if (name === "ed25519") {
        // RFC 8410 wraps CurvePrivateKey in a second OCTET STRING.
        const seed = single(key, 4);
        if (seed.length !== 32) invalid();
        return ed25519Material(undefined, derValue(key, seed), sha512);
    }
    return sec1(key, name);
}

function spki(bytes) {
    const items = fields(bytes, 2);
    if (items.length !== 2) invalid();
    const name = algorithm(bytes, items[0]);
    const key = bits(bytes, items[1]);
    if (name === "rsa") return pkcs1(key, "public");
    if (name === "ed25519") {
        if (key.length !== 32) invalid();
        return ed25519Material(new Uint8Array(key));
    }
    return ecMaterial(name, ecPoint(key, name));
}

export function decodeKeyDer(bytes, type, kind, sha512, requirePrivate) {
    if (type === "spki" && kind !== "private") return spki(bytes);
    let record;
    if (type === "pkcs1") record = pkcs1(bytes, kind);
    else if (type === "pkcs8" && kind !== "public")
        record = pkcs8(bytes, sha512);
    else if (type === "sec1" && kind !== "public") record = sec1(bytes);
    else invalid();
    // Borrow private components only while validating. The caller wipes
    // the entire DER buffer, including on failure and public derivation.
    if (!requirePrivate) return { publicKey: record.publicKey };
    const names =
        record.publicKey.algorithm === "rsa" ? rsaPrivateFields : ["d"];
    for (const name of names)
        record.privateKey[name] = new Uint8Array(record.privateKey[name]);
    return record;
}

const zero = Buffer.from([0]);
const one = Buffer.from([1]);

function positive(bytes) {
    return bytes[0] & 128 ? tlv(2, zero, bytes) : tlv(2, bytes);
}

function encodeRsa(pub, priv) {
    const n = positive(pub.n);
    const e = positive(pub.e);
    if (!priv) return tlv(0x30, n, e);
    const parts = [];
    try {
        for (const name of rsaPrivateFields) parts.push(positive(priv[name]));
        return tlv(0x30, tlv(2, zero), n, e, ...parts);
    } finally {
        for (const part of parts) part.fill(0);
    }
}

// The caller checks type against both the key family and the record kind.
export function encodeKeyDer(pub, priv, type) {
    let id, key;
    if (pub.algorithm === "rsa") {
        key = encodeRsa(pub, priv);
        if (type === "pkcs1") return key;
        id = rsaId;
    } else if (pub.algorithm === "ec") {
        id = pub.crv === "P-256" ? p256Id : p384Id;
        key = Buffer.concat([Buffer.from([4]), pub.x, pub.y]);
        if (priv) {
            const scalar = tlv(4, priv.d);
            try {
                const parts = [tlv(2, one), scalar];
                // PKCS#8 carries the curve in its outer AlgorithmIdentifier.
                if (type === "sec1")
                    parts.push(tlv(0xa0, pub.crv === "P-256" ? p256 : p384));
                parts.push(tlv(0xa1, tlv(3, zero, key)));
                key = tlv(0x30, ...parts);
            } finally {
                scalar.fill(0);
            }
            if (type === "sec1") return key;
        }
    } else {
        id = edId;
        key = priv ? tlv(4, priv.d) : pub.x;
    }
    if (!priv) return tlv(0x30, id, tlv(3, zero, key));
    let wrapped;
    try {
        wrapped = tlv(4, key);
        return tlv(0x30, tlv(2, zero), id, wrapped);
    } finally {
        key.fill(0);
        wrapped?.fill(0);
    }
}
