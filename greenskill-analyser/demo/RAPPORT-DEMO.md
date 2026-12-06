# GreenSkill : démonstration sur des projets open source

3 décembre 2026, Node 26.14, Windows 11, Claude Opus 5.5. Tout est rejouable avec les fichiers de ce dossier.

> Ce rapport raconte la première version du skill (3 décembre). Le banc d'essai à grande échelle du 4 décembre (57 dépôts, dont 27 en C#, 19 millions de lignes), la précision mesurée du détecteur et trois autres correctifs mesurés sont dans le [README du skill](../README.md), dans [corpus/](corpus/) et dans [mesures/](mesures/).

## En une phrase

Sur **json-server** (licence MIT, un serveur d'API factice très utilisé), GreenSkill a trouvé un parcours O(n × m) exécuté **à chaque requête** `?_embed=`. Après correction, la requête coûte **98 % de temps CPU en moins**, avec un résultat identique. La correction a coûté environ **18 Wh** en tokens (scénario médian) : elle est **remboursée après environ 23 000 requêtes**.

## 1. Repérage sur 8 projets (sans IA, 0 token)

| Projet | Fichiers de prod analysés | Alertes medium/high | Durée |
|---|---|---|---|
| axios | 83 | 9 | 189 ms |
| Chart.js | 98 | 17 | 261 ms |
| date-fns | 1 694 | 43 | 2,2 s |
| express | 7 | 0 | 43 ms |
| fastify | 36 | 3 | 119 ms |
| json-server | 10 | 4 | 41 ms |
| marked | 16 | 7 | 88 ms |
| undici | 120 | 14 | 361 ms |

Le premier passage donnait **plus de 1 000 alertes**. Les tests, les benchmarks et la doc étaient analysés, et quelques règles étaient trop larges : `Buffer.from(…)` pris pour une requête Supabase, `axios.create()` pris pour un appel réseau, `['a', 'b'].includes(x)` ou `str.indexOf('=')` pris pour un O(n²). Les règles ont été resserrées, et chaque faux positif est devenu un cas de test (`tests/fixtures/bad.tsx.txt`). Résultat : **97 alertes** sur le code de production des 8 projets, et le jeu de tests passe toujours (29/29).

## 2. Lecture ciblée par le modèle

Le modèle ne lit que les fenêtres autour des alertes. Sur json-server, 4 alertes :

| Alerte | Décision |
|---|---|
| `service.ts:72` `dependents.includes(key)` | écartée : quelques clés seulement |
| `service.ts:76` `items.filter(…)` | écartée : un seul passage |
| `matches-where.ts` `knownOps.includes('lt')`… | écartée : liste de 10 opérateurs au plus |
| **en lisant la fenêtre de `service.ts`** | **confirmé** : `embed()` fait un `find`/`filter` sur toute la collection liée, et `Service.find` l'appelle pour **chaque** élément |

C'est le partage des rôles voulu : le script désigne la zone chaude, le modèle comprend ce qui se passe d'une fonction à l'autre.

Autres alertes examinées et écartées : axios `seen.indexOf` (chaîne de prototypes de 3 à 5 objets), marked `await` des hooks (séquentiel voulu : chaque hook reçoit le résultat du précédent), undici `deepClone` par JSON (appelé une fois, à la construction d'un pool).

## 3. Correctif (json-server `src/service.ts`)

`GET /posts?_embed=comments` : pour 1 000 posts et 10 000 commentaires, l'ancien code faisait 10 millions de comparaisons par requête. Le correctif indexe la collection liée une fois par requête (`Map`), ce qui passe de O(n × m) à O(n + m). Diff complet : [json-server-embed/service.patch](json-server-embed/service.patch).

Comportement conservé, point par point :
- relation au singulier : **le premier** élément trouvé gagne, comme `Array.prototype.find` ;
- relation au pluriel : même ordre, et **un tableau neuf par élément**, comme `filter` ;
- clé étrangère absente, `null` ou orpheline : même résultat (`undefined` ou `[]`) ;
- collection liée absente : éléments renvoyés inchangés, dans un tableau neuf.

## 4. Mesure avant / après

Requête `GET /posts?_embed=comments&_embed=user`, 1 000 posts, 10 000 commentaires, 100 auteurs, avec des cas limites (doublon d'auteur, commentaires orphelins, clés `null` ou absentes). 30 exécutions dans des processus neufs, après 3 tours de chauffe.

| Mesure | Avant | Après | Gain |
|---|---|---|---|
| Temps CPU moyen par requête | 278 ms | 5,2 ms | **−98 %** |
| Temps réel médian | 226 ms | 1,4 ms | **−99 %** |
| Pic mémoire du processus | 68 Mo | 69 Mo | ≈ 0 |
| Résultat | identique | identique | ✅ |

**Contre-épreuve** : une version volontairement fausse, où le dernier doublon gagne au lieu du premier, est **refusée** par le banc d'essai (empreintes différentes, code de sortie 1).

Rejouer :

```bash
cd .claude/skills/greenskill-analyser/demo/json-server-embed
node ../../scripts/bench.mjs avant.mjs apres.mjs --runs 30
```

Limite : la bibliothèque `inflection` est remplacée par une version simplifiée, la même des deux côtés. La vraie est plus lente, et le code d'origine l'appelait pour chaque élément : le gain réel est donc **au moins** celui mesuré.

## 5. Coût en tokens et point d'équilibre

Tokens de la démo, comptés dans le journal de session : 37 000 en entrée, 2,98 millions relus en cache et 19 600 en sortie, sur 14 appels au modèle ([tokens.json](json-server-embed/tokens.json)). Ce total inclut aussi le réglage du détecteur : c'est un **majorant** du coût d'un seul correctif.

| Scénario | Coût des tokens | Gain par requête | Remboursé après |
|---|---|---|---|
| optimiste | 1,8 Wh | 1,52 mWh | **1 169 requêtes** |
| médian | 17,7 Wh | 0,76 mWh | **23 363 requêtes** (≈ 23 jours à 1 000 requêtes par jour) |
| pessimiste | 70,9 Wh | 0,38 mWh | **186 898 requêtes** |

Hypothèses (énergie par token, puissance d'un cœur, PUE) : [../references/mesure.md](../references/mesure.md). En CO₂, l'équilibre arrive 8 fois plus tard : l'électricité des centres de données d'IA (400 gCO₂e/kWh supposés) est plus carbonée que celle d'un serveur en France (50).

## 6. Sur notre propre code (dépôt de l'équipe, `main` du 3 décembre, f235018)

- Repérage : 12 fichiers de production en 40 ms, **0 alerte** (et 0 avec les tests, `--all`).
- Lecture ciblée des seuls fichiers « chauds », ceux qui tournent à chaque image : `Stage.tsx`, `DemoScene.tsx`, `Pebbles.tsx`, `Effects.tsx`. Aucune allocation ni `setState` dans `useFrame`, rendu à la demande en `low` ou en pause et arrêté hors écran, ombre de contact calculée une seule fois hors qualité haute, billes en un seul `InstancedMesh`, physique et effets chargés à part. **Rien à corriger** : le starter applique déjà `docs/PERF.md`.
- Coût de cette vérification : 3 100 tokens de sortie et 8 400 d'entrée, mais **1,3 million de tokens relus en cache**, parce qu'elle a tourné à la fin d'une longue conversation. Soit environ 6 Wh (scénario médian), dont 90 % pour relire le contexte. Dans une session neuve, ce poste disparaît presque.
- Ce qu'on en retient : quand le code est déjà sobre, le skill le dit sans inventer de problème.

## 7. Sur le musée de l'équipe (`main` du 3 décembre au soir, e11b682)

Le musée (33 fichiers dans `src/features/musee/`) est arrivé dans la soirée. Le skill est passé dessus.

**Le détecteur s'est d'abord trompé, et on l'a corrigé.** Premier passage : 43 alertes, dont 8 « graves ». En les lisant, on a trouvé 3 erreurs du détecteur :

| Fausse alerte | Cause | Correction |
|---|---|---|
| `scale.setScalar(…)`, `quaternion.setFromAxisAngle(…)` pris pour un `setState` React | la règle cherchait tout `set` + majuscule | elle ignore les méthodes d'objet (`.setX(…)`) |
| `filter(…).sort(…)` pris pour un tri dans une boucle | tout le reste de la ligne passait pour l'intérieur du callback | seul ce qui est entre les parenthèses du callback compte |
| matériaux créés dans un `useMemo` sur plusieurs lignes, ou dans une fonction utilitaire | le test ne regardait que la ligne courante | il remonte jusqu'à la déclaration qui englobe la ligne : seul le corps d'un composant compte |

Chaque cas est devenu un test (`tests/fixtures/ok-musee.tsx`) : l'ancien détecteur y lève 5 alertes, le nouveau aucune. Les 29 cas attendus sont toujours trouvés. Sur le musée, on passe de **43 alertes à 6**.

**Les 6 restantes, lues une par une :**

| Alerte | Décision |
|---|---|
| `Exhibit.tsx:122` `setCharge(true)` dans `useFrame` | écartée : protégée par `!charge`, elle ne s'exécute qu'une fois |
| `Portiques.tsx:49, 53` recherches dans une boucle | écartées : listes courtes, construites une seule fois |
| `sculptures.tsx:488` `useLayoutEffect` sans dépendances | pas rentable : 8 instances redessinées, et les rendus sont rares |
| `Musee.tsx:42` minuterie de 200 ms | voulue : l'horloge des souvenirs, nettoyée au démontage |
| `Planche.tsx:22` `<Canvas>` sans `frameloop` | écartée : page de réglage (`?planche`), pas la page publique |

**Trouvé en lisant, invisible pour le script** : dans `sculptures.tsx`, la fonction `dessiner`, appelée depuis `useFrame`, créait un `new Vector3(…)` par nœud allumé et **par image**, alors que `docs/PERF.md` demande zéro allocation dans `useFrame`. Correctif de 2 lignes : un seul vecteur réutilisé, mêmes matrices au bit près (20 000 entrées comparées). `npm run build` et les 63 tests passent. Proposé dans une PR à part ([#29](https://github.com/amazing-source/nuit-de-l-info/pull/29)), pour que l'équipe du musée la relise.

Le gain est petit, environ 480 objets par seconde en moins pour le ramasse-miettes, et on ne l'a pas chiffré en énergie : trop petit pour être mesuré proprement. Ce passage montre deux choses. Le détecteur s'améliore sur du vrai code. Et le modèle trouve ce que le script ne voit pas, d'une fonction à l'autre.

Suite : quelques heures plus tard, l'équipe a remplacé cette sculpture par un modèle 3D (`memoire.glb`). Le code fautif a disparu, et la PR #29 a été fermée sans fusion.

## 8. Second passage sur le musée (`main` du 4 décembre, 1 h, e26a3a6)

Le musée a beaucoup grandi : 42 fichiers, des décors par époque, du mobilier modélisé. Le scan relève 16 alertes en 141 ms.

| Alerte | Décision |
|---|---|
| `Exhibit.tsx:156-157` `setCharge` dans `useFrame` | écartée : protégée, avec un écart (2,4 / 3,4) qui évite les va-et-vient |
| `Decor.tsx:32` `setProches` dans `useFrame` | écartée : appelé seulement quand la liste change |
| `decor.ts:140, 180` recherches imbriquées pour placer le décor | mesurée : **12 ms une seule fois** pour 135 objets, puis gardé en mémoire. Pas rentable |
| `Mobilier.tsx`, `lots.ts`, `portiques.ts` recherches dans des boucles | écartées : au montage, sur des listes de quelques dizaines |
| `Musee.tsx:44`, `sfx.ts:279` minuteries | voulues : horloge des souvenirs, fondu du son (arrêté au volume final) |
| `Planche.tsx:22` | écartée, comme au premier passage |

**Un faux bon correctif, refusé par la mesure.** `Decor.tsx:26-29` refait à chaque image un `filter(…).map(…).join(' ')` sur les 5 époques, juste pour savoir si les époques proches ont changé. La règle du projet dit « zéro allocation dans `useFrame` ». On a écrit une version sans allocation, avec un masque de bits. Elle donne exactement les mêmes appels à `setProches` (27 190 images simulées, 16 631 changements comparés), le build passe et les 162 tests aussi. Mais mesurée sur une visite réaliste, elle est **plus lente** : 99 ns par image contre 85 ns avant, en alternant l'ordre des mesures. Le moteur JavaScript rend presque gratuits ces petits tableaux qui ne vivent qu'un instant. **Correctif non appliqué**, et la leçon a été ajoutée à `references/react-three.md`.

C'est le comportement qu'on attend du skill : une règle de bonne pratique n'est pas une preuve, et c'est la mesure qui tranche.

## 9. Un cas témoin : testhunch (Python, `main` du 22 novembre)

[testhunch](https://github.com/amazing-source/testhunch) est un outil open source (Apache-2.0) qui apprend de l'historique d'une CI quels tests lancer en premier. Il est tenu par un membre de l'équipe : on le dit, parce que c'est ce qui nous a permis de lire le code en sachant ce qu'il fait. C'est un projet soigné (typage strict, 129 fichiers de tests) : le bon endroit pour voir si le skill invente du travail.

Le scan de `src/` (18 fichiers, 3 512 lignes) prend 36 ms et relève **11 alertes**. Lecture des fenêtres signalées :

| Alerte | Décision |
|---|---|
| `store/base.py:83, 123, 260` test d'appartenance dans une boucle | **faux positifs** : les conteneurs sont un dictionnaire annoté, un ensemble en compréhension et un dictionnaire littéral. Recherche en temps constant |
| `upload.py:84-85` `body += …` dans une boucle | **faux positif** : `body` est un `bytearray`, qui grandit sur place |
| `cli.py:690` regex dans une boucle | **faux positif** : `for run in re.findall(…)` n'appelle la regex qu'une fois |
| `runners.py:80` `in changed_dirs` dans une boucle | vrai motif (`changed_dirs` est une liste), **non corrigé** : la liste contient les dossiers touchés par un seul changement, quelques éléments. Trop petit pour être mesuré |
| `store/postgres.py:36`, `store/sqlite.py:20` `fetchall()` | non corrigé : c'est l'utilitaire de lecture du stockage ; le volume dépend de chaque appelant, qui borne déjà ses requêtes |
| `upload.py:168, 173` `read()` | écartées : la réponse d'une API, quelques centaines d'octets |

**Aucun correctif appliqué.** C'est le résultat attendu sur un code déjà sobre, et le skill doit savoir le dire.

**Ce que ce passage a amélioré, c'est le détecteur.** Les cinq faux positifs sont devenus des cas de test (`tests/fixtures/bad.py`), et `scan.mjs` les écarte maintenant sans IA : il regarde comment le conteneur est défini ou annoté dans le fichier, reconnaît un `bytearray`, et ignore un appel de regex placé après `in`. Avec l'ancien détecteur, ces cas de test lèvent 5 alertes en trop ; avec le nouveau, aucune (`node tests/run.mjs` : 29 attendus, 29 trouvés, 0 en trop). Sur testhunch, le scan passe de **11 alertes à 5**, donc deux fois moins de lignes à faire lire au modèle.

Non mesuré : les tokens de cette lecture (elle a été faite dans une longue session, dont le coût ne se sépare pas).

## Ce que la démo montre, et ce qu'elle ne montre pas

- **Le gain grandit avec les données** : O(n × m) contre O(n + m). Avec 10 fois plus de posts et de commentaires, l'ancien code fait 100 fois plus de travail, le nouveau 10 fois plus. Le point d'équilibre arrive alors beaucoup plus tôt.
- **Le coût en tokens vient surtout du contexte relu** : 98 % des tokens sont des lectures de cache d'une longue conversation. Lancer le skill dans une **session neuve**, sur un seul dossier, coûte nettement moins cher. C'est la première piste pour rendre l'outil encore plus sobre.
- **Un correctif ne vaut que s'il tourne souvent.** json-server sert surtout en développement : à 50 requêtes `_embed` par jour, le scénario médian demande plus d'un an. Le skill doit dire « pas rentable » quand c'est le cas : c'est le sens de la colonne « Gravité = impact × fréquence » du rapport.
- Non vérifié : la suite de tests de json-server elle-même (`npm test` demande d'installer ses dépendances, ce qui n'a pas été fait). L'équivalence repose sur le banc d'essai et ses cas limites.
- Le correctif n'a pas été proposé aux mainteneurs de json-server.
