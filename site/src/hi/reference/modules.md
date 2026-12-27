# बिल्ट-इन मॉड्यूल और ग्लोबल

[पूर्णता ऑडिट](/reference/completeness-audit) (अंग्रेज़ी) में API की सीमाएँ, सीमित Windows x64 परीक्षण और Windows पर संकलित WSL2 Linux x64 परीक्षण, तुलनाएँ, जोखिम और प्राथमिकता वाला रोडमैप दर्ज हैं। [स्वतंत्र समीक्षा रिकॉर्ड](https://github.com/40oleg/nona/blob/main/docs/completeness-review.md#step-6-final-independent-review) में अंतिम निष्कर्ष, दोहराई गई जाँचें और शेष सीमाएँ दी गई हैं।

Nona प्रोग्राम Node.js के बिना चलते हैं। नीचे दिए गए होस्ट API कंपाइलर का हिस्सा हैं: नेटिव रनटाइम और छोटे JavaScript प्रील्यूड हर एक्ज़ीक्यूटेबल में कंपाइल होते हैं, और बिल्ट-इन मॉड्यूल तब कंपाइल होते हैं जब प्रोग्राम उन्हें इम्पोर्ट करता है।

`constants` और `node:constants` एक ही इंस्टेंस साझा करते हैं और सभी आठ लक्ष्यों पर लक्ष्य प्लेटफ़ॉर्म के फ़ाइल सिस्टम स्थिरांक डिफ़ॉल्ट तथा नामित एक्सपोर्ट के रूप में देते हैं। सिग्नल, errno और क्रिप्टो स्थिरांक उपलब्ध नहीं हैं; [अंग्रेज़ी संदर्भ](/reference/fs#filesystem-constants) देखें।

Windows x64 और Linux x64 पर स्क्रिप्ट, CommonJS और ES मॉड्यूल में नेटवर्क आयात के बिना वैश्विक `fetch` उपलब्ध है। यह JSON, बाइनरी बॉडी, रीडायरेक्ट, रद्दीकरण और 16 KiB बाइट कतारों के साथ क्रमिक पठन का समर्थन करता है। हर प्रतिक्रिया की बॉडी, 401 सहित, पढ़ें या रद्द करें; दोबारा प्रमाणीकरण अनुप्रयोग नियंत्रित करता है। [Fetch उपसमुच्चय और प्रतिक्रिया स्वामित्व](/reference/network#global-fetch) देखें (अंग्रेज़ी में)।

Windows x64 और Linux x64 पर वैश्विक `WebSocket` क्लाइंट बिना इम्पोर्ट के उपलब्ध है। यह ज़रूरत पड़ने पर लिंक होता है। इसमें `ws:`, `wss:`, सबप्रोटोकॉल का चयन और टेक्स्ट व बाइनरी संदेश समर्थित हैं। `wss:` प्रमाणपत्र और होस्टनाम की जाँच करता है। [WebSocket API, सीमाएँ और परीक्षण](/reference/network#global-websocket) (अंग्रेज़ी में) देखें।

`dns` और `node:dns` Linux/Windows x64 पर callback `lookup` देते हैं। [DNS सीमाएँ और PostgreSQL परीक्षण परिणाम](/reference/network#node-dns) देखें।

## अवलोकन

| API                                                                                                                                                                                                                                                                                                   | प्रकार            | टार्गेट                            | संदर्भ                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `setImmediate`/`clearImmediate`, `queueMicrotask`, `performance.now()`                                                                                                                                                                  | ग्लोबल            | सभी आठ नेटिव टार्गेट               | [टाइमर और इवेंट लूप](/hi/reference/host-apis)                                                                      |
| `process`                                                                                                                                                                                                                                                                                             | ग्लोबल            | सभी आठ नेटिव टार्गेट               | [process](/hi/reference/process)                                                                                   |
| `TextEncoder`, `TextDecoder`                                                                                                                                                                                                                                                                          | ग्लोबल            | सभी आठ                             | [फ़ाइल सिस्टम और टेक्स्ट एन्कोडिंग](/hi/reference/fs#textencoder-and-textdecoder)                                  |
| `console.log`                                                                                                                                                                                                                                                                                         | ग्लोबल            | सभी आठ                             | स्टैंडर्ड आउटपुट में UTF-8 लिखता है                                                                                |
| `console.error`, `console.warn`                                                                                                                                                                                                                                                                       | ग्लोबल            | सभी आठ                             | स्टैंडर्ड एरर में UTF-8 लिखता है (`console.info`, `console.debug`: स्टैंडर्ड आउटपुट)                               |
| `nona:process`, `node:process`                                                                                                                                                                                                                                                                        | मॉड्यूल           | सभी आठ नेटिव टार्गेट               | [process](/hi/reference/process)                                                                                   |
| `node:stream`, `stream`, `nona:stream`, `node:stream/promises`, `node:stream/consumers`, `node:stream/web`                                                                                                                                                                                            | मॉड्यूल           | सभी आठ नेटिव टार्गेट               | [स्ट्रीम और स्टैंडर्ड I/O](/hi/reference/process)                                                                  |
| `node:zlib`, `zlib`, `nona:zlib`                                                                                                                                                                                                                                                                      | मॉड्यूल           | सभी आठ नेटिव टार्गेट               | [zlib](/reference/host-apis#zlib)                                                                                  |
| `nona:json`                                                                                                                                                                                                                                                                                           | मॉड्यूल           | सभी आठ नेटिव टार्गेट               | [JSON to bytes](/reference/host-apis#json-to-utf-8-bytes)                                                          |
| `nona:fs`, `node:fs`, `node:fs/promises`                                                                                                                                                                                                                                                              | मॉड्यूल           | सभी आठ                             | [फ़ाइल सिस्टम और टेक्स्ट एन्कोडिंग](/hi/reference/fs)                                                              |
| `node:async_hooks`, `nona:async_hooks`                                                                                                                                                                                                                                                                | मॉड्यूल           | सभी आठ                             | मैनुअल async रिसोर्स, हुक और लोकल कॉन्टेक्स्ट स्टोरेज; नेटिव रिसोर्स हुक और GC द्वारा नष्ट करना उत्पन्न नहीं होते। |
| `node:events`, `events`, `nona:events`                                                                                                                                                                                                                                                                | मॉड्यूल           | सभी आठ                             | [EventEmitter और असिंक्रोनस इवेंट हेल्पर](/reference/host-apis#events)                                             |
| `node:path`, `path`, `node:path/posix`, `node:path/win32`                                                                                                                                                                                                                                             | मॉड्यूल           | सभी आठ                             | [पाथ](/hi/reference/host-apis#paths-node-path)                                                                     |
| `nona:http`, `node:http`, `node:https`, `nona:net`, `node:net`, `node:string_decoder`                                                                                                                                                                                                                 | मॉड्यूल           | Windows, Linux                     | [नेटवर्किंग (अंग्रेज़ी)](/reference/network)                                                                       |
| `node:child_process`, `child_process`, `nona:child_process`                                                                                                                                                                                                                                           | मॉड्यूल           | सभी आठ नेटिव टार्गेट               | [चाइल्ड प्रोसेस](/reference/host-apis#child-processes)                                                             |
| `URL`, `URLSearchParams`, `node:url`, `url`                                                                                                                                                                                                                                                           | ग्लोबल और मॉड्यूल | सभी आठ                             | [URL](/hi/reference/host-apis#url)                                                                                 |
| `node:os`, `node:tty`, `node:util`, `node:util/types`, `node:assert`, `node:assert/strict`, `node:crypto`, `node:querystring`, `node:timers`, `node:timers/promises`, `node:perf_hooks`, `node:module`, `node:worker_threads`, `node:tls`, `node:http2`, `node:zlib` (और प्रीफ़िक्स के बिना उनके नाम) | मॉड्यूल           | सभी आठ                             | [Node.js सहायक मॉड्यूल](/hi/reference/host-apis#nodejs-support-modules)                                            |
| `node:buffer`, `buffer`, `nona:buffer`, `Buffer`, `Blob`, `File`                                                                                                                                                                                                                                      | ग्लोबल और मॉड्यूल | सभी आठ                             | [Buffer और बाइनरी डेटा](/reference/host-apis#buffer-and-binary-data)                                               |
| `nona:ffi`                                                                                                                                                                                                                                                                                            | मॉड्यूल           | Windows (DLL), सभी आठ (सिस्टम कॉल) | [नेटिव फ़ंक्शन (FFI)](/hi/reference/ffi)                                                                           |
| `nona:win32`                                                                                                                                                                                                                                                                                          | मॉड्यूल           | Windows                            | नीचे और [FFI](/hi/reference/ffi#nona-win32) में                                                                    |

## नियम

- ग्लोबल स्क्रिप्ट और मॉड्यूल दोनों में उपलब्ध हैं।
- बिल्ट-इन मॉड्यूल मॉड्यूल कोड (`.mjs` या `--module`) से इम्पोर्ट किए जा सकते हैं, CommonJS मॉड्यूल से `require` किए जा सकते हैं (`require('fs')`, `require('node:fs')`), और स्क्रिप्ट से लिटरल `import()` के साथ लोड किए जा सकते हैं। FFI डिक्लेरेशन (`define`) मॉड्यूल कोड में होने चाहिए।
- समर्थित Node मॉड्यूल: `node:fs`, `node:process`, `node:path` (`path` उपनाम), `node:events` (`events`/`nona:events` उपनाम), `node:async_hooks` (`nona:async_hooks` उपनाम), और `node:stream`, `node:stream/promises`, `node:stream/consumers`, `node:zlib`, `node:buffer` (`buffer`/`nona:buffer` उपनाम)। ग्लोबल `Buffer`, `Blob`, `File`, `URL`, `URLSearchParams` और `crypto` उपलब्ध हैं। नेटवर्किंग के लिए `node:http`, `node:net` और `node:string_decoder` उपलब्ध हैं, और [npm पैकेजों](/reference/npm) के लिए `node:os`, `node:tty`, `node:util`, `node:url`, `node:assert`, `node:crypto`, `node:querystring`, `node:timers`, `node:perf_hooks`, `node:module`, `node:worker_threads` और `node:https`, `node:tls`, `node:http2`।
- `nona:win32` और DLL डिक्लेरेशन के लिए Windows x64 या ARM64 चाहिए; सिस्टम कॉल डिक्लेरेशन चुने गए Linux, Darwin या BSD कर्नेल का उपयोग करते हैं।

## `nona:win32` {#nona-win32}

[`nona:ffi`](/hi/reference/ffi) पर आधारित तैयार डिक्लेरेशन। हर फ़ंक्शन एक नेटिव थंक है: आर्ग्युमेंट उसी तरह बदले जाते हैं जैसा [सिग्नेचर टाइप](/hi/reference/ffi#signatures) के लिए बताया गया है।

### user32

| एक्सपोर्ट                     | सिग्नेचर                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MessageBoxW`                 | `i32(ptr hwnd, wstr text, wstr caption, u32 type)`                                                          |
| `GetSystemMetrics`            | `i32(i32 index)`                                                                                            |
| `SystemParametersInfoW`       | `bool(u32 action, u32 param, wstr value, u32 flags)` — `SPI_SETDESKWALLPAPER` जैसे स्ट्रिंग पैरामीटर के लिए |
| `SystemParametersInfoBufferW` | `bool(u32 action, u32 param, buf value, u32 flags)` — `SPI_GETDESKWALLPAPER` जैसे बफ़र पैरामीटर के लिए      |

### kernel32

| एक्सपोर्ट             | सिग्नेचर                                            |
| --------------------- | --------------------------------------------------- |
| `CreateMutexW`        | `ptr(ptr attributes, bool initialOwner, wstr name)` |
| `ReleaseMutex`        | `bool(ptr mutex)`                                   |
| `CloseHandle`         | `bool(ptr handle)`                                  |
| `GetModuleFileNameW`  | `u32(ptr module, buf path, u32 size)`               |
| `GetCurrentProcessId` | `u32()`                                             |

### advapi32

| एक्सपोर्ट          | सिग्नेचर                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `RegCreateKeyExW`  | `i32(ptr key, wstr subKey, u32 reserved, ptr class, u32 options, u32 access, ptr security, buf result, buf disposition)` |
| `RegOpenKeyExW`    | `i32(ptr key, wstr subKey, u32 options, u32 access, buf result)`                                                         |
| `RegSetValueExW`   | `i32(ptr key, wstr name, u32 reserved, u32 type, buf data, u32 size)`                                                    |
| `RegQueryValueExW` | `i32(ptr key, wstr name, ptr reserved, buf type, buf data, buf size)`                                                    |
| `RegDeleteValueW`  | `i32(ptr key, wstr name)`                                                                                                |
| `RegDeleteKeyW`    | `i32(ptr key, wstr subKey)`                                                                                              |
| `RegCloseKey`      | `i32(ptr key)`                                                                                                           |

### कॉन्स्टेंट

| एक्सपोर्ट                                                       | मान                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------- |
| `HKEY_CLASSES_ROOT`, `HKEY_CURRENT_USER`, `HKEY_LOCAL_MACHINE`  | पूर्वनिर्धारित रजिस्ट्री key (sign-extended हैंडल के रूप में) |
| `KEY_READ`, `KEY_WRITE`, `KEY_ALL_ACCESS`                       | `0x20019`, `0x20006`, `0xF003F`                               |
| `REG_SZ`, `REG_DWORD`                                           | `1`, `4`                                                      |
| `ERROR_SUCCESS`, `ERROR_FILE_NOT_FOUND`, `ERROR_ALREADY_EXISTS` | `0`, `2`, `183`                                               |
| `SPI_GETDESKWALLPAPER`, `SPI_SETDESKWALLPAPER`                  | `0x73`, `0x14`                                                |
| `SPIF_UPDATEINIFILE`, `SPIF_SENDCHANGE`                         | `1`, `2`                                                      |
| `MB_OK`, `MB_ICONERROR`, `MB_ICONINFORMATION`                   | `0`, `0x10`, `0x40`                                           |
| `MAX_PATH`                                                      | `260`                                                         |

### सहायक फ़ंक्शन

| एक्सपोर्ट                | विवरण                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| `lastError()`            | सबसे हाल की FFI कॉल के ठीक बाद सहेजा गया `GetLastError()` (`nona:ffi` से री-एक्सपोर्ट)।       |
| `wideString(text)`       | उन `buf` पैरामीटर के लिए NUL-terminated `Uint16Array` जो UTF-16 स्ट्रिंग की अपेक्षा करते हैं। |
| `fromWideString(buffer)` | NUL-terminated UTF-16 बफ़र को डिकोड करता है।                                                  |
| `readHandle(buffer)`     | वह हैंडल (उदाहरण के लिए `HKEY`) पढ़ता है जिसे किसी फ़ंक्शन ने 8-बाइट बफ़र में लिखा है।        |

जो फ़ंक्शन सूची में नहीं हैं, उन्हें [`nona:ffi`](/hi/reference/ffi) के `define` से ख़ुद घोषित करें।

## `node:buffer`, `buffer`, `nona:buffer`

ये उपनाम ग्लोबल `Buffer`, `Blob` और `File` कंस्ट्रक्टर, बाइट वैलिडेटर, base64 हेल्पर, ट्रांसकोडिंग, इंस्पेक्शन सेटिंग और कॉन्स्टेंट एक्सपोर्ट करते हैं। Blob की बाइट और टेक्स्ट स्ट्रीम, BYOB रीडर और ऑब्जेक्ट URL का रजिस्ट्रेशन उपलब्ध हैं। सामान्य URL पार्सिंग ग्लोबल [`URL`](/hi/reference/host-apis#url) करता है; मनमानी Web Stream बनाना अब भी एक अलग डिपेंडेंसी API है। देखें [बाइनरी डेटा](/reference/host-apis#buffer-and-binary-data) और [चलाने योग्य उदाहरण](https://github.com/40oleg/nona/blob/main/site/samples/buffer.mjs)।

## `nona:gui` — Ubuntu native desktop

`nona:gui` provides experimental native GTK windows, retained layout/drawing, buttons, text entry, toggles, focus/shortcuts and asynchronous system folder selection on Ubuntu 24.04 x64 with GTK 4.14. See the shared English [API and installation contract](/reference/gui), [retained API](/reference/gui-elements) and [two-screen example](/examples/gui). Hosted X11/Wayland receipts at scales 1/2 and a live scale change remain pending; stock Ubuntu 20.04 dependencies are unsupported.
