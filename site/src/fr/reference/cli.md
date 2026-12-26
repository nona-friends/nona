# Ligne de commande

## Synopsis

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

L’exécutable `nona` publié accepte ces arguments. Depuis un clone du dépôt, lancez `node dist/cli.js …` ; après `npm link`, la même commande est disponible sous le nom `nona`.

## Options

| Option               | Valeur                                          | Description                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-o`                 | chemin                                          | Fichier de sortie. Obligatoire. Les répertoires manquants sont créés.                                                                                                                                                                                                                                                          |
| `--target`           | [Native platforms](/reference/native-platforms) | PE32+, ELF64 or Mach-O64; default: host OS and CPU.                                                                                                                                                                                                                                                                            |
| `--gc-profile`       | path                                            | Native GC events; [format and reporter](/reference/cli#gc-profiling) (English).                                                                                                                                                                                                                                                |
| `--module`           | —                                               | Compile l’entrée comme un module ES. Les entrées se terminant par `.mjs` sont automatiquement des modules.                                                                                                                                                                                                                     |
| `--conditions`, `-C` | nom                                             | Ajoute une condition `exports`/`imports` de package.json, essayée avant celles de Nona (`nona`, `node`, `import` ou `require`, `default`) ; `--conditions=name` fonctionne aussi. Peut être répétée. Voir [paquets npm](/reference/npm#resolution).                                                                            |
| `--print-asm`        | —                                               | Affiche sur stdout l’assembleur x86-64 généré pour les fonctions du programme lui-même (ni le runtime ni ses préludes) : l’étiquette de chaque fonction, puis une ligne par instruction avec son décalage, ses octets encodés et son texte en syntaxe Intel. Avec cette option, `-o` peut être omis. Cibles x86-64 uniquement. |
| `--link`             | parties, séparées par des virgules              | Lie aussi ces parties optionnelles (par exemple `--link proxy,regexp`), pour un programme qui ne les atteint que par des noms construits à l’exécution. Moins coûteux que `--full-runtime` ; `--print-link` affiche les noms des parties.                                                                                      |
| `--print-link`       | —                                               | Affiche les parties optionnelles du runtime liées et la raison de chacune : le nom du code source qui l’a sélectionnée, `--link` ou la partie qui en a besoin. `-o` peut alors être omis.                                                                                                                                      |
| `--subsystem`        | `console` (par défaut), `windows`               | Programme graphique Windows sans fenêtre de console. `win32-x64` uniquement. Un programme graphique sans `--manifest` reçoit un manifeste par défaut.                                                                                                                                                                          |
| `--icon`             | fichier `.ico`                                  | Intègre toutes les images du fichier d’icône. `win32-x64` uniquement.                                                                                                                                                                                                                                                          |
| `--manifest`         | fichier XML                                     | Intègre un manifeste d’application. Il doit être valide : Windows refuse de démarrer un programme dont le manifeste est mal formé. `win32-x64` uniquement.                                                                                                                                                                     |
| `--version-info`     | fichier JSON                                    | Intègre des informations de version (`FileVersion`, `ProductVersion`, `ProductName`, `FileDescription`, `CompanyName`, `LegalCopyright`, `OriginalFilename`, `InternalName`, `Comments`). `win32-x64` uniquement.                                                                                                              |
| `--help`             | —                                               | Affiche le synopsis.                                                                                                                                                                                                                                                                                                           |
| `--version`          | —                                               | Affiche la version du compilateur.                                                                                                                                                                                                                                                                                             |

Chaque option, sauf `--conditions`, ne peut apparaître qu’une fois. Voir [Exécutables Windows](/fr/reference/windows-executables) pour les formats des ressources.

## Entrée et sortie

- L’entrée est un unique fichier source UTF-8. Une entrée de type module entraîne les modules qu’elle importe, et une entrée CommonJS ceux qu’elle charge avec `require`, y compris les paquets npm de `node_modules` ([paquets npm](/reference/npm)) ; les modules intégrés `nona:*` et `node:*` font partie du compilateur.
- L’entrée peut être un répertoire de paquet : Nona compile le fichier que désigne le champ `"bin"` de son `package.json` (l’unique commande, ou celle qui porte le nom du paquet), sinon son `"main"` ou `index.js`.
- La sortie est écrite dans un fichier temporaire voisin puis renommée à sa place, si bien qu’une compilation ratée ne laisse jamais d’exécutable à moitié écrit et conserve le précédent.
- Le compilateur refuse de remplacer tout fichier lu avec succès pour la compilation ou la résolution des paquets : le point d’entrée, les sources importées ou chargées par `require`, les modules JSON, les fichiers `package.json` et les fichiers explicitement indiqués par `--icon`, `--manifest` ou `--version-info`. Les métadonnées lues pendant la résolution sont protégées même si leur contenu ne change pas le fichier choisi. Les chemins canoniques et l’identité des fichiers protègent les liens symboliques, les alias passant par des répertoires parents et les liens physiques. Un refus conserve les fichiers existants et supprime la sortie temporaire.
- Les sorties Linux reçoivent le mode `0755`.

## Cache du runtime

Le runtime et les préludes compilés sont identiques pour tous les programmes qui lient les mêmes parties, et leur génération représente l'essentiel d'une compilation. La ligne de commande les conserve dans un répertoire de cache : les compilations suivantes sont environ trois fois plus rapides (un hello world sous Linux : 1,1 s, puis 0,33 s). Le résultat est identique avec ou sans cache. Les entrées appartiennent à une seule version du compilateur et sont ignorées après une mise à jour.

| Variable         | Effet                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NONA_CACHE_DIR` | Répertoire du cache. Par défaut : `%LOCALAPPDATA%\nona\cache` sous Windows, `~/Library/Caches/nona` sous macOS, `$XDG_CACHE_HOME/nona` ou `~/.cache/nona` ailleurs. |
| `NONA_CACHE=0`   | Ne pas lire ni écrire le cache.                                                                                                                                     |

## Diagnostics et codes de sortie

Le code de sortie vaut `0` en cas de succès et `1` pour toute erreur. Les erreurs du source s’affichent ainsi :

```text
<file>:<line>:<column> <CODE>: <message>
```

| Code                | Signification                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `E_LEX`, `E_SYNTAX` | Le source ne peut pas être découpé en jetons ou analysé, ou utilise une syntaxe non prise en charge.                                                                                                                           |
| `E_BIND`            | Une erreur précoce détectée lors de la résolution des noms (déclarations en double, cibles d’affectation invalides, …).                                                                                                        |
| `E_MODULE`          | Un module ne peut pas être résolu, lu ou lié, ou des exports entrent en conflit.                                                                                                                                               |
| `E_FFI_STATIC`      | Un appel `define()` de `nona:ffi` ne comporte pas trois littéraux de chaîne ou a une signature invalide.                                                                                                                       |
| `E_FFI_TARGET`      | Une déclaration de DLL compilée pour `linux-x64`, ou une déclaration d’appel système compilée pour `win32-x64`.                                                                                                                |
| `E_RESOURCE`        | Une icône ou des informations de version invalides, ou des ressources demandées pour `linux-x64`.                                                                                                                              |
| `E_TARGET`          | Une cible ou un sous-système non pris en charge.                                                                                                                                                                               |
| `E_OPTION`          | Une option de compilation invalide, par exemple un nom de partie inconnu dans `--link`.                                                                                                                                        |
| `E_HOST_MODULE`     | Un module intégré (comme `node:fs`) n'est pas disponible pour la cible.                                                                                                                                                        |
| `E_INTERNAL`        | Un bogue du compilateur, pas une erreur du programme : une vérification interne a échoué dans la phase nommée par le message (`parse`, `bind`, `lower`, `codegen`, `link`, …). Signalez-le avec le programme qui le déclenche. |

Les erreurs d’arguments s’affichent sous la forme `nona: <message>`, par exemple `Unknown option: --foo`, `Duplicate option: -o`, `Missing value for --target`, `Output is required (-o <output>)`, `Unsupported target: arm64`, `Unsupported subsystem: native` ou `--subsystem requires --target win32-x64`.

## Exemples

::: code-group

```sh [Programme console]
nona build app.js -o build/app.exe
```

```sh [Programme graphique avec ressources]
nona build app.mjs -o build/app.exe --subsystem windows --icon app.ico --version-info version.json
```

```sh [Linux]
nona build app.js -o build/app --target linux-x64
```

:::

## Le compilateur natif

Chaque [version](https://github.com/40oleg/nona/releases/latest) fournit `nona` sous forme d’exécutable natif pour chacune des huit [plateformes natives](/reference/native-platforms). Il a été construit par Nona lui-même, n’a pas besoin de Node.js et accepte les mêmes options que `node dist/cli.js`. Un clone du dépôt exécute à la place le compilateur TypeScript sur Node.js 26. Le [guide d’amorçage et de validation](https://github.com/40oleg/nona/blob/main/docs/self-hosting.md) décrit comment le compilateur natif se reconstruit lui-même.

Les déclarations FFI de DLL ne se compilent que pour les cibles Windows ; les déclarations d’appels système bruts utilisent les numéros du noyau de la cible Linux, Darwin ou BSD choisie (voir [FFI](/reference/ffi)).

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

La CLI Node réutilise les étapes applicatives séparément des images du moteur. Le protocole indépendant de 10/100/256/1 000 modules vérifie les octets des exécutables, la sortie Node, la réutilisation et les invalidations. Des mesures locales limitées sont disponibles ; la validation hébergée complète reste à effectuer.

[Protocol and evidence (English)](https://github.com/nona-friends/nona/blob/main/bench/README.md#incremental-compiler-matrix-740) · [Local measurements](https://github.com/nona-friends/nona/blob/main/bench/compiler/baselines/2026-12-20-incremental.md).
