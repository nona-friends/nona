// Small #720 characterization inputs; benchmark algorithms stay untouched.
export const nestedMatrix = `function f(a,b,n){
    let total=0;
    for(let row=0;row<n;row++) for(let column=0;column<n;column++){
        let sum=0;
        for(let k=0;k<n;k++) sum+=a[row][k]*b[k][column];
        total+=sum;
    }
    return total;
}`;

// The call writes the very cell read by the header and by the update.
export const capturedCounter = `function f(){
    let i=0,s=0;
    const change=()=>{i=3};
    for(;i<5;i++){s+=i;if(i===1)change()}
    return s;
}`;

export const flatTypedLoop = `function f(a,n){
    let s=0;for(let i=0;i<n;i++)s+=a[i]*a[i];return s;
}`;

// Portable execution probe shared by Windows tests and the hosted loaders,
// including BSD VMs. Hand-derived output is also checked against Node.
export const constantBoundProbe = `
function sum4(a){let s=0;for(let i=0;i<4;i++)s+=a[i]*a[i];return s}
function from4(a,start){let s=0;for(let i=start;i<4;i++)s+=a[i];return s}
function nested4(a){let s=0;for(let r=0;r<3;r++)for(let i=0;i<4;i++){if(i===r)continue;s+=a[i]}return s}
function shift4(a,b){for(let i=0;i<4;i++)b[i]=a[i]+1}
function zero4(a){let s=-0;for(let i=0;i<4;i++)s*=a[i];return Object.is(s,-0)}
const a=new Float64Array([1,2,3,4]);
console.log(sum4(a),sum4([1,2,3,4]),sum4(new Float64Array(2)));
console.log(from4(a,-0),from4(a,0.5),from4(a,NaN),nested4(a));
const b=new Float64Array([5,1,1,1,1]);shift4(b.subarray(0,4),b.subarray(1));console.log(b.join());
console.log(zero4(new Float64Array([1,1,1,1])));
try{sum4(new BigInt64Array([1n,2n,3n,4n]))}catch(e){console.log(e.name)}
`;
export const constantBoundProbeOutput =
    "30 30 NaN\n10 NaN 0 24\n5,6,7,8,9\ntrue\nTypeError\n";

// The row is invariant for one inner invocation. Both directions have
// non-unit strides, and the last visited counter may miss the bound.
export const affineRows = `
function rows(a,n){
    let s=0;
    for(let row=0;row<n;row++)
        for(let i=3;i>=0;i-=2)s+=a[row*4+i];
    return s;
}
function walk(a,b,n){
    for(let i=0;i<n;i+=2)b[i+1]=a[i]+1;
}
function reverse(a){
    let s=0;
    for(let i=1;i<a.length-1;i++)s+=a[i-1]+a[i+1];
    return s;
}
`;

export const packedProbe = `
function mix(a,n){let i=0;for(;i<n;i++)a[i]=(a[i]*5+7)>>>0;return i}
function floorValues(a,b){for(let i=10;i>=0;i--){const v=a[i];b[i]=v>=0?v:1}}
function combine(a,b){for(let i=0;i<a.length;i++)a[i]=b[i]*0.5+a[i]}
const words=new Uint32Array([0xffffffff,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
console.log(mix(words,17),words.join());
const input=[-2,1,2,3,4,-1,0,-0,8,9,10];
const ints=new Int32Array(input);
floorValues(ints,ints);
console.log(ints.join());
const a=new Float64Array(input), b=new Float64Array(11);
a[4]=NaN;
floorValues(a,b);
console.log(b.join(),Object.is(b[7],-0));
combine(b,a);
console.log(b.join());
`;
export const packedProbeOutput =
    "17 2,12,17,22,27,32,37,42,47,52,57,62,67,72,77,82,87\n" +
    "1,1,2,3,4,1,0,0,8,9,10\n" +
    "1,1,2,3,1,1,0,0,8,9,10 true\n" +
    "0,1.5,3,4.5,NaN,0.5,0,0,12,13.5,15\n";
