# Статус и планы

## Текущий релиз

**v0.39.0** — см. [список изменений](/changelog) (на английском). Nona — экспериментальный проект: он не проходил аудит безопасности и не заменяет Node.js.

## Аудит Test262

Аудит #739 не завершён (2026-12-20): кандидат не закреплён, полных прогонов Linux x64 и Windows x64 нет. Числа pass/fail/skip/timeout/crash не измерены, а не равны нулю; Intl учитывается отдельно. Поддерживаемый контракт не означает полное соответствие ECMAScript.

Числа v0.8.0 ниже — архивные заявления README для Windows. Восстановлены лишь девять отфильтрованных отчётов CI, а не полный аудит; сравнение регрессий не завершено.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/ru/reference/test262).

## Открытые задачи

Пробелы языка и библиотеки:

- [#44](https://github.com/40oleg/nona/issues/44) — реакции Promise: отдельный вид promise и одна запись на каждый `then`.

Производительность — основное направление [плана развития](https://github.com/40oleg/nona/blob/main/docs/roadmap.md):

- Вызовы и выделение памяти: [#47](https://github.com/40oleg/nona/issues/47) (накладные расходы вызова), [#48](https://github.com/40oleg/nona/issues/48) (короткоживущие объекты), [#235](https://github.com/40oleg/nona/issues/235) (инлайнинг), [#236](https://github.com/40oleg/nona/issues/236) (скалярная замена).
- Сгенерированный код: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (optional chaining, `%`, прямые вызовы, циклы по typed arrays, таблицы переходов `switch`, проверки мёртвой зоны).
- Библиотека: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (начальное сканирование RegExp), [#262](https://github.com/40oleg/nona/issues/262) (`shift` и `splice` на больших массивах).

Полный список — на [GitHub](https://github.com/40oleg/nona/issues).

## Подробные отчёты

- [Статус ES2020 для 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md)
- [История релизов](/changelog) и [журнал разработки](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md)
- [План развития: идеи из блога V8 и целевые архитектуры](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [План релизов 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md)
