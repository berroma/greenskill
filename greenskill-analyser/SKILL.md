---
name: greenskill-analyser
description: Détecte et corrige le code qui surconsomme des ressources (CPU, mémoire, entrées/sorties, base de données, réseau) sans changer son comportement, puis mesure le gain quand c'est possible. À utiliser dès qu'on demande « réduis la consommation de [fichier, fonction ou dossier] », de rendre un code plus sobre, plus léger, éco-conçu ou green, de chasser le gaspillage ou un N+1, ou avec la commande /greenskill-analyser. Couvre en priorité C#/.NET (concaténation de string en boucle, SQL en boucle avec ADO.NET, EF Core ou Dapper, appels de service web en boucle, HttpClient, LINQ, exports en mémoire, XmlSerializer), puis TypeScript/JavaScript, React et three.js, Python, Java et PHP. Un script sans IA repère d'abord les zones suspectes, le modèle ne lit que celles-là.
argument-hint: "[fichier-ou-dossier] [--dry-run] [--mesurer]"
---

# GreenSkill : réduire la consommation d'un code

Arguments reçus : `$ARGUMENTS` (vide quand le skill s'est déclenché sur une phrase : la cible est alors le code ou le chemin cité dans la demande, sinon tout le dépôt).

## Règles qui ne se discutent pas

- **Même comportement.** Même résultat, même ordre, mêmes erreurs, mêmes effets de bord. Un correctif dont on ne peut pas montrer qu'il garde le résultat est proposé, pas appliqué.
- **Mesuré ou estimé, jamais confondus.** Un chiffre mesuré dit comment il l'a été ; un gain non mesuré est écrit « estimé ». Pas de gain démontrable : pas de correctif.
- **Le skill doit être sobre lui-même.** Le script repère, le modèle lit seulement les fenêtres signalées et seulement les sections de référence utiles. Ne jamais lire tout un projet « pour voir » : chaque fichier lu coûte des tokens, donc de l'énergie.
- Plus petit diff possible, dans le style du fichier, sans dépendance nouvelle (en demander l'accord sinon). Respecter `AGENTS.md`, `CLAUDE.md` et les consignes du dépôt.

`<skill>` désigne le dossier de ce fichier (`.claude/skills/greenskill-analyser`).

## Déroulé (copier cette liste et la cocher)

```
- [ ] 1. Cadrer : cible, mode (corriger ou --dry-run), heure de début
- [ ] 2. Repérer avec scan.mjs
- [ ] 3. Lire les sections de référence des règles signalées, et elles seules
- [ ] 4. Confirmer ou écarter chaque signalement en lisant sa fenêtre
- [ ] 5. Corriger ce qui est sûr
- [ ] 6. Vérifier : build, tests, banc d'essai ; annuler ce qui échoue
- [ ] 7. Chiffrer si demandé (--mesurer) ou pour un correctif high
- [ ] 8. Rapporter
```

### 1. Cadrer

Cible : le chemin ou le code donné. « Mes changements » : `git diff --name-only HEAD`, puis passer cette liste au script (étape 2). « Analyse seulement » ou `--dry-run` : ne rien modifier. Noter l'heure de début (étape 7).

### 2. Repérer (zéro token)

```bash
node <skill>/scripts/scan.mjs <cible>                          # dossier ou fichiers ; --min medium pour trier, --json si utile
git diff --name-only HEAD | node <skill>/scripts/scan.mjs --stdin   # seulement les fichiers modifiés
node <skill>/scripts/scan.mjs --code cs < extrait.txt          # un extrait collé dans la conversation (cs, js, py, java, php)
```

Sortie : une ligne par signalement (`GRAVITÉ règle [GCIxx] fichier:ligne | extrait`), puis la liste des références à charger. GCIxx est la règle Creedengo (ex-ecoCode) équivalente. Les tests, exemples et docs sont ignorés par défaut (`--all` les inclut). Sans Node : chercher avec `rg` les motifs de la référence du langage.

Aucun signalement : le dire, proposer une revue ciblée du fichier « chaud » que l'utilisateur désigne, et s'arrêter.

### 3. Charger seulement ce qui sert

Lire uniquement les fichiers listés par le script, et dans chacun uniquement la section `## <id-de-règle>` des règles signalées :

| Fichier | Contenu |
|---|---|
| [references/csharp.md](references/csharp.md) | C#/.NET : GCI75, GCI72, N+1 EF Core / ADO.NET / Dapper, HttpClient, LINQ, exports, XmlSerializer, async |
| [references/js-ts.md](references/js-ts.md) | JavaScript, TypeScript, Node |
| [references/react-three.md](references/react-three.md) | React, three.js, React Three Fiber |
| [references/python.md](references/python.md) | Python, pandas, ORM |
| [references/java.md](references/java.md) | Java, Kotlin |
| [references/php.md](references/php.md) | PHP |
| [references/front-assets.md](references/front-assets.md) | images, modèles 3D, polices, bundle |
| [references/mesure.md](references/mesure.md) | banc d'essai, tokens, point d'équilibre (étape 7) |
| [references/rapport.md](references/rapport.md) | format du rapport (étape 8) |

### 4. Confirmer ou écarter

Par gravité décroissante, pour chaque signalement :

1. Lire la fenêtre autour de la ligne (une trentaine de lignes, la fonction entière si elle est courte), pas le fichier entier.
2. Décider : **confirmé**, **faux positif** (une ligne de raison), ou **à mesurer**.
3. Juger le volume réel : un O(n²) sur 5 éléments ne vaut pas un correctif ; une requête par élément sur 10 000 locataires, si. La gravité finale tient compte de la fréquence (par requête HTTP, par image, par ligne d'export, une fois au démarrage).
4. Dans ces fenêtres seulement, noter le gaspillage que le script ne voit pas, surtout d'une fonction à l'autre : une fonction qui interroge la base ou parcourt une collection entière, appelée depuis une boucle.

### 5. Corriger

Appliquer la section de référence de la règle : elle donne l'avant/après et les pièges qui changeraient le comportement (premier élément gardé, doublons, `null`, ordre, transaction unique, culture des chaînes, limites de débit). Correctif risqué (concurrence, cache qui peut servir des données périmées, signature publique modifiée) : ne pas l'appliquer, le proposer dans le rapport avec son risque.

### 6. Vérifier

Lancer la vérification du projet si elle est rapide (`npm run build`, `tsc --noEmit`, tests du module, `dotnet build` et `dotnet test` du projet touché, `pytest -q`). Une vérification qui échoue : annuler ce correctif. Pour un correctif high en JavaScript, isoler l'avant et l'après et passer le banc d'essai, qui **refuse** un correctif dont le résultat diffère (`references/mesure.md`).

### 7. Chiffrer (avec --mesurer, ou pour les correctifs high)

Gain mesuré (banc d'essai), coût en tokens de la session (`scripts/tokens.mjs`), point d'équilibre en trois scénarios (`scripts/breakeven.mjs`). Commandes, format des modules et hypothèses d'énergie : `references/mesure.md`. En C#, BenchmarkDotNet et le comptage des requêtes SQL (`references/csharp.md`, section Mesurer).

### 8. Rapporter

Suivre `references/rapport.md` : tableau des correctifs (problème, fichier:ligne, gravité, ressource, correctif, gain mesuré ou estimé), faux positifs écartés, propositions non appliquées, ce qui n'a pas été vérifié. Court : des faits, pas de cours sur le numérique responsable.
