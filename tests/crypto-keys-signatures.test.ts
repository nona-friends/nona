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
import { modulesCryptoJwk } from "../src/lib/sources.generated.js";
import {
    guardCryptoWords,
    isolatedCrypto,
    vectors,
    withoutKeyEvidence,
} from "./fixtures/crypto-keys.js";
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
    const result = withoutKeyEvidence(() =>
        runModulesOnHost(
            { "main.mjs": source, ...files },
            "main.mjs",
            // As in TLS verification, avoid a collection per field operation.
            { gcStress: false, oracleSource },
        ),
    );
    assert.equal(result.native.error, undefined);
    assert.equal(result.native.status, 0, "native signature fixture failed");
    assert.equal(result.oracleStatus, 0, "Node signature fixture failed");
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

const ed = createPrivateKey({ key: vectors[3], format: "jwk" });
const edPublic = createPublicKey(ed);

test("signature callbacks: exact input snapshots, return and microtask ordering", () => {
    const expected = sign(null, message, { key: ed, context: message });
    const pkcs8 = ed.export({ format: "der", type: "pkcs8" });
    const spki = edPublic.export({ format: "der", type: "spki" });
    run(
        imports +
            `
const expected = Buffer.from('${expected.toString("hex")}','hex');
function range(bytes, View) {
    const region = new Uint8Array(bytes.length + 4).fill(99);
    region.set(bytes,2);
    return new View(region.buffer,2,bytes.length / (View.BYTES_PER_ELEMENT || 1));
}
let calls = 0;
function submit(signing) {
    const data = range(message,Uint16Array);
    const context = range(message,DataView);
    const key = signing
        ? range(Buffer.from('${pkcs8.toString("base64")}','base64'),DataView)
        : range(Buffer.from('${spki.toString("base64")}','base64'),Uint16Array);
    const options = {key,format:'der',type:signing ? 'pkcs8' : 'spki',context};
    const signature = range(expected,Uint16Array);
    function done(error,value) {
        console.log('callback',++calls,arguments.length,error === null,
            signing ? Buffer.isBuffer(value) && value.equals(expected) : value === true);
        if (signing && calls === 1) submit(false);
    }
    const result = signing ? sign(null,data,options,done) :
        verify(undefined,data,options,signature,done);
    console.log('returned',result === undefined,calls);
    for (const view of [key,data,context,signature]) new Uint8Array(view.buffer).fill(0);
    options.key = options.context = null;
    options.type = 'invalid';
    queueMicrotask(() => console.log('microtask',calls));
}
submit(true);
`,
    );
});

test("signature callbacks: synchronous validation, provider errors and false results match Node", () => {
    const sig = sign("sha256", message, rsa);
    run(
        imports +
            `
const input = jwk(${JSON.stringify(vectors[0])});
const key = createPrivateKey(input);
const pub = createPublicKey(key);
const ed = createPrivateKey(jwk(${JSON.stringify(vectors[3])}));
const ec = createPublicKey(jwk(${JSON.stringify(vectors[1])}));
const sig = Buffer.from('${sig.toString("hex")}','hex');
const longContext = new Uint8Array(256);
const unexpected = () => console.log('unexpected callback');
function check(fn) {
    try { fn(); console.log('no throw'); }
    catch (e) { console.log('sync',e.name,e.code); }
}
for (const [name,k] of [['bad-digest',key],['bad-digest',ed],[false,key],['sha256',{}],
    ['sha256','invalid PEM'],['sha256',{key,padding:'3'}],['sha256',{key,saltLength:0.5}],
    [null,{key:ed,context:'bad'}],[null,{key:ed,context:longContext}],
    ['bad-digest',{key:ed,context:longContext}],[null,{key:{},context:longContext}],
    ['sha256',{key,dsaEncoding:'invalid'}]]) {
    check(() => sign(name,message,k,unexpected));
    check(() => verify(name,message,k,sig,unexpected));
}
check(() => sign(null,message,pub,unexpected));
check(() => sign(null,message,null,unexpected));
check(() => sign(null,{},key,unexpected));
check(() => verify(null,message,pub,{},unexpected));
check(() => verify(null,message,{key:ed,context:longContext},{},unexpected));
check(() => verify(null,message,crypto.createSecretKey(message),sig,unexpected));
check(() => sign(null,message,key,null));
check(() => verify(null,message,pub,sig,42));
// Submit one at a time. Node's worker pool does not order independent jobs.
const jobs = [
    cb => sign('sha256',message,{key,padding:3},cb),
    cb => verify('sha256',message,{key:pub,padding:3},sig,cb),
    cb => sign('sha256',message,pss(key,500),cb),
    cb => verify('sha256',message,pss(pub,500),sig,cb),
    cb => sign('sha256',message,ed,cb),
    cb => verify('sha256',message,ed,sig,cb),
    cb => sign('sha256',message,{...input,context:message},cb),
    cb => verify('sha256',message,{key:pub,context:message},sig,cb),
    cb => verify('sha256',message,{key:ec,dsaEncoding:'ieee-p1363'},sig,cb),
    cb => verify('sha256','modified',pub,sig,cb),
    cb => sign('sha256',message,key,cb),
    cb => verify('sha256',message,pub,sig,cb),
];
let calls = 0;
function next() {
    if (!jobs.length) { console.log('done',calls); return; }
    const result = jobs.shift()(function(error,value) {
        console.log(++calls,arguments.length,error === null,error?.name,error?.code,
            Buffer.isBuffer(value) ? value.equals(sig) : value);
        next();
    });
    console.log('returned',result === undefined);
    queueMicrotask(() => console.log('microtask',calls));
}
next();
`,
    );
});

test("signature callbacks: exceptions from success and error callbacks escape once", () => {
    run(
        imports +
            `
const key = createPrivateKey(jwk(${JSON.stringify(vectors[3])}));
let calls = 0;
process.on('uncaughtException',error => {
    console.log('caught',error.message,calls);
    if (calls === 1) verify('sha256',message,key,Buffer.alloc(64),done);
});
function done(error) {
    console.log('callback',++calls,arguments.length);
    throw new Error(error ? 'failure callback' : 'success callback');
}
sign(null,message,key,done);
`,
    );
});

test("signature imports: rejected RSA and EC JWKs clear decoded private components", () => {
    // Observe the owned copies after base64url decoding, including an integer
    // rejected before it can be added to the private key record.
    const source =
        modulesCryptoJwk.replace("function component(", "function decode(") +
        `
let copies = [];
function component(jwk, name, max) {
    const bytes = decode(jwk, name, max);
    if (['d','p','q','dp','dq','qi'].includes(name)) copies.push(bytes);
    return bytes;
}
export function cleared(count) {
    const ok = copies.length === count && copies.every(bytes => bytes.every(b => b === 0));
    copies = [];
    return ok;
}
`;
    run(
        `
import { importJwk, cleared } from './jwk.mjs';
const rsa = ${JSON.stringify(vectors[0])};
const ec = ${JSON.stringify(vectors[1])};
for (const [key,count] of [
    [{...rsa,qi:undefined},5],
    [{...rsa,dq:'AAE'},5],
    [{...rsa,qi:'AQ'},6],
    [{...ec,d:'AQ'},1],
    [{...ec,x:ec.y},1],
]) {
    let code;
    try { importJwk(key,true); } catch (error) { code = error.code; }
    if (code !== 'ERR_CRYPTO_INVALID_JWK' || !cleared(count))
        throw new Error('failed JWK import cleanup');
}
`,
        "",
        { "jwk.mjs": source },
    );
});

test("signature callbacks: transient keys and snapshots are wiped before delivery", () => {
    // Inspect the isolated provider at the point of release. Only counters
    // cross the module boundary, never references to the captured bytes.
    const source =
        "function randomBytes() { throw new Error('unexpected entropy'); }\n" +
        isolatedCrypto.replace(
            "function clearSignatureJob(",
            "function wipe(",
        ) +
        `
let releases = 0;
export function count() { return releases; }
function clearSignatureJob(job) {
    const bytes = [job.record.privateKey?.d, job.bytes, job.sig];
    // Only the oversized context is still borrowed when validation throws.
    const context = job.options.context;
    if (context && context.length <= 255) bytes.push(context);
    wipe(job);
    for (const view of bytes)
        if (view && !view.every(byte => byte === 0)) throw new Error('uncleared snapshot');
    releases++;
}
`;
    run(
        `
import { count, sign, verify } from './crypto.mjs';
import { Buffer } from 'node:buffer';
const data = Buffer.from('data');
const context = Buffer.from('context');
const input = {key:${JSON.stringify(vectors[3])},format:'jwk'};
const options = {...input,context};
function unexpected() { throw new Error('unexpected callback'); }
try { sign('unknown','data',input,unexpected); }
catch (error) { if (error.code !== 'ERR_CRYPTO_INVALID_DIGEST') throw error; }
if (count() !== 1) throw new Error('digest rejection');
const longContext = new Uint8Array(256).fill(42);
try { sign(null,'data',{...input,context:longContext},unexpected); }
catch (error) { if (error.code !== 'ERR_OUT_OF_RANGE') throw error; }
if (count() !== 2 || !longContext.every(byte => byte === 42)) throw new Error('context rejection');
const schedule = globalThis.setImmediate;
globalThis.setImmediate = () => { throw new Error('schedule'); };
try { sign(null,data,options,unexpected); }
catch (error) { if (error.message !== 'schedule') throw error; }
finally { globalThis.setImmediate = schedule; }
if (count() !== 3) throw new Error('scheduler rejection');
sign('sha256',data,input,error => {
    if (error?.code !== 'ERR_OSSL_INVALID_DIGEST' || count() !== 4) throw new Error('provider rejection');
    sign(null,data,options,(error,sig) => {
        if (error || count() !== 5) throw new Error('sign');
        verify(null,data,options,sig,(error,valid) => {
            if (error || !valid || count() !== 6 || data.toString() !== 'data' ||
                context.toString() !== 'context' || !sig.some(byte => byte !== 0))
                throw new Error('verify');
            console.log('complete');
        });
    });
});
if (count() !== 3) throw new Error('early execution');
`,
        "console.log('complete');",
        { "crypto.mjs": source },
    );
});

test("streaming signatures: mixed chunks, imports, encodings and Writable completion", () => {
    const bytes = Buffer.concat([
        Buffer.from("prefix"),
        Buffer.from([0, 1, 128, 255]),
        Buffer.from("é", "latin1"),
        Buffer.from([42, 0]),
        Buffer.from("end"),
    ]);
    const expected = sign("sha256", bytes, rsa);
    run(
        imports +
            `
import { Sign, Verify, createSign, createVerify } from 'node:crypto';
import bare, { createVerify as bareVerify } from 'crypto';
import common from './common.cjs';
import { Writable, Readable } from 'node:stream';
console.log(Sign('sha256') instanceof Sign, Verify('sha256') instanceof Verify,
    Sign.prototype.update === Verify.prototype.update);
for (const mod of [crypto,bare,common])
    console.log(mod.Sign === Sign,mod.Verify === Verify,
        mod.createSign === createSign,mod.createVerify === createVerify);
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[0])}));
const pub = createPublicKey(priv);
const expected = Buffer.from('${expected.toString("base64")}','base64');
const s = createSign('RSA-SHA256',{highWaterMark:7,decodeStrings:false,defaultEncoding:'hex'});
console.log(s instanceof Writable,s instanceof Sign,s.writableHighWaterMark);
const region = new Uint8Array([99,99,0,1,128,255,42,0,99]);
const words = new Uint16Array(region.buffer,2,2);
const view = new DataView(region.buffer,6,2);
console.log(s.update('prefix').update(words) === s);
region.fill(23,2,6);
console.log(s.write('e9'),s.write(view));
region.fill(77);
console.log(s.end('ZW5k','base64') === s);
const sig = s.sign(priv,'base64url');
console.log(sig === expected.toString('base64url'));
const v = new common.Verify('sha-256');
console.log(v instanceof Verify,v instanceof Writable);
v.end(Buffer.from('${bytes.toString("hex")}','hex'));
v.on('close', () => {
    console.log('closed',v.writableFinished,v.destroyed,v.verify(pub,sig,'base64url'));
    const piped = bareVerify('sha256',{highWaterMark:1});
    piped.on('finish', () => console.log('piped',piped.verify(pub,expected.toString('hex'),'hex')));
    Readable.from(['prefix',Buffer.from([0,1,128,255,233,42,0]),'end']).pipe(piped);
});
const empty = new Sign('sha256');
empty.end();
const hex = empty.sign(priv,'hex');
console.log(hex === '${sign("sha256", Buffer.alloc(0), rsa).toString("hex")}',
    new Verify('sha256').verify(pub,hex,'hex'));
const writer = common.createSign('sha256',{autoDestroy:false});
writer.on('finish', () => {
    const buf = writer.update('c').sign(priv,'buffer');
    console.log('finish',writer.destroyed,Buffer.isBuffer(buf),
        crypto.createVerify('sha256').update('abc').verify(pub,buf));
});
Readable.from(['a','b']).pipe(writer);
`,
        undefined,
        { "common.cjs": "module.exports = require('crypto');" },
    );
});

test("streaming signatures: update, write and end use the intrinsic view range", () => {
    const expected = sign(
        "sha256",
        Buffer.concat([message, message, message]),
        rsa,
    );
    run(
        imports +
            `
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[0])}));
const pub = createPublicKey(priv);
const expected = Buffer.from('${expected.toString("hex")}','hex');
const region = new Uint8Array(message.length + 4).fill(99);
region.set(message,2);
for (const view of [new DataView(region.buffer,2,message.length),
    new Uint16Array(region.buffer,2,message.length / 2)]) {
    for (const name of ['buffer','byteOffset','byteLength',Symbol.toStringTag])
        Object.defineProperty(view,name,{get() { throw new Error('shadowed view property'); }});
    const signer = crypto.createSign('sha256');
    const verifier = crypto.createVerify('sha256');
    for (const stream of [signer,verifier]) {
        stream.update(view);
        stream.write(view);
        stream.end(view);
    }
    if (!signer.sign(priv).equals(expected) || !verifier.verify(pub,expected))
        throw new Error('incorrect view range');
}
`,
        "",
    );
});

test("streaming signatures: Node and Nona exchange RSA-PSS and both ECDSA encodings", () => {
    const cases = [
        {
            index: 0,
            hash: "sha256",
            options: {
                padding: constants.RSA_PKCS1_PSS_PADDING,
                saltLength: 12,
            },
        },
        { index: 1, hash: "sha384", options: { dsaEncoding: "der" } },
        { index: 2, hash: "sha512", options: { dsaEncoding: "ieee-p1363" } },
    ] as const;
    const inputs = cases.map(({ index, hash, options }) => {
        const key = createPrivateKey({ format: "jwk", key: vectors[index] });
        return {
            hash,
            options,
            pem: key.export({ format: "pem", type: "pkcs8" }).toString(),
            pub: createPublicKey(key)
                .export({ format: "der", type: "spki" })
                .toString("base64"),
            sig: sign(hash, message, { key, ...options }).toString("base64"),
        };
    });
    // Only named imports here, so the compiler must retain the prototype
    // setup without a default or CommonJS reference to the entire module.
    const shared = `
import { createSign, createVerify } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
const message = Buffer.from('${message.toString("hex")}','hex');
const inputs = ${JSON.stringify(inputs)};
for (const {hash,options,pem,pub,sig} of inputs) {
    const key = {key:Buffer.from(pub,'base64'),format:'der',type:'spki',...options};
`;
    run(
        shared +
            `
    const bytes = Buffer.from(sig,'base64');
    const region = new Uint8Array(bytes.length+4).fill(99);
    region.set(bytes,2);
    const exact = new DataView(region.buffer,2,bytes.length);
    const verifyStream = createVerify(hash);
    verifyStream.write(message.subarray(0,2));
    verifyStream.end('80ff2a00','hex');
    if (!verifyStream.verify(key,exact) || createVerify(hash).update('changed').verify(key,bytes))
        throw new Error('Node signature ' + hash);
    const copy = new Uint8Array(10).fill(77);
    copy.set(message,2);
    const view = new DataView(copy.buffer,2,message.length);
    Object.defineProperty(view,'byteOffset',{value:0});
    Object.defineProperty(view,'byteLength',{value:10});
    Object.defineProperty(view,'buffer',{value:new ArrayBuffer(10)});
    const stream = createSign(hash).update(view);
    copy.fill(0);
    const result = stream.sign({key:pem,...options},'base64');
    writeFileSync(hash,Buffer.from(result,'base64'));
}
`,
        "import { verify } from 'node:crypto';\n" +
            shared +
            `
    const result = readFileSync(hash);
    if (!verify(hash,message,key,result) || verify(hash,'changed',key,result))
        throw new Error('Native signature ' + hash);
    if (options.padding && verify(hash,message,{...key,saltLength:13},result))
        throw new Error('Incorrect PSS salt length');
}
`,
    );
});

test("streaming signatures: validation, retry and finalization match Node", () => {
    const sig = sign("sha256", message, rsa);
    run(
        imports +
            `
import { createSign, createVerify } from 'node:crypto';
const key = createPrivateKey(jwk(${JSON.stringify(vectors[0])}));
const pub = createPublicKey(key);
const ed = createPrivateKey(jwk(${JSON.stringify(vectors[3])}));
const ec = createPublicKey(jwk(${JSON.stringify(vectors[1])}));
const sig = Buffer.from('${sig.toString("hex")}','hex');
function check(fn) {
    try {
        const value = fn();
        console.log(typeof value === 'boolean' ? value : Buffer.isBuffer(value) ? value.equals(sig) : 'ok');
    } catch (e) { console.log(e.name,e.code); }
}
for (const factory of [createSign,createVerify]) {
    for (const name of [null,undefined,42,'','constructor','Ed25519','no-digest'])
        check(() => factory(name));
    check(() => factory('sha256',{highWaterMark:-1}));
    check(() => factory('sha256',{defaultEncoding:'bad'}));
}
const s = createSign('sha256');
const v = createVerify('sha256');
for (const stream of [s,v]) {
    for (const data of [null,{},new ArrayBuffer(1)]) check(() => stream.update(data));
    check(() => stream.update('a','HEX'));
    stream.update('0001','hex').update(message.subarray(2));
}
for (const bad of [null,{},'bad key',pub,ed,{key,dsaEncoding:'raw'},{key,saltLength:1.5}])
    check(() => s.sign(bad));
check(() => v.verify(createPublicKey(ed),sig));
check(() => v.verify({key:pub,padding:'6'},sig));
check(() => v.verify(pub,{}));
check(() => v.verify(pub,'abc','bad'));
check(() => v.verify({key:ec,dsaEncoding:'ieee-p1363'},sig));
check(() => s.update('').sign({key,context:'ignored'}));
check(() => v.update('').verify({key:pub,context:'ignored'},sig));
check(() => s.sign(key));
check(() => v.verify(pub,sig));
for (const stream of [s,v]) {
    check(() => stream.update(null));
    check(() => stream.update('x'));
    check(() => stream.write('x'));
}
for (const options of [{padding:3},{padding:5},{padding:42},{padding:-1},{padding:6,saltLength:-5},
    {padding:6,saltLength:500}]) {
    const bad = createSign('sha256').update(message);
    check(() => bad.sign({key,...options}));
    check(() => bad.update(''));
    const invalid = createVerify('sha256').update(message);
    check(() => invalid.verify({key:pub,...options},sig));
    check(() => invalid.verify(pub,sig));
}
const invalid = createVerify('sha256');
check(() => invalid.verify(pub,sig));
check(() => invalid.update(message));
const encoded = createSign('sha256');
check(() => encoded.sign(key,'bad'));
check(() => encoded.sign(key));
`,
    );
});

test("Ed25519 signatures: RFC 8032 sections 7.1 and 7.2 and RFC 8037 Appendix A.4 compact JWS", () => {
    // The first RFC 8032 key is also the RFC 8037 Appendix A.1 JWK.
    const token =
        "eyJhbGciOiJFZERTQSJ9.RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc." +
        "hgyY0il_MGCjP0JzlnLWG1PPOt7-09PGcvMg3AIbQR6dWbhijcNR4ki4iylGjg5BhVsPt9g7sVvpAr_MuM0KAg";
    const ctxKey = {
        kty: "OKP",
        crv: "Ed25519",
        d: Buffer.from(
            "0305334e381af78f141cb666f6199f57bc3495335a256a95bd2a55bf546663f6",
            "hex",
        ).toString("base64url"),
        x: Buffer.from(
            "dfc9425e4f968f7f0c29f0259cf5f9aed6851c2bb4ad8bfb860cfee0ab248292",
            "hex",
        ).toString("base64url"),
    };
    run(
        imports +
            `
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[3])}));
const pub = createPublicKey(priv);
const token = '${token}';
const [header,payload,encoded] = token.split('.');
const input = header + '.' + payload;
const signature = Buffer.from(encoded,'base64url');
if (input + '.' + sign(null,input,priv).toString('base64url') !== token ||
    !verify(undefined,input,pub,signature) || verify(null,input+'A',pub,signature))
    throw new Error('compact JWS');
function vector(key, data, context, hex) {
    const expected = Buffer.from(hex,'hex');
    const sig = sign(undefined,data,{key,context});
    if (!Buffer.isBuffer(sig) || sig.length !== 64 || !sig.equals(expected) ||
        !verify(null,data,{key:createPublicKey(key),context},expected))
        throw new Error('RFC 8032 vector');
}
vector(priv,Buffer.alloc(0),undefined,
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
    '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
const ctx = createPrivateKey(jwk(${JSON.stringify(ctxKey)}));
const data = Buffer.from('f726936d19c800494e3fdaff20b276a8','hex');
vector(ctx,data,Buffer.from('foo'),
    '55a4cc2f70a54e04288c5f4cd1e45a7bb520b36292911876cada7323198dd87a' +
    '8b36950b95130022907a7fb7c4e9b2d5f6cca685a587b4b21f4b888e4e7edb0d');
vector(ctx,data,Buffer.from('bar'),
    'fc60d5872fc46b3aa69f8b5b4351d5808f92bcc044606db097abab6dbcb1aee3' +
    '216c48e8b3b66431b5b186d1d28f8ee15a5ca2df6668346291c2043d4eb3e90d');
`,
    );
});

test("Ed25519 signatures: Node and Nona exchange KeyObject, JWK, PEM and DER signatures with exact view ranges", () => {
    const pkcs8 = ed.export({ type: "pkcs8", format: "der" });
    const spki = edPublic.export({ type: "spki", format: "der" });
    const pem = ed.export({ type: "pkcs8", format: "pem" });
    const publicPem = edPublic.export({ type: "spki", format: "pem" });
    const { der, password } = encrypted[3];
    const contexts = [
        undefined,
        Buffer.alloc(0),
        Buffer.of(255),
        message,
        Buffer.alloc(255, 123),
    ];
    const signatures = contexts.map((context) =>
        sign(null, message, { key: ed, context }).toString("hex"),
    );
    const shared =
        imports +
        `
import { readFileSync, writeFileSync } from 'node:fs';
const pub = createPublicKey(der('${spki.toString("base64")}','spki'));
const signatures = ${JSON.stringify(signatures)};
const padded = new Uint8Array(10).fill(99);
padded.set(message,2);
const data = new DataView(padded.buffer,2,6);
const ctx = new Uint16Array(padded.buffer,2,3);
const contexts = [undefined,Buffer.alloc(0),Buffer.from([255]),ctx,
    new DataView(new Uint8Array(257).fill(123).buffer,1,255)];
function shadow(view) {
    Object.defineProperty(view,'byteOffset',{value:0});
    Object.defineProperty(view,'byteLength',{value:10});
    Object.defineProperty(view,'buffer',{value:new ArrayBuffer(10)});
    return view;
}
shadow(data);
shadow(ctx);
`;
    run(
        shared +
            `
const input = jwk(${JSON.stringify(vectors[3])});
const priv = createPrivateKey(input);
priv.export = pub.export = () => { throw new Error('unexpected export'); };
const keys = [priv,input,{key:${JSON.stringify(pem)}},der('${pkcs8.toString("base64")}','pkcs8'),
    {...der('${der}','pkcs8'),passphrase:Buffer.from(${JSON.stringify(password)})}];
const pubs = [pub,{key:priv},jwk(${JSON.stringify(edPublic.export({ format: "jwk" }))}),
    {key:${JSON.stringify(publicPem)}},der('${spki.toString("base64")}','spki')];
for (let i = 0; i < keys.length; i++) {
    const context = contexts[i];
    const region = new Uint8Array(68).fill(33);
    region.set(Buffer.from(signatures[i],'hex'),2);
    const exact = shadow(new Uint16Array(region.buffer,2,32));
    const key = i === 0 ? pubs[i] : {...pubs[i],context};
    if (!verify(undefined,data,key,exact) || verify(null,data,key,region) ||
        verify(null,padded,key,exact) || verify(null,data,{key:pub,context:Buffer.from([42])},exact))
        throw new Error('Node signature ' + i);
    const sig = sign(null,data,i === 0 ? priv : {...keys[i],context});
    if (!Buffer.isBuffer(sig) || sig.length !== 64) throw new Error('signature format');
    writeFileSync('ed' + i,sig);
}
`,
        shared +
            `
import assert from 'node:assert/strict';
for (const [i,context] of contexts.entries()) {
    const sig = readFileSync('ed' + i);
    assert.equal(sig.toString('hex'),signatures[i]);
    assert.ok(verify(null,message,{key:pub,context},sig));
    assert.equal(verify(null,message,pub,sig),i < 2);
    assert.ok(!verify(null,'changed',{key:pub,context},sig));
}
`,
    );
});

test("Ed25519 signatures: malformed signatures, wrong keys, context bounds and incompatible algorithms", () => {
    const sig = sign(null, message, ed);
    const other = generateKeyPairSync("ed25519").publicKey.export({
        format: "jwk",
    });
    run(
        imports +
            `
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[3])}));
const pub = createPublicKey(priv);
const other = createPublicKey(jwk(${JSON.stringify(other)}));
const sig = Buffer.from('${sig.toString("hex")}','hex');
console.log(verify(null,message,other,sig),verify(null,'changed',pub,sig),
    verify(null,message,{key:pub,context:message},sig));
for (const bad of ['',new ArrayBuffer(0),sig.subarray(1),Buffer.concat([sig,Buffer.from([1])]),
    Buffer.alloc(64),Buffer.alloc(64,255)])
    console.log(verify(null,message,pub,bad));
const order = Buffer.from('edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010','hex');
for (const at of [0,32]) {
    const changed = Buffer.from(sig);
    changed[at] ^= 1;
    console.log(verify(null,message,pub,changed));
    for (const half of [order,Buffer.alloc(32),Buffer.alloc(32,255)]) {
        changed.set(half,at);
        console.log(verify(null,message,pub,changed));
    }
}
function check(fn) {
    try { const value = fn(); console.log(typeof value === 'boolean' ? value : value.equals(sig)); }
    catch(e) { console.log(e.name,e.code); }
}
for (const algorithm of ['sha256','SHA512','Ed25519','EdDSA','',false,1]) {
    check(() => sign(algorithm,message,priv));
    check(() => verify(algorithm,message,pub,sig));
}
for (const opt of [{context:null},{context:'abc'},{context:new ArrayBuffer(3)},
    {context:new Uint16Array(128)},{context:new DataView(new ArrayBuffer(258),1,256)},
    {dsaEncoding:'ieee-p1363',padding:6,saltLength:2},{dsaEncoding:'raw'}]) {
    check(() => sign(null,message,{key:priv,...opt}));
    check(() => verify(null,message,{key:pub,...opt},sig));
}
check(() => sign(null,message,pub));
check(() => verify(null,message,crypto.createSecretKey(message),sig));
`,
    );
});

test("Ed25519 signatures: captured operations, strict keys and scratch cleanup on success and failure", () => {
    const source =
        `function randomBytes() { throw new Error('unexpected entropy request'); }\n` +
        isolatedCrypto +
        `
// Observe only the isolated provider's scratch storage. The first two
// hashes derive the public key from the transient JWK and expand its seed.
const originalSha512 = algorithms.sha512.hash;
let scratch, calls, failAt;
export function reset(fail) {
    scratch = [];
    calls = 0;
    failAt = fail;
    algorithms.sha512.hash = input => {
        scratch.push(input);
        if (++calls === failAt) throw new Error('hash failure');
        const digest = originalSha512(input);
        scratch.push(digest);
        return digest;
    };
}
export function cleared(count) {
    algorithms.sha512.hash = originalSha512;
    return calls === count && scratch.every(bytes => bytes.every(byte => byte === 0));
}
`;
    run(
        `
import { createPrivateKey,createPublicKey,sign,verify,reset,cleared } from './crypto.mjs';
import { Buffer } from 'node:buffer';
const input = {key:${JSON.stringify(vectors[3])},format:'jwk'};
const data = Buffer.from('test');
const context = Buffer.from('example');
const priv = createPrivateKey(input), pub = createPublicKey(priv);
function fails(fn, expected) {
    try { fn(); } catch(e) {
        if (e.code === expected || e.message === expected) return;
    }
    throw new Error('expected ' + expected);
}
for (const at of [1,2,3,4]) {
    reset(at);
    fails(() => sign(null,data,{...input,context}), at === 1 ? 'ERR_CRYPTO_INVALID_JWK' : 'hash failure');
    if (!cleared(at)) throw new Error('uncleared scratch on failure ' + at);
}
reset(0);
const sig = sign(null,data,{...input,context});
if (!cleared(4)) throw new Error('uncleared signing scratch');
const identity = Buffer.alloc(32);
identity[0] = 1;
const x = identity.toString('base64url');
fails(() => verify(null,data,{key:{kty:'OKP',crv:'Ed25519',x},format:'jwk'},sig),'ERR_CRYPTO_INVALID_JWK');
fails(() => sign(null,data,{key:{...input.key,x},format:'jwk'}),'ERR_CRYPTO_INVALID_JWK');
// Enforce the documented algorithm requirement even when OpenSSL ignores
// a recognized digest for a nonempty context on Node 26.9.0.
reset(0);
fails(() => sign('sha256',data,{...input,context}),'ERR_OSSL_INVALID_DIGEST');
if (!cleared(1)) throw new Error('uncleared seed on digest rejection');
fails(() => verify('sha256',data,{key:pub,context},sig),'ERR_OSSL_INVALID_DIGEST');
${guardCryptoWords}
guardMethods(Uint8Array, ['fill','set','subarray','reverse']);
guardMethods(Float64Array, ['fill']);
guardMethods(Buffer, ['toString','fill','subarray']);
guardMethods(BigInt, ['toString']);
const repeat = sign(undefined,data,{key:priv,context});
const valid = verify(null,data,{key:pub,context},repeat);
for (const undo of restoreWords) undo();
if (!valid || !repeat.equals(sig) || data.toString() !== 'test' || context.toString() !== 'example')
    throw new Error('unexpected change to a signature or caller-owned view');
`,
        "",
        { "crypto.mjs": source },
    );
});

test("ECDSA signatures: Node and Nona verify each other's P-256 and P-384 signatures in both encodings", () => {
    const cases = [vectors[1], vectors[2]].map((jwk) => {
        const key = createPrivateKey({ key: jwk, format: "jwk" });
        const pub = createPublicKey(key);
        const inputs = [
            [null, "der"],
            ["sha1", "ieee-p1363"],
            ["sha384", "der"],
            ["sha512", "ieee-p1363"],
            ["sha512", "der"],
        ] as const;
        return {
            jwk,
            pem: key.export({ format: "pem", type: "pkcs8" }).toString(),
            sec1: key
                .export({ format: "der", type: "sec1" })
                .toString("base64"),
            spki: pub
                .export({ format: "der", type: "spki" })
                .toString("base64"),
            size: jwk.crv === "P-256" ? 32 : 48,
            signatures: inputs.map(([hash, dsaEncoding]) => [
                hash,
                dsaEncoding,
                sign(hash, message, { key, dsaEncoding }).toString("hex"),
            ]),
        };
    });
    const shared =
        imports +
        `
import { readFileSync, writeFileSync } from 'node:fs';
const cases = ${JSON.stringify(cases)};
const keys = cases.map(c => createPublicKey(der(c.spki,'spki')));
const bytes = new Uint8Array(10).fill(99);
bytes.set(message,2);
const view = new Uint16Array(bytes.buffer,2,3);
for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const pub = keys[i];
    for (const [hash,dsaEncoding,hex] of c.signatures) {
        const sig = Buffer.from(hex,'hex');
        const padded = new Uint8Array(sig.length + 3).fill(23);
        padded.set(sig,1);
        const exact = new DataView(padded.buffer,1,sig.length);
        const key = {key:pub,dsaEncoding};
        console.log(verify(hash ?? 'sha256',view,key,exact),
            verify(hash,bytes,key,sig),verify(hash,message,{key:keys[1-i],dsaEncoding},sig),
            verify(hash,message,{key:pub,dsaEncoding:dsaEncoding === 'der' ? 'ieee-p1363' : 'der'},sig));
        sig[sig.length-1] ^= 1;
        console.log(verify(hash,message,key,sig));
    }
}
`;
    run(
        shared +
            `
for (const c of cases) {
    const priv = createPrivateKey(jwk(c.jwk));
    priv.export = () => { throw new Error('unexpected export'); };
    const inputs = [priv, {...jwk(c.jwk),dsaEncoding:'ieee-p1363'}, c.pem,
        {...der(c.sec1,'sec1'),dsaEncoding:'ieee-p1363'}, {key:priv,dsaEncoding:'der'}];
    for (let j = 0; j < inputs.length; j++) {
        const [hash,dsaEncoding] = c.signatures[j];
        const sig = sign(hash,view,inputs[j]);
        if (!Buffer.isBuffer(sig) || !verify(hash,message,{key:priv,dsaEncoding},sig))
            throw new Error('invalid native EC signature ' + j);
        writeFileSync('sig' + c.size + '-' + j,sig);
    }
    writeFileSync('repeat' + c.size,sign('sha512',view,inputs[3]));
}
`,
        shared +
            `
import assert from 'node:assert/strict';
for (const c of cases) {
    const pub = createPublicKey(der(c.spki,'spki'));
    for (const [j,[hash,dsaEncoding]] of c.signatures.entries()) {
        const sig = readFileSync('sig' + c.size + '-' + j);
        const key = {key:pub,dsaEncoding};
        if (dsaEncoding === 'ieee-p1363') assert.equal(sig.length,2*c.size);
        assert.ok(verify(hash ?? 'sha256',message,key,sig));
        assert.ok(!verify(hash,'changed',key,sig));
        if (j === 3) {
            const repeat = readFileSync('repeat' + c.size);
            assert.ok(verify(hash,message,key,repeat));
            assert.ok(!sig.subarray(0,c.size).equals(repeat.subarray(0,c.size)));
        }
    }
}
`,
    );
});

test("ECDSA signatures: invalid DER, P1363 scalars, wrong keys and options match Node", () => {
    const key = createPrivateKey({ key: vectors[1], format: "jwk" });
    const sig = sign("sha256", message, key);
    const compact = sign("sha256", message, { key, dsaEncoding: "ieee-p1363" });
    // Preserve the signed magnitudes, changing only the DER representation.
    const malformed = [
        Buffer.concat([sig, Buffer.of(0)]),
        Buffer.concat([Buffer.of(48, 0x81), sig.subarray(1)]),
        Buffer.concat([
            Buffer.of(48, sig[1]! + 1, 2, sig[3]! + 1, 0),
            sig.subarray(4),
        ]),
        Buffer.concat([
            Buffer.of(48, sig[1]! + 3),
            sig.subarray(2),
            Buffer.of(2, 1, 1),
        ]),
    ].map((b) => b.toString("hex"));
    run(
        imports +
            `
const priv = createPrivateKey(jwk(${JSON.stringify(vectors[1])}));
const pub = createPublicKey(priv);
const sig = Buffer.from('${sig.toString("hex")}','hex');
const compact = Buffer.from('${compact.toString("hex")}','hex');
const p1363 = {key:pub,dsaEncoding:'ieee-p1363'};
for (const hex of ['', '3000','30050200020101','3006020100020101','3006020180020101',
    '30060201010201ff','3006040101020101', ...${JSON.stringify(malformed)}])
    console.log(verify(null,message,pub,Buffer.from(hex,'hex')));
const order = Buffer.from('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551','hex');
for (const bad of [compact.subarray(1),Buffer.concat([compact,Buffer.from([1])]),Buffer.alloc(0)])
    console.log(verify('sha256',message,p1363,bad));
for (const bad of [Buffer.alloc(32),order,Buffer.alloc(32,255)]) {
    for (const at of [0,32]) {
        const copy = Buffer.from(compact);
        copy.set(bad,at);
        console.log(verify('sha256',message,p1363,copy));
    }
}
console.log(verify('sha256',message,${JSON.stringify(tls("ec-cert"))},sig),
    verify('sha384',message,pub,sig),verify('sha256',message,pub,sig));
function check(fn) {
    try { const value = fn(); console.log(typeof value === 'boolean' ? value : 'signed'); }
    catch(e) { console.log(e.name, e.code); }
}
for (const opt of [{dsaEncoding:'raw'}, {dsaEncoding:null}, {dsaEncoding:1},
    {padding:'6'}, {saltLength:0.5}, {context:'abc'}, {context:message},
    {padding:6,saltLength:42}, {padding:3}, {context:Buffer.alloc(0)}]) {
    check(() => sign('sha256',message,{key:priv,...opt}));
    check(() => verify('sha256',message,{key:pub,...opt},sig));
}
check(() => sign('sha256',message,pub));
check(() => sign('ecdsa-with-SHA256',message,priv));
check(() => verify('ecdsa-with-SHA256',message,pub,sig));
`,
    );
});

test("ECDSA signatures: reject invalid nonces, erase all draws and preserve captured byte operations", () => {
    const source =
        `
let mode, draws;
export function reset(value) { mode = value; draws = []; }
export function cleared(count) {
    return draws.length === count && draws.every(draw => draw.every(byte => byte === 0));
}
const order = Buffer.from('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551','hex');
function randomBytes(size) {
    if (mode === 'throw') throw new Error('entropy unavailable');
    const draw = new Uint8Array(mode === 'short' ? size-1 : size);
    if (mode === 'short') draw[0] = 42;
    if (mode === 'retry') {
        if (draws.length === 1) for (let i = 0; i < size; i++) draw[i] = order[i];
        if (draws.length === 2) for (let i = 0; i < size; i++) draw[i] = 255;
        // Test-only scalar 379 gives a 31-byte r with no DER sign padding.
        if (draws.length === 3) { draw[30] = 1; draw[31] = 123; }
    }
    draws.push(draw);
    return draw;
}
` + isolatedCrypto;
    run(
        `
import { createPrivateKey,createPublicKey,sign,verify,reset,cleared } from './crypto.mjs';
import { writeFileSync } from 'node:fs';
const key = createPrivateKey({key:${JSON.stringify(vectors[1])},format:'jwk'});
const pub = createPublicKey(key);
for (const [mode,expected,count] of [
    ['throw','entropy unavailable',0],['short','Cannot obtain OS entropy',1],
    ['zero','Cannot sample ECDSA nonce',128]
]) {
    reset(mode);
    let error;
    try { sign(null,'test',key); } catch(e) { error = e.message; }
    if (error !== expected || !cleared(count)) throw new Error('unexpected result for ' + mode);
}
${guardCryptoWords}
guardMethods(Uint8Array, ['fill','set','subarray']);
guardMethods(Float64Array, ['fill']);
guardMethods(Buffer, ['toString','fill','subarray']);
reset('retry');
const sig = sign(null,'test',key);
if (!cleared(4) || !verify(null,'test',pub,sig)) throw new Error('DER retry');
reset('retry');
const raw = sign(null,'test',{key,dsaEncoding:'ieee-p1363'});
if (!cleared(4) || !verify(null,'test',{key:pub,dsaEncoding:'ieee-p1363'},raw))
    throw new Error('P1363 retry');
for (const undo of restoreWords) undo();
writeFileSync('der',sig);
writeFileSync('raw',raw);
`,
        imports +
            `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const pub = createPublicKey(jwk(${JSON.stringify(vectors[1])}));
const sig = readFileSync('der'), raw = readFileSync('raw');
assert.equal(sig[3],31);
assert.equal(raw.length,64);
assert.equal(raw[0],0);
assert.ok(verify(null,'test',pub,sig));
assert.ok(verify(null,'test',{key:pub,dsaEncoding:'ieee-p1363'},raw));
`,
        { "crypto.mjs": source },
    );
});

test("RSA signatures: MD5 and SHA-1 clear padded messages and schedules even on failure", () => {
    const cases = ["md5", "sha1"].map((name) => [
        name,
        sign(name, message, rsa).toString("hex"),
    ]);
    const source =
        "function randomBytes() { throw new Error('unexpected entropy'); }\n" +
        isolatedCrypto
            .replace("return md5Blocks(", "return observe(md5Blocks, ")
            .replace("return sha1Blocks(", "return observe(sha1Blocks, ") +
        `
let scratch, fail;
export function reset(shouldFail) { scratch = []; fail = shouldFail; }
function observe(blocks, ...arrays) {
    scratch = arrays;
    const result = blocks(...arrays);
    if (fail) throw new Error('digest failure');
    return result;
}
export function cleared() {
    return scratch.length >= 2 && scratch.every(array => array.every(word => word === 0));
}
`;
    run(
        `
import { createPublicKey, verify, reset, cleared } from './crypto.mjs';
import { Buffer } from 'node:buffer';
const pub = createPublicKey({key:${JSON.stringify(publicKey.export({ format: "jwk" }))},format:'jwk'});
const data = Buffer.from('${message.toString("hex")}','hex');
for (const [name,hex] of ${JSON.stringify(cases)}) {
    const sig = Buffer.from(hex,'hex');
    reset(false);
    if (!verify(name,data,pub,sig) || !cleared()) throw new Error(name + ' verification');
    reset(true);
    let error;
    try { verify(name,data,pub,sig); } catch (e) { error = e.message; }
    if (error !== 'digest failure' || !cleared()) throw new Error(name + ' cleanup');
}
`,
        "",
        { "crypto.mjs": source },
    );
});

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
