#pragma once
#include <cstdint>
#include <cstring>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <algorithm>
#include <string>
#include <string_view>
#include <utility>
#include <immintrin.h>
#include <unistd.h>
#include <limits>
using I=int32_t; using U=uint32_t; using B=uint8_t; using L=int64_t; using D=double;
using Str=std::string;
using std::swap;
static char** arguments;
static int nargs;
// No JS side effects before commit. Re-enter the ordinary Nona executable on
// an unsupported runtime value. The fast ABI accepts pure single-shot scripts.
[[noreturn]] __attribute__((cold)) static void reject(const char* fileName=__builtin_FILE(),int line=__builtin_LINE()){
    const char* required=std::getenv("NONA6_REQUIRE_FAST");
    if(required&&required[0]=='1'){
        std::fprintf(stderr,"Fast path guard rejected at %s:%d\n",fileName,line);
        std::_Exit(86);
    }
    Str file=Str(arguments[0])+".base";
    execv(file.c_str(),arguments);
    std::abort();
}
static inline U bits(L x){return U(x);}
static inline U bits(D x){
    if(!(x>=-0x1p53 && x<=0x1p53))reject();
    return U(L(x));
}
static inline I narrow(L v){if(v<INT32_MIN||v>INT32_MAX)reject();return I(v);}
static inline L idx(D v){if(!(v>=0 && v<=INT32_MAX)||D(L(v))!=v)reject();return L(v);}
template<class T> static inline L idx(T v){return L(v);}
static inline L rem(L v,L m){if(!m || (v==INT64_MIN && m==-1))reject();return v%m;}
static inline Str argument(L i){if(i<0||i>=nargs)reject();return arguments[i];}
struct Word8 {
    uint64_t packed;
    bool operator<(Word8 b)const{return packed<b.packed;}
    bool operator>(Word8 b)const{return packed>b.packed;}
    bool operator==(Word8 b)const{return packed==b.packed;}
    L code(L i)const{if(U(i)>=8||i>7||i<0)reject();return (packed>>(56-8*i))&255;}
};
static inline L code(Word8 w,L i){return w.code(i);}
static inline L code(const Str& s,L i){if(size_t(i)>=s.size())reject();return (B)s[i];}
static inline char character(std::string_view s,L i){if(size_t(i)>=s.size())reject();return s[i];}
static inline Word8 packDigits(L x,const char* table){
    uint64_t h=0;
    for(int j=28;j>=0;j-=4)h=(h<<8)|B(table[(U(x)>>j)&15]);
    return {h};
}
// Views use shared storage identity. The region lifetime is one script run.
// Only trivial fixed-shape fields and packed words can inhabit dense views.
template<class T> struct Arr {
    T *data;
    L n;
    explicit Arr(L size):data(nullptr),n(size){
        static_assert(std::is_trivial_v<T>);
        if(size<0||size>INT32_MAX)reject();
        data=static_cast<T*>(calloc(size?size:1,sizeof(T)));
        if(!data)reject();
    }
    T& operator[](L i)const {
        if(__builtin_expect(uint64_t(i)>=uint64_t(n),0))reject();
        return data[i];
    }
};
template<class T> static inline L length(Arr<T> a){return a.n;}
static inline L length(const Str& s){return s.size();}
static inline L length(Word8){return 8;}
static Str logBuffer;
static void number(L x){logBuffer+=std::to_string(x);}
static void number(D x){
    char t[80];std::snprintf(t,sizeof t,"%.17g",x);logBuffer+=t;
}
template<class... Args> static void output(Args... args){
    ((number(args),logBuffer+=' '),...);
    logBuffer.back()='\n';
}
extern "C" {
    struct Arg{union{I*p; D*d; L v;};L n;};
    using Kernel=long(__attribute__((ms_abi)) *)(Arg*);
#define NATIVE(name) long __attribute__((ms_abi)) name(Arg*)
    NATIVE(denseQueue);NATIVE(packedRows);
    U pairedStreams(I*,I*,U,U,U);
    NATIVE(fill32);NATIVE(fillDegree4);NATIVE(editRows);NATIVE(lowerBounds);
    NATIVE(poly31);NATIVE(bytePasses);NATIVE(rowProducts);NATIVE(minPlus);
    NATIVE(queue4);NATIVE(butterflies);NATIVE(bitReverse);NATIVE(unitCircle);
}
static inline Arg arg(Arr<I> a){Arg v;v.p=a.data;v.n=a.n;return v;}
static inline Arg arg(Arr<D> a){Arg v;v.d=a.data;v.n=a.n;return v;}
static inline Arg arg(L x){Arg v;v.v=x;v.n=0;return v;}
static inline bool separate(const Arg* xs,int count){
    for(int i=0;i<count;i++)for(int j=0;j<i;j++)if(xs[i].p==xs[j].p)return false;
    return true;
}
// Tile the marking progression. Preserve the original flag width.
template<class T> static L sieveCount(L n){
    if(n<2||n>INT32_MAX-1)reject();
    // Skip even candidates. Index k represents 2*k+1.
    const L count=(n+1)/2;
    Arr<T> flags(count);
    auto raw=flags.data;
    constexpr L tile=32768/sizeof(T);
    for(L lo=1;lo<count;lo+=tile){
        const L end=std::min(count,lo+tile);
        for(L p=3;p*p<end*2;p+=2){
            if(raw[p/2])continue;
            const L step=p;
            L k=p*p/2;
            if(k<lo)k+=((lo-k+step-1)/step)*step;
            for(;k<end;k+=step)raw[k]=1;
        }
    }
    L total=1;
    for(L k=1;k<count;k++)total+=raw[k]==0;
    return total;
}
// Exact unsigned 16-bit min-plus with saturation. A sum that saturates
// cannot improve a cell which was already at most 65535.
static bool compactMin(Arr<I> a,L n){
    if(n<1||n>46340||n*n>a.n)return false;
    for(L i=0;i<n*n;i++)if(U(a.data[i])>65535)return false;
    Arr<uint16_t> tmp(n*n);
    for(L i=0;i<n*n;i++)tmp.data[i]=a.data[i];
    for(L k=0;k<n;k++)for(L i=0;i<n;i++){
        auto *d=tmp.data+i*n,*s=tmp.data+k*n;
        int v=d[k];L j=0;
        for(;j+16<=n;j+=16){
            auto x=_mm256_loadu_si256((const __m256i*)(s+j));
            auto y=_mm256_loadu_si256((const __m256i*)(d+j));
            _mm256_storeu_si256((__m256i*)(d+j),_mm256_min_epu16(y,_mm256_adds_epu16(x,_mm256_set1_epi16(v))));
        }
        for(;j<n;j++)if(v+s[j]<d[j])d[j]=v+s[j];
    }
    for(L i=0;i<n*n;i++)a.data[i]=tmp.data[i];
    return true;
}
static bool quarterGrid(Arr<D> a,L n){
    Arr<I> grid(n*n);
    for(L i=0;i<n*n;i++){
        const D x=a.data[i]*4;
        if(!(x>=0&&x<=65535)||std::signbit(x)||D(I(x))!=x)return false;
        grid.data[i]=I(x);
    }
    if(!compactMin(grid,n))return false;
    for(L i=0;i<n*n;i++)a.data[i]=grid.data[i]*0.25;
    return true;
}
static bool realMin(Arr<D> a,L n){
    if(n<1||n>46340||n*n>a.n)return false;
    if(quarterGrid(a,n))return true;
    for(L i=0;i<n*n;i++)if(!(a.data[i]>=0))return false;
    for(L k=0;k<n;k++)for(L i=0;i<n;i++){
        auto *d=a.data+i*n,*s=a.data+k*n;D v=d[k];
        for(L j=0;j<n;j++)d[j]=std::min(d[j],v+s[j]);
    }
    return true;
}
static bool realProducts(Arr<D> a,Arr<D> b,Arr<D> c,L n){
    if(n<1||n>46340||n*n>std::min({a.n,b.n,c.n})||c.data==a.data||c.data==b.data)return false;
    for(L i=0;i<n;i++){
        L j=0;
        for(;j+4<=n;j+=4){
            __m256d sum=_mm256_setzero_pd();
            for(L k=0;k<n;k++){
                D* t=b.data+j*n+k;
                auto x=_mm256_setr_pd(t[0],t[n],t[2*n],t[3*n]);
                sum=_mm256_add_pd(sum,_mm256_mul_pd(_mm256_set1_pd(a.data[i*n+k]),x));
            }
            _mm256_storeu_pd(c.data+i*n+j,sum);
        }
        for(;j<n;j++){
            D v=0;for(L k=0;k<n;k++)v+=a.data[i*n+k]*b.data[j*n+k];
            c.data[i*n+j]=v;
        }
    }
    return true;
}


// Maps immutable record keys once, outside the binary search loop.
template<class T,class F> void projected(Arr<T> a,Arr<T> queries,Arr<I> out,F extract){
    Arr<I> left(a.n),right(queries.n);
    for(L i=0;i<a.n;i++)left.data[i]=extract(a.data[i]);
    for(L i=0;i<queries.n;i++)right.data[i]=extract(queries.data[i]);
    Arg av[]={arg(left),arg(right),arg(out)};
    if(!lowerBounds(av))reject();
}
static void wordSearch(Arr<Word8> a,Arr<Word8> q,Arr<I> out){
    if(out.n<q.n)reject();
    // The order of a big-endian fixed-width ASCII word is lexical order.
    L i=0;
    for(;i+8<=q.n;i+=8){
        U lo[8]={},hi[8];for(int k=0;k<8;k++)hi[k]=a.n;
        for(L len=a.n;len;len>>=1){
            #pragma GCC unroll 8
            for(int k=0;k<8;k++){
                const U p=(lo[k]+hi[k])>>1;
                if(lo[k]<hi[k]){
                    bool lt=a.data[p]<q.data[i+k];
                    lo[k]=lt?p+1:lo[k];hi[k]=lt?hi[k]:p;
                }
            }
        }
        for(int k=0;k<8;k++)out.data[i+k]=lo[k];
    }
    for(;i<q.n;i++){
        U l=0,h=a.n;while(l<h){U p=(l+h)>>1;if(a.data[p]<q.data[i])l=p+1;else h=p;}out.data[i]=l;
    }
}
static void asciiEdit(const Str& a,const Str& b,Arr<I>& p,Arr<I>& q){
    Arr<I> left(a.size()),right(b.size());
    for(L i=0;i<left.n;i++)left.data[i]=B(a[i]);
    for(L i=0;i<right.n;i++)right.data[i]=B(b[i]);
    Arg av[]={arg(left),arg(right),arg(p),arg(q)};
    if(p.data==q.data||!editRows(av))reject();
    if(left.n&1)swap(p,q);
}

// Vector partition of signed primitive keys. Record arrays retain the
// original swap order (equal keys may have different payloads).
struct Permutations {
    alignas(32) I table[256][8];
    constexpr Permutations():table{} {
        for(int mask=0;mask<256;mask++){
            int p=0;
            for(int k=0;k<8;k++)if(mask&(1<<k))table[mask][p++]=k;
            for(int k=0;k<8;k++)if(!(mask&(1<<k)))table[mask][p++]=k;
        }
    }
};
static constexpr Permutations shuffle{};
static void partitionSort(I* a,L n,I* tmp,int depth){
    while(n>32){
        if(depth--==0)reject();
        L left=0,right=n,i=0;I pivot=a[(n-1)/2];
        const auto piv=_mm256_set1_epi32(pivot);
        // Consume the partial vector first. The final two stores then
        // either coincide exactly or cover disjoint 8-element slices.
        for(;i<(n&7);i++){I x=a[i];if(x<pivot)tmp[left++]=x;else tmp[--right]=x;}
        for(;i+8<=n;i+=8){
            auto v=_mm256_loadu_si256((const __m256i*)(a+i));
            int m=_mm256_movemask_ps(_mm256_castsi256_ps(_mm256_cmpgt_epi32(piv,v)));
            auto idx=_mm256_load_si256((const __m256i*)shuffle.table[m]);
            auto perm=_mm256_permutevar8x32_epi32(v,idx);
            _mm256_storeu_si256((__m256i*)(tmp+left),perm);
            _mm256_storeu_si256((__m256i*)(tmp+right-8),perm);
            int low=__builtin_popcount(m);left+=low;right-=8-low;
        }
        std::memcpy(a,tmp,n*sizeof(I));
        if(left==0){
            // All keys >= pivot. Drop equal keys to ensure strict progress.
            for(i=0;i<n;i++)if(a[i]==pivot)swap(a[left++],a[i]);
            a+=left;n-=left;continue;
        }
        if(left<n-left){partitionSort(a,left,tmp,depth);a+=left;n-=left;}
        else{partitionSort(a+left,n-left,tmp,depth);n=left;}
    }
    for(L i=1;i<n;i++){
        I v=a[i];L j=i;
        while(j>0&&a[j-1]>v){a[j]=a[j-1];--j;}a[j]=v;
    }
}
static void sortPrimitive(Arr<I> a,L l,L h){
    if(l>=h)return;
    if(l<0||h>=a.n)reject();
    Arr<I> tmp(h-l+1);
    partitionSort(a.data+l,h-l+1,tmp.data,96);
}
// Collapse an affine 3x3 stencil to contiguous, nonaliasing typed loads.
// The signed shift consumes only the low 32 bits of the exact integer sum.
template<class T> static inline void stencilRow(const T* __restrict src,T* __restrict dst,L n,L row){
        for(L j=1;j<n-1;j++){
            L z=row+j;
            if constexpr(std::is_same_v<T,I>){
                U s=U(src[z-n-1])+2u*src[z-n]+U(src[z-n+1])
                   +2u*src[z-1]+4u*src[z]+2u*src[z+1]
                   +U(src[z+n-1])+2u*src[z+n]+U(src[z+n+1]);
                dst[j]=I(s)>>4;
            }else{
                T s=src[z-n-1]+2*src[z-n]+src[z-n+1]+2*src[z-1]+4*src[z]+2*src[z+1]
                   +src[z+n-1]+2*src[z+n]+src[z+n+1];
                dst[j]=s/16;
            }
        }
}
template<class T> static void stencil(Arr<T> a,Arr<T> out,L n){
    if(n<0||n>46340||n*n>std::min(a.n,out.n)||a.data==out.data)reject();
    for(L y=1;y<n-1;y++)stencilRow(a.data,out.data+y*n,n,y*n);
}
static L streamRows(Arr<I> a,L n){
    if(n<0||n>46340||n*n>a.n)reject();
    Arr<I> row(n);
    Arg acc[]={arg(row),arg(L(0))};
    for(L y=0;y<n;y++){
        if(y>0&&y+1<n)stencilRow(a.data,row.data,n,y*n);
        else std::memset(row.data,0,n*sizeof(I));
        if(!poly31(acc))reject();
    }
    return U(acc[1].v);
}
// One capacity proof for the entire heap path, including the optional
// right child. Keep the original strict tie break.
static inline void sift(Arr<I> keys,Arr<I> nodes,L size,L& i,L last){
    if(size<0||size>std::min(keys.n,nodes.n)||i!=0||keys.data==nodes.data)reject();
    while(2*i+1<size){
        L child=2*i+1;
        if(child+1<size)child+=keys.data[child+1]<keys.data[child];
        I k=keys.data[child];if(last<=k)break;
        keys.data[i]=k;nodes.data[i]=nodes.data[child];i=child;
    }
}
static inline void rise(Arr<I> keys,Arr<I> nodes,L& i,L next){
    if(i<0||i>=std::min(keys.n,nodes.n)||keys.data==nodes.data)reject();
    while(i>0){
        L parent=(i-1)>>1;
        I k=keys.data[parent];if(k<=next)break;
        keys.data[i]=k;nodes.data[i]=nodes.data[parent];i=parent;
    }
}
static void pairedFill(Arr<I> a,Arr<I> w,L n,L degree,L& state){
    if(n<2||n>INT32_MAX||degree<1||degree>INT32_MAX||
       n*degree>std::min(a.n,w.n)||a.data==w.data)reject();
    state=I(pairedStreams(a.data,w.data,n,degree,U(state)));
}

// The guard never truncates the affine endpoints before testing them.
using Wide=__int128;
struct Extent{
    L lo=0,hi=0;
    bool valid=true;
    bool fits(Wide d)const{return valid&&lo+d>=INT32_MIN&&hi+d<=INT32_MAX;}
    void include(Wide d){lo+=std::min(L(0),L(d));hi+=std::max(L(0),L(d));}
    void invalidate(){valid=false;}
};
