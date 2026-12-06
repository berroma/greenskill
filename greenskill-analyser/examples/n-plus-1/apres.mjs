// Même résultat : une seule requête groupée, puis un Set pour les favoris (O(n) au lieu de O(n²)).
export { input, mockFetch } from './avant.mjs';

export default async function load({ ids, favorites }) {
  const r = await fetch(`/api/inventions?ids=${ids.join(',')}`);
  const byId = new Map((await r.json()).map((it) => [it.id, it]));
  const fav = new Set(favorites);
  return ids.map((id) => byId.get(id)).map((it) => ({ ...it, favorite: fav.has(it.id) }));
}
