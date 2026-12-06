// json-server src/service.ts corrigé par GreenSkill (embedAll), types retirés.
import { inflection } from './data.mjs';
export { input } from './data.mjs';

function embedAll(db, name, items, related) {
  if (items.length === 0) return [];
  if (inflection.singularize(related) === related) {
    const relatedData = db.data[inflection.pluralize(related)];
    if (!relatedData) return [...items];
    const foreignKey = `${related}Id`;
    const byId = new Map();
    for (const relatedItem of relatedData) {
      if (!byId.has(relatedItem['id'])) byId.set(relatedItem['id'], relatedItem);
    }
    return items.map((item) => ({ ...item, [related]: byId.get(item[foreignKey]) }));
  }
  const relatedData = db.data[related];
  if (!relatedData) return [...items];

  const foreignKey = `${inflection.singularize(name)}Id`;
  const byForeignKey = new Map();
  for (const relatedItem of relatedData) {
    const key = relatedItem[foreignKey];
    const group = byForeignKey.get(key);
    if (group) group.push(relatedItem);
    else byForeignKey.set(key, [relatedItem]);
  }
  return items.map((item) => ({ ...item, [related]: byForeignKey.get(item['id'])?.slice() ?? [] }));
}

export default function find({ db, name, embeds }) {
  let results = db.data[name];
  embeds.forEach((related) => {
    results = embedAll(db, name, results, related);
  });
  return results;
}
