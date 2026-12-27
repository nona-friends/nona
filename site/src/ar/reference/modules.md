# الوحدات المدمجة والكائنات العامة

[تدقيق الاكتمال](/reference/completeness-audit) (بالإنجليزية) يوثّق حدود واجهات API وعينات محدودة على Windows x64 وعينات Linux x64 جرى تجميعها على Windows وتشغيلها في WSL2، والمقارنات والمخاطر وخطة مرتبة حسب الأولوية. يتضمن [سجل المراجعة المستقلة](https://github.com/40oleg/nona/blob/main/docs/completeness-review.md#step-6-final-independent-review) الحكم النهائي والفحوص المعاد تنفيذها والقيود المتبقية.

تعمل برامج Nona دون Node.js. واجهات المضيف أدناه جزء من المترجم: بيئة التشغيل الأصلية ومقدّمات JavaScript الصغيرة تُترجَم في كل ملف تنفيذي، والوحدات المدمجة تُترجَم حين يستوردها البرنامج.

يشترك `constants` و`node:constants` في مثيل واحد ويوفران ثوابت نظام الملفات للمنصة المستهدفة، بتصدير افتراضي وتصديرات مسماة على الأهداف الثمانية. لا تتوفر ثوابت الإشارات أو errno أو التشفير؛ راجع [المرجع الإنجليزي](/reference/fs#filesystem-constants).

يتوفر `fetch` العام دون استيراد وحدات الشبكة على Windows x64 وLinux x64 في البرامج النصية وCommonJS ووحدات ES. يدعم JSON والأجسام الثنائية وإعادة التوجيه والإلغاء والقراءة التدريجية بطوابير بايتات حجمها 16 KiB. يجب استهلاك كل جسم استجابة أو إلغاؤه، بما في ذلك 401؛ ويتحكم التطبيق في إعادة المصادقة. راجع [مجموعة Fetch المدعومة وملكية الاستجابة](/reference/network#global-fetch) (بالإنجليزية).

يتوفر العميل العام `WebSocket` دون استيراد على Windows x64 وLinux x64. يُربَط عند الحاجة ويدعم `ws:` و`wss:` والتفاوض على البروتوكول الفرعي والرسائل النصية والثنائية. يتحقق `wss:` من الشهادة واسم المضيف. راجع [واجهة WebSocket وحدودها واختباراتها](/reference/network#global-websocket) (بالإنجليزية).

توفر `dns` و`node:dns` الدالة `lookup` باستدعاء راجع على Linux/Windows x64. راجع [حدود DNS ونتائج PostgreSQL](/reference/network#node-dns).

## نظرة عامة

| الواجهة                                                                                                                                                                                                                                                                                   | النوع       | المنصات                                             | المرجع                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `setTimeout` و`setInterval` و`clearTimeout` و`clearInterval` و`setImmediate`/`clearImmediate`, `queueMicrotask` و`performance.now()`                                                                                                                                                      | عامة        | المنصات الثماني جميعها                              | [المؤقتات وحلقة الأحداث](/ar/reference/host-apis)                                                                  |
| `process`                                                                                                                                                                                                                                                                                 | عام         | المنصات الثماني جميعها                              | [process](/ar/reference/process)                                                                                   |
| `TextEncoder` و`TextDecoder`                                                                                                                                                                                                                                                              | عامة        | المنصات الثماني جميعها                              | [نظام الملفات وترميز النصوص](/ar/reference/fs#textencoder-and-textdecoder)                                         |
| `console.log`                                                                                                                                                                                                                                                                             | عام         | المنصات الثماني جميعها                              | يكتب UTF-8 إلى المخرج القياسي                                                                                      |
| `console.error` و`console.warn`                                                                                                                                                                                                                                                           | عام         | المنصات الثماني جميعها                              | يكتب UTF-8 إلى مخرج الأخطاء القياسي (`console.info` و`console.debug`: المخرج القياسي)                              |
| `nona:process` و`node:process`                                                                                                                                                                                                                                                            | وحدات       | المنصات الثماني جميعها                              | [process](/ar/reference/process)                                                                                   |
| `nona:fs` و`node:fs` و`node:fs/promises`                                                                                                                                                                                                                                                  | وحدات       | المنصات الثماني جميعها                              | [نظام الملفات وترميز النصوص](/ar/reference/fs)                                                                     |
| `node:async_hooks`, `nona:async_hooks`                                                                                                                                                                                                                                                    | وحدات       | المنصات الثماني جميعها                              | Manual async resources, hooks and local context storage; native resource hooks and GC destruction are not emitted. |
| `node:events`, `events`, `nona:events`                                                                                                                                                                                                                                                    | وحدات       | المنصات الثماني جميعها                              | [EventEmitter and asynchronous event helpers](/reference/host-apis#events)                                         |
| `nona:json`                                                                                                                                                                                                                                                                               | وحدات       | المنصات الثماني جميعها                              | [JSON to bytes](/reference/host-apis#json-to-utf-8-bytes)                                                          |
| `node:path`, `path`, `node:path/posix`, `node:path/win32`                                                                                                                                                                                                                                 | وحدات       | المنصات الثماني جميعها                              | [Paths](/ar/reference/host-apis#paths-node-path)                                                                   |
| `nona:http` و`node:http` و`node:https` و`nona:net` و`node:net` و`node:string_decoder`                                                                                                                                                                                                     | وحدات       | Windows وLinux                                      | [الشبكات (بالإنجليزية)](/reference/network)                                                                        |
| `node:child_process`, `child_process`, `nona:child_process`                                                                                                                                                                                                                               | وحدات       | المنصات الثماني جميعها                              | [عمليات فرعية](/reference/host-apis#child-processes)                                                               |
| `URL` و`URLSearchParams` و`node:url` و`url`                                                                                                                                                                                                                                               | عامة ووحدة  | الثماني جميعها                                      | [URL](/ar/reference/host-apis#url)                                                                                 |
| `node:os`, `node:tty`, `node:util`, `node:util/types`, `node:assert`, `node:assert/strict`, `node:crypto`, `node:querystring`, `node:timers`, `node:timers/promises`, `node:perf_hooks`, `node:module`, `node:worker_threads`, `node:tls`, `node:http2`, `node:zlib` (وأسماؤها دون بادئة) | وحدات       | الثماني جميعها                                      | [وحدات دعم Node.js](/ar/reference/host-apis#nodejs-support-modules)                                                |
| `node:buffer` و`buffer` و`nona:buffer` و`Buffer` و`Blob` و`File`                                                                                                                                                                                                                          | عامة ووحدات | المنصات الثماني جميعها                              | [Buffer والبيانات الثنائية](/reference/host-apis#buffer-and-binary-data)                                           |
| `nona:ffi`                                                                                                                                                                                                                                                                                | وحدة        | Windows ‏(DLL)، والمنصات الثماني (استدعاءات النظام) | [الدوال الأصلية (FFI)](/ar/reference/ffi)                                                                          |
| `nona:win32`                                                                                                                                                                                                                                                                              | وحدة        | Windows                                             | أدناه وفي [FFI](/ar/reference/ffi#nona-win32)                                                                      |

## القواعد

- الكائنات العامة متاحة في السكربتات والوحدات.
- يمكن استيراد الوحدات المدمجة من شيفرة الوحدات (`.mjs` أو `--module`)، وطلبها عبر `require` من وحدات CommonJS ‏(`require('fs')` و`require('node:fs')`)، وتحميلها من السكربتات عبر `import()` حرفي. ويجب أن تكون تصريحات FFI ‏(`define`) في شيفرة وحدة.
- وحدات Node المدعومة: `node:fs` و`node:fs/promises` و`node:process` و`node:path` (الاسم البديل `path`) و`node:events` (الأسماء البديلة `events`/`nona:events`) و`node:async_hooks` (الاسم البديل `nona:async_hooks`)، إضافةً إلى `node:stream` و`node:stream/promises` و`node:stream/consumers`, `node:stream/web` و`node:buffer` (الأسماء البديلة `buffer`/`nona:buffer`). الكائنات العامة `Buffer` و`Blob` و`File` و`URL` و`URLSearchParams` و`crypto` متاحة. وتتاح `node:http` و`node:net` و`node:string_decoder` للشبكات، و`node:os` و`node:tty` و`node:util` و`node:url` و`node:assert` و`node:crypto` و`node:querystring` و`node:timers` و`node:perf_hooks` و`node:module` و`node:worker_threads` و و`node:https` و`node:tls` و`node:http2` و`node:zlib` من أجل [حزم npm](/reference/npm).
- لا تُترجَم `nona:win32` وتصريحات DLL إلا للمنصة `win32-x64`، ولا تُترجَم تصريحات استدعاءات النظام إلا للمنصة `linux-x64`.

## `nona:win32` {#nona-win32}

تصريحات جاهزة مبنية على [`nona:ffi`](/ar/reference/ffi). كل دالة هي دالة وسيطة أصلية (thunk): تُحوَّل الوسائط كما هو موصوف في [أنواع التوقيعات](/ar/reference/ffi#signatures).

### user32

| التصدير                       | التوقيع                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `MessageBoxW`                 | `i32(ptr hwnd, wstr text, wstr caption, u32 type)`                                                |
| `GetSystemMetrics`            | `i32(i32 index)`                                                                                  |
| `SystemParametersInfoW`       | `bool(u32 action, u32 param, wstr value, u32 flags)`: للمعاملات النصية مثل `SPI_SETDESKWALLPAPER` |
| `SystemParametersInfoBufferW` | `bool(u32 action, u32 param, buf value, u32 flags)`: لمعاملات المخازن مثل `SPI_GETDESKWALLPAPER`  |

### kernel32

| التصدير               | التوقيع                                             |
| --------------------- | --------------------------------------------------- |
| `CreateMutexW`        | `ptr(ptr attributes, bool initialOwner, wstr name)` |
| `ReleaseMutex`        | `bool(ptr mutex)`                                   |
| `CloseHandle`         | `bool(ptr handle)`                                  |
| `GetModuleFileNameW`  | `u32(ptr module, buf path, u32 size)`               |
| `GetCurrentProcessId` | `u32()`                                             |

### advapi32

| التصدير            | التوقيع                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `RegCreateKeyExW`  | `i32(ptr key, wstr subKey, u32 reserved, ptr class, u32 options, u32 access, ptr security, buf result, buf disposition)` |
| `RegOpenKeyExW`    | `i32(ptr key, wstr subKey, u32 options, u32 access, buf result)`                                                         |
| `RegSetValueExW`   | `i32(ptr key, wstr name, u32 reserved, u32 type, buf data, u32 size)`                                                    |
| `RegQueryValueExW` | `i32(ptr key, wstr name, ptr reserved, buf type, buf data, buf size)`                                                    |
| `RegDeleteValueW`  | `i32(ptr key, wstr name)`                                                                                                |
| `RegDeleteKeyW`    | `i32(ptr key, wstr subKey)`                                                                                              |
| `RegCloseKey`      | `i32(ptr key)`                                                                                                           |

### الثوابت

| التصدير                                                         | القيمة                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `HKEY_CLASSES_ROOT` و`HKEY_CURRENT_USER` و`HKEY_LOCAL_MACHINE`  | مفاتيح السجل المعرَّفة مسبقًا (كمقابض موسَّعة الإشارة) |
| `KEY_READ` و`KEY_WRITE` و`KEY_ALL_ACCESS`                       | `0x20019` و`0x20006` و`0xF003F`                        |
| `REG_SZ` و`REG_DWORD`                                           | `1` و`4`                                               |
| `ERROR_SUCCESS` و`ERROR_FILE_NOT_FOUND` و`ERROR_ALREADY_EXISTS` | `0` و`2` و`183`                                        |
| `SPI_GETDESKWALLPAPER` و`SPI_SETDESKWALLPAPER`                  | `0x73` و`0x14`                                         |
| `SPIF_UPDATEINIFILE` و`SPIF_SENDCHANGE`                         | `1` و`2`                                               |
| `MB_OK` و`MB_ICONERROR` و`MB_ICONINFORMATION`                   | `0` و`0x10` و`0x40`                                    |
| `MAX_PATH`                                                      | `260`                                                  |

### الدوال المساعدة

| التصدير                  | الوصف                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `lastError()`            | قيمة `GetLastError()` الملتقطة مباشرةً بعد آخر استدعاء FFI (مُعاد تصديرها من `nona:ffi`). |
| `wideString(text)`       | ‏`Uint16Array` منتهية بـ NUL لمعاملات `buf` التي تتوقع سلسلة UTF-16.                      |
| `fromWideString(buffer)` | تفك ترميز مخزن UTF-16 منتهٍ بـ NUL.                                                       |
| `readHandle(buffer)`     | تقرأ مقبضًا (مثل `HKEY`) كتبته دالة في مخزن بحجم 8 بايت.                                  |

أما الدوال غير المدرجة فصرّح عنها بنفسك باستخدام `define` من [`nona:ffi`](/ar/reference/ffi).

## `node:buffer`, `buffer`, `nona:buffer`

تصدّر هذه الأسماء البديلة المُنشئات العامة `Buffer` و`Blob` و`File`، ومدقّقات البايتات، وأدوات base64، والتحويل بين الترميزات، وإعدادات الفحص، والثوابت. وتتاح تدفقات البايتات والنصوص لـ Blob، وقارئات BYOB، وتسجيل عناوين URL للكائنات وحلّها. أما التحليل العام لعناوين URL فيتولاه الكائن العام [`URL`](/ar/reference/host-apis#url)؛ ويبقى إنشاء Web Streams اعتباطية واجهةً تابعة منفصلة. راجع [البيانات الثنائية (بالإنجليزية)](/reference/host-apis#buffer-and-binary-data) و[المثال القابل للتشغيل](https://github.com/40oleg/nona/blob/main/site/samples/buffer.mjs).

## `nona:gui` — Ubuntu native desktop

`nona:gui` provides experimental native GTK windows, retained layout/drawing, buttons, text entry, toggles, focus/shortcuts and asynchronous system folder selection on Ubuntu 24.04 x64 with GTK 4.14. See the shared English [API and installation contract](/reference/gui), [retained API](/reference/gui-elements) and [two-screen example](/examples/gui). Hosted X11/Wayland receipts at scales 1/2 and a live scale change remain pending; stock Ubuntu 20.04 dependencies are unsupported.
