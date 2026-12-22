# कमांड लाइन

## सारांश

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

जारी किया गया `nona` एक्ज़ीक्यूटेबल यही आर्ग्युमेंट लेता है। रिपॉज़िटरी के क्लोन से `node dist/cli.js …` चलाएँ; `npm link` के बाद यही कमांड `nona` के रूप में उपलब्ध है।

## विकल्प

| विकल्प               | मान                                             | विवरण                                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o`                 | पाथ                                             | आउटपुट फ़ाइल। ज़रूरी। ग़ायब डायरेक्टरी बना दी जाती हैं।                                                                                                                                                                                                                 |
| `--target`           | [Native platforms](/reference/native-platforms) | PE32+, ELF64 or Mach-O64; default: host OS and CPU.                                                                                                                                                                                                                     |
| `--gc-profile`       | path                                            | Native GC events; [format and reporter](/reference/cli#gc-profiling) (English).                                                                                                                                                                                         |
| `--module`           | —                                               | इनपुट को ES मॉड्यूल के रूप में कंपाइल करें। `.mjs` पर ख़त्म होने वाले इनपुट अपने आप मॉड्यूल होते हैं।                                                                                                                                                                   |
| `--conditions`, `-C` | नाम                                             | package.json की एक `exports`/`imports` कंडीशन जोड़ें, जिसे Nona की अपनी कंडीशनों (`nona`, `node`, `import` या `require`, `default`) से पहले आज़माया जाता है; `--conditions=name` भी काम करता है। कई बार दिया जा सकता है। देखें [npm पैकेज](/reference/npm#resolution)।  |
| `--print-asm`        | —                                               | प्रोग्राम के अपने फ़ंक्शनों (रनटाइम और उसके प्रील्यूड नहीं) के लिए बना x86-64 असेंबली stdout पर छापें: हर फ़ंक्शन का लेबल, फिर हर निर्देश की एक पंक्ति — ऑफ़सेट, एन्कोड किए बाइट और Intel सिंटैक्स में पाठ। इस विकल्प के साथ `-o` छोड़ा जा सकता है। केवल x86-64 टारगेट। |
| `--link`             | हिस्से, अल्पविराम से अलग                        | इन वैकल्पिक हिस्सों को भी लिंक करें (उदाहरण `--link proxy,regexp`), उस प्रोग्राम के लिए जो इन तक केवल रनटाइम पर बने नामों से पहुँचता है। `--full-runtime` से सस्ता; हिस्सों के नाम `--print-link` दिखाता है।                                                            |
| `--print-link`       | —                                               | लिंक किए गए वैकल्पिक रनटाइम हिस्से और हर एक का कारण छापें: स्रोत में वह नाम जिसने उसे चुना, `--link`, या वह हिस्सा जिसे उसकी ज़रूरत है। तब `-o` छोड़ा जा सकता है।                                                                                                       |
| `--subsystem`        | `console` (डिफ़ॉल्ट), `windows`                 | कंसोल विंडो के बिना Windows GUI प्रोग्राम। केवल `win32-x64`। `--manifest` के बिना GUI प्रोग्राम को डिफ़ॉल्ट मैनिफ़ेस्ट मिलता है।                                                                                                                                        |
| `--icon`             | `.ico` फ़ाइल                                    | आइकन फ़ाइल की हर इमेज जोड़ें। केवल `win32-x64`।                                                                                                                                                                                                                         |
| `--manifest`         | XML फ़ाइल                                       | ऐप्लिकेशन मैनिफ़ेस्ट जोड़ें। यह मान्य होना चाहिए: ख़राब मैनिफ़ेस्ट वाले प्रोग्राम को Windows शुरू करने से मना कर देता है। केवल `win32-x64`।                                                                                                                             |
| `--version-info`     | JSON फ़ाइल                                      | वर्ज़न जानकारी जोड़ें (`FileVersion`, `ProductVersion`, `ProductName`, `FileDescription`, `CompanyName`, `LegalCopyright`, `OriginalFilename`, `InternalName`, `Comments`)। केवल `win32-x64`।                                                                           |
| `--help`             | —                                               | सारांश छापें।                                                                                                                                                                                                                                                           |
| `--version`          | —                                               | कंपाइलर का वर्ज़न छापें।                                                                                                                                                                                                                                                |

`--conditions` को छोड़कर हर विकल्प एक बार ही आ सकता है। रिसोर्स फ़ॉर्मैट के लिए [Windows एक्ज़ीक्यूटेबल](/hi/reference/windows-executables) देखें।

## इनपुट और आउटपुट

- इनपुट एक UTF-8 सोर्स फ़ाइल है। मॉड्यूल इनपुट अपने इम्पोर्ट किए मॉड्यूल भी साथ ले आता है, और CommonJS इनपुट अपने `require` किए मॉड्यूल, जिनमें `node_modules` के npm पैकेज भी शामिल हैं ([npm पैकेज](/reference/npm)); बिल्ट-इन `nona:*` और `node:*` मॉड्यूल कंपाइलर का हिस्सा हैं।
- इनपुट एक पैकेज डायरेक्टरी भी हो सकता है: Nona वह फ़ाइल बनाता है जिसका नाम उसके `package.json` का `"bin"` देता है (इकलौती कमांड, या पैकेज के नाम वाली कमांड), नहीं तो उसका `"main"` या `index.js`।
- आउटपुट पहले पास की एक अस्थायी फ़ाइल में लिखा जाता है और फिर उसका नाम बदलकर सही जगह रखा जाता है, इसलिए फ़ेल हुआ बिल्ड कभी आधा लिखा एक्ज़ीक्यूटेबल नहीं छोड़ता और पिछला वाला बना रहता है।
- कंपाइलर संकलन या पैकेज रिज़ॉल्यूशन के लिए सफलतापूर्वक पढ़ी गई किसी भी फ़ाइल को बदलने से मना करता है: एंट्री फ़ाइल, इम्पोर्ट या `require` से जुड़े स्रोत, JSON मॉड्यूल, `package.json` और स्पष्ट रूप से दी गई `--icon`, `--manifest` या `--version-info` फ़ाइलें। रिज़ॉल्यूशन में पढ़ा गया पैकेज मेटाडेटा तब भी सुरक्षित है जब उसकी सामग्री ने फ़ाइल के चयन को प्रभावित नहीं किया। कैनोनिकल पाथ और फ़ाइल पहचान सिम्बॉलिक लिंक, पैरेंट डायरेक्टरी से बने एलियस और हार्ड लिंक को भी सुरक्षित रखते हैं। बिल्ड अस्वीकार होने पर मौजूदा फ़ाइलें सुरक्षित रहती हैं और अस्थायी आउटपुट हटा दिया जाता है।
- Linux आउटपुट को `0755` मोड मिलता है।

## रनटाइम कैश

एक जैसे हिस्से लिंक करने वाले हर प्रोग्राम के लिए कंपाइल किया गया रनटाइम और प्रील्यूड एक जैसे होते हैं, और इन्हें बनाने में बिल्ड का ज़्यादातर समय लगता है। कमांड लाइन इन्हें कैश डायरेक्टरी में रखती है, इसलिए बाद के बिल्ड लगभग तीन गुना तेज़ होते हैं (Linux पर hello world: 1.1 s, फिर 0.33 s)। कैश के साथ और बिना आउटपुट एक जैसा रहता है। एंट्रियाँ एक ही कंपाइलर बिल्ड की होती हैं और अपडेट के बाद अनदेखी कर दी जाती हैं।

| वेरिएबल          | असर                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONA_CACHE_DIR` | कैश डायरेक्टरी। डिफ़ॉल्ट: Windows पर `%LOCALAPPDATA%\nona\cache`, macOS पर `~/Library/Caches/nona`, बाकी जगह `$XDG_CACHE_HOME/nona` या `~/.cache/nona`। |
| `NONA_CACHE=0`   | कैश न पढ़ें और न लिखें।                                                                                                                                 |

## डायग्नॉस्टिक और एग्ज़िट कोड

सफलता पर एग्ज़िट स्टेटस `0` और किसी भी एरर पर `1` होता है। सोर्स एरर ऐसे छपते हैं:

```text
<file>:<line>:<column> <CODE>: <message>
```

| कोड                 | अर्थ                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_LEX`, `E_SYNTAX` | सोर्स को टोकनाइज़ या पार्स नहीं किया जा सकता, या वह असमर्थित सिंटैक्स का उपयोग करता है।                                                                                                     |
| `E_BIND`            | नाम रिज़ॉल्व करते समय मिला अर्ली एरर (डुप्लिकेट डिक्लेरेशन, अमान्य असाइनमेंट टार्गेट, …)।                                                                                                   |
| `E_MODULE`          | मॉड्यूल रिज़ॉल्व, पढ़ा या लिंक नहीं किया जा सकता, या एक्सपोर्ट आपस में टकराते हैं।                                                                                                          |
| `E_FFI_STATIC`      | `nona:ffi` का `define()` कॉल तीन स्ट्रिंग लिटरल नहीं है या उसका सिग्नेचर अमान्य है।                                                                                                         |
| `E_FFI_TARGET`      | `linux-x64` के लिए कंपाइल किया गया DLL डिक्लेरेशन, या `win32-x64` के लिए कंपाइल किया गया सिस्टम कॉल डिक्लेरेशन।                                                                             |
| `E_RESOURCE`        | अमान्य आइकन या वर्ज़न जानकारी, या `linux-x64` के लिए माँगे गए रिसोर्स।                                                                                                                      |
| `E_TARGET`          | असमर्थित टार्गेट या सबसिस्टम।                                                                                                                                                               |
| `E_OPTION`          | अमान्य कंपाइल विकल्प, जैसे `--link` में अज्ञात हिस्से का नाम।                                                                                                                               |
| `E_HOST_MODULE`     | कोई बिल्ट-इन मॉड्यूल (जैसे `node:fs`) इस टारगेट के लिए उपलब्ध नहीं है।                                                                                                                      |
| `E_INTERNAL`        | प्रोग्राम की नहीं, कंपाइलर की गलती: संदेश में बताए गए चरण (`parse`, `bind`, `lower`, `codegen`, `link`, …) में एक आंतरिक जाँच विफल हुई। इसे ट्रिगर करने वाले प्रोग्राम के साथ रिपोर्ट करें। |

आर्ग्युमेंट एरर `nona: <message>` के रूप में छपते हैं, जैसे `Unknown option: --foo`, `Duplicate option: -o`, `Missing value for --target`, `Output is required (-o <output>)`, `Unsupported target: arm64`, `Unsupported subsystem: native` या `--subsystem requires --target win32-x64`।

## उदाहरण

::: code-group

```sh [कंसोल प्रोग्राम]
nona build app.js -o build/app.exe
```

```sh [रिसोर्स वाला GUI प्रोग्राम]
nona build app.mjs -o build/app.exe --subsystem windows --icon app.ico --version-info version.json
```

```sh [Linux]
nona build app.js -o build/app --target linux-x64
```

:::

## नेटिव कंपाइलर

हर [रिलीज़](https://github.com/40oleg/nona/releases/latest) में आठों [नेटिव प्लेटफ़ॉर्म](/reference/native-platforms) में से हर एक के लिए `nona` नेटिव एक्ज़ीक्यूटेबल के रूप में आता है। इसे Nona ने ही बनाया है, इसे Node.js की ज़रूरत नहीं और यह `node dist/cli.js` जैसे ही विकल्प लेता है। रिपॉज़िटरी का क्लोन इसके बजाय Node.js 26 पर TypeScript कंपाइलर चलाता है। [बूटस्ट्रैप और सत्यापन गाइड](https://github.com/40oleg/nona/blob/main/docs/self-hosting.md) बताती है कि नेटिव कंपाइलर स्वयं को कैसे दोबारा बनाता है।

DLL FFI डिक्लेरेशन केवल Windows टार्गेट के लिए कंपाइल होते हैं; रॉ सिस्टम-कॉल डिक्लेरेशन चुने गए Linux, Darwin या BSD टार्गेट के कर्नेल नंबर का उपयोग करते हैं (देखें [FFI](/hi/reference/ffi))।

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

Node CLI अनुप्रयोग चरणों और रनटाइम इमेज को अलग-अलग कैश करता है। स्वतंत्र 10/100/256/1,000-मॉड्यूल प्रोटोकॉल निष्पादन योग्य बाइट, Node आउटपुट, चरण पुनः उपयोग और अमान्यकरण की जाँच करता है। छोटे स्थानीय मापन उपलब्ध हैं; पूर्ण होस्टेड सत्यापन अभी लंबित है।

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).
