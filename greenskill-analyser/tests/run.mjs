#!/usr/bin/env node
// Vérifie que scan.mjs trouve chaque « expect: » des fixtures, et rien d'autre.
// Les fixtures portent une extension neutre (Bad.cs.txt) : la langue vient de l'extension qui précède .txt.
// Usage : node tests/run.mjs   (code de sortie 1 en cas d'écart)
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFixtures } from '../scripts/fixtures.mjs';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const files = readdirSync(fixtures).map((name) => ({ name, text: readFileSync(join(fixtures, name), 'utf8') }));
const { expected, found, missing, extra } = checkFixtures(files);
console.log(`${expected} attendus, ${found} trouvés, ${missing.length} manqués, ${extra.length} en trop.`);
for (const m of missing) console.log('  MANQUÉ   ' + m);
for (const e of extra) console.log('  EN TROP  ' + e);
process.exit(missing.length || extra.length ? 1 : 0);
