import {writeFileSync} from 'node:fs';
import {Buffer} from 'node:buffer';
import {stringifyToBuffer} from 'nona:json';

const name=process.env.JP_CASE, count=Number(process.env.JP_COUNT), width=Number(process.env.JP_WIDTH||0);
const records=[];
if(name==='events'){
 for(let i=0;i<count;i++)records.push({
  id:i,cameraId:i%64,timestamp:1700000000000+i,
  type:i%2===0?'motion':'heartbeat',confidence:(i%101)/100,active:i%3===0
 });
}else if(name==='alternating'){
 for(let i=0;i<count;i++)records.push(i%2?{other:i,last:'中'}:{first:i,last:'😀'});
}else if(name==='polymorphic'||name==='unique'){
 for(let i=0;i<count;i++){const o={};o['shape'+(name==='unique'?i:i%128)]=i;o.tail='é';records.push(o)}
}else if(name==='long-keys'){
 const key='long"\\\\\\n中😀'.repeat(256);
 for(let i=0;i<count;i++){const o={};o[key]=i;o[key+'tail']=undefined;o.last=i;records.push(o)}
}else if(name==='width'){
 for(let i=0;i<count;i++){const o={};for(let k=0;k<width;k++)o['key'+k]=i+k;records.push(o)}
}else if(name==='nested'){
 for(let i=0;i<count;i++)records.push({id:i,data:{label:'é中😀',values:[i,null,true]},omitted:undefined});
}else if(name==='generic'){
 for(let i=0;i<count;i++){const o={first:i,middle:undefined,last:'é'};Object.defineProperty(o,'getter',{enumerable:true,get(){return 7}});records.push(o)}
}else if(name==='numbers'){
 for(let i=0;i<count;i++)records.push(i%101);
}else if(name!=='string')throw new Error('unknown fixture');
const value=name==='string'?'ascii'.repeat(count/5):records;

const native=globalThis.__nonaMemoryDiagnostic;
if(!native)throw new Error('diagnostics missing');
const names=["managedAccounted","nativeRequested","mapped","managedAllocations","managedRequestedTotal","nativeAllocations","builderGrowths","builderCopied","builderCurrent","builderOldNewPeak","builderFinalOverlapPeak","finalCopied","accountedPeak","peakManaged","peakNative","peakBuilder","mappedPeak","graphManaged","graphNative","graphStrings","censusScratch","allocatedRequested","allocatedRounded","largeCacheBytes","staleUnsweptRequested","unreachableRequested","unreachableRounded","nativePrefixBytes","peakPrefixBytes","jsonPlanBuilds","jsonPlanHits","jsonPlanCurrent","jsonPlanPeak","jsonPlanMisses","jsonPlanShapeWalks","jsonPlanKeyQuotes","jsonPlanRetainedCurrent","jsonPlanRetainedPeak"], words=new Uint32Array(76);
function snapshot(){native(words,0);const v={};for(let i=0;i<names.length;i++)v[names[i]]=words[i*2]+words[i*2+1]*4294967296;return v}
const before=snapshot();native(words,1);
console.error('@json-memory '+JSON.stringify({event:'begin',phase:'stringify',at:Date.now()}));
native(words,1);
const output=stringifyToBuffer(value);
native(words,0);
// Copy counters before emitting, which can itself serialize diagnostic objects.
const counters={};for(let i=0;i<names.length;i++)counters[names[i]]=words[i*2]+words[i*2+1]*4294967296;
console.error('@json-memory '+JSON.stringify({event:'end',phase:'stringify',at:Date.now(),before:counters}));
console.log(JSON.stringify({before,counters,units:output.length}));
