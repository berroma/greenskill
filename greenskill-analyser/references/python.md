# Python

## py-net-loop

Un appel HTTP par élément. Correctifs : un endpoint groupé (`?ids=1,2,3`) ; sinon réutiliser la connexion avec `requests.Session()` (évite une poignée de main TLS par appel) ; sinon parallèle borné (`concurrent.futures.ThreadPoolExecutor(max_workers=8)` ou `asyncio.gather` + `httpx.AsyncClient`). Pièges : quotas de l'API, ordre des résultats (`executor.map` le garde, `as_completed` non), gestion des erreurs par élément.

## py-db-loop

Requête par élément (N+1). Correctifs : `WHERE id = ANY(%s)` / `IN (...)` en une requête ; `executemany` pour les écritures ; ORM : `select_related` / `prefetch_related` (Django), `selectinload` / `joinedload` (SQLAlchemy). Pièges : ordre et absents (réindexer avec un dict), transaction (un `executemany` échoue d'un bloc).

## py-open-loop

Fichier ouvert et fermé à chaque tour. Ouvrir une fois autour de la boucle. Piège : si un autre processus lit le fichier pendant la boucle, les écritures sont maintenant tamponnées : appeler `flush()` si c'est nécessaire.

## py-pandas-loop

`pd.concat` ou `df.append` dans une boucle : copie tout le DataFrame à chaque tour, O(n²). Correctif : accumuler dans une liste puis un seul `pd.concat(liste)` (ou `pd.DataFrame(liste_de_dicts)`). Piège : l'index ; ajouter `ignore_index=True` si l'ancien code le réinitialisait.

## py-iterrows

`iterrows`, `apply(lambda)` : une fonction Python par ligne. Vectoriser : `df["c"] = df["a"] * df["b"]`, `np.where`, `.str.` et `.dt.`, `merge` au lieu de recherches. Pièges : types (iterrows convertit en Series, les entiers peuvent devenir flottants), NaN (les opérations vectorielles les propagent).

## py-str-concat-loop

`s += x` en boucle : CPython l'optimise parfois, mais pas toujours (référence partagée, autre implémentation). Correctif : `parts.append(x)` puis `"".join(parts)`, ou `io.StringIO`. Gain réel seulement sur des milliers de tours.

## py-lookup-loop

`if x in liste` ou `liste.index(x)` dans une boucle : O(n²). Correctif : un `set` (ou `dict`) construit une fois. Pour dédoublonner en gardant l'ordre : `list(dict.fromkeys(items))`. Pièges : les éléments doivent être hashables (pas de listes ni de dicts) ; `1 == 1.0 == True` dans un set.

Avant de corriger, vérifier le type du conteneur : dans un `dict`, un `set` ou un `frozenset`, `in` est déjà en temps constant, il n'y a rien à faire. Le script écarte ce cas quand le nom est défini ou annoté ainsi dans le fichier ; s'il vient d'ailleurs (un argument, un import), c'est à vérifier à la lecture. De même, `tampon += b"…"` sur un `bytearray` grandit sur place : ce n'est pas la concaténation coûteuse des `str` et des `bytes`.

## py-regex-loop

`re.match(motif, …)` dans une boucle : Python met en cache les motifs récents, le gain de `re.compile` est faible mais réel sur des boucles chaudes (recherche dans le cache à chaque appel). Précompiler au niveau du module.

## py-read-all

`read()`, `readlines()`, `fetchall()` : tout en mémoire. Pour un gros volume : `for line in f`, `fetchmany(1000)` ou un curseur serveur, `pd.read_csv(chunksize=…)`. Ne pas corriger pour un petit fichier de configuration.

## py-sleep-poll

Boucle avec `sleep` qui vérifie un état : préférer un événement (`threading.Event.wait`, `asyncio.Event`, webhook, file de messages, inotify/watchdog). Au minimum : intervalle croissant.

## py-deepcopy-loop

`deepcopy` à chaque tour : souvent inutile. Copier une fois, ou une copie superficielle (`dict(d)`, `list(l)`) si un seul niveau change.

## sql-select-star

`SELECT *` rapatrie des colonnes inutiles et empêche les index couvrants. Nommer les colonnes ; Django : `.only()` / `.values()`, SQLAlchemy : `load_only()`.

## Mesurer en Python

`python -m timeit`, `tracemalloc` (pic mémoire), `time.process_time()` (CPU), CodeCarbon (`EmissionsTracker`) pour l'énergie. Voir `mesure.md`.
