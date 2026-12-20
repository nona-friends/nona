// A small record-returning helper fits the production guarded inliner. The
// handwritten scalar control is a measurement witness, not a compiler change.
export const record = `
function pair(x) { return { x, y: x + 1 }; }
function work(n) { let sum = 0; for (let i = 0; i < n; i++) { const p = pair(i); sum += p.x + p.y; } return sum; }
console.log(work(20));`;
export const scalar = `
function work(n) { let sum = 0; for (let i = 0; i < n; i++) { const x = i, y = i + 1; sum += x + y; } return sum; }
console.log(work(20));`;
export const alias = `
function pair(x) { return { x, y: x + 1 }; }
function work(n) { let sum = 0; for (let i = 0; i < n; i++) { const p = pair(i); const q = p; q.x = 100; sum += p.x + p.y; } return sum; }
console.log(work(20));`;
export const exceptional = `
function pair(x) { return { x, y: x + 1 }; }
function work(n) { let sum = 0, previous; for (let i = 0; i < n; i++) { try { const p = pair(i); previous = p; if (i % 2) throw 0; sum += p.x + p.y; } catch (e) { sum += previous.x + previous.y; } } return sum; }
console.log(work(20));`;

// Each case differs from the accepted local-read loop by an observable use,
// an older generation or a handler boundary. Keep the helper small enough to
// inline, so the negative assertion actually checks the optimized caller.
const fixture = (
    body: string,
    setup = "",
    helper = "return { x, y: x + 1 };",
) => `
${setup}
function pair(x) { ${helper} }
function work(n) { let sum = 0, previous; for (let i = 0; i < n; i++) { ${body} } return sum; }
console.log(work(4));`;
export const guardedNegativeCases = {
    escape: fixture(
        "const p = pair(i); globalThis.saved = p; sum += p.x + p.y;",
    ),
    capture: fixture(
        "const p = pair(i); const f = () => p.x; sum += f() + p.y;",
    ),
    identity: fixture(
        "const p = pair(i); sum += (p === globalThis.saved ? 1 : 0) + p.x; globalThis.saved = p;",
    ),
    getter: fixture(
        "const p = pair(i); sum += p.x + p.y;",
        "",
        "return { get x() { return x; }, y: x + 1 };",
    ),
    inherited: fixture(
        "const p = pair(i); sum += p.x + p.missing;",
        "Object.defineProperty(Object.prototype, 'missing', {get(){return 10}, configurable:true});",
    ),
    stale: fixture(
        "const p = pair(i); if (i === 0) previous = p; sum += previous.x + p.y;",
    ),
    join: fixture(
        "let p = pair(i); if (i % 2) p = {x:100,y:200}; sum += p.x + p.y;",
    ),
    initializationCatch: fixture(
        "try { previous = pair(i); } catch (e) { sum += previous.x; }",
        "function fail(x){if(x===2)throw 0;return x+1;}",
        "return { x, y: fail(x) };",
    ),
    initializationFinally: fixture(
        "try { previous = pair(i); } catch (e) { sum += 100; } finally { if (previous) sum += previous.x; }",
        "function fail(x){if(x===2)throw 0;return x+1;}",
        "return { x, y: fail(x) };",
    ),
    mutationCatch: fixture(
        "const p = pair(i); const q = p; try { q.x = 100; throw 0; } catch (e) { sum += p.x + p.y; }",
    ),
    mutationFinally: fixture(
        "const p = pair(i); const q = p; try { q.x = 100; } finally { sum += p.x + p.y; }",
    ),
};
