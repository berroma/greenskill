// Exemple : charger 200 œuvres du musée, une requête par œuvre (N+1) + recherche O(n²) des favoris.
export const input = () => ({
  ids: Array.from({ length: 200 }, (_, i) => i + 1),
  favorites: Array.from({ length: 2000 }, (_, i) => i * 3),
});

export function mockFetch(url) {
  const q = new URL(url, 'https://musee.test').searchParams.get('ids');
  if (q) return q.split(',').map((id) => ({ id: Number(id), title: `Invention ${id}` }));
  const id = Number(url.split('/').pop());
  return { id, title: `Invention ${id}` };
}

export default async function load({ ids, favorites }) {
  const items = [];
  for (const id of ids) {
    const r = await fetch(`/api/inventions/${id}`);
    items.push(await r.json());
  }
  return items.map((it) => ({ ...it, favorite: favorites.includes(it.id) }));
}
