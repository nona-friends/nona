import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    createCipheriv,
    createPrivateKey,
    createPublicKey,
    pbkdf2Sync,
    X509Certificate,
    type KeyObject,
    type PrivateKeyExportType,
    type PublicKeyExportType,
} from "node:crypto";
import { runModulesOnHost } from "./helpers/host.js";
import {
    guardCryptoWords,
    isolatedCrypto,
    vectors,
} from "./fixtures/crypto-keys.js";
import { encrypted } from "./fixtures/crypto-keys-encrypted.js";

function tls(name: string) {
    return readFileSync(
        new URL("../../tests/fixtures/tls/" + name + ".pem", import.meta.url),
        "utf8",
    );
}

// All keys are public test material. The P-384 and Ed25519 examples are
// from RFC 6979 A.2.6 and RFC 8037 A.1, respectively.
const rsa = createPrivateKey(tls("rsa-key"));
const ec = createPrivateKey(tls("ec-key"));
const p384 = createPrivateKey({ key: vectors[2], format: "jwk" });
const ed = createPrivateKey({ key: vectors[3], format: "jwk" });
const spki = { format: "der", type: "spki" } as const;
const pkcs8 = { format: "der", type: "pkcs8" } as const;

function passwordBytes(password: string | readonly number[]) {
    return typeof password === "string" ? password : Buffer.from(password);
}

function run(body: string, compare = true) {
    const result = runModulesOnHost(
        {
            "main.mjs":
                `
import { createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { Buffer } from 'node:buffer';
const spki = { format: 'der', type: 'spki' };
const pkcs8 = { format: 'der', type: 'pkcs8' };
` + body,
        },
        "main.mjs",
        // Like the JWK tests, avoid collecting on every field operation.
        { gcStress: false, oracleSource: compare ? undefined : "" },
    );
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.error, undefined);
    assert.equal(result.native.status, 0, result.native.stderr);
    if (compare) assert.equal(result.native.stdout, result.oracle);
    return result.native.stdout;
}

function sample(
    key: KeyObject,
    type: PublicKeyExportType | PrivateKeyExportType,
) {
    const publicKey = key.type === "private" ? createPublicKey(key) : key;
    const info = key.asymmetricKeyDetails!;
    return {
        kind: key.type,
        type,
        pem: key.export({ type, format: "pem" }),
        der: key.export({ type, format: "der" }).toString("base64"),
        publicDer: publicKey.export(spki).toString("base64"),
        metadata: [
            key.asymmetricKeyType,
            info.namedCurve ?? null,
            info.modulusLength ?? null,
            String(info.publicExponent),
        ],
    };
}

test("crypto keys: Node PEM to native DER and Node DER to native PEM for every supported encoding", () => {
    const inputs = [rsa, ec, p384, ed].flatMap((key) => {
        const pub = createPublicKey(key);
        const cases = [sample(key, "pkcs8"), sample(pub, "spki")];
        if (key.asymmetricKeyType === "rsa")
            cases.push(sample(key, "pkcs1"), sample(pub, "pkcs1"));
        if (key.asymmetricKeyType === "ec") cases.push(sample(key, "sec1"));
        return cases;
    });
    // Node 26.9.0 can read an RSA public PKCS#1 key and export its SPKI,
    // but fails to re-export it as PKCS#1 on Windows. Use the original
    // Node exports above as the oracle for both formats.
    const output = run(
        String.raw`
for (const {kind, type, pem, der, publicDer} of ${JSON.stringify(inputs)}) {
  const load = kind === 'private' ? createPrivateKey : createPublicKey;
  const fromPem = load(pem);
  const data = Buffer.from(der, 'base64');
  const store = new Uint8Array(data.length + 16).fill(0xa5);
  store.set(data, 8);
  const opts = {key: new DataView(store.buffer, 8, data.length), type, format: 'der'};
  const fromDer = load(opts);
  const pub = createPublicKey(opts);
  store.fill(0);
  if (!fromPem.equals(fromDer) || fromDer.type !== kind || pub.type !== 'public' ||
      !pub.equals(kind === 'private' ? createPublicKey(fromPem) : fromPem) ||
      pub.export(spki).toString('base64') !== publicDer || 'd' in pub.export({format:'jwk'}))
    throw new Error('wrong key or shared input: ' + kind + ' ' + type);
  const out = fromPem.export({type, format:'der'});
  const wrapped = fromDer.export({type, format:'pem'});
  if (!Buffer.isBuffer(out) || typeof wrapped !== 'string') throw new Error('wrong return type');
  const info = fromDer.asymmetricKeyDetails;
  console.log(JSON.stringify([out.toString('base64'), wrapped, fromDer.asymmetricKeyType,
    info.namedCurve, info.modulusLength, String(info.publicExponent)]));
}
`,
        false,
    );
    const lines = output.trimEnd().split("\n");
    assert.equal(lines.length, inputs.length);
    for (const [i, input] of inputs.entries()) {
        const { kind, type, publicDer } = input;
        const [base64, pem, ...metadata] = JSON.parse(lines[i]!) as [
            string,
            string,
            ...unknown[],
        ];
        assert.deepEqual(metadata, input.metadata);
        assert.ok(input.der === base64, kind + " " + type + " DER");
        assert.ok(input.pem === pem, kind + " " + type + " PEM");
        const key = Buffer.from(base64, "base64");
        // Re-import both native encodings in Node, independently of the
        // byte-for-byte oracle comparison above.
        const decoded =
            type === "pkcs8" ||
            type === "sec1" ||
            (type === "pkcs1" && kind === "private")
                ? [
                      createPrivateKey(pem),
                      createPrivateKey({ key, type, format: "der" }),
                  ]
                : [
                      createPublicKey(pem),
                      createPublicKey({ key, type, format: "der" }),
                  ];
        for (const parsed of decoded) {
            assert.equal(parsed.type, kind);
            const pub = kind === "private" ? createPublicKey(parsed) : parsed;
            assert.equal(pub.export(spki).toString("base64"), publicDer);
        }
    }
});

test("crypto keys: DER imports use the actual DataView range despite shadowed properties", () => {
    run(String.raw`
for (const [load, options, base64] of [
  [createPrivateKey, pkcs8, '${ed.export(pkcs8).toString("base64")}'],
  [createPublicKey, spki, '${createPublicKey(ed).export(spki).toString("base64")}'],
]) {
  const der = Buffer.from(base64, 'base64');
  const bytes = new Uint8Array(der.length + 2);
  bytes.set(der, 1);
  const view = new DataView(bytes.buffer, 1, der.length);
  Object.defineProperties(view, {
    buffer: {value: new ArrayBuffer(0)},
    byteOffset: {value: 0},
    byteLength: {value: 0},
  });
  const key = load({...options, key: view});
  bytes.fill(0);
  console.log(key.type, key.export(options).equals(der));
}
`);
});

test("crypto keys: encrypted PKCS#8 exchanges all families with Node in both directions", () => {
    const inputs = encrypted.map(({ password, cipher, der }, i) => {
        const passphrase = passwordBytes(password);
        const key = createPrivateKey({ key: vectors[i]!, format: "jwk" });
        const fixture = createPrivateKey({
            ...pkcs8,
            key: Buffer.from(der, "base64"),
            passphrase,
        });
        assert.ok(fixture.equals(key));
        return {
            password,
            cipher,
            der,
            pem: key.export({
                format: "pem",
                type: "pkcs8",
                cipher,
                passphrase,
            }),
            publicDer: createPublicKey(key).export(spki).toString("base64"),
        };
    });
    const output = run(
        String.raw`
for (const {password, cipher, der, pem, publicDer} of ${JSON.stringify(inputs)}) {
  const data = Buffer.from(der, 'base64');
  const passphrase = typeof password === 'string' ? password :
    Buffer.from([1, ...password, 2]).subarray(1, password.length + 1);
  const fromDer = createPrivateKey({...pkcs8, key:data, passphrase});
  const fromPem = createPrivateKey({key:pem, passphrase});
  const pub = createPublicKey({...pkcs8, key:data, passphrase});
  data.fill(0);
  if (!fromPem.equals(fromDer) || !pub.equals(createPublicKey(fromPem)) ||
      pub.export(spki).toString('base64') !== publicDer || 'd' in pub.export({format:'jwk'}))
    throw new Error('wrong encrypted key');
  const wrapped = fromDer.export({type:'pkcs8',format:'pem',cipher,passphrase});
  const bytes = fromPem.export({...pkcs8,cipher:cipher.toUpperCase(),passphrase});
  if (typeof wrapped !== 'string' || !Buffer.isBuffer(bytes)) throw new Error('wrong return type');
  if (!createPrivateKey({...pkcs8,key:bytes,passphrase}).equals(fromDer))
    throw new Error('native encrypted round trip failed');
  if (typeof passphrase !== 'string') passphrase.fill(0);
  if (!fromDer.equals(createPrivateKey(fromPem.export({type:'pkcs8',format:'pem'}))))
    throw new Error('key changed');
  console.log(JSON.stringify([wrapped,bytes.toString('base64')]));
}
`,
        false,
    );
    const lines = output.trimEnd().split("\n");
    assert.equal(lines.length, inputs.length);
    for (const [i, { password, cipher }] of inputs.entries()) {
        const [pem, base64] = JSON.parse(lines[i]!) as [string, string];
        const passphrase = passwordBytes(password);
        const expected = createPrivateKey({ key: vectors[i]!, format: "jwk" });
        const der = Buffer.from(base64, "base64");
        assert.ok(pem.startsWith("-----BEGIN ENCRYPTED PRIVATE KEY-----\n"));
        assert.ok(pem.endsWith("-----END ENCRYPTED PRIVATE KEY-----\n"));
        for (const key of [
            createPrivateKey({ key: pem, passphrase }),
            createPrivateKey({ ...pkcs8, key: der, passphrase }),
        ]) {
            assert.ok(key.equals(expected));
            assert.ok(key.export(pkcs8).equals(expected.export(pkcs8)));
        }
        // Check both random inputs independently, without comparing ciphertext.
        const wrapped = Buffer.from(
            pem.split("\n").slice(1, -2).join(""),
            "base64",
        );
        const suffix =
            cipher === "aes-128-cbc"
                ? "02"
                : cipher === "aes-192-cbc"
                  ? "16"
                  : "2a";
        for (const prefix of [
            "06092a864886f70d01050c30240410",
            "06096086480165030401" + suffix + "0410",
        ]) {
            const id = Buffer.from(prefix, "hex");
            const at = der.indexOf(id);
            assert.ok(at > 0 && wrapped.indexOf(id) === at);
            const start = at + id.length;
            assert.ok(
                !der
                    .subarray(start, start + 16)
                    .equals(wrapped.subarray(start, start + 16)),
            );
        }
    }
});

const watchKeyConversions = String.raw`
${guardCryptoWords}
const observed = [];
function watch(target, name) {
  const original = target[name];
  target[name] = function (...args) {
    const result = original.apply(this, args);
    if (name === 'concat') observed.push(...args[0]);
    else if (name === 'alloc' || name === 'from') observed.push(result);
    else observed.push(this);
    return result;
  };
  return () => { target[name] = original; };
}
const restore = [watch(Buffer, 'from'), watch(Buffer, 'concat'), watch(Buffer, 'alloc'),
  watch(Buffer.prototype, 'toString'), watch(Buffer.prototype, 'fill'),
  watch(BigInt.prototype, 'toString'), watch(Uint8Array.prototype, 'reverse'),
  watch(Uint8Array.prototype, 'subarray')];
function stopWatching() {
  for (const undo of restoreWords) undo();
  for (const undo of restore) undo();
  // Corrupt retained views before checking the keys again, without logging any bytes.
  for (const bytes of observed) if (ArrayBuffer.isView(bytes)) bytes.fill(0);
}
function samePrivateComponents(key, expected) {
  const actual = key.export({format:'jwk'});
  return ['d', 'p', 'q', 'dp', 'dq', 'qi'].every(name => actual[name] === expected[name]);
}
`;

test("crypto keys: Buffer and word instrumentation cannot observe or change stored components during export", () => {
    const output = run(String.raw`
import { createSecretKey } from 'node:crypto';
const fixture = ${JSON.stringify(vectors[3])};
const key = createPrivateKey({key: fixture, format: 'jwk'});
const pub = createPublicKey(key);
const secret = createSecretKey(fixture.d, 'base64url');
const passphrase = Buffer.from('fixture-only');
const encrypted = {...pkcs8, cipher: 'aes-256-cbc', passphrase};
const jwk = {format: 'jwk'};
${watchKeyConversions}
const first = key.export(encrypted);
const second = key.export(encrypted);
const pem = key.export({...pkcs8, format: 'pem'});
const privJwk = key.export(jwk);
const pubJwk = pub.export(jwk);
const oct = secret.export(jwk);
const raw = secret.export();
stopWatching();
raw.fill(0);
console.log(observed.length, privJwk.d === fixture.d, pubJwk.x === fixture.x, oct.k === fixture.d);
console.log(key.export(jwk).d === fixture.d, pub.export(jwk).x === fixture.x,
  secret.export(jwk).k === fixture.d, createPrivateKey(pem).equals(key));
for (const bytes of [first, second])
  console.log(createPrivateKey({...pkcs8, key: bytes, passphrase}).export(jwk).d === fixture.d);
`);
    assert.equal(output, "0 true true true\ntrue true true true\ntrue\ntrue\n");
});

test("crypto keys: Buffer and word instrumentation cannot observe private components during import", () => {
    const output = run(
        String.raw`
const fixtures = ${JSON.stringify(vectors)};
const inputs = ${JSON.stringify(encrypted)}.map(({der, password}) => ({
  ...pkcs8, key: Buffer.from(der, 'base64'),
  passphrase: typeof password === 'string' ? password : Buffer.from(password),
}));
const pem = ${JSON.stringify(ed.export({ type: "pkcs8", format: "pem" }))};
const jwk = {format: 'jwk'};
${watchKeyConversions}
const decrypted = inputs.map(input => createPrivateKey(input));
const imported = fixtures.map(key => createPrivateKey({...jwk, key}));
const plain = createPrivateKey(pem);
stopWatching();
console.log(observed.length, plain.equals(imported[3]));
for (const keys of [decrypted, imported])
  console.log(keys.every((key, i) => samePrivateComponents(key, fixtures[i])));
`,
        false,
    );
    assert.equal(output, "0 true\ntrue\ntrue\n");
});

test("crypto keys: Buffer and word instrumentation cannot observe or change generated private components", () => {
    const output = run(
        String.raw`
import { generateKeyPairSync } from 'node:crypto';
const passphrase = 'fixture-only';
const privateKeyEncoding = {...pkcs8, cipher:'aes-256-cbc', passphrase};
${watchKeyConversions}
const pairs = [generateKeyPairSync('rsa', {modulusLength:512}),
  generateKeyPairSync('ec', {namedCurve:'P-256'}), generateKeyPairSync('ed25519')];
const wrapped = generateKeyPairSync('rsa', {modulusLength:512, privateKeyEncoding});
const rsaJwk = pairs[0].privateKey.export({format:'jwk'});
stopWatching();
console.log(observed.length, samePrivateComponents(pairs[0].privateKey, rsaJwk));
for (const {publicKey, privateKey} of pairs) {
  const key = privateKey.export(pkcs8);
  console.log(createPublicKey({...pkcs8, key}).equals(publicKey));
}
console.log(createPublicKey({...pkcs8, key:wrapped.privateKey, passphrase}).equals(wrapped.publicKey));
`,
        false,
    );
    assert.equal(output, "0 true\ntrue\ntrue\ntrue\ntrue\n");
});

test("crypto keys: undefined encryption options behave like omitted options in Node", () => {
    run(String.raw`
import { generateKeyPairSync } from 'node:crypto';
const pem = ${JSON.stringify(ed.export({ type: "pkcs8", format: "pem" }))};
const priv = createPrivateKey({key:pem, passphrase:undefined});
const pub = createPublicKey({key:pem, passphrase:undefined});
for (const optional of [{cipher:undefined}, {passphrase:undefined}, {cipher:undefined,passphrase:undefined}]) {
  const key = priv.export({...pkcs8, ...optional});
  console.log(priv.export({...pkcs8, format:'pem', ...optional}) === pem,
    createPrivateKey({...pkcs8, key, passphrase:undefined}).equals(priv),
    pub.export({...spki, ...optional}).equals(pub.export(spki)));
}
const pair = generateKeyPairSync('ed25519', {
  privateKeyEncoding:{...pkcs8, cipher:undefined, passphrase:undefined},
});
console.log(createPublicKey({...pkcs8, key:pair.privateKey}).equals(pair.publicKey));
`);
});

test("crypto keys: encrypted PKCS#8 checks passphrase bytes, options and diagnostics", () => {
    const { password, der, cipher } = encrypted[0];
    const opts = { ...pkcs8, key: Buffer.from(der, "base64") };
    assert.throws(() => createPrivateKey(opts), {
        code: "ERR_MISSING_PASSPHRASE",
    });
    assert.throws(() => createPrivateKey({ ...opts, passphrase: "wrong" }), {
        code: "ERR_OSSL_BAD_DECRYPT",
    });
    const limits = ["", "é".repeat(512)].map((passphrase) =>
        ed.export({ ...pkcs8, cipher, passphrase }).toString("base64"),
    );
    const output = run(
        String.raw`
import { createSecretKey } from 'node:crypto';
const marker = 'passphrase-marker';
const key = Buffer.from('${der}', 'base64');
const passphrase = ${JSON.stringify(password)};
const cipher = '${cipher}';
const valid = {...pkcs8,key,passphrase};
const priv = createPrivateKey(valid);
const pub = createPublicKey(priv);
const plain = priv.export(pkcs8);
const privateValue = priv.export({format:'jwk'}).d;
const hexPassword = Buffer.from(passphrase).toString('hex');
if (!createPrivateKey({...valid, key:key.toString('hex'),encoding:'hex',passphrase:hexPassword}).equals(priv) ||
    !createPrivateKey({...valid, encoding:'base64',passphrase:Buffer.from(passphrase)}).equals(priv))
  console.log('wrong passphrase encoding');
function reject(label, fn, code = 'ERR_INVALID_ARG_VALUE') {
  try { fn(); console.log(label, 'accepted'); }
  catch (e) {
    const text = String(e) + String(e.stack) + JSON.stringify(e);
    if (e.code !== code || [marker,passphrase,privateValue,'PRIVATE KEY','${der.slice(0, 32)}'].some(s => text.includes(s)))
      console.log(label, 'unexpected diagnostic', e.code);
  }
}
const pem = '-----BEGIN ENCRYPTED PRIVATE KEY-----\n${der}\n-----END ENCRYPTED PRIVATE KEY-----\n';
for (const load of [createPrivateKey,createPublicKey]) {
  reject('missing DER password', () => load({...pkcs8,key}), 'ERR_MISSING_PASSPHRASE');
  reject('missing PEM password', () => load(pem), 'ERR_MISSING_PASSPHRASE');
  reject('wrong DER password', () => load({...valid,passphrase:marker}), 'ERR_OSSL_BAD_DECRYPT');
  reject('wrong PEM password', () => load({key:pem,passphrase:Buffer.from(marker)}), 'ERR_OSSL_BAD_DECRYPT');
  reject('plain DER password', () => load({...valid,key:plain}));
  reject('import cipher', () => load({...valid,cipher}));
  reject('inherited password', () => load(Object.assign(Object.create({passphrase}),pkcs8,{key})));
  reject('incorrect type', () => load({key:pem,type:'pkcs1',passphrase}));
  reject('incorrect label', () => load({key:pem.replaceAll('ENCRYPTED ',''),passphrase}), 'ERR_NONA_DER');
  reject('extra PEM object', () => load({key:pem+pem,passphrase}), 'ERR_NONA_DER');
}
for (const bad of [null,false,123,{},new Uint8Array(16),Buffer.alloc(1025),'é'.repeat(513)]) {
  reject('invalid import password', () => createPrivateKey({...valid,passphrase:bad}));
  reject('invalid export password', () => priv.export({...pkcs8,cipher,passphrase:bad}));
}
for (const bad of ['aes-256-gcm','aes-256-ctr','des-ede3-cbc','',marker,'toString'])
  reject('unknown cipher', () => priv.export({...pkcs8,cipher:bad,passphrase}), 'ERR_CRYPTO_UNKNOWN_CIPHER');
for (const opts of [{format:'jwk'}, {format:'pem',type:'pkcs1'}, {format:'der',type:'sec1'},
    {format:'der',type:'spki'}, {format:'raw-private',type:'pkcs8'}])
  reject('wrong export format', () => priv.export({...opts,cipher,passphrase}), 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS');
reject('public', () => pub.export({...spki,cipher,passphrase}));
reject('secret', () => createSecretKey(marker).export(Object.create({cipher,passphrase})));
reject('invalid cipher', () => priv.export({...pkcs8,cipher:{},passphrase}));
reject('bad password encoding', () => createPrivateKey({...valid,encoding:'hex',passphrase:hexPassword+'!'}));
reject('KeyObject', () => createPublicKey({key:priv,passphrase}));
reject('export parameter', () => priv.export({...pkcs8,cipher,passphrase,iterations:1}));
reject('inherited export', () => priv.export(Object.assign(Object.create({cipher,passphrase}), pkcs8)),
  'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS');
if (!createPublicKey({key:pem,passphrase}).equals(pub) || !priv.export(pkcs8).equals(plain))
  console.log('failed input mutated the key');
const ed = createPrivateKey({key:${JSON.stringify(vectors[3])},format:'jwk'});
const limits = ${JSON.stringify(limits)};
for (let i = 0; i < limits.length; i++) {
  const value = i ? 'é'.repeat(512) : '';
  const key = Buffer.from(limits[i],'base64');
  const imported = createPrivateKey({...pkcs8,key,passphrase:Buffer.from(value)});
  if (!imported.equals(ed)) throw new Error('boundary password');
  console.log(imported.export({...pkcs8,cipher,passphrase:value}).toString('base64'));
}
`,
        false,
    );
    const lines = output.trimEnd().split("\n");
    assert.equal(lines.length, limits.length);
    for (const [i, line] of lines.entries()) {
        const key = Buffer.from(line, "base64");
        const passphrase = i ? "é".repeat(512) : "";
        assert.ok(createPrivateKey({ ...pkcs8, key, passphrase }).equals(ed));
    }
});

test("crypto keys: encrypted PKCS#8 export stops on salt or IV entropy failure", () => {
    // Replace only the OS entropy adapter. Fail the first draw, then the
    // second draw of the next export, with the same key and caller Buffer.
    const { native } = runModulesOnHost(
        {
            "crypto.mjs":
                String.raw`
let draws = 0;
function randomBytes(size) {
  if (++draws === 2) return new Uint8Array(size);
  throw new Error('entropy unavailable');
}
` + isolatedCrypto,
            "main.mjs": String.raw`
import { createPrivateKey } from './crypto.mjs';
import { Buffer } from 'node:buffer';
const key = createPrivateKey({key:${JSON.stringify(vectors[3])},format:'jwk'});
const opts = {type:'pkcs8',format:'der'};
const before = key.export(opts);
const passphrase = Buffer.from('fixture-only');
for (const format of ['pem','der']) {
  try { key.export({...opts,format,cipher:'aes-256-cbc',passphrase}); }
  catch (e) { console.log(e.message, before.equals(key.export(opts)), passphrase.toString() === 'fixture-only'); }
}
`,
        },
        "main.mjs",
        { gcStress: false, oracleSource: "" },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, "entropy unavailable true true\n".repeat(2));
});

test("crypto keys: encrypted PKCS#8 validates PBES2 before derivation and rejects corrupt plaintext", () => {
    // Independently wrap a test key with Node primitives. Include the optional
    // PBKDF2 keyLength and a different salt size and iteration count from Node's exports.
    const passphrase = "fixture-only";
    const salt = Buffer.from("12345678");
    const iv = Buffer.alloc(16, 9);
    const key = pbkdf2Sync(passphrase, salt, 1234, 32, "sha256");
    function encrypt(bytes: Buffer) {
        const cipher = createCipheriv("aes-256-cbc", key, iv);
        return Buffer.concat([cipher.update(bytes), cipher.final()]);
    }
    const ciphertext = encrypt(ed.export(pkcs8));
    function tlv(tag: number, bytes: Buffer) {
        const n = bytes.length;
        const length =
            n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255];
        return Buffer.concat([Buffer.from([tag, ...length]), bytes]);
    }
    const hex = (value: string) => Buffer.from(value, "hex");
    const seq = (...items: Buffer[]) => tlv(48, Buffer.concat(items));
    const defaults = {
        pbe: hex("06092a864886f70d01050d"),
        kdf: hex("06092a864886f70d01050c"),
        salt: tlv(4, salt),
        count: hex("020204d2"),
        size: hex("020120"),
        prf: hex("300c06082a864886f70d02090500"),
        cipher: hex("060960864801650304012a"),
        iv: tlv(4, iv),
        data: tlv(4, ciphertext),
    };
    function envelope(changes: Partial<typeof defaults>) {
        const p = { ...defaults, ...changes };
        const kdf = seq(p.kdf, seq(p.salt, p.count, p.size, p.prf));
        return seq(seq(p.pbe, seq(kdf, seq(p.cipher, p.iv))), p.data);
    }
    const valid = envelope({});
    assert.ok(
        createPrivateKey({ ...pkcs8, key: valid, passphrase }).equals(ed),
    );
    const invalid = [
        { pbe: hex("06092a864886f70d010503") },
        { kdf: hex("06092a864886f70d01050d") },
        { salt: tlv(4, Buffer.alloc(7)) },
        { salt: tlv(4, Buffer.alloc(65)) },
        { salt: seq() },
        { count: hex("020100") },
        { count: hex("0201ff") },
        { count: hex("02030004d2") },
        { count: hex("02030186a1") },
        { count: hex("02047fffffff") },
        { size: hex("020118") },
        { size: hex("02020020") },
        { prf: hex("") },
        { prf: hex("300c06082a864886f70d02070500") },
        { prf: hex("300c06082a864886f70d02090400") },
        { prf: Buffer.concat([defaults.prf, hex("0500")]) },
        { cipher: hex("060960864801650304012e") },
        { iv: tlv(4, Buffer.alloc(15)) },
        { iv: tlv(3, iv) },
        { data: tlv(4, Buffer.alloc(0)) },
        { data: tlv(4, ciphertext.subarray(1)) },
        { data: tlv(4, Buffer.alloc(16400)) },
        { data: tlv(3, ciphertext) },
    ].map(envelope);
    invalid.push(
        valid.subarray(1),
        valid.subarray(0, -1),
        Buffer.concat([valid, hex("00")]),
    );
    const corrupt = [
        // The last plaintext block is all padding. Change its first byte
        // while keeping the last byte intact, then test zero and 17 as counts.
        ...[
            [32, 1],
            [47, 16],
            [47, 1],
        ].map(([index, mask]) => {
            const copy = Buffer.from(ciphertext);
            copy[index!] = copy[index!]! ^ mask!;
            return copy;
        }),
        encrypt(createPublicKey(ed).export(spki)),
        encrypt(Buffer.concat([ed.export(pkcs8), hex("00")])),
        encrypt(valid),
    ].map((data) => envelope({ data: tlv(4, data) }));
    const b64 = (b: Buffer) => b.toString("base64");
    const output = run(
        String.raw`
const passphrase = '${passphrase}';
function load(text) {
  return createPrivateKey({...pkcs8, key:Buffer.from(text,'base64'), passphrase});
}
const good = load('${b64(valid)}');
if (!good.equals(createPrivateKey({key:${JSON.stringify(vectors[3])},format:'jwk'}))) console.log('wrong key');
function check(inputs, code) {
  let message;
  for (let i = 0; i < inputs.length; i++) {
    try { load(inputs[i]); console.log(code, i, 'accepted'); }
    catch (error) {
      if (message === undefined) message = error.message;
      if (error.code !== code || message !== error.message || message.includes(passphrase) ||
          message.includes('${vectors[3].d}') || message.includes(inputs[i].slice(0,24)))
        console.log(code, i, 'unexpected diagnostic', error.code);
    }
  }
}
check(${JSON.stringify(invalid.map(b64))}, 'ERR_NONA_DER');
check(${JSON.stringify(corrupt.map(b64))}, 'ERR_OSSL_BAD_DECRYPT');
`,
        false,
    );
    assert.equal(output, "");
});

test("crypto keys: certificate SPKI, offset views, string encodings and optional SEC1 public point", () => {
    const pairs = ["rsa", "ec"].map((name) => [
        tls(name + "-key"),
        tls(name + "-cert"),
    ]);
    const scalar = Buffer.from(
        ec.export({ format: "jwk" }).d!,
        "base64url",
    ).toString("hex");
    const noPoint = "30250201010420" + scalar;
    const sec1 = "3031" + noPoint.slice(4) + "a00a06082a8648ce3d030107";
    const nested =
        "3041020100301306072a8648ce3d020106082a8648ce3d0301070427" + noPoint;
    const repeated =
        "304d020100301306072a8648ce3d020106082a8648ce3d0301070433" + sec1;
    const stdout = run(String.raw`
for (const [key, cert] of ${JSON.stringify(pairs)}) {
  const priv = createPrivateKey({key: Buffer.from(key), format: 'pem'});
  const pub = createPublicKey(priv);
  const der = priv.export(pkcs8);
  const fromHex = createPrivateKey({...pkcs8, key:der.toString('hex'), encoding:'hex'});
  const fromB64 = createPublicKey({...pkcs8, key:der.toString('base64'), encoding:'base64'});
  const fromCert = createPublicKey(cert.trim().replace(/\r?\n/g,'\r\n'));
  const raw = Buffer.from(cert);
  const data = new Uint8Array(raw.length + 12).fill(0x21);
  data.set(raw, 4);
  const view = createPublicKey({key:Buffer.from(data.buffer,4,raw.length)});
  data.fill(0);
  der.fill(0);
  const out = view.export(spki);
  out.fill(0);
  console.log(priv.equals(fromHex), pub.equals(fromB64), pub.equals(fromCert), pub.equals(view),
    fromHex.export(pkcs8).equals(priv.export(pkcs8)), view.export(spki).equals(pub.export(spki)));
}
const ec = createPublicKey(${JSON.stringify(tls("ec-cert"))});
for (const [type,hex] of [['sec1','${sec1}'], ['pkcs8','${nested}'], ['pkcs8','${repeated}']]) {
  const key = createPrivateKey({key:Buffer.from(hex,'hex'),format:'der',type});
  console.log(ec.equals(createPublicKey(key)));
}
const der = Buffer.from('${ed.export(pkcs8).toString("base64")}', 'base64');
const padded = new Uint8Array(der.length+16).fill(77);
padded.set(der,8);
const key = createPrivateKey({...pkcs8, key:new Uint32Array(padded.buffer,8,der.length/4)});
const pem = new TextEncoder().encode(key.export({type:'pkcs8',format:'pem'}));
const direct = createPrivateKey(pem.buffer);
padded.fill(0);
pem.fill(0);
const fromJwk = createPrivateKey({key:${JSON.stringify(vectors[3])},format:'jwk'});
console.log(direct.equals(key), key.export(pkcs8).equals(der), fromJwk.export(pkcs8).equals(der),
  key.export({format:'jwk'}).d === fromJwk.export({format:'jwk'}).d);
`);
    assert.ok(!stdout.includes("false"));
});

test("crypto keys: encoding and type options respect key kind and algorithm like Node", () => {
    const output = run(String.raw`
function outcome(fn) {
  try { fn(); return 'accepted'; }
  catch (err) { return err.name + ':' + err.code; }
}
for (const pem of ${JSON.stringify([rsa, ec, ed].map((key) => key.export({ type: "pkcs8", format: "pem" })))}) {
  const priv = createPrivateKey(pem);
  const pub = createPublicKey(priv);
  for (const format of ['pem','der']) {
    for (const type of [undefined, 'spki', 'pkcs8', 'sec1', 'pkcs1', 'unknown']) {
      console.log(outcome(() => priv.export({type,format})), outcome(() => pub.export({type,format})));
    }
  }
  for (const opts of [{format:'der'}, {format:'der',type:'pkcs7'}, {format:'PEM'}, {type:'unknown'}])
    console.log(outcome(() => createPrivateKey({...opts,key:pem})), outcome(() => createPublicKey({...opts,key:pem})));
  console.log(outcome(() => createPrivateKey({...spki, key:pub.export(spki)})));
}
`);
    assert.ok(output.includes("ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS"));
});

test("crypto keys: PEM and DER types must match both the export method and the receiver", () => {
    // Exercise borrowed methods only in Nona. The ordinary exports above use Node.
    const stdout = run(
        String.raw`
const priv = createPrivateKey(${JSON.stringify(tls("ec-key"))});
const pub = createPublicKey(priv);
function reject(method, receiver, options) {
  try {
    method.call(receiver, options);
  } catch (error) {
    if (error.code === 'ERR_INVALID_ARG_VALUE') return;
    throw error;
  }
  throw new Error('incompatible export accepted: ' + options.type);
}
for (const format of ['der', 'pem']) {
  for (const type of ['pkcs8', 'sec1']) {
    reject(pub.export, priv, {format, type});
    reject(priv.export, pub, {format, type});
  }
  reject(priv.export, pub, {format, type:'spki'});
  reject(pub.export, priv, {format, type:'spki'});
  reject(pub.export, priv, {format, type:'pkcs8', cipher:'aes-256-cbc'});
}
let reads = 0;
reject(pub.export, priv, {format:'der', get type() { reads++; return 'pkcs8'; }});
if (reads !== 1) throw new Error('export type read multiple times');
if (!pub.export.call(pub, spki).equals(pub.export(spki)) ||
    !priv.export.call(priv, pkcs8).equals(priv.export(pkcs8)))
  throw new Error('valid export changed');
`,
        false,
    );
    assert.equal(stdout, "");
});

test("crypto keys: rejected PEM clears decoded bytes before returning an error", () => {
    // Install the probe before crypto captures its conversion operations.
    const { native } = runModulesOnHost(
        {
            "probe.mjs": String.raw`
import { Buffer } from 'node:buffer';
const from = Buffer.from;
let decoded;
export function takeDecoded() {
  const bytes = decoded;
  decoded = undefined;
  return bytes;
}
Buffer.from = function (...args) {
  const bytes = from(...args);
  if (args[1] === 'base64') decoded = bytes;
  return bytes;
};
`,
            "main.mjs": String.raw`
import { takeDecoded } from './probe.mjs';
import { createPrivateKey } from 'node:crypto';
for (const [label, body] of [['PRIVATE KEY', 'AQID!'], ['UNKNOWN', 'AQID'], ['PUBLIC KEY', 'AQID']]) {
  try {
    createPrivateKey('-----BEGIN ' + label + '-----\n' + body + '\n-----END ' + label + '-----');
    console.log('accepted');
  } catch (error) {
    const decoded = takeDecoded();
    console.log(error.code, decoded.length, decoded.every(byte => byte === 0));
  }
}
`,
        },
        "main.mjs",
        { gcStress: false, oracleSource: "" },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(native.stdout, "ERR_NONA_DER 3 true\n".repeat(3));
});

test("crypto keys: reject malformed containers, inconsistent components and unsupported options without leaking inputs", () => {
    const cert = new X509Certificate(tls("ec-cert")).raw;
    const ecSpki = createPublicKey(ec).export(spki);
    const at = cert.indexOf(ecSpki);
    assert.ok(at > 0);
    const stdout = run(
        String.raw`
const marker = 'key-material-marker';
function reject(label, fn, code = 'ERR_NONA_DER') {
  try { fn(); console.log(label, 'accepted'); }
  catch (error) {
    if (error.code !== code || error.message.includes(marker) || error.message.includes('PRIVATE KEY'))
      console.log(label, 'unexpected diagnostic', error.code);
  }
}
function bad(label, type, key) {
  const opts = {key, format:'der', type};
  reject(label + ' public', () => createPublicKey(opts));
  if (type !== 'spki') reject(label + ' private', () => createPrivateKey(opts));
}
function changed(bytes, index, value) {
  const copy = Buffer.from(bytes);
  copy[index] = value;
  return copy;
}
function pem(label, bytes) {
  return '-----BEGIN ' + label + '-----\n' + bytes.toString('base64') + '\n-----END ' + label + '-----\n';
}
const hex = text => Buffer.from(text, 'hex');
const rsa = hex('${rsa.export({ format: "der", type: "pkcs1" }).toString("hex")}');
const rsaPub = hex('${createPublicKey(rsa).export({ format: "der", type: "pkcs1" }).toString("hex")}');
const rsaSpki = hex('${createPublicKey(rsa).export(spki).toString("hex")}');
const ec = hex('${ec.export({ format: "der", type: "sec1" }).toString("hex")}');
const point = hex('${ecSpki.toString("hex")}');
const seed = hex('${ed.export(pkcs8).toString("hex")}');
const ed = hex('${createPublicKey(ed).export(spki).toString("hex")}');
const cert = hex('${cert.toString("hex")}');
for (const [type, key] of [['pkcs8',seed], ['spki',point], ['sec1',ec], ['pkcs1',rsa]]) {
  bad(type+' truncated', type, key.subarray(0,key.length-1));
  bad(type+' trailing', type, Buffer.concat([key,hex('00')]));
  bad(type+' wrong tag', type, changed(key,0,0x31));
  for (const other of ['pkcs1','pkcs8','spki','sec1'])
    if (type !== other) bad(type+' as '+other, other, key);
}
bad('empty', 'spki', hex(''));
bad('nonminimal length', 'spki', Buffer.concat([hex('30812a'),ed.subarray(2)]));
bad('indefinite length', 'pkcs8', changed(seed,1,128));
bad('extra field', 'spki', Buffer.concat([changed(ed,1,44),hex('0500')]));
bad('PKCS8 version', 'pkcs8', changed(seed,4,1));
bad('Ed25519 nested tag', 'pkcs8', changed(seed,14,3));
bad('Ed25519 nested tail', 'pkcs8', changed(seed,15,31));
bad('Ed25519 unexpected parameters', 'spki',
    Buffer.concat([hex('302c300706032b65700500'),ed.subarray(9)]));
bad('nonminimal OID', 'spki', Buffer.concat([hex('302b300606042b806570'),ed.subarray(9)]));
bad('unsupported algorithm', 'spki', changed(ed,8,0x6e));
bad('unused bits', 'spki', changed(ed,11,1));
bad('invalid Ed25519 point', 'spki', Buffer.concat([ed.subarray(0,12),Buffer.alloc(32)]));
bad('short Ed25519 point', 'spki', Buffer.concat([hex('3029300506032b6570032000'),ed.subarray(13)]));
bad('RSA parameters', 'spki', changed(rsaSpki,17,4));
bad('RSA negative modulus', 'pkcs1', changed(rsaPub,8,0x80));
bad('RSA redundant sign', 'pkcs1', changed(rsaPub,9,0x7f));
bad('RSA nonminimal exponent', 'pkcs1', changed(rsaPub,rsaPub.length-3,0));
bad('RSA zero exponent', 'pkcs1', Buffer.concat([hex('30820108'),rsaPub.subarray(4,-5),hex('020100')]));
bad('RSA wrong CRT', 'pkcs1', changed(rsa,rsa.length-1,rsa[rsa.length-1]^1));
bad('RSA multiprime', 'pkcs1', changed(rsa,6,1));
reject('public PKCS1 as private', () => createPrivateKey({key:rsaPub,type:'pkcs1',format:'der'}));
bad('unknown curve', 'spki', changed(point,22,8));
bad('EC point prefix', 'spki', changed(point,26,2));
bad('off curve', 'spki', changed(point,90,point[90]^1));
bad('SEC1 wrong version', 'sec1', changed(ec,4,0));
bad('SEC1 point inconsistent', 'sec1', changed(ec,38,ec[38]^1));
bad('SEC1 wrong curve', 'sec1', changed(ec,50,8));
bad('SEC1 missing parameters', 'sec1', Buffer.concat([hex('3025'),ec.subarray(2,39)]));
bad('SEC1 bad optional field', 'sec1', changed(ec,51,0xa0));
bad('SEC1 public unused bits', 'sec1', changed(ec,55,1));
bad('SEC1 scalar length', 'sec1', Buffer.concat([hex('3030020101041f'),ec.subarray(8,51)]));
bad('SEC1 zero scalar', 'sec1', Buffer.concat([hex('30310201010420'),Buffer.alloc(32),ec.subarray(39,51)]));
bad('mismatched PKCS8 and SEC1 curves', 'pkcs8',
    Buffer.concat([hex('304a020100301006072a8648ce3d020106052b8104002204333031'),ec.subarray(2,51)]));
const text = pem('PRIVATE KEY', seed);
for (const key of [text, pem('RSA PRIVATE KEY',rsa), pem('EC PRIVATE KEY',ec)])
  reject('private input marked public', () => createPublicKey(key.replaceAll('PRIVATE','PUBLIC')));
for (const key of [pem('CERTIFICATE',cert),pem('PUBLIC KEY',ed),pem('RSA PUBLIC KEY',rsaPub)])
  reject('public input as private', () => createPrivateKey(key));
for (const key of [text + marker, marker + text, text + text, text.replace('BEGIN','END'),
    Buffer.concat([hex('a0'),Buffer.from(text)]), pem('PUBLIC KEY',ed).replace('=',''),
    text.replace('END PRIVATE','END RSA PRIVATE'), text.replace('MC4', '!MC4'),
    text.replaceAll('PRIVATE KEY','ENCRYPTED PRIVATE KEY'), pem('RSA PRIVATE KEY',rsaPub),
    pem('PUBLIC KEY',seed), pem('CERTIFICATE',point), pem('PRIVATE KEY',ed),
    pem('CERTIFICATE',changed(cert,${at + 26},0)), pem('CERTIFICATE',Buffer.concat([cert,hex('00')]))])
  reject('invalid PEM', () => createPublicKey(key));
const inspected = new X509Certificate(Buffer.concat([cert,hex('00')]));
if (!inspected.raw.equals(cert)) console.log('certificate inspection changed');
const priv = createPrivateKey(text);
const pub = createPublicKey(priv);
for (const opt of [{passphrase:marker}, {cipher:'aes-256-cbc'}]) {
  reject('encrypted import', () => createPrivateKey({key:text,...opt}), 'ERR_INVALID_ARG_VALUE');
  reject('encrypted export', () => priv.export({...pkcs8,...opt}), 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS');
  reject('inherited encryption', () => priv.export(Object.assign(Object.create(opt),pkcs8)), 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS');
  reject('public option', () => pub.export({...spki,...opt}), 'ERR_INVALID_ARG_VALUE');
}
for (const options of [{format:'raw-private'}, {encoding:marker}, {unknown:marker}, {[Symbol()]:true}])
  reject('unsupported option', () => createPrivateKey({key:text,...options}), 'ERR_INVALID_ARG_VALUE');
for (const encoding of ['hex','base64'])
  reject('bad encoded string', () => createPrivateKey({...pkcs8,key:seed.toString(encoding)+'!',encoding}));
Object.defineProperty(pub,'type',{value:'private'});
reject('shadowed key type', () => priv.export.call(pub,pkcs8), 'ERR_INVALID_ARG_VALUE');
`,
        false,
    );
    assert.equal(stdout, "");
});
