# Línea base de Test262

::: info Traducción
Esta página es una traducción de la página en inglés [Test262 baseline](/reference/test262), generada a partir de [`docs/test262.md`](https://github.com/40oleg/nona/blob/main/docs/test262.md). La versión en inglés es la de referencia y puede ser más reciente.
:::

A fecha de 2026-12-20, la auditoría #739 está incompleta: no hay un commit candidato fijado ni auditorías completas de Linux x64 o Windows x64. Los recuentos pass/fail/skip/timeout/crash no están medidos y no son cero; Intl se informa por separado. El contrato compatible no equivale a conformidad completa con ECMAScript.

Las pruebas, exclusiones, limitaciones del arnés, clasificaciones y comandos reproducibles están en la fuente inglesa. Su versión actual se incluye a continuación.

El flujo alojado separa la validación acotada, la selección congelada y la ejecución explícita del candidato. La auditoría completa sigue pendiente; los testigos Node/native quedan fuera de los totales Test262.

<!--@include: ../../../generated/test262.md-->
