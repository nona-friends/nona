"""Experimental Nona Fast 6 driver for closed, typed JS programs on Linux x64."""
import os, subprocess, sys, tempfile, shutil
from pathlib import Path
root=Path(__file__).resolve().parent
node='node'
cli=root.parents[1]/'dist/cli.js'
flags=['-O3','-mavx2','-ffp-contract=off']
extra=['-fwrapv','-fno-exceptions','-fno-rtti','-static-libstdc++','-static-libgcc']
def build(js,out,fallback=True,emit=False,strict=True):
    js,out=Path(js).resolve(),Path(out).resolve()
    code=out.parent/(out.name+'.generated.cpp')
    if js in (out,code,Path(str(out)+'.base')):raise ValueError('input/output collision')
    def run(cmd,**kwargs):
        subprocess.run(cmd,check=True,timeout=120,**kwargs)
    if fallback and not emit:
        env=dict(os.environ,NONA_CACHE_DIR=str(out.parent/'cache'))
        run([node,cli,'build',js,'-o',str(out)+'.base'],env=env)
    try:
        run([node,root/'compiler.mjs',js,code])
        if emit:return
        with tempfile.TemporaryDirectory(prefix='nona6obj-') as td:
            obj=Path(td)/'native.o'
            run(['gcc-13','-std=c11',*flags,'-c',root/'kernels.c','-o',obj])
            run(['g++-13','-std=c++20',*flags,*extra,'-fopt-info-vec-all='+str(code)+'.vec','-I',root,code,obj,'-o',out])
    except subprocess.CalledProcessError:
        if strict or not fallback or emit:raise
        print('Unsupported fast path, using ordinary Nona build',file=sys.stderr)
        shutil.copy2(str(out)+'.base',out)
        return False
    return True

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('-o',required=True,type=Path)
    args=parser.parse_args()
    build(args.source,args.o,strict=False)
