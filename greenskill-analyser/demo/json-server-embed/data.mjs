// Données de test déterministes pour GET /posts?_embed=comments&_embed=user (json-server).
// 1 000 posts, 10 000 commentaires, 100 auteurs. Cas limites inclus : commentaires orphelins,
// clé étrangère null ou absente, auteur en double (le premier doit gagner), post sans auteur.
export const SIZES = { posts: 1000, comments: 10000, users: 100 };

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

export function makeDb() {
  const r = rng(42);
  const users = Array.from({ length: SIZES.users }, (_, i) => ({ id: String(i), name: `Auteur ${i}` }));
  users.push({ id: '7', name: 'Doublon (ne doit jamais apparaître)' });
  const posts = Array.from({ length: SIZES.posts }, (_, i) => ({
    id: String(i), title: `Invention ${i}`, ...(i % 97 === 0 ? {} : { userId: String(Math.floor(r() * SIZES.users)) }),
  }));
  const comments = Array.from({ length: SIZES.comments }, (_, i) => ({
    id: `c${i}`, body: `Commentaire ${i}`,
    postId: i % 500 === 0 ? null : i % 777 === 0 ? undefined : String(Math.floor(r() * (SIZES.posts + 50))),
  }));
  return { data: { posts, comments, users } };
}

// Remplace la bibliothèque inflection (non installée) : même règle pour avant et après.
// La vraie inflection est plus lente : le gain mesuré ici est donc sous-estimé.
export const inflection = {
  singularize: (w) => (w.endsWith('s') ? w.slice(0, -1) : w),
  pluralize: (w) => (w.endsWith('s') ? w : `${w}s`),
};

export const input = () => ({ db: makeDb(), name: 'posts', embeds: ['comments', 'user'] });
