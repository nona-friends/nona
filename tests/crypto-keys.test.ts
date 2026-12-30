import { test } from "node:test";
import assert from "node:assert/strict";
import { guardCryptoWords, isolatedCrypto } from "./fixtures/crypto-keys.js";
import { runModulesOnHost } from "./helpers/host.js";

function agree(
    body: string,
    extra: Record<string, string> = {},
    gcStress = false,
) {
    const source =
        String.raw`
import crypto, { KeyObject, createSecretKey, generateKey, generateKeySync } from 'node:crypto';
import { Buffer } from 'node:buffer';
function errorOf(fn) {
  try { fn(); return 'accepted'; }
  catch (e) { return e.name + ':' + e.code; }
}
` + body;
    const result = runModulesOnHost(
        { "main.mjs": source, ...extra },
        "main.mjs",
        { gcStress },
    );
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.error, undefined);
    assert.equal(
        result.native.status,
        0,
        result.native.stdout + result.native.stderr,
    );
    assert.equal(result.native.stdout, result.oracle);
}

test("crypto keys: named, default and CommonJS aliases share secret keys", () => {
    agree(
        String.raw`
import * as bare from 'crypto';
import required from './require.cjs';
for (const api of [crypto, bare, ...required]) {
  console.log(api.KeyObject === KeyObject, api.createSecretKey === createSecretKey,
    api.generateKey === generateKey, api.generateKeySync === generateKeySync);
}
const key = required[0].createSecretKey('node');
console.log(key instanceof KeyObject, key.constructor.name, Object.prototype.toString.call(key),
  key.type, key.symmetricKeySize, key.asymmetricKeyType, key.asymmetricKeyDetails,
  key.equals(bare.createSecretKey('node')), key.equals(key));
`,
        {
            "require.cjs":
                "module.exports = [require('crypto'), require('node:crypto')];",
        },
        true,
    );
});

test("crypto keys: input bounds, empty keys and independent Buffer and oct JWK exports", () => {
    agree(String.raw`
const storage = new Uint8Array([1, 2, 0xfb, 0xff, 0x00, 0x61, 3, 4]);
const ab = storage.buffer;
const shared = new SharedArrayBuffer(4);
new Uint8Array(shared).set(storage.subarray(2, 6));
const inputs = [ab, storage, new DataView(ab, 2, 4), new Uint16Array(ab, 2, 2),
  Buffer.from(ab, 2, 4), storage.subarray(2, 6), new DataView(ab, 2, 0),
  shared, new ArrayBuffer(0), Buffer.alloc(0), ''];
const keys = inputs.map(input => createSecretKey(input));
storage.fill(0);
new Uint8Array(shared).fill(0);
const expected = createSecretKey('fbff0061', 'hex');
for (const key of keys) {
  const buffer = key.export();
  const jwk = key.export({format: 'jwk'});
  console.log(key.type, key.symmetricKeySize, key.equals(expected), key.equals(keys[0]),
    key.equals(createSecretKey('')), Buffer.isBuffer(buffer), buffer.toString('hex'),
    jwk.kty, jwk.k, createSecretKey(jwk.k, 'base64url').equals(key));
  buffer.fill(7);
  jwk.k = 'changed';
  console.log(key.export({format: 'buffer'}).toString('hex'), key.export({format: 'jwk'}).k);
}
for (const [text, encoding] of [['', 'utf8'], ['h\u00e9'], ['h\u00e9', 'latin1'],
  ['h\u00e9', 'utf16le'], ['hello', 'buffer'], ['+/8AYQ==', 'base64'], ['-_8AYQ', 'BASE64URL']]) {
  const key = createSecretKey(text, encoding);
  console.log(key.export({}).toString('hex'), key.equals(expected));
}
console.log(expected.equals(createSecretKey('fbff0062', 'hex')),
  expected.equals(createSecretKey('fbff00', 'hex')));
`);
});

test("crypto keys: secret imports use intrinsic view bounds despite shadowed properties", () => {
    agree(String.raw`
const bytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
const slice = bytes.subarray(2, 4);
Object.defineProperty(slice, 'byteOffset', {value: 0});
console.log(createSecretKey(slice).export().toString('hex'));
for (const view of [new Uint16Array(bytes.buffer, 2, 1), Buffer.from(bytes.buffer, 2, 2),
                    new DataView(bytes.buffer, 2, 2)]) {
  for (const name of ['buffer', 'byteOffset', 'byteLength'])
    Object.defineProperty(view, name, { get() { throw new Error('read ' + name); } });
  console.log(createSecretKey(view).export().toString('hex'));
}
`);
});

test("crypto keys: published symmetric vectors round-trip as Buffer and oct JWK", () => {
    // Use the same published key bytes as tls-crypto.test.ts.
    const gcmKey = "feffe9928665731c6d6a8f9467308308";
    const vectors = [
        ["GCM AES-128", gcmKey],
        ["GCM AES-256", gcmKey + gcmKey],
        [
            "RFC 8439 ChaCha20-Poly1305",
            "808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f",
        ],
        ["RFC 5869 HKDF IKM", "0b".repeat(22)],
    ];
    agree(String.raw`
for (const [name, hex] of ${JSON.stringify(vectors)}) {
  const key = createSecretKey(Buffer.from(hex, 'hex'));
  const buffer = key.export({format: 'buffer'});
  const jwk = key.export({format: 'jwk'});
  const fromBuffer = createSecretKey(buffer);
  const fromJwk = createSecretKey(jwk.k, 'base64url');
  console.log(name, key.type, key.symmetricKeySize, Buffer.isBuffer(buffer),
    buffer.toString('hex'), jwk.kty, jwk.k);
  console.log(fromBuffer.equals(key), fromBuffer.export({format: 'jwk'}).k,
    fromJwk.equals(key), fromJwk.export().toString('hex'));
}
`);
});

test("crypto keys: factory, receiver, argument and export option checks", () => {
    agree(String.raw`
const key = createSecretKey('abc');
console.log(errorOf(() => new KeyObject()), errorOf(() => new KeyObject('secret')), errorOf(() => new key.constructor()),
  errorOf(() => createSecretKey('abc', 'invalid')), errorOf(() => createSecretKey(key)));
const type = Object.getOwnPropertyDescriptor(KeyObject.prototype, 'type').get;
const size = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(key), 'symmetricKeySize').get;
let reads = 0;
const fake = { type: 'secret', get export() { reads++; return () => Buffer.from('abc'); } };
for (const value of [null, undefined, 0, true, [], fake, Object.create(ArrayBuffer.prototype), Object.create(KeyObject.prototype),
  Object.create(Object.getPrototypeOf(key)), Object.create(key)]) {
  console.log(errorOf(() => createSecretKey(value)), errorOf(() => key.equals(value)),
    errorOf(() => key.equals.call(value, key)), errorOf(() => key.export.call(value)),
    errorOf(() => type.call(value)), errorOf(() => size.call(value)),
    errorOf(() => crypto.createHmac('sha256', value)),
    errorOf(() => crypto.hkdfSync('sha256', value, '', '', 1)));
}
console.log(reads);
for (const op of [() => createSecretKey('key-material-marker', 'invalid'),
  () => key.equals({key: 'key-material-marker'}),
  () => crypto.hkdfSync('sha256', {key: 'key-material-marker'}, '', '', 1)]) {
  try { op(); } catch (err) { console.log(err.code, err.message.includes('key-material-marker')); }
}
for (const options of [null, [], false, 'jwk', {format: 'pem'}, {format: 'der'},
  {format: 'JWK'}, {format: null}, {format: ''}, {format: 42}])
  console.log(errorOf(() => key.export(options)));
`);
});

test("crypto keys: AES and HMAC bit lengths and asynchronous generation", () => {
    agree(String.raw`
for (const [type, lengths] of [['aes', [128, 192, 256]], ['hmac', [8, 9, 15, 16, 255, 512]]]) {
  for (const length of lengths) {
    const key = generateKeySync(type, {length});
    console.log(type, length, key instanceof KeyObject, key.type, key.symmetricKeySize,
      key.export().length, createSecretKey(key.export()).equals(key));
  }
}
const first = generateKeySync('aes', {length: 256});
console.log(first.equals(generateKeySync('aes', {length: 256})));
for (const type of ['hmac', 'aes']) {
  for (const options of [undefined, null, [], true, 'bad', {}, {length: '128'}, {length: null},
    {length: 7}, {length: 8.5}, {length: NaN}, {length: Infinity}, {length: 2147483648}]) {
    console.log(errorOf(() => generateKeySync(type, options)),
      errorOf(() => generateKey(type, options, () => console.log('unexpected callback'))));
  }
}
for (const type of [undefined, null, 1, {}, 'AES', 'rsa', 'HMAC'])
  console.log(errorOf(() => generateKeySync(type, {length: 128})));
for (const cb of [undefined, null, 0, {}])
  console.log(errorOf(() => generateKey('aes', {length: 128}, cb)),
    errorOf(() => generateKey('hmac', {length: 1}, cb)));
const options = {length: 192};
const result = generateKey('aes', options, (err, key) => {
  console.log('aes', err, key instanceof KeyObject, key.type, key.symmetricKeySize);
  generateKey('hmac', {length: 17}, (error, next) => {
    console.log('hmac', error, next.type, next.symmetricKeySize, next.equals(createSecretKey(next.export())));
  });
  console.log('after hmac call');
});
options.length = 128;
queueMicrotask(() => console.log('microtask'));
console.log('return', result);
`);
});

test("crypto keys: reject unsupported options and report entropy errors once", () => {
    // Simulate short reads for AES-128 and the smallest HMAC key. Throw for
    // larger requests so the maximum HMAC bit count needs no large allocation.
    const { native } = runModulesOnHost(
        {
            "crypto.mjs":
                String.raw`
function randomBytes(size) {
  if (size === 16 || size === 1) return new Uint8Array(size - 1);
  throw new Error('entropy ' + size);
}
` + isolatedCrypto,
            "main.mjs": String.raw`
import { createSecretKey, generateKey, generateKeySync, hkdfSync } from './crypto.mjs';
const key = createSecretKey('key-material-marker');
const fake = { get constructor() { throw new Error('key-material-marker'); } };
try { hkdfSync('sha256', fake, '', '', 16); }
catch (error) { console.log(error.code, error.message.includes('key-material-marker')); }
for (const operation of [
  () => key.export({format: 'jwk', cipher: 'aes', passphrase: 'key-material-marker'}),
  () => key.export(Object.defineProperty({}, 'passphrase', {value: 'key-material-marker'})),
  () => generateKeySync('aes', {length: 128, type: 'private'}),
  () => generateKey('hmac', {length: 64, format: 'pem'}, () => console.log('unexpected callback')),
]) {
  try { operation(); }
  catch (error) { console.log(error.code, error.message.includes('key-material-marker')); }
}
try { generateKeySync('aes', {length: 256}); } catch (error) { console.log(error.message); }
generateKey('hmac', {length: 2147483647}, (error, key) => console.log(error.message, key));
for (const [type, length] of [['aes', 128], ['hmac', 8]]) {
  try { generateKeySync(type, {length}); } catch (error) { console.log(type, error.message); }
  generateKey(type, {length}, function (error, key) {
    console.log(type, error?.message, arguments.length, key === undefined);
  });
}
console.log('returned');
`,
        },
        "main.mjs",
        { gcStress: false, oracleSource: "" },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(
        native.stdout,
        "ERR_INVALID_ARG_TYPE false\n" +
            "ERR_INVALID_ARG_VALUE false\n".repeat(4) +
            "entropy 32\naes Cannot obtain OS entropy\nhmac Cannot obtain OS entropy\n" +
            "returned\nentropy 268435455 undefined\n" +
            "aes Cannot obtain OS entropy 1 true\nhmac Cannot obtain OS entropy 1 true\n",
    );
});

test("crypto keys: private HMAC state and genuine secret keys in HMAC and HKDF", () => {
    agree(String.raw`
import { inspect } from 'node:util';
const key = createSecretKey('key-material-marker');
const mac = crypto.createHmac('sha256', key).update('message');
console.log(JSON.stringify(key), JSON.stringify(mac), Reflect.ownKeys(key).length);
for (const object of [key, mac]) {
  const text = inspect(object, {showHidden: true, depth: 8});
  console.log(text.includes('key-material-marker'), text.includes('_outer'), text.includes('_inner'),
    text.includes('Uint8Array'), text.includes('<Buffer'));
}
console.log(mac.digest('hex'), mac.digest('hex'), errorOf(() => mac.update('late')));
for (const encoding of ['hex', 'buffer', null]) {
  console.log(crypto.createHmac('sha256', '6162', {encoding}).update('abc').digest('hex'));
}
console.log(errorOf(() => crypto.createHmac('sha256', 'abc', {encoding: false})));
let calls = 0;
key.export = () => { calls++; throw new Error('unexpected export'); };
console.log(key.equals(createSecretKey('key-material-marker')));
for (const secret of [key, createSecretKey(''), createSecretKey('x'.repeat(150))]) {
  console.log(crypto.createHmac('sha256', secret).update('abc').digest('hex'));
  console.log(Buffer.from(crypto.hkdfSync('sha256', secret, 'salt', 'info', 33)).toString('hex'));
}
for (const args of [['ikm', key, 'info'], ['ikm', 'salt', key]]) {
  console.log(errorOf(() => crypto.hkdfSync('sha256', ...args, 1)),
    errorOf(() => crypto.hkdf('sha256', ...args, 1, () => console.log('unexpected callback'))));
}
console.log(errorOf(() => crypto.createHmac('sha256', 'x').update(key)),
  errorOf(() => crypto.createHash('sha256').update(key)),
  errorOf(() => crypto.timingSafeEqual(key, key)));
// Instrumenting public methods must not observe HMAC pads or HKDF input bytes.
for (const instance of [mac, crypto.createHash('sha256')]) {
  const proto = Object.getPrototypeOf(instance);
  const update = proto.update;
  proto.update = function (...args) { calls++; return update.apply(this, args); };
}
console.log(crypto.createHmac('sha256', key).digest('hex'));
crypto.hkdf('sha256', key, '', '', 12, (error, bytes) => {
  console.log('hkdf', error, Buffer.from(bytes).toString('hex'), calls);
});
console.log('sync', calls);
`);
});

test("crypto keys: byte and word instrumentation cannot retain secrets through HMAC or HKDF", () => {
    agree(String.raw`
// Exercise direct padding, hashing an oversized key and HKDF extraction.
const inputs = [Buffer.alloc(23, 42), Buffer.alloc(150, 71)];
const keys = inputs.map(bytes => createSecretKey(bytes));
${guardCryptoWords}
guardMethods(Array, ['fill', 'forEach', 'slice']);
const retained = [];
const set = Uint8Array.prototype.set;
Uint8Array.prototype.set = function (source, offset) {
  retained.push(source);
  return set.call(this, source, offset);
};
const macs = [];
for (const digest of ['md5', 'sha1', 'sha256', 'sha384', 'sha512'])
  for (const key of keys) macs.push(crypto.createHmac(digest, key).digest('hex'));
const sync = crypto.hkdfSync('sha256', keys[0], '', '', 33);
crypto.hkdf('sha256', keys[1], '', '', 33, (err, asyncBytes) => {
  Uint8Array.prototype.set = set;
  for (const undo of restoreWords) undo();
  if (err) throw err;
  for (const bytes of retained) bytes.fill(0);
  console.log(retained.length === 0, keys.every((key,i) => key.export().equals(inputs[i])));
  console.log(macs.join(), Buffer.from(sync).toString('hex'), Buffer.from(asyncBytes).toString('hex'));
});
`);
});

test("crypto keys: callback HKDF snapshots mutable byte ranges before returning", () => {
    agree(String.raw`
const key = createSecretKey('secret');
const bytes = new Uint8Array([99, 99, 1, 2, 3, 4, 5, 6, 7, 99]);
const salt = new Uint16Array(bytes.buffer, 2, 2);
const info = new DataView(bytes.buffer, 6, 3);
crypto.hkdf('sha256', key, salt, info, 33, (error, result) => {
  console.log('secret', error, Buffer.from(result).toString('hex'));
  const input = Buffer.from([99, 1, 2, 3, 99]);
  const context = new Uint8Array([4, 5, 6]);
  crypto.hkdf('sha256', input.subarray(1, 4), '', context.buffer, 16, (err, raw) => {
    console.log('raw', err, Buffer.from(raw).toString('hex'));
  });
  input.fill(0);
  context.fill(0);
});
bytes.fill(0);
Promise.resolve().then(() => console.log('promise'));
queueMicrotask(() => console.log('microtask'));
console.log('returned');
`);
});

test("crypto keys: zero-length HKDF fails at derivation in both APIs", () => {
    agree(String.raw`
const key = createSecretKey('secret');
try {
  crypto.hkdfSync('sha256', key, '', '', 0);
  console.log('accepted');
} catch (error) {
  console.log('sync', error.name, error.code, error.message);
}
console.log('invalid callback', errorOf(() => crypto.hkdf('sha256', key, '', '', 0, null)));
crypto.hkdf('sha256', key, '', '', 0, function (error, result) {
  console.log('async', arguments.length, error?.name, error?.code, error?.message, result);
});
Promise.resolve().then(() => console.log('promise'));
queueMicrotask(() => console.log('microtask'));
console.log('returned');
`);
});
