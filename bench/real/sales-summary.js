// Streaming CSV sales aggregation: parse each row into a short-lived local
// record, then accumulate quantities/revenue without retaining the record.
// #717: use exactly this input for both compilers, never a scalarized rewrite.
const SCALE = Number(process.env.SCALE) || 1;
const rounds = Math.max(1, Math.round(100 * SCALE));
const lines = [];
for (let i = 0; i < 2000; i++)
    lines.push(`sku${i % 17},${i % 5},${100 + (i % 900)}`);

function parseSale(line) {
    const fields = line.split(",");
    return { quantity: Number(fields[1]), cents: Number(fields[2]) };
}

function summarize(rows, repeats) {
    let quantity = 0,
        revenue = 0;
    for (let round = 0; round < repeats; round++) {
        for (let i = 0; i < rows.length; i++) {
            const sale = parseSale(rows[i]);
            quantity += sale.quantity;
            revenue += sale.quantity * sale.cents;
        }
    }
    return quantity + revenue;
}
const start = performance.now();
const check = summarize(lines, rounds);
console.log(
    JSON.stringify({
        ms: performance.now() - start,
        check,
        rows: 2000 * rounds,
    }),
);
