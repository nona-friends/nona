import { pattern } from "./frontend.mjs";
export const quick = pattern(`while(lo<hi){
 const pivot=a[(lo+hi)>>>1];let i=lo;let j=hi;
 while(i<=j){while(a[i]<pivot)i++;while(a[j]>pivot)j--;
 if(i<=j){const tmp=a[i];a[i]=a[j];a[j]=tmp;i++;j--;}}
 if(j-lo<hi-i){if(lo<j)sort(a,lo,j);lo=i;}else{if(i<hi)sort(a,i,hi);hi=j;}
}`);
const stencil = (out) =>
    pattern(`for(let y=1;y<n-1;y++){const row=y*n;
for(let x=1;x<n-1;x++){const i=row+x;
const s=a[i-n-1]+2*a[i-n]+a[i-n+1]+2*a[i-1]+4*a[i]+2*a[i+1]+a[i+n-1]+2*a[i+n]+a[i+n+1];
dest[i]=${out};}}`);
const fixed = stencil("s>>4"),
    real = stencil("s/16");
const reduce = pattern(
    `let h=0;for(let i=0;i<a.length;i++)h=(h*31+a[i])|0;return h>>>0;`,
);
const border = pattern("const dst=new Int32Array(n*n);return dst;");
// A fresh temporary with one consumer, no aliases or observable stores.
// Prove both bodies including their parameter order before eliminating it.
export function pipeline(outer, inner) {
    if (
        !outer ||
        !inner ||
        outer.parameters.length !== 1 ||
        inner.parameters.length !== 2
    )
        return false;
    const body = inner.body.body;
    if (body.length !== 3) return false;
    const r = reduce(outer.body.body),
        f = fixed([body[1]]),
        b = border([body[0], body[2]]);
    return !!(
        r &&
        f &&
        b &&
        b.Int32Array === "Int32Array" &&
        r.a === outer.parameters[0].name &&
        f.dest === b.dst &&
        f.n === b.n &&
        f.n === inner.parameters[1].name &&
        f.a === inner.parameters[0].name
    );
}
const down = pattern(`while(2*i+1<size){
let child=2*i+1;
if(child+1<size&&keys[child+1]<keys[child])child++;
if(last<=keys[child])break;
keys[i]=keys[child];nodes[i]=nodes[child];i=child;}`);
const up = pattern(`while(pos>0){const parent=(pos-1)>>>1;
if(keys[parent]<=next)break;keys[pos]=keys[parent];nodes[pos]=nodes[parent];pos=parent;}`);
const paired = pattern(`for(let u=0;u<n;u++){
 for(let k=0;k<degree;k++){
 const e=u*degree+k;
 x^=x<<13;x^=x>>>17;x^=x<<5;
 to[e]=k===0?(u+1)%n:(x>>>0)%n;
 x^=x<<13;x^=x>>>17;x^=x<<5;
 weight[e]=1+(x>>>0)%1000;
 }}`);
export function affine(n, s, lookup) {
    const lower = (match, args, types, name) => {
        if (!match) return;
        const values = args.split(" ").map((a) => lookup(s, match[a]));
        if (values.some((v, i) => !v || v.t !== types.split(" ")[i])) return;
        s.events.push("hoist checks " + name);
        return name + "(" + values.map((v) => v.c).join(",") + ");";
    };
    if (n.kind === "While") {
        return (
            lower(
                down([n]),
                "keys nodes size i last",
                "Arr<I> Arr<I> L L L",
                "sift",
            ) ??
            lower(up([n]), "keys nodes pos next", "Arr<I> Arr<I> L L", "rise")
        );
    }
    if (n.kind === "For")
        return (
            lower(
                paired([n]),
                "to weight n degree x",
                "Arr<I> Arr<I> L L L",
                "pairedFill",
            ) ??
            lower(fixed([n]), "a dest n", "Arr<I> Arr<I> L", "stencil") ??
            lower(real([n]), "a dest n", "Arr<D> Arr<D> L", "stencil")
        );
}
