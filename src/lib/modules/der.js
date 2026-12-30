// Dependency-free DER reader shared by certificate inspection, TLS and keys.
// Even a public field can share a backing store with private key material.
const subarray = Function.prototype.call.bind(Uint8Array.prototype.subarray);

function bytesToBigInt(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i++)
        hex += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return hex ? BigInt("0x" + hex) : 0n;
}
function stripZeros(bytes) {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    return subarray(bytes, i);
}

export function derError(message) {
    const error = new Error("Invalid DER: " + message);
    error.code = "ERR_NONA_DER";
    return error;
}
/**
 * Read the TLV that starts at offset: { tag (first identifier byte), cls,
 * constructed, number, offset, start (of the value), length, end }.
 */
export function derRead(bytes, offset = 0, limit = bytes.length) {
    if (offset >= limit) throw derError("truncated");
    const tag = bytes[offset];
    let at = offset + 1,
        number = tag & 0x1f;
    if (number === 0x1f) {
        number = 0;
        let b;
        do {
            if (at >= limit) throw derError("truncated tag");
            b = bytes[at++];
            number = number * 128 + (b & 0x7f);
        } while (b & 0x80);
    }
    if (at >= limit) throw derError("truncated length");
    let length = bytes[at++];
    if (length & 0x80) {
        const count = length & 0x7f;
        if (count === 0 || count > 4) throw derError("unsupported length");
        if (at + count > limit) throw derError("truncated length");
        length = 0;
        for (let i = 0; i < count; i++) length = length * 256 + bytes[at++];
        if (length < 128 || (count > 1 && bytes[at - count] === 0))
            throw derError("non-minimal length");
    }
    if (at + length > limit) throw derError("value runs past its container");
    return {
        tag,
        cls: tag >> 6,
        constructed: (tag & 0x20) !== 0,
        number,
        offset,
        start: at,
        length,
        end: at + length,
    };
}
/** The TLVs inside a constructed value. */
export function derChildren(bytes, node) {
    const items = [];
    for (let at = node.start; at < node.end;) {
        const item = derRead(bytes, at, node.end);
        items.push(item);
        at = item.end;
    }
    return items;
}
export function derValue(bytes, node) {
    return subarray(bytes, node.start, node.end);
}
/** The whole encoding of a TLV (header included), for example to hash a TBSCertificate. */
export function derEncoding(bytes, node) {
    return subarray(bytes, node.offset, node.end);
}
/** A two's-complement INTEGER as a BigInt. */
export function derInteger(bytes, node) {
    const value = derValue(bytes, node);
    if (value.length === 0) throw derError("empty INTEGER");
    if (
        value.length > 1 &&
        ((value[0] === 0 && !(value[1] & 0x80)) ||
            (value[0] === 0xff && value[1] & 0x80))
    )
        throw derError("non-minimal INTEGER");
    const magnitude = bytesToBigInt(value);
    return value[0] & 0x80
        ? magnitude - (1n << BigInt(value.length * 8))
        : magnitude;
}
/** The bytes of a non-negative INTEGER without the leading zero. */
export function derUnsigned(bytes, node) {
    return stripZeros(derValue(bytes, node));
}
/** The magnitude bytes of a minimally encoded positive INTEGER; throws otherwise. */
export function derPositive(bytes, node) {
    const value = derValue(bytes, node);
    if (
        node.tag !== 2 ||
        value.length === 0 ||
        value[0] & 0x80 ||
        (value.length > 1 && value[0] === 0 && !(value[1] & 0x80))
    )
        throw derError("expected a positive INTEGER");
    const magnitude = stripZeros(value);
    if (magnitude.length === 1 && magnitude[0] === 0)
        throw derError("expected a positive INTEGER");
    return magnitude;
}
export function derBoolean(bytes, node) {
    if (node.length !== 1) throw derError("bad BOOLEAN");
    return bytes[node.start] !== 0;
}
export function derOid(bytes, node) {
    const value = derValue(bytes, node);
    if (value.length === 0) throw derError("empty OBJECT IDENTIFIER");
    const parts = [];
    let n = 0;
    for (let i = 0; i < value.length; i++) {
        n = n * 128 + (value[i] & 0x7f);
        if (!(value[i] & 0x80)) {
            if (parts.length === 0) {
                const first = n < 40 ? 0 : n < 80 ? 1 : 2;
                parts.push(first, n - 40 * first);
            } else parts.push(n);
            n = 0;
        } else if (i === value.length - 1)
            throw derError("truncated OBJECT IDENTIFIER");
    }
    return parts.join(".");
}
/** A BIT STRING as { unusedBits, bytes }. */
export function derBitString(bytes, node) {
    const value = derValue(bytes, node);
    if (value.length === 0 || value[0] > 7) throw derError("bad BIT STRING");
    return { unusedBits: value[0], bytes: subarray(value, 1) };
}
/** UTCTime or GeneralizedTime (Z form) as milliseconds since the epoch. */
export function derTime(bytes, node) {
    let text = "";
    for (let i = node.start; i < node.end; i++)
        text += String.fromCharCode(bytes[i]);
    let match, year;
    if (node.tag === 0x17) {
        match = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(text);
        if (!match) throw derError("bad UTCTime");
        year = Number(match[1]);
        year += year < 50 ? 2000 : 1900;
    } else if (node.tag === 0x18) {
        match = /^(\d\d\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:\.\d+)?Z$/.exec(
            text,
        );
        if (!match) throw derError("bad GeneralizedTime");
        year = Number(match[1]);
    } else throw derError("not a time");
    return Date.UTC(
        year,
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6] || 0),
    );
}
/** The text of a string type (UTF8String, PrintableString, IA5String, BMPString, ...). */
export function derString(bytes, node) {
    const value = derValue(bytes, node);
    if (node.tag === 0x0c) return new TextDecoder().decode(value);
    let text = "";
    if (node.tag === 0x1e) {
        for (let i = 0; i + 1 < value.length; i += 2)
            text += String.fromCharCode((value[i] << 8) | value[i + 1]);
        return text;
    }
    for (let i = 0; i < value.length; i++)
        text += String.fromCharCode(value[i]);
    return text;
}
