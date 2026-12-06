#!/usr/bin/env node
// GreenSkill : banc d'essai du détecteur sur un corpus de dépôts open source, rejouable par tous.
//
//   node corpus.mjs plan --dir <dossier> [--list demo/corpus/corpus.json] > clone.sh   puis   bash clone.sh
//       commandes git : clone superficiel, épinglé sur le commit du manifeste, fichiers source seulement.
//       Le script n'exécute rien lui-même : on relit les commandes avant de les lancer.
//   node corpus.mjs scan --dir <dossier> [--list …] [--out resultats.json] [--md resultats.md] [--findings f.jsonl]
//   node corpus.mjs sample --findings f.jsonl --dir <dossier> --strata cs:50,js:20 [--seed 42] [--window 6]
//   node corpus.mjs precision --labels etiquettes.json
//
// Les dépôts téléchargés ne sont jamais construits ni exécutés : on lit leurs fichiers, c'est tout.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanPaths, isMain } from './scan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = resolve(HERE, '..');
export const DEFAULT_LIST = join(SKILL_DIR, 'demo', 'corpus', 'corpus.json');
const SPARSE = ['*.cs', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs', '*.mts', '*.vue', '*.py', '*.java', '*.kt', '*.php', '!*.min.js', '!*.d.ts'];
// Estimation grossière et assumée : environ 4 caractères par token pour du code.
export const CHARS_PER_TOKEN = 4;
// Fenêtre lue autour d'un signalement : SKILL.md demande environ 30 lignes.
export const WINDOW = 15;

export const dirOf = (repo) => repo.replace('/', '__');

export function loadCorpus(file = DEFAULT_LIST) {
  return JSON.parse(readFileSync(file, 'utf8')).repos;
}

export function planCommands(list, dir) {
  const q = (s) => `'${s}'`;
  const lines = ['#!/usr/bin/env bash', 'set -u', 'export GIT_LFS_SKIP_SMUDGE=1 GIT_TERMINAL_PROMPT=0', `mkdir -p ${q(dir)}`];
  for (const { repo, commit } of list) {
    const d = `${dir}/${dirOf(repo)}`;
    lines.push(
      `if [ ! -d ${q(d + '/.git')} ]; then`,
      `  git -c core.longpaths=true clone --quiet --depth 1 --filter=blob:none --no-checkout ${q('https://github.com/' + repo + '.git')} ${q(d)}`,
      `  git -C ${q(d)} fetch --quiet --depth 1 --filter=blob:none origin ${commit}`,
      `  git -C ${q(d)} sparse-checkout set --no-cone ${SPARSE.map(q).join(' ')}`,
      `  git -C ${q(d)} -c core.longpaths=true checkout --quiet ${commit}`,
      'fi',
    );
  }
  return lines.join('\n');
}

// Lignes réellement lues par le modèle : une fenêtre de ±window lignes autour de chaque signalement,
// fusionnées quand elles se chevauchent, plus la ligne de sortie du détecteur.
export function windowChars(lines, findingLines, window = WINDOW) {
  const spans = [...new Set(findingLines)].sort((a, b) => a - b).map((l) => [Math.max(1, l - window), Math.min(lines.length, l + window)]);
  let chars = 0; let end = 0;
  for (const [a, b] of spans) {
    for (let k = Math.max(a, end + 1); k <= b; k++) chars += lines[k - 1].length + 1;
    end = Math.max(end, b);
  }
  return chars;
}

function skillOverheadChars(refs) {
  const read = (p) => { try { return readFileSync(p, 'utf8').length; } catch { return 0; } };
  return read(join(SKILL_DIR, 'SKILL.md')) + [...refs].reduce((n, r) => n + read(join(SKILL_DIR, 'references', `${r}.md`)), 0);
}

// Contexte lu avec le skill, comparé à la lecture des fichiers entiers.
export function contextCost(root, findings) {
  const byFile = new Map();
  for (const f of findings) if (f.line) (byFile.get(f.file) ?? byFile.set(f.file, []).get(f.file)).push(f.line);
  let windows = 0;
  for (const [file, lines] of byFile) {
    try { windows += windowChars(readFileSync(join(root, file), 'utf8').split(/\r?\n/), lines); } catch { /* fichier disparu */ }
  }
  const output = findings.reduce((n, f) => n + 40 + f.file.length + f.snippet.length, 0);
  return Math.round((skillOverheadChars(new Set(findings.map((f) => f.ref))) + windows + output) / CHARS_PER_TOKEN);
}

export function scanRepo(root) {
  const r = scanPaths([root], { cwd: root });
  const high = r.findings.filter((f) => f.sev === 'high');
  return {
    files: r.scannedFiles, lines: r.lines, bytes: r.bytes, ms: r.ms, langLines: r.langLines,
    counts: { high: high.length, medium: r.findings.filter((f) => f.sev === 'medium').length, low: r.findings.filter((f) => f.sev === 'low').length },
    tokensWhole: Math.round(r.bytes / CHARS_PER_TOKEN),
    tokensSkill: contextCost(root, r.findings),
    tokensSkillHigh: contextCost(root, high),
    findings: r.findings,
  };
}

const add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function aggregate(rows) {
  const total = { repos: rows.length, files: 0, lines: 0, bytes: 0, ms: 0, high: 0, medium: 0, low: 0, tokensWhole: 0, tokensSkill: 0, tokensSkillHigh: 0 };
  const byRule = {}; const byLang = {}; const linesByLang = {};
  for (const r of rows) {
    for (const k of ['files', 'lines', 'bytes', 'ms', 'tokensWhole', 'tokensSkill', 'tokensSkillHigh']) total[k] += r[k];
    for (const s of ['high', 'medium', 'low']) total[s] += r.counts[s];
    for (const [l, n] of Object.entries(r.langLines)) add(linesByLang, l, n);
    for (const f of r.findings) {
      const rule = byRule[f.id] ?? (byRule[f.id] = { id: f.id, sev: f.sev, gci: f.gci ?? '', count: 0, repos: new Set() });
      rule.count++; rule.repos.add(r.repo);
      if (f.lang) add(byLang, f.lang);
    }
  }
  const rules = Object.values(byRule).map((x) => ({ ...x, repos: x.repos.size })).sort((a, b) => b.count - a.count);
  const langs = Object.entries(linesByLang).map(([lang, lines]) => ({ lang, lines, findings: byLang[lang] || 0, perKloc: (1000 * (byLang[lang] || 0)) / lines }));
  return { total, rules, langs, linesPerSecond: total.lines / (total.ms / 1000) };
}

const fr = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const LANG_NAME = { js: 'JS/TS', py: 'Python', cs: 'C#', java: 'Java', php: 'PHP' };

export function markdown(rows, agg) {
  const t = agg.total;
  const out = [
    `| Dépôt | Langage | Commit | Fichiers | Lignes | Durée | high | medium | low | Pour 1 000 lignes | Contexte lu (skill / fichiers entiers) |`,
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const n = r.counts.high + r.counts.medium + r.counts.low;
    if (!r.lines) continue; // rien de lisible (dépôt vide après filtrage)
    out.push(`| ${r.repo} | ${r.lang} | ${r.commit.slice(0, 7)} | ${fr(r.files)} | ${fr(r.lines)} | ${fr(r.ms / 1000, 1)} s | ${fr(r.counts.high)} | ${fr(r.counts.medium)} | ${fr(r.counts.low)} | ${fr((1000 * n) / Math.max(1, r.lines), 2)} | ${fr((100 * r.tokensSkill) / Math.max(1, r.tokensWhole), 1)} % |`);
  }
  out.push(`| **Total (${t.repos} dépôts)** | | | **${fr(t.files)}** | **${fr(t.lines)}** | **${fr(t.ms / 1000, 1)} s** | **${fr(t.high)}** | **${fr(t.medium)}** | **${fr(t.low)}** | **${fr((1000 * (t.high + t.medium + t.low)) / t.lines, 2)}** | **${fr((100 * t.tokensSkill) / t.tokensWhole, 1)} %** |`);
  out.push('', `Débit : ${fr(agg.linesPerSecond)} lignes par seconde, 0 token.`, '');
  out.push('| Langage | Lignes de production | Signalements | Pour 1 000 lignes |', '|---|---|---|---|');
  for (const l of agg.langs.sort((a, b) => b.lines - a.lines)) out.push(`| ${LANG_NAME[l.lang] ?? l.lang} | ${fr(l.lines)} | ${fr(l.findings)} | ${fr(l.perKloc, 2)} |`);
  out.push('', '| Règle | Creedengo | Gravité | Signalements | Dépôts touchés |', '|---|---|---|---|---|');
  for (const r of agg.rules) out.push(`| ${r.id} | ${r.gci} | ${r.sev} | ${fr(r.count)} | ${r.repos} |`);
  return out.join('\n');
}

export function scanCorpus(list, dir, log = () => {}) {
  const rows = [];
  for (const entry of list) {
    const root = join(dir, dirOf(entry.repo));
    if (!existsSync(root)) { log(`absent : ${entry.repo}`); continue; }
    const r = scanRepo(root);
    rows.push({ ...entry, ...r });
    log(`${entry.repo} : ${r.lines} lignes, ${r.findings.length} signalements, ${Math.round(r.ms)} ms`);
  }
  return rows;
}

// ---------- échantillon pour mesurer la précision ----------
// Générateur pseudo-aléatoire à graine (mulberry32) : le même échantillon pour tous.
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseStrata(s) {
  return Object.fromEntries(s.split(',').map((x) => x.split(':')).map(([k, v]) => [k, Number(v)]));
}

export function sample(findings, strata, seed = 42) {
  const rnd = seeded(seed);
  const out = [];
  for (const [lang, n] of Object.entries(strata)) {
    const pool = findings.filter((f) => f.lang === lang && f.line);
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    out.push(...pool.slice(0, n));
  }
  return out;
}

export function withWindow(f, dir, window = 6) {
  const lines = readFileSync(join(dir, dirOf(f.repo), f.file), 'utf8').split(/\r?\n/);
  const a = Math.max(1, f.line - window); const b = Math.min(lines.length, f.line + window);
  const code = lines.slice(a - 1, b).map((l, k) => `${a + k === f.line ? '>' : ' '}${String(a + k).padStart(5)} ${l}`).join('\n');
  return { key: `${f.repo}/${f.file}:${f.line}:${f.id}`, repo: f.repo, file: f.file, line: f.line, id: f.id, msg: f.msg, code };
}

// labels : [{ key, id, lang, label: 'TP' | 'FP', note }]
export function precision(labels) {
  const by = (k) => {
    const o = {};
    for (const l of labels) { const g = o[l[k]] ?? (o[l[k]] = { tp: 0, n: 0 }); g.n++; if (l.label === 'TP') g.tp++; }
    return Object.fromEntries(Object.entries(o).map(([key, g]) => [key, { ...g, precision: g.tp / g.n }]));
  };
  const tp = labels.filter((l) => l.label === 'TP').length;
  return { n: labels.length, tp, precision: labels.length ? tp / labels.length : 0, byLang: by('lang'), byRule: by('id') };
}

// ---------- ligne de commande ----------
export function parseArgs(argv) {
  const o = { cmd: argv[0], list: DEFAULT_LIST, dir: null, out: null, md: null, findings: null, strata: 'cs:50', seed: 42, window: 6, labels: null };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (k in o) o[k] = argv[++i];
  }
  o.seed = Number(o.seed); o.window = Number(o.window);
  return o;
}

export function run(argv, log = (s) => process.stderr.write(s + '\n')) {
  const o = parseArgs(argv);
  if (o.cmd === 'plan') return planCommands(loadCorpus(o.list), o.dir ?? 'corpus');
  if (o.cmd === 'precision') return JSON.stringify(precision(JSON.parse(readFileSync(o.labels, 'utf8'))), null, 1);
  if (o.cmd === 'sample') {
    const findings = readFileSync(o.findings, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return JSON.stringify(sample(findings, parseStrata(o.strata), o.seed).map((f) => withWindow(f, o.dir, o.window)), null, 1);
  }
  if (o.cmd === 'scan') {
    const rows = scanCorpus(loadCorpus(o.list), o.dir, log);
    const agg = aggregate(rows);
    if (o.findings) writeFileSync(o.findings, rows.flatMap((r) => r.findings.map((f) => JSON.stringify({ repo: r.repo, ...f }))).join('\n'));
    const slim = rows.map(({ findings, ...r }) => ({ ...r, ms: Math.round(r.ms), findings: findings.length }));
    if (o.out) writeFileSync(o.out, JSON.stringify({ date: new Date().toISOString(), node: process.version, ...agg, repos: slim }, null, 1));
    const md = markdown(rows, agg);
    if (o.md) writeFileSync(o.md, md + '\n');
    return md;
  }
  return 'node corpus.mjs plan|scan|sample|precision … (voir l\'en-tête du fichier)';
}

if (isMain(import.meta.url)) console.log(run(process.argv.slice(2)));
