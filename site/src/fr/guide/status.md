# État et feuille de route

## Version actuelle

**v0.38.0** — voir le [journal des modifications](/changelog) (en anglais). Nona est expérimental : il n’a fait l’objet d’aucun audit de sécurité et ne remplace pas Node.js tel quel.

## Audit Test262

Au 2026-12-20, l’audit #739 reste inachevé : aucun commit candidat n’est figé et aucun audit complet Linux x64 ou Windows x64 n’a été exécuté. Les nombres pass/fail/skip/timeout/crash ne sont pas mesurés, et ne valent pas zéro ; Intl est séparé. Le contrat pris en charge ne représente pas la conformité complète à ECMAScript.

Les chiffres v0.8.0 ci-dessous sont les affirmations archivées du README pour Windows. Seuls neuf rapports CI filtrés ont été récupérés, pas l’audit complet ; la comparaison des régressions reste inachevée.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/fr/reference/test262).

## Travaux en cours

Lacunes du langage et de la bibliothèque :

- [#44](https://github.com/40oleg/nona/issues/44) — réactions des Promise : un genre de promesse dédié et un enregistrement par `then`.

Performances, l’axe principal de la [feuille de route](https://github.com/40oleg/nona/blob/main/docs/roadmap.md) :

- Appels et allocation : [#47](https://github.com/40oleg/nona/issues/47) (coût des appels), [#48](https://github.com/40oleg/nona/issues/48) (objets de courte durée), [#235](https://github.com/40oleg/nona/issues/235) (inlining), [#236](https://github.com/40oleg/nona/issues/236) (remplacement scalaire).
- Code généré : [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (chaînage optionnel, `%`, appels directs, boucles sur tableaux typés, tables de saut pour `switch`, vérifications de zone morte).
- Bibliothèque : [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (balayage de départ de RegExp), [#262](https://github.com/40oleg/nona/issues/262) (`shift` et `splice` sur de grands tableaux).

La liste complète se trouve sur [GitHub](https://github.com/40oleg/nona/issues).

## Rapports détaillés

- [État d’ES2020 pour 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (en russe)
- [Historique des versions](/changelog) et [journal de développement](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (en russe)
- [Feuille de route : plan inspiré de V8 et architectures cibles (en anglais)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [Feuille de route des versions 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (en russe)
