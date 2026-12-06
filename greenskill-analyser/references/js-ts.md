# JavaScript / TypeScript / Node

Lire seulement les sections des règles signalées. Chaque section : pourquoi, correctif, pièges qui changeraient le comportement.

## js-await-loop

`await` dans un `for`/`while` : les appels partent l'un après l'autre, le temps total est la somme des latences.

```js
// avant
for (const id of ids) out.push(await getItem(id));
// après : un seul appel groupé si l'API le permet (le meilleur gain)
const out = await getItems(ids);
// sinon : en parallèle, ordre conservé par Promise.all
const out = await Promise.all(ids.map((id) => getItem(id)));
```

Pièges : un appel dépend du précédent (pagination, curseur) → ne pas paralléliser. API à quota → limiter la concurrence (lots de 5 à 10). La première erreur n'arrête plus les suivantes : si c'était voulu, le dire. Gain : temps × N, pas d'économie d'énergie côté serveur, sauf si l'appel groupé existe.

## js-net-loop

Requête réseau ou base de données par élément (N+1). Le correctif qui économise vraiment : **une seule requête** pour N éléments.

```js
// Supabase : avant
for (const id of ids) { const { data } = await supabase.from('items').select('*').eq('id', id); }
// après
const { data } = await supabase.from('items').select('id,title').in('id', ids);
// ORM : include/join au lieu d'une requête par parent (Prisma include, Sequelize include, SQL JOIN … WHERE id = ANY($1))
```

Pièges : l'ordre du résultat groupé n'est pas garanti, réordonner avec une `Map` si l'ordre comptait. Les absents : l'ancienne version levait peut-être une erreur par id manquant. Limite de taille d'URL/`IN` : découper en lots de quelques centaines. Gain : N-1 allers-retours, N-1 parsings, moins de charge serveur.

## js-sync-io-loop

`readFileSync` & co dans une boucle : bloque le thread à chaque tour, et relit souvent le même fichier.

Correctif : lire une fois hors de la boucle (et mettre en cache), ou passer à `fs.promises` avec un `Promise.all` borné. Pour un gros fichier : `createReadStream` + `readline`. Piège : un fichier modifié pendant la boucle (rare) ne serait plus relu.

## js-lookup-loop

`.includes/.indexOf/.find/.some/.filter` sur un tableau, dans une boucle sur un autre tableau : O(n × m).

```js
// avant
const common = a.filter((x) => b.includes(x));
// après : O(n + m)
const bSet = new Set(b);
const common = a.filter((x) => bSet.has(x));
// recherche d'objet par clé
const byId = new Map(users.map((u) => [u.id, u]));
const owner = byId.get(post.userId);
```

Pièges : `Set` compare avec SameValueZero (`NaN` trouvé, `-0 === 0`) comme `includes`, mais **pas** comme `indexOf` (qui ne trouve pas `NaN`). Objets : identité, pas égalité profonde. `.find` renvoie le **premier** élément : avec des doublons de clé, construire la `Map` en gardant le premier (`if (!m.has(k)) m.set(k, v)`). Ne pas corriger si les tableaux font moins d'une cinquantaine d'éléments : le gain est nul.

## js-sort-loop

Tri dans une boucle : O(n log n) à chaque tour. Trier une fois avant, ou maintenir l'ordre par insertion. Piège : `sort` modifie le tableau en place, `toSorted` non.

## js-spread-accumulate

`acc = [...acc, x]` ou `({ ...acc, [k]: v })` dans un `reduce` : copie complète à chaque tour, O(n²) en temps **et** en mémoire.

```js
// avant
const byId = rows.reduce((acc, r) => ({ ...acc, [r.id]: r }), {});
// après
const byId = {};
for (const r of rows) byId[r.id] = r;
// ou : Object.fromEntries(rows.map((r) => [r.id, r]))
```

Piège : l'ancienne version ne mutait jamais l'objet initial. Si l'accumulateur initial est partagé (passé en paramètre, état React), en créer un neuf.

## js-regex-loop

`new RegExp(motif)` dans une boucle recompile le motif à chaque tour. La sortir de la boucle (ou au niveau du module si le motif est fixe). Piège : une regex avec le drapeau `g` ou `y` garde `lastIndex` entre deux `test()`/`exec()` : remettre `re.lastIndex = 0` à chaque tour, ou retirer `g` si seul `test` est utilisé.

## js-json-clone

`JSON.parse(JSON.stringify(x))` : sérialise tout en texte puis reparse. Correctifs, du meilleur au moins bon :
1. Ne pas copier du tout (on ne modifie pas l'objet ensuite).
2. Copie superficielle `{ ...x }` / `[...x]` si un seul niveau est modifié.
3. `structuredClone(x)`.

Pièges : JSON perd `undefined`, les fonctions, `Date` (devient chaîne), `Map/Set`, `NaN/Infinity` (deviennent `null`). `structuredClone` les **garde** : si le code d'après comptait sur ces pertes (ex. `date` en chaîne), garder JSON ou convertir explicitement. `structuredClone` lève une erreur sur les fonctions.

## js-str-concat-loop

En JavaScript, `s += x` est optimisé (ropes) : rarement un vrai problème. Ne corriger que si le volume est grand (milliers de tours) et la chaîne relue entre deux tours. Correctif : `parts.push(x)` puis `parts.join('')`.

## js-dom-query-loop

Même requête DOM à chaque tour : la sortir de la boucle. Piège : si le DOM change pendant la boucle, la requête relue pouvait trouver un nouvel élément.

## js-layout-thrash

Lecture de mise en page (`offsetHeight`, `getBoundingClientRect`, `getComputedStyle`) mêlée à des écritures de style dans une boucle ou à chaque image : le navigateur recalcule la mise en page à chaque lecture.

Correctif : lire tout d'abord, écrire ensuite ; mesurer une fois et mettre en cache, recalculer sur `ResizeObserver`. Animation : `transform` plutôt que `top/left/width`.

## js-console-hot

`console.log` dans une boucle d'image : 60 sorties par seconde, et les objets loggés ne sont jamais libérés tant que la console est ouverte. Supprimer, ou garder derrière un drapeau de debug.

## js-polling

`setInterval` qui interroge un serveur : requêtes même quand rien ne change. Correctifs : événements temps réel (WebSocket, SSE, Supabase Realtime), sinon suspendre quand l'onglet est caché (`document.visibilityState`) et espacer (backoff). Piège : un intervalle sans `clearInterval` survit au composant (voir js-interval-leak).

## js-listener-leak / js-interval-leak / js-observer-leak

Écouteur, minuterie ou observer créé sans être retiré : la fonction et tout ce qu'elle capture restent en mémoire, et continuent de tourner après le démontage.

```js
useEffect(() => {
  const onResize = () => setW(innerWidth);
  addEventListener('resize', onResize, { passive: true });
  const id = setInterval(tick, 1000);
  return () => { removeEventListener('resize', onResize); clearInterval(id); };
}, []);
// ou : un AbortController et { signal } pour tout retirer d'un coup
```

Le script signale un fichier qui ajoute sans jamais retirer : vérifier que ce n'est pas un écouteur volontairement permanent (au niveau du module, une seule fois).

## sql-select-star

`SELECT *` rapatrie toutes les colonnes (dont les gros champs texte/JSON). Lister les colonnes utilisées. Piège : vérifier tout le code qui lit le résultat avant de retirer une colonne.
