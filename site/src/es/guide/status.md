# Estado y hoja de ruta

## Versión actual

**v0.39.0**: consulta el [registro de cambios](/changelog) (en inglés). Nona es experimental: no ha pasado una auditoría de seguridad y no sustituye directamente a Node.js.

## Auditoría de Test262

A fecha de 2026-12-20, la auditoría #739 está incompleta: no hay un commit candidato fijado ni auditorías completas de Linux x64 o Windows x64. Los recuentos pass/fail/skip/timeout/crash no están medidos y no son cero; Intl se informa por separado. El contrato compatible no equivale a conformidad completa con ECMAScript.

Las cifras de v0.8.0 siguientes son afirmaciones archivadas del README para Windows. Solo se recuperaron nueve informes CI filtrados, no la auditoría completa; la comparación de regresiones sigue pendiente.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/es/reference/test262).

## Trabajo pendiente

Carencias del lenguaje y de la biblioteca:

- [#44](https://github.com/40oleg/nona/issues/44): reacciones de Promise, con un tipo de promesa propio y un registro por cada `then`.

Rendimiento, la línea principal de la [hoja de ruta](https://github.com/40oleg/nona/blob/main/docs/roadmap.md):

- Llamadas y asignación de memoria: [#47](https://github.com/40oleg/nona/issues/47) (coste de las llamadas), [#48](https://github.com/40oleg/nona/issues/48) (objetos de vida corta), [#235](https://github.com/40oleg/nona/issues/235) (inlining), [#236](https://github.com/40oleg/nona/issues/236) (reemplazo escalar).
- Código generado: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (encadenamiento opcional, `%`, llamadas directas, bucles sobre typed arrays, tablas de saltos de `switch`, comprobaciones de zona muerta).
- Biblioteca: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (búsqueda del inicio en RegExp), [#262](https://github.com/40oleg/nona/issues/262) (`shift` y `splice` en arrays grandes).

La lista completa está en [GitHub](https://github.com/40oleg/nona/issues).

## Informes detallados

- [Estado de ES2020 para 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (en ruso)
- [Historial de versiones](/changelog) y el [registro de desarrollo](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (en ruso)
- [Hoja de ruta: plan inspirado en V8 y arquitecturas objetivo (en inglés)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [Hoja de ruta de versiones 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (en ruso)
