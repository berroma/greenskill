// excalidraw getSelectedItems corrigé : un Set des identifiants sélectionnés, construit une fois.
export { input } from './avant.mjs';

const getSelectedItems = (libraryItems, selectedItems) => {
  const selected = new Set(selectedItems);
  return libraryItems.filter((item) => selected.has(item.id));
};

export default function ({ libraryItems, selectedItems }) {
  return getSelectedItems(libraryItems, selectedItems);
}
