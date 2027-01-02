import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { version } from "../scripts/assembler-oracle/llvm.js";

function workflow(name: string) {
    return readFileSync(`.github/workflows/${name}.yml`, "utf8").replaceAll(
        "\r\n",
        "\n",
    );
}

function job(yaml: string, name: string) {
    const body = yaml.split(`\n    ${name}:\n`)[1];
    assert.ok(body, `missing ${name} job`);
    return body.split(/\n    [a-z][\w-]*:/)[0]!;
}

const check = workflow("check");
const oracle = job(check, "assembler-oracle");

test("assembler oracle runs on main and in the admitted PR check", () => {
    const pr = workflow("pr");
    assert.match(pr, /^    pull_request:/m);
    assert.match(
        job(pr, "suites"),
        /needs: quick\s+uses: \.\/\.github\/workflows\/pr-suites\.yml/,
    );
    assert.match(
        job(workflow("pr-suites"), "check"),
        /^        uses: \.\/\.github\/workflows\/check\.yml$/m,
    );
    assert.match(check, /^    push:\n        branches: \[main\]/m);
    assert.match(check, /^    workflow_call:/m);
    assert.match(oracle, /^        runs-on: ubuntu-26\.04$/m);
    assert.match(oracle, /test "\$RUNNER_ENVIRONMENT" = github-hosted/);
    assert.doesNotMatch(oracle, /^        (?:if|needs):/m);
});

test("assembler oracle builds offline checks and uses the exact LLVM package for comparison", () => {
    const packageVersion = oracle.match(/LLVM_PACKAGE_VERSION: "([^"]+)"/)?.[1];
    assert.equal(packageVersion, `1:${version}-20ubuntu8`);
    assert.match(oracle, /node-version: \$\{\{ env\.NODE_VERSION \}\}/);
    assert.match(oracle, /npm ci .*\n +npm run build /);
    assert.match(
        oracle,
        /node --test --test-concurrency=1 dist\/tests\/assembler-oracle-workflow\.test\.js dist\/tests\/assembler-oracle\.test\.js dist\/tests\/assembler-catalog\.test\.js/,
    );
    assert.match(
        oracle,
        /apt-get install .*"llvm-18=\$LLVM_PACKAGE_VERSION" "libllvm18=\$LLVM_PACKAGE_VERSION"/,
    );
    assert.match(oracle, /\/usr\/lib\/llvm-18\/bin\/llvm-mc --version/);
    assert.match(oracle, /echo \/usr\/lib\/llvm-18\/bin >> "\$GITHUB_PATH"/);
    assert.match(
        oracle,
        /test "\$\(command -v llvm-mc\)" = \/usr\/lib\/llvm-18\/bin\/llvm-mc/,
    );
});

test("assembler oracle replays the checked-out revision and uploads failure diagnostics", () => {
    assert.match(oracle, /shell: bash/);
    assert.doesNotMatch(oracle, /continue-on-error|\|\| true/);
    assert.match(
        oracle,
        /git rev-parse HEAD \| tee "\$EVIDENCE_DIR\/revision\.txt"\n +test "\$\(cat "\$EVIDENCE_DIR\/revision\.txt"\)" = "\$GITHUB_SHA"/,
    );
    assert.match(
        oracle,
        /revision=\$\(cat "\$EVIDENCE_DIR\/revision\.txt"\)[\s\S]+?node dist\/scripts\/assembler-oracle\/run\.js --compare --revision "\$revision"[^\n]+ &&\n +mv .* "\$EVIDENCE_DIR\/evidence\.json"\n +\} 2>&1 \| tee "\$EVIDENCE_DIR\/comparison\.log"/,
    );
    assert.match(
        oracle,
        /revision=\$\(cat "\$EVIDENCE_DIR\/revision\.txt"\)\n +\{\n +set -x\n +node scripts\/check-assembler-catalog\.mjs --report --evidence "\$EVIDENCE_DIR\/evidence\.json" --revision "\$revision"[^\n]+ &&\n +mv .* "\$EVIDENCE_DIR\/coverage\.json"/,
    );
    assert.match(oracle, /EVIDENCE_DIR: work\/assembler-oracle-evidence/);
    assert.match(
        oracle,
        /uses: actions\/upload-artifact@v4\s+if: always\(\)\s+with:\s+name: assembler-oracle-\$\{\{ github\.sha \}\}-\$\{\{ github\.run_attempt \}\}\s+path: work\/assembler-oracle-evidence\/\s+if-no-files-found: error/,
    );
});
