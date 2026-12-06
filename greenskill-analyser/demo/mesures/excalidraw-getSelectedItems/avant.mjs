// excalidraw/excalidraw @6515c7d, packages/excalidraw/components/LibraryMenuHeaderContent.tsx (getSelectedItems, l. 33-36), licence MIT : fonction copiée telle quelle, types retirés.
const getSelectedItems = (
  libraryItems,
  selectedItems,
) => libraryItems.filter((item) => selectedItems.includes(item.id));

// Données : bibliothèque de 6 000 éléments (plusieurs bibliothèques importées), tout sélectionné
// dans le désordre, plus 50 identifiants périmés (éléments déjà supprimés).
const TAILLE = 6000;

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const randomId = (r) => Array.from({ length: 21 }, () => ALPHABET[Math.floor(r() * ALPHABET.length)]).join('');

export const input = () => {
  const r = rng(7);
  const libraryItems = Array.from({ length: TAILLE }, (_, i) => ({
    id: randomId(r), status: i % 9 === 0 ? 'published' : 'unpublished', created: 1700000000000 + i * 1000, elements: [],
  }));
  const selectedItems = libraryItems.map((item) => item.id);
  for (let i = selectedItems.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [selectedItems[i], selectedItems[j]] = [selectedItems[j], selectedItems[i]];
  }
  for (let i = 0; i < 50; i++) selectedItems.push(randomId(r));
  return { libraryItems, selectedItems };
};

export default function ({ libraryItems, selectedItems }) {
  return getSelectedItems(libraryItems, selectedItems);
}
