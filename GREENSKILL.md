# GreenSkill : le rendu

Défi Salvia Développement « GreenSkill ». Équipe « 1 of 1's » (MIAGE de Nanterre), Nuit de l'Info 2026.

- **Le skill** : https://github.com/amazing-source/nuit-de-l-info/tree/main/.claude/skills/greenskill-analyser
- **Son README technique** : https://github.com/amazing-source/nuit-de-l-info/blob/main/.claude/skills/greenskill-analyser/README.md
- **Le rapport complet sur json-server** : https://github.com/amazing-source/nuit-de-l-info/blob/main/.claude/skills/greenskill-analyser/demo/RAPPORT-DEMO.md

## En bref

| | |
|---|---|
| **Projets open source analysés** | 57 dépôts (dont 27 en C#), 19,2 millions de lignes, repérés sans un seul token |
| **Correctifs réels mesurés** | 4 fonctions, de **−84 % à −99 %** de temps CPU, avec un résultat identique |
| **Coût en tokens contre gain** | le correctif json-server est remboursé après **23 363 requêtes** (scénario médian), entre 1 169 et 186 898 selon les hypothèses |
| **Sobriété du skill lui-même** | le modèle ne lit que **3,8 %** des tokens qu'il faudrait pour lire les fichiers entiers |

## 1. Ce que fait le skill

GreenSkill apprend à Claude à **trouver le code qui surconsomme** (CPU, mémoire, entrées/sorties, base de données, réseau), à **le corriger sans changer son comportement**, puis à **mesurer le gain**. Il vise C# et .NET d'abord, puis TypeScript/JavaScript, Python, Java et PHP.

Il se déclenche des deux façons demandées par le défi :

- en langage naturel : « réduis la consommation de `Services/Quittances` » ;
- par commande : `/greenskill-analyser Services/Quittances --dry-run` (options `--dry-run` pour analyser sans modifier, `--mesurer` pour chiffrer).

Pour l'installer ailleurs, il suffit de copier le dossier `greenskill-analyser/` dans le dossier `.claude/skills/` d'un projet.

## 2. Comment il travaille : sobre par construction

Un skill qui ferait lire tout un projet au modèle brûlerait des millions de tokens, donc de l'énergie : l'inverse du but. GreenSkill partage donc le travail en quatre temps.

1. **Repérer, sans IA.** Un script (`scan.mjs`) lit le code et signale les structures suspectes : chaîne concaténée dans une boucle, requête SQL ou appel HTTP dans une boucle, recherche linéaire répétée, etc. Coût : **0 token**, environ 76 000 lignes par seconde.
2. **Lire peu.** Le modèle ne lit que **15 lignes de part et d'autre** de chaque signalement, et seulement la section de référence de la règle concernée (un fichier par langage).
3. **Trier et corriger.** Le modèle confirme ou écarte chaque signalement, puis applique le plus petit correctif possible, dans le style du fichier, sans dépendance nouvelle.
4. **Prouver.** Un banc d'essai compare l'avant et l'après dans des processus neufs, et refuse le correctif si les deux résultats diffèrent. Un second script calcule le point d'équilibre entre l'énergie des tokens et l'énergie économisée.

Trois règles ne se discutent pas : **même comportement** (même résultat, même ordre, mêmes erreurs) ; **mesuré ou estimé, jamais confondus** ; **le skill doit être sobre lui-même**.

## 3. Étude de cas : json-server

json-server (licence MIT) est un faux serveur d'API très utilisé.

**Repérage.** 10 fichiers de production analysés en 41 ms, 4 alertes. En lisant les fenêtres, le modèle en écarte trois (des listes de quelques éléments, un seul passage). Il trouve le vrai problème en lisant la fenêtre de `service.ts` : `embed()` parcourt **toute** la collection liée, et `Service.find` l'appelle **pour chaque élément**. Pour 1 000 articles et 10 000 commentaires, la requête `GET /posts?_embed=comments` fait **10 millions de comparaisons**.

**Correctif.** La collection liée est rangée une seule fois dans une table d'index, et chaque élément y retrouve les siens directement : on passe de O(n × m) à O(n + m).

```ts
const byId = new Map<unknown, Item>()
for (const relatedItem of relatedData) {
  // le premier trouvé gagne, comme Array.prototype.find
  if (!byId.has(relatedItem['id'])) byId.set(relatedItem['id'], relatedItem)
}
return items.map((item) => ({ ...item, [related]: byId.get(item[foreignKey]) }))
```

**Mesure.** 1 000 articles, 10 000 commentaires, 100 auteurs, avec des cas limites (doublon, orphelins, clés absentes). 30 exécutions dans des processus neufs, après 3 tours de chauffe.

| Mesure | Avant | Après | Gain |
|---|---|---|---|
| Temps CPU moyen par requête | 278 ms | 5,2 ms | **−98 %** |
| Temps réel médian | 226 ms | 1,4 ms | **−99 %** |
| Pic mémoire du processus | 68 Mo | 69 Mo | ≈ 0 |
| Résultat | | | **identique** (même empreinte) |

**Contre-épreuve** : une version volontairement fausse (le dernier doublon gagne au lieu du premier) est **refusée** par le banc d'essai.

## 4. Le coût en tokens contre le gain

**Les tokens dépensés**, comptés dans le journal de la session : 37 000 en entrée, 2,98 millions relus en cache, 19 600 en sortie, sur 14 appels au modèle. Ce total inclut aussi le réglage du détecteur : c'est un **majorant** du coût d'un seul correctif.

**Le calcul, scénario médian :**

- coût des tokens = (37 000 × 0,1 J + 2 980 000 × 0,01 J + 19 600 × 1 J) × 1,2 (rendement du centre de données) ≈ **63 800 J ≈ 17,7 Wh**, payés une fois ;
- gain par requête = 273 ms de CPU en moins × 10 W ≈ **2,73 J ≈ 0,76 mWh**, gagnés à chaque requête ;
- point d'équilibre = 63 800 ÷ 2,73 ≈ **23 400 requêtes**.

| Scénario | Coût des tokens | Gain par requête | Remboursé après |
|---|---|---|---|
| optimiste | 1,8 Wh | 1,52 mWh | **1 169 requêtes** |
| médian | 17,7 Wh | 0,76 mWh | **23 363 requêtes** (≈ 23 jours à 1 000 requêtes par jour) |
| pessimiste | 70,9 Wh | 0,38 mWh | **186 898 requêtes** |

**Les hypothèses**, affichées parce que les fournisseurs ne publient pas l'énergie par token de leurs modèles :

| Facteur | Optimiste | Médian | Pessimiste |
|---|---|---|---|
| Énergie par token de sortie | 0,1 J | 1 J | 4 J |
| Par token d'entrée (et écriture en cache) | 0,01 J | 0,1 J | 0,4 J |
| Par token relu en cache | 0,001 J | 0,01 J | 0,04 J |
| Rendement du centre de données (PUE) | 1,2 | 1,2 | 1,2 |
| Puissance d'un cœur de processeur occupé | 20 W | 10 W | 5 W |

**Ce que ça veut dire.** Un correctif ne vaut l'énergie dépensée que si le code corrigé tourne souvent. À 1 000 requêtes par jour, celui-ci est remboursé en 23 jours. À 50 requêtes par jour, il faut plus d'un an : écologiquement, il ne serait pas rentable. En CO₂, l'équilibre arrive même 8 fois plus tard, car l'électricité des centres de données d'IA (400 gCO₂e/kWh supposés) est plus carbonée que celle d'un serveur en France (50). Le skill fait ce calcul avec `breakeven.mjs`, à partir des tokens réellement dépensés et du banc d'essai. Si aucun gain n'est mesuré, il le dit : le correctif ne remboursera jamais ses tokens.

## 5. Le banc d'essai à grande échelle

| Mesure | Valeur |
|---|---|
| Corpus | **57 dépôts open source**, chacun figé sur un commit : 27 en C# (nopCommerce, OrchardCore, Umbraco, Bitwarden, Jellyfin, Hangfire, Quartz.NET…), 11 en TypeScript/JavaScript, 7 en Python, 6 en Java, 6 en PHP. 167 290 fichiers, **19,2 millions de lignes** |
| Débit du repérage | **76 000 lignes par seconde, 0 token** : tout le corpus en 4 min 12 s |
| Signalements | **23 851**, soit 1,24 pour 1 000 lignes |
| Contexte lu par le modèle | **3,8 %** des tokens des fichiers entiers (0,8 % pour les seuls signalements graves) |
| Précision du repérage seul | **10 à 17 %** : environ un signalement sur sept mérite un correctif |

**Les quatre correctifs mesurés**, tous avec un résultat identique :

| Projet (licence) | Fonction | Taille réaliste | CPU par exécution, avant → après |
|---|---|---|---|
| json-server (MIT) | `Service.find` + `embed` | 1 000 articles, 10 000 commentaires | 278 → 5,2 ms (**−98 %**) |
| medusa (MIT) | réponse de `update-product-variants` | 3 000 variantes | 246,6 → 3,1 ms (**−99 %**) |
| strapi (MIT) | `findUniqueUID` | 8 000 brouillons | 156,4 → 17,2 ms (**−89 %**) |
| excalidraw (MIT) | `getSelectedItems` | 6 000 éléments | 76,6 → 12,6 ms (**−84 %**) |

**Pourquoi une précision de 10 à 17 % est voulue.** Le repérage ratisse large : il désigne des zones à lire, et c'est le modèle qui confirme ou écarte chaque signalement en lisant sa fenêtre. Un faux positif coûte la lecture d'une trentaine de lignes, jamais un mauvais correctif. La précision a été mesurée sur des signalements tirés au hasard, puis le détecteur a été corrigé et remesuré sur un autre tirage, jamais vu.

## 6. C# d'abord, pour Salvia

Le détecteur a **25 règles C#**, chacune avec son avant/après et ses pièges dans `references/csharp.md`. Les deux exemples de l'énoncé sont couverts : la concaténation de chaînes en boucle (règle Creedengo **GCI75**) et l'appel de service web en boucle, avec le N+1 SQL (**GCI72**) en ADO.NET, EF Core et Dapper. S'y ajoutent ce qu'on trouve dans une application de gestion : `HttpClient` recréé, LINQ en O(n²), `.Result` bloquant, export construit en mémoire, SQL concaténé qui pollue le cache de plans de SQL Server.

```text
$ node scripts/scan.mjs --code cs < tests/fixtures/Bad.cs.txt
GreenSkill scan : 1 fichiers de code (C# 1), 153 lignes, en 14 ms.
28 signalements : 6 high, 15 medium, 7 low.
Références à charger : references/csharp.md
HIGH   cs-http-loop                   extrait:40  | var r = await client.GetAsync(u); // expect: cs-http-loop
HIGH   cs-sql-loop [GCI72]            extrait:51  | cmd.ExecuteNonQuery(); // expect: cs-sql-loop
HIGH   cs-sql-loop [GCI72]            extrait:52  | var bail = _context.Baux.FirstOrDefault(b => b.LocataireId == l.Id); // expect: cs-sql-loo
HIGH   cs-sql-loop [GCI72]            extrait:54  | _context.SaveChanges(); // expect: cs-sql-loop
HIGH   cs-str-concat-loop [GCI75]     extrait:27  | result += line + ";"; // expect: cs-str-concat-loop
…
```

## 7. Ce qui n'est pas vérifié

- **Aucun gain C# mesuré** : le SDK .NET n'est pas installé sur la machine de l'équipe. Les gains mesurés sont en JavaScript et TypeScript ; les gains C# de la référence sont des ordres de grandeur connus, à mesurer avec BenchmarkDotNet.
- La précision a été étiquetée par des agents Claude, pas par des développeurs, sur de petits échantillons (marge d'environ ±10 points). La précision du skill complet (repérage puis lecture par le modèle) n'a pas été mesurée.
- Les requêtes de déclenchement (`evals/evals.json`) n'ont pas été jouées sur plusieurs modèles.
- Les facteurs d'énergie par token sont des hypothèses publiques, d'où les trois scénarios.

Tout est rejouable : les scripts, le corpus figé, les étiquettes de précision et les bancs d'essai sont dans le dossier du skill. Première version par le sous-groupe GreenSkill de l'équipe (pull request #23), reprise et étendue ensuite (pull requests #71 et #81).
