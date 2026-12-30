import assert from "node:assert/strict";
import { test } from "node:test";
import {
    constants,
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { isolatedCrypto, vectors } from "./fixtures/crypto-keys.js";
import { encrypted } from "./fixtures/crypto-keys-encrypted.js";
import { runModulesOnHost } from "./helpers/host.js";

const rsa = createPrivateKey({ key: vectors[0], format: "jwk" });
const publicKey = createPublicKey(rsa);
const message = Buffer.from([0, 1, 128, 255, 42, 0]);

function tls(name: string) {
    return readFileSync(
        new URL("../../tests/fixtures/tls/" + name + ".pem", import.meta.url),
        "utf8",
    );
}

function run(
    source: string,
    oracleSource?: string,
    files: Record<string, string> = {},
) {
    const result = runModulesOnHost(
        { "main.mjs": source, ...files },
        "main.mjs",
        // As in TLS verification, avoid a collection per field operation.
        { gcStress: false, oracleSource },
    );
    assert.equal(result.native.error, undefined);
    assert.equal(result.native.status, 0, result.native.stderr);
    assert.equal(result.oracleStatus, 0, result.oracleStderr);
    assert.equal(result.native.stdout, result.oracle);
}

const imports = `
import crypto, { constants, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { Buffer } from 'node:buffer';
const message = Buffer.from('${message.toString("hex")}', 'hex');
const jwk = key => ({key, format:'jwk'});
const der = (text,type) => ({key:Buffer.from(text,'base64'),format:'der',type});
const pss = (key, saltLength) => ({key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength});
`;

test("RSA signatures: Node PKCS#1 digests, aliases, key forms and exact byte ranges", () => {
    const cases = [
        ["md5", "RSA-MD5"],
        ["sha1", "SHA-1"],
        ["sha256", "sha256WithRSAEncryption"],
        ["sha384", "rSa-ShA384"],
        ["sha512", "SHA2-512"],
    ].map(([hash, alias]) => [
        alias,
        sign(hash!, message, rsa).toString("hex"),
    ]);
    const certSig = sign("sha256", message, tls("rsa-key")).toString("hex");
    const spki = publicKey.export({ type: "spki", format: "der" });
    const pem = publicKey.export({ type: "pkcs1", format: "pem" });
    run(
        imports +
            `
console.log(sign === crypto.sign, verify === crypto.verify, constants === crypto.constants);
console.log(constants.RSA_PKCS1_PADDING, constants.RSA_PKCS1_PSS_PADDING,
    constants.RSA_PSS_SALTLEN_DIGEST, constants.RSA_PSS_SALTLEN_MAX_SIGN, constants.RSA_PSS_SALTLEN_AUTO);
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[0])}));
const pub = createPublicKey(priv);
const cases = ${JSON.stringify(cases)};
const padded = new Uint8Array(10).fill(99);
padded.set(message,2);
const data = new Uint16Array(padded.buffer,2,3);
const view = new DataView(padded.buffer,2,6);
for (const [alias,hex] of cases) {
    const sig = Buffer.from(hex,'hex');
    const region = new Uint8Array(sig.length+4).fill(123);
    region.set(sig,2);
    console.log(verify(alias, data, pub, new DataView(region.buffer,2,sig.length)),
        verify(alias, view, {key:priv}, new Uint16Array(region.buffer,2,sig.length/2)),
        verify(alias, message, pub, region));
}
const sig = Buffer.from(cases[2][1],'hex');
const cert = ${JSON.stringify(tls("rsa-cert"))};
for (const key of [pub, priv, jwk(${JSON.stringify(publicKey.export({ format: "jwk" }))}),
    der('${spki.toString("base64")}','spki'), ${JSON.stringify(pem)}])
    console.log(verify(null,message,key,sig),verify(undefined,message,key,sig));
console.log(verify('RSA-SHA256',message,cert,Buffer.from('${certSig}','hex')),
    verify('sha256',message,cert,sig),verify('sha256',padded,pub,sig));
for (const bad of ['', 'not a signature', new ArrayBuffer(0), sig.subarray(1),
    Buffer.alloc(256), Buffer.alloc(256,255), Buffer.from('${vectors[0].n}','base64url')])
    console.log(verify('sha256',message,pub,bad));
sig[0] ^= 1;
console.log(verify('sha256',message,pub,sig));
`,
    );
});

test("RSA signatures: Node independently checks native KeyObject, PEM, DER, JWK and encrypted PKCS#8 signatures", () => {
    const pkcs1 = rsa.export({ type: "pkcs1", format: "der" });
    const pem = rsa.export({ type: "pkcs8", format: "pem" });
    const { der, password } = encrypted[0];
    run(
        imports +
            `
import { writeFileSync } from 'node:fs';
const input = jwk(${JSON.stringify(vectors[0])});
const priv = createPrivateKey(input);
const pub = createPublicKey(priv);
priv.export = pub.export = () => { throw new Error('unexpected export'); };
const bytes = new Uint8Array(10).fill(77);
bytes.set(message,2);
const view = new DataView(bytes.buffer,2,6);
Object.defineProperty(view,'byteLength',{value:10});
Object.defineProperty(view,'byteOffset',{value:0});
const inputs = [
    [null, view, priv],
    ['RSA-SHA384', new Uint16Array(bytes.buffer,2,3), input],
    ['sha512',message,${JSON.stringify(pem)}],
    ['sha-256',message,der('${pkcs1.toString("base64")}','pkcs1')],
    ['sha512',message,{...der('${der}','pkcs8'),passphrase:${JSON.stringify(password)},
        padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:constants.RSA_PSS_SALTLEN_DIGEST}],
];
for (let i = 0; i < inputs.length; i++) {
    const [hash, data, key] = inputs[i];
    const signature = sign(hash,data,key);
    if (!Buffer.isBuffer(signature) || !verify(hash,message,key.padding ? pss(pub) : pub,signature))
        throw new Error('invalid native signature ' + i);
    writeFileSync('sig' + i,signature);
}
`,
        imports +
            `
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const pub = createPublicKey(jwk(${JSON.stringify(publicKey.export({ format: "jwk" }))}));
const hashes = ['sha256','sha384','sha512','sha256','sha512'];
for (let i = 0; i < hashes.length; i++) {
    const signature = readFileSync('sig' + i);
    const key = i === 4 ? pss(pub,64) : pub;
    assert.ok(verify(hashes[i],message,key,signature));
    assert.ok(!verify(hashes[i],'changed',key,signature));
}
`,
    );
});

test("RSA signatures: PSS exact, digest, maximum and automatic salt lengths interoperate in both directions", () => {
    // Compatibility fixture with emLen one less than the signature length.
    const pair = generateKeyPairSync("rsa", {
        modulusLength: 1025,
        publicExponent: 3,
    });
    const salts = [0, 7, 32, 94];
    const signatures = salts.map((saltLength) =>
        sign("sha256", message, {
            key: pair.privateKey,
            padding: constants.RSA_PKCS1_PSS_PADDING,
            saltLength,
        }).toString("hex"),
    );
    const shared =
        imports +
        `
import { readFileSync, writeFileSync } from 'node:fs';
const pub = createPublicKey(readFileSync('pub.pem'));
const salts = ${JSON.stringify(salts)};
const signatures = ${JSON.stringify(signatures)};
for (let i = 0; i < salts.length; i++) {
    const sig = Buffer.from(signatures[i],'hex');
    for (const length of [undefined, constants.RSA_PSS_SALTLEN_AUTO, constants.RSA_PSS_SALTLEN_DIGEST, ...salts, 95])
        console.log(verify('sha256',message,pss(pub,length),sig));
    console.log(verify('sha256',message,pub,sig),verify('sha256','changed',pss(pub),sig));
    sig[42] ^= 1;
    console.log(verify('sha256',message,pss(pub),sig));
}
`;
    run(
        shared +
            `
const priv = createPrivateKey(readFileSync('priv.pem'));
const lengths = [0, 7, constants.RSA_PSS_SALTLEN_DIGEST, constants.RSA_PSS_SALTLEN_MAX_SIGN, undefined];
for (let i = 0; i < lengths.length; i++) {
    const sig = sign('RSA-SHA256',message,pss(priv,lengths[i]));
    if (!verify('sha-256',message,pss(pub),sig)) throw new Error('PSS round trip');
    writeFileSync('pss'+i,sig);
}
`,
        shared +
            `
import assert from 'node:assert/strict';
for (const [i,length] of [...salts,94].entries()) {
    const sig = readFileSync('pss'+i);
    assert.equal(sig.length,129);
    assert.ok(verify('sha256',message,pss(pub,length),sig));
    assert.ok(!verify('sha256',message,pss(pub,length+1),sig));
}
assert.ok(!readFileSync('pss3').equals(readFileSync('pss4')));
`,
        {
            "pub.pem": pair.publicKey
                .export({ format: "pem", type: "spki" })
                .toString(),
            "priv.pem": pair.privateKey
                .export({ format: "pem", type: "pkcs8" })
                .toString(),
        },
    );
});

test("RSA signatures: invalid options, wrong key types and false versus exception match Node", () => {
    const sig = sign("sha256", message, rsa).toString("hex");
    run(
        imports +
            `
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[0])}));
const pub = createPublicKey(priv);
const secret = crypto.createSecretKey(message);
const sig = Buffer.from('${sig}','hex');
function check(fn) {
    try { const value = fn(); console.log(typeof value === 'boolean' ? value : 'signed'); }
    catch(e) { console.log(e.name, e.code); }
}
for (const opt of [
    {padding:'6'}, {padding:1.5}, {padding:0}, {padding:3}, {padding:4}, {padding:99},
    {saltLength:'auto'}, {saltLength:null}, {saltLength:2147483648},
    {padding:6,saltLength:-5}, {padding:6,saltLength:223},
    {context:'text'}, {context:message}, {context:new Uint8Array(256)},
    {dsaEncoding:'bad'}, {dsaEncoding:null}
]) {
    check(() => sign('sha256',message,{key:priv,...opt}));
    check(() => verify('sha256',message,{key:pub,...opt},sig));
}
for (const algorithm of ['no-such-digest', 'constructor', '', false, 1]) {
    check(() => sign(algorithm,message,priv));
    check(() => verify(algorithm,message,pub,sig));
}
for (const key of [pub, {key:pub}, secret, {key:secret}, {}, null, undefined])
    check(() => sign('sha256',message,key));
for (const key of [secret, {key:secret}, {}])
    check(() => verify('sha256',message,key,sig));
for (const bad of [null, 1, [], {}]) {
    check(() => sign('sha256',bad,priv));
    check(() => verify('sha256',bad,pub,sig));
    check(() => verify('sha256',message,pub,bad));
}
check(() => verify('sha256',message,{key:pub,dsaEncoding:'ieee-p1363',saltLength:7},sig));
check(() => sign('sha256',message,priv,1));
check(() => verify('sha256',message,pub,sig,null));
`,
    );
});

test("RSA signatures: fail closed on entropy and CRT failures, clear draws and retain factory checks", () => {
    const source =
        `
let mode, draws;
export function reset(value) { mode = value; draws = []; }
export function cleared() { return draws.every(draw => draw.every(byte => byte === 0)); }
function randomBytes(size) {
    if (mode === 'throw' || (mode === 'afterSalt' && draws.length))
        throw new Error('entropy unavailable');
    const draw = new Uint8Array(mode === 'short' ? size-1 : size);
    if (mode !== 'zero') draw[draw.length-1] = 42;
    draws.push(draw);
    return draw;
}
` +
        isolatedCrypto +
        `
// Inject a fault only in this isolated provider, after normal key validation.
export function fault(key) { lookupKey(key).privateKey.dp[0] ^= 1; }
`;
    run(
        `
import { createPrivateKey,createPublicKey,sign,verify,reset,cleared,fault } from './crypto.mjs';
const input = {key:${JSON.stringify(vectors[0])},format:'jwk'};
const key = createPrivateKey(input);
const pub = createPublicKey(key);
const fake = Object.create(Object.getPrototypeOf(key));
fake.export = () => { throw new Error('unexpected export'); };
function fails(fn, expected) {
    try { fn(); } catch(e) {
        if (e.code === expected || e.message === expected) return;
        throw new Error('unexpected error for ' + expected);
    }
    throw new Error('missing error for ' + expected);
}
fails(() => createPrivateKey({...input,padding:6}), 'ERR_INVALID_ARG_VALUE');
fails(() => createPublicKey({...input,saltLength:0}), 'ERR_INVALID_ARG_VALUE');
fails(() => sign(null,'test',fake),'ERR_INVALID_ARG_TYPE');
fails(() => verify(null,'test',{key:fake},''),'ERR_INVALID_ARG_TYPE');
for (const [mode,padding,expected] of [
    ['throw',1,'entropy unavailable'],['short',1,'Cannot obtain OS entropy'],
    ['throw',6,'entropy unavailable'],['short',6,'Cannot obtain OS entropy'],
    ['afterSalt',6,'entropy unavailable'],['zero',1,'Cannot sample RSA blinding factor']
]) {
    reset(mode);
    fails(() => sign('sha256','test',{key,padding}),expected);
    if (!cleared()) throw new Error('uncleared entropy');
}
reset('ok');
const fill = Float64Array.prototype.fill;
const get = WeakMap.prototype.get;
Float64Array.prototype.fill = WeakMap.prototype.get = () => { throw new Error('unexpected hook'); };
const sig = sign(null,'test',key);
Float64Array.prototype.fill = fill;
WeakMap.prototype.get = get;
if (!cleared() || !verify(null,'test',pub,sig)) throw new Error('failed recovery');
fault(key);
fails(() => sign(null,'test',key),'RSA signature check failed');
if (!cleared()) throw new Error('uncleared entropy after failed check');
`,
        "",
        { "crypto.mjs": source },
    );
});
