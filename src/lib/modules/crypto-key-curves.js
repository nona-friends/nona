// Public key derivation and validation from @noble/curves 1.6.0.
// Copyright (c) 2022 Paul Miller (MIT). See THIRD_PARTY_NOTICES.md for
// source files, review scope and adaptations. This port is variable time.
import {
    compareKeyBytes,
    fillKeyBytes,
    keyBufferFrom,
    keyInteger,
    reverseKeyBytes,
} from "nona:internal/crypto-key-bytes";
import {
    MontgomeryField,
    bitOf,
    limbsCompare,
    limbsIsZero,
    nistParameters,
} from "nona:internal/crypto-field";

// Adapt the subset of abstract/modular.Field used by the point operations
// to the same portable limb arithmetic as TLS. Each operation returns a
// fresh element. No field or multiplication table outlives an operation.
function field(prime) {
    const F = new MontgomeryField(keyBufferFrom(prime, "hex"));
    function fromBytes(bytes) {
        const value = F.fromBytes(bytes);
        if (value === null) throw new Error("Invalid field element");
        return F.toMont(value);
    }
    return {
        ONE: F.one,
        ZERO: F.element(),
        fromBytes,
        fromHex: (hex) => fromBytes(keyBufferFrom(hex, "hex")),
        toBytes: (x) => F.toBytes(F.fromMont(x)),
        eql: (x, y) => limbsCompare(x, y, F.n) === 0,
        add: (x, y) => F.add(x, y, F.element()),
        sub: (x, y) => F.sub(x, y, F.element()),
        neg: (x) => F.sub(F.element(), x, F.element()),
        mul: (x, y) => F.mul(x, y, F.element()),
        sqr: (x) => F.mul(x, x, F.element()),
        inv: (x) => F.invert(x),
        pow: (x, exponent) => F.pow(x, exponent),
    };
}

// abstract/curve.wNAF, specialized to W=1. Stream the precomputeWindow
// doublings, including the extra window, instead of caching a table.
function multiplyBase(Fp, base, zero, bits, n) {
    // Read NIST scalars directly from their erasable bytes. Ed25519 seed
    // expansion already supplies a reduced BigInt.
    const bigint = typeof n === "bigint";
    let p = zero,
        f = base,
        point = base;
    for (let window = 0; window < bits + 1; window++) {
        const set = bigint ? (n & 1n) !== 0n : bitOf(n, window);
        if (bigint) n >>= 1n;
        const neg = point.negate();
        if (!set) f = f.add(window % 2 !== 0 ? neg : point);
        else p = p.add(point);
        point = point.double();
    }
    // normalizeZ with abstract/modular.FpInvertBatch for [p, f]. Both
    // point representations use affine x=X/Z and y=Y/Z.
    if (limbsIsZero(p.z)) throw new Error("Invalid public point");
    const fz = limbsIsZero(f.z) ? Fp.ONE : f.z;
    const inv = Fp.inv(Fp.mul(p.z, fz));
    const iz = Fp.mul(inv, fz);
    if (!Fp.eql(Fp.mul(p.z, iz), Fp.ONE)) throw new Error("Invalid inverse");
    return { x: Fp.mul(p.x, iz), y: Fp.mul(p.y, iz) };
}

// Key imports, key generation and ECDSA nonces all use fixed-width scalars.
export function validEcScalar(bytes, order) {
    return (
        bytes.length === order.length &&
        !limbsIsZero(bytes) &&
        compareKeyBytes(bytes, order) < 0
    );
}

// abstract/weierstrass.weierstrassPoints, P-256 and P-384 (cofactor 1).
function nist(name) {
    const params = nistParameters(name);
    const Fp = field(params.p);
    const a = Fp.neg(Fp.fromHex("03"));
    const b = Fp.fromHex(params.b);
    const b3 = Fp.mul(b, Fp.fromHex("03"));
    class Point {
        constructor(x, y, z) {
            this.x = x;
            this.y = y;
            this.z = z;
        }
        negate() {
            return new Point(this.x, Fp.neg(this.y), this.z);
        }
        // Renes-Costello-Batina exception-free doubling formula.
        // https://eprint.iacr.org/2015/1060, algorithm 3
        // Cost: 8M + 3S + 3*a + 2*b3 + 15add.
        double() {
            const { x: X1, y: Y1, z: Z1 } = this;
            let X3 = Fp.ZERO,
                Y3 = Fp.ZERO,
                Z3 = Fp.ZERO;
            let t0 = Fp.mul(X1, X1); // step 1
            let t1 = Fp.mul(Y1, Y1);
            let t2 = Fp.mul(Z1, Z1);
            let t3 = Fp.mul(X1, Y1);
            t3 = Fp.add(t3, t3); // step 5
            Z3 = Fp.mul(X1, Z1);
            Z3 = Fp.add(Z3, Z3);
            X3 = Fp.mul(a, Z3);
            Y3 = Fp.mul(b3, t2);
            Y3 = Fp.add(X3, Y3); // step 10
            X3 = Fp.sub(t1, Y3);
            Y3 = Fp.add(t1, Y3);
            Y3 = Fp.mul(X3, Y3);
            X3 = Fp.mul(t3, X3);
            Z3 = Fp.mul(b3, Z3); // step 15
            t2 = Fp.mul(a, t2);
            t3 = Fp.sub(t0, t2);
            t3 = Fp.mul(a, t3);
            t3 = Fp.add(t3, Z3);
            Z3 = Fp.add(t0, t0); // step 20
            t0 = Fp.add(Z3, t0);
            t0 = Fp.add(t0, t2);
            t0 = Fp.mul(t0, t3);
            Y3 = Fp.add(Y3, t0);
            t2 = Fp.mul(Y1, Z1); // step 25
            t2 = Fp.add(t2, t2);
            t0 = Fp.mul(t2, t3);
            X3 = Fp.sub(X3, t0);
            Z3 = Fp.mul(t2, t1);
            Z3 = Fp.add(Z3, Z3); // step 30
            Z3 = Fp.add(Z3, Z3);
            return new Point(X3, Y3, Z3);
        }

        // Renes-Costello-Batina exception-free addition formula.
        // https://eprint.iacr.org/2015/1060, algorithm 1
        // Cost: 12M + 0S + 3*a + 3*b3 + 23add.
        add(other) {
            const { x: X1, y: Y1, z: Z1 } = this;
            const { x: X2, y: Y2, z: Z2 } = other;
            let X3 = Fp.ZERO,
                Y3 = Fp.ZERO,
                Z3 = Fp.ZERO;
            let t0 = Fp.mul(X1, X2); // step 1
            let t1 = Fp.mul(Y1, Y2);
            let t2 = Fp.mul(Z1, Z2);
            let t3 = Fp.add(X1, Y1);
            let t4 = Fp.add(X2, Y2); // step 5
            t3 = Fp.mul(t3, t4);
            t4 = Fp.add(t0, t1);
            t3 = Fp.sub(t3, t4);
            t4 = Fp.add(X1, Z1);
            let t5 = Fp.add(X2, Z2); // step 10
            t4 = Fp.mul(t4, t5);
            t5 = Fp.add(t0, t2);
            t4 = Fp.sub(t4, t5);
            t5 = Fp.add(Y1, Z1);
            X3 = Fp.add(Y2, Z2); // step 15
            t5 = Fp.mul(t5, X3);
            X3 = Fp.add(t1, t2);
            t5 = Fp.sub(t5, X3);
            Z3 = Fp.mul(a, t4);
            X3 = Fp.mul(b3, t2); // step 20
            Z3 = Fp.add(X3, Z3);
            X3 = Fp.sub(t1, Z3);
            Z3 = Fp.add(t1, Z3);
            Y3 = Fp.mul(X3, Z3);
            t1 = Fp.add(t0, t0); // step 25
            t1 = Fp.add(t1, t0);
            t2 = Fp.mul(a, t2);
            t4 = Fp.mul(b3, t4);
            t1 = Fp.add(t1, t2);
            t2 = Fp.sub(t0, t2); // step 30
            t2 = Fp.mul(a, t2);
            t4 = Fp.add(t4, t2);
            t0 = Fp.mul(t1, t4);
            Y3 = Fp.add(Y3, t0);
            t0 = Fp.mul(t5, t4); // step 35
            X3 = Fp.mul(t3, X3);
            X3 = Fp.sub(X3, t0);
            t0 = Fp.mul(t3, t1);
            Z3 = Fp.mul(t5, Z3);
            Z3 = Fp.add(Z3, t0); // step 40
            return new Point(X3, Y3, Z3);
        }
    }
    function valid(x, y) {
        const x2 = Fp.sqr(x);
        const x3 = Fp.mul(x2, x);
        const right = Fp.add(Fp.add(x3, Fp.mul(x, a)), b);
        return Fp.eql(Fp.sqr(y), right);
    }
    function derive(bytes) {
        if (!validEcScalar(bytes, keyBufferFrom(params.n, "hex")))
            throw new Error("Invalid EC scalar");
        const base = new Point(
            Fp.fromHex(params.gx),
            Fp.fromHex(params.gy),
            Fp.ONE,
        );
        const zero = new Point(Fp.ZERO, Fp.ONE, Fp.ZERO);
        const { x, y } = multiplyBase(
            Fp,
            base,
            zero,
            params.n.length * 4,
            bytes,
        );
        if (!valid(x, y)) throw new Error("Invalid EC point");
        return { x: Fp.toBytes(x), y: Fp.toBytes(y) };
    }
    return {
        derive,
        valid: (x, y) => valid(Fp.fromBytes(x), Fp.fromBytes(y)),
    };
}

// ed25519.ed25519Defaults and abstract/edwards.twistedEdwards. Use the
// general addition formula throughout, including on untrusted public points.
function ed25519() {
    const Fp = field(
        "7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffed",
    );
    const d = Fp.fromHex(
        "52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3",
    );
    const order =
        0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
    class Point {
        constructor(x, y, z, t) {
            this.x = x;
            this.y = y;
            this.z = z;
            this.t = t;
        }
        is0() {
            return limbsIsZero(this.x) && Fp.eql(this.y, this.z);
        }
        negate() {
            return new Point(Fp.neg(this.x), this.y, this.z, Fp.neg(this.t));
        }
        double() {
            const A = Fp.sqr(this.x);
            const B = Fp.sqr(this.y);
            const z2 = Fp.sqr(this.z);
            const C = Fp.add(z2, z2);
            const D = Fp.neg(A);
            const x1y1 = Fp.add(this.x, this.y);
            const E = Fp.sub(Fp.sub(Fp.sqr(x1y1), A), B);
            const G = Fp.add(D, B);
            const F = Fp.sub(G, C);
            const H = Fp.sub(D, B);
            return new Point(
                Fp.mul(E, F),
                Fp.mul(G, H),
                Fp.mul(F, G),
                Fp.mul(E, H),
            );
        }
        add(other) {
            const A = Fp.mul(this.x, other.x);
            const B = Fp.mul(this.y, other.y);
            const C = Fp.mul(Fp.mul(this.t, d), other.t);
            const D = Fp.mul(this.z, other.z);
            const sum = Fp.mul(
                Fp.add(this.x, this.y),
                Fp.add(other.x, other.y),
            );
            const E = Fp.sub(Fp.sub(sum, A), B);
            const F = Fp.sub(D, C);
            const G = Fp.add(D, C);
            const H = Fp.add(B, A);
            return new Point(
                Fp.mul(E, F),
                Fp.mul(G, H),
                Fp.mul(F, G),
                Fp.mul(E, H),
            );
        }
    }
    const zero = new Point(Fp.ZERO, Fp.ONE, Fp.ONE, Fp.ZERO);
    function fromAffine(x, y) {
        return new Point(x, y, Fp.ONE, Fp.mul(x, y));
    }
    // ed25519.uvRatio using the field's exponentiation for (p - 5) / 8.
    function uvRatio(u, v) {
        const v3 = Fp.mul(Fp.sqr(v), v);
        const v7 = Fp.mul(Fp.sqr(v3), v);
        const pow = Fp.pow(
            Fp.mul(u, v7),
            keyBufferFrom(
                "0ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd",
                "hex",
            ),
        );
        let x = Fp.mul(Fp.mul(u, v3), pow);
        const vx2 = Fp.mul(v, Fp.sqr(x));
        if (Fp.eql(vx2, Fp.neg(u))) {
            const sqrtM1 = Fp.fromHex(
                "2b8324804fc1df0b2b4d00993dfbd7a72f431806ad2fe478c4ee1b274a0ea0b0",
            );
            x = Fp.mul(x, sqrtM1);
        } else if (!Fp.eql(vx2, u)) throw new Error("Invalid Ed25519 point");
        return x;
    }
    // Point.fromHex with ZIP215 disabled. Exclude the identity and require
    // isTorsionFree, using unsafeLadder only with the public group order.
    function valid(bytes) {
        const normed = reverseKeyBytes(new Uint8Array(bytes));
        const sign = normed[0] >> 7;
        normed[0] &= 127;
        const y = Fp.fromBytes(normed);
        const y2 = Fp.sqr(y);
        let x = uvRatio(Fp.sub(y2, Fp.ONE), Fp.add(Fp.mul(d, y2), Fp.ONE));
        if (limbsIsZero(x) && sign) return false;
        if ((Fp.toBytes(x)[31] & 1) !== sign) x = Fp.neg(x);
        let point = fromAffine(x, y);
        if (point.is0()) return false;
        let p = zero;
        for (let n = order; n > 0n; n >>= 1n) {
            if ((n & 1n) !== 0n) p = p.add(point);
            point = point.double();
        }
        return p.is0();
    }
    // getExtendedPublicKey, adjustScalarBytes and Point.toRawBytes. The
    // caller supplies the existing private SHA-512 function from node:crypto.
    function derive(seed, sha512) {
        const digest = sha512(seed);
        let scalar;
        try {
            const head = new Uint8Array(digest.buffer, digest.byteOffset, 32);
            head[0] &= 248;
            head[31] &= 127;
            head[31] |= 64;
            scalar = keyInteger(reverseKeyBytes(head)) % order;
        } finally {
            fillKeyBytes(digest, 0);
        }
        if (scalar === 0n) throw new Error("Invalid Ed25519 scalar");
        const base = fromAffine(
            Fp.fromHex(
                "216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51a",
            ),
            Fp.fromHex(
                "6666666666666666666666666666666666666666666666666666666666666658",
            ),
        );
        const { x, y } = multiplyBase(Fp, base, zero, 256, scalar);
        const bytes = reverseKeyBytes(Fp.toBytes(y));
        bytes[31] |= (Fp.toBytes(x)[31] & 1) << 7;
        return bytes;
    }
    return { valid, derive };
}

export function ecPublicKey(name, scalar) {
    return nist(name).derive(scalar);
}
export function validEcPoint(name, x, y) {
    return nist(name).valid(x, y);
}
export function ed25519PublicKey(seed, sha512) {
    return ed25519().derive(seed, sha512);
}
export function validEd25519Point(bytes) {
    return ed25519().valid(bytes);
}
