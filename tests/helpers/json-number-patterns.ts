// The same bit patterns and boundary neighbours feed both JSON output modes.
// Keep this source usable by the native compiler and the Node oracle.
export const jsonNumberPatterns = `
const f64=new Float64Array(1),u32=new Uint32Array(f64.buffer);
let s0=733,s1=733^0x9e3779b9;
function x32(s){s^=s<<13;s^=s>>>17;s^=s<<5;return s>>>0}
function next(){s0=x32(s0);s1=x32(s1);u32[0]=s0;u32[1]=s1;return f64[0]}
function neighbour(v,d){f64[0]=v;let lo=u32[0]+d,hi=u32[1];
if(lo>0xffffffff){lo=0;hi++}else if(lo<0){lo=0xffffffff;hi--}
u32[0]=lo;u32[1]=hi;return f64[0]}
const edges=[0,-0,NaN,Infinity,-Infinity,Number.MIN_VALUE,-Number.MIN_VALUE,
Number.MAX_VALUE,-Number.MAX_VALUE,1.005,2.675,1.0000000000000002,
1000000000000000100,1000000000000000300];
for(const v of [1e-7,1e-6,1e21,Number.MAX_SAFE_INTEGER,2**53,
2.2250738585072014e-308,Number.MAX_VALUE]){
for(const d of [-1,0,1]){const n=neighbour(v,d);edges.push(n,-n)}}
for(let e=-323;e<=308;e++){const v=Number('1e'+e);
edges.push(neighbour(v,-1),v,neighbour(v,1))}
`;
