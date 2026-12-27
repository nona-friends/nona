import { test } from "node:test";
import assert from "node:assert/strict";
import { runModulesOnHost } from "./helpers/host.js";

// Published test material only. RSA and P-256 from RFC 7517 Appendix A.2,
// P-384 from RFC 6979 Appendix A.2.6 (unsigned 48-byte x, Ux, Uy converted
// to base64url) and Ed25519 from RFC 8037 Appendix A.1.
const vectors = [
    {
        kty: "RSA",
        n: "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
        e: "AQAB",
        d: "X4cTteJY_gn4FYPsXB8rdXix5vwsg1FLN5E3EaG6RJoVH-HLLKD9M7dx5oo7GURknchnrRweUkC7hT5fJLM0WbFAKNLWY2vv7B6NqXSzUvxT0_YSfqijwp3RTzlBaCxWp4doFk5N2o8Gy_nHNKroADIkJ46pRUohsXywbReAdYaMwFs9tv8d_cPVY3i07a3t8MN6TNwm0dSawm9v47UiCl3Sk5ZiG7xojPLu4sbg1U2jx4IBTNBznbJSzFHK66jT8bgkuqsk0GjskDJk19Z4qwjwbsnn4j2WBii3RL-Us2lGVkY8fkFzme1z0HbIkfz0Y6mqnOYtqc0X4jfcKoAC8Q",
        p: "83i-7IvMGXoMXCskv73TKr8637FiO7Z27zv8oj6pbWUQyLPQBQxtPVnwD20R-60eTDmD2ujnMt5PoqMrm8RfmNhVWDtjjMmCMjOpSXicFHj7XOuVIYQyqVWlWEh6dN36GVZYk93N8Bc9vY41xy8B9RzzOGVQzXvNEvn7O0nVbfs",
        q: "3dfOR9cuYq-0S-mkFLzgItgMEfFzB2q3hWehMuG0oCuqnb3vobLyumqjVZQO1dIrdwgTnCdpYzBcOfW5r370AFXjiWft_NGEiovonizhKpo9VVS78TzFgxkIdrecRezsZ-1kYd_s1qDbxtkDEgfAITAG9LUnADun4vIcb6yelxk",
        dp: "G4sPXkc6Ya9y8oJW9_ILj4xuppu0lzi_H7VTkS8xj5SdX3coE0oimYwxIi2emTAue0UOa5dpgFGyBJ4c8tQ2VF402XRugKDTP8akYhFo5tAA77Qe_NmtuYZc3C3m3I24G2GvR5sSDxUyAN2zq8Lfn9EUms6rY3Ob8YeiKkTiBj0",
        dq: "s9lAH9fggBsoFR8Oac2R_E2gw282rT2kGOAhvIllETE1efrA6huUUvMfBcMpn8lqeW6vzznYY5SSQF7pMdC_agI3nG8Ibp1BUb0JUiraRNqUfLhcQb_d9GF4Dh7e74WbRsobRonujTYN1xCaP6TO61jvWrX-L18txXw494Q_cgk",
        qi: "GyM_p6JrXySiz1toFgKbWV-JdI3jQ4ypu9rbMWx3rQJBfmt0FoYzgUIZEVFEcOqwemRN81zoDAaa-Bk0KWNGDjJHZDdDmFhW3AN7lI-puxk_mHZGJ11rxyR8O55XLSe3SPmRfKwZI6yU24ZxvQKFYItdldUKGzO6Ia6zTKhAVRU",
        alg: "RS256",
        kid: "2011-04-29",
    },
    {
        kty: "EC",
        crv: "P-256",
        x: "MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4",
        y: "4Etl6SRW2YiLUrN5vfvVHuhp7x8PxltmWWlbbM4IFyM",
        d: "870MB6gfuTJ4HtUnUvYMyJpr5eUZNP4Bk43bVdj3eAE",
        use: "enc",
        kid: "1",
    },
    {
        kty: "EC",
        crv: "P-384",
        d: "a509rS4bjBwFsZh1tmWfTeI8O2Z78pe6mqR3QHhxN9iW1XJOTHCoJfhyyepg0u31",
        x: "7DpOQVtOGaRWhhgCn0J_pdqai8SukuAuBqrlKGswDGTe-PDqkFWGYGSiVFFUgLwT",
        y: "gBXZty19VyROqO-awMYhiWcIpZNn-d-59UyoSz8cnbEoiyMcOuDU_nNE_SUzJkcg",
    },
    {
        kty: "OKP",
        crv: "Ed25519",
        d: "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A",
        x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
    },
];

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
let observed = 0;
WeakMap.prototype.get = function (key) {
  if (key instanceof KeyObject) observed++;
  return get.call(this, key);
};
WeakMap.prototype.set = function (key, value) {
  if (key instanceof KeyObject) observed++;
  return set.call(this, key, value);
};
const copy = createPublicKey(priv);
WeakMap.prototype.get = get;
WeakMap.prototype.set = set;
if (observed || !copy.equals(derived)) console.log('key record exposed');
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
