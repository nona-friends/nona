import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";
import { vectors } from "./fixtures/crypto-keys.js";

function run(body: string, oracle = true) {
    const source =
        String.raw`
import crypto, { createPrivateKey, createPublicKey, createSecretKey, KeyObject } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { inspect } from 'node:util';
const vectors = ${JSON.stringify(vectors)};
const jwk = key => ({ key, format: 'jwk' });
const dump = key => key.export({format: 'jwk'});
function errorOf(f) {
  try { f(); return 'accepted'; }
  catch (e) { return e.name + ':' + e.code; }
}
` + body;
    const result = runModulesOnHost(
        {
            "main.mjs": source,
            "require.cjs":
                "module.exports = [require('node:crypto'), require('crypto')];",
        },
        "main.mjs",
        // Like TLS, avoid collecting on every field operation.
        { gcStress: false, oracleSource: oracle ? undefined : "" },
    );
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.error, undefined);
    assert.equal(
        result.native.status,
        0,
        result.native.stdout + result.native.stderr,
    );
    if (oracle) assert.equal(result.native.stdout, result.oracle);
    return result.native.stdout;
}

test("crypto JWK: RFC keys round-trip, derive and compare like Node", () => {
    run(String.raw`
import * as bare from 'crypto';
import required from './require.cjs';
for (const api of [crypto, bare, ...required])
  console.log(api.createPrivateKey === createPrivateKey, api.createPublicKey === createPublicKey);
const secret = createSecretKey('fixture');
let previous = secret;
for (const fixture of vectors) {
  const input = {...fixture};
  const priv = required[0].createPrivateKey(jwk(input));
  const pub = bare.createPublicKey(priv);
  const direct = createPublicKey(jwk(input));
  for (const field of Object.keys(input)) input[field] = 'changed';
  for (const key of [priv, pub]) {
    const out = dump(key);
    const info = key.asymmetricKeyDetails;
    console.log(key instanceof KeyObject, key.constructor.name, Object.prototype.toString.call(key),
      key.type, key.asymmetricKeyType, key.symmetricKeySize, Object.keys(info).join(),
      info.namedCurve, info.modulusLength, typeof info.publicExponent, String(info.publicExponent));
    console.log(Object.keys(out).join(), Object.keys(out).every(k => out[k] === fixture[k]),
      key.equals(secret), secret.equals(key), key.equals(previous), key.equals(key));
    console.log(Reflect.ownKeys(key).length, JSON.stringify(key),
      inspect(key, {showHidden:true, depth:8}).includes(fixture.d));
    const copy = key.type === 'private' ? createPrivateKey(jwk(out)) : createPublicKey(jwk(out));
    const snapshot = JSON.stringify(out);
    for (const k of Object.keys(out)) out[k] = 'changed';
    info.namedCurve = 'changed';
    info.modulusLength = 0;
    console.log(key.equals(copy), JSON.stringify(dump(key)) === snapshot,
      key.asymmetricKeyDetails.namedCurve, key.asymmetricKeyDetails.modulusLength,
      key.asymmetricKeyDetails === info);
  }
  console.log(priv.equals(pub), pub.equals(priv), pub.equals(direct), pub.equals(createPublicKey({key: priv})));
  const exported = priv.export;
  priv.export = () => { throw new Error('unexpected export'); };
  const derived = createPublicKey(priv);
  console.log(pub.equals(derived), priv.equals(priv), Object.keys(exported.call(derived, {format:'jwk'})).join(),
    ['d','p','q','dp','dq','qi'].some(k => k in dump(derived)));
  previous = pub;
}
const rsa = vectors[0];
const pub = createPublicKey(jwk({kty: 'RSA', n: rsa.n, e: rsa.e}));
console.log(pub.equals(createPublicKey(jwk({kty: 'RSA', n: rsa.n, e: 'Aw'}))));
// SEC 2 section 2.4.2, generator point. The leading 31 zero bytes are
// required for EC d, unlike the minimal unsigned integers in an RSA JWK.
const b64 = hex => Buffer.from(hex, 'hex').toString('base64url');
const unit = createPrivateKey(jwk({
  kty: 'EC', crv: 'P-256', alg: 'ES256',
  d: b64('00'.repeat(31) + '01'),
  x: b64('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  y: b64('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')
}));
const other = createPrivateKey(jwk(vectors[1]));
console.log(dump(unit).d === b64('00'.repeat(31) + '01'), unit.equals(other),
  createPublicKey(unit).equals(createPublicKey(other)));
`);
});

test("crypto keys: deep comparisons check key material and enumerable properties", () => {
    run(String.raw`
import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert';
const marker = 'key-material-marker';
function compare(a, b) {
  console.log(isDeepStrictEqual(a, b));
  for (const check of [assert.deepEqual, assert.deepStrictEqual, assert.notDeepEqual, assert.notDeepStrictEqual]) {
    try { check(a, b); console.log('accepted'); }
    catch (error) {
      console.log(error.code, error.message.includes(marker), error.message.includes(vectors[3].d));
    }
  }
}
const priv = createPrivateKey(jwk(vectors[3]));
const pub = createPublicKey(priv);
const other = crypto.generateKeyPairSync('ed25519');
const secret = createSecretKey(marker);
const copy = createSecretKey(marker);
const isView = ArrayBuffer.isView;
let observedBytes = false;
ArrayBuffer.isView = value => {
  if (isView(value)) observedBytes = true;
  return isView(value);
};
console.log(secret.equals(copy), isDeepStrictEqual(secret, copy), observedBytes);
ArrayBuffer.isView = isView;
for (const [key, equal, different] of [
  [secret, copy, createSecretKey(marker.toUpperCase())],
  [priv, createPrivateKey(jwk(vectors[3])), other.privateKey],
  [pub, createPublicKey(jwk(dump(pub))), other.publicKey],
]) {
  // Only the stored record is authoritative, even with shadowed methods.
  for (const name of ['equals', 'export'])
    Object.defineProperty(key, name, { value() { throw new Error('unexpected method call'); } });
  compare(key, equal);
  compare(key, different);
  compare({nested: [key]}, {nested: [different]});
}
compare(priv, pub);
compare(secret, Object.create(Object.getPrototypeOf(secret)));
secret.extra = 1;
const hidden = createSecretKey(marker);
hidden.other = 1;
Object.defineProperty(hidden, 'extra', {value: 1});
compare(secret, hidden);
compare(hidden, secret);
copy.extra = '1';
compare(secret, copy);
copy.extra = 1;
const label = Symbol('label');
secret[label] = copy[label] = undefined;
compare(secret, copy);
delete copy[label];
copy[Symbol('label')] = undefined;
compare(secret, copy);
Object.defineProperty(copy, label, {value: undefined});
compare(secret, copy);
`);
});

test("crypto keys: deep comparisons match each equal Set or Map entry only once", () => {
    run(String.raw`
import { isDeepStrictEqual } from 'node:util';
function compareBoth(a, b) {
  console.log(isDeepStrictEqual(a, b), isDeepStrictEqual(b, a));
}
const shared = createSecretKey('same');
const copy = createSecretKey('same');
const another = createSecretKey('same');
const different = createSecretKey('other');
// Try identity first, value first and no shared identity.
for (const pair of [[shared, copy], [copy, shared], [copy, another]]) {
  compareBoth(new Set(pair), new Set([shared, different]));
  compareBoth(new Map(pair.map(k => [k, 1])), new Map([[shared, 1], [different, 1]]));
}
// A consumed identity or a mismatched Map value can still have a valid alternative.
compareBoth(new Set([copy, shared]), new Set([shared, another]));
compareBoth(new Map([[copy, 1], [shared, 2]]), new Map([[shared, 1], [another, 2]]));
`);
});

test("crypto keys: util.types and node:util/types recognize only genuine key objects", () => {
    run(String.raw`
import { types } from 'node:util';
import { isKeyObject } from 'node:util/types';
const priv = createPrivateKey(jwk(vectors[3]));
console.log(isKeyObject === types.isKeyObject);
for (const key of [createSecretKey('secret'), priv, createPublicKey(priv)]) {
  for (const value of [key, Object.create(key), Object.create(Object.getPrototypeOf(key)), new Proxy(key, {})])
    console.log(isKeyObject(value), types.isKeyObject(value));
  console.log(isKeyObject(Object.setPrototypeOf(key, null)));
}
for (const value of [null, undefined, 0, {}, KeyObject.prototype, Object.create(KeyObject.prototype),
  { [Symbol.toStringTag]: 'KeyObject', get type() { throw new Error('unexpected type read'); } }])
  console.log(isKeyObject(value), types.isKeyObject(value));
`);
});

test("crypto keys: structuredClone produces plain objects without key records", () => {
    // Node 26 preserves the KeyObject brand and material for all three types.
    const stdout = run(
        String.raw`
import { isKeyObject } from 'node:util/types';
const priv = createPrivateKey(jwk(vectors[3]));
for (const key of [createSecretKey('fixture'), priv, createPublicKey(priv)]) {
  const clone = structuredClone(key);
  console.log(key.type, Object.getPrototypeOf(clone) === Object.prototype,
    isKeyObject(clone), Reflect.ownKeys(clone).length);
}
`,
        false,
    );
    assert.equal(
        stdout,
        "secret true false 0\nprivate true false 0\npublic true false 0\n",
    );
});

test("crypto JWK: brands, public/private separation and wrong uses match Node", () => {
    run(String.raw`
const priv = createPrivateKey(jwk(vectors[3]));
const pub = createPublicKey(priv);
const secret = createSecretKey('secret');
for (const key of [priv, pub, secret]) {
  console.log(errorOf(() => createPrivateKey(key)), errorOf(() => createPrivateKey({key})),
    errorOf(() => createPublicKey(key)), errorOf(() => createPublicKey({key})),
    errorOf(() => crypto.createHmac('sha256', key)),
    errorOf(() => crypto.hkdfSync('sha256', key, '', '', 1)));
}
for (const key of [priv, pub]) {
  const fake = Object.create(Object.getPrototypeOf(key));
  console.log(errorOf(() => new key.constructor()), errorOf(() => key.equals(fake)),
    errorOf(() => fake.equals(key)), errorOf(() => dump(fake)), errorOf(() => fake.type),
    errorOf(() => fake.asymmetricKeyType), errorOf(() => fake.asymmetricKeyDetails));
  for (const opts of [undefined, null, [], false, 'jwk', {}, {format:'JWK'}])
    console.log(errorOf(() => key.export(opts)));
}
console.log(errorOf(() => priv.export({format:'jwk', passphrase:'pw'})));
for (const fixture of vectors) {
  const pub = createPublicKey(jwk(fixture));
  console.log(errorOf(() => createPrivateKey(jwk(dump(pub)))));
}
for (const value of [undefined, 1, {}, [], jwk(null), jwk([]), jwk({}), jwk({kty:'oct',k:'QQ'}),
  jwk({kty:'unknown'}), jwk({...vectors[1], crv:'unknown'}), jwk({...vectors[3], crv:'unknown'}),
  jwk({...vectors[3], x:'AA'}), jwk({...vectors[0], p:undefined})])
  console.log(errorOf(() => createPrivateKey(value)), errorOf(() => createPublicKey(value)));
`);
});

test("crypto JWK: reject noncanonical, inconsistent or unsupported material without disclosing it", () => {
    const stdout = run(
        String.raw`
import { isDeepStrictEqual, types } from 'node:util';
import { notDeepEqual } from 'node:assert';
const [rsa, ec, p384, ed] = vectors;
const {n, e} = rsa;
const pub = {kty:'RSA', n, e};
const point = {kty:'EC', crv:ec.crv, x:ec.x, y:ec.y};
const okp = {kty:'OKP', crv:ed.crv, x:ed.x};
const marker = 'key-material-marker';
function check(label, fn, expected) {
  try { fn(); console.log(label, 'accepted'); }
  catch (err) {
    if (err.code !== expected || [marker, rsa.d, rsa.q, ed.d].some(s => err.message.includes(s)))
      console.log(label, err.code, 'unexpected diagnostic');
  }
}
function bad(label, key, code = 'ERR_CRYPTO_INVALID_JWK') {
  check(label + ' public', () => createPublicKey(jwk(key)), code);
  if (key.d !== undefined) check(label + ' private', () => createPrivateKey(jwk(key)), code);
}
function b64(hex) { return Buffer.from(hex,'hex').toString('base64url'); }
function change(value) { return (value[0] === 'A' ? 'B' : 'A') + value.slice(1); }
for (const name of ['n','e','d','p','q','dp','dq','qi']) {
  const incomplete = {...rsa};
  delete incomplete[name];
  bad('missing ' + name, incomplete);
  bad('wrong ' + name, {...rsa, [name]: change(rsa[name])});
}
for (const field of [null, 42, {}, '', 'A', 'AA', 'AQ', 'Ag', 'AAEAAQ', 'AQAB=', 'AQ AB', 'AQAB!', 'gAAAAQ'])
  bad('exponent', {...pub, e:field});
bad('modulus', {...pub, n:'BA'});
bad('even modulus', {...pub, n:b64('ff'.repeat(127)+'02')});
bad('oversized modulus', {...pub, n:'A'.repeat(2800)});
bad('multi-prime', {...rsa, oth:[]});
bad('extra CRT', {...pub, dp:rsa.dp});
bad('extra EC', {...rsa, crv:ec.crv});
bad('rsa algorithm', {...rsa, alg:'ES256'});
bad('kty', {...ed, kty:'DSA'});
bad('EC curve', {...ec, crv:'P-521'}, 'ERR_CRYPTO_INVALID_CURVE');
bad('mixed curve', {...ec, crv:'P-384'});
bad('alg', {...p384, alg:'ES256'});
bad('OKP curve', {...ed, crv:'X25519'});
bad('OKP algorithm', {...ed, alg:'none'});
bad('OKP component', {...ed, y:ec.y});
for (const key of [ec, p384, ed]) {
  bad('missing x', {...key, x:undefined});
  bad('empty d', {...key, d:''});
  bad('short d', {...key, d:'AQ'});
  bad('wrong private key', {...key, d:change(key.d)});
  bad('marker', {...key, d:marker});
}
for (const x of [ec.x+'=', ec.x+'\n', ' '+ec.x, ec.x.slice(0,-1)+'5',
  b64('ff'.repeat(32)), change(ec.x), b64('00'.repeat(32))])
  bad('coordinate', {...point, x});
bad('missing y', {...point, y:undefined});
bad('other alphabet', {...okp, x:okp.x.replace('_','/')});
bad('zero scalar', {...ec, d:b64('00'.repeat(32))});
bad('large scalar', {...p384, d:b64('ff'.repeat(48))});
bad('scalar at order', {...ec, d:b64('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')});
for (const hex of ['00'.repeat(32), '01'+'00'.repeat(31), '01'+'00'.repeat(30)+'80',
  '02'+'00'.repeat(31), 'ec'+'ff'.repeat(30)+'7f', 'ed'+'ff'.repeat(30)+'7f',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'])
  bad('invalid Ed25519 point', {...okp, x:b64(hex)});
const priv = createPrivateKey(jwk(ed));
const derived = createPublicKey(priv);
let reads = 0;
const singleRead = createPrivateKey(jwk({...ed, get d() { return ++reads === 1 ? ed.d : marker; }}));
if (reads !== 1 || !singleRead.equals(priv) || dump(singleRead).d !== ed.d)
  console.log('JWK read after validation');
const get = WeakMap.prototype.get;
const set = WeakMap.prototype.set;
const has = WeakMap.prototype.has;
let observed = 0;
WeakMap.prototype.get = function (key) {
  if (key instanceof KeyObject || key instanceof crypto.Hmac) observed++;
  return get.call(this, key);
};
WeakMap.prototype.set = function (key, value) {
  if (key instanceof KeyObject || key instanceof crypto.Hmac) observed++;
  return set.call(this, key, value);
};
WeakMap.prototype.has = function (key) {
  if (key instanceof KeyObject) observed++;
  return has.call(this, key);
};
const copy = createPublicKey(priv);
if (!types.isKeyObject(copy) || !isDeepStrictEqual(copy, derived)) console.log('lost key record');
const mac = crypto.createHmac('sha256', createSecretKey(marker));
const digest = mac.update('message').digest('hex');
if (mac.digest('hex') !== '') console.log('HMAC not finalized');
WeakMap.prototype.get = get;
WeakMap.prototype.set = set;
WeakMap.prototype.has = has;
if (observed || !copy.equals(derived)) console.log('key or HMAC state exposed');
if (digest !== crypto.createHmac('sha256', marker).update('message').digest('hex'))
  console.log('wrong HMAC');
// Reject an imitation in either position, even when it is the first operand.
const imitation = Object.create(Object.getPrototypeOf(copy));
notDeepEqual(imitation, copy);
if (isDeepStrictEqual(imitation, copy)) console.log('accepted imitation');
for (const options of [{type:'spki'}, {cipher:'aes'}, {extra:marker}, {[Symbol()]:true}]) {
  check('import option', () => createPrivateKey({...jwk(ed), ...options}), 'ERR_INVALID_ARG_VALUE');
  check('export option', () => derived.export({format:'jwk', ...options}), 'ERR_INVALID_ARG_VALUE');
}
check('passphrase', () => priv.export({format:'jwk',passphrase:marker}), 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS');
check('passphrase option', () => createPublicKey({...jwk(ed),passphrase:marker}), 'ERR_INVALID_ARG_VALUE');
check('wrong format', () => createPrivateKey({key:ed,format:'other'}), 'ERR_INVALID_ARG_TYPE');
check('format on KeyObject', () => createPublicKey(jwk(priv)), 'ERR_INVALID_ARG_VALUE');
check('secret material', () => createPrivateKey(jwk({kty:'oct',k:marker})), 'ERR_CRYPTO_INVALID_JWK');
check('receiver', () => priv.export.call(Object.create(priv), {format:'jwk'}), 'ERR_INVALID_THIS');
Object.defineProperty(derived, 'type', {value:'private'});
Object.setPrototypeOf(derived, Object.getPrototypeOf(priv));
console.log('d' in dump(derived), priv.equals(derived), Object.keys(dump(derived)).join());
`,
        false,
    );
    assert.equal(stdout, "false false crv,x,kty\n");
});
