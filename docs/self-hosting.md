# Native compiler bootstrap

Native compiler build and distribution for [#143](https://github.com/40oleg/nona/issues/143).

`scripts/bootstrap-selfhost.mjs` uses the development Node.js compiler to
compile the compiler's emitted JavaScript into a native stage 1 image. It
prepares a source tree next to the image so stage 1 can compile that same tree
into stage 2. RegExp validation is compiled directly from Nona's own engine;
the native source tree's lexer does not import `node:vm` or evaluate source.
No Node.js source, third-party polyfill or JavaScript interpreter is bundled.

```sh
npm run build
node scripts/bootstrap-selfhost.mjs linux-x64 work/selfhost/stage1
node scripts/verify-selfhost.mjs linux-x64 work/selfhost/stage1
```

Stage 1 has built a byte-identical stage 2 on Windows x64 and Linux x64 in
[native CI](https://github.com/40oleg/nona/actions/runs/37493485834), with Node
absent from the child compiler's PATH. Both stages compiled and executed
arithmetic, Path-module and Unicode RegExp regressions matching bootstrap images.

Windows uses `win32-x64` and `stage1.exe`. Generated Windows executables are
verified in native CI; local verification refuses to execute them.

The development verifier launches native children with an empty `PATH`, checks
representative programs against bootstrap images, asks stage 1 to build stage 2,
compares the two compiler images, and repeats the program regressions with stage 2. Its use of Node.js for bootstrap, comparison and orchestration does not imply
a native compiler runtime dependency.

The initial driver accepts `<input> <output> <target>`. It is a bootstrap probe.
Passing `--cli` to the bootstrap and verifier instead builds the original CLI,
with private original SHA-256/UUID/file-URL adapters and an embedded fingerprint
of the prepared compiler sources. This builds the standalone distribution CLI.
The verifier checks help, version, warm cache, executable permissions and
overwrite refusal for every consumed source, JSON module, package metadata
and explicit resource file, including hard-link and symbolic-link aliases.
Refusal checks compare SHA-256 hashes of the original files and previous
executable and check that no temporary output remains. Resources are compiled
with an explicit Windows target on every host without running the PE output.
These checks accompany stage 2. Additional jobs execute the complete native CLI on Windows/Linux ARM64,
both macOS CPUs and both BSD guests. BSD smoke checks run without Node installed,
including module/RegExp output, transitive dependency overwrite refusal through
direct paths, hard links and symbolic links, temporary output cleanup and warm
cache image identity. Distribution artifacts are published only after the
corresponding host validation succeeds.

The Node and native CLIs check the entry and any package inputs already
read before compiling. After lowering, option, FFI and resource validation,
the CLI can refuse an output before generating the main program. It uses
the entry check's canonical output path and link count to spot likely
conflicts with newly discovered inputs without another filesystem scan for
ordinary outputs. It confirms candidates with the full path and file identity
check in read order. Input, option and resource errors take precedence,
as do target restrictions on private host globals. An early refusal skips
diagnostics produced only during code generation or linking. Builds
requesting assembly or link reports still generate and print them before
the write check.

The hint cannot authorize a write. An output that appears later or an alias
visible only after resolving an input path can escape the early check.
Every write still checks all successful reads before creating the temporary
file and again immediately before renaming it. The
[CLI regression tests](../tests/cli-preflight.test.ts) inject a failure at
codegen entry and exercise identity changes at both write boundaries.

The verifier appends paired `start` and `finish` records to `invocations.jsonl`
beside the stage 1 image and also prints them during `--platform-smoke`.
Each pair shares an ID. A start without a finish identifies the last child
invocation for which the verifier recorded no result. It does not establish
why the job stopped.

Successful native CLI jobs package `nona-<target>` artifacts containing the
executable (`nona.exe` on Windows, `nona` elsewhere), `LICENSE`, `VERSION`,
`README.txt` and `THIRD_PARTY_NOTICES.md`. The verifier relocates the
executable and hides the prepared compiler source directory before compiling
a module with disk caching enabled and an empty PATH. Compiler cache home
lookup uses the native account profile when HOME/USERPROFILE is absent.
Node.js remains a development bootstrap and test oracle; it is not included
in these native distribution artifacts.

Releases are built by `.github/workflows/release.yml`. Pushing a `v<version>`
tag runs the self-hosting workflow, then `scripts/release-archives.mjs` checks
that the tag, `package.json` and the `VERSION` of all eight `nona-<target>`
packages agree and archives each package (`nona-<version>-<target>.tar.gz`, `.zip`
for Windows) with a `SHA256SUMS` file. Each archive has one top-level
`nona-<version>-<target>` directory containing the same five files listed above.
After assembly, `scripts/verify-release-archives.mjs` extracts the real ZIP and
tar.gz archives and checks their layout, checksums, versions, required files and
exact `LICENSE` and `THIRD_PARTY_NOTICES.md` bytes against the repository:

```sh
node scripts/release-archives.mjs --artifacts work/artifacts --out work/release --notes work/release-notes.md
node scripts/verify-release-archives.mjs --archives work/release
```

For a tagged release, assembly also receives `--tag v<version>`. After archive
verification succeeds, `gh release create` publishes the archives with the
version's CHANGELOG section as notes. A manual run of the hosted release
workflow is a dry run: it retains the real archives and release notes in the
`release-archives` artifact without publishing a release.

When distributing a program generated by Nona, carry `LICENSE` and
`THIRD_PARTY_NOTICES.md` from the compiler archive alongside the executable.
The shared runtime includes the nondecimal formatter and cube-root support
described in the [notices](../THIRD_PARTY_NOTICES.md), as well as generated Unicode
data imported by RegExp and Intl support. ARM64 output also uses the software
logarithm and exponential helpers.
