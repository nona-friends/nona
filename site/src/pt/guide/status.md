# Status e roteiro

## Versão atual

**v0.38.0** — veja o [registro de mudanças](/changelog) (em inglês). O Nona é experimental: não passou por auditoria de segurança e não é um substituto direto do Node.js.

## Auditoria do Test262

Em 2026-12-20, a auditoria #739 está incompleta: não há commit candidato fixado nem auditorias completas de Linux x64 ou Windows x64. As contagens pass/fail/skip/timeout/crash não foram medidas e não são zero; Intl é informado separadamente. O contrato suportado não equivale à conformidade completa com ECMAScript.

Os números de v0.8.0 abaixo são afirmações arquivadas do README para Windows. Apenas nove relatórios CI filtrados foram recuperados, não a auditoria completa; a comparação de regressões continua pendente.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/pt/reference/test262).

## Trabalho em aberto

Lacunas na linguagem e na biblioteca:

- [#44](https://github.com/40oleg/nona/issues/44) — reações de Promise: um tipo de promise dedicado e um registro por `then`.

Desempenho, a linha principal do [roteiro](https://github.com/40oleg/nona/blob/main/docs/roadmap.md):

- Chamadas e alocação: [#47](https://github.com/40oleg/nona/issues/47) (custo das chamadas), [#48](https://github.com/40oleg/nona/issues/48) (objetos de vida curta), [#235](https://github.com/40oleg/nona/issues/235) (inlining), [#236](https://github.com/40oleg/nona/issues/236) (substituição escalar).
- Código gerado: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (encadeamento opcional, `%`, chamadas diretas, laços sobre typed arrays, tabelas de salto de `switch`, verificações da zona morta).
- Biblioteca: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (varredura inicial de RegExp), [#262](https://github.com/40oleg/nona/issues/262) (`shift` e `splice` em arrays grandes).

A lista completa está no [GitHub](https://github.com/40oleg/nona/issues).

## Relatórios detalhados

- [Status do ES2020 para 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (em russo)
- [Histórico de versões](/changelog) e o [diário de desenvolvimento](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (em russo)
- [Roteiro: plano inspirado no V8 e arquiteturas-alvo (em inglês)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [Roteiro de versões 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (em russo)
