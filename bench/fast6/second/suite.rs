use std::ops::AddAssign;

#[derive(Default,Copy,Clone)]
struct Pair { x:i32, y:i32 }

fn gen(n:usize,mut seed:u32,mask:u32)->Vec<i32>{
    (0..n).map(|_|{
        seed^=seed<<13;seed^=seed>>17;seed^=seed<<5;
        (seed&mask) as i32
    }).collect()
}
fn nums(n:usize,seed:u32)->Vec<i32>{
    let mut a=gen(n,seed,1023);
    for v in &mut a {*v-=512;}
    a
}
fn real(n:usize,seed:u32)->Vec<f64>{
    nums(n,seed).into_iter().map(|x| x as f64/4.).collect()
}
fn letters(a:&[i32])->String{
    let mut s=String::with_capacity(a.len());
    for &x in a {s.push(b"abcd"[x as usize] as char);}
    s
}
fn pairs(a:&[i32],b:&[i32])->Vec<Pair>{
    a.iter().zip(b).map(|(&x,&y)| Pair{x,y}).collect()
}
fn mix(h:u32,v:i32)->u32{h.wrapping_mul(33).wrapping_add(v as u32)}
fn digest(a:&[i32])->u32{a.iter().fold(0,|h,&v|mix(h,v))}
fn merge<T:Default>(mut a:Vec<T>,lt:impl Fn(&T,&T)->bool)->Vec<T>{
    let n=a.len();
    let mut b:Vec<T>=(0..n).map(|_|T::default()).collect();
    let mut w=1;
    while w<n{
        for l in (0..n).step_by(2*w){
            let m=n.min(l+w);let r=n.min(l+2*w);
            let (mut i,mut j)=(l,m);
            for dst in &mut b[l..r]{
                let k=if j==r||(i<m&&!lt(&a[j],&a[i])){i+=1;i-1}else{j+=1;j-1};
                *dst=std::mem::take(&mut a[k]);
            }
        }
        std::mem::swap(&mut a,&mut b);
        w*=2;
    }
    a
}
fn sorting(){
    let s=gen(30000,12,4095);
    let m=merge(gen(160000,11,16777215),|a,b|a<b);
    let words=s.iter().map(|&v|{
        let mut t=String::with_capacity(8);
        for j in (0..8).rev(){t.push(b"0123456789abcdef"[((v>>(4*j))&15) as usize] as char);}
        t
    }).collect();
    let items=s.iter().enumerate().map(|(i,&x)|Pair{x,y:i as i32}).collect();
    let y=merge::<String>(words,|a,b|a<b);
    let z=merge::<Pair>(items,|a,b|a.x<b.x);
    let (mut u,mut v)=(0,0);
    for (word,p) in y.iter().zip(z){
        for c in word.bytes(){u=mix(u,c as i32);}
        v=mix(mix(v,p.x),p.y);
    }
    println!("{} {} {}",digest(&m),u,v);
}
fn kmp<T:Eq>(a:&[T],b:&[T])->u32{
    let mut f=vec![0i32;b.len()];
    let mut j=0;
    for i in 1..b.len(){
        while j>0&&b[i]!=b[j]{j=f[j-1] as usize;}
        if b[i]==b[j]{j+=1;}
        f[i]=j as i32;
    }
    j=0;
    let mut h=0;
    for (i,x) in a.iter().enumerate(){
        while j>0&&*x!=b[j]{j=f[j-1] as usize;}
        if *x==b[j]{j+=1;}
        if j==b.len(){h=mix(h,i as i32);j=f[j-1] as usize;}
    }
    h
}
fn lcs<T:Eq>(a:&[T],b:&[T])->u32{
    let mut dp=vec![0;b.len()+1];
    for x in a{
        let mut prev=0;
        for j in 1..=b.len(){
            let old=dp[j];
            dp[j]=if *x==b[j-1]{prev+1}else{old.max(dp[j-1])};
            prev=old;
        }
    }
    digest(&dp)
}
fn bag(n:usize,cap:usize,read:impl Fn(usize)->Pair)->u32{
    let mut d=vec![0;cap+1];
    for i in 0..n{
        let Pair{x,y}=read(i);let w=x as usize+1;
        for j in (w..=cap).rev(){d[j]=d[j].max(d[j-w]+y+1);}
    }
    digest(&d)
}
fn root(p:&mut [i32],mut x:usize)->usize{
    while p[x]>=0{
        if p[p[x] as usize]>=0{p[x]=p[p[x] as usize];}
        x=p[x] as usize;
    }
    x
}
fn ds(n:usize,m:usize,read:impl Fn(usize)->Pair)->u32{
    let mut p=vec![-1;n];
    for i in 0..m{
        let e=read(i);
        let mut x=root(&mut p,e.x as usize);let mut y=root(&mut p,e.y as usize);
        if x!=y{
            if p[x]>p[y]{std::mem::swap(&mut x,&mut y);}
            p[x]+=p[y];p[y]=x as i32;
        }
    }
    digest(&p)
}
fn topo(n:usize,target:impl Fn(usize)->i32)->u32{
    let mut deg=vec![0i32;n];let mut q=vec![0i32;n];
    for i in 0..3*(n-1){deg[target(i) as usize]+=1;}
    let mut end=0;
    for i in 0..n{if deg[i]==0{q[end]=i as i32;end+=1;}}
    let mut i=0;
    while i<end{
        let u=q[i] as usize;
        if u<n-1{
            for k in 3*u..3*u+3{
                let v=target(k) as usize;
                deg[v]-=1;
                if deg[v]==0{q[end]=v as i32;end+=1;}
            }
        }
        i+=1;
    }
    assert_eq!(end,n);
    digest(&q)
}
fn dag(n:usize,obj:bool)->u32{
    let mut a=gen(3*(n-1),55,16777215);let mut b=vec![0;a.len()];
    for u in 0..n-1{for k in 3*u..3*u+3{
        a[k]=u as i32+1+a[k]%((n-u-1) as i32);
        b[k]=u as i32;
    }}
    if obj{let e=pairs(&b,&a);topo(n,|i|e[i].y)}else{topo(n,|i|a[i])}
}
trait Value:Copy+Default+PartialOrd+AddAssign{
    fn scaled(self)->i32;
}
impl Value for i32{fn scaled(self)->i32{self.wrapping_mul(4)}}
impl Value for f64{fn scaled(self)->i32{(4.*self) as i32}}
fn kadane<T:Value>(a:&[T])->u32{
    let mut sum=a[0];let mut best=sum;
    for &v in &a[1..]{
        if sum>T::default(){sum+=v;}else{sum=v;}
        if sum>best{best=sum;}
    }
    best.scaled() as u32
}
fn window<T:Value>(a:&[T],w:usize)->u32{
    let mut q=vec![0i32;a.len()];
    let (mut l,mut r,mut h)=(0,0,0);
    for (i,&x) in a.iter().enumerate(){
        if l<r&&(q[l] as usize)+w<=i{l+=1;}
        while l<r&&a[q[r-1] as usize]<=x{r-=1;}
        q[r]=i as i32;r+=1;
        if i>=w-1{h=mix(h,a[q[l] as usize].scaled());}
    }
    h
}
fn prefix<T:Value>(mut a:Vec<T>,n:usize)->u32{
    for y in 0..n{
        let mut sum=T::default();
        for x in 0..n{
            let i=y*n+x;
            sum+=a[i];
            let mut v=sum;
            if y>0{v+=a[i-n];}
            a[i]=v;
        }
    }
    a.into_iter().fold(0,|h,x|mix(h,x.scaled()))
}
fn fenwick<T:Value>(a:&[T],idx:&[i32],n:usize)->u32{
    let mut tree=vec![T::default();n+1];let mut h=0;
    for (i,&x) in a.iter().enumerate(){
        let mut k=idx[i] as usize+1;
        while k<=n{tree[k]+=x;k+=k&k.wrapping_neg();}
        k=idx[a.len()-1-i] as usize+1;
        let mut s=T::default();
        while k>0{s+=tree[k];k-=k&k.wrapping_neg();}
        h=mix(h,s.scaled());
    }
    h
}
fn expand(a:&[i32])->Vec<i32>{
    (0..4*a.len()).map(|i|a[i>>2]).collect()
}
fn rle<T:Copy+Into<i32>>(a:&[T])->u32{
    let mut vals=vec![0;a.len()];let mut lens=vec![0;a.len()];
    let mut n=0usize;
    for &v in a{
        let x=v.into();
        if n>0&&x==vals[n-1]{lens[n-1]+=1;}else{vals[n]=x;lens[n]=1;n+=1;}
    }
    let mut h=n as u32;
    for i in 0..n{h=mix(mix(h,vals[i]),lens[i]);}
    h
}
fn show(x:u32,y:u32){println!("{} {}",x,y);}
fn main(){
    match std::env::args().nth(1).unwrap().as_str(){
        "merge"=>sorting(),
        "kmp"=>show(kmp(&gen(1400000,21,3),&gen(6,22,3)),kmp(letters(&gen(900000,23,3)).as_bytes(),letters(&gen(5,24,3)).as_bytes())),
        "lcs"=>show(lcs(&gen(2400,25,15),&gen(2200,26,15)),lcs(letters(&gen(1600,27,3)).as_bytes(),letters(&gen(1500,28,3)).as_bytes())),
        "bag"=>{
            let a=gen(850,31,255);let b=gen(850,32,1023);
            let e=pairs(&gen(450,33,255),&gen(450,34,1023));
            show(bag(850,16384,|i|Pair{x:a[i],y:b[i]}),bag(450,8192,|i|e[i]));
        }
        "union"=>{
            let a=gen(550000,41,262143);let b=gen(550000,42,262143);
            let e=pairs(&gen(145000,43,65535),&gen(145000,44,65535));
            show(ds(262144,550000,|i|Pair{x:a[i],y:b[i]}),ds(65536,145000,|i|e[i]));
        }
        "topo"=>show(dag(220000,false),dag(90000,true)),
        "kadane"=>show(kadane(&nums(2100000,61)),kadane(&real(1050000,62))),
        "window"=>show(window(&nums(900000,63),128),window(&real(450000,64),63)),
        "prefix"=>show(prefix(nums(1536*1536,65),1536),prefix(real(896*896,66),896)),
        "fenwick"=>show(fenwick(&nums(350000,67),&gen(350000,68,262143),262144),fenwick(&real(160000,69),&gen(160000,70,65535),65536)),
        "rle"=>show(rle(&expand(&gen(400000,71,255))),rle(letters(&expand(&gen(240000,72,3))).as_bytes())),
        _=>panic!("case")
    }
}
