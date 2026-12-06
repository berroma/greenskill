# Méthode de mesure (reproductible)

Le message central : **après combien d'exécutions le code corrigé a-t-il remboursé les tokens dépensés pour le corriger ?**

## 1. Isoler avant / après

Copier la fonction concernée deux fois, telle quelle puis corrigée, dans `bench/<cas>/avant.mjs` et `apres.mjs` :

```js
export const input = () => ({ ids: Array.from({ length: 200 }, (_, i) => i) }); // données réalistes
export function mockFetch(url) { return { id: Number(url.split('/').pop()) }; } // si le code appelle fetch
export default async function ({ ids }) { /* code d'origine ou corrigé, inchangé par ailleurs */ }
```

Règles : mêmes données pour les deux versions ; une taille **réaliste** (celle de la production, pas 10 éléments) et la noter ; pas d'aléatoire non initialisé.

## 2. Lancer le banc

```bash
node <skill>/scripts/bench.mjs bench/<cas>/avant.mjs bench/<cas>/apres.mjs --runs 30 --latency 20 --out bench/<cas>/bench.json
```

- Chaque version tourne dans un **processus neuf**, avec 3 tours de chauffe (JIT), puis 30 mesures ; temps réel : la **médiane** ; temps CPU : la **moyenne** (total ÷ exécutions, car l'horloge CPU de Windows avance par pas d'environ 15 ms).
- Mesuré : temps CPU (`process.cpuUsage`), temps réel, pic mémoire (`maxRSS`), appels `fetch` (simulés avec une latence fixe), compteurs libres (`globalThis.greenskill.count('io')`).
- Le banc compare l'empreinte des deux résultats : **différents = correctif refusé**.
- Pour réduire le bruit : machine branchée sur secteur, autres applications fermées, relancer deux fois et vérifier que les médianes concordent à ±10 %.

Autres langages : Python `pyperf` ou `timeit` + `tracemalloc` ; C# BenchmarkDotNet (`[MemoryDiagnoser]`) ; Java JMH. Énergie mesurée directement : CodeCarbon (Python, RAPL), Scaphandre (Linux), `perf stat -e power/energy-pkg/`. Sur Windows sans RAPL, rester sur le temps CPU × puissance (hypothèse ci-dessous).

Front : Lighthouse (poids, TBT), EcoIndex, onglet Performance de Chrome ; gain = octets ou temps CPU par visite.

## 3. Compter les tokens

```bash
node <skill>/scripts/tokens.mjs --since <heure de début de l'analyse> --out tokens.json
```

Lit le journal de la session Claude Code (`~/.claude/projects/…/*.jsonl`) : tokens d'entrée, écriture et lecture de cache, sortie. Si plusieurs correctifs sortent d'une même session, répartir le coût avec `--share` dans le calcul suivant (ex. `--share 0.25` pour un correctif sur quatre), ou imputer tout au correctif principal (plus prudent).

## 4. Calculer le point d'équilibre

```bash
node <skill>/scripts/breakeven.mjs --tokens tokens.json --bench bench/<cas>/bench.json --runs-per-day 1000
```

### Hypothèses (à afficher dans le rapport)

| Facteur | Optimiste | Médian | Pessimiste |
|---|---|---|---|
| Énergie par token de sortie | 0,1 J | 1 J | 4 J |
| Par token d'entrée (et écriture cache) | 0,01 J | 0,1 J | 0,4 J |
| Par token lu en cache | 0,001 J | 0,01 J | 0,04 J |
| PUE du centre de données | 1,2 | 1,2 | 1,2 |
| Puissance d'un cœur CPU occupé | 20 W | 10 W | 5 W |
| Énergie d'une requête évitée (réseau + serveur) | 5 J | 1 J | 0,2 J |
| Transfert de données | 0,06 kWh/Go | 0,03 kWh/Go | 0,006 kWh/Go |
| Mix électrique : IA / exécution | 400 / 50 gCO₂e/kWh | idem | idem |

D'où viennent ces ordres de grandeur, et pourquoi une fourchette :

- **Tokens** : les fournisseurs ne publient pas l'énergie par token de leurs modèles. Des mesures publiques sur des modèles ouverts donnent quelques joules par token de sortie sur du matériel de 2023 (par exemple l'étude « From Words to Watts », Samsi et al., 2023, environ 3 à 4 J/token pour LLaMA-65B) ; les serveurs récents qui traitent les requêtes par lots font nettement moins. La lecture d'entrée (prefill) coûte bien moins par token que la génération, et la lecture de cache encore moins. D'où le facteur 40 entre l'optimiste et le pessimiste : c'est l'incertitude réelle, il faut la montrer.
- **CPU** : un cœur de portable chargé consomme quelques watts à une quinzaine de watts au-delà du repos.
- **Réseau** : les estimations d'intensité énergétique d'Internet par Go varient d'un facteur 10 selon les études et les années.
- **Mix électrique** : France autour de 20 à 60 gCO₂e/kWh selon les années (RTE) ; centres de données d'IA souvent sur des réseaux plus carbonés. Régler avec `--grid-llm` et `--grid-exec`.

Le scénario **pessimiste** est celui à défendre devant un jury : si le correctif se rembourse même là, l'argument tient.

## 5. Ce qu'on ne mesure pas (le dire)

- L'énergie pour fabriquer les machines (part souvent majoritaire du numérique) : elle joue en faveur de la sobriété mais n'entre pas dans le calcul.
- Le temps humain gagné ou perdu.
- Les tokens de la conception du skill lui-même (une fois pour toutes, amortis sur tous les projets analysés) : les donner à part si on les connaît.
