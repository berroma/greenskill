// strapi findUniqueUID corrigé : un Set des slugs existants, construit une fois, au lieu de includes à chaque essai.
import { definirDocuments, strapi } from './avant.mjs';
export { input } from './avant.mjs';

const uidService = {
  async findUniqueUID({ contentTypeUID, field, value, locale }) {
    const foundDocuments = await strapi.documents(contentTypeUID).findMany({
      filters: { [field]: { $startsWith: value } },
      locale,
      status: 'draft',
    });

    if (!foundDocuments || foundDocuments.length === 0) {
      return value;
    }

    const possibleCollisions = new Set(
      Array.isArray(foundDocuments) ? foundDocuments.map((doc) => doc[field]) : [foundDocuments[field]]
    );

    if (!possibleCollisions.has(value)) {
      return value;
    }

    let i = 1;
    let tmpUId = `${value}-${i}`;
    while (possibleCollisions.has(tmpUId)) {
      i += 1;
      tmpUId = `${value}-${i}`;
    }

    return tmpUId;
  },
};

export default async function ({ documents, args }) {
  definirDocuments(documents);
  return uidService.findUniqueUID(args);
}
