#include <bit>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <stdexcept>
#include <string_view>
#include <vector>

using I32 = std::int32_t;
using U32 = std::uint32_t;
using Ints = std::vector<I32>;
using Doubles = std::vector<double>;
using Clock = std::chrono::steady_clock;


#include <string>
#include <utility>
using Values=Ints;
constexpr int infinity=2147483647;
struct Item { I32 key; I32 id; };
struct Edge { I32 to; I32 weight; };
using Items=std::vector<Item>;
using Edges=std::vector<Edge>;
using Texts=std::vector<std::string>;
int countPrimes(int limit) {
    std::vector<std::uint8_t> composite(limit + 1);
    for (int p = 2; p * p <= limit; ++p) {
        if (composite[p]) continue;
        for (int i = p * p; i <= limit; i += p) {
            composite[i] = 1;
        }
    }
    int count = 0;
    for (int i = 2; i <= limit; ++i) {
        if (!composite[i]) ++count;
    }
    return count;
}
int sieveWide(int limit) {
    std::vector<std::uint32_t> composite(limit + 1);
    for (int p = 2; p * p <= limit; ++p) {
        if (composite[p]) continue;
        for (int i = p * p; i <= limit; i += p) {
            composite[i] = 1;
        }
    }
    int count = 0;
    for (int i = 2; i <= limit; ++i) {
        if (!composite[i]) ++count;
    }
    return count;
}
void quicksort(Values& values, int lo, int hi) {
    while (lo < hi) {
        const auto pivot = values[lo + (hi - lo) / 2];
        int i = lo;
        int j = hi;
        while (i <= j) {
            while (values[i] < pivot) ++i;
            while (values[j] > pivot) --j;
            if (i <= j) {
                std::swap(values[i], values[j]);
                ++i;
                --j;
            }
        }

        // Recurse on the smaller partition and iterate over the larger one.
        if (j - lo < hi - i) {
            if (lo < j) quicksort(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quicksort(values, i, hi);
            hi = j;
        }
    }
}
void quickText(Texts& values, int lo, int hi) {
    while (lo < hi) {
        const auto pivot = values[lo + (hi - lo) / 2];
        int i = lo;
        int j = hi;
        while (i <= j) {
            while (values[i] < pivot) ++i;
            while (values[j] > pivot) --j;
            if (i <= j) {
                std::swap(values[i], values[j]);
                ++i;
                --j;
            }
        }

        // Recurse on the smaller partition and iterate over the larger one.
        if (j - lo < hi - i) {
            if (lo < j) quickText(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quickText(values, i, hi);
            hi = j;
        }
    }
}
void quickItem(Items& values, int lo, int hi) {
    while (lo < hi) {
        const auto pivot = values[lo + (hi - lo) / 2];
        int i = lo;
        int j = hi;
        while (i <= j) {
            while (values[i].key < pivot.key) ++i;
            while (values[j].key > pivot.key) --j;
            if (i <= j) {
                std::swap(values[i], values[j]);
                ++i;
                --j;
            }
        }

        // Recurse on the smaller partition and iterate over the larger one.
        if (j - lo < hi - i) {
            if (lo < j) quickItem(values, lo, j);
            lo = i;
        } else {
            if (i < hi) quickItem(values, i, hi);
            hi = j;
        }
    }
}
void makeGraph(int count, int stride, std::uint32_t x, Values& to, Values& weight) {
    for (int u = 0; u < count; ++u) {
        for (int k = 0; k < stride; ++k) {
            const int e = u * stride + k;
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            to[e] = k == 0 ? (u + 1) % count : x % count;
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            weight[e] = 1 + x % 1000;
        }
    }
}
Values dijkstra(int count, int stride, const Values& to, const Values& weight, int source) {
    Values dist(count, infinity);
    Values keys(to.size() + 1), nodes(to.size() + 1);
    dist[source] = 0;
    keys[0] = 0;
    nodes[0] = source;
    int size = 1;

    while (size > 0) {
        const int d = keys[0];
        const int u = nodes[0];
        --size;
        if (size > 0) {
            const int lastKey = keys[size];
            const int lastNode = nodes[size];
            int i = 0;
            while (2 * i + 1 < size) {
                int child = 2 * i + 1;
                if (child + 1 < size && keys[child + 1] < keys[child]) ++child;
                if (lastKey <= keys[child]) break;
                keys[i] = keys[child];
                nodes[i] = nodes[child];
                i = child;
            }
            keys[i] = lastKey;
            nodes[i] = lastNode;
        }
        if (d != dist[u]) continue;

        const int end = (u + 1) * stride;
        for (int e = u * stride; e < end; ++e) {
            const int v = to[e];
            const int next = d + weight[e];
            if (next >= dist[v]) continue;
            dist[v] = next;
            int pos = size;
            ++size;
            while (pos > 0) {
                const int parent = (pos - 1) / 2;
                if (keys[parent] <= next) break;
                keys[pos] = keys[parent];
                nodes[pos] = nodes[parent];
                pos = parent;
            }
            keys[pos] = next;
            nodes[pos] = v;
        }
    }
    return dist;
}
Values djEdges(int count, int stride, const Edges& edges, int source) {
    Values dist(count, infinity);
    Values keys(edges.size() + 1), nodes(edges.size() + 1);
    dist[source] = 0;
    keys[0] = 0;
    nodes[0] = source;
    int size = 1;

    while (size > 0) {
        const int d = keys[0];
        const int u = nodes[0];
        --size;
        if (size > 0) {
            const int lastKey = keys[size];
            const int lastNode = nodes[size];
            int i = 0;
            while (2 * i + 1 < size) {
                int child = 2 * i + 1;
                if (child + 1 < size && keys[child + 1] < keys[child]) ++child;
                if (lastKey <= keys[child]) break;
                keys[i] = keys[child];
                nodes[i] = nodes[child];
                i = child;
            }
            keys[i] = lastKey;
            nodes[i] = lastNode;
        }
        if (d != dist[u]) continue;

        const int end = (u + 1) * stride;
        for (int e = u * stride; e < end; ++e) {
            const int v = edges[e].to;
            const int next = d + edges[e].weight;
            if (next >= dist[v]) continue;
            dist[v] = next;
            int pos = size;
            ++size;
            while (pos > 0) {
                const int parent = (pos - 1) / 2;
                if (keys[parent] <= next) break;
                keys[pos] = keys[parent];
                nodes[pos] = nodes[parent];
                pos = parent;
            }
            keys[pos] = next;
            nodes[pos] = v;
        }
    }
    return dist;
}
U32 random_word(U32 x) {
    x ^= x << 13; x ^= x >> 17; x ^= x << 5;
    return x;
}
Ints input(int n, U32 seed, U32 mask) {
    Ints a(n);
    U32 x = seed;
    for (int i = 0; i < n; ++i) {
        x = random_word(x);
        a[i] = std::bit_cast<I32>(x & mask);
    }
    return a;
}
U32 hash(const Ints& a) {
    U32 h = 0;
    for (auto x : a) h = h * 31u + static_cast<U32>(x);
    return h;
}
void radix(Ints& a) {
    Ints dst(a.size());
    Ints count(256);
    for (int shift = 0; shift < 32; shift += 8) {
        for (int k = 0; k < 256; ++k) count[k] = 0;
        const int sign = shift == 24 ? 128 : 0;
        for (auto x : a) {
            const int k = ((static_cast<U32>(x) >> shift) & 255) ^ sign;
            ++count[k];
        }
        int pos = 0;
        for (int k = 0; k < 256; ++k) {
            const int n = count[k]; count[k] = pos; pos += n;
        }
        for (auto x : a) {
            const int k = ((static_cast<U32>(x) >> shift) & 255) ^ sign;
            dst[count[k]] = x; ++count[k];
        }
        a.swap(dst);
    }
}
Ints multiply(const Ints& a, const Ints& bt, int n) {
    Ints c(n * n);
    for (int i = 0; i < n; ++i) {
        const int ai = i * n;
        for (int j = 0; j < n; ++j) {
            const int bj = j * n;
            int s = 0;
            for (int k = 0; k < n; ++k) s += a[ai + k] * bt[bj + k];
            c[ai + j] = s;
        }
    }
    return c;
}
Doubles multiplyReal(const Doubles& a, const Doubles& bt, int n) {
    Doubles c(n * n);
    for (int i = 0; i < n; ++i) {
        const int ai = i * n;
        for (int j = 0; j < n; ++j) {
            const int bj = j * n;
            double s = 0;
            for (int k = 0; k < n; ++k) s += a[ai + k] * bt[bj + k];
            c[ai + j] = s;
        }
    }
    return c;
}
Ints graph(int n) {
    Ints to(n * 4);
    U32 x = 0x12345678;
    for (int i = 0; i < n; ++i) {
        to[i * 4] = (i + 1) % n;
        for (int j = 1; j < 4; ++j) {
            x = random_word(x);
            to[i * 4 + j] = x % static_cast<U32>(n);
        }
    }
    return to;
}
Ints bfs(const Ints& to, int n) {
    Ints dist(n, -1), queue(n);
    int head = 0, tail = 1;
    queue[0] = 0; dist[0] = 0;
    while (head < tail) {
        const int v = queue[head++];
        const int next = dist[v] + 1;
        for (int e = v * 4; e < v * 4 + 4; ++e) {
            const int w = to[e];
            if (dist[w] == -1) {
                dist[w] = next;
                queue[tail++] = w;
            }
        }
    }
    if (tail != n) throw std::runtime_error("unreachable vertex");
    return dist;
}
Ints bfsEdges(const Edges& to, int n) {
    Ints dist(n, -1), queue(n);
    int head = 0, tail = 1;
    queue[0] = 0; dist[0] = 0;
    while (head < tail) {
        const int v = queue[head++];
        const int next = dist[v] + 1;
        for (int e = v * 4; e < v * 4 + 4; ++e) {
            const int w = to[e].to;
            if (dist[w] == -1) {
                dist[w] = next;
                queue[tail++] = w;
            }
        }
    }
    if (tail != n) throw std::runtime_error("unreachable vertex");
    return dist;
}
void floyd(Ints& dist, int n) {
    for (int k = 0; k < n; ++k) {
        const int kr = k * n;
        for (int i = 0; i < n; ++i) {
            const int ir = i * n, dik = dist[ir + k];
            for (int j = 0; j < n; ++j) {
                const int alt = dik + dist[kr + j];
                if (alt < dist[ir + j]) dist[ir + j] = alt;
            }
        }
    }
}
void floydReal(Doubles& dist, int n) {
    for (int k = 0; k < n; ++k) {
        const int kr = k * n;
        for (int i = 0; i < n; ++i) {
            const int ir = i * n; const double dik = dist[ir + k];
            for (int j = 0; j < n; ++j) {
                const double alt = dik + dist[kr + j];
                if (alt < dist[ir + j]) dist[ir + j] = alt;
            }
        }
    }
}
Ints levenshtein(const Ints& a, const Ints& b) {
    Ints prev(b.size() + 1), curr(b.size() + 1);
    const int m = static_cast<int>(b.size());
    for (int j = 0; j <= m; ++j) prev[j] = j;
    for (int i = 1; i <= static_cast<int>(a.size()); ++i) {
        curr[0] = i;
        const int ch = a[i - 1];
        for (int j = 1; j <= m; ++j) {
            const int replace = prev[j - 1] + (ch == b[j - 1] ? 0 : 1);
            const int remove = prev[j] + 1;
            const int insert = curr[j - 1] + 1;
            const int best = replace < remove ? replace : remove;
            curr[j] = best < insert ? best : insert;
        }
        prev.swap(curr);
    }
    return prev;
}
Ints levText(const std::string& a, const std::string& b) {
    Ints prev(b.size() + 1), curr(b.size() + 1);
    const int m = static_cast<int>(b.size());
    for (int j = 0; j <= m; ++j) prev[j] = j;
    for (int i = 1; i <= static_cast<int>(a.size()); ++i) {
        curr[0] = i;
        const int ch = a[i - 1];
        for (int j = 1; j <= m; ++j) {
            const int replace = prev[j - 1] + (ch == b[j - 1] ? 0 : 1);
            const int remove = prev[j] + 1;
            const int insert = curr[j - 1] + 1;
            const int best = replace < remove ? replace : remove;
            curr[j] = best < insert ? best : insert;
        }
        prev.swap(curr);
    }
    return prev;
}
Ints convolution(const Ints& a, int n) {
    Ints out(n * n);
    for (int y = 1; y < n - 1; ++y) {
        const int row = y * n;
        for (int x = 1; x < n - 1; ++x) {
            const int i = row + x;
            const int s = a[i - n - 1] + 2 * a[i - n] + a[i - n + 1]
                + 2 * a[i - 1] + 4 * a[i] + 2 * a[i + 1]
                + a[i + n - 1] + 2 * a[i + n] + a[i + n + 1];
            out[i] = s >> 4;
        }
    }
    return out;
}
Doubles convolutionReal(const Doubles& a, int n) {
    Doubles out(n * n);
    for (int y = 1; y < n - 1; ++y) {
        const int row = y * n;
        for (int x = 1; x < n - 1; ++x) {
            const int i = row + x;
            const double s = a[i - n - 1] + 2 * a[i - n] + a[i - n + 1]
                + 2 * a[i - 1] + 4 * a[i] + 2 * a[i + 1]
                + a[i + n - 1] + 2 * a[i + n] + a[i + n + 1];
            out[i] = s / 16;
        }
    }
    return out;
}
Ints searches(const Ints& a, const Ints& query) {
    Ints result(query.size());
    for (std::size_t i = 0; i < query.size(); ++i) {
        const int key = query[i];
        int lo = 0, hi = static_cast<int>(a.size());
        while (lo < hi) {
            const int mid = (lo + hi) >> 1;
            if (a[mid] < key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
Ints searchItem(const Items& a, const Items& query) {
    Ints result(query.size());
    for (std::size_t i = 0; i < query.size(); ++i) {
        const auto& key = query[i];
        int lo = 0, hi = static_cast<int>(a.size());
        while (lo < hi) {
            const int mid = (lo + hi) >> 1;
            if (a[mid].key < key.key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
Ints searchText(const Texts& a, const Texts& query) {
    Ints result(query.size());
    for (std::size_t i = 0; i < query.size(); ++i) {
        const auto& key = query[i];
        int lo = 0, hi = static_cast<int>(a.size());
        while (lo < hi) {
            const int mid = (lo + hi) >> 1;
            if (a[mid] < key) lo = mid + 1;
            else hi = mid;
        }
        result[i] = lo;
    }
    return result;
}
void fft(Doubles& real, Doubles& imag, const Doubles& wr, const Doubles& wi, int n) {
    int j = 0;
    for (int i = 1; i < n; ++i) {
        int bit = n >> 1;
        while ((j & bit) != 0) { j ^= bit; bit >>= 1; }
        j ^= bit;
        if (i < j) { std::swap(real[i], real[j]); std::swap(imag[i], imag[j]); }
    }
    for (int len = 2; len <= n; len *= 2) {
        const int half = len >> 1, step = n / len;
        for (int base = 0; base < n; base += len) {
            for (int k = 0; k < half; ++k) {
                const int a = base + k, b = a + half, w = k * step;
                const double r = real[b] * wr[w] - imag[b] * wi[w];
                const double v = real[b] * wi[w] + imag[b] * wr[w];
                real[b] = real[a] - r; imag[b] = imag[a] - v;
                real[a] += r; imag[a] += v;
            }
        }
    }
}

std::string hex(U32 x) {
    std::string s;
    for(int j=28;j>=0;j-=4) s+="0123456789abcdef"[(x>>j)&15];
    return s;
}
Texts texts(const Ints& a){Texts v; v.reserve(a.size());for(auto x:a)v.push_back(hex(x));return v;}
Items records(const Ints& a){Items v;v.reserve(a.size());for(auto x:a)v.push_back({x,int(v.size())});return v;}
Edges edges(const Ints& a,const Ints& w){Edges v;v.reserve(a.size());for(size_t i=0;i<a.size();i++)v.push_back({a[i],w[i]});return v;}
template<class V,class Key> void radixOther(V& a,int passes,Key key){
    V dst(a.size());int count[256];
    for(int j=0;j<passes;j++){
        for(int& c:count)c=0;
        for(const auto& x:a)count[key(x,j)]++;
        int pos=0;
        for(int& c:count){int r=c;c=pos;pos+=r;}
        for(const auto& x:a)dst[count[key(x,j)]++]=x;
        a.swap(dst);
    }
}
void sortSuite(bool useRadix){
    auto nums=input(500000,1234567,-1),small=input(32000,7654321,-1);
    auto a=texts(small);auto b=records(small);
    if(useRadix){
        radix(nums);
        radixOther(a,8,[](const std::string& s,int j){return int(s[7-j]);});
        radixOther(b,4,[](const Item& x,int j){return ((U32(x.key)>>(8*j))&255)^(j==3?128:0);});
    }else{quicksort(nums,0,nums.size()-1);quickText(a,0,a.size()-1);quickItem(b,0,b.size()-1);}
    for(size_t i=1;i<nums.size();i++) if(nums[i]<nums[i-1]) throw 1;
    U32 x=0,y=0;
    for(size_t i=0;i<a.size();i++){
        if(i&&(a[i]<a[i-1]||b[i].key<b[i-1].key)) throw 1;
        if(small[b[i].id]!=b[i].key)throw 1;
        for(char c:a[i])x=x*31+c;
        y=(y*31+b[i].key)*31+b[i].id;
    }
    std::cout<<hash(nums)<<' '<<x<<' '<<y;
}
void searchSuite(){
    Ints a(65536);for(int i=0;i<65536;i++)a[i]=2*i;
    auto q=input(500000,98765,131071),small=input(32000,7665,131071);
    std::cout<<hash(searches(a,q))<<' '<<hash(searchText(texts(a),texts(small)))<<' '<<hash(searchItem(records(a),records(small)));
}
void graphs(bool dj){
    int n=60000,m=8000;
    if(dj){
        Ints a(n*10),w(n*10),b(m*10),c(m*10);
        makeGraph(n,10,321,a,w);makeGraph(m,10,322,b,c);
        std::cout<<hash(dijkstra(n,10,a,w,0))<<' '<<hash(djEdges(m,10,edges(b,c),0));
    }else{
        auto a=graph(400000),b=graph(32000);
        std::cout<<hash(bfs(a,400000))<<' '<<hash(bfsEdges(edges(b,b),32000));
    }
}
Doubles realInput(int n,U32 seed){
    auto a=input(n,seed,255);Doubles b(n);for(int i=0;i<n;i++)b[i]=a[i]/4.;return b;
}
U32 digestReal(const Doubles& a){U32 v=0;for(auto x:a)v=v*31+U32(x*64);return v;}
std::string editString(int n,int seed){std::string s;for(auto v:input(n,seed,15))s+="abcdefghijklmnop"[v];return s;}
void transform(int n,bool complex){
    auto re=realInput(n,201),im=complex?realInput(n,202):Doubles(n);
    Doubles wr(n/2),wi(n/2);
    for(int i=0;i<n/2;i++){
        auto angle=-2*std::numbers::pi*i/n;
        wr[i]=std::cos(angle);wi[i]=std::sin(angle);
    }
    fft(re,im,wr,wi,n);
    double energy=0;
    for(int i=0;i<n;i++)energy+=re[i]*re[i]+im[i]*im[i];
    for(int i:{0,1,n/4,n/2})std::cout<<re[i]<<' '<<im[i]<<' ';
    std::cout<<energy/n<<' ';
}
int main(int argc,char**argv){
    if(argc!=2)return 2;
    std::string_view which=argv[1];std::cout<<std::setprecision(17);
    if(which=="sieve")std::cout<<countPrimes(6000000)<<' '<<sieveWide(2000000);
    else if(which=="quick"||which=="radix")sortSuite(which=="radix");
    else if(which=="bfs"||which=="dijkstra")graphs(which=="dijkstra");
    else if(which=="matrix")std::cout<<hash(multiply(input(384*384,123,15),input(384*384,456,15),384))<<' '<<digestReal(multiplyReal(realInput(128*128,123),realInput(128*128,456),128));
    else if(which=="floyd"){
        auto a=input(320*320,123,1023);auto b=realInput(128*128,456);
        for(int i=0;i<320;i++)a[i*321]=0;
        for(int i=0;i<128;i++)b[i*129]=0;
        floyd(a,320);floydReal(b,128);std::cout<<hash(a)<<' '<<digestReal(b);
    }else if(which=="lev")std::cout<<hash(levenshtein(input(4096,123,15),input(4096,456,15)))<<' '<<hash(levText(editString(1024,123),editString(1024,456)));
    else if(which=="conv")std::cout<<hash(convolution(input(2048*2048,123,255),2048))<<' '<<digestReal(convolutionReal(realInput(512*512,456),512));
    else if(which=="search")searchSuite();
    else if(which=="fft"){transform(262144,false);transform(131072,true);}
    else return 2;
    std::cout<<'\n';
}
