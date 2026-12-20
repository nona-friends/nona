#include "numeric.c"
#include <stdlib.h>

// Eight contiguous subsequences of the same xorshift stream. Two draws per
// element, including the first in each row. Return the exact terminal state.
U pairedStreams(I *restrict a,I *restrict w,U n,U degree,U x) {
    U lanes[8],count=n*degree,len=count/8,recip=0x100000000ull/n;
    seeds(x,len*2,lanes);
    for(U i=0;i<len;i++){
        #pragma GCC unroll 8
        for(int k=0;k<8;k++){
            U j=i+k*len,y=advance(lanes[k]),z=advance(y);
            a[j]=rem32(y,n,recip);w[j]=1+z%1000;lanes[k]=z;
        }
    }
    x=lanes[7];
    for(U i=len*8;i<count;i++){
        x=advance(x);a[i]=rem32(x,n,recip);
        x=advance(x);w[i]=1+x%1000;
    }
    for(U i=0;i<n;i++)a[i*degree]=i+1==n?0:i+1;
    return x;
}

// After checking the range, two signed products can be added in one
// instruction. 16-bit extrema and n<=46340 fit the JS exact sum bound.
// PMADDWD wraps its unique overflow case modulo 2^32, as ToInt32 requires.
K(packedRows){
    long n=V(3);
    if(n<16||n>46340||n%16||n*n>SIZE(0)||n*n>SIZE(1)||n*n>SIZE(2))return 0;
    long nn=n*n;
    const I *a=P(0),*b=P(1);I *c=P(2);
    for(long i=0;i<nn;i++)if((U)a[i]+32768u>65535u||(U)b[i]+32768u>65535u)return 0;
    int16_t *l=malloc(2*nn*sizeof(int16_t));
    if(!l)return 0;
    int16_t *r=l+nn;
    for(long i=0;i<nn;i++){l[i]=a[i];r[i]=b[i];}
    for(long i=0;i<n;i++)for(long j=0;j<n;j+=4){
        __m256i acc[4]={0};
        for(long k=0;k<n;k+=16){
            __m256i v=LOAD(l+i*n+k);
            for(int d=0;d<4;d++)acc[d]=ADD(acc[d],_mm256_madd_epi16(v,LOAD(r+(j+d)*n+k)));
        }
        __m256i pair=_mm256_hadd_epi32(_mm256_hadd_epi32(acc[0],acc[1]),_mm256_hadd_epi32(acc[2],acc[3]));
        _mm_storeu_si128((__m128i*)(c+i*n+j),_mm_add_epi32(_mm256_castsi256_si128(pair),_mm256_extracti128_si256(pair,1)));
    }
    free(l);return 1;
}

// All vertices must be reached, otherwise restart via the ordinary runtime.
// With this postcondition an unused slot may be overwritten before enqueue.
K(denseQueue){
    long n=SIZE(1);I *edge=P(0),*dist=P(1),*q=P(2);
    if(n<1||4*n>SIZE(0)||n>SIZE(2)||q[0]!=0||dist[0]!=0)return 0;
    U high=0;
    for(long i=0;i<4*n;i++)if((U)edge[i]>high)high=edge[i];
    if(high>=n)return 0;
    long tail=1;
    for(long h=0;h<tail;h++){
        if(h+24<tail)__builtin_prefetch(edge+4*q[h+24]);
        int x=q[h],v=dist[x]+1;
        I *r=edge+x*4;
        #pragma GCC unroll 4
        for(int j=0;j<4;j++){
            I y=r[j],old=dist[y];
            dist[y]=old==-1?v:old;
            if(tail<n)q[tail]=y;
            tail+=(old==-1);
        }
    }
    V(3)=tail;
    return tail==n;
}
