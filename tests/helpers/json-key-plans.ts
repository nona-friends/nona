// Shared Node differential workload for string and direct UTF-8 output. The
// caller supplies serialize(value, replacer?, space?) returning text/undefined.
export const jsonKeyPlanSource = String.raw`
const rows=[];
for(let i=0;i<12;i++)rows.push({first:i,middle:undefined,last:'é'+i});
console.log(serialize(rows));
const alternating=[];
for(let i=0;i<12;i++)alternating.push(i%2?{other:i,tail:'中'}:{first:i,middle:null,last:'😀'});
console.log(serialize(alternating));
const stream=[];
for(let i=0;i<20;i++){const o={};o['unique'+i]=i;stream.push(o)}
console.log(serialize(stream.concat(rows,alternating,rows)));
// A key plan does not predict a value's type. Exercise the same keys with
// integers, non-finite numbers, fractions, boxes and values produced by user code.
{
    const numeric=[-0,-1,0,9007199254740991,-9007199254740991,9007199254740992,
        -9007199254740992,1.5,-2.75,NaN,Infinity,-Infinity,1e22];
    const records=numeric.map(n=>({n,tail:1}));
    console.log(serialize(numeric));
    console.log(serialize(records,null,2));
    const trace=[];
    const box=new Number(42);
    box.valueOf=()=>{trace.push('unbox');return -7};
    const live={get n(){trace.push('get');return 5},tail:box};
    const changed={n:{toJSON(){trace.push('toJSON');return 6}},tail:0};
    console.log(serialize([records[0],records[1],live,changed]),trace.join('|'));
    trace.length=0;
    const replace=function(k,v){
        if(typeof v!=='number')return v;
        trace.push(k);
        if(k==='tail'||k==='1')return undefined;
        return v+10;
    };
    console.log(serialize([{n:1,tail:2},3,4],replace,1),trace.join('|'));
    console.log(serialize({n:7,tail:8},['tail','n']));
}
for(const count of [63,64,65]){
    const objects=[];
    for(let n=0;n<3;n++){const o={};for(let i=0;i<count;i++)o['key'+i]=i+n;objects.push(o)}
    console.log(serialize(objects));
}
// Beyond the plan limit only the key order is fixed. Read the current value
// after a same-shape store, and honor a later transition to a dictionary.
{
    const calls=[];
    const wide={head:{toJSON(){calls.push('head');wide.k61=900;return 1}}};
    for(let i=1;i<=64;i++)wide['k'+i]=i;
    wide.k62={toJSON(){
        calls.push('mutate');delete wide.k63;wide.extra=42;
        Object.defineProperty(wide,'k64',{enumerable:true,get(){calls.push('last');return 901}});
        return undefined;
    }};
    console.log(serialize(wide),calls.join('|'));
    const listed={};
    for(let i=0;i<65;i++)listed['k'+i]=i;
    console.log(serialize(listed,['k64','k0','k32']));
    listed[7]=100;
    console.log(serialize(listed));
}
const keys=['quote"slash\\\n\u0001','é','ключ','中','😀','\ud800','\udc00','long'.repeat(900)];
const special=[];
for(let n=0;n<3;n++){const o={};for(let i=0;i<keys.length;i++)o[keys[i]]=i;special.push(o)}
console.log(serialize(special));
const huge='x'.repeat(18000),overBudget={};overBudget[huge]=1;overBudget[huge+'y']=undefined;
console.log(serialize([overBudget,overBudget]).length);
console.log(serialize([
    {first:undefined,middle:1,last:2},{first:1,middle:()=>1,last:2},
    {first:undefined,middle:Symbol(),last:()=>1},
    {first:{toJSON(){return undefined}},middle:1,last:undefined},
    {first:1,middle:{toJSON(){return undefined}},last:2}
]));
let effects=[];
const accessor={head:1};
Object.defineProperty(accessor,'middle',{enumerable:true,get(){effects.push('get');return 2},set(v){effects.push('set')}});
Object.defineProperty(accessor,'tail',{enumerable:true,set(v){effects.push('setter-only')}});
const dictionary={head:1,middle:2,tail:3};delete dictionary.middle;dictionary.middle=4;
const proxy=new Proxy({head:1,middle:2,tail:3},{get(t,k){effects.push('get:'+String(k));return t[k]},ownKeys(t){effects.push('keys');return Reflect.ownKeys(t)}});
console.log(serialize([accessor,dictionary,proxy]),effects.join('|'));
for(const mode of ['prototype','delete','getter','replace']){
    effects=[];
    const later={value:1};
    const o={head:{toJSON(){
        effects.push('head');
        if(mode==='prototype')Object.setPrototypeOf(later,{toJSON(){effects.push('proto');return 'converted'}});
        if(mode==='delete')delete o.later;
        if(mode==='getter')Object.defineProperty(o,'later',{enumerable:true,get(){effects.push('later');return 7}});
        if(mode==='replace')o.later={toJSON(){effects.push('replacement');return 8}};
        return undefined;
    }},later:later,tail:9};
    // Two prior uses admit this key plan even with reuse admission, before
    // observable conversion mutates a later member of the same layout.
    const warm={head:0,later:0,tail:0};
    console.log(serialize([warm,warm,o,o]),effects.join('|'));
}
// Global prototype changes must affect a later same-shape value in this call.
const protoRows=[{head:{toJSON(){Object.prototype.toJSON=function(){return 'inherited'};return 1}},tail:2},{head:3,tail:4}];
let protoText;
try{protoText=serialize(protoRows)}finally{delete Object.prototype.toJSON}
console.log(protoText);
for(const gap of [0,2,'--','é→😀'])console.log(serialize(rows,null,gap));
console.log(serialize(rows,['last','first'],2));
console.log(serialize(rows,function(k,v){return k==='middle'?undefined:typeof v==='number'?v+1:v},1));
// More nested shapes than entries: outer plans must remain intact on unwind.
let nested={leaf:1};
for(let i=0;i<8;i++){const o={};o['nested'+i]=nested;o['tail'+i]=i;nested=o}
console.log(serialize([nested,nested]));
const reentrant={head:{toJSON(){
    try{serialize({first:1,middle:{toJSON(){throw new RangeError('nested')}},last:3})}catch(e){effects.push(e.name)}
    return serialize([{first:1,middle:2,last:3},{first:4,middle:5,last:6}]);
}},middle:2,last:3};
console.log(serialize([reentrant,reentrant]));
const cycle={head:1,middle:2,last:3};cycle.middle=cycle;
for(const value of [cycle,{head:1,middle:1n,last:3}]){try{serialize([value,value])}catch(e){console.log(e.name)}}
console.log(serialize(rows));
`;
