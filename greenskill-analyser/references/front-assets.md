# Front : assets et bundle

Le poids transféré est payé à **chaque visite**, par chaque visiteur : c'est souvent le plus gros gain d'un site, avant le CPU.

## asset-weight

| Type | Correctif | Outil |
|---|---|---|
| PNG/JPEG lourd | WebP ou AVIF, à la taille affichée (×2 au maximum pour les écrans haute densité), `srcset` | `npx @squoosh/cli`, `cwebp`, `avifenc`, Sharp |
| Modèle 3D | Meshopt + textures WebP, textures ≤ 2048 px | `npx gltf-transform optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 2048` |
| HDR/EXR | plus petit (1k), ou éclairage procédural (Drei `Lightformer`) | |
| Vidéo | réencoder (H.264/AV1, bitrate adapté), `preload="none"`, affiche | `ffmpeg` |
| Son WAV | Opus/MP3 | `ffmpeg -i in.wav -c:a libopus -b:a 96k out.ogg` |
| Police TTF/OTF | woff2, sous-ensemble des caractères utilisés | `pyftsubset`, `glyphhanger` |

Pièges : ne jamais remplacer le fichier source sans garder l'original (le dire) ; vérifier visuellement (artefacts de compression) ; mettre à jour toutes les références (chemins, extension). Ces outils sont des dépendances : demander avant d'en installer un.

Gain à chiffrer : octets économisés × nombre de visites par mois.

## js-heavy-import

`import _ from 'lodash'`, `import moment from 'moment'` : toute la bibliothèque part dans le bundle, même pour une fonction.

- lodash : `import debounce from 'lodash/debounce'`, ou l'équivalent natif (`structuredClone`, `Array.prototype.flat`, `Object.groupBy`).
- moment (~70 Ko gzip avec les locales) : `Intl.DateTimeFormat`, `Intl.RelativeTimeFormat`, ou date-fns en imports nommés.
- Icônes : importer chaque icône par son chemin, pas tout le paquet.

Piège : les fonctions natives diffèrent parfois (lodash `_.get` tolère `null` partout, `debounce` natif n'existe pas). Ne remplacer que si le comportement est identique.

## Autres points à vérifier dans les zones lues

- `<img>` sans `loading="lazy"` (sauf l'image visible au premier écran, qui doit rester prioritaire), sans `width`/`height` (décalages de mise en page).
- Grosse dépendance chargée au démarrage alors qu'elle sert plus loin : `import()` dynamique / `React.lazy`.
- Polices Google, vidéos YouTube, scripts tiers : requêtes vers d'autres domaines, cookies, poids. Les héberger soi-même ou les charger au clic.
- Mesurer : `npx vite-bundle-visualizer` (ou l'onglet Coverage de Chrome), Lighthouse, EcoIndex.
