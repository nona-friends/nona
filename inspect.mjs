import {compileToIR,compile} from './dist/src/compiler.js';
import fs from 'node:fs';
for (let g of ['first','second','third']){
let fileName='bench/fast6/'+g+'/suite.js', source=fs.readFileSync(fileName,'utf8');
let {functions}=compileToIR(source,fileName,undefined,'linux-x64',{inline:true,arrayPipelines:true});
for(let f of functions) if(process.argv.slice(2).includes(f.name)){
console.log(f.name,f.id, f.localCount);for(let b of f.blocks) console.log(b.id,...b.operations.map(o=>JSON.stringify(o)),JSON.stringify(b.terminator))
}
if(process.argv.includes('asm')){
let r=compile(source,{fileName,target:'linux-x64',printAsm:true});if(!r.ok)throw Error(JSON.stringify(r.diagnostics));for(let f of functions){let a=r.assembly.split(f.id+':\n')[1]?.split(f.id+'.end:')[0];let n=x=>a?.split(x).length-1; if(n('call rt.typedLoopGuard')||n('vzeroupper')||n('recordPush'))console.log(g,f.name,f.id,n('call rt.typedLoopGuard'),n('vzeroupper'),n('recordPush'));if(process.argv.includes(f.name))fs.writeFileSync(f.name+'.tmp',a)}
}
}
