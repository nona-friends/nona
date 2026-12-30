// Unencrypted PKCS#8 (RFC 5208), SPKI, PKCS#1 and SEC1 (RFC 5915).
// Each embedded key must consume its entire OCTET STRING or BIT STRING.
import { Buffer } from "node:buffer";
import {
    bytesMinus,
    nistParameters,
    stripZeros,
} from "nona:internal/crypto-field";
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
    fillKeyBytes,
    keySubarray,
    setKeyBytes,
} from "nona:internal/crypto-key-bytes";
import {
    ecMaterial,
    ed25519Material,
    rsaMaterial,
} from "nona:internal/crypto-key-material";

const alloc = Buffer.alloc;
const from = Buffer.from;

function invalid() {
    throw derError("invalid key");
}

// Even the largest supported two-prime RSA key has fewer than 2^16
// content bytes (seven 2048-byte magnitudes and a short exponent).
export function tlv(tag, ...parts) {
    return encodeParts(tag, parts);
}

function encodeParts(tag, parts) {
    let n = 0;
    for (let i = 0; i < parts.length; i++) n += parts[i].length;
    if (n >= 65536) invalid();
    const header =
        n < 128
            ? [tag, n]
            : n < 256
              ? [tag, 0x81, n]
              : [tag, 0x82, n >> 8, n & 255];
    // Parts can be live key components. Give each TLV its own storage
    // without passing those components through Buffer.concat or an iterator.
    const out = alloc(header.length + n);
    setKeyBytes(out, header);
    let offset = header.length;
    for (let i = 0; i < parts.length; i++) {
        setKeyBytes(out, parts[i], offset);
        offset += parts[i].length;
    }
    return out;
}

// Compare the complete, canonical AlgorithmIdentifier encodings. This
// checks the OID, its minimal encoding and all parameters in one step.
// rsaEncryption requires NULL. Ed25519 (RFC 8410) omits parameters.
const rsaId = from("300d06092a864886f70d0101010500", "hex");
const edId = from("300506032b6570", "hex");
const ecOid = from("06072a8648ce3d0201", "hex");
const p256 = from("06082a8648ce3d030107", "hex");
const p384 = from("06052b81040022", "hex");

// X9.62 SpecifiedECDomain for the two supported prime curves. Include the
// SEC 2 seeds and cofactor, as in Node's paramEncoding: "explicit" output.
function ecParameters(crv, explicit) {
    if (!explicit) return crv === "P-256" ? p256 : p384;
    const params = nistParameters(crv);
    const p = from(params.p, "hex");
    const seed =
        crv === "P-256"
            ? "c49d360886e704936a6678e1139d26b7819f7e90"
            : "a335926aa319a27a1d00896a6773a4827acdac73";
    const primeField = from("06072a8648ce3d0101", "hex");
    return tlv(
        0x30,
        tlv(2, one),
        tlv(0x30, primeField, positive(p)),
        tlv(
            0x30,
            tlv(4, bytesMinus(p, 3)),
            tlv(4, from(params.b, "hex")),
            tlv(3, zero, from(seed, "hex")),
        ),
        tlv(4, from("04" + params.gx + params.gy, "hex")),
        positive(from(params.n, "hex")),
        tlv(2, one),
    );
}

// Recognize only the exact encodings we produce. Never take arithmetic
// parameters from an untrusted input.
function decodeCurve(bytes) {
    const explicit = bytes[0] === 0x30;
    for (const crv of ["P-256", "P-384"]) {
        if (equalBytes(bytes, ecParameters(crv, explicit)))
            return { crv, explicit };
    }
    invalid();
}

function algorithm(bytes, node) {
    const id = derEncoding(bytes, node);
    if (equalBytes(id, rsaId)) return "rsa";
    if (equalBytes(id, edId)) return "ed25519";
    const items = fields(bytes, 2, node);
    if (items.length !== 2 || !equalBytes(derEncoding(bytes, items[0]), ecOid))
        invalid();
    return decodeCurve(derEncoding(bytes, items[1]));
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
        x: new Uint8Array(keySubarray(bytes, 1, 1 + size)),
        y: new Uint8Array(keySubarray(bytes, 1 + size)),
    };
}

function sec1(bytes, curve) {
    const items = fields(bytes, 4);
    if (items.length < 2 || items[1].tag !== 4) invalid();
    version(bytes, items[0], 1);
    let i = 2;
    if (items[i]?.tag === 0xa0) {
        const params = derValue(bytes, items[i++]);
        const inner = decodeCurve(params);
        if (curve && curve.crv !== inner.crv) invalid();
        if (!curve) curve = inner;
    }
    if (!curve || items[1].length !== (curve.crv === "P-256" ? 32 : 48))
        invalid();
    let point;
    if (items[i]?.tag === 0xa1) {
        const inner = derValue(bytes, items[i++]);
        point = ecPoint(bits(inner, single(inner, 3)), curve.crv);
    }
    if (i !== items.length) invalid();
    return ecMaterial(
        curve.crv,
        point,
        derValue(bytes, items[1]),
        curve.explicit,
    );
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
    return ecMaterial(
        name.crv,
        ecPoint(key, name.crv),
        undefined,
        name.explicit,
    );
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

const zero = [0];
const one = [1];

function positive(bytes) {
    return bytes[0] & 128 ? tlv(2, zero, bytes) : tlv(2, bytes);
}

export function encodeEcdsaDer(r, s) {
    return tlv(0x30, positive(stripZeros(r)), positive(stripZeros(s)));
}

function encodeRsa(pub, priv) {
    const n = positive(pub.n);
    const e = positive(pub.e);
    if (!priv) return tlv(0x30, n, e);
    const parts = [tlv(2, zero), n, e];
    const firstPrivate = parts.length;
    try {
        for (let i = 0; i < rsaPrivateFields.length; i++)
            parts[firstPrivate + i] = positive(priv[rsaPrivateFields[i]]);
        return encodeParts(0x30, parts);
    } finally {
        for (let i = firstPrivate; i < parts.length; i++)
            fillKeyBytes(parts[i], 0);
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
        const params = ecParameters(pub.crv, pub.explicit);
        id = tlv(0x30, ecOid, params);
        const point = tlv(3, zero, [4], pub.x, pub.y);
        if (!priv) return tlv(0x30, id, point);
        const scalar = tlv(4, priv.d);
        try {
            // PKCS#8 carries the curve in its outer AlgorithmIdentifier.
            const domain = type === "sec1" ? tlv(0xa0, params) : [];
            key = tlv(0x30, tlv(2, one), scalar, domain, tlv(0xa1, point));
        } finally {
            fillKeyBytes(scalar, 0);
        }
        if (type === "sec1") return key;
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
        fillKeyBytes(key, 0);
        if (wrapped) fillKeyBytes(wrapped, 0);
    }
}
