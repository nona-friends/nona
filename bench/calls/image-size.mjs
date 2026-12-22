// ELF executable-segment file bytes; PE .text virtual bytes and on-disk bytes.
// These definitions are retained alongside the complete executable size.
export function textSize(image) {
    if (image.subarray(0, 4).equals(Buffer.from([0x7f, 69, 76, 70]))) {
        let bytes = 0;
        const offset = Number(image.readBigUInt64LE(0x20));
        for (let i = 0; i < image.readUInt16LE(0x38); i++) {
            const at = offset + i * image.readUInt16LE(0x36);
            if (image.readUInt32LE(at) === 1 && image.readUInt32LE(at + 4) & 1)
                bytes += Number(image.readBigUInt64LE(at + 32));
        }
        return { definition: "ELF executable PT_LOAD file bytes", bytes };
    }
    if (image.toString("ascii", 0, 2) === "MZ") {
        const pe = image.readUInt32LE(0x3c);
        const sections = pe + 24 + image.readUInt16LE(pe + 20);
        for (let i = 0; i < image.readUInt16LE(pe + 6); i++) {
            const at = sections + i * 40;
            if (
                image.toString("ascii", at, at + 8).replace(/\0/g, "") ===
                ".text"
            )
                return {
                    definition: "PE .text virtual bytes",
                    bytes: image.readUInt32LE(at + 8),
                    fileBytes: image.readUInt32LE(at + 16),
                };
        }
    }
    throw new Error("unsupported executable format or missing text");
}
