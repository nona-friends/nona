import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import {
    guiManagedSource,
    guiWrapper,
    canRunGuiProbe,
    runGuiProbe,
} from "./helpers/gui-native.js";
import { guiPointerProbe } from "./helpers/gui-pointer-native.js";
import { GuiPointer as P } from "../src/runtime/gui-pointer.js";

function managed() {
    let poller: any,
        generation = 0,
        failure = 0;
    const packets: Uint32Array[] = [];
    const context: any = {
        TextEncoder,
        TextDecoder,
        process: { execPath: "/app/demo" },
        performance: { now: () => 0 },
        __nonaIoLoop(p: any) {
            poller = p;
        },
        __nonaGui(p: Uint32Array) {
            if (p[0] === 1) {
                p[1] = 0;
                p[2] = ++generation;
            }
            if (p[0] === 6) {
                if (failure) {
                    failure = 0;
                    return -6;
                }
                packets.push(p.slice());
            }
            return 0;
        },
    };
    runInNewContext(
        guiManagedSource +
            "\nglobalThis.api = {Window, Element, state, deliverEvent};",
        context,
    );
    return {
        ...context.api,
        packets,
        fail() {
            failure = 1;
        },
        get poller() {
            return poller;
        },
    };
}

function hits(packet: Uint32Array) {
    const out: number[][] = [];
    const scalars = new Float64Array(
        packet.buffer,
        0,
        Math.floor(packet.byteLength / 8),
    );
    for (let i = 0; i < packet[10]!; i++)
        if (packet[160 + i * 32] === 15)
            out.push(Array.from(scalars.slice(81 + i * 16, 88 + i * 16)));
    return out;
}

test(
    "layered pointer capture survives control reorder and failed staging",
    { skip: !canRunGuiProbe },
    () => {
        const source =
            guiWrapper +
            `
function check(v,label){if(!v)throw Error(label);}
const entry=new Element('entry',{width:90,height:45,text:'keep'});
const cover=new Element('drawing',{width:40,height:40,pointerEvents:true,dragCapture:true,background:'#ff0000'});
const passive=new Element('drawing',{width:90,height:45,background:'#00000080'});
const disabled=new Element('button',{width:90,height:45,enabled:false});
const root=new Element('stack',{width:90,height:45},[entry,cover,passive]);
const w=new Window({stacking:'scene'}).setRoot(root).open();
const sets=guiControlStat(8);
check(guiStat(8)===2 && guiControlStat(256)===2 && guiControlStat(248)===entry.id,'layer anchor');
check(!guiPointer(1,50,5,0,0),'passive over entry');
check(!guiPointer(2,10,5,9,0),'popup owns input');
check(guiPointer(2,10,5,1,0),'active over entry');
const invalid=new Uint32Array(w._scenePacket),live=guiPointerState(${P.table});
for(let i=0;i<invalid[10];i++)if(invalid[160+i*32]===15)
    new DataView(invalid.buffer).setFloat64(648+128*i,0,true);
check(native(invalid)<0 && guiPointerState(${P.table})===live,'late hit validation');
check(guiStat(8)-guiStat(9)===2 && guiControlStat(256)===2,'discard candidate layers');
guiPointerSignal(3);
let failed=false;
try {root.setChildren([cover,entry,disabled,passive]);} catch(e) {failed=true;}
check(failed && guiPointerState(${P.capture})===cover.id && guiControlStat(256)===2,'rollback');
root.setChildren([cover,entry,disabled,passive]);
check(guiControlStat(248)===disabled.id && guiControlStat(8)===sets,'identity');
check(guiPointer(3,10,5,1,0),'captured release');
check(!guiPointer(2,10,5,1,0),'disabled blocker');
root.setChildren([entry,disabled,cover,passive]);
check(guiPointer(2,10,5,1,0),'reordered overlay');
guiPointer(3,10,5,1,0);
const recordings=guiStat(8);
root.setChildren([entry,cover,disabled,passive]);
check(guiStat(8)===recordings+3 && guiControlStat(248)===entry.id,'alternating layers');
check(!guiPointer(2,10,5,1,0),'passive paint above disabled');
root.setChildren([entry,cover,passive]);
cover.update({x:10.25,y:9.75,width:0.5,height:4.5});
check(guiControlStat(272)===1 && guiControlStat(280)===6,'GTK blocker covers both edges');
check(guiPointer(2,10,9,1,0),'subpixel target');
guiPointer(3,10,9,1,0);
check(guiPointer(2,10,14,1,0),'fractional bottom strip');
guiPointer(3,10,14,1,0);
check(!guiPointer(2,11,10,1,0) && !guiPointer(2,10,15,1,0),'exclusive target edges');
const fractional=new Uint32Array(w._scenePacket);
for(let i=0;i<fractional[10];i++)if(fractional[160+i*32]===15)
    new DataView(fractional.buffer).setFloat64(680+128*i,0.5,true);
check(native(fractional)<0,'unsnapped target rejected');
cover.update({x:0,y:0,width:90,height:100});
root.update({scroll:true});
check(!guiPointer(2,85,5,1,0),'ancestor track above pointer region');
const panel=new Element('stack',{scroll:true,width:70,height:45});
root.setChildren([entry,cover,panel]);
check(guiPointer(2,10,5,1,0),'wheel-only panel preserves pointer eligibility');
guiPointer(3,10,5,1,0);
const track=new Uint32Array(w._scenePacket),before=guiStat(8);
for(let i=0;i<track[10];i++)if(track[160+i*32]===19)
    new DataView(track.buffer).setFloat64(664+128*i,-1,true);
check(native(track)<0 && guiStat(8)===before,'invalid track rejected before recording');
w.close();
check(guiStat(8)===guiStat(9) && guiStat(10)===guiStat(11),'recording ownership');
console.log('layered ok');`;
        const r = runGuiProbe(
            guiPointerProbe(source, false, { layered: true }),
        );
        assert.equal(r.status, 0, r.stderr + r.stdout);
        assert.equal(r.stdout.trim(), "layered ok");
    },
);

test(
    "layered Details gesture crossing the badge leaves the next click to the badge",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}
const details=new Element('button',{x:24,y:228,width:200,height:52,text:'Details'});
const badge=new Element('drawing',{x:24,y:228,width:48,height:52,pointerEvents:true});
const root=new Element('stack',{},[details,badge]);
const w=new Window({width:480,height:360,stacking:'scene'}).setRoot(root).open();
for(const type of ['pointerenter','pointerdown','pointermove','pointerup'])
    badge.on(type,e=>console.log(e.type));
function drain(){let n;do{n=poller.poll(0);for(let i=0;i<n;i++)poller.run(i);}while(n);}
console.log('press',guiPointer(2,74,254,1,0));
console.log('move',guiPointer(1,70,254,0,256));
drain();
console.log('release',guiPointer(3,70,254,1,256));
drain();
guiPointer(2,70,254,1,0);
guiPointer(3,70,254,1,256);
drain();
w.dispose();`;
        const result = runGuiProbe(
            guiPointerProbe(source, false, { layered: true }),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout.replace(/\r/g, ""),
            "press false\nmove false\nrelease false\npointerenter\npointerdown\npointerup\n",
        );
    },
);

test(
    "layered GTK entry selection keeps motion across scene updates until release or cancellation",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}
function check(v,label){if(!v)throw Error(label);}
const entry=new Element('entry',{width:180,height:48,text:'select this text'});
const cover=new Element('drawing',{x:80,width:100,height:48});
const root=new Element('stack',{},[entry,cover]);
const w=new Window({stacking:'scene'}).setRoot(root).open();
check(!guiPointer(2,10,20,1,0),'entry press');
cover.update({pointerEvents:true,dragCapture:true});
check(!guiPointer(1,90,20,0,256),'selection motion');
check(!guiPointer(3,90,20,2,256),'other release');
check(!guiPointer(1,120,20,0,256),'selection continues');
check(!guiPointer(3,120,20,1,256),'selection release');
check(guiPointerState(${P.hover})===cover.id,'hover refreshed');
check(guiPointer(2,120,20,1,0),'drawing press');
check(guiPointer(2,10,20,2,256),'captured secondary press over entry');
check(guiPointer(3,10,20,2,768),'captured secondary release');
check(guiPointer(3,10,20,1,256),'captured release over entry');
check(!guiPointer(2,10,20,1,0),'entry press before cancellation');
guiPointer(16,0,0,0,0);
check(guiPointer(1,90,20,0,0),'motion after broken grab');
check(!guiPointer(2,10,20,3,0),'secondary entry press');
check(!guiPointer(3,90,20,3,1024),'secondary entry release');
check(guiPointer(1,90,20,0,0),'motion after secondary release');
check(!guiPointer(2,10,60,1,0),'empty press');
check(guiPointer(1,90,20,0,256),'empty space does not own motion');
guiPointer(3,90,20,1,256);
w.dispose();`;
        const result = runGuiProbe(
            guiPointerProbe(source, false, { layered: true }),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
    },
);

test("scene pointer eligibility and capture are explicit validated properties", () => {
    const { Element } = managed();
    assert.equal(new Element("stack").properties.pointerEvents, false);
    assert.equal(new Element("text").properties.dragCapture, false);
    for (const properties of [
        { pointerEvents: "auto" },
        { dragCapture: 1 },
        { dragCapture: true },
        { pointerEvents: false, dragCapture: true },
    ])
        assert.throws(
            () => new Element("stack", properties),
            /pointer|capture/i,
        );
    assert.throws(
        () => new Element("button", { pointerEvents: true }),
        /native|pointer/i,
    );
    const panel = new Element("stack", {
        pointerEvents: true,
        dragCapture: true,
    });
    for (const type of [
        "pointerdown",
        "pointerup",
        "pointermove",
        "pointerenter",
        "pointerleave",
    ])
        assert.equal(typeof panel.on(type, () => {}), "function");
    assert.throws(() => panel.on("activate", () => {}));
    assert.throws(() => panel.update({ pointerEvents: false }), /capture/i);
    panel.update({ pointerEvents: false, dragCapture: false });
});

const pointerScene = `
const a=new Element('stack',{width:40,height:30,pointerEvents:true,dragCapture:true});
const b=new Element('stack',{x:10,width:15,height:15,pointerEvents:true});
const control=new Element('button',{x:50,width:25,height:25,text:'native'});
const root=new Element('stack',{width:100,height:50,clip:true},[a,b,control]);
const w=new Window().setRoot(root).open();
function drain(){let n=0;do{n=poller.poll(0);for(let i=0;i<n;i++)poller.run(i);}while(n);}
`;

test(
    "GTK keeps overlapping button presses until both releases in either order",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}${pointerScene}
for(const e of [a,b]) for(const type of ['pointerenter','pointerleave','pointerdown','pointermove','pointerup'])
    e.on(type,v=>console.log(e===a?'a':'b',v.type,v.button));
function forward(type,x,button,modifiers){
    if(guiPointer(type,x,5,button,modifiers))console.log('consumed',type,button);
}
for(const [first,last,held] of [[2,1,256],[1,2,512]]){
    console.log('first',first);
    forward(2,60,2,0);
    forward(1,5,0,512);
    forward(2,5,1,512);
    forward(3,5,first,768);
    forward(1,12,0,held);
    forward(3,12,last,held);
    drain();
}
w.dispose();`;
        const result = runGuiProbe(guiPointerProbe(source, false));
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout.replace(/\r/g, ""),
            "first 2\nb pointerenter 0\nfirst 1\nb pointerleave 0\nb pointerenter 0\n",
        );
    },
);

test(
    "GTK distinguishes extra buttons and resets ownership on cancellation or a fresh press",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}${pointerScene}
function check(v,label){if(!v)throw Error(label);}
check(!guiPointer(2,60,5,1,0),'native primary');
check(!guiPointer(2,5,5,65,256),'extra button');
check(!guiPointer(2,5,5,4294967295,256),'highest button');
check(!guiPointer(2,5,5,65,256),'repeat with other buttons down');
check(!guiPointer(2,5,5,0,256),'zero cannot start a gesture');
for(let i=2;i<=32;i++)check(!guiPointer(2,5,5,i,256),'overlapping presses');
check(!guiPointer(3,5,5,129,256),'unmatched release');
check(!guiPointer(3,5,5,1,256),'primary release');
for(let i=32;i>=2;i--)check(!guiPointer(3,5,5,i,0),'overlapping releases');
check(!guiPointer(1,5,5,0,0),'extra buttons still held');
check(!guiPointer(3,5,5,65,0),'extra release');
check(!guiPointer(3,12,5,4294967295,0),'last release');
check(guiPointerState(${P.hover})===b.id,'final hover');
check(guiPointer(1,5,5,0,0),'motion resumed');
guiPointer(2,60,5,2,0);
guiPointer(2,5,5,1,512);
guiPointer(16,0,0,0,0);
check(guiPointer(1,5,5,0,0),'cancel cleared all buttons');
guiPointer(2,60,5,1,0);
check(guiPointer(2,5,5,1,0),'fresh press');
check(guiPointerState(${P.capture})===a.id,'scene capture');
check(guiPointer(3,60,5,1,256),'captured release');
w.dispose();`;
        const result = runGuiProbe(guiPointerProbe(source, false));
        assert.equal(result.status, 0, result.stderr + result.stdout);
    },
);

test(
    "GTK cancels before routing a press that would overflow button storage",
    { skip: !canRunGuiProbe },
    () => {
        const source = `${guiWrapper}${pointerScene}
const capacity=(${P.size}-${P.inlineButtons})/4;
for(let i=1;i<=capacity;i++)guiPointer(2,60,5,i,0);
guiPointerSignal(3);
if(!guiPointer(2,5,5,65,0)||guiPointerState(${P.capture})!==a.id)
    throw Error('untracked press after allocation failure');
if(!guiPointer(3,12,5,65,0)||guiPointerState(${P.hover})!==b.id)
    throw Error('lost capture after allocation failure');
w.dispose();`;
        const result = runGuiProbe(guiPointerProbe(source, false));
        assert.equal(result.status, 0, result.stderr + result.stdout);
    },
);

for (const stress of [false, true])
    test(
        `native scene pointer routing and capture gcStress=${stress}`,
        { skip: !canRunGuiProbe },
        () => {
            const source = `${guiWrapper}${pointerScene}
for(const e of [a,b]) for(const type of ['pointerenter','pointerleave','pointerdown','pointermove','pointerup']) e.on(type,v=>console.log(e===a?'a':'b',v.type,v.button,v.x,v.y,v.modifiers));
guiPointer(1,12,5,0,4); drain();
guiPointer(2,5,5,1,4);
guiPointer(1,60,5,0,256);
guiPointer(3,60,5,1,256); drain();
guiPointer(1,60,5,0,0); drain();
if(guiPointer(2,60,5,1,0)||guiPointer(1,5,5,0,256)||guiPointer(3,5,5,1,256))
    throw Error('native stacking lost the button gesture');
guiPointer(1,100,5,0,0); drain();
w.close(); console.log('done');
`;
            const r = runGuiProbe(guiPointerProbe(source, stress));
            assert.equal(r.status, 0, r.stderr + r.stdout);
            assert.equal(
                r.stdout.replace(/\r/g, ""),
                "b pointerenter 0 12 5 4\nb pointermove 0 12 5 4\n" +
                    "b pointerleave 0 5 5 4\na pointerenter 0 5 5 4\na pointerdown 1 5 5 4\n" +
                    "a pointermove 0 60 5 256\na pointerup 1 60 5 256\na pointerleave 0 60 5 256\n" +
                    "a pointerenter 0 5 5 256\na pointerleave 0 100 5 0\ndone\n",
            );
        },
    );

for (const stress of [false, true])
    test(
        `native pointer cancellation, rollback and independent windows gcStress=${stress}`,
        { skip: !canRunGuiProbe },
        () => {
            const source =
                guiWrapper +
                `
function check(v,label){if(!v)throw Error(label);}
function drain(){for(let j=0;j<100;j++){const n=poller.poll(0);if(!n)break;for(let i=0;i<n;i++)poller.run(i);}}
const a=new Element('stack',{width:30,height:30,pointerEvents:true,dragCapture:true});
const nativeControl=new Element('button',{x:50,width:30,height:30});
const root=new Element('stack',{width:100,height:60,clip:true},[a,nativeControl]);
const w=new Window().setRoot(root).open();
const b=new Element('stack',{width:30,height:30,pointerEvents:true,dragCapture:true});
const v=new Window().setRoot(b).open(); drain();
function capture(){check(guiPointer(2,5,5,1,0),'press consumed');check(guiPointerState(${P.capture})===a.id,'captured');}
capture();guiPointer(2,5,5,1,0,1);
check(guiPointerState(${P.capture},1)===b.id,'independent capture');
guiPointerSignal(3);let failed=false;try{a.update({width:20});}catch(e){failed=true;}
check(failed&&a.properties.width===30,'allocation rollback');
check(guiPointerState(${P.capture})===a.id,'failed scene retains capture');
check(guiPointer(1,60,5,0,0),'capture crosses native region');
a.update({width:20});check(guiPointerState(${P.capture})===a.id,'success keeps attached capture');
guiPointer(3,60,5,1,0);check(guiPointerState(${P.capture})===0,'release');drain();
capture();guiPointer(3,60,5,2,0);check(guiPointerState(${P.capture})===a.id,'other button release');
guiPointer(16,0,0,0,0);check(guiPointerState(${P.capture})===0,'grab broken');drain();
capture();guiPointerSignal(0);check(guiPointerState(${P.capture})===0,'unmap');
check(!guiPointer(1,5,5,0,0),'unmapped dispatch');guiPointerSignal(1);drain();
capture();w.hide();check(w.isOpen&&guiPointerState(${P.capture})===0,'hide retains session');
check(guiPointerState(${P.capture},1)===b.id,'hide independent');w.show();guiPointerSignal(1);drain();
capture();a.update({pointerEvents:false,dragCapture:false});check(guiPointerState(${P.capture})===0,'eligibility clears capture');
a.update({pointerEvents:true,dragCapture:true});drain();
capture();root.setChildren([nativeControl]);check(guiPointerState(${P.capture})===0,'detach');root.setChildren([a,nativeControl]);drain();
capture();drain();for(let i=0;i<256;i++)guiPointer(1,60,5,0,256);
check(guiPointerState(${P.capture})===a.id,'full queue still captured');
guiPointer(3,60,5,1,0);check(guiPointerState(${P.capture})===0,'dropped release clears capture before delivery');drain();
capture();guiPointerSignal(2);check(guiPointerState(${P.capture})===0,'close request');w.close();
check(guiPointerState(${P.table})===0&&guiPointerState(${P.count})===0,'closed storage');
check(guiPointerState(${P.capture},1)===b.id,'close independent');
w.open();guiPointerSignal(1);check(guiPointerState(${P.capture})===0,'reopen');drain();
capture();a.dispose();check(guiPointerState(${P.capture})===0,'dispose');
w.dispose();v.dispose();check(poller.total()===0,'no sessions');console.log('cancellation ok');
`;
            const r = runGuiProbe(guiPointerProbe(source, stress));
            assert.equal(r.status, 0, r.stderr + r.stdout);
            assert.equal(r.stdout.replace(/\r/g, ""), "cancellation ok\n");
        },
    );

test(
    "window boundary signals deliver enter and leave without a GDK motion event",
    { skip: !canRunGuiProbe },
    () => {
        const source =
            guiWrapper +
            `
const p=new Element("stack",{width:30,height:30,pointerEvents:true});
const w=new Window().setRoot(p).open();
for(const type of ["pointerenter","pointermove","pointerleave"]) p.on(type,e=>console.log(type,e.x,e.y,e.button,e.modifiers));
function drain(){for(let j=0;j<10;j++){const n=poller.poll(0);if(!n)break;for(let i=0;i<n;i++)poller.run(i);}}
guiPointerBoundary(6,4,6);drain();
guiPointerBoundary(6,4,6);drain();
guiPointerBoundary(7,0,0);drain();
w.dispose();`;
        const result = runGuiProbe(
            guiPointerProbe(source, false, {
                transform: [1.5, 2.25],
                canvasOffset: [2, -1],
            }),
        );
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.equal(
            result.stdout.replace(/\r/g, ""),
            "pointerenter 2 7 0 5\npointerleave 2 7 0 5\n",
        );
    },
);

test(
    "native event adapter converts surface coordinates to logical scene coordinates",
    { skip: !canRunGuiProbe },
    () => {
        const source =
            guiWrapper +
            `
const p=new Element('stack',{width:30,height:30,pointerEvents:true});
const w=new Window().setRoot(p).open();p.on('pointerdown',e=>console.log(e.x,e.y,e.button,e.modifiers));
guiPointer(2,4,6,3,5);for(let j=0;j<10;j++){const n=poller.poll(0);if(!n)break;for(let i=0;i<n;i++)poller.run(i);}w.dispose();
`;
        const r = runGuiProbe(
            guiPointerProbe(source, false, {
                transform: [1.5, 2.25],
                canvasOffset: [2, -1],
            }),
        );
        assert.equal(r.status, 0, r.stderr + r.stdout);
        assert.equal(r.stdout.replace(/\r/g, ""), "0.5 4.75 3 5\n");
    },
);

for (const stress of [false, true])
    test(
        `native clipped scrolling, failed recording and packet validation gcStress=${stress}`,
        { skip: !canRunGuiProbe },
        () => {
            const source =
                guiWrapper +
                `
function check(v,label){if(!v)throw Error(label);}
function drain(){for(let j=0;j<80;j++){const n=poller.poll(0);if(!n)break;for(let i=0;i<n;i++)poller.run(i);}}
const item=new Element('text',{text:'',x:-5,width:40,height:30,pointerEvents:true,dragCapture:true});
const root=new Element('stack',{width:25,height:20,scroll:true},[item]);
const w=new Window().setRoot(root).open();drain();
let moves=0;item.on('pointermove',()=>moves++);
check(!guiPointer(1,25,5,0,0),'clip right edge');
check(guiPointer(2,5,5,1,0),'press');
let failed=false;try{root.update({scrollY:15});}catch(e){failed=true;}
check(failed&&root.properties.scrollY===0,'recording rollback');
check(guiPointerState(${P.capture})===item.id,'recording keeps capture');
check(guiPointer(1,-12,80,0,256),'outside window capture');drain();
root.update({scrollY:15});check(root.properties.scrollY===10,'clamped scroll');check(guiPointerState(${P.capture})===item.id,'scroll keeps capture');
guiPointer(3,-12,80,1,0);drain();
check(!guiPointer(1,5,20,0,0),'scroll bottom edge');check(guiPointer(1,5,19,0,0),'scrolled hit');drain();
const live=guiPointerState(${P.table});let hit=0;
for(let i=0;i<w._scenePacket[10];i++)if(w._scenePacket[160+i*32]===15)hit=640+i*128;
let rejected=0;
for(const pair of [[0,0],[1,0],[0,1.5],[4,-1],[5,Infinity],[6,2]]){
 const p=new Uint32Array(w._scenePacket);p[12]=0;new DataView(p.buffer).setFloat64(hit+8+pair[0]*8,pair[1],true);
 if(native(p)<0)rejected++;check(guiPointerState(${P.table})===live,'invalid packet keeps table');
}
check(rejected===6,'packet validation');
item.on('pointerdown',()=>root.setChildren([]));
guiPointer(2,5,5,1,0);guiPointer(1,5,5,0,256);guiPointer(3,5,5,1,0);
const before=moves;drain();check(moves===before,'deferred stale attachment');
check(guiPointerState(${P.capture})===0,'listener detach');w.dispose();console.log('clipping ok');
`;
            const r = runGuiProbe(
                guiPointerProbe(source, stress, { failSecondRecording: true }),
            );
            assert.equal(r.status, 0, r.stderr + r.stdout);
            assert.equal(r.stdout.replace(/\r/g, ""), "clipping ok\n");
        },
    );

test("pointer scrolling, resize and retained text edits match fresh clipped regions", () => {
    const m = managed(),
        a = new m.Element("text", {
            text: "one",
            x: -2.5,
            width: 40,
            height: 30,
            pointerEvents: true,
        });
    const root = new m.Element(
        "column",
        { width: "fill", height: "fill", scroll: true },
        [a, new m.Element("text", { text: "More content", height: 40 })],
    );
    const w = new m.Window({ width: 30, height: 20 }).setRoot(root).open();
    assert.deepEqual(hits(m.packets.at(-1)!), [[a.id, 1, 0, 0, 30, 20, 0]]);
    a.update({ text: "two\nthree" });
    assert.deepEqual(hits(m.packets.at(-1)!), [[a.id, 1, 0, 0, 30, 20, 0]]);
    root.update({ scrollX: 5.25, scrollY: 12.5 });
    assert.equal(
        w._scenePacket[12],
        0,
        "refresh pointer regions with full layout",
    );
    assert.equal(root.properties.scrollY, 12.5);
    assert.deepEqual(hits(m.packets.at(-1)!), [[a.id, 1, 0, 0, 30, 17.5, 0]]);
    m.deliverEvent({ session: w._session, code: 2, width: 16, height: 14 });
    assert.deepEqual(hits(m.packets.at(-1)!), [[a.id, 1, 0, 0, 16, 14, 0]]);
    const snapshot = w._scenePacket;
    m.fail();
    assert.throws(() => root.update({ scrollY: 20 }), /scene update/);
    assert.equal(w._scenePacket, snapshot);
    assert.equal(root.properties.scrollY, 12.5);
    w.dispose();
});

test("scene commits clipped pointer regions in paint order and rolls back attachments", () => {
    const m = managed(),
        a = new m.Element("stack", {
            width: 40,
            height: 30,
            x: -10,
            pointerEvents: true,
            dragCapture: true,
        });
    const b = new m.Element("text", {
        text: "front",
        width: 20,
        height: 20,
        x: 5,
        pointerEvents: true,
    });
    const root = new m.Element("stack", { width: 50, height: 25, clip: true }, [
        a,
        b,
    ]);
    const w = new m.Window().setRoot(root).open();
    assert.deepEqual(hits(m.packets.at(-1)!), [
        [a.id, 1, 0, 0, 30, 25, 1],
        [b.id, 1, 5, 0, 20, 20, 0],
    ]);
    const attached = w._attached;
    m.fail();
    assert.throws(() => root.setChildren([b]), /scene update/);
    assert.equal(w._attached, attached);
    assert.equal(m.state(a).epoch, 1);
    root.setChildren([b]);
    assert.equal(w._attached.has(a.id), false);
    root.setChildren([a, b]);
    assert.equal(m.state(a).epoch, 2);
    w.dispose();
});

test("scene pointer events own logical fields and reject stale/reentrant detach and sessions", () => {
    const m = managed(),
        a = new m.Element("stack", {
            pointerEvents: true,
            width: 20,
            height: 20,
        });
    const root = new m.Element("stack", {}, [a]),
        w = new m.Window().setRoot(root).open();
    const events: any[] = [];
    for (const [code, type] of [
        [23, "pointerenter"],
        [11, "pointerdown"],
        [22, "pointermove"],
        [13, "pointerup"],
        [24, "pointerleave"],
    ] as const) {
        a.on(type, (event: any) => events.push(event));
        m.deliverEvent({
            session: w._session,
            code,
            id: a.id,
            epoch: 1,
            x: -3.5,
            y: 90.25,
            value: code === 11 || code === 13 ? 1 : 0,
            modifiers: 5,
        });
    }
    assert.deepEqual(
        events.map((e) => [
            e.type,
            e.target === a,
            e.x,
            e.y,
            e.button,
            e.modifiers,
        ]),
        [
            ["pointerenter", true, -3.5, 90.25, 0, 5],
            ["pointerdown", true, -3.5, 90.25, 1, 5],
            ["pointermove", true, -3.5, 90.25, 0, 5],
            ["pointerup", true, -3.5, 90.25, 1, 5],
            ["pointerleave", true, -3.5, 90.25, 0, 5],
        ],
    );
    const stale = { session: w._session, code: 22, id: a.id, epoch: 1 };
    root.setChildren([]);
    root.setChildren([a]);
    m.deliverEvent(stale);
    assert.equal(events.length, 5);
    a.on("pointerdown", () => root.setChildren([]));
    m.deliverEvent({ ...stale, epoch: 2, code: 11 });
    m.deliverEvent({ ...stale, epoch: 2 });
    assert.equal(events.length, 6);
    w.close();
    w.open();
    m.deliverEvent(stale);
    assert.equal(events.length, 6);
    w.hide();
    assert.equal(w.isOpen, true);
    w.show();
    w.dispose();
});
