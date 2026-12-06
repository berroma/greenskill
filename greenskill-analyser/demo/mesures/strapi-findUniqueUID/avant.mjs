// strapi/strapi @af5c241, packages/core/content-manager/server/src/services/uid.ts (findUniqueUID, l. 54-102), licence MIT : fonction copiée telle quelle, types retirés.
// Seul ajout : un faux `strapi.documents().findMany()` qui renvoie les brouillons préparés par input().
let documentsEnBase = [];
export const definirDocuments = (documents) => { documentsEnBase = documents; };
export const strapi = { documents: () => ({ findMany: async () => documentsEnBase }) };

const uidService = {
  async findUniqueUID({
    contentTypeUID,
    field,
    value,
    locale,
  }) {
    const foundDocuments = await strapi.documents(contentTypeUID).findMany({
      filters: {
        [field]: { $startsWith: value },
      },
      locale,
      // TODO: Check UX. When modifying an entry, it only makes sense to check for collisions with other drafts
      // However, when publishing this "available" UID might collide with another published entry
      status: 'draft',
    });

    if (!foundDocuments || foundDocuments.length === 0) {
      // If there are no documents found we can return the value as is
      return value;
    }

    let possibleCollisions;
    if (!Array.isArray(foundDocuments)) {
      possibleCollisions = [foundDocuments[field]];
    } else {
      possibleCollisions = foundDocuments.map((doc) => doc[field]);
    }

    // If there are no documents sharing the proposed UID, we can return the value as is
    if (!possibleCollisions.includes(value)) {
      return value;
    }

    let i = 1;
    let tmpUId = `${value}-${i}`;
    while (possibleCollisions.includes(tmpUId)) {
      // While there are documents sharing the proposed UID, we need to find a new one
      // by incrementing the suffix until we find a unique one
      i += 1;
      tmpUId = `${value}-${i}`;
    }

    return tmpUId;
  },
};

// Données : 8 000 brouillons dont le slug commence par « t-shirt » (catalogue importé : t-shirt,
// t-shirt-1 … t-shirt-7499 et 500 slugs voisins comme t-shirt-noir-12), dans l'ordre de la base.
const TAILLE = 8000;

export const input = () => {
  const documents = Array.from({ length: TAILLE }, (_, i) => {
    if (i % 16 === 3) return { id: i + 1, slug: `t-shirt-noir-${i}` };
    const n = i - Math.floor((i + 12) / 16);
    return { id: i + 1, slug: n === 0 ? 't-shirt' : `t-shirt-${n}` };
  });
  for (let i = 0; i < documents.length; i += 7) {
    const j = (i * 7919) % documents.length;
    [documents[i], documents[j]] = [documents[j], documents[i]];
  }
  return { documents, args: { contentTypeUID: 'api::product.product', field: 'slug', value: 't-shirt' } };
};

export default async function ({ documents, args }) {
  definirDocuments(documents);
  return uidService.findUniqueUID(args);
}
