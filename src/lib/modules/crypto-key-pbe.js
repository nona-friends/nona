// EncryptedPrivateKeyInfo (RFC 5208 §6) with PBES2 (RFC 8018 A.2/A.4).
// Only the explicit PBKDF2-HMAC-SHA256 and AES-CBC profile is supported.
import { Buffer } from "node:buffer";
import {
    derEncoding,
    derError,
    derPositive,
    derValue,
} from "nona:internal/der";
import { equalBytes } from "nona:internal/x509-core";
import { fields, tlv } from "nona:internal/crypto-key-der";
import {
    fillKeyBytes,
    keySubarray,
    setKeyBytes,
} from "nona:internal/crypto-key-bytes";
import { aesCbc } from "nona:internal/crypto-aes";

const pbes2 = Buffer.from("06092a864886f70d01050d", "hex");
const pbkdf2 = Buffer.from("06092a864886f70d01050c", "hex");
const hmacSha256 = Buffer.from("300c06082a864886f70d02090500", "hex");
const ciphers = [
    {
        name: "aes-128-cbc",
        size: 16,
        oid: Buffer.from("0609608648016503040102", "hex"),
    },
    {
        name: "aes-192-cbc",
        size: 24,
        oid: Buffer.from("0609608648016503040116", "hex"),
    },
    {
        name: "aes-256-cbc",
        size: 32,
        oid: Buffer.from("060960864801650304012a", "hex"),
    },
];

export function keyCipher(name) {
    for (const cipher of ciphers)
        if (
            name.length === cipher.name.length &&
            name.toLowerCase() === cipher.name
        )
            return cipher;
    const error = new Error("Unsupported private key cipher");
    error.code = "ERR_CRYPTO_UNKNOWN_CIPHER";
    throw error;
}

function invalid() {
    throw derError("invalid or unsupported encrypted private key");
}

function pair(bytes, node) {
    const items = fields(bytes, 2, node);
    if (items.length !== 2) invalid();
    return items;
}
function parameters(bytes, node, oid) {
    const [id, params] = pair(bytes, node);
    if (!equalBytes(derEncoding(bytes, id), oid)) invalid();
    return params;
}
function positive(bytes, node) {
    if (node.length > 3) invalid();
    const value = derPositive(bytes, node);
    let n = 0;
    for (let i = 0; i < value.length; i++) n = n * 256 + value[i];
    return n;
}

// A plain PrivateKeyInfo starts with a version INTEGER. Validate every
// field of an encrypted container before doing any password-dependent work.
export function encryptedKeyParameters(bytes) {
    // At most 16 KiB of padded key material plus the bounded identifiers,
    // salt, IV, integers and sequence headers below.
    if (bytes.length > 16384 + 256) invalid();
    const items = fields(bytes, 3);
    if (items[0]?.tag === 2) return undefined;
    if (items.length !== 2) invalid();
    const [algorithm, data] = items;
    if (
        data.tag !== 4 ||
        !data.length ||
        data.length > 16384 ||
        data.length % 16
    )
        invalid();
    const [kdf, scheme] = pair(bytes, parameters(bytes, algorithm, pbes2));
    const [id, iv] = pair(bytes, scheme);
    const oid = derEncoding(bytes, id);
    const cipher = ciphers.find((item) => equalBytes(item.oid, oid));
    if (!cipher || iv.tag !== 4 || iv.length !== 16) invalid();
    const params = fields(bytes, 4, parameters(bytes, kdf, pbkdf2));
    // The omitted PRF would mean SHA-1. An optional keyLength is in bytes.
    if (params.length < 3) invalid();
    const [salt, count] = params;
    if (salt.tag !== 4 || salt.length < 8 || salt.length > 64) invalid();
    const iterations = positive(bytes, count);
    if (iterations > 100000) invalid();
    if (params.length === 4 && positive(bytes, params[2]) !== cipher.size)
        invalid();
    if (!equalBytes(derEncoding(bytes, params[params.length - 1]), hmacSha256))
        invalid();
    return {
        cipher,
        salt: derValue(bytes, salt),
        iterations,
        iv: derValue(bytes, iv),
        data: derValue(bytes, data),
    };
}

function crypt(data, cipher, iv, key, decrypt) {
    try {
        aesCbc(keySubarray(key, 0, cipher.size), iv, data, decrypt);
    } finally {
        fillKeyBytes(key, 0);
    }
}

// Decrypt in the caller's owned DER buffer, wiped after key validation.
export function decryptPkcs8(params, password, derive) {
    const { cipher, salt, iterations, iv, data } = params;
    crypt(data, cipher, iv, derive(password, salt, iterations), true);
    // Check the entire last block before reporting a padding failure.
    const padding = data[data.length - 1];
    let bad = ((padding - 1) | (16 - padding)) >> 31;
    for (let i = 0; i < 16; i++)
        bad |= ((i - padding) >> 31) & (data[data.length - 1 - i] ^ padding);
    if (bad !== 0) invalid();
    return keySubarray(data, 0, data.length - padding);
}

export function encryptPkcs8(plain, cipher, password, derive, randomBytes) {
    const salt = randomBytes(16);
    const iv = randomBytes(16);
    const iterations = 2048;
    const params = tlv(
        0x30,
        tlv(4, salt),
        tlv(2, [iterations >> 8, iterations & 255]),
        hmacSha256,
    );
    const kdf = tlv(0x30, pbkdf2, params);
    const scheme = tlv(0x30, cipher.oid, tlv(4, iv));
    const algorithm = tlv(0x30, pbes2, tlv(0x30, kdf, scheme));
    const padding = 16 - (plain.length % 16);
    const data = new Uint8Array(plain.length + padding);
    try {
        setKeyBytes(data, plain);
        fillKeyBytes(data, padding, plain.length);
        crypt(data, cipher, iv, derive(password, salt, iterations), false);
        return tlv(0x30, algorithm, tlv(4, data));
    } finally {
        fillKeyBytes(data, 0);
    }
}
