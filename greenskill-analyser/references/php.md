# PHP

## php-db-loop

Requête par élément (N+1). PDO : une requête `WHERE id IN (?, ?, …)` avec des paramètres liés (jamais de concaténation : injection SQL). Eloquent : `with('relation')` (eager loading), `whereIn('id', $ids)`. Doctrine : `JOIN FETCH`. Pièges : ordre et absents (réindexer par id), taille de la liste `IN` (lots de quelques centaines).

## php-io-loop

`file_get_contents`, `curl_exec`, `fopen` dans une boucle. Lire une fois hors de la boucle ; HTTP : endpoint groupé, sinon `curl_multi_*` (en parallèle) et réutiliser le handle cURL (connexion gardée ouverte).

## php-in-array-loop

`in_array` / `array_search` dans une boucle : O(n²). Correctif : `$index = array_flip($liste);` puis `isset($index[$x])`. Pièges : `in_array` compare de façon lâche par défaut (`"1" == 1`, `"abc" == 0` en PHP 7) ; `array_flip` ne marche que pour des chaînes et entiers. Garder le comportement strict ou lâche d'origine.

## php-count-in-for

`for ($i = 0; $i < count($a); $i++)` : `count()` à chaque tour. Le sortir : `for ($i = 0, $n = count($a); $i < $n; $i++)`, ou `foreach`. Piège : si le tableau change de taille dans la boucle, garder l'ancien comportement.

## Pourquoi pas de règle pour « .= » en boucle

PHP agrandit sur place une chaîne qui n'est pas partagée : « $html .= $ligne » ne recopie pas toute la chaîne à chaque tour. Sur le corpus du banc d'essai, cette règle donnait 9 585 signalements (presque tous du HTML construit ligne à ligne), du bruit : elle a été retirée du détecteur. Ne corriger qu'avec une mesure qui montre le contraire.

## sql-select-star

`SELECT *` rapatrie des colonnes inutiles et empêche les index couvrants. Nommer les colonnes ; Eloquent : `select([...])`, Doctrine : requête partielle.
