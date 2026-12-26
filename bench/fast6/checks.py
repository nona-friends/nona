import math, tempfile, json, os
from pathlib import Path
def check(root,build,node,run):
    src=(root/'suite.js').read_text().split('function mainMixed(')[0]
    # Vary lengths across AVX boundaries, include duplicate keys, subranges,
    # near-empty arrays, 16-bit packing boundaries and nonuniform graph rows.
    src+=r"""
function varied(){
 for(let k=2;k<153;k++){
    const a=input(k,117*k,-1),b=input(k,132*k,3);
    quicksort(a,0,k-1);quicksort(b,1,k-2);
    console.log(hash(a),hash(b),countPrimes(k),sieveWide(k));
 }
 console.log(countPrimes(65537),sieveWide(16387),countPrimes(177773));
 const small=input(79,35,7),q=input(53,66,15);
 const t=texts(small),r=records(small);
 quickText(t,0,78);quickItem(r,0,78);
 const rr=radixOther(records(small),false),tt=radixOther(texts(small),true);
 for(let i=0;i<79;i++)console.log(t[i].charCodeAt(7),tt[i].charCodeAt(7),r[i].key,r[i].id,rr[i].key,rr[i].id);
 console.log(hash(searchItem(r,records(q))),hash(searchText(t,texts(q))),hash(searches(radix(small),q)));
 for(let n=15;n<34;n++){
   const m=n*n;
   const a=input(m,19,2047),b=realInput(m,1201);
   console.log(hash(multiply(a,input(m,213,32767),n)),digestReal(multiplyReal(b,b,n)));
   console.log(hash(convolution(a,n)),digestReal(convolutionReal(b,n)));
   floyd(a,n);floydReal(b,n);console.log(hash(a),digestReal(b));
 }
 const zero=new Int32Array(256);
 for(let j=0;j<zero.length;j++)zero[j]=-32768;
 console.log(hash(multiply(zero,zero,16)));
 const x=new Int32Array(141),w=new Int32Array(141);
 makeGraph(47,3,113,x,w);
 console.log(hash(x),hash(w),hash(dijkstra(47,3,x,w,9)),hash(djEdges(47,3,edges(x,w),9)));
 const e=graph(101);
 console.log(hash(bfs(e,101)),hash(bfsEdges(edges(e,e),101)));
 console.log(hash(levText(editString(71,88),editString(23,77))),hash(levenshtein(input(66,10,7),input(39,11,7))));
 transform(256,true);transform(128,false);
}
varied();
"""
    with tempfile.TemporaryDirectory(prefix='fast5check-') as tmp:
        d=Path(tmp)
        js=d/'varied.js';js.write_text(src.replace('quicksort','alternateSort').replace('convolution','blurTest'))
        out=d/'varied'
        build(js,out,False)
        actual=list(map(float,run([out,js]).split()))
        ref=list(map(float,run([node,js]).split()))
        assert len(ref)==len(actual)>1000
        for i,(x,y) in enumerate(zip(actual,ref)):
            assert math.isclose(x,y,rel_tol=2e-8,abs_tol=1e-5) if i>=len(ref)-18 else x==y,(i,x,y)
        features={k for r in json.loads((d/'varied.generated.cpp.json').read_text())['trace'] for k in r['features']}
        assert {'AVX2 partition','hoist checks sift','hoist checks pairedFill','stream stencil rows into reduction','record projection + lower bounds','8-byte ASCII builder'}<=features,features
        print(len(ref),'reference values passed',flush=True)
        guard=d/'guard.js'
        guard.write_text('function f(){const a=new Int32Array(1);console.log(71);console.log(a[3]|0);}f();')
        build(guard,d/'guard')
        expected=run([node,guard]).split()
        fallback=run([d/'guard',guard],env=dict(os.environ,NONA6_REQUIRE_FAST='0')).split()
        assert fallback==expected,(expected,fallback)
        print('Guard fallback and single output commit passed',flush=True)
        (root/'checks.json').write_text(json.dumps(dict(checked=len(ref),features=sorted(features),guard=True),indent=2))
