// GreenSkill : compare les signalements du détecteur aux marqueurs « expect: règle » d'un fichier de test.
// Sert à tests/run.mjs et aux tests Vitest du dépôt. Une fixture s'appelle « nom.<ext>.txt » :
// l'extension neutre empêche les outils d'analyse de prendre ce code faux exprès pour du vrai code.
import { extname } from 'node:path';
import { scanText, LANG_BY_EXT } from './scan.mjs';

export function fixtureLang(name) {
  const base = name.endsWith('.txt') ? name.slice(0, -4) : name;
  return LANG_BY_EXT[extname(base).toLowerCase()] ?? null;
}

export function expectedMarkers(name, text) {
  const out = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const m = /expect:\s*([\w-]+(?:\s*,\s*[\w-]+)*)/.exec(l);
    if (m) for (const id of m[1].split(',')) out.push(`${name}:${i + 1}:${id.trim()}`);
  });
  return out;
}

export function checkFixtures(files) {
  const expected = new Set();
  const found = new Set();
  for (const { name, text } of files) {
    const lang = fixtureLang(name);
    if (!lang) continue;
    for (const e of expectedMarkers(name, text)) expected.add(e);
    for (const f of scanText(text, lang, name).findings) found.add(`${f.file}:${f.line}:${f.id}`);
  }
  return {
    expected: expected.size,
    found: found.size,
    missing: [...expected].filter((e) => !found.has(e)),
    extra: [...found].filter((f) => !expected.has(f)),
  };
}
