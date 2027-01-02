# Command line

## Synopsis

```text
Nona 0.39.0 — JavaScript subset to native executables
Usage: nona build <input.js|package directory> -o <output> [--target win32-x64|linux-x64|linux-arm64|win32-arm64|darwin-x64|darwin-arm64|freebsd-x64|openbsd-x64] [--module]
       [--conditions name]... [--full-runtime] [--link part,...] [--print-link]
       [--cache-stats] [--cache-cleanup]
       [--call-stats] [--coverage dir] [--gc-profile path] [--print-asm]
       [--subsystem console|windows] [--icon app.ico] [--manifest app.manifest]
       [--version-info version.json]
       (.mjs inputs are compiled as modules)
       nona --help | --version
```

The released `nona` executable takes these arguments. From a clone of the repository run `node dist/cli.js …`; after `npm link` the same command is available as `nona`.

## Options

| Option               | Value                                           | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o`                 | path                                            | Output file. Required unless `--print-asm` or `--print-link` is given. Missing directories are created.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `--target`           | [Native platforms](/reference/native-platforms) | PE32+, ELF64 or Mach-O64; default: host OS and CPU.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--gc-profile`       | path                                            | Native GC events; [format and reporter](/reference/cli#gc-profiling) (English).                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `--module`           | —                                               | Compile the input as an ES module. Inputs ending in `.mjs` are modules automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `--conditions`, `-C` | name                                            | Add a package.json `exports`/`imports` condition, tried before Nona's own (`nona`, `node`, `import` or `require`, `default`); `--conditions=name` works too. May be repeated. See [npm packages](/reference/npm#resolution).                                                                                                                                                                                                                                                                                               |
| `--full-runtime`     | —                                               | Link the whole runtime. By default the RegExp engine, its Unicode property tables and the Unicode normalization tables are linked only when the program can reach them; see [Linked runtime parts](/guide/compatibility#linked-runtime-parts).                                                                                                                                                                                                                                                                             |
| `--link`             | parts, comma-separated                          | Also link these optional parts (for example `--link proxy,regexp`), for a program that reaches them only through names built at run time. Cheaper than `--full-runtime`; `--print-link` lists the part names.                                                                                                                                                                                                                                                                                                              |
| `--print-link`       | —                                               | Print the linked optional runtime parts and why each was linked (the name in the source that selected it, `--link`, or the part that needs it). `-o` may then be omitted.                                                                                                                                                                                                                                                                                                                                                  |
| `--call-stats`       | —                                               | Count every call the program and its runtime make, by target, and print the counts to stderr when the program ends or fails, most frequent first (`count  target` per line). Calls to function declarations known at compile time are counted under their code label (`js.fn.N`); other JavaScript calls go through `rt.invoke` and are counted there. The executable is larger and slower; use it to find the runtime functions a program spends its calls in. `process.exit()` skips the report.                         |
| `--coverage`         | directory                                       | Count the calls of every function of the program and, when it ends or a runtime error ends it, write them to `<directory>/coverage-<pid>-<n>-0.json` in the format `NODE_V8_COVERAGE` produces, so `c8 report --temp-directory <directory>` turns them into a report. Coverage is per function (like V8's best-effort mode): each function's source range with its call count. The directory must exist. Method names may be empty, and code from compile-time `eval` strings is reported with offsets into those strings. |
| `--print-asm`        | —                                               | Print the x86-64 assembly generated for the program's own functions (not the runtime or its preludes) to stdout: each function's label, then one line per instruction with its offset in the function, its encoded bytes and its Intel-syntax text, and the function's internal labels on their own lines. Call and jump targets are symbol names; their displacements show as zero bytes until the executable is linked. Without `-o` nothing else is written. x86-64 targets only.                                       |
| `--subsystem`        | `console` (default), `windows`                  | Windows GUI program without a console window. `win32-x64` only. A GUI program without `--manifest` gets a default manifest.                                                                                                                                                                                                                                                                                                                                                                                                |
| `--icon`             | `.ico` file                                     | Embed every image of the icon file. `win32-x64` only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `--manifest`         | XML file                                        | Embed an application manifest. It must be valid: Windows refuses to start a program with a malformed manifest. `win32-x64` only.                                                                                                                                                                                                                                                                                                                                                                                           |
| `--version-info`     | JSON file                                       | Embed version information (`FileVersion`, `ProductVersion`, `ProductName`, `FileDescription`, `CompanyName`, `LegalCopyright`, `OriginalFilename`, `InternalName`, `Comments`). `win32-x64` only.                                                                                                                                                                                                                                                                                                                          |
| `--help`             | —                                               | Print the synopsis.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--version`          | —                                               | Print the compiler version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Each option except `--conditions` may appear once. See [Windows executables](/reference/windows-executables) for the resource formats.

## Input and output

- The input is one UTF-8 source file. A module input pulls in the modules it imports and a CommonJS input the modules it requires, including npm packages from `node_modules` ([npm packages](/reference/npm)); built-in `nona:*` and `node:*` modules are part of the compiler.
- The input may be a package directory: Nona builds the file its `package.json` `"bin"` names (the only command, or the one named after the package), otherwise its `"main"` or `index.js`.
- The output is written to a temporary file next to it and renamed into place, so a failed build never leaves a half-written executable and keeps the previous one.
- The compiler refuses to replace any file successfully read for compilation or package resolution: the entry, imported or required sources, JSON modules, `package.json` files and explicit `--icon`, `--manifest` or `--version-info` files. This includes package metadata read during resolution even when its contents do not affect the selected file. Canonical paths and file identity protect symbolic links, aliases through parent directories and hard links. A refused build preserves the existing files and removes temporary output.
- Linux, BSD and Darwin outputs get mode `0755`.

## Runtime cache

The compiled runtime and preludes are the same for every program that links the same parts, and generating them is most of a build. The command line keeps them in a cache directory, so later builds are about three times faster (a Linux hello world: 1.1 s, then 0.33 s). The output is identical with or without the cache. Entries belong to one compiler build and are ignored after an update.

| Variable         | Effect                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONA_CACHE_DIR` | Cache directory. Default: `%LOCALAPPDATA%\nona\cache` on Windows, `~/Library/Caches/nona` on macOS, `$XDG_CACHE_HOME/nona` or `~/.cache/nona` elsewhere. |
| `NONA_CACHE=0`   | Do not read or write the cache.                                                                                                                          |

## Diagnostics and exit codes

The exit status is `0` on success and `1` on any error. Source errors are printed as:

```text
<file>:<line>:<column> <CODE>: <message>
```

| Code                | Meaning                                                                                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_LEX`, `E_SYNTAX` | The source cannot be tokenized or parsed, or uses unsupported syntax.                                                                                                                                      |
| `E_BIND`            | An early error found while resolving names (duplicate declarations, invalid assignment targets, …).                                                                                                        |
| `E_MODULE`          | A module cannot be resolved, read or linked, or exports conflict.                                                                                                                                          |
| `E_FFI_STATIC`      | A `define()` call from `nona:ffi` is not three string literals or has an invalid signature.                                                                                                                |
| `E_FFI_TARGET`      | A DLL declaration for a non-Windows target, or a syscall declaration for Windows.                                                                                                                          |
| `E_RESOURCE`        | An invalid icon or version information, or resources requested for a target other than `win32-x64`.                                                                                                        |
| `E_TARGET`          | An unsupported target or subsystem.                                                                                                                                                                        |
| `E_OPTION`          | An invalid compile option, such as an unknown part name in `--link`.                                                                                                                                       |
| `E_HOST_MODULE`     | A built-in module (such as `node:fs`) is not available for the target.                                                                                                                                     |
| `E_INTERNAL`        | A compiler bug, not an error in the program: an internal check failed in the phase the message names (`parse`, `bind`, `lower`, `codegen`, `link`, …). Please report it with the program that triggers it. |

Argument errors are printed as `nona: <message>`, for example `Unknown option: --foo`, `Duplicate option: -o`, `Missing value for --target`, `Output is required (-o <output>)`, `Unsupported target: arm64`, `Unsupported subsystem: native` or `--subsystem requires --target win32-x64`.

## Examples

::: code-group

```sh [Console program]
nona build app.js -o build/app.exe
```

```sh [GUI program with resources]
nona build app.mjs -o build/app.exe --subsystem windows --icon app.ico --version-info version.json
```

```sh [Linux]
nona build app.js -o build/app --target linux-x64
```

:::

## The native compiler

Every [release](https://github.com/40oleg/nona/releases/latest) ships `nona` as a native executable for each of the eight [native platforms](/reference/native-platforms). It was built by Nona itself, needs no Node.js and takes the same options as `node dist/cli.js`. A clone of the repository runs the TypeScript compiler on Node.js 26 instead. The [bootstrap and validation guide](https://github.com/40oleg/nona/blob/main/docs/self-hosting.md) describes how the native compiler rebuilds itself.

DLL FFI declarations compile only for Windows targets; raw system-call declarations use the kernel numbers of the selected Linux, Darwin or BSD target (see [FFI](/reference/ffi)).

The Node CLI also caches application parsing, binding, IR and safe x64 emission.
`--cache-stats` writes versioned JSON to stderr with stage hits, misses, bypass
reasons and bytes read; runtime-base memory and disk hits are separate.
`--cache-cleanup` performs one bounded stage-cache sweep (512 entries examined,
64 removed, seven-day age and 256 MiB scanned-batch budget). It is not a disk
quota and leaves legacy runtime images alone. Both flags are optional.
`NONA_CACHE=0` disables persistent application stages too, and `NONA_CACHE_DIR`
relocates both caches. The standalone native CLI bypasses application stages
(`unsupported-host`) while retaining its runtime-base cache.
[Cache contracts and supported modes](https://github.com/nona-friends/nona/blob/main/docs/incremental-cache.md).

Stage entries default to a 64 MiB serialized limit. Source/package reads, graph
linking and whole-program input analysis still run; shared assumptions can
conservatively invalidate additional consumers. Instrumented, agent and non-x64
emission configurations bypass fragment reuse. Removing `stages-v1` while idle
clears application entries without deleting runtime images.

The Node CLI reuses application stages separately from runtime images. The independent 10/100/256/1,000-module protocol checks deterministic executable bytes, Node output, stage reuse and invalidation. Local smoke measurements are available; complete hosted acceptance remains pending.

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).

## GC profiling

`--gc-profile path` embeds an output path for bounded native GC events, written
once at program exit. The parent directory must exist. Analyze the file with
`node scripts/gc-profile-report.mjs path`; it reports collection phases,
per-collection bytes, pause percentiles, allocation kinds/sites and survival,
storage ownership, and inclusive allocation latency with delayed sweep cost.
Zero collections produce null pause statistics. Overflow and incomplete output
are explicit. See the [versioned GC profiling contract](https://github.com/40oleg/nona/blob/main/docs/gc-profiling.md)
for timing boundaries, byte definitions, sample/drop limits and exit behavior.
