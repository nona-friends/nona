#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>
using namespace std;
using I=int32_t;
using U=uint32_t;
using A=vector<I>;
struct Pair{I x,y;};
A gen(int n,U seed,U mask){
    A a(n);
    for(auto& v:a){
        seed^=seed<<13;seed^=seed>>17;seed^=seed<<5;
        v=seed&mask;
    }
    return a;
}
A nums(int n,U seed){
    auto a=gen(n,seed,1023);
    for(auto& v:a)v-=512;
    return a;
}
vector<double> realData(int n,U seed){
    auto a=nums(n,seed);
    vector<double> b(n);
    for(int i=0;i<n;i++)b[i]=a[i]/4.;
    return b;
}
string letters(const A& a){
    string s;s.reserve(a.size());
    for(I x:a)s+="abcd"[x];
    return s;
}
vector<Pair> pairs(const A& a,const A& b){
    vector<Pair> p;p.reserve(a.size());
    for(int i=0;i<int(a.size());i++)p.push_back({a[i],b[i]});
    return p;
}
U digest(const A& a){
    U h=0;for(auto x:a)h=33*h+x;
    return h;
}
template<class T,class Less>
void mergeSort(vector<T>& a,Less lt){
    int n=a.size();
    vector<T> b(n);
    for(int w=1;w<n;w*=2){
        for(int l=0;l<n;l+=2*w){
            int m=min(l+w,n),r=min(l+2*w,n),i=l,j=m;
            for(int k=l;k<r;k++){
                bool left=j==r||(i<m&&!lt(a[j],a[i]));
                b[k]=move(a[left?i++:j++]);
            }
        }
        a.swap(b);
    }
}
void sorting(){
    auto a=gen(160000,11,16777215),s=gen(30000,12,4095);
    mergeSort(a,less<I>{});
    vector<string> words;vector<Pair> items;
    words.reserve(s.size());items.reserve(s.size());
    for(int i=0;i<int(s.size());i++){
        string t;
        for(int j=28;j>=0;j-=4)t+="0123456789abcdef"[(s[i]>>j)&15];
        words.push_back(move(t));items.push_back({s[i],i});
    }
    mergeSort(words,less<string>{});
    mergeSort(items,[](Pair a,Pair b){return a.x<b.x;});
    U u=0,v=0;
    for(int i=0;i<int(s.size());i++){
        for(char c:words[i])u=u*33+c;
        v=33*(33*v+items[i].x)+items[i].y;
    }
    cout<<digest(a)<<" "<<u<<" "<<v<<"\n";
}
template<class T> U kmp(const T& a,const T& b){
    A f(b.size());
    int j=0;
    for(int i=1;i<int(b.size());i++){
        while(j&&b[i]!=b[j])j=f[j-1];
        if(b[i]==b[j])j++;
        f[i]=j;
    }
    U h=0;j=0;
    for(int i=0;i<int(a.size());i++){
        while(j&&a[i]!=b[j])j=f[j-1];
        if(a[i]==b[j])j++;
        if(j==int(b.size())){h=33*h+i;j=f[j-1];}
    }
    return h;
}
template<class T> U lcs(const T& a,const T& b){
    A dp(b.size()+1);
    for(auto x:a){
        I prev=0;
        for(int j=1;j<=int(b.size());j++){
            I old=dp[j];
            dp[j]=x==b[j-1]?prev+1:max(dp[j-1],old);
            prev=old;
        }
    }
    return digest(dp);
}
template<class F> U bag(int n,int cap,F read){
    A dp(cap+1);
    for(int i=0;i<n;i++){
        auto [x,y]=read(i);
        for(int j=cap;j>x;j--)dp[j]=max(dp[j],dp[j-x-1]+y+1);
    }
    return digest(dp);
}
I root(A& p,I x){
    while(p[x]>=0){
        if(p[p[x]]>=0)p[x]=p[p[x]];
        x=p[x];
    }
    return x;
}
template<class F> U ds(int n,int m,F read){
    A p(n,-1);
    for(int i=0;i<m;i++){
        auto e=read(i);
        I x=root(p,e.x),y=root(p,e.y);
        if(x!=y){
            if(p[x]>p[y])swap(x,y);
            p[x]+=p[y];p[y]=x;
        }
    }
    return digest(p);
}
template<class F> U topo(int n,F target){
    A deg(n),q(n);
    for(int i=0;i<3*(n-1);i++)deg[target(i)]++;
    int end=0;
    for(int i=0;i<n;i++)if(!deg[i])q[end++]=i;
    for(int i=0;i<end;i++){
        int u=q[i];
        if(u<n-1)for(int k=3*u;k<3*u+3;k++){
            I v=target(k);
            if(!--deg[v])q[end++]=v;
        }
    }
    if(end!=n)abort();
    return digest(q);
}
U dag(int n,bool obj){
    auto a=gen(3*(n-1),55,16777215);A b(a.size());
    for(int u=0;u<n-1;u++)for(int k=3*u;k<3*u+3;k++){
        a[k]=u+1+a[k]%(n-u-1);b[k]=u;
    }
    if(obj){
        auto e=pairs(b,a);
        return topo(n,[&](int i){return e[i].y;});
    }
    return topo(n,[&](int i){return a[i];});
}
template<class T> I kadane(const vector<T>& a){
    T sum=a[0],best=sum;
    for(int i=1;i<int(a.size());i++){
        sum=sum>0?sum+a[i]:a[i];
        best=max(best,sum);
    }
    return I(4*best);
}
template<class T> U windowMax(const vector<T>& a,int w){
    A q(a.size());int l=0,r=0;U h=0;
    for(int i=0;i<int(a.size());i++){
        if(l<r&&q[l]<=i-w)l++;
        while(l<r&&a[q[r-1]]<=a[i])r--;
        q[r++]=i;
        if(i>=w-1)h=33*h+I(4*a[q[l]]);
    }
    return h;
}
template<class T> U prefix(vector<T> a,int n){
    for(int y=0;y<n;y++){
        T sum=0;
        for(int x=0;x<n;x++){
            int i=y*n+x;
            sum+=a[i];
            a[i]=y==0?sum:sum+a[i-n];
        }
    }
    U h=0;for(auto x:a)h=h*33+U(int64_t(4LL*x));
    return h;
}
template<class T> U fenwick(const vector<T>& a,const A& idx,int n){
    vector<T> tree(n+1);U h=0;
    for(int i=0;i<int(a.size());i++){
        for(int k=idx[i]+1;k<=n;k+=k&-k)tree[k]+=a[i];
        T s=0;
        for(int k=idx[a.size()-1-i]+1;k>0;k-=k&-k)s+=tree[k];
        h=33*h+I(s*4);
    }
    return h;
}
A expand(const A& a){
    A b(4*a.size());
    for(int i=0;i<int(b.size());i++)b[i]=a[i>>2];
    return b;
}
template<class T> U rle(const T& a){
    A vals(a.size()),lens(a.size());int n=0;
    for(I x:a){
        if(n&&x==vals[n-1])lens[n-1]++;
        else{vals[n]=x;lens[n++]=1;}
    }
    U h=n;for(int i=0;i<n;i++)h=33*(33*h+vals[i])+lens[i];
    return h;
}
void show(U x,U y){cout<<x<<" "<<y<<"\n";}
int main(int argc,char** argv){
    if(argc!=2)return 1;
    string c=argv[1];
    if(c=="merge")sorting();
    else if(c=="kmp")show(kmp(gen(1400000,21,3),gen(6,22,3)),kmp(letters(gen(900000,23,3)),letters(gen(5,24,3))));
    else if(c=="lcs")show(lcs(gen(2400,25,15),gen(2200,26,15)),lcs(letters(gen(1600,27,3)),letters(gen(1500,28,3))));
    else if(c=="bag"){
        auto a=gen(850,31,255),b=gen(850,32,1023);
        auto e=pairs(gen(450,33,255),gen(450,34,1023));
        show(bag(850,16384,[&](int i){return Pair{a[i],b[i]};}),bag(450,8192,[&](int i){return e[i];}));
    }else if(c=="union"){
        auto a=gen(550000,41,262143),b=gen(550000,42,262143);
        auto e=pairs(gen(145000,43,65535),gen(145000,44,65535));
        show(ds(262144,550000,[&](int i){return Pair{a[i],b[i]};}),ds(65536,145000,[&](int i){return e[i];}));
    }else if(c=="topo")show(dag(220000,false),dag(90000,true));
    else if(c=="kadane")show(kadane(nums(2100000,61)),kadane(realData(1050000,62)));
    else if(c=="window")show(windowMax(nums(900000,63),128),windowMax(realData(450000,64),63));
    else if(c=="prefix")show(prefix(nums(1536*1536,65),1536),prefix(realData(896*896,66),896));
    else if(c=="fenwick")show(fenwick(nums(350000,67),gen(350000,68,262143),262144),fenwick(realData(160000,69),gen(160000,70,65535),65536));
    else if(c=="rle")show(rle(expand(gen(400000,71,255))),rle(letters(expand(gen(240000,72,3)))));
    else return 1;
}
