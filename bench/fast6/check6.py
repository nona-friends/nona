import tempfile, json, shutil, subprocess, os, hashlib
from pathlib import Path
import checks

# Do not use benchmark-specific IR recipes here. These cases stress the
# legality of the guarded and fallback versions of the same compiled loop.
program="""
function combine(dst,a,b,n){
    for(let i=0;i<n;i++)dst[i]=(a[i]+b[i]*3)^17;
}
function cap(dst,b,n){
    for(let i=0;i<n;i++)if(b[i]<dst[i])dst[i]=b[i];
}
function forward(dst,a,n){
    for(let i=1;i<n;i++)dst[i]=a[i-1]+3;
}
function shift(a,n){
    for(let i=1;i<n;i++)a[i]=a[i-1]+a[i];
}
function offset(a,n,k){
    for(let i=0;i<n;i++){
        if(i>=k)a[i]=a[i-k]+1;
    }
}
function clamp(a,b,n){
    for(let i=0;i<n;i++){
        const old=a[i];
        if(b[i]===0)a[i]=7;
        else if(b[i]>old)a[i]=b[i];
    }
}
function values(n,d,z){
    const out=new Int32Array(n);
    for(let t=0;t<4;t++){
        for(let j=n-1;j>=d;j--){
            const tmp=out[j-d]+z;
            if(tmp>out[j])out[j]=tmp;
        }
    }
    for(let k=0;k<n;k++)console.log(out[k]);
}
function reverse(n,d,z){
    const out=new Int32Array(n);
    for(let t=0;t<3;t++){
        for(let j=0;j<n-d;j++){
            const tmp=out[j+d]-z;
            if(tmp<out[j])out[j]=tmp;
        }
    }
    for(let k=0;k<n;k++)console.log(out[k]);
}
function masked(a,n){
    const b=new Uint8Array(n);
    for(let i=0;i<n;i++)b[i]=a[i];
    for(let i=0;i<n;i++)a[i]=2*b[i]+3;
}
function expose(a,b,n){
    for(let j=0;j<n;j++)console.log(a[j],b[j]);
}
function validate(){
    for(let n=0;n<=41;n++){
        const a=new Int32Array(n),b=new Int32Array(n),c=new Int32Array(n);
        for(let i=0;i<n;i++){a[i]=i-6;b[i]=i*123456789;}
        combine(c,a,b,n);expose(c,a,n);
        combine(a,a,b,n);expose(a,b,n);
        cap(c,b,n);clamp(c,a,n);expose(c,b,n);
        forward(c,b,n);forward(a,a,n);expose(c,a,n);
        shift(c,n);offset(a,n,3);expose(c,a,n);
        masked(c,n);expose(c,a,n);
        values(n,1,27);values(n,0,1073741824);values(n,4,2147483647);
        reverse(n,2,1024);reverse(n,1,1073741825);
    }
}
validate();
"""
def test(root,build,node,run):
    with tempfile.TemporaryDirectory(prefix='checks6-') as t:
        d=Path(t)
        shutil.copyfile(root/'first/suite.js',d/'suite.js')
        checks.check(d,build,node,run)
        report=json.loads((d/'checks.json').read_text())
        js=d/'test.js'
        js.write_text(program)
        build(js,d/'probe',False)
        expected=run([node,js]).split()
        observed=run([d/'probe',js]).split()
        for i,(x,y) in enumerate(zip(expected,observed,strict=True)):
            assert x==y,(i,x,y)
        trace=json.loads((d/'probe.generated.cpp.json').read_text())['trace']
        features={x['name']:x['features'] for x in trace}
        print(features,flush=True)
        assert {'vector: AVX2 expression','alias: versioned'}<=set(features['combine'])
        assert 'vector: independent' not in features['shift']
        assert 'if-conversion: select' in features['clamp']
        assert 'range: i32 traversal' in features['values'] and 'range: i32 traversal' in features['reverse']
        assert 'range: i32 *' in features['masked']
        assert any('.data!=' in g for f in trace if f['name']=='forward' for p in f['loops'] for g in p['aliasGuards'])
        asm=run(['objdump','-d',d/'probe'])
        assert 'vpmaxsd' in asm and 'vpminsd' in asm
        report.update(new_values=len(expected),features6=features,packed_instructions=['vpmaxsd','vpminsd'])
        (d/'checks6.json').write_text(json.dumps(report,indent=2))
        print('New values:',len(expected),'passed',flush=True)


if __name__ == "__main__":
    import fast6
    if not __debug__:
        raise RuntimeError("Regression checks require Python assertions")
    def run(args, **kwargs):
        return subprocess.check_output(args, text=True, timeout=60, **kwargs)
    test(fast6.root, fast6.build, "node", run)
