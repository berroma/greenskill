# React, three.js, React Three Fiber

Une boucle d'image tourne 60 fois par seconde (120 sur certains écrans) : tout coût y est multiplié par 3 600 par minute. C'est la zone la plus rentable à corriger.

## r3f-alloc-frame

`new Vector3()` (ou `Quaternion`, `Matrix4`, `Color`…) dans `useFrame` ou `requestAnimationFrame` : des milliers d'objets par seconde pour le ramasse-miettes, qui provoque des saccades.

```tsx
// avant
useFrame(() => { const t = new THREE.Vector3(0, 1, 0); ref.current.position.lerp(t, 0.1); });
// après : un objet réutilisé, créé une fois au niveau du module (ou useMemo / useRef)
const target = new THREE.Vector3();
useFrame(() => { ref.current.position.lerp(target.set(0, 1, 0), 0.1); });
```

Piège : un objet au niveau du module est **partagé entre toutes les instances** du composant. S'il garde un état entre deux images, utiliser `useMemo(() => new THREE.Vector3(), [])` (un par instance).

Mesurer avant de corriger les **petits tableaux et chaînes de vie très courte** (un `filter(…).map(…).join()` sur 5 éléments) : le moteur JavaScript les rend presque gratuits, et une version « sans allocation » peut être plus lente. Sur le musée de l'équipe, une boucle avec un masque de bits était 15 % plus lente que le `filter/map/join` qu'elle remplaçait (85 ns contre 99 ns par image) : correctif refusé. La règle vaut surtout pour les objets three.js (`Vector3`, `Matrix4`…) créés en nombre, par instance ou par nœud.

## r3f-setstate-frame

`setState` dans `useFrame` : React re-rend le composant (et ses enfants) à chaque image.

```tsx
// avant
const [angle, setAngle] = useState(0);
useFrame((s) => setAngle(s.clock.elapsedTime));
return <mesh rotation-y={angle} />;
// après : muter la ref, React ne re-rend plus
const ref = useRef<THREE.Mesh>(null!);
useFrame((s) => { ref.current.rotation.y = s.clock.elapsedTime; });
return <mesh ref={ref} />;
```

Piège : si la valeur sert aussi à l'affichage HTML (un score, un texte), la garder dans un état mais la mettre à jour rarement (quand elle change vraiment, ou 4 fois par seconde), ou écrire directement dans le DOM via une ref. Avec Zustand : lire avec `useStore.getState()` dans `useFrame`, pas avec le hook.

## r3f-resource-in-render / r3f-resource-frame

`new BoxGeometry()`, `new MeshStandardMaterial()`, `new TextureLoader().load()` dans le corps d'un composant : recréés à **chaque rendu**, et l'ancienne ressource GPU n'est jamais libérée (fuite mémoire GPU).

Correctifs, du meilleur au moins bon :
1. JSX déclaratif : `<boxGeometry args={[1, 1, 1]} />`, R3F gère la création et le `dispose`.
2. `useMemo(() => new THREE.BoxGeometry(1, 1, 1), [])` + `useEffect(() => () => geo.dispose(), [geo])`.
3. Textures : `useTexture` (Drei) ou `useLoader(TextureLoader, url)`, mis en cache.

Piège : si les arguments dépendent de props, les mettre dans le tableau de dépendances de `useMemo`.

## r3f-dispose

Ressources créées à la main (hors JSX, hors `useMemo`) : vérifier qu'un `dispose()` est appelé quand elles ne servent plus (`geometry.dispose()`, `material.dispose()`, `texture.dispose()`, `renderTarget.dispose()`). Sinon, la mémoire GPU grimpe à chaque changement de scène.

## r3f-frameloop

`<Canvas>` sans `frameloop` : rendu continu, même scène immobile. Pour une scène qui ne bouge que sur interaction : `frameloop="demand"` et `invalidate()` après chaque changement. C'est le plus gros gain d'éco-conception d'une page 3D. Dans le dépôt de la Nuit de l'Info, `<Stage>` gère déjà ce réglage : vérifier qu'on passe bien par lui.

Piège : avec `demand`, une animation `useFrame` ne tourne plus d'elle-même ; il faut appeler `invalidate()` dans la boucle tant qu'elle est en cours.

## react-effect-no-deps

`useEffect(fn)` sans tableau : relancé après **chaque** rendu. Si l'effet abonne, mesure ou appelle le réseau, c'est autant de fois.

Correctif : ajouter le tableau exact des valeurs lues (`[]` si aucune). Piège : un tableau incomplet donne des valeurs périmées ; lister toutes les props et états lus dans l'effet. Si l'effet doit vraiment tourner à chaque rendu (rare : synchroniser une mesure), laisser et le dire.

## Autres gaspillages React à repérer dans les zones lues

- Objet ou fonction créé en ligne et passé à un composant `memo` : la mémoïsation ne sert à rien (`useMemo`/`useCallback`, ou React Compiler).
- Liste longue (plus de quelques centaines d'éléments) rendue d'un coup : virtualiser.
- Contexte qui contient une valeur changeant souvent : tous les consommateurs re-rendent ; découper ou passer par Zustand avec un sélecteur.
- Sélecteur Zustand qui renvoie un nouvel objet à chaque appel : re-rendu à chaque changement du store ; sélectionner des valeurs simples ou utiliser `useShallow`.
- GSAP/Motion : animer `transform` et `opacity`, pas `width/top/left` ; nettoyer avec `useGSAP` ou `ctx.revert()`.
- Objets répétés en 3D (arbres, particules) : `<Instances>` / `InstancedMesh` au lieu d'un mesh chacun.
