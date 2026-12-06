// medusa transform « response » corrigé : deux index Map construits une fois (le premier gagne, comme find).
export { input } from './avant.mjs';

function premierPar(liste, cle) {
  const index = new Map();
  for (const element of liste ?? []) {
    if (!index.has(element[cle])) index.set(element[cle], element);
  }
  return index;
}

const response = (data) => {
  const linkByVariantId = premierPar(data.variantPriceSetLinks, 'variant_id');
  const priceSetById = premierPar(data.updatedPriceSets, 'id');
  return data.updatedVariants.map((variant) => {
    const linkForVariant = linkByVariantId.get(variant.id);
    const priceSetForVariant = priceSetById.get(linkForVariant?.price_set_id);
    return { ...variant, price_set: priceSetForVariant };
  });
};

export default function (data) {
  return response(data);
}
