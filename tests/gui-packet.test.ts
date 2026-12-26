import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { StringDecoder } from "node:string_decoder";
import {
    canRunGuiProbe,
    guiWrapper,
    guiProbeFont,
    guiProbeImage,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiControlProbe } from "./helpers/gui-controls-native.js";
import { guiPointerProbe } from "./helpers/gui-pointer-native.js";

test("GUI textview full, retained and both reflow paths agree on Unicode, flags and clips", () => {
    let generation = 0;
    const context: any = {
        TextEncoder,
        TextDecoder,
        process: { execPath: "/app/textview" },
        performance: { now: () => 0 },
        __nonaIoLoop() {},
        guiNative(p: Uint32Array) {
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = ++generation;
            }
            return 0;
        },
    };
    runInNewContext(
        guiWrapper +
            "\nglobalThis.api={Window,Element,state,acceptControlState};",
        context,
    );
    const { Window, Element, state, acceptControlState } = context.api;
    const view = new Element("textview", {
            text: '{\n"текст":"🐈"\n}',
            width: "fill",
            height: 140,
        }),
        label = new Element("text", { text: "state", height: 20 }),
        clipped = new Element(
            "column",
            { x: -12.5, width: 280, clip: true, scroll: true },
            [view],
        ),
        root = new Element("column", { padding: 5.5 }, [clipped, label]),
        w = new Window().setRoot(root).open();
    function decoded(p: Uint32Array) {
        const bytes = new Uint8Array(p.buffer),
            records: unknown[] = [];
        for (let i = 0; i < p[10]!; i++) {
            const at = 640 + i * 128,
                d = new DataView(p.buffer, at, 128),
                row: unknown[] = [d.getUint32(0, true)];
            for (let j = 0; j < 14; j++)
                row.push(d.getFloat64(8 + j * 8, true));
            for (const field of [4, 120, 124]) {
                const offset = d.getUint32(field, true);
                row.push(
                    offset
                        ? new TextDecoder().decode(
                              bytes.subarray(offset, bytes.indexOf(0, offset)),
                          )
                        : "",
                );
            }
            records.push(row);
        }
        return records;
    }
    const epoch = state(view).epoch;
    for (const action of [
        () => view.update({ editable: false, wrap: false }),
        () => view.update({ text: "Ж\n🐈".repeat(2000), wrap: true }),
        () => clipped.update({ scrollX: 13.25, scrollY: 27.5 }),
        () => {
            acceptControlState(view, { code: 5, text: "界".repeat(8000) });
            w._width = 222.5;
            w._render(true);
        },
        () => {
            w._scene = { ...w._scene, layoutPlan: null };
            w._height = 177.5;
            w._render(true);
        },
        () => root.setChildren([label, clipped]),
        () => view.update({ text: "", editable: true, wrap: false }),
    ]) {
        const previous = w._scenePacket,
            saved = previous.slice();
        action();
        const actual = decoded(w._scenePacket),
            bounds = { ...view.bounds };
        assert.deepEqual(previous, saved, "previous packet remains immutable");
        assert.equal(state(view).epoch, epoch);
        w._render(false, true);
        assert.deepEqual(
            decoded(w._scenePacket),
            actual,
            "fresh serialization is the oracle",
        );
        assert.deepEqual({ ...view.bounds }, bounds);
        assert.equal(actual.filter((row: any) => row[0] === 13).length, 1);
    }
    w.dispose();
});

for (const stress of [false, true]) {
    test(
        `GUI textview opcode writes all fourteen operands (GC stress ${stress})`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `const buffer=new ArrayBuffer(320),p=new Uint32Array(buffer,64,32),args=[1,2,-3.5,4,240,120,0,1,5,0,0,200,100,3];
if(!globalThis.guiWriteRecord(p,0,13,args))throw Error('unsupported');
const view=new DataView(buffer,64,128);if(view.getUint32(0,true)!==13)throw Error('opcode');
for(let i=0;i<14;i++)if(view.getFloat64(8+i*8,true)!==args[i])throw Error('operand');
const session=new Uint32Array(6144);session[0]=1;session[3]=640;session[4]=480;
// Creation requires the same positive minimum dimensions as Window's default.
session[10]=1;session[11]=1;
if(globalThis.guiNative(session)!==0)throw Error('open');
let revision=0;
function scene(text,flags){
 const bytes=new TextEncoder().encode(text),p=new Uint32Array(Math.ceil((769+bytes.length)/4));
 p[0]=6;p[1]=session[1];p[2]=session[2];p[10]=1;p[11]=p.byteLength;
 const values=[1,1,0,0,240,120,0,1,++revision,0,0,240,120,flags];
 if(!globalThis.guiWriteRecord(p.subarray(160),0,13,values))throw Error('writer');
 p[161]=768;new Uint8Array(p.buffer).set(bytes,768);return p;
}
if(globalThis.guiNative(scene('Привет\\n🐈',3))!==0)throw Error('valid textview');
for(const text of ['x'.repeat(8000),'x'.repeat(8001),'界'.repeat(65535),'🐈'.repeat(32767)+'Ж']){
 const before=globalThis.guiControlStat(8);
 if(globalThis.guiNative(scene(text,3))!==0||globalThis.guiControlStat(8)!==before+1)throw Error('valid textview boundary');
}
const sets=globalThis.guiControlStat(8);
for(const candidate of [scene('seed',4),scene('seed',1.5),scene('x'.repeat(65536),3),scene('🐈'.repeat(32768),3)])
 if(globalThis.guiNative(candidate)!==-3||globalThis.guiControlStat(8)!==sets)throw Error('invalid packet changed buffer');
session[0]=2;if(globalThis.guiNative(session)!==0)throw Error('close');
console.log('textview packet true');`;
            const run = runGuiProbe(guiControlProbe(source, stress));
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr + run.stdout);
            assert.equal(run.stdout, "textview packet true\n");
        },
    );
}

test(
    "GUI fused ASCII line encoding queries without mutation and preserves the UTF-8 fallback",
    { skip: !canRunGuiProbe },
    () => {
        const source = `import {Buffer} from 'node:buffer';
const pack=globalThis.guiPackLines,encoder=new TextEncoder(),hex=p=>Buffer.from(p.buffer,p.byteOffset,p.byteLength).toString('hex');
let checked=0;
for(const text of ['', '\\n', 'a\\n\\n', 'ab\\nc', 'a'.repeat(4096),'a\\n'.repeat(31)]){
 const encoded=encoder.encode(text),count=text.split('\\n').length,start=640+count*128,words=Math.ceil((start+encoded.length+1)/4),buffer=new ArrayBuffer(words*4+128),packet=new Uint32Array(buffer,64,words);
 const raw=new Uint8Array(buffer);raw.fill(193);const saved=hex(packet);
 if(!pack(packet,0,count,start,encoded.length,text,true)||hex(packet)!==saved)throw Error('query');
 const expected=new Uint32Array(words);expected.set(packet);new Uint8Array(expected.buffer).set(encoded,start);new Uint8Array(expected.buffer)[start+encoded.length]=0;
 if(!pack(expected,0,count,start,encoded.length)||!pack(packet,0,count,start,encoded.length,text)||hex(expected)!==hex(packet)||raw[0]!==193||raw[raw.length-1]!==193)throw Error('ASCII bytes');checked++;
}
const packet=new Uint32Array(2048),saved=hex(packet);let fallback=0;
for(const [text,count,max]of [['é',1,4],['🐈',1,4],['é',1,4],['\\ud800',1,4],['\\udc00',1,4],['a\\nb',1,4],['abc',2,4],['abc',1,2],['a\\0b',1,4]]){
 if(pack(packet,0,count,640+count*128,max,text)||hex(packet)!==saved)throw Error('fallback mutation');fallback++;
}
console.log('ASCII',checked,fallback);`;
        const result = runGuiProbe(guiControlProbe(source, false));
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "ASCII 6 9\n");
    },
);

test(
    "GUI bounded repeated records preserve untouched fields and exact fractional line positions",
    { skip: !canRunGuiProbe },
    () => {
        const source = `import {Buffer} from 'node:buffer';
const write=globalThis.guiWriteRecord;
const hex=p=>Buffer.from(p.buffer,p.byteOffset,p.byteLength).toString('hex');
let cases=0;
for(const count of [1,2,28,32])for(const step of [0,0.1,26,1048576])for(const baseY of [0.3,-0]){
 const buffer=new ArrayBuffer(64+4096+64),p=new Uint32Array(buffer,64,1024),all=new Uint8Array(buffer);all.fill(193);
 const expected=new Uint8Array(buffer.slice(0)),v=new DataView(expected.buffer,64,4096),args=[-0.125,baseY,7.7,99.9];
 for(let i=0;i<count;i++){v.setUint32(i*128,6,true);for(let j=0;j<4;j++)v.setFloat64(i*128+8+j*8,j===1?args[1]+i*step:args[j],true);}
 if(!write(p,0,6,args,count,step)||hex(all)!==hex(expected))throw Error('repeated record parity');cases++;
}
let rejected=0;const p=new Uint32Array(4096),saved=hex(p);
for(const args of [[p,0,6,[1,2],33,1],[p,0,6,[1,2],-1,1],[p,0,6,[1,2],0.5,1],[p,0,6,[1,2],2,NaN],[p,0,6,[1,2],2,Infinity],[p,127,6,[1,2],2,1]]){
 try{write(...args);}catch(e){if(e instanceof RangeError||e instanceof TypeError)rejected++;}
 if(hex(p)!==saved)throw Error('rejected write mutated packet');
}
console.log('repeated',cases,rejected);`;
        const result = runGuiProbe(guiControlProbe(source, false));
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "repeated 32 6\n");
    },
);

test(
    "GUI bounded LF packing preserves complete records and offset views in ordinary compiled code",
    { skip: !canRunGuiProbe },
    () => {
        const source = `import {Buffer} from 'node:buffer';
const pack=globalThis.guiPackLines,encoder=new TextEncoder();
function hex(v){return Buffer.from(v.buffer,v.byteOffset,v.byteLength).toString('hex');}
function reference(packet,index,count,start,length){
 const raw=new Uint8Array(packet.buffer,packet.byteOffset,packet.byteLength);
 let n=1;packet[161+index*32]=start;
 for(let i=0;i<length;i++)if(raw[start+i]===10){
  if(n===count)return false;
  raw[start+i]=0;packet[161+(index+n++)*32]=start+i+1;
 }
 return n===count;
}
let cases=0,good=true;
for(const text of ['', '\\n', '\\n\\n', 'a\\n', 'aa\\nb\\n', 'a\\nbb\\n', 'é 🐈\\né\\n\\ud800\\n\\udc00', 'x'.repeat(4096), 'a\\n'.repeat(31)+'z'.repeat(4034)]) {
 const encoded=encoder.encode(text),actualCount=text.split('\\n').length;
 for(const count of [actualCount,Math.max(1,actualCount-1),Math.min(32,actualCount+1)]) {
  const index=2,start=640+(index+count)*128+17,words=Math.ceil((start+encoded.length+9)/4),buffer=new ArrayBuffer(words*4+128);
  const all=new Uint8Array(buffer);all.fill(193);
  const packet=new Uint32Array(buffer,64,words);
  for(let i=0;i<packet.length;i++)packet[i]=i*7919;
  const raw=new Uint8Array(buffer,64,words*4);raw.set(encoded,start);raw[start+encoded.length]=0;
  const expected=new Uint32Array(words);expected.set(packet);
  const prefix=hex(all.subarray(0,64)),suffix=hex(all.subarray(64+words*4));
  const want=reference(expected,index,count,start,encoded.length),got=pack(packet,index,count,start,encoded.length);
  good=good&&got===want&&hex(packet)===hex(expected)&&hex(all.subarray(0,64))===prefix&&hex(all.subarray(64+words*4))===suffix;
  cases++;
 }
}
console.log('packing',cases,good);
let rejected=0;
const p=new Uint32Array(2048);
for(const args of [[],[p], [new Uint8Array(8192),0,1,768,0], [new DataView(p.buffer),0,1,768,0], [p,-1,1,768,0], [p,0,33,5000,0], [p,0,1,768,4097], [p,0,1,767,0], [p,0,1,8192,0], [p,0,1,768,NaN], [p,0,1,768,0.5], [p,Infinity,1,768,0], [p,16383,2,768,0], [new Uint32Array(new ArrayBuffer(8192,{maxByteLength:16384})),0,1,768,0]]) {
 try {pack(...args);}catch(e){if(e instanceof TypeError||e instanceof RangeError)rejected++;}
}
console.log('rejected',rejected);`;
        const result = runGuiProbe(guiControlProbe(source, false));
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "packing 27 true\nrejected 14\n");
    },
);

test(
    "GUI bounded packing rolls back native recording failure before retry in ordinary compiled code",
    { skip: !canRunGuiProbe },
    () => {
        const source = `import {Buffer} from 'node:buffer';
${guiWrapper}
globalThis.__nonaIoLoop=()=>{};
const label=new Element('text',{text:'aa\\nb\\n',height:780}),entry=new Element('entry',{text:'gateway🐈x'}),window=new Window();
window.setRoot(new Element('column',{},[label,entry])).open();
const previous=window._scenePacket,priorScene=window._scene,props=label.properties,epoch=state(entry).epoch;
const hex=p=>Buffer.from(p.buffer,p.byteOffset,p.byteLength).toString('hex'),saved=hex(previous),metadata=JSON.stringify([...priorScene.textRecords]);
let failed=false;try{label.update({text:'a\\nbb\\n'});}catch(e){failed=true;}
console.log('rollback',failed,window._scenePacket===previous,window._scene===priorScene,label.properties===props,hex(previous)===saved,JSON.stringify([...priorScene.textRecords])===metadata,state(entry).epoch===epoch);
label.update({text:'a\\nbb\\n'});
console.log('retry',label.properties.text==='a\\nbb\\n',window._scenePacket!==previous,hex(previous)===saved,state(entry).epoch===epoch);
window.dispose();`;
        const result = runGuiProbe(
            guiControlProbe(source, false, {
                failSecondRecording: true,
                fixedClock: true,
            }),
        );
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout,
            "rollback true true true true true true true\nretry true true true true\n",
        );
    },
);

function scrolledDesktopSource(wrapper: string, geometry = "") {
    // Related subprocesses compare every packet byte, including asset strings.
    const sample = readFileSync("site/samples/gui.linux.mjs", "utf8").replace(
            /^import .*;\r?\n/gm,
            "",
        ),
        setup = sample
            .slice(0, sample.indexOf("// A real child"))
            .replace(
                '"gui-assets/Abel-Regular.ttf"',
                JSON.stringify(guiProbeFont),
            )
            .replace('"gui-assets/pixels.png"', JSON.stringify(guiProbeImage)),
        stdout = sample.slice(
            sample.indexOf("const logDecoder"),
            sample.indexOf("const timer"),
        );
    return `import {StringDecoder} from 'node:string_decoder';import {Buffer} from 'node:buffer';
${wrapper}
globalThis.__nonaIoLoop=()=>{};
const callbacks={},child={stdout:{on(name,callback){callbacks[name]=callback;}},on(){},kill(){}};
${setup}
${stdout}
function hex(p){return Buffer.from(p.buffer,p.byteOffset,p.byteLength).toString('hex');}
function decoded(p){
 const raw=new Uint8Array(p.buffer),v=new DataView(p.buffer),records=[];
 const string=at=>{const n=v.getUint32(at,true);return n?new TextDecoder().decode(raw.subarray(n,raw.indexOf(0,n))):'';};
 for(let i=0;i<p[10];i++){const at=640+i*128,row=[v.getUint32(at,true)];for(let j=0;j<14;j++)row.push(v.getFloat64(at+8+j*8,true));row.push(string(at+4),string(at+120),string(at+124));records.push(row);}
 return JSON.stringify(records);
}
let next=0,checks=0;
function check(action,fresh=true){
 const previous=window._scenePacket,saved=hex(previous),scene=window._scene,metadata=JSON.stringify([...scene.textRecords]);
 action();const candidate=window._scenePacket,actual=decoded(candidate),bounds=JSON.stringify(root.bounds),epoch=state(input).epoch;
 if(fresh)window._render();
 if(fresh) {
  const expected=decoded(window._scenePacket);
  if(actual!==expected) {
   const left=JSON.parse(actual),right=JSON.parse(expected);
   let index=0;while(index<left.length&&index<right.length&&JSON.stringify(left[index])===JSON.stringify(right[index]))index++;
   throw Error('packet render parity '+JSON.stringify({check:checks,width:window._width,height:window._height,index,actual:left[index],expected:right[index]}));
  }
 }
 if(bounds!==JSON.stringify(root.bounds)||epoch!==state(input).epoch||hex(previous)!==saved||JSON.stringify([...scene.textRecords])!==metadata)throw Error('packet state parity '+checks);
 checks++;console.log('receipt',checks,hex(candidate));
}
function data(end){let chunk='';while(next<end)chunk+='service stdout '+next+++'\\n';callbacks.data(Buffer.from(chunk));}
// Artifact 15443441681, PID 4761: actual separate delivery boundaries, edits,
// activation and scrolled 28-line log before the genuine 585-line resize.
for(const end of [24,69,120,155,184,217,251,284,310,344,373,397,425,459,484,511]) {
 data(end);if([24,120,155].includes(end))activate();
 if([284,344,425,484].includes(end))acceptControlState(input,{code:5,text:[284,425].includes(end)?'gateway🐈':'gateway🐈x'});
 if(end===511)scrollLog();
}
window._scaleFactor=2;
check(()=>data(559));check(()=>data(585));
check(()=>{window._width=820;window._height=700;window._render(true);});
${geometry}
for(const value of ['aa\\nb\\n','a\\nbb\\n','a\\n\\nb','é 🐈\\né\\n\\ud800\\n','x'.repeat(4200)+'\\nlast','a\\n'.repeat(33),''])check(()=>logText.update({text:value}));
check(()=>activate());
console.log('complete',checks,lines,log.properties.scrollY,input.properties.text,root.bounds.width,log.bounds.width);
window.dispose();`;
}

test("GUI scrolled packet fixture preserves all bytes across POSIX executable directories", () => {
    let previous: string | undefined;
    for (const suffix of ["AAAAAA", "BBBBBB"]) {
        const output: string[] = [];
        runInNewContext(
            scrolledDesktopSource(guiWrapper).replace(/^import .*;\r?\n/gm, ""),
            {
                Buffer,
                StringDecoder,
                TextEncoder,
                TextDecoder,
                process: {
                    execPath:
                        "/home/runner/work/nona/nona/work/gui-probe-" +
                        suffix +
                        "/probe",
                    pid: 42,
                },
                performance: { now: () => 0 },
                console: {
                    log: (...args: unknown[]) => output.push(args.join(" ")),
                },
                guiNative(packet: Uint32Array) {
                    if (packet[0] === 1) {
                        packet[1] = 0;
                        packet[2] = 1;
                    }
                    return 0;
                },
            },
        );
        const receipts = output.filter((line) =>
            /^(receipt|complete)/.test(line),
        );
        assert.equal(receipts.length, 12);
        assert.equal(receipts.at(-1), "complete 11 585 104 gateway🐈x 820 788");
        if (previous)
            assert.ok(
                receipts.join("\n") === previous,
                "all eleven complete packets must match across POSIX executable prefixes",
            );
        else previous = receipts.join("\n");
    }
});

test(
    "GUI bounded packing matches complete scrolled desktop reflow and interleaved updates in ordinary compiled code",
    { skip: !canRunGuiProbe },
    () => {
        const receipts: string[] = [];
        for (const native of [false, true]) {
            const wrapper = native
                ? guiWrapper
                : guiWrapper.replace(
                      /const packSceneLines =[\s\S]*?null;/,
                      "const packSceneLines = null;",
                  );
            const result = runGuiProbe(
                guiControlProbe(scrolledDesktopSource(wrapper), false, {
                    fixedClock: true,
                }),
            );
            assert.equal(result.error, undefined);
            assert.equal(result.status, 0, result.stderr + result.stdout);
            assert.match(
                result.stdout,
                /complete 11 585 104 gateway🐈x 820 788/,
            );
            receipts.push(
                result.stdout
                    .split("\n")
                    .filter((line) => /^(receipt|complete)/.test(line))
                    .join("\n"),
            );
        }
        assert.equal(receipts[1], receipts[0]);
    },
);

test(
    "GUI geometry plans match shared reflow across real sizes and mutations in ordinary compiled code",
    { skip: !canRunGuiProbe },
    () => {
        const geometry = `
for(const [width,height,scale] of [[820,650,1],[760,700,2],[410.125,333.3,1.25],[32,0,1],[31.999999999999996,650,2],[760,650,1],[820,700,2]])
 check(()=>{window._width=width;window._height=height;window._scaleFactor=scale;window._render(true);},width===820&&height===700);
check(()=>root.update({padding:[2.1,3.2,4.3,5.4],gap:0.1,align:'center',justify:'end',clip:true}));
check(()=>status.update({text:'auto\\n\\n🐈\\n',height:'auto',lineHeight:13.3}));
check(()=>{const row=root.children[1];row.setChildren(row.children.reverse());});
check(()=>{acceptControlState(input,{code:5,text:'new 🐈'});window._width=333.3;window._render(true);});
check(()=>log.update({scrollX:0.1,scrollY:7.3}));
if(log.properties.scrollY!==7.3)throw Error('scroll offset after a shared resize '+log.properties.scrollY);
check(()=>log.setChildren([new Element('text',{text:'replacement\\n\\n',height:33.3})]));
if(log.properties.scrollY!==0)throw Error('shortened content did not clamp the scroll offset '+log.properties.scrollY);
check(()=>{window._height=104.1;window._render(true);});
check(()=>{window._scene={...window._scene,layoutPlan:null};window._width=600.5;window._render(true);});
check(()=>{root.update({padding:0,align:'stretch',justify:'start'});root.setChildren([
 new Element('column',{padding:[0.1,0,0.2,0]},[new Element('entry',{text:'padding',padding:[0.1,0.2,0.2,0.1]})]),
 new Element('text',{text:'fill',height:'fill'})]);});
check(()=>{window._width=301.125;window._height=220.25;window._render(true);});
`;
        const receipts: string[] = [];
        for (const planned of [false, true]) {
            const wrapper = planned
                ? guiWrapper
                : guiWrapper.replace(
                      "if (retained && retained.layoutPlan)",
                      "if (false)",
                  );
            const result = runGuiProbe(
                guiControlProbe(
                    scrolledDesktopSource(wrapper, geometry),
                    false,
                    { fixedClock: true },
                ),
            );
            assert.equal(result.error, undefined);
            assert.equal(
                result.status,
                0,
                result.stderr +
                    result.stdout
                        .split("\n")
                        .filter((line) => !line.startsWith("receipt "))
                        .join("\n"),
            );
            assert.match(
                result.stdout
                    .split("\n")
                    .find((line) => line.startsWith("complete ")) || "",
                /complete 28 585 0 new 🐈 301.125/,
            );
            receipts.push(
                result.stdout
                    .split("\n")
                    .filter((line) => /^(receipt|complete)/.test(line))
                    .join("\n"),
            );
        }
        assert.equal(
            receipts[1],
            receipts[0],
            "every owned packet byte agrees with the original reflow interpreter",
        );
    },
);

test(
    "GUI layered canvas dimensions must be paired before recording",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}
const entry=new Element('entry',{width:90,height:45});
const upperPaint=new Element('drawing',{width:90,height:45,background:'#ff0000'});
const root=new Element('stack',{},[entry,upperPaint]);
const w=new Window({stacking:'scene'}).setRoot(root).open();
const packet=w._scenePacket;
if(!packet[16]||!packet[17]||guiStat(8)!==2||guiControlStat(248)!==entry.id)
    throw Error('missing layer above entry');
for(const word of [16,17]){
    const invalid=packet.slice();
    invalid[word]=0;
    if(native(invalid)!==-3)throw Error('unpaired dimension at word '+word);
    if(guiStat(8)!==2||guiStat(9)!==0)throw Error('changed committed recordings');
}
w.dispose();
if(guiStat(9)!==2)throw Error('recording cleanup');
console.log('paired');`;
        const result = runGuiProbe(
            guiPointerProbe(source, false, { layered: true }),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "paired\n");
    },
);

test(
    "GUI native appearance records must follow one matching control even on repaint",
    { skip: !canRunGuiProbe },
    () => {
        const result = runGuiProbe(
            guiControlProbe(
                guiWrapper +
                    `
const entry=new Element('entry',{appearance:{color:'#abcdef'}});
const w=new Window().setRoot(new Element('column',{},[entry,new Element('button')])).open();
const packet=w._scenePacket;
let style=160;
while(style<packet.length&&packet[style]!==18)style+=32;
if(style>=packet.length||packet[style-32]!==11||packet[style+32]!==10)throw Error('order');
function reject(p){
 for(const repaint of [0,1]){
   p[12]=repaint;
   if(globalThis.guiNative(p)!==-3)throw Error('malformed style');
 }
}
for(const prev of [3,15,18]){
 const p=packet.slice();p[style-32]=prev;reject(p);
}
for(const field of [1,2,4,6,30]){
 const p=packet.slice();p[style+field]=field===1?0:1;reject(p);
}
const first=packet.slice();first.copyWithin(160,style,style+32);reject(first);
const duplicate=packet.slice();duplicate.copyWithin(style+32,style,style+32);reject(duplicate);
w.dispose();console.log('validated');
`,
                false,
            ),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(result.stdout, "validated\n");
    },
);
