#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

template<class T>
int digest(std::vector<T>& a, int n) {
    int h=0;
    for(int i=0; i<n; i++){
        h=(h*31+a[i])&16777215;
    }
    return h;
}

template<class T>
int insertion(std::vector<T>& a, int n) {
    for(int i=1; i<n; i++){
        int v=a[i];
        int j=i;
        while(j>0 && a[j-1]>v){
            a[j]=a[j-1];
            j--;
        }
        a[j]=v;
    }
    return digest(a,n);
}

template<class T>
int heapSort(std::vector<T>& a, int n) {
    int start=n>>1;
    int end=n;
    while(end>1){
        int k=0;
        if(start>0){
            start--;
            k=start;
        }
        else{
            end--;
            int v=a[end];
            a[end]=a[0];
            a[0]=v;
        }
        while(2*k+1<end){
            int p=2*k+1;
            if(p+1<end && a[p]<a[p+1]){
                p++;
            }
            if(a[k]>=a[p]){
                break;
            }
            int t=a[k];
            a[k]=a[p];
            a[p]=t;
            k=p;
        }
    }
    return digest(a,n);
}

template<class T>
int shellSort(std::vector<T>& a, int n) {
    int gap=n>>1;
    while(gap>0){
        for(int i=gap; i<n; i++){
            int v=a[i];
            int j=i;
            while(j>=gap && a[j-gap]>v){
                a[j]=a[j-gap];
                j-=gap;
            }
            a[j]=v;
        }
        gap=gap>>1;
    }
    return digest(a,n);
}

template<class T>
int countingSort(std::vector<T>& a, int n) {
    std::vector<int> c(128);
    for(int i=0; i<n; i++){
        c[a[i]]++;
    }
    int p=0;
    for(int j=0; j<128; j++){
        for(int k=0; k<c[j]; k++){
            a[p]=j;
            p++;
        }
    }
    return digest(a,n);
}

template<class T>
int quickSelect(std::vector<T>& a, int n) {
    int lo=0;
    int hi=n-1;
    int k=n>>1;
    while(lo<hi){
        int x=a[(lo+hi)>>1];
        int i=lo;
        int j=hi;
        while(i<=j){
            while(a[i]<x){
                i++;
            }
            while(a[j]>x){
                j--;
            }
            if(i<=j){
                int tmp=a[i];
                a[i]=a[j];
                a[j]=tmp;
                i++;
                j--;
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
    return a[k];
}

template<class T>
int lis(std::vector<T>& a, int n) {
    std::vector<int> tail(n);
    int len=0;
    for(int i=0; i<n; i++){
        int l=0;
        int r=len;
        while(l<r){
            int mid=(l+r)>>1;
            if(tail[mid]<a[i]){
                l=mid+1;
            }
            else{
                r=mid;
            }
        }
        tail[l]=a[i];
        if(l==len){
            len++;
        }
    }
    return len*1000+tail[len-1];
}

template<class T>
int nextGreater(std::vector<T>& a, int n) {
    std::vector<int> st(n);
    std::vector<int> out(n);
    int top=0;
    for(int i=0; i<n; i++){
        while(top>0 && a[st[top-1]]<a[i]){
            top--;
            out[st[top]]=i+1;
        }
        st[top]=i;
        top++;
    }
    return digest(out,n);
}

template<class T>
int rainWater(std::vector<T>& a, int n) {
    int l=0;
    int r=n-1;
    int x=0;
    int y=0;
    int total=0;
    while(l<=r){
        if(a[l]<=a[r]){
            if(a[l]>x){
                x=a[l];
            }
            total+=x-a[l];
            l++;
        }
        else{
            if(a[r]>y){
                y=a[r];
            }
            total+=y-a[r];
            r--;
        }
    }
    return total;
}

template<class T>
int pairCount(std::vector<T>& a, int n) {
    std::vector<int> c(128);
    int target=65;
    if(a[0]>64){
        target=161;
    }
    int total=0;
    for(int i=0; i<n; i++){
        total+=c[target-a[i]];
        c[a[i]]++;
    }
    return total;
}

template<class T>
int majority(std::vector<T>& a, int n) {
    int votes=0;
    int v=0;
    for(int i=0; i<n; i++){
        if(votes==0){
            v=a[i];
        }
        if(a[i]==v){
            votes++;
        }
        else{
            votes--;
        }
    }
    int count=0;
    for(int j=0; j<n; j++){
        if(a[j]==v){
            count++;
        }
    }
    if(count*2>n){
        return v;
    }
    return 0-count;
}

template<class T>
int zFunction(std::vector<T>& a, int n) {
    std::vector<int> z(n);
    int l=0;
    int r=0;
    for(int i=1; i<n; i++){
        int len=0;
        if(i<r){
            len=z[i-l];
            if(len>r-i){
                len=r-i;
            }
        }
        while(i+len<n && a[len]==a[i+len]){
            len++;
        }
        z[i]=len;
        if(i+len>r){
            l=i;
            r=i+len;
        }
    }
    return digest(z,n);
}

template<class T>
int manacher(std::vector<T>& a, int n) {
    std::vector<int> d(n);
    int l=0;
    int r=0;
    for(int i=0; i<n; i++){
        int k=1;
        if(i<r){
            k=d[l+r-i-1];
            if(k>r-i){
                k=r-i;
            }
        }
        while(k<=i && i+k<n && a[i-k]==a[i+k]){
            k++;
        }
        d[i]=k;
        if(i+k>r){
            l=i-k+1;
            r=i+k;
        }
    }
    return digest(d,n);
}

template<class T>
int palSubsequence(std::vector<T>& a, int n) {
    std::vector<int> dp(n);
    int i=n;
    while(i>0){
        i--;
        int prev=0;
        dp[i]=1;
        for(int j=i+1; j<n; j++){
            int t=dp[j];
            if(a[i]==a[j]){
                dp[j]=prev+2;
            }
            else{
                if(dp[j-1]>t){
                    dp[j]=dp[j-1];
                }
            }
            prev=t;
        }
    }
    return dp[n-1];
}

template<class T>
int commonSubstring(std::vector<T>& a, int n) {
    int half=n>>1;
    std::vector<int> dp(half+1);
    int best=0;
    for(int i=0; i<half; i++){
        int j=half;
        while(j>0){
            if(a[i]==a[half+j-1]){
                dp[j]=dp[j-1]+1;
                if(dp[j]>best){
                    best=dp[j];
                }
            }
            else{
                dp[j]=0;
            }
            j--;
        }
    }
    return best;
}

template<class T>
int coinChange(std::vector<T>& a, int n) {
    std::vector<int> dp(70001);
    for(int i=1; i<70001; i++){
        int best=i;
        for(int j=0; j<n; j++){
            int v=a[j];
            if(i>=v && dp[i-v]+1<best){
                best=dp[i-v]+1;
            }
        }
        dp[i]=best;
    }
    return digest(dp,70001);
}

template<class T>
int rodCut(std::vector<T>& a, int n) {
    std::vector<int> dp(n+1);
    for(int i=1; i<=n; i++){
        int best=0;
        for(int j=1; j<=i; j++){
            int v=a[j-1]+dp[i-j];
            if(v>best){
                best=v;
            }
        }
        dp[i]=best;
    }
    return digest(dp,n+1);
}

template<class T>
int matrixChain(std::vector<T>& a, int n) {
    std::vector<int> dp(n*n);
    for(int width=2; width<n; width++){
        for(int i=0; i<n-width; i++){
            int j=i+width;
            int best=1000000000;
            for(int k=i+1; k<j; k++){
                int v=dp[i*n+k]+dp[k*n+j]+a[i]*a[k]*a[j];
                if(v<best){
                    best=v;
                }
            }
            dp[i*n+j]=best;
        }
    }
    return dp[n-1];
}

template<class T>
int endGame(std::vector<T>& a, int n) {
    std::vector<int> dp(n);
    for(int i=0; i<n; i++){
        dp[i]=a[i];
    }
    for(int width=1; width<n; width++){
        for(int j=0; j<n-width; j++){
            int x=a[j]-dp[j+1];
            int y=a[j+width]-dp[j];
            if(x>y){
                dp[j]=x;
            }
            else{
                dp[j]=y;
            }
        }
    }
    return dp[0];
}

template<class T>
int trianglePath(std::vector<T>& a, int n) {
    std::vector<int> dp(1701);
    int p=n;
    int best=0;
    int i=1700;
    while(i>0){
        i--;
        for(int j=0; j<=i; j++){
            int v=dp[j];
            if(dp[j+1]>v){
                v=dp[j+1];
            }
            p--;
            dp[j]=v+a[p];
            if(dp[j]>best){
                best=dp[j];
            }
        }
    }
    return best;
}

template<class T>
int gridCost(std::vector<T>& a, int n) {
    std::vector<int> dp(1024);
    for(int i=0; i<n; i++){
        int j=i&1023;
        int v=dp[j];
        if(j>0 && (i<1024 || dp[j-1]<v)){
            v=dp[j-1];
        }
        dp[j]=a[i]+v;
    }
    return dp[1023];
}

template<class T>
int components(std::vector<T>& a, int n) {
    std::vector<int> q(n);
    int count=0;
    for(int i=0; i<n; i++){
        if((a[i]&1)==1){
            int front=0;
            int end=1;
            q[0]=i;
            a[i]=0;
            count++;
            while(front<end){
                int k=q[front];
                front++;
                for(int j=0; j<4; j++){
                    int b=k;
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
                    if((a[b]&1)==1){
                        a[b]=0;
                        q[end]=b;
                        end++;
                    }
                }
            }
        }
    }
    return count;
}

template<class T>
int depthFirst(std::vector<T>& a, int n) {
    std::vector<int> st(2*n+1);
    std::vector<int> used(n);
    int top=1;
    int h=0;
    while(top>0){
        top--;
        int k=st[top];
        if(used[k]==0){
            used[k]=1;
            h=(h*31+k)&16777215;
            st[top]=(k+1)%n;
            st[top+1]=(k+a[k])%n;
            top+=2;
        }
    }
    return h;
}

template<class T>
int prim(std::vector<T>& a, int n) {
    std::vector<int> cost(1024);
    std::vector<int> seen(1024);
    for(int i=1; i<1024; i++){
        cost[i]=999;
    }
    int sum=0;
    for(int t=0; t<1024; t++){
        int v=0;
        int best=1000;
        for(int j=0; j<1024; j++){
            if(seen[j]==0 && cost[j]<best){
                v=j;
                best=cost[j];
            }
        }
        seen[v]=1;
        sum+=best;
        for(int k=0; k<1024; k++){
            int w=a[v*1024+k]+a[k*1024+v];
            if(w<cost[k]){
                cost[k]=w;
            }
        }
    }
    return sum;
}

template<class T>
int bellmanFord(std::vector<T>& a, int n) {
    std::vector<int> d(n);
    for(int i=1; i<n; i++){
        d[i]=10000000;
    }
    for(int pass=1; pass<n; pass++){
        int changed=0;
        int k=n;
        while(k>0){
            k--;
            int j=(k+1)%n;
            int b=(k+7)%n;
            if(d[j]>d[k]+a[k]){
                d[j]=d[k]+a[k];
                changed=1;
            }
            if(d[b]>d[k]+a[j]){
                d[b]=d[k]+a[j];
                changed=1;
            }
        }
        if(changed==0){
            break;
        }
    }
    return digest(d,n);
}

template<class T>
int weightedSchedule(std::vector<T>& a, int n) {
    std::vector<int> dp(n+1);
    for(int i=1; i<=n; i++){
        int start=i-a[i-1];
        if(start<0){
            start=0;
        }
        int v=dp[start]+a[n-i];
        if(v>dp[i-1]){
            dp[i]=v;
        }
        else{
            dp[i]=dp[i-1];
        }
    }
    return dp[n];
}

template<class T>
int histogram(std::vector<T>& a, int n) {
    std::vector<int> st(n+1);
    int top=0;
    int best=0;
    for(int i=0; i<=n; i++){
        while(top>0 && (i==n || a[st[top-1]]>a[i])){
            top--;
            int l=0;
            if(top>0){
                l=st[top-1]+1;
            }
            int area=a[st[top]]*(i-l);
            if(area>best){
                best=area;
            }
        }
        st[top]=i;
        top++;
    }
    return best;
}

template<class T>
int sparseMin(std::vector<T>& a, int n) {
    std::vector<int> table(n*18);
    for(int i=0; i<n; i++){
        table[i]=a[i];
    }
    for(int k=1; k<=17; k++){
        int step=1<<(k-1);
        for(int j=0; j<=n-2*step; j++){
            int x=table[(k-1)*n+j];
            int y=table[(k-1)*n+j+step];
            if(y<x){
                x=y;
            }
            table[k*n+j]=x;
        }
    }
    int sum=0;
    for(int t=0; t<n; t++){
        int level=a[t]%16;
        int width=1<<level;
        int l=t%(n-2*width);
        int x=table[level*n+l];
        int y=table[level*n+l+(width>>1)];
        if(y<x){
            x=y;
        }
        sum+=x;
    }
    return sum;
}

template<class T>
int distinctWindow(std::vector<T>& a, int n) {
    std::vector<int> freq(128);
    int count=0;
    int total=0;
    for(int i=0; i<n; i++){
        if(i>=48){
            int v=a[i-48];
            freq[v]--;
            if(freq[v]==0){
                count--;
            }
        }
        if(freq[a[i]]==0){
            count++;
        }
        freq[a[i]]++;
        if(i>=47){
            total+=count;
        }
    }
    return total;
}

template<class T>
std::vector<T> dataFor(int n, bool bytes) {
    std::vector<T> a(n);
    uint32_t s=712367;
    for(auto& v : a) {
        s^=s<<13; s^=s>>17; s^=s<<5;
        v=bytes ? 65+((s>>8)&31) : 1+(s&63);
    }
    return a;
}

int main(int argc, char** argv) {
    if(argc!=2) return 2;
    std::string which=argv[1];
    if(which=="insertion"){
        int n=5200;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<insertion(x,n)<<" "<<insertion(y,n)<<"\n";
        return 0;
    }
    if(which=="heapSort"){
        int n=100000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<heapSort(x,n)<<" "<<heapSort(y,n)<<"\n";
        return 0;
    }
    if(which=="shellSort"){
        int n=110000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<shellSort(x,n)<<" "<<shellSort(y,n)<<"\n";
        return 0;
    }
    if(which=="countingSort"){
        int n=1000000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<countingSort(x,n)<<" "<<countingSort(y,n)<<"\n";
        return 0;
    }
    if(which=="quickSelect"){
        int n=420000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<quickSelect(x,n)<<" "<<quickSelect(y,n)<<"\n";
        return 0;
    }
    if(which=="lis"){
        int n=240000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<lis(x,n)<<" "<<lis(y,n)<<"\n";
        return 0;
    }
    if(which=="nextGreater"){
        int n=450000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<nextGreater(x,n)<<" "<<nextGreater(y,n)<<"\n";
        return 0;
    }
    if(which=="rainWater"){
        int n=1000000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<rainWater(x,n)<<" "<<rainWater(y,n)<<"\n";
        return 0;
    }
    if(which=="pairCount"){
        int n=300000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<pairCount(x,n)<<" "<<pairCount(y,n)<<"\n";
        return 0;
    }
    if(which=="majority"){
        int n=1200000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<majority(x,n)<<" "<<majority(y,n)<<"\n";
        return 0;
    }
    if(which=="zFunction"){
        int n=800000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<zFunction(x,n)<<" "<<zFunction(y,n)<<"\n";
        return 0;
    }
    if(which=="manacher"){
        int n=650000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<manacher(x,n)<<" "<<manacher(y,n)<<"\n";
        return 0;
    }
    if(which=="palSubsequence"){
        int n=3200;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<palSubsequence(x,n)<<" "<<palSubsequence(y,n)<<"\n";
        return 0;
    }
    if(which=="commonSubstring"){
        int n=5500;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<commonSubstring(x,n)<<" "<<commonSubstring(y,n)<<"\n";
        return 0;
    }
    if(which=="coinChange"){
        int n=100;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<coinChange(x,n)<<" "<<coinChange(y,n)<<"\n";
        return 0;
    }
    if(which=="rodCut"){
        int n=4000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<rodCut(x,n)<<" "<<rodCut(y,n)<<"\n";
        return 0;
    }
    if(which=="matrixChain"){
        int n=300;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<matrixChain(x,n)<<" "<<matrixChain(y,n)<<"\n";
        return 0;
    }
    if(which=="endGame"){
        int n=3800;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<endGame(x,n)<<" "<<endGame(y,n)<<"\n";
        return 0;
    }
    if(which=="trianglePath"){
        int n=1445850;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<trianglePath(x,n)<<" "<<trianglePath(y,n)<<"\n";
        return 0;
    }
    if(which=="gridCost"){
        int n=1048576;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<gridCost(x,n)<<" "<<gridCost(y,n)<<"\n";
        return 0;
    }
    if(which=="components"){
        int n=262144;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<components(x,n)<<" "<<components(y,n)<<"\n";
        return 0;
    }
    if(which=="depthFirst"){
        int n=350000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<depthFirst(x,n)<<" "<<depthFirst(y,n)<<"\n";
        return 0;
    }
    if(which=="prim"){
        int n=1048576;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<prim(x,n)<<" "<<prim(y,n)<<"\n";
        return 0;
    }
    if(which=="bellmanFord"){
        int n=4096;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<bellmanFord(x,n)<<" "<<bellmanFord(y,n)<<"\n";
        return 0;
    }
    if(which=="weightedSchedule"){
        int n=900000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<weightedSchedule(x,n)<<" "<<weightedSchedule(y,n)<<"\n";
        return 0;
    }
    if(which=="histogram"){
        int n=400000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<histogram(x,n)<<" "<<histogram(y,n)<<"\n";
        return 0;
    }
    if(which=="sparseMin"){
        int n=131072;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<sparseMin(x,n)<<" "<<sparseMin(y,n)<<"\n";
        return 0;
    }
    if(which=="distinctWindow"){
        int n=800000;
        auto x=dataFor<int>(n,false);
        auto y=dataFor<uint8_t>(n,true);
        std::cout<<distinctWindow(x,n)<<" "<<distinctWindow(y,n)<<"\n";
        return 0;
    }
    return 2;
}
