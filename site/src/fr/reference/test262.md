# Référence Test262

::: info Traduction
Cette page est une traduction de la page anglaise [Test262 baseline](/reference/test262), générée à partir de [`docs/test262.md`](https://github.com/40oleg/nona/blob/main/docs/test262.md). La version anglaise fait foi et peut être plus récente.
:::

Au 2026-12-20, l’audit #739 reste inachevé : aucun commit candidat n’est figé et aucun audit complet Linux x64 ou Windows x64 n’a été exécuté. Les nombres pass/fail/skip/timeout/crash ne sont pas mesurés, et ne valent pas zéro ; Intl est séparé. Le contrat pris en charge ne représente pas la conformité complète à ECMAScript.

Les preuves, exclusions, limites du harnais, classifications et commandes de reproduction figurent dans la source anglaise. Sa version actuelle est incluse ci-dessous.

Le workflow hébergé sépare la validation bornée, le gel de la sélection et l’exécution explicite du candidat. L’audit complet du candidat reste différé ; les témoins Node/native sont exclus des totaux Test262.

<!--@include: ../../../generated/test262.md-->
