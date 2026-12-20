// Freestanding, position independent Linux x64 leaf kernels for Nona's internal
// Microsoft x64 ABI. The caller checks fixed views, no overlap and AVX2.
// A zero return always means no writes were made. Counts fit signed int32.
#include <immintrin.h>
#include <stdint.h>
typedef uint32_t U;
typedef int32_t I;
typedef struct { union { I *p; double *d; long v; }; long n; } Arg;
#define K(name) __attribute__((ms_abi,noinline,force_align_arg_pointer)) long name(Arg *t)
#define SIZE(i) t[i].n
#define V(i) t[i].v
#define P(i) t[i].p
#define D(i) t[i].d
#define LOAD(p) _mm256_loadu_si256((const __m256i *)(p))
#define STORE(p,x) _mm256_storeu_si256((__m256i *)(p),x)
#define ADD _mm256_add_epi32
#define SUB _mm256_sub_epi32
#define MIN _mm256_min_epi32
#define BCAST _mm256_set1_epi32
#define MUL _mm256_mullo_epi32

static inline U advance(U x) { x ^= x<<13; x ^= x>>17; return x ^ (x<<5); }
// Jump ahead in a linear recurrence by repeated squaring over GF(2).
static inline U apply32(U *mat, U x) {
    U r=0;
    while(x) { r^=mat[__builtin_ctz(x)]; x&=x-1; }
    return r;
}
static void seeds(U x,U len,U *lanes) {
    U matrix[32],tmp[32];
    for(int j=0;j<32;j++) matrix[j]=advance(1u<<j);
    for(int j=0;j<8;j++) lanes[j]=x;
    for(;len;len>>=1) {
        if(len&1) for(int j=1;j<8;j++) for(int k=0;k<j;k++)
            lanes[j]=apply32(matrix,lanes[j]);
        for(int j=0;j<32;j++) tmp[j]=apply32(matrix,matrix[j]);
        for(int j=0;j<32;j++) matrix[j]=tmp[j];
    }
}
static inline __m256i step8(__m256i x) {
    x=_mm256_xor_si256(x,_mm256_slli_epi32(x,13));
    x=_mm256_xor_si256(x,_mm256_srli_epi32(x,17));
    return _mm256_xor_si256(x,_mm256_slli_epi32(x,5));
}
K(fill32) {
    int n=V(1); U x=V(2),mask=V(3);
    if(n>SIZE(0)) return 0;
    I *a=P(0);
    int len=n/64*8;
    if(n>=65536) {
        U start[8]; seeds(x,len,start);
        __m256i v=LOAD(start);
        for(int j=0;j<len;j+=8) {
            __m256i row[8];
            for(int k=0;k<8;k++) {v=step8(v); row[k]=_mm256_and_si256(v,BCAST(mask));}
            // Transpose an 8x8 tile so every stream writes contiguous words.
            __m256i h[8],q[8];
            for(int k=0;k<8;k+=2) {
                h[k]=_mm256_unpacklo_epi32(row[k],row[k+1]);
                h[k+1]=_mm256_unpackhi_epi32(row[k],row[k+1]);
            }
            for(int k=0;k<8;k+=4) for(int l=0;l<2;l++) {
                q[k+2*l]=_mm256_unpacklo_epi64(h[k+l],h[k+l+2]);
                q[k+2*l+1]=_mm256_unpackhi_epi64(h[k+l],h[k+l+2]);
            }
            for(int k=0;k<4;k++) {
                STORE(a+j+k*len,_mm256_permute2x128_si256(q[k],q[k+4],0x20));
                STORE(a+j+(k+4)*len,_mm256_permute2x128_si256(q[k],q[k+4],0x31));
            }
        }
        x=_mm256_extract_epi32(v,7);
    } else len=0;
    for(int i=len*8;i<n;i++) {x=advance(x); a[i]=x&mask;}
    return 1;
}
// Modulo 2^32 Horner reduction. Recombine eight independent subsequences.
K(poly31) {
    I *a=P(0); long n=SIZE(0),i=0; U h=V(1);
    __m256i x=_mm256_setzero_si256();
    for(;i+8<=n;i+=8) x=ADD(MUL(x,BCAST(0x94446f01u)),LOAD(a+i));
    U lanes[8]; STORE(lanes,x);
    U scale=1,p=31; for(U m=i;m;m>>=1,p*=p) if(m&1) scale*=p;
    h*=scale;
    U r=0; for(int j=0;j<8;j++) r=r*31+lanes[j];
    h+=r;
    for(;i<n;i++) h=h*31+a[i];
    V(1)=(I)h;
    return 1;
}
// Exact when n*maxAbs(a)*maxAbs(b) <= 2^53-1. Only ToInt32(sum) escapes.
K(rowProducts) {
    long n=V(3),nn=n*n;
    if(nn>SIZE(0)||nn>SIZE(1)||nn>SIZE(2)) return 0;
    I *a=P(0), *b=P(1), *c=P(2);
    for(long k=0;k<nn;k++)
        if((U)a[k]+32768u>65535u || (U)b[k]+32768u>65535u) return 0;
    for(long i=0;i<n;i++) {
        long j=0;
        for(;j+4<=n;j+=4) {
            __m256i s[4]={0}; long k=0;
            for(;k+8<=n;k+=8) {
                __m256i u=LOAD(a+i*n+k);
                for(int r=0;r<4;r++) s[r]=ADD(s[r],MUL(u,LOAD(b+(j+r)*n+k)));
            }
            for(int r=0;r<4;r++) {
                U tmp[8]; STORE(tmp,s[r]); U sum=0;
                for(int l=0;l<8;l++) sum+=tmp[l];
                for(long l=k;l<n;l++) sum+=(U)a[i*n+l]*b[(j+r)*n+l];
                c[i*n+j+r]=sum;
            }
        }
        for(;j<n;j++) {
            U sum=0; for(long k=0;k<n;k++) sum+=(U)a[i*n+k]*b[j*n+k];
            c[i*n+j]=sum;
        }
    }
    return 1;
}
// In-place min-plus update. Nonnegative weights bounded by INT_MAX/2
// ensure no overflow, and row k cannot change during iteration k.
K(minPlus) {
    I *a=P(0); long n=V(1);
    if(n*n>SIZE(0)) return 0;
    for(long i=0;i<n*n;i++) if((U)a[i]>0x3fffffff) return 0;
    for(long k=0;k<n;k++) for(long i=0;i<n;i++) {
        I *d=a+i*n,*s=a+k*n; int v=d[k]; long j=0;
        for(;j+8<=n;j+=8) STORE(d+j,MIN(LOAD(d+j),ADD(BCAST(v),LOAD(s+j))));
        for(;j<n;j++) if(v+s[j]<d[j]) d[j]=v+s[j];
    }
    return 1;
}
// Horizontal unit-cost insertion is a prefix minimum of candidate[j]-j.
// Prefix within a vector is independent of the previous vector's carry.
K(editRows) {
    long n=SIZE(0),m=SIZE(1);
    I *a=P(0),*b=P(1),*p=P(2),*q=P(3);
    if(m>=SIZE(2)||m>=SIZE(3)||n+m>=0x3fffffff) return 0;
    for(long j=0;j<=m;j++) if(p[j]!=j) return 0;
    for(long i=1;i<=n;i++) {
        q[0]=i; long j=1;
        __m256i carry=BCAST(i),ch=BCAST(a[i-1]),one=BCAST(1);
        __m256i col=_mm256_setr_epi32(1,2,3,4,5,6,7,8);
        for(;j+7<=m;j+=8) {
            __m256i eq=_mm256_cmpeq_epi32(ch,LOAD(b+j-1));
            __m256i v=SUB(ADD(one,MIN(ADD(LOAD(p+j-1),eq),LOAD(p+j))),col);
            v=MIN(v,_mm256_permutevar8x32_epi32(v,_mm256_setr_epi32(0,0,1,2,3,4,5,6)));
            v=MIN(v,_mm256_permutevar8x32_epi32(v,_mm256_setr_epi32(0,0,0,1,2,3,4,5)));
            v=MIN(v,_mm256_permutevar8x32_epi32(v,_mm256_setr_epi32(0,0,0,0,0,1,2,3)));
            __m256i incoming=carry;
            carry=MIN(carry,_mm256_permutevar8x32_epi32(v,BCAST(7)));
            // lane 7 may be smaller than earlier lanes: use the incoming carry.
            STORE(q+j,ADD(MIN(v,incoming),col));
            col=ADD(col,BCAST(8));
        }
        for(;j<=m;j++) {
            int v=p[j-1]+(a[i-1]!=b[j-1]);
            if(p[j]+1<v) v=p[j]+1;
            q[j]=v<q[j-1]+1?v:q[j-1]+1;
        }
        I *tmp=p;p=q;q=tmp;
    }
    return 1;
}
// Interleave independent queries with exactly the scalar midpoint sequence.
// Inactive lanes reread element zero; the empty-array case is scalar.
K(lowerBounds) {
    long n=SIZE(0),m=SIZE(1),i=0;
    if(m>SIZE(2)) return 0;
    I *a=P(0),*b=P(1),*c=P(2);
    if(n) for(;i+32<=m;i+=32) {
        __m256i lo[4]={0},hi[4],key[4];
        for(int r=0;r<4;r++) {hi[r]=BCAST(n); key[r]=LOAD(b+i+8*r);}
        for(long width=n;width;width>>=1) for(int r=0;r<4;r++) {
            __m256i mid=_mm256_srli_epi32(ADD(lo[r],hi[r]),1);
            __m256i active=_mm256_cmpgt_epi32(hi[r],lo[r]);
            __m256i val=_mm256_i32gather_epi32(a,_mm256_and_si256(mid,active),4);
            __m256i lt=_mm256_and_si256(active,_mm256_cmpgt_epi32(key[r],val));
            lo[r]=_mm256_blendv_epi8(lo[r],ADD(mid,BCAST(1)),lt);
            hi[r]=_mm256_blendv_epi8(mid,hi[r],lt);
        }
        for(int r=0;r<4;r++) STORE(c+i+8*r,lo[r]);
    }
    for(;i<m;i++) {
        U lo=0,hi=n; while(lo<hi) {U h=(lo+hi)>>1; if(a[h]<b[i]) lo=h+1; else hi=h;}
        c[i]=lo;
    }
    return 1;
}


// Fixed-degree generation. Division by an invariant unsigned integer via a
// reciprocal rounded down. The quotient is at most one too small.
static inline U rem32(U x,U n,U recip) {
    U q=((uint64_t)x*recip)>>32, r=x-q*n;
    return r>=n?r-n:r;
}
K(fillDegree4) {
    long n=V(1); I *a=P(0); U x=V(2);
    if(n*4>SIZE(0)||n<2) return 0;
    U recip=0x100000000ull/n;
    U starts[8]; long len=n/8;
    seeds(x,len*3,starts);
    for(long i=0;i<len;i++) {
        for(int k=0;k<8;k++) {
            long j=i+len*k;
            I *d=a+j*4;
            d[0]=j+1==n?0:j+1;
            U y=starts[k];
            for(int r=1;r<=3;r++) { y=advance(y); d[r]=rem32(y,n,recip); }
            starts[k]=y;
        }
    }
    x=starts[7];
    for(long i=len*8;i<n;i++) {
        a[i*4]=i+1==n?0:i+1;
        for(int r=1;r<=3;r++) { x=advance(x); a[i*4+r]=rem32(x,n,recip); }
    }
    return 1;
}
// The monotonic queue accepts each unvisited vertex once. Validate all
// indices before writes. No speculative stores to unused queue elements.
K(queue4) {
    long n=SIZE(1); I *edge=P(0),*dist=P(1),*q=P(2);
    if(n<1||4*n>SIZE(0)||n>SIZE(2)||q[0]!=0||dist[0]!=0) return 0;
    for(long i=0;i<4*n;i++) if((U)edge[i]>=n) return 0;
    long tail=1;
    for(long h=0;h<tail;h++) {
        if(h+16<tail) __builtin_prefetch(edge+4*q[h+16]);
        int x=q[h],v=dist[x]+1;
        I *r=edge+x*4;
        for(int j=0;j<4;j++) if(dist[r[j]]==-1) {
            dist[r[j]]=v; q[tail++]=r[j];
        }
    }
    V(3)=tail;
    return 1;
}
// Fuse the four histograms. Reordering is safe for disjoint fixed views:
// stable scattering only permutes values, and leaves the final cursors.
K(bytePasses) {
    long n=SIZE(0); I *a=P(0),*b=P(1),*c=P(2);
    if(SIZE(1)!=n||SIZE(2)<256) return 0;
    U hist[4][256]={0};
    for(long i=0;i<n;i++) {
        U x=a[i];
        hist[0][x&255]++; hist[1][x>>8&255]++;
        hist[2][x>>16&255]++; hist[3][(x>>24)^128]++;
    }
    for(int r=0;r<4;r++) {
        U pos=0,*h=hist[r];
        for(int k=0;k<256;k++) {U v=h[k];h[k]=pos;pos+=v;}
        U bias=r==3?128:0;
        #pragma GCC unroll 4
        for(long i=0;i<n;i++) {
            U x=a[i],k=(x>>(8*r)&255)^bias,offset=h[k]++;
            if(offset+16<n) __builtin_prefetch(b+offset+16,1,2);
            b[offset]=x;
        }
        I *tmp=a;a=b;b=tmp;
    }
    for(int k=0;k<256;k++) c[k]=hist[3][k];
    return 1;
}
K(bitReverse) {
    long n=V(2);
    if(n<2||(n&(n-1))||n>SIZE(0)||n>SIZE(1)) return 0;
    double *a=D(0),*b=D(1);
    U j=0,look=0;
    for(U i=1;i<=32 && i<n;i++) look^=(U)n-((U)n>>(__builtin_ctz(i)+1));
    for(U i=1;i<n;i++) {
        if(i+32<n) {
            look^=(U)n-((U)n>>(__builtin_ctz(i+32)+1));
            __builtin_prefetch(a+look,1,2);__builtin_prefetch(b+look,1,2);
        }
        j^=(U)n-((U)n>>(__builtin_ctz(i)+1));
        if(i<j) {
            double r=a[i],s=b[i];
            a[i]=a[j];b[i]=b[j];a[j]=r;b[j]=s;
        }
    }
    return 1;
}
#define LD _mm256_loadu_pd
#define ST _mm256_storeu_pd
#define FM _mm256_mul_pd
#define FA _mm256_add_pd
#define FS _mm256_sub_pd
static inline __m256d stride4(double *a,long step) {
    if(step==1) return LD(a);
    return _mm256_setr_pd(a[0],a[step],a[step*2],a[step*3]);
}
K(butterflies) {
    long n=V(4);
    if(n<2||(n&(n-1))||n>SIZE(0)||n>SIZE(1)||n/2>SIZE(2)||n/2>SIZE(3)) return 0;
    double *restrict a=D(0),*restrict b=D(1),*restrict wr=D(2),*restrict wi=D(3);
    // Fuse early stages within each cache tile. All butterflies for
    // h < tile stay inside a tile. Copy strided coefficients once.
    enum { tile=1024 };
    double twr[tile],twi[tile];
    long width=n<tile?n:tile;
    for(long h=1;h<width;h*=2) for(long j=0;j<h;j++) {
        long w=j*(n/(2*h));
        twr[h+j]=wr[w];twi[h+j]=wi[w];
    }
    for(long block=0;block<n;block+=width) {
        for(long h=1;h<width;h*=2) {
            for(long base=block;base<block+width;base+=2*h) {
                if(h<4) {
                    for(long j=0;j<h;j++) {
                        long p=base+j,q=p+h;
                        double r=a[q]*twr[h+j]-b[q]*twi[h+j],im=a[q]*twi[h+j]+b[q]*twr[h+j];
                        a[q]=a[p]-r;b[q]=b[p]-im;a[p]+=r;b[p]+=im;
                    }
                    continue;
                }
                for(long j=0;j<h;j+=4) {
                    long p=base+j,q=p+h;
                    __m256d u=LD(twr+h+j),v=LD(twi+h+j);
                    __m256d x=LD(a+q),y=LD(b+q),s=LD(a+p),t0=LD(b+p);
                    __m256d r=FS(FM(x,u),FM(y,v)),im=FA(FM(x,v),FM(y,u));
                    ST(a+q,FS(s,r));ST(b+q,FS(t0,im));ST(a+p,FA(s,r));ST(b+p,FA(t0,im));
                }
            }
        }
    }
    for(long h=width;h<n;h*=2) {
        long step=n/(2*h);
        for(long base=0;base<n;base+=2*h) {
            long j=0;
            for(;j+4<=h;j+=4) {
                long p=base+j,q=p+h;
                __m256d u=stride4(wr+j*step,step),v=stride4(wi+j*step,step);
                __m256d x=LD(a+q),y=LD(b+q),s=LD(a+p),t0=LD(b+p);
                __m256d r=FS(FM(x,u),FM(y,v)), im=FA(FM(x,v),FM(y,u));
                ST(a+q,FS(s,r));ST(b+q,FS(t0,im));ST(a+p,FA(s,r));ST(b+p,FA(t0,im));
            }
            for(;j<h;j++) {
                long p=base+j,q=p+h,w=j*step;
                double r=a[q]*wr[w]-b[q]*wi[w],im=a[q]*wi[w]+b[q]*wr[w];
                a[q]=a[p]-r;b[q]=b[p]-im;a[p]+=r;b[p]+=im;
            }
        }
    }
    return 1;
}
// Opt-in numerical trig: range reduction to [-pi/4,pi/4] with split pi/2.
// Horner evaluation, no FMA. Accuracy is checked separately from strict code.
K(unitCircle) {
    long n=V(2);
    if(n<2||n%2||n/2>SIZE(0)||n/2>SIZE(1)) return 0;
    for(long j=0;j<n/2;j++) {
        double x=-0x1.921fb54442d18p+2*j/n;
        int k=(8*j>=n)+(8*j>=3*n);
        double r=(x+k*0x1.921fb54442d18p+0)+k*6.123233995736766e-17;
        double z=-r*r, c=1.0/6402373705728000.,s=1.0/121645100408832000.;
        c=1./20922789888000.+z*c; s=1./355687428096000.+z*s;
        c=1./87178291200.+z*c; s=1./1307674368000.+z*s;
        c=1./479001600.+z*c; s=1./6227020800.+z*s;
        c=1./3628800.+z*c; s=1./39916800.+z*s;
        c=1./40320.+z*c; s=1./362880.+z*s;
        c=1./720.+z*c; s=1./5040.+z*s;
        c=1./24.+z*c; s=1./120.+z*s;
        c=1./2.+z*c; s=1./6.+z*s;
        c=1.+z*c; s=j?r*(1.+z*s):-0.;
        D(0)[j]=k==0?c:k==1?s:-c;
        D(1)[j]=k==0?s:k==1?-c:-s;
    }
    return 1;
}

K(centerMoments) {
    long n=V(2);
    if(n>SIZE(0)||n>SIZE(1)) return 0;
    double s=0,h=0;
    for(long j=0;j<n;j++) {
        double x=(double)P(0)[j]-128;
        D(1)[j]=x;s+=x*x;h+=x;
    }
    __builtin_memcpy(&t[3].v,&s,8);
    __builtin_memcpy(&t[4].v,&h,8);
    return 1;
}


K(normSquared) {
    long n=V(2);
    if(n>SIZE(0)||n>SIZE(1)) return 0;
    double s=0;
    for(long j=0;j<n;j++) {
        double x=D(0)[j],y=D(1)[j];
        s+=x*x+y*y;
    }
    __builtin_memcpy(&t[3].v,&s,8);
    return 1;
}
