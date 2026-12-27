# संगतता और सीमाएँ

HTTP/1.1 servers enforce `headersTimeout` and `requestTimeout`, with independent zero disabling, keep-alive reception resets and `clientError` ownership. See [server receive deadlines](/reference/network#server-receive-deadlines).

Windows x64 और Linux x64 पर स्क्रिप्ट, CommonJS और ES मॉड्यूल में नेटवर्क आयात के बिना वैश्विक `fetch` उपलब्ध है। यह JSON, बाइनरी बॉडी, रीडायरेक्ट, रद्दीकरण और 16 KiB बाइट कतारों के साथ क्रमिक पठन का समर्थन करता है। हर प्रतिक्रिया की बॉडी, 401 सहित, पढ़ें या रद्द करें; दोबारा प्रमाणीकरण अनुप्रयोग नियंत्रित करता है। [Fetch उपसमुच्चय और प्रतिक्रिया स्वामित्व](/reference/network#global-fetch) देखें (अंग्रेज़ी में)।

Windows x64 और Linux x64 पर वैश्विक `WebSocket` क्लाइंट बिना इम्पोर्ट के उपलब्ध है। यह ज़रूरत पड़ने पर लिंक होता है। इसमें `ws:`, `wss:`, सबप्रोटोकॉल का चयन और टेक्स्ट व बाइनरी संदेश समर्थित हैं। `wss:` प्रमाणपत्र और होस्टनाम की जाँच करता है। [WebSocket API, सीमाएँ और परीक्षण](/reference/network#global-websocket) (अंग्रेज़ी में) देखें।

## दायरा

Nona स्क्रिप्ट और ES मॉड्यूल के लिए मानक ECMA-262 के 11वें संस्करण (जून 2020) की भाषा और बिल्ट-इन को लक्ष्य करता है। ECMA-402 इंटरनेशनलाइज़ेशन, ब्राउज़र API और Node.js API अलग स्पेसिफ़िकेशन हैं; Nona केवल [संदर्भ](/hi/reference/modules) में सूचीबद्ध होस्ट API देता है। पूर्णता का अनुबंध [`docs/es2020-contract.md`](https://github.com/40oleg/nona/blob/main/docs/es2020-contract.md) में रखा गया है। Nona का अपना `Intl` (ECMA-402) केवल `en`/`en-US` लोकेल जानता है; अन्य लोकेल उसी पर लौट आते हैं, और टाइम ज़ोन UTC है।

किसी रिलीज़ को "दस्तावेज़ित अपवादों के साथ ES2020" कहा जाता है, कभी भी पूरी तरह ES2020-अनुरूप नहीं।

## `eval` और `Function` {#eval-and-function}

Nona पहले से कंपाइल करता है, इसलिए `eval` और डायनैमिक फ़ंक्शन कंस्ट्रक्टर को कंपाइल के समय ही अपना सोर्स टेक्स्ट चाहिए:

- **पहले से कंपाइल होता है:** स्ट्रिंग लिटरल, लिटरल का कॉन्कैटिनेशन, या ऐसा वेरिएबल जिसे केवल ऐसे ही कॉन्स्टेंट असाइन होते हैं (वैल्यू की तुलना रनटाइम पर होती है)। डायरेक्ट `eval` कॉलर का स्कोप, `this`, `arguments`, `new.target` और `super` देखता है; इनडायरेक्ट रूप (`(0, eval)(…)`, `globalThis.eval(…)`, `eval?.(…)`) ग्लोबल स्कोप में चलते हैं। `Function`, `GeneratorFunction`, `AsyncFunction` और `AsyncGeneratorFunction` के ऐसे कॉल जिनके सभी आर्ग्युमेंट लिटरल हैं, CreateDynamicFunction सिमैंटिक्स के साथ कंपाइल होते हैं।
- **समर्थित नहीं:** रनटाइम पर बना सोर्स, `eval` को spread आर्ग्युमेंट और `$262.evalScript`। ये फेंकते हैं:

```text
EvalError: Nona compiles ahead of time: eval and Function need source text known at compile time
```

यह एक स्थायी, दस्तावेज़ित अपवाद है ([#11](https://github.com/40oleg/nona/issues/11), [ES2020 अनुबंध](https://github.com/40oleg/nona/blob/main/docs/es2020-contract.md)): जनरेट की गई एक्ज़ीक्यूटेबल में इंटरप्रेटर या कंपाइलर नहीं होता।

## Node.js से अंतर

| क्षेत्र                                | Nona                                                                                                                                                | Node.js                                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `process.argv`                         | `[execPath, ...arguments]`: `argv[1]` पहला आर्ग्युमेंट है                                                                                           | `[node, script, ...arguments]`                                             |
| `process`                              | सामान्य मेटाडेटा, एनवायरनमेंट में बदलाव, क्लॉक/टिक, स्टैंडर्ड I/O, लाइफ़साइकिल/चेतावनियाँ, CPU/संसाधन और नेटिव प्रोसेस नियंत्रण (सभी आठ टार्गेट पर) | सिग्नल हैंडलर, IPC, V8 हीप रिपोर्ट, पूरी async स्ट्रीम और टर्मिनल नियंत्रण |
| टाइमर id                               | नंबर                                                                                                                                                | `Timeout` ऑब्जेक्ट                                                         |
| `readFileSync(path)`                   | `Uint8Array` लौटाता है (एन्कोडिंग के बिना)                                                                                                          | `Buffer` लौटाता है                                                         |
| एन्कोडिंग                              | केवल `utf8` (fs); UTF-8, UTF-16LE, Latin-1, ASCII, hex, base64/base64url (Buffer)                                                                   | कई                                                                         |
| Windows पर एरर मैसेज                   | पाथ वैसा ही, जैसा दिया गया                                                                                                                          | एब्सोल्यूट पाथ                                                             |
| मॉड्यूल                                | `nona:*`, [बिल्ट-इन मॉड्यूल](/hi/reference/modules) में सूचीबद्ध `node:*` मॉड्यूल, और बिल्ड के समय रिज़ॉल्व होने वाली फ़ाइलें और npm पैकेज          | `node:*` का सब कुछ और npm पैकेज, रनटाइम पर रिज़ॉल्व                        |
| `require`                              | CommonJS मॉड्यूल, बिल्ड के समय ज्ञात लिटरल स्पेसिफ़ायर के साथ ([npm पैकेज](/reference/npm))                                                         | रनटाइम पर कोई भी स्पेसिफ़ायर                                               |
| स्टैंडर्ड आउटपुट के बिना `console.log` | आउटपुट छोड़ दिया जाता है                                                                                                                            | आउटपुट छोड़ दिया जाता है या एरर आता है                                     |

## प्रदर्शन

- ऐरे, ऑब्जेक्ट और `Map`/`Set` शेप और इनलाइन कैश के साथ डेंस व हैश्ड स्टोरेज का उपयोग करते हैं, लेकिन कॉल, क्लोज़र और आवंटन अब भी V8 से कई गुना धीमे चलते हैं; धीमे स्थान [प्रदर्शन](/hi/guide/performance) पर सूचीबद्ध हैं।
- RegExp इंजन JavaScript में लिखी बैकट्रैकिंग VM है। बैकरेफ़रेंस और लुकअराउंड के बिना कोई पैटर्न बहुत ज़्यादा बैकट्रैक करे (`u` फ़्लैग के बिना), तो उसे लीनियर-टाइम इंजन पूरा करता है। `/took (\d+)ms/g` जैसे योग्य पैटर्न के लिए `exec` विशेष खोज का उपयोग करता है और बीच में कैप्चर सीमाओं की ऐरे नहीं बनाता ([शर्तें और परिणामों का स्वामित्व](https://github.com/40oleg/nona/blob/main/docs/runtime-memory.md#regexp-capture-result-ownership))।
- Windows पर टाइमर सिस्टम टिक पर जागते हैं (आम तौर पर 15.6 ms)।
- JIT नहीं है: कोड एक ही बार, पहले से, प्रोफ़ाइल-आधारित ऑप्टिमाइज़ेशन के बिना कंपाइल होता है।

## लिंक किए जाने वाले रनटाइम हिस्से

हर एक्ज़ीक्यूटेबल में रनटाइम होता है, लेकिन उसके बड़े वैकल्पिक हिस्से तभी लिंक होते हैं जब प्रोग्राम उन तक पहुँच सकता हो। कंपाइलर यह कंपाइल किए जाने वाले हर सोर्स के टेक्स्ट से तय करता है — प्रोग्राम, उसके मॉड्यूल और कंपाइल-टाइम `eval`/`Function` सोर्स:

| हिस्सा                                        | आकार        | तब लिंक होता है जब किसी सोर्स में हो                                                                                                      |
| --------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| RegExp इंजन                                   | लगभग 1 MB   | RegExp लिटरल, या नाम `RegExp`, `match`, `matchAll` या `search` (फ़्री आइडेंटिफ़ायर, प्रॉपर्टी नाम या प्रॉपर्टी-कुंजी स्ट्रिंग के रूप में) |
| `\p{…}`/`\P{…}` के लिए Unicode प्रॉपर्टी टेबल | लगभग 2 MB   | RegExp लिटरल या स्ट्रिंग में `\p{` या `\P{`, इंजन के साथ ही (पैटर्न रनटाइम पर भी बन सकता है)                                              |
| Unicode नॉर्मलाइज़ेशन टेबल                    | लगभग 0.7 MB | नाम `normalize` या `localeCompare`                                                                                                        |

कोई नाम तब हिस्सा चुनता है जब वह फ़्री आइडेंटिफ़ायर हो (उसी नाम का लोकल वेरिएबल, पैरामीटर या इम्पोर्ट कुछ नहीं चुनता), प्रॉपर्टी नाम हो (`s.normalize()`), या कुंजी की जगह की स्ट्रिंग हो (`s["normalize"]`, `"x" in o`, `Reflect.get(o, "x")`, मॉड्यूल स्पेसिफ़ायर)। `console.log("normalize")` जैसी साधारण स्ट्रिंग या `small` नाम का लोकल कुछ नहीं चुनता। यदि प्रोग्राम ऐसी कुंजियों से प्रॉपर्टी पढ़ता है जिन्हें कंपाइलर नहीं जान सकता (`o[name]`), तो नाम से ठीक मेल खाने वाली हर स्ट्रिंग भी गिनी जाती है। `with` के अंदर और असख़्त सीधे `eval` वाले फ़ंक्शन में हर आइडेंटिफ़ायर गिना जाता है। प्रॉपर्टी नाम रिसीवर चाहे जो हो, अपना हिस्सा चुनता है, और इम्पोर्ट किए गए बिल्ट-इन मॉड्यूल का कोड आपके कोड की तरह गिना जाता है। रनटाइम पर बनी कुंजियाँ (`"nor" + "malize"`) दिखाई नहीं देतीं: `--link` या `--full-runtime` इस्तेमाल करें ([#438](https://github.com/40oleg/nona/issues/438))।

स्ट्रिंग आर्ग्युमेंट वाले `split`, `replace` और `replaceAll` को RegExp इंजन की ज़रूरत नहीं होती।

JavaScript में लिखी बिल्ट-इन लाइब्रेरी, जो केवल ग्लोबल या मेथड इंस्टॉल करती हैं (कुल लगभग 0.7 MB), इसी तरह लिंक होती हैं, जब किसी सोर्स में उनका कोई नाम हो:

| हिस्सा                                                                                                                                                                 | नाम                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Proxy`                                                                                                                                                                | `Proxy`                                                                                                                                       |
| `TextEncoder`, `TextDecoder`                                                                                                                                           | `TextEncoder`, `TextDecoder` (`process` के साथ भी लिंक होते हैं)                                                                              |
| `process`                                                                                                                                                              | `process`                                                                                                                                     |
| टाइमर, इवेंट लूप, `queueMicrotask` और `performance`                                                                                                                    | `setTimeout`, `setInterval`, `setImmediate`, `clearTimeout`, `clearInterval`, `clearImmediate`, `queueMicrotask`, `performance`, `globalThis` |
| `.at()`, `findLast`, `findLastIndex`, `Object.hasOwn`, `Object.groupBy`, `Map.groupBy`, `AggregateError`, `Promise.any`, `toSorted`, `toReversed`, `toSpliced`, `with` | `at`, `findLast`, `findLastIndex`, `hasOwn`, `groupBy`, `AggregateError`, `any`, `unscopables`                                                |
| `String.prototype.isWellFormed` और `toWellFormed`                                                                                                                      | `isWellFormed`, `toWellFormed`                                                                                                                |
| Iterator helpers (`Iterator`, `Iterator.from`, `map`, `take`, `drop`, `flatMap`, `toArray`, …)                                                                         | `Iterator`, `toArray`, `take`, `drop`, `flatMap`                                                                                              |
| Annex B `escape`, `unescape`, `substr`, `setYear`, `toGMTString`, `RegExp.prototype.compile` और स्ट्रिंग के HTML मेथड (`anchor`, `big`, `link`, …)                     | वही नाम                                                                                                                                       |
| स्टेबल मर्ज `Array.prototype.sort`                                                                                                                                     | `sort`                                                                                                                                        |
| Intl (केवल en/en-US, [docs/intl.md](https://github.com/40oleg/nona/blob/main/docs/intl.md))                                                                            | `Intl`, `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, `localeCompare`                                                         |
| Proxy ट्रैप के ज़रिए `Object.freeze`, `seal`, `isFrozen`, `isSealed` (साधारण ऑब्जेक्ट के लिए अन्यथा नेटिव संस्करण)                                                     | वही नाम                                                                                                                                       |
| `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`                                                                                         | वही नाम                                                                                                                                       |
| `ArrayBuffer`, `SharedArrayBuffer`, `DataView` और typed arrays के बाइनरी डेटा मेथड (`slice`, `subarray`, `sort`, …)                                                    | उनके कंस्ट्रक्टर नाम, `Atomics`, `TypedArray` (`process`, `Buffer` और `TextEncoder` के साथ भी लिंक)                                           |
| RegExp और String प्रोटोकॉल मेथड (`Symbol.replace`, `String.prototype.match`, `matchAll`, `search`, `replaceAll`, …)                                                    | RegExp इंजन के साथ, या `replaceAll`                                                                                                           |

जो प्रोग्राम `Object.getOwnPropertyNames`, `Object.getOwnPropertyDescriptors` या `Reflect.ownKeys` कॉल करता है, वह इन सभी को लिंक करता है, क्योंकि वह बिल्ट-इन की सूची बना सकता है ([#84](https://github.com/40oleg/nona/issues/84))। एक hello world लगभग 1.1 MB का है; सभी हिस्सों के साथ 7 MB।

कुछ सिंटैक्स को ही चाहिए ऐसे हेल्पर नाम से नहीं, बल्कि तब लिंक होते हैं जब कंपाइल किया गया प्रोग्राम उन्हें कॉल करता है: `with` स्टेटमेंट, लिटरल `eval`, क्लास फ़ील्ड और प्राइवेट नाम, और `import()` व `import.meta` वाले ES मॉड्यूल ([#278](https://github.com/40oleg/nona/issues/278))।

प्रोग्राम रनटाइम पर बने नाम के ज़रिए, जैसे `globalThis['Reg' + 'Exp']`, छोड़े गए हिस्से तक फिर भी पहुँच सकता है। RegExp इंजन और Unicode टेबल के लिए ऐसी कॉल एक `Error` फेंकती है जिसके संदेश में छूटे हिस्से का नाम होता है; छोड़ा गया ग्लोबल या मेथड बस मौजूद नहीं होता। सब कुछ लिंक करने के लिए `--full-runtime` (या [`compile()`](/hi/reference/api) का `fullRuntime` विकल्प) के साथ कंपाइल करें ([#62](https://github.com/40oleg/nona/issues/62))। `--link हिस्सा,...` से अलग-अलग हिस्से जोड़े जा सकते हैं, और `--print-link` दिखाता है कि क्या लिंक हुआ और किस नाम ने हर हिस्सा चुना ([#182](https://github.com/40oleg/nona/issues/182))।

बिल्ट-इन मॉड्यूल के नामित import रनटाइम भाग चुनने से पहले छाँटे जाते हैं: `import { existsSync } from "node:fs"` केवल वही `fs` कोड रखता है जिस तक `existsSync` पहुँचता है, इसलिए RegExp इंजन, Unicode तालिकाएँ और टाइमर नहीं जुड़ते (win32-x64 पर 5,017,088 की जगह 1,808,896 बाइट)। namespace या default import, `import()`, `require` और `process.getBuiltinModule` पूरा मॉड्यूल रखते हैं ([डिज़ाइन और सीमाएँ](https://github.com/40oleg/nona/blob/main/docs/builtin-module-pruning.md), [#440](https://github.com/40oleg/nona/issues/440))।

## Realm

Test262 के लिए `$262.createRealm` समर्थित है। दूसरे realm के `Function`, `eval` या डायनामिक फ़ंक्शन कंस्ट्रक्टरों से लिटरल सोर्स द्वारा बने फ़ंक्शन, क्लास और eval कोड उसी realm में चलते हैं, और डिफ़ॉल्ट प्रोटोटाइप तथा कंस्ट्रक्टर की त्रुटियाँ उसी realm से आती हैं जिसे ECMA-262 बताता है ([#7](https://github.com/40oleg/nona/issues/7), [#176](https://github.com/40oleg/nona/issues/176))।

## प्लेटफ़ॉर्म

- `process` और `node:fs` सभी आठ टार्गेट पर उपलब्ध हैं; HTTP और TCP (`node:http`, `node:net`) Windows और Linux पर।
- Windows एक्ज़ीक्यूटेबल OS DLL (पैरेंट प्रोसेस मेटाडेटा के लिए NTDLL समेत) और FFI से घोषित इम्पोर्ट का उपयोग करते हैं; POSIX एक्ज़ीक्यूटेबल नेटिव OS सेवाओं का उपयोग करते हैं।
- DLL के लिए FFI कॉल को Windows चाहिए; रॉ सिस्टम कॉल चुने गए Linux, Darwin या BSD टार्गेट के कर्नेल नंबर का उपयोग करते हैं। विवरण: [नेटिव प्लेटफ़ॉर्म](/reference/native-platforms)।

## Buffer

ग्लोबल `Buffer`, `Blob` और `File`, तथा `node:buffer` / `buffer` / `nona:buffer` इम्पोर्ट हर नेटिव टार्गेट पर उपलब्ध हैं। Buffer मानक बाइट एन्कोडिंग, साझा स्लाइस, कॉपी, खोज और संख्यात्मक एक्सेस का समर्थन करता है। Blob/File अपरिवर्तनीय डेटा और मेटाडेटा का समर्थन करते हैं। Blob बाइट/टेक्स्ट स्ट्रीम और ऑब्जेक्ट URL का पंजीकरण/रिज़ॉल्यूशन उपलब्ध हैं; देखें [API अनुबंध और सीमाएँ](/reference/host-apis#buffer-and-binary-data)।
