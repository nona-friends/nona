// Recover original ZIP bytes before Actions retention expires. Never re-zip them.
import { spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { seal } from "./test262-audit-hosted.mjs";

const repository = "nona-friends/nona";
export function artifactInventory(artifacts, run, attempt) {
    const suffix = `-${run}-${attempt}`;
    const selected = artifacts.filter(
        (row) => row.name.startsWith("test262-") && row.name.endsWith(suffix),
    );
    const expected = [
        "test262-freeze",
        "test262-selection",
        "test262-reconciled",
        ...["shard", "coverage"].flatMap((kind) =>
            ["linux", "win32"].flatMap((platform) =>
                Array.from(
                    { length: 32 },
                    (_, index) => `test262-${kind}-${platform}-${index}`,
                ),
            ),
        ),
    ].map((name) => name + suffix);
    const missing = expected.filter(
        (name) => !selected.some((row) => row.name === name),
    );
    const invalid = selected
        .filter(
            (row) =>
                row.expired ||
                row.size_in_bytes < 1 ||
                !/^sha256:[a-f0-9]{64}$/.test(row.digest ?? "") ||
                selected.filter((other) => other.name === row.name).length !==
                    1,
        )
        .map((row) => row.name);
    return { selected, missing, invalid };
}
async function retrieve(run, attempt, directory) {
    if (!/^\d+$/.test(run ?? "") || !/^\d+$/.test(attempt ?? ""))
        throw Error("Exact run ID and attempt required");
    mkdirSync(directory, { recursive: false }); // Refuse to overwrite earlier retrievals.
    const token =
        process.env.GH_TOKEN ||
        spawnSync("gh", ["auth", "token"], {
            encoding: "utf8",
            windowsHide: true,
        }).stdout?.trim();
    if (!token) throw Error("Authenticated gh or GH_TOKEN required");
    const api = `https://api.github.com/repos/${repository}`;
    const request = async (url) => {
        const response = await fetch(url, {
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
            signal: AbortSignal.timeout(300000),
        });
        if (!response.ok)
            throw Error(`GitHub retrieval HTTP ${response.status}`);
        return response;
    };
    const metadata = await (
        await request(`${api}/actions/runs/${run}/attempts/${attempt}`)
    ).json();
    const artifacts = [];
    for (let page = 1; ; page++) {
        const batch = await (
            await request(
                `${api}/actions/runs/${run}/artifacts?per_page=100&page=${page}`,
            )
        ).json();
        artifacts.push(...batch.artifacts);
        if (batch.artifacts.length < 100) break;
    }
    const inventory = artifactInventory(artifacts, run, attempt);
    const index = {
        schema: 1,
        repository,
        run,
        attempt,
        metadata,
        inventory,
        downloads: [],
        errors: [],
    };
    const save = () =>
        writeFileSync(
            join(directory, "retrieval.json"),
            JSON.stringify(index, null, 2) + "\n",
        );
    save();
    async function download(url, file, expected) {
        const response = await request(url),
            hash = createHash("sha256");
        await pipeline(
            Readable.fromWeb(response.body),
            new Transform({
                transform(chunk, encoding, callback) {
                    hash.update(chunk);
                    callback(null, chunk);
                },
            }),
            createWriteStream(join(directory, file), { flags: "wx" }),
        );
        const actual = hash.digest("hex");
        index.downloads.push({
            file,
            sha256: actual,
            expectedDigest: expected ?? null,
        });
        if (expected && expected !== "sha256:" + actual)
            throw Error(`Artifact digest mismatch: ${file}`);
    }
    for (const artifact of inventory.selected) {
        writeFileSync(
            join(directory, `${artifact.id}.metadata.json`),
            JSON.stringify(artifact, null, 2) + "\n",
        );
        try {
            await download(
                `${api}/actions/artifacts/${artifact.id}/zip`,
                `${artifact.id}.zip`,
                artifact.digest,
            );
        } catch (error) {
            index.errors.push({ artifact: artifact.id, error: String(error) });
        }
        save();
    }
    try {
        await download(
            `${api}/actions/runs/${run}/attempts/${attempt}/logs`,
            "logs.zip",
        );
    } catch (error) {
        index.errors.push({ logs: true, error: String(error) });
    }
    save();
    await seal(directory);
    if (
        inventory.missing.length ||
        inventory.invalid.length ||
        index.errors.length
    )
        throw Error(
            "Incomplete recovery: inspect retained retrieval.json; do not publish conformance totals",
        );
}
if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
    const [run, attempt, directory] = process.argv.slice(2);
    if (!directory)
        throw Error(
            "Usage: node scripts/test262-audit-retrieve.mjs RUN_ID ATTEMPT NEW_DIRECTORY",
        );
    retrieve(run, attempt, resolve(directory)).catch((error) => {
        console.error(String(error));
        process.exitCode = 1;
    });
}
