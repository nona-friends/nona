# Командная строка

## Синтаксис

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

Эти аргументы принимает выпущенный исполняемый файл `nona`. В клоне репозитория запускайте `node dist/cli.js …`; после `npm link` та же команда доступна как `nona`.

## Параметры

| Параметр             | Значение                                 | Описание                                                                                                                                                                                                                                                                                 |
| -------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-o`                 | путь                                     | Выходной файл. Обязателен. Недостающие каталоги создаются.                                                                                                                                                                                                                               |
| `--target`           | [Платформы](/reference/native-platforms) | PE32+, ELF64 или Mach-O64; по умолчанию ОС и CPU хоста.                                                                                                                                                                                                                                  |
| `--gc-profile`       | path                                     | Native GC events; [format and reporter](/reference/cli#gc-profiling) (English).                                                                                                                                                                                                          |
| `--module`           | —                                        | Компилировать вход как ES-модуль. Файлы с окончанием `.mjs` — модули автоматически.                                                                                                                                                                                                      |
| `--conditions`, `-C` | имя                                      | Добавить условие `exports`/`imports` из package.json; оно проверяется раньше собственных условий Nona (`nona`, `node`, `import` или `require`, `default`). Можно писать и `--conditions=name`. Параметр можно повторять. См. [пакеты npm](/reference/npm#resolution).                    |
| `--print-asm`        | —                                        | Вывести в stdout ассемблер x86-64, сгенерированный для собственных функций программы (без рантайма и прелюдий): метка функции, затем по строке на инструкцию — смещение, закодированные байты и текст в синтаксисе Intel. С этим параметром `-o` можно не указывать. Только цели x86-64. |
| `--link`             | части через запятую                      | Также подключить эти необязательные части (например, `--link proxy,regexp`) для программы, которая обращается к ним только через имена, вычисленные во время исполнения. Дешевле, чем `--full-runtime`; имена частей показывает `--print-link`.                                          |
| `--print-link`       | —                                        | Вывести подключённые необязательные части рантайма и причину для каждой: имя в исходном коде, которое её выбрало, `--link` или часть, которой она нужна. `-o` тогда можно не указывать.                                                                                                  |
| `--subsystem`        | `console` (по умолчанию), `windows`      | GUI-программа Windows без консольного окна. Только `win32-x64`. GUI-программа без `--manifest` получает манифест по умолчанию.                                                                                                                                                           |
| `--icon`             | файл `.ico`                              | Встроить все изображения из файла иконки. Только `win32-x64`.                                                                                                                                                                                                                            |
| `--manifest`         | файл XML                                 | Встроить манифест приложения. Он должен быть корректным: Windows отказывается запускать программу с повреждённым манифестом. Только `win32-x64`.                                                                                                                                         |
| `--version-info`     | файл JSON                                | Встроить сведения о версии (`FileVersion`, `ProductVersion`, `ProductName`, `FileDescription`, `CompanyName`, `LegalCopyright`, `OriginalFilename`, `InternalName`, `Comments`). Только `win32-x64`.                                                                                     |
| `--help`             | —                                        | Вывести синтаксис.                                                                                                                                                                                                                                                                       |
| `--version`          | —                                        | Вывести версию компилятора.                                                                                                                                                                                                                                                              |

Каждый параметр, кроме `--conditions`, можно указать один раз. Форматы ресурсов описаны в разделе [Исполняемые файлы Windows](/ru/reference/windows-executables).

## Вход и выход

- Вход — один исходный файл в UTF-8. Модуль подтягивает модули, которые он импортирует, а вход CommonJS — модули, которые он подключает через `require`, включая пакеты npm из `node_modules` ([пакеты npm](/reference/npm)); встроенные модули `nona:*` и `node:*` — часть компилятора.
- Вход может быть каталогом пакета: Nona собирает файл, указанный в поле `"bin"` его `package.json` (единственную команду или команду с именем пакета), а если его нет — файл из `"main"` или `index.js`.
- Результат записывается во временный файл рядом и затем переименовывается, поэтому неудачная сборка никогда не оставляет недописанный исполняемый файл и сохраняет предыдущий.
- Компилятор отказывается заменять любой файл, успешно прочитанный при компиляции или разрешении пакетов: входной файл, импортируемые и подключаемые через `require` исходники, JSON-модули, файлы `package.json` и явно указанные файлы `--icon`, `--manifest` или `--version-info`. Защищены и метаданные пакетов, прочитанные при разрешении, даже если их содержимое не повлияло на выбор файла. Канонические пути и идентичность файлов защищают символические ссылки, псевдонимы через родительские каталоги и жёсткие ссылки. При отказе существующие файлы сохраняются, а временный выходной файл удаляется.
- Файлы для Linux получают права `0755`.

## Кэш рантайма

Скомпилированный рантайм и прелюдии одинаковы для всех программ с одинаковым набором линкуемых частей, и их генерация занимает бо́льшую часть сборки. Командная строка хранит их в каталоге кэша, поэтому повторные сборки примерно втрое быстрее (hello world под Linux: 1,1 с, затем 0,33 с). Результат с кэшем и без него одинаков. Записи относятся к одной сборке компилятора и после обновления не используются.

| Переменная       | Действие                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONA_CACHE_DIR` | Каталог кэша. По умолчанию `%LOCALAPPDATA%\nona\cache` в Windows, `~/Library/Caches/nona` в macOS, `$XDG_CACHE_HOME/nona` или `~/.cache/nona` в остальных системах. |
| `NONA_CACHE=0`   | Не читать и не записывать кэш.                                                                                                                                      |

## Диагностика и коды выхода

Код выхода — `0` при успехе и `1` при любой ошибке. Ошибки в исходнике выводятся так:

```text
<file>:<line>:<column> <CODE>: <message>
```

| Код                 | Значение                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `E_LEX`, `E_SYNTAX` | Исходник не удаётся разбить на токены или разобрать, либо он использует неподдерживаемый синтаксис.                                                                                                          |
| `E_BIND`            | Ранняя ошибка при разрешении имён (повторные объявления, недопустимые цели присваивания, …).                                                                                                                 |
| `E_MODULE`          | Модуль не удаётся разрешить, прочитать или связать, либо экспорты конфликтуют.                                                                                                                               |
| `E_FFI_STATIC`      | Вызов `define()` из `nona:ffi` — не три строковых литерала или содержит недопустимую сигнатуру.                                                                                                              |
| `E_FFI_TARGET`      | Объявление DLL скомпилировано для `linux-x64` или объявление системного вызова — для `win32-x64`.                                                                                                            |
| `E_RESOURCE`        | Некорректная иконка или сведения о версии, либо ресурсы запрошены для `linux-x64`.                                                                                                                           |
| `E_TARGET`          | Неподдерживаемая цель или подсистема.                                                                                                                                                                        |
| `E_OPTION`          | Неверный параметр компиляции, например неизвестное имя части в `--link`.                                                                                                                                     |
| `E_HOST_MODULE`     | Встроенный модуль (например, `node:fs`) недоступен для этой цели.                                                                                                                                            |
| `E_INTERNAL`        | Ошибка компилятора, а не программы: внутренняя проверка не прошла на этапе, указанном в сообщении (`parse`, `bind`, `lower`, `codegen`, `link`, …). Сообщите о ней, приложив программу, которая её вызывает. |

Ошибки аргументов выводятся как `nona: <message>`, например `Unknown option: --foo`, `Duplicate option: -o`, `Missing value for --target`, `Output is required (-o <output>)`, `Unsupported target: arm64`, `Unsupported subsystem: native` или `--subsystem requires --target win32-x64`.

## Примеры

::: code-group

```sh [Консольная программа]
nona build app.js -o build/app.exe
```

```sh [GUI-программа с ресурсами]
nona build app.mjs -o build/app.exe --subsystem windows --icon app.ico --version-info version.json
```

```sh [Linux]
nona build app.js -o build/app --target linux-x64
```

:::

## Нативный компилятор

В каждом [релизе](https://github.com/40oleg/nona/releases/latest) `nona` поставляется как нативный исполняемый файл для каждой из восьми [нативных платформ](/reference/native-platforms). Его собрал сам Nona, ему не нужен Node.js, и он принимает те же параметры, что и `node dist/cli.js`. Клон репозитория вместо этого запускает компилятор на TypeScript под Node.js 26. [Руководство по начальной сборке и проверке](https://github.com/40oleg/nona/blob/main/docs/self-hosting.md) описывает, как нативный компилятор пересобирает себя.

Объявления DLL FFI компилируются только для целей Windows; объявления системных вызовов используют номера ядра выбранной цели Linux, Darwin или BSD (см. [FFI](/ru/reference/ffi)).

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

Node CLI повторно использует стадии компиляции отдельно от образов среды выполнения. Протокол для 10/100/256/1 000 модулей проверяет совпадение байтов с чистой сборкой, вывод Node, повторное использование и инвалидацию стадий. Локальные замеры доступны; полная проверка на hosted-раннерах ещё не выполнена.

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).
