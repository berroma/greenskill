# Format du rapport GreenSkill

Court, factuel, en français. Pas d'introduction sur le numérique responsable.

```markdown
## GreenSkill : <cible> (<date>)

Repérage : <n> fichiers analysés en <x> ms, <n> signalements (<h> high, <m> medium, <l> low).
Références chargées : <liste>.

### Correctifs appliqués

| # | Problème | Emplacement | Gravité | Ressource | Correctif | Gain |
|---|---|---|---|---|---|---|
| 1 | N+1 : un fetch par article | src/features/musee/load.ts:42 | high | Réseau | une requête `.in('id', ids)` | 200 → 1 requête (mesuré) |
| 2 | … | … | … | … | … | ~O(n²) → O(n) (estimé) |

Vérification : `<commande>` passe. Comportement identique : <comment c'est vérifié : banc d'essai, tests, relecture>.

### Proposés, non appliqués

| Problème | Emplacement | Pourquoi pas automatiquement |
|---|---|---|

### Écartés (faux positifs)

- `fichier:ligne` règle : raison en une ligne.

### Coût et point d'équilibre

| | Valeur |
|---|---|
| Tokens (entrée / cache lu / sortie) | … |
| Gain mesuré par exécution | … ms CPU, … requêtes |
| Point d'équilibre (médian) | … exécutions (≈ … jours à … par jour) |
| Point d'équilibre (pessimiste) | … exécutions |

Hypothèses : `references/mesure.md`. Non mesuré : <ce qui reste estimé>.
```

Règles :
- **Gravité** = impact × fréquence : `high` si sur un chemin chaud (par image, par requête, par élément d'une grande liste) ; `medium` si répété mais modéré ; `low` si ponctuel.
- **Gain** : écrire « mesuré » ou « estimé ». Jamais un chiffre estimé présenté comme mesuré.
- Lister ce qui n'a **pas** été vérifié.
