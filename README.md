# GreenSkill

Un skill pour **Claude Code** qui repère le code qui gaspille des ressources (CPU, mémoire, entrées/sorties, base de données, réseau), le corrige **sans changer son comportement**, puis **mesure le gain** et calcule si la correction rembourse l'énergie dépensée par l'IA.

Projet réalisé pendant **La Nuit de l'Info 2026** (défi « GreenSkill » de Salvia Développement), avec l'équipe « 1 of 1's » (MIAGE de Nanterre). Le dépôt d'origine de l'équipe : https://github.com/amazing-source/nuit-de-l-info

## En bref

- **Repérer sans IA** : un script (`scan.mjs`) signale les zones suspectes, pour 0 token.
- **Lire peu** : le modèle ne lit que quelques lignes autour de chaque signalement.
- **Corriger sans rien casser** : même résultat, même ordre, mêmes erreurs.
- **Prouver** : un banc d'essai compare l'avant et l'après, et refuse une correction qui change le résultat.
- **Point d'équilibre** : le coût en tokens contre l'énergie économisée, en trois scénarios.

Exemple réel (json-server) : la requête `?_embed=` passe de 278 ms à 5 ms de CPU (−98 %), résultat identique ; la correction est remboursée après environ 23 000 requêtes (scénario médian).

## Installation

Il faut Node.js 22 ou plus récent.

Copier le dossier `greenskill-analyser/` :

- dans `~/.claude/skills/` pour l'avoir dans **tous** ses projets ;
- ou dans `.claude/skills/` d'un seul projet.

## Utilisation

Dans Claude Code :

- en langage naturel : « réduis la consommation de `src/services/` » ;
- par commande : `/greenskill-analyser src/services --dry-run` (`--dry-run` pour analyser sans modifier, `--mesurer` pour chiffrer le gain).

Langages : C# et .NET d'abord, puis TypeScript/JavaScript (React, three.js), Python, Java et PHP.

## Tests

```sh
node greenskill-analyser/tests/run.mjs
```

## Pour aller plus loin

- [GREENSKILL.md](GREENSKILL.md) : le rendu complet du défi (méthode, étude de cas, coût contre gain)
- [greenskill-analyser/README.md](greenskill-analyser/README.md) : le README technique du skill
- [greenskill-analyser/demo/RAPPORT-DEMO.md](greenskill-analyser/demo/RAPPORT-DEMO.md) : le rapport de démonstration

## Licence

MIT, voir [LICENSE](LICENSE).
