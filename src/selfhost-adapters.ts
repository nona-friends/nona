import type { Target } from "./target.js";

/**
 * `randomBytes(size)`: OS entropy through nona:ffi (BCryptGenRandom on
 * Windows, /dev/urandom elsewhere). Shared by the compiler's own services and
 * the public node:crypto module. The returned array can become key storage,
 * so create partial-read views without calling application wrappers.
 */
export function entropySource(target: Target): string {
    return target.startsWith("win32-")
        ? String.raw`
import {define} from 'nona:ffi';
const random=define('bcrypt.dll','BCryptGenRandom','i32(ptr,buf,u32,u32)');
function randomBytes(size){const bytes=new Uint8Array(size);if(size&&random(null,bytes,size,2)!==0)throw new Error('Cannot obtain OS entropy');return bytes;}
`
        : String.raw`
import {define} from 'nona:ffi';
const open=define('syscall','${target === "linux-arm64" ? "56" : target === "linux-x64" ? "2" : "5"}','${target === "linux-arm64" ? "i64(i64,buf,i64,i64)" : "i64(buf,i64,i64)"}');
const read=define('syscall','${target === "linux-arm64" ? "63" : target === "linux-x64" ? "0" : "3"}','i64(i64,buf,i64)');
const close=define('syscall','${target === "linux-arm64" ? "57" : target === "linux-x64" ? "3" : "6"}','i64(i64)');
const entropyView=Function.prototype.call.bind(Uint8Array.prototype.subarray);
function randomBytes(size){
 const path=new TextEncoder().encode('/dev/urandom\0'),fd=${target === "linux-arm64" ? "open(-100,path,0,0)" : "open(path,0,0)"};
 if(fd<0)throw new Error('Cannot open OS entropy source');
 try{
  const bytes=new Uint8Array(size);
  let at=0;
  while(at<size){
   const count=read(fd,entropyView(bytes,at),size-at);
   if(count===-4)continue;
   if(count<=0)throw new Error('Cannot read OS entropy');
   at+=count;
  }
  return bytes;
 }finally{close(fd);}
}
`;
}

/** Private compiler services; these are not a public node:crypto provider. */
export function compilerCryptoSource(target: Target): string {
    const entropy = entropySource(target);
    return (
        entropy +
        String.raw`
import {sha256} from './backend/macho/sha256.js';
export function createHash(algorithm){
 if(algorithm!=='sha256')throw new Error('Unsupported compiler hash: '+algorithm);
 const chunks=[];let length=0,finished=false;
 return {update(value){if(finished)throw new Error('Hash already finalized');const bytes=typeof value==='string'?new TextEncoder().encode(value):Uint8Array.from(value);chunks.push(bytes);length+=bytes.length;return this;},
 digest(encoding){if(finished)throw new Error('Hash already finalized');finished=true;const input=new Uint8Array(length);let at=0;for(const chunk of chunks){input.set(chunk,at);at+=chunk.length;}const output=sha256(input);return encoding==='hex'?Buffer.from(output).toString('hex'):Buffer.from(output);}};
}
export function randomUUID(){const bytes=randomBytes(16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const text=Buffer.from(bytes).toString('hex');return text.slice(0,8)+'-'+text.slice(8,12)+'-'+text.slice(12,16)+'-'+text.slice(16,20)+'-'+text.slice(20);}
`
    );
}

export function compilerHomeSource(target: Target): string {
    if (target.startsWith("win32-"))
        return String.raw`
import {define} from 'nona:ffi';
const current=define('kernel32.dll','GetCurrentProcess','ptr()');
const openToken=define('advapi32.dll','OpenProcessToken','bool(ptr,u32,buf)');
const profile=define('userenv.dll','GetUserProfileDirectoryW','bool(ptr,buf,buf)');
const close=define('kernel32.dll','CloseHandle','bool(ptr)');
export function homedir(){
 if(process.env.USERPROFILE)return process.env.USERPROFILE;
 const token=new Uint8Array(8);if(!openToken(current(),8,token))throw new Error('Cannot query the current profile');
 const handle=Number(new DataView(token.buffer).getBigUint64(0,true));
 try{const data=new Uint16Array(32768),size=new Uint32Array([data.length]);if(!profile(handle,data,size))throw new Error('Cannot query the current profile directory');let path='';for(let i=0;i<size[0]&&data[i];i++)path+=String.fromCharCode(data[i]);return path;}finally{close(handle);}
}
`;
    return String.raw`
import {readFileSync} from 'node:fs';
export function homedir(){
 if(process.env.HOME)return process.env.HOME;
 const uid=process.getuid();for(const line of readFileSync('/etc/passwd','utf8').split('\n')){const fields=line.split(':');if(Number(fields[2])===uid&&fields[5])return fields[5];}
 throw new Error('Cannot determine compiler cache home; set NONA_CACHE_DIR');
}
`;
}

/** File URL construction needed for compiler coverage output. */
export const compilerUrlSource = String.raw`
import {resolve} from 'node:path';
export function pathToFileURL(value){
 let path=resolve(value),host='';
 if(process.platform==='win32'){
  path=path.replaceAll('\\','/');
  if(path.startsWith('//')){const end=path.indexOf('/',2);host=path.slice(2,end<0?undefined:end).toLowerCase();path=end<0?'/':path.slice(end);}
  else path='/'+path;
 }
 path=new TextDecoder().decode(new TextEncoder().encode(path));
 const encoded=encodeURI(path).replaceAll('#','%23').replaceAll('?','%3F').replaceAll('~','%7E');
 return {href:'file://'+host+encoded};
}
`;

/** Native node:fs lacks the descriptor reads, fsync and directory handles needed
 * for validated atomic stage storage. Preserve the legacy runtime-base cache.
 */
export const compilerStageCacheSource = String.raw`
export function buildStageCache(){
 const names=['runtime-base','parsing','resolution','binding','lowering','optimization','emitted-fragments'];
 const reason=process.env.NONA_CACHE==='0'?'disabled':'unsupported-host';
 return {supported:false,evidenceBytesRead:0,recordRead(){},flushHistory(){},
 cleanup(){return {scanned:0,removed:0,bytesRemoved:0,incomplete:false}},
 statistics(){return Object.fromEntries(names.map(name=>[name,{hits:0,misses:0,bypasses:1,reasons:{[reason]:1},bytesRead:{source:0,metadata:0,cache:0}}]))}};
}
`;
