import { logText } from "./string-inputs.mjs";
const log = logText(Number(process.env.SCALE) || 1);
if (process.env.VERIFY === "1")
    console.log(
        JSON.stringify({ replaced: log.replaceAll("request ", "req#") }),
    );
else {
    if (globalThis.__stringProfileStart) globalThis.__stringProfileStart();
    const start = performance.now();
    const replaced =
        process.env.PROFILE_CONTROL === "1"
            ? ""
            : log.replaceAll("request ", "req#");
    const elapsed = performance.now() - start;
    if (globalThis.__stringProfileEnd) globalThis.__stringProfileEnd();
    console.log(JSON.stringify({ elapsed, check: replaced.length, calls: 1 }));
}
