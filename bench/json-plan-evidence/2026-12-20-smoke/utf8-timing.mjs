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

// Fixture creation and warmup are outside serialization timing.
let output;for(let i=0;i<2;i++)output=stringifyToBuffer(value);
const iterations=Number(process.env.JP_ITERATIONS||1);
const start=performance.now();
for(let i=0;i<iterations;i++)output=stringifyToBuffer(value);
const elapsedMs=performance.now()-start;
console.log(JSON.stringify({elapsedMs,iterations,perCallMs:elapsedMs/iterations,units:output.length}));
