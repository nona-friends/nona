import assert from "node:assert/strict";
import { test } from "node:test";
import { compile, compileModuleToIR } from "../src/compiler.js";
import { collectBuiltinPruning } from "../src/frontend/builtin-pruning.js";
import { supportedNativeTargets, type Target } from "../src/target.js";

const fileName = "entry.mjs";
const plain = `
import { Buffer } from 'node:buffer';
console.log(Buffer.from('hello').length);
`;
const comparisons = `
import { deepEqual, deepStrictEqual } from 'node:assert';
import { isDeepStrictEqual } from 'node:util';
import { isKeyObject } from 'node:util/types';
deepEqual({}, {});
deepStrictEqual([], []);
console.log(isKeyObject({}), isDeepStrictEqual({}, {}));
`;
const hashOnly = `
import { createHash } from 'node:crypto';
console.log(createHash('sha256').update('hello').digest('hex'));
`;
const keys = `
import { generateKeyPairSync, generateKeySync } from 'node:crypto';
console.log(generateKeySync('aes', {length:256}).type);
console.log(generateKeyPairSync('ed25519').publicKey.type);
`;

// One emitted function from each provider. Key-free programs use none of them.
const providers = {
    "node:crypto": "generateKeyPairSync",
    "nona:internal/crypto-jwk": "exportJwk",
    "nona:internal/crypto-field": "nistParameters",
    "nona:internal/crypto-aes": "aesCbc",
    "nona:internal/crypto-key-bytes": "keyInteger",
    "nona:internal/crypto-key-material": "generateKeyMaterial",
    "nona:internal/crypto-key-rsa": "generateRsa",
    "nona:internal/crypto-key-curves": "ed25519PublicKey",
    "nona:internal/crypto-key-der": "encodeKeyDer",
    "nona:internal/crypto-key-pem": "encodeKeyPem",
    "nona:internal/crypto-key-pbe": "encryptPkcs8",
};

const digestSigningProviders = [
    "rsaPrivate",
    "encodePkcs1",
    "encodePss",
    "signEcdsa",
];
const digestVerificationProviders = ["verifyPkcs1", "verifyPss", "verifyEcdsa"];
const signatureImports = {
    sign: [...digestSigningProviders, "signEd25519"],
    verify: [...digestVerificationProviders, "verifyEd25519"],
    createSign: digestSigningProviders,
    createVerify: digestVerificationProviders,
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

test("crypto keys: application modules cannot replace util's key checks", () => {
    const result = compile(
        `import { installKeyChecks } from 'nona:internal/key-object';
         installKeyChecks(() => true, () => false);`,
        { fileName, module: true, target: "win32-x64" },
    );
    assert.ok(!result.ok);
    assert.equal(result.diagnostics[0]?.code, "E_MODULE");
    assert.match(result.diagnostics[0]!.message, /Cannot resolve module/);
});

for (const target of ["linux-x64", "win32-x64"] as const)
    test(`crypto keys: ${target} links key providers and OS entropy only on demand`, () => {
        for (const source of [plain, comparisons, hashOnly, keys]) {
            const used = source === keys;
            const ir = compileModuleToIR(
                source,
                fileName,
                undefined,
                "",
                target,
            );
            assert.ok(!ir.functions.some((f) => f.name === "generateKeyPair"));
            if (source === hashOnly)
                assert.ok(ir.functions.some((f) => f.name === "createHash"));
            const { image, imports, assembly } = build(source, target, true);
            const binary = Buffer.from(
                image.buffer,
                image.byteOffset,
                image.byteLength,
            );
            for (const [path, name] of Object.entries(providers)) {
                if (source !== hashOnly)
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
            // The original node:crypto source retained for Function#toString
            // also spells the name. Only the PE import is NUL-terminated.
            assert.equal(binary.includes("BCryptGenRandom\0"), used && windows);
            if (source === plain || source === comparisons)
                assert.ok(!binary.includes("BCryptGenRandom"));
            assert.equal(
                binary.includes(Buffer.from("/dev/urandom", "utf16le")),
                used && !windows,
            );
        }
    });

for (const target of supportedNativeTargets) {
    for (const [name, functions] of Object.entries(signatureImports)) {
        test(`crypto signatures: ${target} links a standalone ${name} import`, () => {
            const source = `import { ${name} } from 'node:crypto'; console.log(${name});`;
            const { image } = build(source, target);
            const binary = Buffer.from(image);
            for (const fn of functions)
                assert.ok(binary.includes(Buffer.from(fn, "utf16le")), fn);
        });
    }

    test(`crypto signatures: ${target} hash-only builds omit signature providers`, () => {
        const { result, pruning } = collectBuiltinPruning(() =>
            build(hashOnly, target),
        );
        const crypto = pruning.find(({ path }) => path === "node:crypto");
        assert.ok(crypto);
        assert.ok(crypto.exports.includes("createHash"));
        for (const name of [
            ...Object.keys(signatureImports),
            "Sign",
            "Verify",
            "signatureOperation",
            "signDigest",
            "verifyDigest",
        ])
            assert.ok(!crypto.kept.includes(name), name);

        // Named imports can leave empty provider records in the graph.
        for (const { path, kept } of pruning)
            if (path.startsWith("nona:internal/crypto-"))
                assert.deepEqual(kept, [], path);

        const binary = Buffer.from(result.image);
        for (const fn of [...signatureImports.sign, ...signatureImports.verify])
            assert.ok(!binary.includes(Buffer.from(fn, "utf16le")), fn);
    });

    if (target === "linux-x64" || target === "win32-x64") continue;
    test(`crypto keys: ${target} compiles without networking`, () => {
        build(keys, target);
    });
}
