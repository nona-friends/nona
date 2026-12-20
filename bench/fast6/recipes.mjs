const shift =
    "const a 13; << b x a; ^ c x b; const d 17; >>> e c d; ^ f c e; const g 5; << h f g; ^ l f h; const m 0; | o l m; copy y o";
const byte = ">>> u val shift; const mask 255; & low u mask; ^ digit low sign";
const update =
    "key key1 idx; get old obj key1; numeric num old; inc next num; put obj key1 next";
export const recipes = [
    {
        name: "fill32",
        args: "I:dst N:n B:x B:mask 0:i",
        graph: `
H < test i n; ? test guard exit
guard global fn; code ok fn; ? ok transform skip
transform ${shift}; > store
store copy x y; & masked y mask; put dst i masked; inc i i; > H`,
    },
    {
        name: "fillDegree4",
        args: "I:dst N:n B:x 0:i",
        graph: `
H < test i n; ? test start exit
start const four 4; * index i four; const one 1; + incI i one; % succ incI n; put dst index succ; const j 1; > inner
inner const degree 4; < more j degree; ? more guard step
guard global fn; code ok fn; ? ok transform skip
transform ${shift}; > store
store copy x y; const width 4; * row i width; + pos row j; const zero 0; >>> unsigned y zero; % target unsigned n; put dst pos target; inc j j; > inner
step inc i i; > H`,
    },
    {
        name: "poly31",
        args: "I:src S:hash 0:i",
        writes: "hash",
        graph: `
H const key length; get len src key; < test i len; ? test body exit
body const factor 31; * product hash factor; get item src i; + sum product item; const zero 0; | trunc sum zero; copy hash trunc; inc i i; > H`,
    },
    {
        name: "rowProducts",
        args: "I:left I:right I:out N:n 0:i",
        graph: `
H < test i n; ? test row exit
row * base i n; copy ai base; const j 0; > col
col < more j n; ? more init step
init * start j n; copy bj start; const s 0; const k 0; > dot
dot < go k n; ? go madd end
madd + p ai k; get a left p; + q bj k; get b right q; * prod a b; + sum s prod; copy s sum; inc k k; > dot
end + pos ai j; put out pos s; inc j j; > col
step inc i i; > H`,
    },
    {
        name: "minPlus",
        args: "I:dist N:n 0:k",
        graph: `
H < test k n; ? test row exit
row * base k n; copy kr base; const i 0; > inner
inner < more i n; ? more init step
init * start i n; copy ir start; + pos start k; get x dist pos; copy dik x; const j 0; > col
col < go j n; ? go check advance
check + source kr j; get y dist source; + alt dik y; copy val alt; + dest ir j; get cur dist dest; < less alt cur; ? less set next
set + key ir j; put dist key val; > next
next inc j j; > col
advance inc i i; > inner
step inc k k; > H`,
    },
    {
        name: "lowerBounds",
        args: "I:array I:query I:out 0:i",
        graph: `
H const len length; get n query len; < test i n; ? test init exit
init get x query i; copy key x; const lo 0; const prop length; get length array prop; copy hi length; > loop
loop < more lo hi; ? more mid end
mid + sum lo hi; const one 1; >>> p sum one; copy m p; get val array p; < less val key; ? less up down
up const step 1; + lo m step; > loop
down copy hi m; > loop
end put out i lo; inc i i; > H`,
    },
    {
        name: "queue4",
        args: "I:edge I:dist I:queue 1:tail 0:head",
        writes: "tail",
        graph: `
H < test head tail; ? test pop exit
pop copy old head; inc head head; get x queue old; copy v x; get d dist x; const one 1; + incD d one; copy next incD; const four 4; * start x four; copy e start; > inner
inner const mul 4; * row v mul; const width 4; + end row width; < more e end; ? more check H
check get y edge e; copy w y; get dw dist y; const nil -1; === fresh dw nil; ? fresh push step
push put dist w next; copy at tail; inc tail tail; put queue at w; > step
step inc e e; > inner`,
    },
    {
        name: "editRows",
        args: "I:a I:b I:p I:q 1:i",
        writes: "p q",
        graph: `
H const ka length; get n a ka; <= test i n; ? test row exit
row const zero 0; put q zero i; const one 1; - ai i one; get c a ai; copy ch c; const j 1; > col
col const kb length; get m b kb; <= more j m; ? more sub step
sub const g 1; - prev j g; get diag p prev; const h 1; - bj j h; get letter b bj; === eq ch letter; ? eq same diff
same const cost 0; > candidates
diff const cost 1; > candidates
candidates + r diag cost; copy replace r; get up p j; const u 1; + del up u; copy remove del; const t 1; - last j t; get left q last; const l 1; + ins left l; copy insert ins; < lower r del; ? lower chooseR chooseD
chooseR copy val replace; > compare
chooseD copy val remove; > compare
compare copy best val; copy obj q; copy idx j; < lower2 val insert; ? lower2 chooseB chooseI
chooseB copy result best; > set
chooseI copy result insert; > set
set put obj idx result; inc j j; > col
step copy tmp p; copy p q; copy q tmp; inc i i; > H`,
    },
    {
        name: "bytePasses",
        args: "I:src I:dst I:count 0:shift",
        writes: "src dst",
        graph: `
H const bits 32; < test shift bits; ? test init exit
init const k 0; > clear
clear const size 256; < more k size; ? more reset high
reset const zero 0; put count k zero; inc k k; > clear
high const top 24; === msb shift top; ? msb signed unsigned
signed const bias 128; > begin
unsigned const bias 0; > begin
begin copy sign bias; const i 0; > scan
scan const key length; get n src key; < items i n; ? items hist prefix
hist get val src i; ${byte}; copy obj count; copy idx digit; isNullish null1 count; ? null1 skip update
update ${update}; inc i i; > scan
prefix const pos 0; const j 0; > sums
sums const width 256; < again j width; ? again add scatter
add get total count j; put count j pos; + sum pos total; copy pos sum; inc j j; > sums
scatter const l 0; > move
move const prop length; get len src prop; < go l len; ? go store swap
store get val2 src l; >>> shifted val2 shift; const mask2 255; & low2 shifted mask2; ^ digit2 low2 sign; get dest count digit2; put dst dest val2; copy obj2 count; copy idx2 digit2; isNullish null2 count; ? null2 skip advance
advance key key2 idx2; get old2 obj2 key2; numeric num2 old2; inc next2 num2; put obj2 key2 next2; inc l l; > move
swap copy tmp src; copy src dst; copy dst tmp; const eight 8; + shift shift eight; > H`,
    },
    {
        name: "bitReverse",
        args: "D:a D:b N:n 0:j 1:i",
        graph: `
H < test i n; ? test start exit
start const one 1; >>> half n one; copy bit half; > check
check & mask j bit; const zero 0; !== more mask zero; ? more next swap
next ^ newJ j bit; copy j newJ; const step 1; >>> newBit bit step; copy bit newBit; > check
swap ^ to j bit; copy j to; < less i to; ? less move advance
move get r a i; get s b i; get t a j; put a i t; get u b j; put b i u; put a j r; put b j s; > advance
advance inc i i; > H`,
    },
    {
        name: "butterflies",
        args: "D:re D:im D:wr D:wi N:n 2:len",
        graph: `
H <= test len n; ? test stage exit
stage const one 1; >>> h len one; copy half h; / stride n len; copy step stride; const base 0; > tile
tile < more base n; ? more init advance
advance const two 2; * len len two; > H
init const k 0; > inner
inner < go k half; ? go pair next
next + base base len; > tile
pair + p base k; copy a p; + b p half; * w k step; get x re b; get u wr w; * xu x u; get y im b; get v wi w; * yv y v; - real xu yv; copy r real; get x2 re b; get v2 wi w; * xv x2 v2; get y2 im b; get u2 wr w; * yu y2 u2; + imag xv yu; copy z imag; get ar re p; - dr ar real; put re b dr; get ai im p; - di ai imag; put im b di; copy obj re; copy idx p; isNullish nil re; ? nil skip addR
addR key key1 idx; get old obj key1; + nr old r; put obj key1 nr; copy obj2 im; copy idx2 a; isNullish nil2 im; ? nil2 skip addI
addI key key2 idx2; get old2 obj2 key2; + ni old2 z; put obj2 key2 ni; inc k k; > inner`,
    },
    {
        name: "normSquared",
        args: "D:re D:im N:n 0:energy 0:i",
        writes: "energy",
        graph: `
H < test i n; ? test body exit
body get x re i; get u re i; * r x u; get y im i; get v im i; * c y v; + s r c; + energy energy s; inc i i; > H`,
    },
    {
        name: "centerMoments",
        args: "I:src D:dst N:n 0:energy 0:sum 0:i",
        writes: "energy sum",
        graph: `
H < test i n; ? test body exit
body get raw src i; const offset 128; - v raw offset; put dst i v; * square v v; + energy energy square; + sum sum v; inc i i; > H`,
    },
    {
        name: "unitCircle",
        args: "D:wr D:wi N:n 0:i",
        graph: `
H const two 2; / bound n two; < test i bound; ? test body exit
body const neg -2; math m; const pi PI; get value m pi; * full neg value; * num full i; / angle num n; math m1; const c cos; get cosine m1 c; call cr cosine m1 angle; put wr i cr; math m2; const s sin; get sine m2 s; call si sine m2 angle; put wi i si; inc i i; > H`,
    },
];
