#!/usr/bin/env node
// GreenSkill : banc d'essai avant / après, reproductible.
// Chaque version tourne dans un processus Node neuf (tas vierge), mesure le temps CPU, le temps réel,
// le pic mémoire (maxRSS) et le nombre d'appels réseau, puis vérifie que les DEUX versions
// renvoient exactement le même résultat (sinon le correctif a changé le comportement).
//
// Usage : node bench.mjs avant.mjs apres.mjs [--runs 30] [--warmup 3] [--latency 20] [--out bench.json]
//
// Module attendu :
//   export const input = () => ({ ... })      // facultatif : données d'entrée (identiques pour les deux versions)
//   export default async function (input) {}  // le code mesuré ; sa valeur de retour est comparée
//   export function mockFetch(url, init) {}   // facultatif : réponse simulée (objet JSON) ; fetch est compté
// Compteur libre dans le code mesuré : globalThis.greenskill.count('io')

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { isMain } from './scan.mjs';

// ---------- utilitaires ----------
export function median(a) { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
export function pct(a, p) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
export function stableStringify(v) {
  return JSON.stringify(v, (_k, x) => {
    if (x instanceof Map) return { __map: [...x.entries()] };
    if (x instanceof Set) return { __set: [...x.values()] };
    if (x && typeof x === 'object' && !Array.isArray(x)) return Object.fromEntries(Object.keys(x).sort((a, b) => a.localeCompare(b)).map((k) => [k, x[k]]));
    if (typeof x === 'number' && !Number.isFinite(x)) return String(x);
    if (x === undefined) return '__undefined';
    return x;
  }) ?? 'undefined';
}
export const fingerprint = (v) => createHash('sha256').update(stableStringify(v)).digest('hex').slice(0, 16);

// ---------- mesure d'une version (dans le processus courant) ----------
export async function measureModule(mod, { runs = 30, warmup = 3, latency = 20 } = {}) {
  const counters = {};
  const previousFetch = globalThis.fetch;
  globalThis.greenskill = { count: (k, n = 1) => { counters[k] = (counters[k] || 0) + n; } };
  globalThis.fetch = async (url, init) => {
    globalThis.greenskill.count('fetch');
    if (latency) await new Promise((r) => setTimeout(r, latency));
    const body = mod.mockFetch ? await mod.mockFetch(String(url), init) : {};
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const makeInput = typeof mod.input === 'function' ? mod.input : () => mod.input;
    const fn = mod.default;
    let result;
    for (let i = 0; i < warmup; i++) result = await fn(makeInput());
    // Temps CPU : total sur toutes les exécutions divisé par leur nombre, car l'horloge CPU
    // de Windows avance par pas d'environ 15 ms (une médiane par exécution serait 0 ou 15).
    const wall = []; let cpuTotal = 0;
    for (const k of Object.keys(counters)) delete counters[k];
    for (let i = 0; i < runs; i++) {
      const inp = makeInput();
      globalThis.gc?.();
      const c0 = process.cpuUsage(); const t0 = performance.now();
      result = await fn(inp);
      const t1 = performance.now(); const c1 = process.cpuUsage(c0);
      wall.push(t1 - t0); cpuTotal += (c1.user + c1.system) / 1000;
    }
    const per = {};
    for (const [k, v] of Object.entries(counters)) per[k] = v / runs;
    return {
      wallMs: median(wall), cpuMs: cpuTotal / runs, wallP90: pct(wall, 0.9),
      maxRssMB: process.resourceUsage().maxRSS / 1024, counters: per, hash: fingerprint(result),
    };
  } finally {
    globalThis.fetch = previousFetch;
  }
}

// ---------- mesure d'une version dans un processus neuf ----------
const SELF = fileURLToPath(import.meta.url);
export function measure(file, opt) {
  const r = spawnSync(process.execPath, ['--expose-gc', SELF, '--child', resolve(file), opt.runs, opt.warmup, opt.latency], { encoding: 'utf8', maxBuffer: 1e7 });
  if (r.status !== 0) throw new Error(`Échec de ${file} :\n${r.stderr}`);
  return JSON.parse(r.stdout);
}

export function compare(before, after, opt) {
  const same = before.hash === after.hash;
  const rows = [
    ['Temps CPU moyen (ms)', before.cpuMs, after.cpuMs],
    ['Temps réel médian (ms)', before.wallMs, after.wallMs],
    ['Pic mémoire du processus (Mo)', before.maxRssMB, after.maxRssMB],
  ];
  const keys = new Set([...Object.keys(before.counters), ...Object.keys(after.counters)]);
  for (const k of keys) rows.push([`Appels ${k} par exécution`, before.counters[k] || 0, after.counters[k] || 0]);
  const summary = {
    date: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`,
    runs: opt.runs, warmup: opt.warmup, latencyMs: opt.latency, before, after, sameResult: same,
    savedPerRun: {
      cpuMs: before.cpuMs - after.cpuMs,
      wallMs: before.wallMs - after.wallMs,
      requests: (before.counters.fetch || 0) - (after.counters.fetch || 0),
    },
  };
  return { rows, same, summary };
}

export function formatBench({ rows, same, summary }) {
  const gain = (a, b) => (a > 0 ? (1 - b / a) * 100 : 0);
  const fmt = (n, d = 2) => Number(n).toFixed(d);
  const out = [`GreenSkill bench : ${summary.runs} exécutions mesurées (+${summary.warmup} de chauffe), latence réseau simulée ${summary.latencyMs} ms, Node ${summary.node}.`];
  out.push('| Mesure | Avant | Après | Gain |', '|---|---|---|---|');
  for (const [label, a, b] of rows) out.push(`| ${label} | ${fmt(a)} | ${fmt(b)} | ${fmt(gain(a, b), 1)} % |`);
  out.push(same
    ? `\nComportement identique : même résultat (empreinte ${summary.before.hash}).`
    : `\nRÉSULTATS DIFFÉRENTS (avant ${summary.before.hash}, après ${summary.after.hash}) : le correctif change le comportement, ne pas l'appliquer tel quel.`);
  return out.join('\n');
}

export function parseArgs(argv) {
  const files = []; const opt = { runs: 30, warmup: 3, latency: 20, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--runs') opt.runs = Number(argv[++i]);
    else if (a === '--warmup') opt.warmup = Number(argv[++i]);
    else if (a === '--latency') opt.latency = Number(argv[++i]);
    else if (a === '--out') opt.out = argv[++i];
    else files.push(a);
  }
  if (files.length !== 2) throw new Error('Usage : node bench.mjs avant.mjs apres.mjs [--runs 30] [--warmup 3] [--latency 20] [--out bench.json]');
  return { files, opt };
}

// Note : maxRSS inclut le socle de Node (~40 Mo) ; c'est l'écart avant/après qui compte.
export function run(argv) {
  const { files, opt } = parseArgs(argv);
  const res = compare(measure(files[0], opt), measure(files[1], opt), opt);
  let text = formatBench(res);
  if (opt.out) { writeFileSync(opt.out, JSON.stringify(res.summary, null, 2)); text += `\nRésultats écrits dans ${opt.out}`; }
  return { text, same: res.same };
}

async function child([file, runs, warmup, latency]) {
  const mod = await import(pathToFileURL(file).href);
  const r = await measureModule(mod, { runs: Number(runs), warmup: Number(warmup), latency: Number(latency) });
  process.stdout.write(JSON.stringify(r));
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--child') await child(argv.slice(1));
  else {
    try {
      const { text, same } = run(argv);
      console.log(text);
      process.exitCode = same ? 0 : 1;
    } catch (e) { console.error(e.message); process.exitCode = 2; }
  }
}
