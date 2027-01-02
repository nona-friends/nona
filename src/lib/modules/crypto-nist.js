// Jacobian arithmetic shared by TLS ECDH and ECDSA verification.
// Private signing scalars use the complete formulas in crypto-key-curves.
import {
    MontgomeryField,
    bitOf,
    limbsCompare,
    limbsIsZero,
    nistParameters,
} from "nona:internal/crypto-field";
import { keyBufferFrom, setKeyBytes } from "nona:internal/crypto-key-bytes";

// Short Weierstrass curves y^2 = x^3 - 3x + b in Jacobian coordinates with
// coordinates in Montgomery form. A point is [X, Y, Z]; Z = 0 is the point
// at infinity. The ladder and the field operations branch on data, so this
// code does not run in constant time.
export function nistCurve(name) {
    const { p, n, b, gx, gy } = nistParameters(name);
    const size = p.length / 2;
    const F = new MontgomeryField(keyBufferFrom(p, "hex")),
        N = new MontgomeryField(keyBufferFrom(n, "hex"));
    const c = {
        name,
        size,
        F,
        N,
        b: F.toMont(F.fromBytes(keyBufferFrom(b, "hex"))),
    };
    c.g = [
        F.toMont(F.fromBytes(keyBufferFrom(gx, "hex"))),
        F.toMont(F.fromBytes(keyBufferFrom(gy, "hex"))),
        new Float64Array(F.one),
    ];
    // p = 3 (mod 4) for both curves, so a square root is a^((p+1)/4).
    const p1 = new Uint8Array(size + 1);
    setKeyBytes(p1, F.modulus, 1);
    for (let i = p1.length - 1, carry = 1; i >= 0 && carry; i--) {
        const v = p1[i] + carry;
        p1[i] = v;
        carry = v >> 8;
    }
    for (let i = p1.length - 1; i >= 0; i--)
        p1[i] = (p1[i] >> 2) | (i > 0 ? (p1[i - 1] & 3) << 6 : 0);
    c.sqrtExponent = p1;
    return c;
}
function infinity(c) {
    return [c.F.element(), c.F.element(), c.F.element()];
}
function pointDouble(c, P) {
    const F = c.F,
        [X, Y, Z] = P;
    if (limbsIsZero(Z)) return infinity(c);
    const zz = F.mul(Z, Z, F.element()),
        yy = F.mul(Y, Y, F.element());
    const s = F.mul(X, yy, F.element());
    F.add(s, s, s);
    F.add(s, s, s); // 4 X Y^2
    const u = F.sub(X, zz, F.element()),
        m = F.add(X, zz, F.element());
    F.mul(u, m, m);
    F.add(m, F.add(m, m, u), m); // 3 (X - Z^2)(X + Z^2)
    const x3 = F.mul(m, m, F.element());
    F.sub(x3, s, x3);
    F.sub(x3, s, x3);
    const y3 = F.sub(s, x3, F.element());
    F.mul(m, y3, y3);
    F.mul(yy, yy, yy);
    F.add(yy, yy, yy);
    F.add(yy, yy, yy);
    F.add(yy, yy, yy); // 8 Y^4
    F.sub(y3, yy, y3);
    const z3 = F.mul(Y, Z, F.element());
    F.add(z3, z3, z3);
    return [x3, y3, z3];
}
function pointAdd(c, P, Q) {
    const F = c.F;
    if (limbsIsZero(P[2])) return Q;
    if (limbsIsZero(Q[2])) return P;
    const z1z1 = F.mul(P[2], P[2], F.element()),
        z2z2 = F.mul(Q[2], Q[2], F.element());
    const u1 = F.mul(P[0], z2z2, F.element()),
        u2 = F.mul(Q[0], z1z1, F.element());
    const s1 = F.mul(F.mul(P[1], Q[2], F.element()), z2z2, F.element()),
        s2 = F.mul(F.mul(Q[1], P[2], F.element()), z1z1, F.element());
    if (limbsCompare(u1, u2, F.n) === 0)
        return limbsCompare(s1, s2, F.n) === 0
            ? pointDouble(c, P)
            : infinity(c);
    const h = F.sub(u2, u1, F.element()),
        r = F.sub(s2, s1, F.element());
    const hh = F.mul(h, h, F.element()),
        hhh = F.mul(h, hh, F.element()),
        v = F.mul(u1, hh, F.element());
    const x3 = F.mul(r, r, F.element());
    F.sub(x3, hhh, x3);
    F.sub(x3, v, x3);
    F.sub(x3, v, x3);
    const y3 = F.sub(v, x3, F.element());
    F.mul(r, y3, y3);
    F.sub(y3, F.mul(s1, hhh, hhh), y3);
    const z3 = F.mul(P[2], Q[2], F.element());
    F.mul(z3, h, z3);
    return [x3, y3, z3];
}
/** Affine [x, y] in normal (not Montgomery) form, or null for infinity. */
export function pointAffine(c, P) {
    const F = c.F;
    if (limbsIsZero(P[2])) return null;
    const zi = F.invert(P[2]),
        zi2 = F.mul(zi, zi, F.element());
    const x = F.mul(P[0], zi2, F.element()),
        y = F.mul(P[1], F.mul(zi2, zi, zi), F.element());
    return [F.fromMont(x), F.fromMont(y)];
}
/** k * P for big-endian scalar bytes (Montgomery ladder). */
export function pointMultiply(c, k, P) {
    let r0 = infinity(c),
        r1 = P;
    for (let i = k.length * 8 - 1; i >= 0; i--) {
        if (bitOf(k, i)) {
            r0 = pointAdd(c, r0, r1);
            r1 = pointDouble(c, r1);
        } else {
            r1 = pointAdd(c, r0, r1);
            r0 = pointDouble(c, r0);
        }
    }
    return r0;
}
/** u1 * G + u2 * Q (Shamir's trick, for public inputs only). */
export function pointMultiplyTwo(c, u1, u2, Q) {
    const GQ = pointAdd(c, c.g, Q);
    let r = infinity(c);
    for (let i = Math.max(u1.length, u2.length) * 8 - 1; i >= 0; i--) {
        r = pointDouble(c, r);
        const a = bitOf(u1, i),
            b = bitOf(u2, i);
        if (a && b) r = pointAdd(c, r, GQ);
        else if (a) r = pointAdd(c, r, c.g);
        else if (b) r = pointAdd(c, r, Q);
    }
    return r;
}
