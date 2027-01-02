import test from "node:test";
import assert from "node:assert/strict";
import { verifyPackages } from "./packages.mjs";

const json = (obj) => JSON.stringify(obj, null, 4) + "\n";
function manifests(version, dependency = "1.0.0") {
    const pkg = {
        name: "nona",
        version,
        dependencies: { example: dependency },
    };
    return {
        "package.json": json(pkg),
        "package-lock.json": json({
            name: "nona",
            version,
            packages: {
                "": pkg,
                "node_modules/example": {
                    version: dependency,
                    integrity: "pinned",
                },
            },
        }),
    };
}
const base = manifests("0.38.0"),
    driver = manifests("0.39.0");
test("driver release changes preserve both raw package digests", () => {
    const { files, measured } = verifyPackages(driver, base, base);
    assert.deepEqual(measured, verifyPackages(base, base, base).files);
    for (const name of Object.keys(files))
        assert.notEqual(files[name], measured[name]);
});
test("reject compiler drift, inconsistent roots, and changed dependencies", () => {
    assert.throws(() => verifyPackages(driver, base, driver));
    assert.throws(() =>
        verifyPackages(manifests("0.39.0", "2.0.0"), base, base),
    );
    for (const lock of [
        base["package-lock.json"],
        driver["package-lock.json"].replace("pinned", "changed"),
        driver["package-lock.json"].replace("1.0.0", "2.0.0"),
    ]) {
        assert.throws(() =>
            verifyPackages(
                { ...driver, "package-lock.json": lock },
                base,
                base,
            ),
        );
    }
});
