#![allow(non_snake_case, unused_mut, unused_variables, unused_parens)]

fn digest<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut h=0;
    for i in 0..(n) {
        h=(h*31+val(a[(i) as usize]))&16777215;
    }
    return h;
}

fn insertion<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    for i in 1..(n) {
        let mut v=val(a[(i) as usize]);
        let mut j=i;
        while(j>0 && val(a[(j-1) as usize])>v){
            a[(j) as usize]=T::from((val(a[(j-1) as usize])) as u8);
            j-=1;
        }
        a[(j) as usize]=T::from((v) as u8);
    }
    return digest(&a,n);
}

fn heapSort<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    let mut start=n>>1;
    let mut end=n;
    while(end>1){
        let mut k=0;
        if(start>0){
            start-=1;
            k=start;
        }
        else{
            end-=1;
            let mut v=val(a[(end) as usize]);
            a[(end) as usize]=T::from((val(a[(0) as usize])) as u8);
            a[(0) as usize]=T::from((v) as u8);
        }
        while(2*k+1<end){
            let mut p=2*k+1;
            if(p+1<end && val(a[(p) as usize])<val(a[(p+1) as usize])){
                p+=1;
            }
            if(val(a[(k) as usize])>=val(a[(p) as usize])){
                break;
            }
            let mut t=val(a[(k) as usize]);
            a[(k) as usize]=T::from((val(a[(p) as usize])) as u8);
            a[(p) as usize]=T::from((t) as u8);
            k=p;
        }
    }
    return digest(&a,n);
}

fn shellSort<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    let mut gap=n>>1;
    while(gap>0){
        for i in gap..(n) {
            let mut v=val(a[(i) as usize]);
            let mut j=i;
            while(j>=gap && val(a[(j-gap) as usize])>v){
                a[(j) as usize]=T::from((val(a[(j-gap) as usize])) as u8);
                j-=gap;
            }
            a[(j) as usize]=T::from((v) as u8);
        }
        gap=gap>>1;
    }
    return digest(&a,n);
}

fn countingSort<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    let mut c=vec![0i32; (128) as usize];
    for i in 0..(n) {
        c[(val(a[(i) as usize])) as usize]+=1;
    }
    let mut p=0;
    for j in 0..(128) {
        for k in 0..(c[(j) as usize]) {
            a[(p) as usize]=T::from((j) as u8);
            p+=1;
        }
    }
    return digest(&a,n);
}

fn quickSelect<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    let mut lo=0;
    let mut hi=n-1;
    let mut k=n>>1;
    while(lo<hi){
        let mut x=val(a[((lo+hi)>>1) as usize]);
        let mut i=lo;
        let mut j=hi;
        while(i<=j){
            while(val(a[(i) as usize])<x){
                i+=1;
            }
            while(val(a[(j) as usize])>x){
                j-=1;
            }
            if(i<=j){
                let mut tmp=val(a[(i) as usize]);
                a[(i) as usize]=T::from((val(a[(j) as usize])) as u8);
                a[(j) as usize]=T::from((tmp) as u8);
                i+=1;
                j-=1;
            }
        }
        if(k<=j){
            hi=j;
        }
        else{
            if(k>=i){
                lo=i;
            }
            else{
                break;
            }
        }
    }
    return val(a[(k) as usize]);
}

fn lis<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut tail=vec![0i32; (n) as usize];
    let mut len=0;
    for i in 0..(n) {
        let mut l=0;
        let mut r=len;
        while(l<r){
            let mut mid=(l+r)>>1;
            if(tail[(mid) as usize]<val(a[(i) as usize])){
                l=mid+1;
            }
            else{
                r=mid;
            }
        }
        tail[(l) as usize]=val(a[(i) as usize]);
        if(l==len){
            len+=1;
        }
    }
    return len*1000+tail[(len-1) as usize];
}

fn nextGreater<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut st=vec![0i32; (n) as usize];
    let mut out=vec![0i32; (n) as usize];
    let mut top=0;
    for i in 0..(n) {
        while(top>0 && val(a[(st[(top-1) as usize]) as usize])<val(a[(i) as usize])){
            top-=1;
            out[(st[(top) as usize]) as usize]=i+1;
        }
        st[(top) as usize]=i;
        top+=1;
    }
    return digest(&out,n);
}

fn rainWater<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut l=0;
    let mut r=n-1;
    let mut x=0;
    let mut y=0;
    let mut total=0;
    while(l<=r){
        if(val(a[(l) as usize])<=val(a[(r) as usize])){
            if(val(a[(l) as usize])>x){
                x=val(a[(l) as usize]);
            }
            total+=x-val(a[(l) as usize]);
            l+=1;
        }
        else{
            if(val(a[(r) as usize])>y){
                y=val(a[(r) as usize]);
            }
            total+=y-val(a[(r) as usize]);
            r-=1;
        }
    }
    return total;
}

fn pairCount<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut c=vec![0i32; (128) as usize];
    let mut target=65;
    if(val(a[(0) as usize])>64){
        target=161;
    }
    let mut total=0;
    for i in 0..(n) {
        total+=c[(target-val(a[(i) as usize])) as usize];
        c[(val(a[(i) as usize])) as usize]+=1;
    }
    return total;
}

fn majority<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut votes=0;
    let mut v=0;
    for i in 0..(n) {
        if(votes==0){
            v=val(a[(i) as usize]);
        }
        if(val(a[(i) as usize])==v){
            votes+=1;
        }
        else{
            votes-=1;
        }
    }
    let mut count=0;
    for j in 0..(n) {
        if(val(a[(j) as usize])==v){
            count+=1;
        }
    }
    if(count*2>n){
        return v;
    }
    return 0-count;
}

fn zFunction<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut z=vec![0i32; (n) as usize];
    let mut l=0;
    let mut r=0;
    for i in 1..(n) {
        let mut len=0;
        if(i<r){
            len=z[(i-l) as usize];
            if(len>r-i){
                len=r-i;
            }
        }
        while(i+len<n && val(a[(len) as usize])==val(a[(i+len) as usize])){
            len+=1;
        }
        z[(i) as usize]=len;
        if(i+len>r){
            l=i;
            r=i+len;
        }
    }
    return digest(&z,n);
}

fn manacher<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut d=vec![0i32; (n) as usize];
    let mut l=0;
    let mut r=0;
    for i in 0..(n) {
        let mut k=1;
        if(i<r){
            k=d[(l+r-i-1) as usize];
            if(k>r-i){
                k=r-i;
            }
        }
        while(k<=i && i+k<n && val(a[(i-k) as usize])==val(a[(i+k) as usize])){
            k+=1;
        }
        d[(i) as usize]=k;
        if(i+k>r){
            l=i-k+1;
            r=i+k;
        }
    }
    return digest(&d,n);
}

fn palSubsequence<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (n) as usize];
    let mut i=n;
    while(i>0){
        i-=1;
        let mut prev=0;
        dp[(i) as usize]=1;
        for j in i+1..(n) {
            let mut t=dp[(j) as usize];
            if(val(a[(i) as usize])==val(a[(j) as usize])){
                dp[(j) as usize]=prev+2;
            }
            else{
                if(dp[(j-1) as usize]>t){
                    dp[(j) as usize]=dp[(j-1) as usize];
                }
            }
            prev=t;
        }
    }
    return dp[(n-1) as usize];
}

fn commonSubstring<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut half=n>>1;
    let mut dp=vec![0i32; (half+1) as usize];
    let mut best=0;
    for i in 0..(half) {
        let mut j=half;
        while(j>0){
            if(val(a[(i) as usize])==val(a[(half+j-1) as usize])){
                dp[(j) as usize]=dp[(j-1) as usize]+1;
                if(dp[(j) as usize]>best){
                    best=dp[(j) as usize];
                }
            }
            else{
                dp[(j) as usize]=0;
            }
            j-=1;
        }
    }
    return best;
}

fn coinChange<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (70001) as usize];
    for i in 1..(70001) {
        let mut best=i;
        for j in 0..(n) {
            let mut v=val(a[(j) as usize]);
            if(i>=v && dp[(i-v) as usize]+1<best){
                best=dp[(i-v) as usize]+1;
            }
        }
        dp[(i) as usize]=best;
    }
    return digest(&dp,70001);
}

fn rodCut<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (n+1) as usize];
    for i in 1..=(n) {
        let mut best=0;
        for j in 1..=(i) {
            let mut v=val(a[(j-1) as usize])+dp[(i-j) as usize];
            if(v>best){
                best=v;
            }
        }
        dp[(i) as usize]=best;
    }
    return digest(&dp,n+1);
}

fn matrixChain<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (n*n) as usize];
    for width in 2..(n) {
        for i in 0..(n-width) {
            let mut j=i+width;
            let mut best=1000000000;
            for k in i+1..(j) {
                let mut v=dp[(i*n+k) as usize]+dp[(k*n+j) as usize]+val(a[(i) as usize])*val(a[(k) as usize])*val(a[(j) as usize]);
                if(v<best){
                    best=v;
                }
            }
            dp[(i*n+j) as usize]=best;
        }
    }
    return dp[(n-1) as usize];
}

fn endGame<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (n) as usize];
    for i in 0..(n) {
        dp[(i) as usize]=val(a[(i) as usize]);
    }
    for width in 1..(n) {
        for j in 0..(n-width) {
            let mut x=val(a[(j) as usize])-dp[(j+1) as usize];
            let mut y=val(a[(j+width) as usize])-dp[(j) as usize];
            if(x>y){
                dp[(j) as usize]=x;
            }
            else{
                dp[(j) as usize]=y;
            }
        }
    }
    return dp[(0) as usize];
}

fn trianglePath<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (1701) as usize];
    let mut p=n;
    let mut best=0;
    let mut i=1700;
    while(i>0){
        i-=1;
        for j in 0..=(i) {
            let mut v=dp[(j) as usize];
            if(dp[(j+1) as usize]>v){
                v=dp[(j+1) as usize];
            }
            p-=1;
            dp[(j) as usize]=v+val(a[(p) as usize]);
            if(dp[(j) as usize]>best){
                best=dp[(j) as usize];
            }
        }
    }
    return best;
}

fn gridCost<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (1024) as usize];
    for i in 0..(n) {
        let mut j=i&1023;
        let mut v=dp[(j) as usize];
        if(j>0 && (i<1024 || dp[(j-1) as usize]<v)){
            v=dp[(j-1) as usize];
        }
        dp[(j) as usize]=val(a[(i) as usize])+v;
    }
    return dp[(1023) as usize];
}

fn components<T: Copy+Into<i32>+From<u8>>(a: &mut [T], n: i32) -> i32 {
    let mut q=vec![0i32; (n) as usize];
    let mut count=0;
    for i in 0..(n) {
        if((val(a[(i) as usize])&1)==1){
            let mut front=0;
            let mut end=1;
            q[(0) as usize]=i;
            a[(i) as usize]=T::from((0) as u8);
            count+=1;
            while(front<end){
                let mut k=q[(front) as usize];
                front+=1;
                for j in 0..(4) {
                    let mut b=k;
                    if(j==0 && (k&511)>0){
                        b=k-1;
                    }
                    if(j==1 && (k&511)<511){
                        b=k+1;
                    }
                    if(j==2 && k>=512){
                        b=k-512;
                    }
                    if(j==3 && k+512<n){
                        b=k+512;
                    }
                    if((val(a[(b) as usize])&1)==1){
                        a[(b) as usize]=T::from((0) as u8);
                        q[(end) as usize]=b;
                        end+=1;
                    }
                }
            }
        }
    }
    return count;
}

fn depthFirst<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut st=vec![0i32; (2*n+1) as usize];
    let mut used=vec![0i32; (n) as usize];
    let mut top=1;
    let mut h=0;
    while(top>0){
        top-=1;
        let mut k=st[(top) as usize];
        if(used[(k) as usize]==0){
            used[(k) as usize]=1;
            h=(h*31+k)&16777215;
            st[(top) as usize]=(k+1)%n;
            st[(top+1) as usize]=(k+val(a[(k) as usize]))%n;
            top+=2;
        }
    }
    return h;
}

fn prim<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut cost=vec![0i32; (1024) as usize];
    let mut seen=vec![0i32; (1024) as usize];
    for i in 1..(1024) {
        cost[(i) as usize]=999;
    }
    let mut sum=0;
    for t in 0..(1024) {
        let mut v=0;
        let mut best=1000;
        for j in 0..(1024) {
            if(seen[(j) as usize]==0 && cost[(j) as usize]<best){
                v=j;
                best=cost[(j) as usize];
            }
        }
        seen[(v) as usize]=1;
        sum+=best;
        for k in 0..(1024) {
            let mut w=val(a[(v*1024+k) as usize])+val(a[(k*1024+v) as usize]);
            if(w<cost[(k) as usize]){
                cost[(k) as usize]=w;
            }
        }
    }
    return sum;
}

fn bellmanFord<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut d=vec![0i32; (n) as usize];
    for i in 1..(n) {
        d[(i) as usize]=10000000;
    }
    for pass in 1..(n) {
        let mut changed=0;
        let mut k=n;
        while(k>0){
            k-=1;
            let mut j=(k+1)%n;
            let mut b=(k+7)%n;
            if(d[(j) as usize]>d[(k) as usize]+val(a[(k) as usize])){
                d[(j) as usize]=d[(k) as usize]+val(a[(k) as usize]);
                changed=1;
            }
            if(d[(b) as usize]>d[(k) as usize]+val(a[(j) as usize])){
                d[(b) as usize]=d[(k) as usize]+val(a[(j) as usize]);
                changed=1;
            }
        }
        if(changed==0){
            break;
        }
    }
    return digest(&d,n);
}

fn weightedSchedule<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut dp=vec![0i32; (n+1) as usize];
    for i in 1..=(n) {
        let mut start=i-val(a[(i-1) as usize]);
        if(start<0){
            start=0;
        }
        let mut v=dp[(start) as usize]+val(a[(n-i) as usize]);
        if(v>dp[(i-1) as usize]){
            dp[(i) as usize]=v;
        }
        else{
            dp[(i) as usize]=dp[(i-1) as usize];
        }
    }
    return dp[(n) as usize];
}

fn histogram<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut st=vec![0i32; (n+1) as usize];
    let mut top=0;
    let mut best=0;
    for i in 0..=(n) {
        while(top>0 && (i==n || val(a[(st[(top-1) as usize]) as usize])>val(a[(i) as usize]))){
            top-=1;
            let mut l=0;
            if(top>0){
                l=st[(top-1) as usize]+1;
            }
            let mut area=val(a[(st[(top) as usize]) as usize])*(i-l);
            if(area>best){
                best=area;
            }
        }
        st[(top) as usize]=i;
        top+=1;
    }
    return best;
}

fn sparseMin<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut table=vec![0i32; (n*18) as usize];
    for i in 0..(n) {
        table[(i) as usize]=val(a[(i) as usize]);
    }
    for k in 1..=(17) {
        let mut step=1<<(k-1);
        for j in 0..=(n-2*step) {
            let mut x=table[((k-1)*n+j) as usize];
            let mut y=table[((k-1)*n+j+step) as usize];
            if(y<x){
                x=y;
            }
            table[(k*n+j) as usize]=x;
        }
    }
    let mut sum=0;
    for t in 0..(n) {
        let mut level=val(a[(t) as usize])%16;
        let mut width=1<<level;
        let mut l=t%(n-2*width);
        let mut x=table[(level*n+l) as usize];
        let mut y=table[(level*n+l+(width>>1)) as usize];
        if(y<x){
            x=y;
        }
        sum+=x;
    }
    return sum;
}

fn distinctWindow<T: Copy+Into<i32>+From<u8>>(a: &[T], n: i32) -> i32 {
    let mut freq=vec![0i32; (128) as usize];
    let mut count=0;
    let mut total=0;
    for i in 0..(n) {
        if(i>=48){
            let mut v=val(a[(i-48) as usize]);
            freq[(v) as usize]-=1;
            if(freq[(v) as usize]==0){
                count-=1;
            }
        }
        if(freq[(val(a[(i) as usize])) as usize]==0){
            count+=1;
        }
        freq[(val(a[(i) as usize])) as usize]+=1;
        if(i>=47){
            total+=count;
        }
    }
    return total;
}

fn val<T: Into<i32>>(v: T) -> i32 { v.into() }
fn data_for(n: i32) -> (Vec<i32>, Vec<u8>) {
    let mut x=vec![0; n as usize];
    let mut y=vec![0; n as usize];
    let mut s=712367u32;
    for (a,b) in x.iter_mut().zip(&mut y) {
        s^=s<<13; s^=s>>17; s^=s<<5;
        *a=1+(s&63) as i32;
        *b=65+((s>>8)&31) as u8;
    }
    (x,y)
}

fn main(){
    match std::env::args().nth(1).unwrap().as_str() {
        "insertion" => {
            let n=5200;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", insertion(&mut x,n), insertion(&mut y,n));
        }
        "heapSort" => {
            let n=100000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", heapSort(&mut x,n), heapSort(&mut y,n));
        }
        "shellSort" => {
            let n=110000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", shellSort(&mut x,n), shellSort(&mut y,n));
        }
        "countingSort" => {
            let n=1000000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", countingSort(&mut x,n), countingSort(&mut y,n));
        }
        "quickSelect" => {
            let n=420000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", quickSelect(&mut x,n), quickSelect(&mut y,n));
        }
        "lis" => {
            let n=240000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", lis(&mut x,n), lis(&mut y,n));
        }
        "nextGreater" => {
            let n=450000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", nextGreater(&mut x,n), nextGreater(&mut y,n));
        }
        "rainWater" => {
            let n=1000000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", rainWater(&mut x,n), rainWater(&mut y,n));
        }
        "pairCount" => {
            let n=300000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", pairCount(&mut x,n), pairCount(&mut y,n));
        }
        "majority" => {
            let n=1200000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", majority(&mut x,n), majority(&mut y,n));
        }
        "zFunction" => {
            let n=800000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", zFunction(&mut x,n), zFunction(&mut y,n));
        }
        "manacher" => {
            let n=650000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", manacher(&mut x,n), manacher(&mut y,n));
        }
        "palSubsequence" => {
            let n=3200;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", palSubsequence(&mut x,n), palSubsequence(&mut y,n));
        }
        "commonSubstring" => {
            let n=5500;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", commonSubstring(&mut x,n), commonSubstring(&mut y,n));
        }
        "coinChange" => {
            let n=100;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", coinChange(&mut x,n), coinChange(&mut y,n));
        }
        "rodCut" => {
            let n=4000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", rodCut(&mut x,n), rodCut(&mut y,n));
        }
        "matrixChain" => {
            let n=300;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", matrixChain(&mut x,n), matrixChain(&mut y,n));
        }
        "endGame" => {
            let n=3800;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", endGame(&mut x,n), endGame(&mut y,n));
        }
        "trianglePath" => {
            let n=1445850;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", trianglePath(&mut x,n), trianglePath(&mut y,n));
        }
        "gridCost" => {
            let n=1048576;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", gridCost(&mut x,n), gridCost(&mut y,n));
        }
        "components" => {
            let n=262144;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", components(&mut x,n), components(&mut y,n));
        }
        "depthFirst" => {
            let n=350000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", depthFirst(&mut x,n), depthFirst(&mut y,n));
        }
        "prim" => {
            let n=1048576;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", prim(&mut x,n), prim(&mut y,n));
        }
        "bellmanFord" => {
            let n=4096;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", bellmanFord(&mut x,n), bellmanFord(&mut y,n));
        }
        "weightedSchedule" => {
            let n=900000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", weightedSchedule(&mut x,n), weightedSchedule(&mut y,n));
        }
        "histogram" => {
            let n=400000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", histogram(&mut x,n), histogram(&mut y,n));
        }
        "sparseMin" => {
            let n=131072;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", sparseMin(&mut x,n), sparseMin(&mut y,n));
        }
        "distinctWindow" => {
            let n=800000;
            let (mut x,mut y)=data_for(n);
            println!("{} {}", distinctWindow(&mut x,n), distinctWindow(&mut y,n));
        }
        _ => panic!("case"),
    }
}
