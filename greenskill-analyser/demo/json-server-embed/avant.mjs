// json-server src/service.ts d'origine (embed + étape « Include » de Service.find), types retirés.
import { inflection } from './data.mjs';
export { input } from './data.mjs';

function embed(db, name, item, related) {
  if (inflection.singularize(related) === related) {
    const relatedData = db.data[inflection.pluralize(related)];
    if (!relatedData) {
      return item;
    }
    const foreignKey = `${related}Id`;
    const relatedItem = relatedData.find((relatedItem) => {
      return relatedItem['id'] === item[foreignKey];
    });
    return { ...item, [related]: relatedItem };
  }
  const relatedData = db.data[related];

  if (!relatedData) {
    return item;
  }

  const foreignKey = `${inflection.singularize(name)}Id`;
  const relatedItems = relatedData.filter(
    (relatedItem) => relatedItem[foreignKey] === item['id'],
  );

  return { ...item, [related]: relatedItems };
}

export default function find({ db, name, embeds }) {
  let results = db.data[name];
  embeds.forEach((related) => {
    results = results.map((item) => embed(db, name, item, related));
  });
  return results;
}
