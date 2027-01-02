# কমান্ড লাইন

## সারসংক্ষেপ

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

প্রকাশিত `nona` এক্সিকিউটেবল এই আর্গুমেন্টগুলো নেয়। রিপোজিটরির একটি ক্লোন থেকে `node dist/cli.js …` চালান; `npm link`-এর পরে একই কমান্ড `nona` হিসেবে পাওয়া যায়।

## অপশন

| অপশন                 | মান                                             | বিবরণ                                                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o`                 | পাথ                                             | আউটপুট ফাইল। আবশ্যক। অনুপস্থিত ডিরেক্টরি তৈরি করা হয়।                                                                                                                                                                                                                           |
| `--target`           | [Native platforms](/reference/native-platforms) | PE32+, ELF64 or Mach-O64; default: host OS and CPU.                                                                                                                                                                                                                              |
| `--gc-profile`       | path                                            | Native GC events; [format and reporter](/reference/cli#gc-profiling) (English).                                                                                                                                                                                                  |
| `--module`           | —                                               | ইনপুটকে ES মডিউল হিসেবে কম্পাইল করে। `.mjs`-এ শেষ হওয়া ইনপুট স্বয়ংক্রিয়ভাবে মডিউল।                                                                                                                                                                                            |
| `--conditions`, `-C` | নাম                                             | package.json-এর একটি `exports`/`imports` কন্ডিশন যোগ করে, যা Nona-র নিজস্ব কন্ডিশনের (`nona`, `node`, `import` বা `require`, `default`) আগে চেষ্টা করা হয়; `--conditions=name`-ও চলে। একাধিকবার দেওয়া যায়। দেখুন [npm প্যাকেজ](/reference/npm#resolution)।                    |
| `--print-asm`        | —                                               | প্রোগ্রামের নিজস্ব ফাংশনের (রানটাইম ও তার প্রিলিউড নয়) জন্য তৈরি x86-64 অ্যাসেম্বলি stdout-এ ছাপায়: প্রতিটি ফাংশনের লেবেল, তারপর প্রতিটি নির্দেশের জন্য একটি লাইন — অফসেট, এনকোড করা বাইট ও Intel সিনট্যাক্সে লেখা। এই অপশনের সঙ্গে `-o` বাদ দেওয়া যায়। কেবল x86-64 টার্গেট। |
| `--link`             | অংশ, কমা দিয়ে আলাদা                            | এই ঐচ্ছিক অংশগুলোও লিঙ্ক করুন (যেমন `--link proxy,regexp`), এমন প্রোগ্রামের জন্য যা কেবল রানটাইমে তৈরি নামের মাধ্যমে এগুলোতে পৌঁছায়। `--full-runtime`-এর চেয়ে সস্তা; অংশগুলোর নাম `--print-link` দেখায়।                                                                       |
| `--print-link`       | —                                               | লিঙ্ক করা ঐচ্ছিক রানটাইম অংশ ও প্রতিটির কারণ ছাপুন: সোর্সের যে নাম সেটি বেছে নিয়েছে, `--link`, অথবা যে অংশের এটি দরকার। তখন `-o` বাদ দেওয়া যায়।                                                                                                                               |
| `--subsystem`        | `console` (ডিফল্ট), `windows`                   | কনসোল উইন্ডো ছাড়া Windows GUI প্রোগ্রাম। কেবল `win32-x64`। `--manifest` ছাড়া একটি GUI প্রোগ্রাম একটি ডিফল্ট ম্যানিফেস্ট পায়।                                                                                                                                                  |
| `--icon`             | `.ico` ফাইল                                     | আইকন ফাইলের প্রতিটি ছবি যুক্ত করে। কেবল `win32-x64`।                                                                                                                                                                                                                             |
| `--manifest`         | XML ফাইল                                        | একটি অ্যাপ্লিকেশন ম্যানিফেস্ট যুক্ত করে। এটি বৈধ হতে হবে: ত্রুটিপূর্ণ ম্যানিফেস্টসহ প্রোগ্রাম Windows চালু করতে অস্বীকার করে। কেবল `win32-x64`।                                                                                                                                  |
| `--version-info`     | JSON ফাইল                                       | ভার্সন তথ্য যুক্ত করে (`FileVersion`, `ProductVersion`, `ProductName`, `FileDescription`, `CompanyName`, `LegalCopyright`, `OriginalFilename`, `InternalName`, `Comments`)। কেবল `win32-x64`।                                                                                    |
| `--help`             | —                                               | সারসংক্ষেপ প্রিন্ট করে।                                                                                                                                                                                                                                                          |
| `--version`          | —                                               | কম্পাইলারের ভার্সন প্রিন্ট করে।                                                                                                                                                                                                                                                  |

`--conditions` ছাড়া প্রতিটি অপশন একবারই আসতে পারে। রিসোর্সের ফরম্যাটের জন্য দেখুন [Windows এক্সিকিউটেবল](/bn/reference/windows-executables)।

## ইনপুট ও আউটপুট

- ইনপুট হলো একটি UTF-8 সোর্স ফাইল। একটি মডিউল ইনপুট তার ইমপোর্ট করা মডিউলগুলো টেনে আনে, আর একটি CommonJS ইনপুট তার `require` করা মডিউলগুলো, `node_modules`-এর npm প্যাকেজসহ ([npm প্যাকেজ](/reference/npm)); বিল্ট-ইন `nona:*` ও `node:*` মডিউল কম্পাইলারেরই অংশ।
- ইনপুট একটি প্যাকেজ ডিরেক্টরিও হতে পারে: Nona তার `package.json`-এর `"bin"` যে ফাইলের নাম দেয় সেটি বিল্ড করে (একমাত্র কমান্ড, অথবা প্যাকেজের নামের কমান্ড), তা না থাকলে তার `"main"` বা `index.js`।
- আউটপুট প্রথমে তার পাশে একটি অস্থায়ী ফাইলে লেখা হয় এবং তারপর নাম বদলে যথাস্থানে রাখা হয়, তাই ব্যর্থ বিল্ড কখনও অর্ধেক লেখা এক্সিকিউটেবল রেখে যায় না এবং আগেরটি অক্ষত রাখে।
- কম্পাইলার কম্পাইলেশন বা প্যাকেজ রেজল্যুশনের জন্য সফলভাবে পড়া কোনো ফাইল প্রতিস্থাপন করতে অস্বীকার করে: এন্ট্রি ফাইল, ইম্পোর্ট বা `require` করা সোর্স, JSON মডিউল, `package.json` এবং স্পষ্টভাবে দেওয়া `--icon`, `--manifest` বা `--version-info` ফাইল। রেজল্যুশনের সময় পড়া প্যাকেজ মেটাডেটা ফাইল নির্বাচনে প্রভাব না ফেললেও সুরক্ষিত থাকে। ক্যানোনিক্যাল পাথ এবং ফাইলের পরিচয় সিম্বলিক লিঙ্ক, প্যারেন্ট ডিরেক্টরির মাধ্যমে তৈরি বিকল্প পাথ এবং হার্ড লিঙ্ককেও সুরক্ষা দেয়। বিল্ড প্রত্যাখ্যাত হলে বিদ্যমান ফাইল অক্ষত থাকে এবং অস্থায়ী আউটপুট মুছে যায়।
- Linux আউটপুট `0755` মোড পায়।

## রানটাইম ক্যাশ

একই অংশ লিঙ্ক করা প্রতিটি প্রোগ্রামের জন্য কম্পাইল করা রানটাইম ও প্রিলিউড একই থাকে, আর সেগুলো তৈরি করতেই বিল্ডের বেশিরভাগ সময় লাগে। কমান্ড লাইন সেগুলো একটি ক্যাশ ডিরেক্টরিতে রাখে, তাই পরের বিল্ডগুলো প্রায় তিন গুণ দ্রুত হয় (Linux-এ hello world: 1.1 s, তারপর 0.33 s)। ক্যাশ থাকুক বা না থাকুক আউটপুট একই। এন্ট্রিগুলো একটি নির্দিষ্ট কম্পাইলার বিল্ডের, আপডেটের পরে সেগুলো উপেক্ষা করা হয়।

| ভেরিয়েবল        | প্রভাব                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONA_CACHE_DIR` | ক্যাশ ডিরেক্টরি। ডিফল্ট: Windows-এ `%LOCALAPPDATA%\nona\cache`, macOS-এ `~/Library/Caches/nona`, অন্যত্র `$XDG_CACHE_HOME/nona` বা `~/.cache/nona`। |
| `NONA_CACHE=0`   | ক্যাশ পড়বে না, লিখবেও না।                                                                                                                          |

## ডায়াগনস্টিক ও এক্সিট কোড

সফল হলে এক্সিট স্ট্যাটাস `0`, যেকোনো ত্রুটিতে `1`। সোর্সের ত্রুটি এভাবে প্রিন্ট হয়:

```text
<file>:<line>:<column> <CODE>: <message>
```

| কোড                 | অর্থ                                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_LEX`, `E_SYNTAX` | সোর্স টোকেনাইজ বা পার্স করা যায় না, অথবা অসমর্থিত সিনট্যাক্স ব্যবহার করে।                                                                                                                         |
| `E_BIND`            | নাম রিজলভ করার সময় পাওয়া একটি early error (ডুপ্লিকেট ডিক্লারেশন, অবৈধ অ্যাসাইনমেন্ট টার্গেট, …)।                                                                                                 |
| `E_MODULE`          | একটি মডিউল রিজলভ, পড়া বা লিঙ্ক করা যায় না, অথবা এক্সপোর্টে সংঘাত আছে।                                                                                                                            |
| `E_FFI_STATIC`      | `nona:ffi`-এর একটি `define()` কল তিনটি স্ট্রিং লিটারাল নয় বা এর সিগনেচার অবৈধ।                                                                                                                    |
| `E_FFI_TARGET`      | একটি DLL ডিক্লারেশন `linux-x64`-এর জন্য, অথবা একটি সিস্টেম কল ডিক্লারেশন `win32-x64`-এর জন্য কম্পাইল হয়েছে।                                                                                       |
| `E_RESOURCE`        | অবৈধ আইকন বা ভার্সন তথ্য, অথবা `linux-x64`-এর জন্য রিসোর্স চাওয়া হয়েছে।                                                                                                                          |
| `E_TARGET`          | অসমর্থিত টার্গেট বা সাবসিস্টেম।                                                                                                                                                                    |
| `E_OPTION`          | অবৈধ কম্পাইল অপশন, যেমন `--link`-এ অজানা অংশের নাম।                                                                                                                                                |
| `E_HOST_MODULE`     | একটি বিল্ট-ইন মডিউল (যেমন `node:fs`) এই টার্গেটে উপলব্ধ নয়।                                                                                                                                       |
| `E_INTERNAL`        | প্রোগ্রামের নয়, কম্পাইলারের একটি বাগ: বার্তায় উল্লিখিত ধাপে (`parse`, `bind`, `lower`, `codegen`, `link`, …) একটি অভ্যন্তরীণ যাচাই ব্যর্থ হয়েছে। যে প্রোগ্রামটি এটি ঘটায় সেটি সহ রিপোর্ট করুন। |

আর্গুমেন্টের ত্রুটি `nona: <message>` হিসেবে প্রিন্ট হয়, যেমন `Unknown option: --foo`, `Duplicate option: -o`, `Missing value for --target`, `Output is required (-o <output>)`, `Unsupported target: arm64`, `Unsupported subsystem: native` অথবা `--subsystem requires --target win32-x64`।

## উদাহরণ

::: code-group

```sh [কনসোল প্রোগ্রাম]
nona build app.js -o build/app.exe
```

```sh [রিসোর্সসহ GUI প্রোগ্রাম]
nona build app.mjs -o build/app.exe --subsystem windows --icon app.ico --version-info version.json
```

```sh [Linux]
nona build app.js -o build/app --target linux-x64
```

:::

## নেটিভ কম্পাইলার

প্রতিটি [রিলিজে](https://github.com/40oleg/nona/releases/latest) আটটি [নেটিভ প্ল্যাটফর্মের](/reference/native-platforms) প্রতিটির জন্য `nona` একটি নেটিভ এক্সিকিউটেবল হিসেবে দেওয়া হয়। এটি Nona নিজেই তৈরি করেছে, এর Node.js লাগে না এবং এটি `node dist/cli.js`-এর মতোই একই অপশন নেয়। রিপোজিটরির ক্লোন এর বদলে Node.js 26-এ TypeScript কম্পাইলার চালায়। নেটিভ কম্পাইলার কীভাবে নিজেকে আবার বিল্ড করে তা [বুটস্ট্র্যাপ ও যাচাই নির্দেশিকা](https://github.com/40oleg/nona/blob/main/docs/self-hosting.md)-য় বর্ণিত।

DLL FFI ডিক্লারেশন কেবল Windows টার্গেটের জন্য কম্পাইল হয়; সরাসরি সিস্টেম-কল ডিক্লারেশন নির্বাচিত Linux, Darwin বা BSD টার্গেটের কার্নেল নম্বর ব্যবহার করে (দেখুন [FFI](/bn/reference/ffi))।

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

Node CLI অ্যাপ্লিকেশনের ধাপ এবং রানটাইম ইমেজ আলাদাভাবে ক্যাশ করে। স্বতন্ত্র 10/100/256/1,000 মডিউলের প্রোটোকল এক্সিকিউটেবলের বাইট, Node আউটপুট, পুনর্ব্যবহার এবং অবৈধকরণ পরীক্ষা করে। সীমিত স্থানীয় পরিমাপ উপলব্ধ; সম্পূর্ণ হোস্টেড যাচাই এখনো বাকি।

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).
