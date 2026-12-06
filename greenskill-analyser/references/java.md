# Java / Kotlin

Une section par règle de `scan.mjs`. **GCIxx** : règle Creedengo (ex-ecoCode) équivalente.

## java-str-concat-loop

**GCI75**. `String` est immuable : `s += x` dans une boucle recopie toute la chaîne à chaque tour, O(n²). Le compilateur optimise `a + b + c` sur **une** expression, pas à travers les tours de boucle.

```java
// avant
String result = "";
for (String line : lines) result += line + ";";
// après
StringBuilder sb = new StringBuilder();
for (String line : lines) sb.append(line).append(';');
String result = sb.toString();
```

Pièges : `String.join` / `Collectors.joining` n'ajoutent pas de séparateur final ; vérifier la liste vide. Sous cinq tours, ne pas corriger.

## java-net-db-loop

**GCI72**. N+1 : une requête ou un appel par élément. JDBC : `addBatch()` puis `executeBatch()` ; JPA : `JOIN FETCH` ou `@EntityGraph`, `findAllById(ids)` ; HTTP : point d'accès groupé. Pièges : un lot = une transaction (une erreur annule tout) ; ordre des résultats de `findAllById` non garanti ; limite de paramètres du SGBD sur les grosses listes `IN`.

## java-lookup-loop

`list.contains(x)` ou `indexOf` dans une boucle sur une `List` : O(n²). Correctif : `HashSet` / `HashMap` construit une fois. Pièges : `equals`/`hashCode` des objets, premier élément gardé (`putIfAbsent`).

## java-pattern-loop

`Pattern.compile` dans une boucle, ou `String.matches`, `replaceAll`, `replaceFirst`, `split` (motif de plus d'un caractère) qui recompilent le motif à chaque appel. Correctif : `private static final Pattern P = Pattern.compile(...)` puis `P.matcher(s)`.

## java-resource

Flux, lecteur ou fichier ouvert sans try-with-resources : il reste ouvert jusqu'au ramasse-miettes. Correctif : `try (var in = new FileInputStream(f)) { ... }`. Piège : ne pas fermer une ressource renvoyée à l'appelant.

## sql-select-star

`SELECT *` rapatrie des colonnes inutiles et empêche les index couvrants. Nommer les colonnes ; JPA : projection (interface ou DTO).

## Mesurer

JMH (`@Benchmark`, `-prof gc` pour les allocations). Protocole général et point d'équilibre : `mesure.md`.
