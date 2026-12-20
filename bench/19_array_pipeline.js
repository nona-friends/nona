// Second #719 pipeline: map/filter use source indices, reduce compacted indices.
const SCALE = Number(process.env.SCALE) || 1;
const N = Math.round(1000000 * SCALE);
const a = [];
for (let i = 0; i < N; i++) a.push(i);
const t = performance.now();
const result = a
    .map((x, i) => x * 2 + i)
    .filter((x, i) => (x + i) % 3 === 0)
    .reduce((acc, x, i) => acc + x + i, 0);
const elapsed = performance.now() - t;
console.log(JSON.stringify({ mfrIndexed: elapsed, check: result }));
