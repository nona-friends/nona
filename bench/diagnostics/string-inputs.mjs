// Keep these generators byte-for-byte equivalent in behavior to bench/real.
// In particular, do not use Math.imul for Lodash's floating-point LCG.
export const scaled = (n, scale) => Math.max(1, Math.round(n * scale));

export function lodashUsers(scale) {
    const users = [];
    let seed = 11;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < scaled(50000, scale); i++)
        users.push({
            id: i,
            name: "user_" + (next() % 5000),
            age: 18 + (next() % 60),
            city: "city" + (next() % 50),
            scores: [next() % 100, next() % 100, next() % 100],
            profile: {
                active: i % 2 === 0,
                tags: ["a", "b", "c"].slice(0, i % 3),
            },
        });
    return users;
}

export function markdownDocument(sections = 200) {
    let doc = "";
    for (let i = 0; i < sections; i++)
        doc +=
            "# Title " +
            i +
            "\n\nSome *emphasis*, **strong**, `code` and a [link](http://x.y/" +
            i +
            ").\n\n- item one\n- item two\n\n```js\nconst x = " +
            i +
            ";\n```\n\n> quote " +
            i +
            "\n\n";
    return doc;
}

export function logText(scale) {
    const levels = ["INFO", "WARN", "ERROR", "DEBUG"];
    const services = ["auth", "billing", "gateway"];
    const rows = [];
    let seed = 1;
    for (let i = 0; i < scaled(200000, scale); i++) {
        seed = (seed * 69069 + 1) % 4294967296;
        rows.push(
            `2026-10-18T12:00:${String(i % 60).padStart(2, "0")} ${levels[i % 4]} [${services[i % 3]}] request ${seed} took ${i % 997}ms`,
        );
    }
    return rows.join("\n");
}

export const unicodeInputs = [
    "fOo BAR_baz",
    "...hello---WORLD!!!",
    "ПРИВЕТ_мир Ёж",
    "𐐀𐐨 😀rocket🚀",
    "e\u0301 A\u030a",
    "",
    "ΟΣ ΟΣΑ Σ\u0301",
    "İ ı ß Straße",
    "a\ud800z",
];
