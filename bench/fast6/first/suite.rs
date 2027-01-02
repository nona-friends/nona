use std::mem::swap;
use std::ops::{Add,Mul,Div};
fn word(mut x:u32)->u32{x^=x<<13;x^=x>>17;x^(x<<5)}
fn input(n:usize,mut x:u32,mask:u32)->Vec<i32>{
    (0..n).map(|_|{x=word(x);(x&mask) as i32}).collect()
}
fn real(n:usize,seed:u32)->Vec<f64>{input(n,seed,255).iter().map(|&x|x as f64/4.).collect()}
fn add(h:u32,x:i32)->u32{h.wrapping_mul(31).wrapping_add(x as u32)}
fn hash(a:&[i32])->u32{a.iter().fold(0,|h,&x|add(h,x))}
fn digest(a:&[f64])->u32{a.iter().fold(0,|h,&x|add(h,(x*64.) as i32))}
fn sieve<T:Copy+PartialEq+From<u8>>(n:usize)->usize{
    let mut a=vec![T::from(0);n+1];let mut p=2;
    while p*p<=n{
        if a[p]==T::from(0){
            let mut i=p*p;
            while i<=n {a[i]=T::from(1);i+=p;}
        }
        p+=1;
    }
    a[2..].iter().filter(|&&x|x==T::from(0)).count()
}
#[derive(Clone,Copy,Default)]
struct Item {key:i32,id:i32}
#[derive(Clone,Copy)]
struct Edge {to:i32,weight:i32}
fn edges(a:&[i32],w:&[i32])->Vec<Edge>{a.iter().zip(w).map(|(&to,&weight)|Edge{to,weight}).collect()}
fn records(a:&[i32])->Vec<Item>{a.iter().enumerate().map(|(i,&key)|Item{key,id:i as i32}).collect()}
fn texts(a:&[i32])->Vec<String>{
    a.iter().map(|&x|{
        let mut s=String::with_capacity(8);
        for j in (0..8).rev(){s.push(b"0123456789abcdef"[((x as u32>>(4*j))&15)as usize]as char);}
        s
    }).collect()
}
fn quick<T:Clone,F:Fn(&T,&T)->bool+Copy>(a:&mut [T],mut lo:i32,mut hi:i32,lt:F){
    while lo<hi{
        let pivot=a[((lo+hi)>>1)as usize].clone();
        let(mut i,mut j)=(lo,hi);
        while i<=j {
            while lt(&a[i as usize],&pivot){i+=1;}
            while lt(&pivot,&a[j as usize]){j-=1;}
            if i<=j {a.swap(i as usize,j as usize);i+=1;j-=1;}
        }
        if j-lo<hi-i{if lo<j{quick(a,lo,j,lt);}lo=i;}
        else{if i<hi{quick(a,i,hi,lt);}hi=j;}
    }
}
fn radix<T:Clone+Default,F:Fn(&T,usize)->usize>(a:&mut Vec<T>,passes:usize,key:F){
    let mut dst=vec![T::default();a.len()];
    for j in 0..passes{
        let mut count=[0i32;256];
        for x in a.iter(){count[key(x,j)]+=1;}
        let mut pos=0;
        for c in &mut count{let v=*c;*c=pos;pos+=v;}
        for x in a.iter(){let k=key(x,j);dst[count[k]as usize].clone_from(x);count[k]+=1;}
        swap(a,&mut dst);
    }
}
fn digit(x:i32,j:usize)->usize{(((x as u32>>(8*j))&255)^(if j==3{128}else{0}))as usize}
fn sorts(rad:bool){
    let mut nums=input(500000,1234567,!0);let small=input(32000,7654321,!0);
    let mut a=texts(&small);let mut b=records(&small);
    if rad{
        radix(&mut nums,4,|&x,j|digit(x,j));radix(&mut a,8,|s,j|s.as_bytes()[7-j]as usize);
        radix(&mut b,4,|r,j|digit(r.key,j));
    }else{
        quick(&mut nums,0,499999,|x,y|x<y);quick(&mut a,0,31999,|x,y|x<y);
        quick(&mut b,0,31999,|x,y|x.key<y.key);
    }
    assert!(nums.windows(2).all(|v|v[0]<=v[1]));
    let(mut x,mut y)=(0,0);
    for i in 0..a.len(){
        if i>0{assert!(a[i]>=a[i-1]&&b[i].key>=b[i-1].key);}
        assert!(b[i].key==small[b[i].id as usize]);
        for c in a[i].bytes(){x=add(x,c as i32);}
        y=add(add(y,b[i].key),b[i].id);
    }
    println!("{} {} {}",hash(&nums),x,y);
}
fn search<T,F:Fn(&T,&T)->bool>(a:&[T],queries:&[T],lt:F)->Vec<i32>{
    let mut out=vec![0;queries.len()];
    for (i,key) in queries.iter().enumerate(){
        let(mut lo,mut hi)=(0,a.len());
        while lo<hi{
            let mid=(lo+hi)>>1;
            if lt(&a[mid],key){lo=mid+1;}else{hi=mid;}
        }
        out[i]=lo as i32;
    }
    out
}
fn search_suite(){
    let a:Vec<i32>=(0..65536).map(|i|i*2).collect();
    let q=input(500000,98765,131071);let s=input(32000,7665,131071);
    println!("{} {} {}",hash(&search(&a,&q,|x,y|x<y)),
        hash(&search(&texts(&a),&texts(&s),|x,y|x<y)),hash(&search(&records(&a),&records(&s),|x,y|x.key<y.key)));
}
fn graph(n:usize,mut x:u32,weighted:bool)->(Vec<i32>,Vec<i32>){
    let degree=if weighted{10}else{4};
    let mut a=vec![0;n*degree];let mut w=if weighted{vec![0;n*degree]}else{vec![]};
    for u in 0..n{
        for j in 0..degree{
            let e=u*degree+j;
            if weighted||j!=0{x=word(x);}
            a[e]=if j==0{((u+1)%n)as i32}else{(x%n as u32)as i32};
            if weighted{x=word(x);w[e]=1+(x%1000)as i32;}
        }
    }
    (a,w)
}
fn bfs<F:Fn(usize)->i32>(n:usize,edge:F)->Vec<i32>{
    let mut dist=vec![-1;n];let mut q=vec![0i32;n];
    let(mut head,mut tail)=(0,1);dist[0]=0;
    while head<tail{
        let v=q[head]as usize;head+=1;let next=dist[v]+1;
        for e in 4*v..4*v+4{
            let w=edge(e)as usize;
            if dist[w]==-1{dist[w]=next;q[tail]=w as i32;tail+=1;}
        }
    }
    assert_eq!(tail,n);dist
}
fn dijkstra<F:Fn(usize)->(i32,i32)>(n:usize,edge:F)->Vec<i32>{
    let mut dist=vec![i32::MAX;n];let mut keys=vec![0;n*10+1];let mut nodes=vec![0i32;n*10+1];
    let mut size=1;dist[0]=0;
    while size>0{
        let(d,u)=(keys[0],nodes[0]as usize);size-=1;
        if size>0{
            let(key,node)=(keys[size],nodes[size]);let mut i=0;
            while 2*i+1<size{
                let mut child=2*i+1;
                if child+1<size&&keys[child+1]<keys[child]{child+=1;}
                if key<=keys[child]{break;}
                keys[i]=keys[child];nodes[i]=nodes[child];i=child;
            }
            keys[i]=key;nodes[i]=node;
        }
        if d!=dist[u]{continue;}
        for e in u*10..(u+1)*10{
            let(v,w)=edge(e);let next=d+w;
            if next>=dist[v as usize]{continue;}
            dist[v as usize]=next;
            let mut pos=size;size+=1;
            while pos>0{
                let parent=(pos-1)>>1;
                if keys[parent]<=next{break;}
                keys[pos]=keys[parent];nodes[pos]=nodes[parent];pos=parent;
            }
            keys[pos]=next;nodes[pos]=v;
        }
    }
    dist
}
fn multiply<T:Default+Copy+Mul<Output=T>+Add<Output=T>>(a:&[T],bt:&[T],n:usize)->Vec<T>{
    let mut c=vec![T::default();n*n];
    for i in 0..n{for j in 0..n{
        let mut s=T::default();for k in 0..n{s=s+a[i*n+k]*bt[j*n+k];}
        c[i*n+j]=s;
    }}
    c
}
fn floyd<T:Copy+Default+Add<Output=T>+PartialOrd>(d:&mut[T],n:usize){
    for i in 0..n{d[i*n+i]=T::default();}
    for k in 0..n{for i in 0..n{
        let dik=d[i*n+k];
        for j in 0..n{
            let alt=dik+d[k*n+j];if alt<d[i*n+j]{d[i*n+j]=alt;}
        }
    }}
}
fn edit<T:PartialEq>(a:&[T],b:&[T])->Vec<i32>{
    let mut prev:Vec<i32>=(0..=b.len()as i32).collect();let mut curr=vec![0;b.len()+1];
    for i in 1..=a.len(){
        curr[0]=i as i32;
        for j in 1..=b.len(){
            let replace=prev[j-1]+(a[i-1]!=b[j-1])as i32;
            curr[j]=replace.min(prev[j]+1).min(curr[j-1]+1);
        }
        swap(&mut prev,&mut curr);
    }
    prev
}
fn edit_string(seed:u32)->String{
    input(1024,seed,15).iter().map(|&x|b"abcdefghijklmnop"[x as usize]as char).collect()
}
fn conv<T:Default+Copy+From<u8>+Mul<Output=T>+Add<Output=T>+Div<Output=T>>(a:&[T],n:usize)->Vec<T>{
    let mut out=vec![T::default();n*n];
    let two=T::from(2);let four=T::from(4);
    for y in 1..n-1{for x in 1..n-1{
        let i=y*n+x;
        let s=a[i-n-1]+two*a[i-n]+a[i-n+1]+two*a[i-1]+four*a[i]+two*a[i+1]
            +a[i+n-1]+two*a[i+n]+a[i+n+1];
        out[i]=s/T::from(16);
    }}
    out
}
fn transform(n:usize,complex:bool){
    let mut re=real(n,201);let mut im=if complex{real(n,202)}else{vec![0.;n]};
    let mut wr=vec![0.;n/2];let mut wi=vec![0.;n/2];
    for i in 0..n/2{
        let angle=-2.*std::f64::consts::PI*i as f64/n as f64;
        wr[i]=angle.cos();wi[i]=angle.sin();
    }
    let mut j=0;
    for i in 1..n{
        let mut bit=n>>1;while j&bit!=0{j^=bit;bit>>=1;}j^=bit;
        if i<j{re.swap(i,j);im.swap(i,j);}
    }
    let mut len=2;
    while len<=n{
        let half=len/2;let step=n/len;
        for base in (0..n).step_by(len){
            for k in 0..half{
                let a=base+k;let b=a+half;let w=k*step;
                let r=re[b]*wr[w]-im[b]*wi[w];let v=re[b]*wi[w]+im[b]*wr[w];
                re[b]=re[a]-r;im[b]=im[a]-v;re[a]+=r;im[a]+=v;
            }
        }
        len*=2;
    }
    let mut energy=0.;
    for i in 0..n{energy+=re[i]*re[i]+im[i]*im[i];}
    for i in [0,1,n/4,n/2]{print!("{} {} ",re[i],im[i]);}
    println!("{}",energy/n as f64);
}
fn main(){
    match std::env::args().nth(1).unwrap().as_str(){
        "sieve"=>println!("{} {}",sieve::<u8>(6000000),sieve::<u32>(2000000)),
        "quick"=>sorts(false),"radix"=>sorts(true),"search"=>search_suite(),
        "dijkstra"=>{
            let(a,w)=graph(60000,321,true);let(b,c)=graph(8000,322,true);let e=edges(&b,&c);
            println!("{} {}",hash(&dijkstra(60000,|i|(a[i],w[i]))),hash(&dijkstra(8000,|i|(e[i].to,e[i].weight))));
        }
        "bfs"=>{
            let(a,_)=graph(400000,0x12345678,false);let(b,_)=graph(32000,0x12345678,false);
            let e=edges(&b,&b);
            println!("{} {}",hash(&bfs(400000,|i|a[i])),hash(&bfs(32000,|i|e[i].to)));
        }
        "matrix"=>println!("{} {}",hash(&multiply(&input(384*384,123,15),&input(384*384,456,15),384)),
            digest(&multiply(&real(128*128,123),&real(128*128,456),128))),
        "floyd"=>{
            let mut a=input(320*320,123,1023);let mut b=real(128*128,456);
            floyd(&mut a,320);floyd(&mut b,128);println!("{} {}",hash(&a),digest(&b));
        }
        "lev"=>println!("{} {}",hash(&edit(&input(4096,123,15),&input(4096,456,15))),
            hash(&edit(edit_string(123).as_bytes(),edit_string(456).as_bytes()))),
        "conv"=>println!("{} {}",hash(&conv(&input(2048*2048,123,255),2048)),digest(&conv(&real(512*512,456),512))),
        "fft"=>{transform(262144,false);transform(131072,true);}
        _=>panic!("unknown algorithm"),
    }
}
