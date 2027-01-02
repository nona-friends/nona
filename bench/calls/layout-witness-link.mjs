import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const padding = Number(process.env.NONA_CALL_LAYOUT_PADDING);
assert([0, 16, 32, 48].includes(padding));
const compiler = new URL("../../dist/src/compiler.js", import.meta.url);
const linux = new URL("./backend/linux/index.js", compiler);
const source =
    "import { linkLinux as link } from " +
    JSON.stringify(linux.href) +
    ";\n" +
    "export function linkLinux(program, arch) {\n" +
    "    if (arch !== 'x64') throw Error('Expected x64');\n" +
    "    const fragments = program.fragments.slice();\n" +
    "    const main = fragments.findIndex(f => f.name === 'js.main' && f.section === '.text');\n" +
    "    if (main < 0) throw Error('No x64 main fragment');\n" +
    "    const padding = " +
    padding +
    ";\n" +
    "    if (padding) fragments.splice(main, 0, {\n" +
    "        name: 'diagnostic.callLayoutPadding', section: '.text', alignment: 1,\n" +
    "        bytes: new Uint8Array(padding).fill(0x90), symbols: {}, fixups: [],\n" +
    "    });\n" +
    "    return link({ ...program, fragments }, arch);\n" +
    "}\n";
const replacement =
    "data:text/javascript;base64," + Buffer.from(source).toString("base64");

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (
            context.parentURL === compiler.href &&
            specifier === "./backend/linux/index.js"
        )
            return { url: replacement, shortCircuit: true };
        return nextResolve(specifier, context);
    },
});
