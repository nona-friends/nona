# Nona

**Nona — компилятор ahead-of-time, который превращает JavaScript (ES2020 с документированными исключениями) в небольшие самостоятельные исполняемые файлы для Windows, Linux, macOS, FreeBSD и OpenBSD.**

[Документация](https://nona-friends.github.io/nona/) (англ.) · [Песочница](https://nona-friends.github.io/nona/playground) · [Релизы](https://github.com/nona-friends/nona/releases) · [English](README.md) · [Поддержка языка](https://nona-friends.github.io/nona/guide/language-support) · [Производительность](PERFORMANCE.md) (англ.) · [Изменения](CHANGELOG.md) · [Все документы](docs/README.md)

```sh
$ nona build hello.js -o hello
$ ./hello
Hello, from Nona!
```

В исполняемом файле только машинный код вашей программы и среда выполнения Nona. Внутри нет Node.js, V8 или интерпретатора, а для сборки не нужны C/C++-компилятор и LLVM.

> **Статус:** версия `0.39.0`, экспериментальная. Последний полный аудит Test262 (v0.8.0; позднее его не повторяли): закреплённый Test262 (возможности ES2020 и поддержанные более поздние, например элементы классов ES2022) на Windows x64: language **22436/22492**, built-ins **15868/15933**, Atomics **268/268**, Annex B **996/1016**. Каждый оставшийся отказ разобран на [странице статуса](https://nona-friends.github.io/nona/guide/status). Nona не заменяет Node.js и не проходила аудит безопасности.

## Зачем Nona

- **Маленькие и быстро стартуют.** В замере v0.39.0 на Linux x64 (2026-12-21) hello world весит 1,23 МиБ, запускается за 0,437 мс и использует 1,28 МиБ пиковой памяти. У Node.js запуск занял 18,3 мс и потребовал 47,6 МиБ, у Deno — 13,0 мс, у Bun — 2,08 мс. В файл попадают только достижимые части среды выполнения, включая движок RegExp, таблицы Unicode и встроенные модули ([исключение лишнего кода](docs/builtin-module-pruning.md), [зависимости файловой системы](docs/fs-path-dependencies.md)). [Замер](PERFORMANCE.md#current-release-v0390-against-nodejs-deno-and-bun).
- **Никаких зависимостей при запуске.** Файлы для Windows импортируют системные DLL, необходимые выбранным сервисам. Обычный вывод для Linux/BSD использует прямые вызовы ядра без libc; macOS может использовать системные dyld и libSystem. Явный FFI к разделяемым библиотекам добавляет зависимости от загрузчика и библиотек.
- **Восемь целей с любой машины.** Кросс-компиляция через `--target`; один файл для Linux на каждый процессор работает в Mint, Ubuntu, Debian, Fedora и Alpine.
- **Самосборка.** Компилятор собирает сам себя. Выпущенный `nona` — нативный исполняемый файл, собранный Nona, без Node.js внутри. На Windows и Linux x64 он пересобирает себя во вторую стадию, совпадающую побайтно ([bootstrap](docs/self-hosting.md)).
- **Настоящие программы.** Кроме языка и его стандартной библиотеки: `process`, `fs`, `path`, `Buffer`, события, потоки, таймеры, HTTP-серверы и клиенты, TCP-сокеты и FFI (DLL в Windows, разделяемые библиотеки в Linux и macOS).

## Установка

Скачайте сборку для своей системы из [последнего релиза](https://github.com/nona-friends/nona/releases/latest), распакуйте и запустите `nona --help` (`./nona --help` в Linux, macOS и BSD). В архиве лежат исполняемый файл (`nona.exe` в Windows, `nona` в остальных системах), `LICENSE`, `VERSION`, `README.txt` и `THIRD_PARTY_NOTICES.md`; больше ничего ставить не нужно. В именах архивов ниже `<version>` обозначает версию релиза.

| ОС                          | Сборка в релизе                                                          | Имя цели                     | Формат файлов |
| --------------------------- | ------------------------------------------------------------------------ | ---------------------------- | ------------- |
| Windows x64 / ARM64         | `nona-<version>-win32-x64.zip`, `nona-<version>-win32-arm64.zip`         | `win32-x64`, `win32-arm64`   | PE32+         |
| Linux x64 / ARM64           | `nona-<version>-linux-x64.tar.gz`, `nona-<version>-linux-arm64.tar.gz`   | `linux-x64`, `linux-arm64`   | ELF64         |
| macOS Intel / Apple Silicon | `nona-<version>-darwin-x64.tar.gz`, `nona-<version>-darwin-arm64.tar.gz` | `darwin-x64`, `darwin-arm64` | Mach-O64      |
| FreeBSD / OpenBSD x64       | `nona-<version>-freebsd-x64.tar.gz`, `nona-<version>-openbsd-x64.tar.gz` | `freebsd-x64`, `openbsd-x64` | ELF64         |

В POSIX-системах выполните `chmod +x nona`, если архиватор потерял права. [Песочница в браузере](https://nona-friends.github.io/nona/playground) компилирует и скачивает программы для всех восьми целей без установки.

Чтобы собрать из исходников, нужны Node.js 26 или новее и npm:

```sh
git clone https://github.com/40oleg/nona.git
cd nona
npm ci
npm run build
node dist/cli.js --help
```

## Быстрый старт

```js
// hello.js
function greet(name) {
    return `Hello, ${name}!`;
}

setTimeout(() => console.log(greet("from Nona")), 10);
```

```sh
nona build hello.js -o hello.exe                        # для текущей системы
nona build hello.js -o hello --target linux-x64         # кросс-компиляция для Linux
nona build hello.js -o hello --target darwin-arm64      # кросс-компиляция для Apple Silicon
```

Небольшой HTTP-сервер:

```js
// server.mjs
import http from "nona:http";

http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ path: req.url, time: Date.now() }));
}).listen(8080, () => console.log("listening on http://localhost:8080"));
```

```sh
nona build server.mjs -o server
```

Командная строка:

```text
nona build <input.js|package directory> -o <output> [--target <target>] [--module]
           [--conditions name]... [--full-runtime] [--link part,...] [--print-link]
           [--cache-stats] [--cache-cleanup]
           [--call-stats] [--coverage dir] [--gc-profile path] [--print-asm]
           [--subsystem console|windows] [--icon app.ico] [--manifest app.manifest]
           [--version-info version.json]
nona --help | --version
```

`--gc-profile path` записывает диагностику сборок мусора, видов аллокаций,
выживаемости объектов, памяти и задержек аллокации для
[анализа отдельным скриптом](docs/gc-profiling.md) (англ.).
[Сравнение на GitHub-hosted runner](docs/gc-profile-bench-2026-12-16.md) (англ.)
проверяет накладные расходы off/on и размер без диагностики относительно исходной
версии; результаты измерений пока ожидаются.

Файлы `.mjs` (или `--module`) компилируются как ES-модули вместе со всем, что они импортируют. Входной файл CommonJS компилируется со всем, что он подключает через `require`, а каталог пакета собирает его команду из `"bin"` или модуль `"main"`. `--full-runtime` подключает всю среду выполнения, а не только достижимые части; `--link часть,...` добавляет отдельные части, а `--print-link` показывает, что подключено и почему. `--print-asm` выводит ассемблер x86-64, сгенерированный для собственных функций программы (`-o` тогда можно не указывать). Все параметры описаны в [справочнике CLI](https://nona-friends.github.io/nona/reference/cli), а в каталоге `examples` есть другие программы, например [матричный калькулятор](docs/matrix-calculator.md).

Выходной файл не может заменить ни один файл, успешно прочитанный при компиляции или разрешении пакетов, включая импортируемые и подключаемые через `require` исходники, JSON-модули, файлы `package.json` и явно указанные файлы значка, манифеста или сведений о версии. Проверяются канонические пути и идентичность жёстких ссылок, поэтому защищены и псевдонимы; при отказе существующие файлы сохраняются, а временный выходной файл удаляется.

## Что поддерживается

**Язык: ES2020.** Классы и `super`, генераторы, async-функции и async-генераторы, `for await`, деструктуризация, spread, optional chaining, `??`, BigInt, Symbol, итераторы, proper tail calls, `with` в нестрогом режиме и семантика Annex B. ES-модули с циклами, live bindings, `import.meta` и динамическим `import()` модулей, известных при компиляции. Из более поздних стандартов поддержаны поля, приватные методы и статические блоки классов и `await` верхнего уровня в ES-модулях (ES2022), флаг RegExp `d` с индексами совпадений (ES2022), разделители в числах, логическое присваивание, `Promise.any`/`AggregateError`, `Promise.try`, `Promise.withResolvers`, помощники итераторов (`Iterator`, `Iterator.from`, `map`/`filter`/`take`/`drop`/`flatMap`/`toArray`, …), `Array.fromAsync`, `.at()`, `findLast`/`findLastIndex`, `toSorted`/`toReversed`/`with` у typed arrays (ES2023), `Object.hasOwn`, `Object.groupBy`/`Map.groupBy`, `String.prototype.replaceAll`, `cause` у Error, символы как ключи WeakMap и значения WeakSet (ES2023), `WeakRef`, `FinalizationRegistry`, флаг `v` у RegExp (ES2024), повторяющиеся именованные группы в разных альтернативах, `RegExp.escape` (ES2025), модификаторы шаблона RegExp (`(?i:…)`, ES2025), методы Set ES2025 (`union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`), а также методы копирующего изменения массивов ES2023 `toSorted`, `toReversed`, `toSpliced` и `with`, и числа половинной точности (`Float16Array`, `Math.f16round`, `getFloat16`/`setFloat16` у `DataView`).

**Стандартная библиотека: ES2020.** Object, Function, Array, String, Number, Math, Date, JSON, RegExp (именованные группы, lookbehind, флаги `s`, `u` и `v`, Unicode property escapes, свойства строк), Map, Set, WeakMap, WeakSet, ArrayBuffer, DataView и все typed arrays, SharedArrayBuffer и Atomics (с агентами-потоками), Proxy, Reflect и Promise.

Для шаблонов вроде `/took (\d+)ms/g` метод `RegExp.exec` использует специализированный поиск без промежуточных массивов границ групп. Остальные шаблоны используют общий движок. См. [условия применимости и владение результатами](docs/runtime-memory.md#regexp-capture-result-ownership); замеры производительности на hosted runner ещё не получены.

**`eval` и `Function`** работают, если исходный текст известен при компиляции: строковый литерал, конкатенация литералов или переменная, которой присваиваются только такие константы. Такой код компилируется заранее с полной семантикой прямого и косвенного `eval`. Код, вычисленный во время выполнения, бросает `EvalError`; это единственное намеренное исключение ([контракт](docs/es2020-contract.md)).

**API, совместимые с Node.js.** Они написаны для Nona, а не взяты из Node.js, и покрывают подмножества, описанные по ссылкам. Для HTTP, HTTPS и TCP нужно останавливать запись при `write() === false`, продолжать по `drain` и обрабатывать завершение с error/close; см. [границы буферизации](docs/network.md#write-backpressure).

HTTP-серверы применяют настраиваемые сроки приёма заголовков и всего запроса;
см. [отсчёт времени и обработку ошибок](docs/network.md#server-receive-deadlines).

HTTPS-приложения могут читать сертификат реального соединения через
`X509Certificate` и проверять IP SAN и отпечаток SHA-256, сохраняя проверки TLS;
см. [пример закрепления сертификата и границы доверия](docs/network.md#https-peer-pinning).

На всех восьми целевых платформах `node:crypto` поддерживает генерацию
[ключей AES и HMAC](docs/host-apis.md#secret-keys) и [пар ключей RSA, P-256, P-384 и Ed25519](docs/host-apis.md#asymmetric-keys).
Открытый ключ, полученный из закрытого, хранит только общедоступные данные.
Сборщик мусора освобождает буферы неиспользуемых ключей, но не гарантирует
стирание их содержимого. См. [время жизни ключей и отличия от Node.js](docs/host-apis.md#key-lifetime-and-compatibility).

| Модуль или глобальный объект                                                                                    | Что покрывает                                                                                                                                                                                                                                                                     | Документы                                                                     |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `process`, `node:process`                                                                                       | `argv`, `env`, `cwd`/`chdir`, `exit`, `nextTick`, стандартные потоки ввода-вывода, `hrtime`, `cpuUsage`, `memoryUsage`, сигналы, `kill`, `abort`, `execve` (POSIX), `title`, учётные данные и группы, диагностические отчёты, `getBuiltinModule`, `loadEnvFile`; все восемь целей | [process](docs/process.md)                                                    |
| таймеры                                                                                                         | `setTimeout`, `setInterval`, `setImmediate` и их `clear*`, `queueMicrotask`, `performance.now()`                                                                                                                                                                                  | [host APIs](docs/host-apis.md)                                                |
| `node:events`                                                                                                   | EventEmitter, EventTarget, `AbortController`/`AbortSignal`, помощники асинхронного контекста                                                                                                                                                                                      | [события](docs/host-apis.md#events)                                           |
| `node:async_hooks`                                                                                              | `AsyncLocalStorage` и `AsyncResource`, контекст переносится через промисы, таймеры и микрозадачи                                                                                                                                                                                  | [host APIs](docs/host-apis.md)                                                |
| `node:stream`                                                                                                   | Readable, Writable, Duplex, Transform, pipeline, backpressure, асинхронная итерация, адаптеры Web streams                                                                                                                                                                         | [потоки](docs/host-apis.md#streams)                                           |
| `node:zlib`, `zlib`, `nona:zlib`                                                                                | deflate, inflate, gzip, gunzip и «сырой» DEFLATE: синхронный, callback- и потоковый API, `crc32`; Brotli не поддерживается                                                                                                                                                        | [zlib](docs/host-apis.md#zlib)                                                |
| `node:perf_hooks`, `node:module`, `node:worker_threads`                                                         | `performance` (`now`, `mark`, `measure`, `timeOrigin`); `builtinModules`, `isBuiltin`, `createRequire`; только `isMainThread` (`Worker` бросает `ERR_NONA_UNSUPPORTED`)                                                                                                           | [модули поддержки](docs/host-apis.md#nodejs-support-modules)                  |
| `structuredClone`, `atob`, `btoa`                                                                               | глобальные функции; `structuredClone` копирует обычные данные, коллекции, даты, RegExp и графы буферов/представлений; сохраняет изменяемый размер и общую память, отклоняет Proxy и игнорирует переопределённые флаги RegExp                                                      | [host APIs](docs/host-apis.md)                                                |
| `nona:json`                                                                                                     | `stringifyToBuffer(value, replacer, space)`: `JSON.stringify` сразу в Buffer с UTF-8, без промежуточной строки                                                                                                                                                                    | [JSON to bytes](docs/host-apis.md#json-to-utf-8-bytes)                        |
| `constants`, `node:constants`                                                                                   | константы файловой системы для целевой платформы, экспорт по умолчанию и именованные экспорты; оба псевдонима используют один объект (без констант сигналов, errno и криптографии)                                                                                                | [константы файловой системы](docs/fs.md#filesystem-constants)                 |
| `node:fs`, `node:fs/promises`                                                                                   | операции с файлами и каталогами на всех восьми целях, с колбэками и промисами поверх синхронного ввода-вывода. Бинарный `fs.promises.readFile()` возвращает `Buffer`.                                                                                                             | [файловая система](docs/fs.md)                                                |
| `node:path`                                                                                                     | варианты POSIX и Windows, разбор, разрешение путей, glob                                                                                                                                                                                                                          | [пути](docs/path.md)                                                          |
| `Buffer`, `Blob`, `File`, `node:buffer`                                                                         | хранение байтов, стандартные кодировки, числовой доступ; `TextEncoder`/`TextDecoder`                                                                                                                                                                                              | [двоичные данные](docs/host-apis.md#buffer-and-binary-data)                   |
| `node:http`, `node:net`, `node:tls`, `node:https`, `node:string_decoder`                                        | HTTP/1.1-серверы, клиенты и keep-alive-агенты; TCP-сокеты и серверы; TLS 1.3-клиентские сокеты и https-клиент (Linux и Windows x64; без TLS 1.2, без TLS- и https-серверов)                                                                                                       | [сеть](docs/network.md)                                                       |
| Глобальный `fetch`                                                                                              | HTTP/HTTPS, JSON и двоичные тела, чтение ответов с ошибками, редиректы, отмена и потоковое чтение (Windows/Linux x64; тело нужно прочитать или отменить)                                                                                                                          | [Поддерживаемое подмножество и границы буферов](docs/network.md#global-fetch) |
| `node:dns`, `dns`                                                                                               | Callback `lookup` в Linux/Windows x64; синхронное разрешение имён IPv4, литералы IPv6, локальный отказ для зарезервированных имён `.invalid`                                                                                                                                      | [DNS и проверка PostgreSQL](docs/network.md#nodedns)                          |
| `node:child_process`                                                                                            | `spawn`, `exec`, `execFile` и синхронные варианты, потоки stdio через каналы, `kill`, `cwd`/`env`/`shell` (все восемь целей; без `fork`)                                                                                                                                          | [дочерние процессы](docs/host-apis.md#child-processes)                        |
| `URL`, `URLSearchParams`, `node:url`                                                                            | разбор и сериализация по URL Standard, `fileURLToPath`, `pathToFileURL`                                                                                                                                                                                                           | [URL](docs/host-apis.md#url)                                                  |
| `node:os`, `node:tty`, `node:util`, `node:assert`, `node:crypto`, `node:querystring`, `node:timers/promises`, … | `util.format`/`inspect`/`inherits`/`promisify`/`types.isKeyObject`, `os.EOL`/`homedir`, `tty.isatty`, проверки, ГСЧ, глобальный `crypto`, хеши, HMAC, HKDF, `KeyObject`, генерация пар ключей RSA/EC/Ed25519, JWK, PEM, DER, зашифрованные ключи PKCS#8 и `X509Certificate`       | [вспомогательные модули](docs/host-apis.md#nodejs-support-modules)            |
| `nona:ffi`, `nona:win32`                                                                                        | вызов любых экспортов DLL в Windows, функций разделяемых библиотек (`.so`, `.dylib`) в Linux и macOS, переносимые объявления по ОС                                                                                                                                                | [FFI](docs/ffi.md)                                                            |

**npm-пакеты.** Установите пакеты через npm как обычно и соберите программу: Nona разрешает `node_modules` при компиляции так же, как Node.js (`exports`, `imports`, условия, `main`, `type` из `package.json`, символические ссылки), и компилирует в исполняемый файл модули CommonJS, ES-модули и JSON; `require`, `module.exports`, `require.cache`, циклы и взаимодействие с ES-модулями работают как в Node.js. lodash, chalk, commander, yargs, dayjs, date-fns, marked, js-yaml, semver, uuid, zod и другие проверены на совпадение с Node.js ([npm-пакеты](docs/npm.md)).

**Программы для Windows** могут быть оконными, без консоли (`--subsystem windows`), и содержать иконку, манифест и сведения о версии ([исполняемые файлы Windows](docs/windows-executables.md)).

Цель `win32-x64` также поддерживает [немодальное окно настроек](docs/win32-settings.md)
с флажком, семью вариантами и кнопками Save/Cancel. [Пример](site/samples/settings.win32.mjs)
показывает работу фонового таймера, отмену изменений, повторное открытие и
явное освобождение ресурсов. Windows ARM64 и другие цели отклоняют этот API.

[Выпадающие и видимые списки](docs/gui-elements.md#dropdown-and-visible-list-selection)
поддерживают устойчивые идентификаторы и зависимые варианты выбора;
см. [пример](site/samples/gui-selection.linux.mjs).

Для Ubuntu 24.04 x64 с GTK 4.14 доступен экспериментальный [нативный GTK GUI](docs/gui.md):
сохраняемое дерево строк, столбцов и слоёв, оформление текста и PNG, обрезка,
прокрутка и рисование, нативные кнопки, текстовый ввод, переключатели и
асинхронный выбор папки. Полная проверка на рабочих столах ещё не завершена;
библиотеки GUI подключаются только при использовании модуля.
Асинхронный [выбор файлов с фильтрами](docs/gui.md#asynchronous-filtered-file-selection)
возвращает локальный путь или `null`; есть примеры выбора [медиафайлов](site/samples/gui-media.linux.mjs)
и [моделей](site/samples/gui-model.linux.mjs). GTK использует портал рабочего стола
или свой диалог; представление фильтров зависит от системы.
[Модальное подтверждение](docs/gui.md#asynchronous-modal-confirmation) возвращает
явный результат accept/cancel; по умолчанию выбирается отмена.
Окна поддерживают изменение заголовка, имена значков темы, минимальные логические
размеры и отложенные уведомления об активности; см. [пример](site/samples/gui-metadata.linux.mjs)
и [ограничения рабочего стола](docs/gui.md#metadata-and-top-level-activity).

Многострочный [`textview`](docs/gui-elements.md#multiline-textview) поддерживает
редактируемый и выделяемый текст только для чтения до 65 535 единиц UTF-16,
снимки выделения и добавление текста с обрезкой начала. Отдельный лимит записи
Unicode в буфер обмена — 1 048 576 единиц UTF-16; некорректная запись атомарно
сохраняет прежнее содержимое. Hosted-проверки на рабочих столах ещё предстоят.
В [многострочном примере](site/samples/gui-multiline.linux.mjs) показаны отправка
через Ctrl+Enter, выделяемые журналы, SQL, diff и значения ячеек, пакетное
добавление с обрезкой начала, переход к концу и копирование полного журнала
из модели на 1500 строк при отображении только ограниченного фрагмента.
[Сборка и протокол hosted-проверок](docs/gui.md#multiline-desktop-acceptance-692)
описаны в справочнике.

Нативный элемент `password` передаёт значение приложению через `text`/`input`,
а запросы доступности GTK и копирования получают только маски или пустой текст
([справочник](docs/gui.md#native-password-entry-693)).

Контейнеры поддерживают прокрутку по двум осям колесом и тачпадом, перетаскивание
полос прокрутки, клавиатуру и [уведомления об области просмотра](docs/gui-elements.md#scroll-geometry-and-viewport-notifications).
[`VirtualList`, log and SQL adapters](docs/gui-virtual.md) bound attached rows
with stable keyed focus/selection; see the [99-card sample](site/samples/gui-virtual.linux.mjs).
`Window.inspectControl` читает реальные границы нативного элемента GTK и его
области обрезки независимо от сохраняемой раскладки.
`measureText` возвращает границы текста Pango и базовую линию в логических
пикселях; текст поддерживает переносы, многоточие, выравнивание и цветовые
диапазоны Unicode. [Пример](site/samples/gui-text.linux.mjs) измеряет подписи
и переносит длинные значения.
Элементы сцены поддерживают включаемые события указателя и захват перетаскивания;
`Window.hide()` скрывает окно, сохраняя его сеанс.
Кнопка может объединять изображение и текст в одном нативном элементе с фокусом
и доступным именем ([пример](site/samples/gui-composite.linux.mjs)).
Опубликованный пассивный текст, поддерживаемые роли, имена и состояние выбора
сцены доступны через AT-SPI без дополнительных остановок фокуса; см.
[контракт доступности](docs/gui-elements.md#scene-accessibility).
В [примере](site/samples/gui.linux.mjs) есть экраны служб с журналом и настроек,
локальные ресурсы, нативный ввод и настоящий дочерний процесс со stdout.
Журнал сохраняет последние 28 логических строк; настройка шрифта повторно
используется только в пределах одной записи сцены, см. [справочник](docs/gui-elements.md#text-images-and-assets).
[Команда сборки ELF и установка](docs/gui.md#acceptance-application) описаны в
справочнике. Настроены hosted-проверки X11/Xvfb и Wayland/Weston с масштабами 1/2,
сменой масштаба открытого окна и отдельной проверкой отсутствующих штатных
зависимостей Ubuntu 20.04; результаты нативных запусков ещё ожидаются.

Точное поведение и покрытие тестами — в [матрице поддержки языка](https://nona-friends.github.io/nona/guide/language-support). Неподдерживаемый синтаксис отклоняется при компиляции.

## Производительность

Named own-property reads now use bounded adaptive polymorphic caches; see
the [cache measurements and validation limits](docs/own-read-cache.md) (English).

Сильные стороны Nona — время запуска, размер исполняемого файла и расход памяти. Внутри программы вычисления обычно пока в разы и в десятки раз медленнее JIT V8; сокращение этого разрыва — основная линия [дорожной карты](docs/roadmap.md).

В таблице среднее геометрическое отношения времени Nona / Node.js. Замеры v0.39.0 от 2026-12-21 выполнены на одной облачной машине GitHub с Linux x64, Node.js 26.9.0, Deno 2.9.9 и Bun 1.5.0. Значение меньше 1 означает меньший результат по времени у Nona. Группа запуска включает десять программ корпуса. [Таблицы и методика](PERFORMANCE.md#current-release-v0390-against-nodejs-deno-and-bun).

| Категория                                       | Случаев | Nona / Node |
| ----------------------------------------------- | ------- | ----------- |
| Запуск (hello world, lodash, программы корпуса) | 12      | ×0,1        |
| Вычисления (вызовы, числа, typed arrays)        | 17      | ×2,1        |
| Выделение памяти, объекты и коллекции           | 11      | ≈×1,4       |
| Строки, RegExp и JSON                           | 26      | ×2,6        |
| Ввод-вывод и цикл событий                       | 5       | ×2,4        |
| Реальные программы                              | 11      | ×7,7        |
| Are-We-Fast-Yet, установившийся режим           | 14      | ×13         |
| Benchmarks Game, весь процесс                   | 9       | ×8,9        |

Для HTTP-сравнения 2026-12-21 на той же машине запускали одну программу с Node.js v26.9.0 и Nona v0.39.0. В таблице медиана пяти трёхсекундных запусков wrk с 32 соединениями после прогрева. Сервер и генератор закреплены за разными процессорами. [Все сценарии и исходные измерения](PERFORMANCE.md#release-http-server-v0390).

| Сценарий                   | Node.js, запр./с | Nona, запр./с | Nona / Node | RSS Node.js / Nona, МиБ |
| -------------------------- | ---------------- | ------------- | ----------- | ----------------------- |
| hello (keep-alive)         | 114,0k           | 156,5k        | ×1,37       | 99 / 19                 |
| ответ JSON                 | 109,9k           | 125,2k        | ×1,14       | 98 / 19                 |
| 10 заголовков, 5 заданных  | 89,0k            | 109,9k        | ×1,23       | 92 / 25                 |
| новое соединение на запрос | 44,3k            | 43,5k         | ×0,98       | 149 / 19                |
| тело запроса 16 КиБ        | 73,8k            | 83,0k         | ×1,12       | 114 / 19                |
| ответ 64 КиБ               | 40,6k            | 63,7k         | ×1,57       | 141 / 19                |

[PERFORMANCE.md](PERFORMANCE.md) содержит полное сравнение и ограничения, включая ошибку импорта lodash в Deno. [Сравнение с оптимизированным C++](docs/perf-cpp.md) — отдельное историческое измерение от 2026-10-20.

## Как это устроено

```text
исходный JavaScript (скрипт или граф модулей)
      │
      ▼
 лексер → парсер → ранние ошибки и связывание областей → eval/Function при компиляции
                                                         │
                                                         ▼
                                  понижение в IR → генерация кода x86-64/AArch64
                                                         │
                                                         ▼
              среда выполнения (нативный код + JS-прелюдии) → линкер PE32+/ELF64/Mach-O64
```

Компилятор написан на TypeScript. Разработка и bootstrap идут на Node.js, а выпущенный компилятор — тот же код, скомпилированный самой Nona. Среда выполнения написана на ассемблерном DSL и JavaScript-прелюдиях: значения и объекты с inline-кэшами, точный неперемещающий сборщик мусора mark-and-sweep с ленивой очисткой, строки UTF-16, исключения с перехватываемым `RangeError` при переполнении стека, очередь заданий, цикл событий, который ждёт таймеры и сокеты, и host API.

Node CLI по умолчанию сохраняет и повторно использует результаты разбора,
проверенного разрешения модулей, локального связывания, IR и безопасные машинные
фрагменты x64 отдельно от образов среды выполнения. `--cache-stats` выводит JSON
с попаданиями, промахами, причинами инвалидации и прочитанными байтами по стадиям.
`NONA_CACHE=0` отключает дисковый кэш, `NONA_CACHE_DIR` задаёт его расположение.
Лимит записи по умолчанию — 64 МиБ. `--cache-cleanup` выполняет ограниченную очистку:
до 512 просмотренных и 64 удалённых записей, возраст семь дней, бюджет просмотренной
порции 256 МиБ. Это не общая квота диска. Связывание графа и анализ условий
оптимизации всей программы выполняются заново; изменения могут консервативно
инвалидировать потребителей. Встраиваемый компилятор включает повторное использование
через `CompileOptions.frontendCache` и `CompileOptions.emissionCache`.
См. [управление, ограничения и гарантии](docs/incremental-cache.md) и
[протокол для 10/100/256/1 000 модулей](bench/README.md#incremental-compiler-matrix-740)
(на английском). [Локальные замеры](bench/compiler/baselines/2026-12-20-incremental.md)
служат ограниченной проверкой; полная проверка на hosted-раннерах ещё не выполнена.

## Ограничения

- `eval`, `Function`, `GeneratorFunction` и `AsyncFunction` требуют исходный текст, известный при компиляции.
- Более поздние возможности поддерживаются по отдельности; список выше не означает полной поддержки новых редакций ECMAScript.
- Модули Node.js вне таблицы выше (`dgram`, `readline`, `vm`, …), воркеры `worker_threads`, Brotli и `fork()` (`node:http2` загружается, но его функции бросают исключение), npm-пакеты, которым они нужны, нативные аддоны и браузерные API недоступны. `Intl` собственный и знает только локаль `en`/`en-US` ([docs/intl.md](docs/intl.md)). Сеть работает в Linux и Windows; TLS и https только клиентские и только TLS 1.3, см. [сеть](docs/network.md#security-limitations).
- Обычные вычисления намного медленнее, чем в JIT.
- Общая совместимость npm и платформ не подтверждена; см. [аудит полноты](docs/completeness-audit.md) (v0.20.0, англ.) и [запись независимого ревью](docs/completeness-review.md#step-6-final-independent-review).

## Разработка

```sh
npm run check            # сборка и модульные тесты
npm run format           # форматирование исходников Prettier (проверяется в CI)
npm run check:programs   # сравнение 1000 самостоятельных программ с Node.js
npm run compare          # компиляция примеров совместимости и сравнение с Node.js
```

Тесты компилируют и запускают настоящие исполняемые файлы, многие в режиме GC stress (сборка мусора при каждом выделении памяти), и сравнивают вывод с Node.js. CI прогоняет их на всех восьми целях, включая гостевые FreeBSD и OpenBSD, и проверяет, что нативный компилятор пересобирает сам себя. Аудиты Test262 запускаются через `scripts/test262-audit.ps1` (Windows) и `scripts/test262-audit.sh` (Linux); см. [Test262](docs/test262.md). [Корпус программ](programs/README.md) содержит 1000 небольших приложений с записанными результатами.

[Прототип доказательств Lean](docs/formal-verification.md) проверяет отдельные правила перемещения IR и модель оптимизатора удаления мёртвых перемещений (`npm run check:proofs`, нужны Lean/elan). Производственный компилятор пока не верифицирован формально. Политика описывает будущее доказательство соответствия производственному коду и числовые доказательства; сами эти доказательства ещё не добавлены.

```text
src/frontend       лексер, парсер, ранние ошибки, связывание областей, eval/Function при компиляции, встроенные модули
src/ir             промежуточное представление, понижение и анализ живости
src/backend        генерация кода x86-64 и AArch64; линкеры PE32+, ELF64 и Mach-O64; адаптеры ОС
src/runtime        нативная среда выполнения; TypeScript-часть JavaScript-прелюдий
src/lib            JavaScript, попадающий в исполняемые файлы: прелюдии и тела модулей node:* (.js)
tests              модульные, интеграционные, нативные и сравнительные тесты
programs           корпус из 1000 программ
examples           примеры программ
```

Правила участия для людей и агентов — в [AGENTS.md](AGENTS.md).

## Безопасность

Nona не проходила аудит безопасности. Не компилируйте недоверенный код и не считайте собранные файлы песочницей: они работают с теми же правами, что и любая другая нативная программа, а через FFI можно вызвать любую DLL или разделяемую библиотеку.

## Лицензия

[MIT](LICENSE). Сторонние уведомления — в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Включайте оба файла при распространении программ, собранных Nona: общая среда выполнения содержит форматирование чисел в недесятичных системах счисления и вычисление кубического корня, к которым относятся эти уведомления, поддержка RegExp и Intl импортирует сгенерированные данные Unicode, а результат для ARM64 также использует программные функции логарифма и экспоненты.
