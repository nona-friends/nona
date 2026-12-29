// From the repository root after npm run build:
// node dist/scripts/assembler-oracle/run.js
import assert from "node:assert/strict";
import {
    isArm64Relocation,
    relocateArm64,
} from "../../src/backend/arm64/relocations.js";
import type { CodeFragment } from "../../src/backend/machine/model.js";
import { checkedRel32 } from "../../src/backend/x64/encoder.js";
import { renderListing } from "../../src/backend/x64/listing.js";
import {
    fragments,
    rejections,
    standalone,
    unsupported,
    type Fragment,
    type Rejection,
} from "../../tests/fixtures/assembler-oracle/inventory.js";
import { applyCall, assemble, encode } from "./adapters.js";
import { checkIntel, checkSignature } from "./contracts.js";

function link(f: Fragment, code: CodeFragment): string {
    const data = Buffer.from(code.bytes);
    const pc = f.pc ?? 0;
    for (const { kind, offset, addend, target } of code.fixups) {
        const address = Object.hasOwn(code.symbols, target)
            ? pc + code.symbols[target]!
            : f.external?.[target];
        assert.ok(address !== undefined, "missing address for " + target);
        const place = pc + offset;
        if (kind === "rel32") {
            data.writeInt32LE(
                checkedRel32(address + addend - (place + 4)),
                offset,
            );
        } else {
            assert.ok(isArm64Relocation(kind), "unexpected relocation " + kind);
            const word = relocateArm64(
                kind,
                data.readUInt32LE(offset),
                place,
                address + addend,
            );
            data.writeUInt32LE(word, offset);
        }
    }
    return data.toString("hex");
}

export function checkFragment(f: Fragment): void {
    const symbols: Record<string, number> = {};
    const listing: NonNullable<CodeFragment["listing"]> = [];
    const lines = [f.name + ":"];
    let bytes = "",
        linked = "";
    for (const step of f.steps) {
        const { offset } = step;
        assert.equal(offset, bytes.length / 2, f.name + " offset");
        if ("label" in step) {
            symbols[step.label] = offset;
            listing.push({ offset, text: step.label + ":" });
            lines.push(step.label + ":");
            continue;
        }
        const { call, signature, asm } = step;
        checkSignature(signature, f.target, call[0], f.features);
        assert.ok(asm.trim(), "missing assembly input");
        assert.match(step.bytes, /^(?:[0-9a-f]{2})+$/);
        bytes += step.bytes;
        linked += step.linked ?? step.bytes;
        if (f.target === "x64") {
            const text = step.listing;
            assert.ok(text, "missing listing for " + asm);
            if (typeof signature === "string") checkIntel(signature, asm, text);
            listing.push({ offset, text });
            const hex = step.bytes.match(/../g)!.join(" ");
            lines.push(
                "  " +
                    offset.toString(16).padStart(6, "0") +
                    "  " +
                    hex.padEnd(30) +
                    " " +
                    text,
            );
        }
    }
    assert.ok(bytes.length, "empty fixture " + f.name);

    function emit(listed: boolean) {
        return assemble(
            f.target,
            listed,
            (a) => {
                for (const step of f.steps) {
                    assert.equal(
                        a.offset,
                        step.offset,
                        f.name + " instruction offset",
                    );
                    if ("label" in step) a.label(step.label);
                    else applyCall(a, step.call);
                }
            },
            f.counter,
        );
    }

    const plain = emit(false);
    assert.equal(plain.listing, undefined, f.name + " listing disabled");
    assert.equal(
        Buffer.from(plain.bytes).toString("hex"),
        bytes,
        f.name + " encoded bytes",
    );
    assert.deepEqual(plain.fixups, f.fixups, f.name + " fixups");
    assert.deepEqual(plain.symbols, symbols, f.name + " symbols");
    assert.equal(link(f, plain), linked, f.name + " relocated bytes");
    if (f.target === "x64") {
        const { listing: actual, ...listed } = emit(true);
        assert.deepEqual(
            listed,
            plain,
            f.name + " changed with listing enabled",
        );
        assert.deepEqual(actual, listing, f.name + " listing entries");
        assert.equal(
            renderListing(f.name, listed.bytes, actual),
            lines.join("\n") + "\n",
            f.name + " rendered listing",
        );
    }
}

export function checkRejection(r: Rejection): void {
    checkSignature(r.signature, r.target, r.call[0], null);
    // Only a failure from the selected production call satisfies the fixture.
    // Validation, construction, listing and finish() errors must escape.
    const expected = { message: r.error };
    if (r.target === "encoder") {
        assert.throws(() => encode(r.call), expected);
    } else {
        const result = assemble(r.target, false, (a) => {
            assert.throws(() => applyCall(a, r.call), expected);
        });
        assert.equal(
            result.bytes.length,
            0,
            "rejected call emitted partial instructions",
        );
        assert.deepEqual(result.fixups, []);
    }
}

export function runOffline() {
    for (const f of fragments) checkFragment(f);
    for (const { call, signature, asm, bytes, features } of standalone) {
        checkSignature(signature, "encoder", call[0], features);
        checkIntel(signature, asm);
        assert.equal(Buffer.from(encode(call)).toString("hex"), bytes, asm);
    }
    for (const rejection of rejections) checkRejection(rejection);
    for (const item of unsupported) {
        assert.equal(item.status, "unsupported");
        assert.ok(item.reason.trim());
        checkSignature(item.signature, "unsupported", undefined, item.features);
        checkIntel(item.signature, item.asm);
        assert.match(item.bytes, /^(?:[0-9a-f]{2})+$/);
    }
    return {
        fragments: fragments.map((f) => ({
            name: f.name,
            target: f.target,
            calls: f.steps.filter((s) => "call" in s).length,
        })),
        standalone: standalone.length,
        runtimeRejections: rejections.length,
        unsupported,
    };
}

if (import.meta.main) console.log(JSON.stringify(runOffline(), null, 4));
