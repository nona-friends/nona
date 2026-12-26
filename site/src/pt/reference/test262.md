# Linha de base do Test262

::: info Tradução
Esta página é uma tradução da página em inglês [Test262 baseline](/reference/test262), gerada a partir de [`docs/test262.md`](https://github.com/40oleg/nona/blob/main/docs/test262.md). A versão em inglês é a de referência e pode ser mais recente.
:::

Em 2026-12-20, a auditoria #739 está incompleta: não há commit candidato fixado nem auditorias completas de Linux x64 ou Windows x64. As contagens pass/fail/skip/timeout/crash não foram medidas e não são zero; Intl é informado separadamente. O contrato suportado não equivale à conformidade completa com ECMAScript.

As evidências, exclusões, limitações do executor, classificações e comandos de reprodução estão na fonte inglesa. A versão atual está incluída abaixo.

O fluxo hospedado separa a validação limitada, a seleção congelada e a execução explícita do candidato. A auditoria completa continua adiada; os exemplos Node/native ficam fora dos totais Test262.

<!--@include: ../../../generated/test262.md-->
