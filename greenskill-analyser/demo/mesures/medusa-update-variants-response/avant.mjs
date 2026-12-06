// medusajs/medusa @db8de99, packages/core/core-flows/src/product/workflows/update-product-variants.ts (transform « response », l. 266-282), licence MIT : fonction copiée telle quelle, types retirés.
const response = (data) => {
        return data.updatedVariants.map((variant) => {
          const linkForVariant = data.variantPriceSetLinks?.find(
            (link) => link.variant_id === variant.id
          )

          const priceSetForVariant = data.updatedPriceSets?.find(
            (priceSet) => priceSet.id === linkForVariant?.price_set_id
          )

          return { ...variant, price_set: priceSetForVariant }
        })
      }

// Données : synchronisation de prix (ERP) de 3 000 variantes en un appel. Liens et jeux de prix
// reviennent de la base dans un autre ordre ; 1 variante sur 40 n'a pas de prix, un lien en double.
const TAILLE = 3000;

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulid = (prefixe, r) => `${prefixe}_01JD8Q${Array.from({ length: 20 }, () => CROCKFORD[Math.floor(r() * 32)]).join('')}`;

function melange(tableau, r) {
  for (let i = tableau.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [tableau[i], tableau[j]] = [tableau[j], tableau[i]];
  }
  return tableau;
}

export const input = () => {
  const r = rng(11);
  const updatedVariants = Array.from({ length: TAILLE }, (_, i) => ({
    id: ulid('variant', r), title: `Taille ${i % 6} / Couleur ${i % 11}`, sku: `SKU-${i}`, product_id: `prod_${Math.floor(i / 8)}`,
  }));
  const variantPriceSetLinks = [];
  const updatedPriceSets = [];
  updatedVariants.forEach((variant, i) => {
    if (i % 40 === 0) return;
    const priceSetId = ulid('pset', r);
    variantPriceSetLinks.push({ variant_id: variant.id, price_set_id: priceSetId });
    updatedPriceSets.push({ id: priceSetId, prices: [{ amount: 1000 + i, currency_code: 'eur' }] });
  });
  variantPriceSetLinks.push({ variant_id: updatedVariants[5].id, price_set_id: 'pset_doublon' });
  return { updatedVariants, variantPriceSetLinks: melange(variantPriceSetLinks, r), updatedPriceSets: melange(updatedPriceSets, r) };
};

export default function (data) {
  return response(data);
}
