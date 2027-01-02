import type { JsonTemplateIR, Operation } from "../../ir/model.js";
import type { NamedFragment } from "../machine/model.js";
import { emitNewObject } from "./literals.js";
import type { SiteFrame } from "./method-sites.js";

const tableName = (index: number) => "json.template." + index;

export function emitJsonTables(
    templates: readonly JsonTemplateIR[],
    fragments: NamedFragment[],
    literal: (value: string) => string,
): void {
    for (const [i, template] of templates.entries()) {
        // Null-terminated table of immutable UTF-16 string records.
        fragments.push({
            name: tableName(i),
            section: ".rdata",
            alignment: 8,
            bytes: new Uint8Array(8 * (template.fragments.length + 1)),
            symbols: {},
            fixups: template.fragments.map((text, i) => ({
                offset: i * 8,
                kind: "va64",
                target: literal(text),
                addend: 0,
            })),
        });
    }
}

export function emitJsonSite(
    frame: SiteFrame,
    op: Extract<Operation, { kind: "invoke" }>,
    literalSites: ReadonlyMap<number, string>,
): void {
    const { a, value, payload, pointer, pushCold, callSite } = frame;
    // Both operands were captured before the initializers.
    // On any miss the ordinary descriptor uses those same
    // Values, including the original tail-call convention.
    a.countEvent("jsonTemplate.attempt");
    const general = a.unique("jsonGeneric"),
        done = a.unique("jsonDone"),
        object = op.arguments[0]!;
    for (const [n, symbol] of [
        [op.receiver!, "rt.JSON"],
        [op.callee, "rt.JSON.stringify.fn"],
    ] as const) {
        a.load("rax", value(n));
        a.cmp("rax", 5);
        a.jcc("ne", general);
        a.load("rax", payload(n));
        a.lea("r10", { rip: symbol });
        a.cmp("rax", "r10");
        a.jcc("ne", general);
    }
    pointer("rcx", op.dest);
    const site = literalSites.get(object)!;
    if (op.jsonMaterialize) {
        // The source slots stay on the invoke stack map across the helper.
        // Pack their Values in template order in the outgoing argument area.
        op.jsonMaterialize.literal!.values.forEach((n, i) =>
            frame.copy(frame.stack(frame.argsBase + 16 * i), value(n)),
        );
        a.lea("rdx", frame.stack(frame.argsBase));
        a.mov("r9", -1);
    } else {
        pointer("rdx", object);
        a.load("r9", { rip: site });
    }
    a.lea("r8", { rip: tableName(op.jsonTemplate!) });
    a.call("rt.jsonTemplate");
    a.test("rax", "rax");
    a.jcc("e", general);
    a.countEvent("jsonTemplate.hit");
    pushCold(() => {
        a.label(general);
        a.countEvent("jsonTemplate.fallback");
        if (op.jsonMaterialize) {
            a.countEvent("jsonTemplate.materialize");
            emitNewObject(frame, op.jsonMaterialize, site);
        }
        callSite(op);
        a.jmp(done);
    });
    a.label(done);
}
