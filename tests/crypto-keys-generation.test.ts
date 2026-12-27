import assert from "node:assert/strict";
import { test } from "node:test";
import { modulesCrypto } from "../src/lib/sources.generated.js";
import { runModulesOnHost } from "./helpers/host.js";

const imports = String.raw`
import crypto, { createPrivateKey, createPublicKey, KeyObject, generateKeyPair, generateKeyPairSync } from 'node:crypto';
import { Buffer } from 'node:buffer';
const spki = {type:'spki', format:'der'};
const pkcs8 = {type:'pkcs8', format:'der'};
const jwk = {format:'jwk'};
`;

function run(body: string, oracleSource?: string, timeoutMs?: number) {
    runSource(imports + body, oracleSource, timeoutMs);
}

function runSource(source: string, oracleSource?: string, timeoutMs?: number) {
    const result = runModulesOnHost(
        {
            "main.mjs": source,
            "require.cjs":
                "module.exports = [require('node:crypto'),require('crypto')];",
        },
        "main.mjs",
        { gcStress: false, oracleSource, timeoutMs },
    );
    assert.equal(result.native.error, undefined);
    assert.equal(result.native.status, 0, result.native.stderr);
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.stdout, result.oracle);
}

// The harness runs both executables in the same disposable directory. Pass
// generated fixtures through that directory, keeping key bytes out of logs.
const savePair = String.raw`
import { writeFileSync } from 'node:fs';
function encode(key, encoding) {
  if (key instanceof KeyObject) key = key.export(encoding);
  if (encoding.format !== 'der') return key;
  if (!Buffer.isBuffer(key)) throw new Error('expected DER Buffer');
  return key.toString('base64');
}
function save(name, publicKey, privateKey, pub = spki, priv = pkcs8) {
  writeFileSync(name, JSON.stringify([encode(publicKey, pub), encode(privateKey, priv)]));
}
function checkPair(pair, type, curve, bits, exponent) {
  const {publicKey, privateKey} = pair;
  for (const key of [publicKey,privateKey]) {
    const details = key.asymmetricKeyDetails;
    if (!(key instanceof KeyObject) || key.asymmetricKeyType !== type ||
        details.namedCurve !== curve || details.modulusLength !== bits ||
        details.publicExponent !== exponent) throw new Error('wrong key metadata');
  }
  const derived = createPublicKey(privateKey);
  if (publicKey.type !== 'public' || privateKey.type !== 'private' ||
      publicKey === derived || !publicKey.equals(derived) || privateKey.equals(publicKey) ||
      'd' in publicKey.export(jwk)) throw new Error('invalid key ownership');
  const exported = privateKey.export(jwk);
  const copy = createPrivateKey({key:exported,format:'jwk'});
  exported.d = '';
  if (!privateKey.equals(copy) || !publicKey.equals(createPublicKey(copy)))
    throw new Error('different public key');
}
`;

const verifyPair =
    imports +
    String.raw`
import { readFileSync } from 'node:fs';
import { checkPrimeSync, sign, verify } from 'node:crypto';
import assert from 'node:assert/strict';
function input(data, options) {
  return {...options, key: options.format === 'der' ? Buffer.from(data,'base64') : data};
}
function check(name, type, pub = spki, priv = pkcs8) {
  const [a,b] = JSON.parse(readFileSync(name,'utf8'));
  const publicKey = createPublicKey(input(a, pub));
  const privateKey = createPrivateKey(input(b, priv));
  if (priv.passphrase)
    assert.throws(() => createPrivateKey(input(b,{...priv,passphrase:'wrong'})));
  assert.equal(publicKey.asymmetricKeyType, type);
  assert.ok(publicKey.equals(createPublicKey(privateKey)));
  if (type === 'rsa') {
    const {p,q} = privateKey.export(jwk);
    for (const value of [p,q]) assert.ok(checkPrimeSync(Buffer.from(value,'base64url')));
  }
  const digest = type === 'ed25519' ? null : 'sha256';
  const signature = sign(digest, Buffer.from(name), privateKey);
  assert.ok(verify(digest, Buffer.from(name), publicKey, signature));
  assert.ok(!verify(digest, Buffer.from(name + '!'), publicKey, signature));
  if (pub.format === 'jwk') assert.ok(!('d' in a));
  else if (pub.type === 'spki') {
    const data = publicKey.export(pub);
    assert.ok((pub.format === 'pem' ? data : data.toString('base64')) === a);
  }
  if (priv.format !== 'jwk' && !priv.passphrase)
    assert.ok(privateKey.export(priv).toString('base64') === b);
  return publicKey.asymmetricKeyDetails;
}
`;

test("crypto key pairs: native RSA objects re-import, sign and verify in Node", () => {
    // Small compatibility fixture only. Larger repeated runs stay on hosted CI.
    run(
        savePair +
            String.raw`
const pair = generateKeyPairSync('rsa', {modulusLength:512});
checkPair(pair, 'rsa', undefined, 512, 65537n);
save('rsa', pair.publicKey, pair.privateKey);
`,
        verifyPair +
            String.raw`
assert.deepEqual(check('rsa', 'rsa'), {modulusLength:512, publicExponent:65537n});
`,
    );
});

test(
    "crypto key pairs: RSA odd bit count, custom exponent and repeated generation on hosted CI",
    {
        skip: process.env.RUNNER_ENVIRONMENT !== "github-hosted",
    },
    () => {
        run(
            savePair +
                String.raw`
const pkcs1 = {type:'pkcs1',format:'der'};
const options = {modulusLength:1025, publicExponent:3, publicKeyEncoding:pkcs1, privateKeyEncoding:pkcs1};
generateKeyPair('rsa', options, (err, pub, priv) => {
  if (err) throw err;
  if (!Buffer.isBuffer(pub) || !Buffer.isBuffer(priv)) throw new Error('expected PKCS#1 buffers');
  save('small',pub,priv,pkcs1,pkcs1);
  const pair = generateKeyPairSync('rsa', {modulusLength:2048});
  checkPair(pair, 'rsa', undefined, 2048, 65537n);
  save('large',pair.publicKey,pair.privateKey);
});
options.modulusLength = 256;
options.publicExponent = 4;
`,
            verifyPair +
                String.raw`
const pkcs1 = {type:'pkcs1',format:'der'};
assert.deepEqual(check('small','rsa',pkcs1,pkcs1), {modulusLength:1025, publicExponent:3n});
assert.deepEqual(check('large','rsa'), {modulusLength:2048, publicExponent:65537n});
`,
            600_000,
        );
    },
);

test("crypto key pairs: EC and Ed25519 objects, explicit parameters and mixed outputs interoperate with Node", () => {
    run(
        savePair +
            String.raw`
const ed = generateKeyPairSync('ed25519');
checkPair(ed, 'ed25519');
save('ed',ed.publicKey,ed.privateKey);
const both = generateKeyPairSync('ed25519', {publicKeyEncoding:jwk,privateKeyEncoding:jwk});
if (both.publicKey.kty !== 'OKP' || !both.privateKey.d ||
    both.publicKey.x === ed.publicKey.export(jwk).x || both.publicKey.x !== both.privateKey.x)
  throw new Error('unexpected seed reuse');
save('both',both.publicKey,both.privateKey,jwk,jwk);
const named = generateKeyPairSync('ec',{namedCurve:'prime256v1',paramEncoding:'named'});
checkPair(named, 'ec', 'prime256v1');
save('named', named.publicKey, named.privateKey);
const explicit = generateKeyPairSync('ec',{namedCurve:'P-384',paramEncoding:'explicit'});
checkPair(explicit, 'ec', 'secp384r1');
save('explicit', explicit.publicKey, explicit.privateKey);
const der = explicit.privateKey.export(pkcs8);
const pub = createPublicKey({...pkcs8,key:der});
if (der.length !== 528 || !pub.export(spki).equals(explicit.publicKey.export(spki)))
  throw new Error('lost explicit parameters');
// Only the exact supported domain parameters can be imported.
der[50] ^= 1;
let rejected = false;
try { createPublicKey({...pkcs8,key:der}); } catch (e) { rejected = e.code === 'ERR_NONA_DER'; }
if (!rejected) throw new Error('accepted modified EC parameters');
const pem = {type:'spki',format:'pem'};
const sec1 = {type:'sec1',format:'der'};
const mixed = generateKeyPairSync('ec',{namedCurve:'P-256',paramEncoding:'explicit',publicKeyEncoding:pem});
if (!(mixed.privateKey instanceof KeyObject) || typeof mixed.publicKey !== 'string' ||
    !createPublicKey(mixed.publicKey).equals(createPublicKey(mixed.privateKey)))
  throw new Error('mixed encodings');
save('mixed',mixed.publicKey,mixed.privateKey,pem,sec1);
const encoded = generateKeyPairSync('ec',{namedCurve:'secp384r1',publicKeyEncoding:spki,privateKeyEncoding:sec1});
if (!createPublicKey({...spki,key:encoded.publicKey}).equals(createPublicKey({...sec1,key:encoded.privateKey})))
  throw new Error('SEC1 output');
save('encoded',encoded.publicKey,encoded.privateKey,spki,sec1);
`,
        verifyPair +
            String.raw`
assert.deepEqual(check('ed','ed25519'), {});
assert.deepEqual(check('both','ed25519',jwk,jwk), {});
assert.equal(check('named','ec').namedCurve, 'prime256v1');
assert.equal(check('explicit','ec').namedCurve, 'secp384r1');
const sec1 = {type:'sec1',format:'der'};
assert.equal(check('mixed','ec',{type:'spki',format:'pem'},sec1).namedCurve, 'prime256v1');
assert.equal(check('encoded','ec',spki,sec1).namedCurve, 'secp384r1');
`,
    );
});

test("crypto key pairs: asynchronous encrypted output snapshots caller options and password bytes", () => {
    run(
        savePair +
            String.raw`
const bytes = Buffer.from('!test-only!');
const password = bytes.subarray(1,10);
const encoding = {...pkcs8, cipher:'aes-256-cbc', passphrase:password};
const options = {privateKeyEncoding:encoding};
let calls = 0;
let ready = false;
const result = generateKeyPair('ed25519',options,function(err,pub,priv) {
  if (++calls !== 1 || !ready || arguments.length !== 3 || err !== null ||
      !(pub instanceof KeyObject) || !Buffer.isBuffer(priv)) throw new Error('unexpected callback');
  save('encrypted',pub,priv);
});
if (result !== undefined || bytes.toString() !== '!test-only!') throw new Error('caller state');
options.publicKeyEncoding = jwk;
encoding.type = 'sec1';
encoding.cipher = 'invalid';
password.fill(0);
queueMicrotask(() => { ready = true; });
const wrapped = generateKeyPairSync('ed25519',{
  publicKeyEncoding:jwk,
  privateKeyEncoding:{type:'pkcs8',format:'pem',cipher:'aes-128-cbc',passphrase:'fixture'},
});
if (!wrapped.privateKey.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) throw new Error('plain key');
save('wrapped',wrapped.publicKey,wrapped.privateKey,jwk,{format:'pem'});
`,
        verifyPair +
            String.raw`
assert.deepEqual(check('encrypted','ed25519',spki,{...pkcs8,passphrase:'test-only'}), {});
assert.deepEqual(check('wrapped','ed25519',jwk,{type:'pkcs8',format:'pem',passphrase:'fixture'}), {});
`,
    );
});

test("crypto key pairs: aliases and deferred callback arguments match Node", () => {
    run(String.raw`
import * as bare from 'crypto';
import required from './require.cjs';
for (const api of [crypto, bare, ...required])
  console.log(api.generateKeyPairSync === generateKeyPairSync,api.generateKeyPair === generateKeyPair);
const first = required[0].generateKeyPairSync('ed25519');
const result = generateKeyPair('ed25519', function (err,pub,priv) {
  console.log(arguments.length,err,pub.type,priv.type,pub.asymmetricKeyType,
    pub.equals(first.publicKey),createPublicKey(priv).equals(pub));
  const encoding = {format:'jwk',type:'spki'};
  const options = {namedCurve:'P-256',publicKeyEncoding:encoding,privateKeyEncoding:null};
  bare.generateKeyPair('ec',options,(error,point,key) => {
    console.log(error,point.kty,point.crv,'d' in point,key.type,key.asymmetricKeyDetails.namedCurve,
      createPublicKey({key:point,format:'jwk'}).equals(createPublicKey(key)));
  });
  encoding.format = 'pem';
  options.namedCurve = 'P-384';
  console.log('second returned');
});
console.log('first returned',result);
queueMicrotask(() => console.log('microtask'));
`);
});

test("crypto key pairs: named import keeps the custom promisify result", () => {
    runSource(String.raw`
import { generateKeyPair, createPublicKey } from 'node:crypto';
import { promisify } from 'node:util';
const pair = promisify(generateKeyPair);
pair('ed25519').then(keys => {
  console.log(Object.keys(keys).join(),keys.publicKey.equals(createPublicKey(keys.privateKey)));
  return pair('rsa',{modulusLength:256});
}).catch(err => console.log('rejected',err.code));
`);
});

test("crypto key pairs: option and callback validation throws synchronously like Node", () => {
    run(String.raw`
function errorOf(fn) {
  try { fn(); return 'accepted'; }
  catch (e) { return e.name + ':' + e.code; }
}
function invalid(type, options) {
  console.log(errorOf(() => generateKeyPairSync(type,options)),
    errorOf(() => generateKeyPair(type,options,() => console.log('unexpected callback'))));
}
for (const type of [undefined,null,true,{},1,'RSA','bad']) invalid(type,{});
for (const type of ['rsa','ec','ed25519'])
  for (const options of [null,[],true,'bad',0]) invalid(type,options);
for (const type of ['rsa','ec','bad']) invalid(type);
for (const value of [undefined,null,'512',{},512n,512.5,-1,NaN,Infinity,4294967296]) {
  invalid('rsa',{modulusLength:value});
  if (value !== undefined && value !== null) invalid('rsa',{modulusLength:512,publicExponent:value});
}
for (const namedCurve of [undefined,null,[],1,'','secp256r1','p-256','bad']) invalid('ec',{namedCurve});
for (const paramEncoding of [0,1,'','bad',false]) invalid('ec',{namedCurve:'prime256v1',paramEncoding});
for (const field of ['publicKeyEncoding','privateKeyEncoding'])
  for (const enc of [false,0,'pem',[],{},{format:'pem'},{type:'spki'},{type:'bad',format:'der'},
    {type:'pkcs1',format:'pem'},{type:'pkcs1',format:'jwk'},{format:'raw'},{format:'JWK'}])
    invalid('ed25519',{[field]:enc});
for (const enc of [pkcs8,{format:'pem',type:'sec1'}]) invalid('ec',{namedCurve:'P-256',publicKeyEncoding:enc});
for (const enc of [spki,{format:'pem',type:'sec1'},{...pkcs8,cipher:3,passphrase:'test'},
    {...pkcs8,cipher:'bad',passphrase:'test'},{...pkcs8,cipher:'aes-256-cbc'},
    {...pkcs8,passphrase:'test'},{...pkcs8,cipher:'aes-256-cbc',passphrase:100}])
  invalid('ed25519',{privateKeyEncoding:enc});
for (const callback of [null,undefined,0,{}])
  console.log(errorOf(() => generateKeyPair('ed25519',{},callback)),
    errorOf(() => generateKeyPair('rsa',{modulusLength:-1},callback)));
`);
});

test("crypto key pairs: RSA provider failures are deferred and delivered once like Node", () => {
    run(String.raw`
const cases = [{modulusLength:0},{modulusLength:511},
  ...[0,1,2,4].map(publicExponent => ({modulusLength:512,publicExponent}))];
let calls = 0;
function next() {
  if (!cases.length) { console.log('done',calls); return; }
  const options = cases.shift();
  try { generateKeyPairSync('rsa',options); }
  catch (err) { console.log('sync',err.name,err.code); }
  const result = generateKeyPair('rsa',options,function(err,pub,priv) {
    console.log(++calls,arguments.length,err.name,err.code,pub,priv);
    next();
  });
  console.log('returned',result);
}
next();
`);
});

test("crypto key pairs: unsupported options and unavailable entropy fail without exposing secrets", () => {
    const { native } = runModulesOnHost(
        {
            "crypto.mjs":
                String.raw`
let mode = 'throw', draws = 0, seed;
export function reset(value) { mode = value; draws = 0; }
export function count() { return draws; }
export function cleared() { return seed.every(b => b === 0); }
function randomBytes(size) {
  draws++;
  if (mode === 'short') return new Uint8Array(size-1);
  if (mode === 'zero') return new Uint8Array(size);
  if (mode === 'retry') {
    const d = new Uint8Array(size);
    if (draws === 2) d.fill(255);
    if (draws === 3) d[size-1] = 1;
    return d;
  }
  if (mode === 'encrypt' && draws === 1) {
    seed = new Uint8Array(size).fill(123);
    return seed;
  }
  throw new Error('entropy unavailable');
}
` + modulesCrypto,
            "main.mjs": String.raw`
import { generateKeyPair, generateKeyPairSync, reset, count, cleared } from './crypto.mjs';
import { Buffer } from 'node:buffer';
const ec = {namedCurve:'P-256'};
const rsa = {modulusLength:512};
const marker = 'private-marker';
const encoding = {type:'pkcs8',format:'der',cipher:'aes-256-cbc',passphrase:Buffer.from(marker)};
const encrypted = {privateKeyEncoding:encoding};
function reject(fn,expected) {
  try { fn(); }
  catch (err) {
    if ((String(err) + String(err.stack)).includes(marker)) throw new Error('sensitive diagnostic');
    if (err.code !== expected) throw new Error('expected ' + expected + ', got ' + err.code);
    return;
  }
  throw new Error('expected ' + expected);
}
const incompatible = 'ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS';
for (const [type,options,code = 'ERR_INVALID_ARG_VALUE'] of [
  ['rsa-pss',rsa], ['ec',{namedCurve:'P-521'},'ERR_CRYPTO_INVALID_CURVE'], ['ec',{...ec,modulusLength:512}],
  ['ed25519',{namedCurve:'P-256'}], ['rsa',{...rsa,extra:marker}], ['rsa',{modulusLength:16385},'ERR_OUT_OF_RANGE'],
  ['ed25519',{privateKeyEncoding:{...encoding,iterations:1}}],
  ['ed25519',{privateKeyEncoding:{...encoding,passphrase:Buffer.alloc(1025)}}],
  ['ed25519',{publicKeyEncoding:{...encoding,type:'spki'}}],
  ['ed25519',{privateKeyEncoding:{...encoding,format:'jwk'}},incompatible],
  ['ec',{...ec,privateKeyEncoding:{...encoding,type:'sec1'}},incompatible],
  ['rsa',{...rsa,privateKeyEncoding:{...encoding,type:'pkcs1'}},incompatible],
]) {
  reject(() => generateKeyPairSync(type,options),code);
  reject(() => generateKeyPair(type,options,()=>console.log('unexpected callback')),code);
}
console.log('draws',count());
for (const [type,options] of [['rsa',rsa],['ec',ec],['ed25519',{}]]) {
  try { generateKeyPairSync(type,options); } catch (e) { console.log(e.message); }
}
reset('retry');
const scalar = generateKeyPairSync('ec',ec).privateKey.export({format:'jwk'}).d;
console.log('retry',count(),Buffer.from(scalar,'base64url')[31] === 1);
const modes = ['throw','short','zero','encrypt'];
function next() {
  if (!modes.length) return;
  const mode = modes.shift();
  reset(mode);
  const curve = mode === 'zero';
  generateKeyPair(curve ? 'ec' : 'ed25519', curve ? ec : encrypted, function(err,pub,priv) {
    console.log(err.message,arguments.length,pub,priv,mode !== 'encrypt' || cleared(),
      encoding.passphrase.toString() === marker);
    next();
  });
  console.log('returned',count());
}
next();
`,
        },
        "main.mjs",
        { gcStress: false, oracleSource: "" },
    );
    assert.equal(native.error, undefined);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(
        native.stdout,
        "draws 0\n" +
            "entropy unavailable\n".repeat(3) +
            "retry 3 true\n" +
            [
                "entropy unavailable",
                "Cannot obtain OS entropy",
                "Cannot sample EC private key",
                "entropy unavailable",
            ]
                .map(
                    (message) =>
                        "returned 0\n" +
                        message +
                        " 1 undefined undefined true true\n",
                )
                .join(""),
    );
});

test("crypto key pairs: exceptions from success and failure callbacks escape exactly once", () => {
    run(String.raw`
let calls = 0;
process.on('uncaughtException',err => {
  console.log('caught',err.message,calls);
  if (calls === 1) generateKeyPair('rsa',{modulusLength:256},callback);
});
function callback(err) {
  console.log('callback',++calls);
  throw new Error(err ? 'failure callback' : 'success callback');
}
generateKeyPair('ed25519',callback);
`);
});
