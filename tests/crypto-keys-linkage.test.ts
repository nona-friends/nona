import assert from "node:assert/strict";
import { test } from "node:test";
import { compile, compileModuleToIR } from "../src/compiler.js";
import { supportedNativeTargets, type Target } from "../src/target.js";

const fileName = "entry.mjs";
const plain = `
import { Buffer } from 'node:buffer';
console.log(Buffer.from('hello').length);
`;
const keys = `
import { generateKeyPairSync, generateKeySync } from 'node:crypto';
console.log(generateKeySync('aes', {length:256}).type);
console.log(generateKeyPairSync('ed25519').publicKey.type);
`;

// One emitted function from each provider. These names are absent from
// the plain program and the internal names do not occur in either input.
const providers = {
    "node:crypto": "generateKeyPairSync",
    "nona:internal/crypto-jwk": "exportJwk",
    "nona:internal/crypto-field": "nistParameters",
    "nona:internal/crypto-aes": "aesCbc",
    "nona:internal/crypto-key-material": "generateKeyMaterial",
    "nona:internal/crypto-key-rsa": "generateRsa",
    "nona:internal/crypto-key-curves": "ed25519PublicKey",
    "nona:internal/crypto-key-der": "encodeKeyDer",
    "nona:internal/crypto-key-pem": "encodeKeyPem",
    "nona:internal/crypto-key-pbe": "encryptPkcs8",
};

function build(source: string, target: Target, printAsm = false) {
    const result = compile(source, {
        target,
        fileName,
        module: true,
        printAsm,
    });
    if (!result.ok)
        assert.fail(`${target}: ${JSON.stringify(result.diagnostics)}`);
    return result;
}

for (const target of ["linux-x64", "win32-x64"] as const)
    test(`crypto keys: ${target} links key providers and OS entropy only on demand`, () => {
        for (const source of [plain, keys]) {
            const used = source === keys;
            const ir = compileModuleToIR(
                source,
                fileName,
                undefined,
                "",
                target,
            );
            const { image, imports, assembly } = build(source, target, true);
            const binary = Buffer.from(
                image.buffer,
                image.byteOffset,
                image.byteLength,
            );
            for (const [path, name] of Object.entries(providers)) {
                assert.equal(ir.scripts?.includes(path), used, path);
                const fn = ir.functions.find(
                    (f) => f.origin?.script === path && f.name === name,
                );
                assert.equal(!!fn, used, name);
                if (fn) assert.ok(assembly?.includes(fn.id + ":\n"), name);
                assert.equal(
                    binary.includes(Buffer.from(name, "utf16le")),
                    used,
                    name,
                );
            }
            // ELF uses direct open/read/close syscalls. PE imports the system
            // RNG only. Neither image needs a native key library or TLS client.
            const windows = target === "win32-x64";
            const rng = "bcrypt.dll!BCryptGenRandom";
            assert.deepEqual(
                (ir.ffi ?? []).map((f) => f.dll + "!" + f.name),
                !used
                    ? []
                    : windows
                      ? [rng]
                      : ["syscall!2", "syscall!0", "syscall!3"],
            );
            assert.deepEqual(
                windows
                    ? imports.filter((i) => /crypt|ssl|random/i.test(i))
                    : imports,
                used && windows ? [rng] : [],
            );
            assert.equal(binary.includes("BCryptGenRandom"), used && windows);
            assert.equal(
                binary.includes(Buffer.from("/dev/urandom", "utf16le")),
                used && !windows,
            );
        }
    });

for (const target of supportedNativeTargets) {
    if (target === "linux-x64" || target === "win32-x64") continue;
    test(`crypto keys: ${target} compiles without networking`, () => {
        build(keys, target);
    });
}
