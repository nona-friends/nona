import { readProfile, topSites } from "../dist/src/profile-reader.js";

const [file, ...args] = process.argv.slice(2);
const usage =
    "Usage: node scripts/profile-report.mjs profile.bin [--top N] [--build-id SHA256]";
try {
    if (!file || file.startsWith("-")) throw new Error(usage);
    let limit, expected;
    for (let i = 0; i < args.length; i += 2) {
        const value = args[i + 1];
        if (!value) throw new Error(usage);
        if (args[i] === "--top" && limit === undefined) limit = Number(value);
        else if (args[i] === "--build-id" && expected === undefined)
            expected = value;
        else throw new Error(usage);
    }
    const report = topSites(readProfile(file, expected), limit);
    console.log(
        JSON.stringify(
            report,
            (_, v) => (typeof v === "bigint" ? v.toString() : v),
            2,
        ),
    );
    if (!report.complete) {
        console.error(
            "Partial profile. Events were dropped or cache records omitted. Increase the profile capacity.",
        );
        process.exitCode = 2;
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
