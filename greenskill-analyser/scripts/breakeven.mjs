#!/usr/bin/env node
// GreenSkill : point d'équilibre = nombre d'exécutions du code corrigé à partir duquel
// l'énergie économisée rembourse l'énergie dépensée en tokens pour le corriger.
//
// Usage :
//   node breakeven.mjs --tokens tokens.json --bench bench.json [--runs-per-day 1000]
//   node breakeven.mjs --tokens-in 40000 --tokens-cache-read 300000 --tokens-out 6000 --cpu-ms 12 --requests 99
// Autres options : --bytes N (octets économisés par exécution), --share 0.3 (part des tokens imputée à ce correctif),
//                  --grid-llm 400 --grid-exec 50 (gCO2e/kWh), --json
//
// Les facteurs d'énergie sont des HYPOTHÈSES (voir references/mesure.md) : on donne donc
// trois scénarios, et le pessimiste combine le coût des tokens le plus haut et le gain le plus bas.

import { readFileSync } from 'node:fs';
import { isMain } from './scan.mjs';

// ---------- hypothèses (J = joules) ----------
const PUE = 1.2; // surcoût du centre de données (refroidissement…)
export const SCENARIOS = {
  optimiste: { out: 0.1, in: 0.01, cacheRead: 0.001, watts: 20, jPerReq: 5, kwhPerGB: 0.06 },
  médian: { out: 1, in: 0.1, cacheRead: 0.01, watts: 10, jPerReq: 1, kwhPerGB: 0.03 },
  pessimiste: { out: 4, in: 0.4, cacheRead: 0.04, watts: 5, jPerReq: 0.2, kwhPerGB: 0.006 },
};

export function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2); const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) o[k] = true; else { o[k] = v; i++; }
  }
  return o;
}

export function inputsFrom(o, read = (p) => JSON.parse(readFileSync(p, 'utf8'))) {
  const num = (k, d = 0) => (o[k] === undefined ? d : Number(o[k]));
  const x = {
    tIn: num('tokens-in'), tCw: num('tokens-cache-write'), tCr: num('tokens-cache-read'), tOut: num('tokens-out'),
    cpuMs: num('cpu-ms'), requests: num('requests'), bytes: num('bytes'),
    share: num('share', 1), gridLlm: num('grid-llm', 400), gridExec: num('grid-exec', 50), perDay: num('runs-per-day', 0),
  };
  if (o.tokens) { const t = read(o.tokens); Object.assign(x, { tIn: t.input, tCw: t.cacheWrite, tCr: t.cacheRead, tOut: t.output }); }
  if (o.bench) {
    const b = read(o.bench);
    if (!b.sameResult) throw new Error('bench.json indique un comportement différent : point d\'équilibre non calculé.');
    Object.assign(x, { cpuMs: b.savedPerRun.cpuMs, requests: b.savedPerRun.requests });
  }
  if (!(x.tIn + x.tCw + x.tCr + x.tOut)) throw new Error('Aucun token : --tokens tokens.json ou --tokens-in/--tokens-out.');
  if (!(x.cpuMs > 0 || x.requests > 0 || x.bytes > 0)) throw new Error('Aucun gain mesuré (cpu-ms, requests ou bytes ≤ 0) : pas de point d\'équilibre, le correctif ne rembourse jamais ses tokens.');
  return x;
}

export function computeBreakeven(x) {
  const res = {};
  for (const [name, s] of Object.entries(SCENARIOS)) {
    const costJ = x.share * PUE * (x.tOut * s.out + (x.tIn + x.tCw) * s.in + x.tCr * s.cacheRead);
    const gainJ = (x.cpuMs / 1000) * s.watts + x.requests * s.jPerReq + (x.bytes / 1e9) * s.kwhPerGB * 3.6e6;
    res[name] = {
      costWh: costJ / 3600, costGCO2: (costJ / 3.6e6) * x.gridLlm, gainMilliWhPerRun: (gainJ / 3600) * 1000,
      runs: Math.ceil(costJ / gainJ), runsCO2: Math.ceil((costJ * x.gridLlm) / (gainJ * x.gridExec)),
    };
  }
  return res;
}

export function formatBreakeven(x, res) {
  const n = (v, d = 0) => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: d });
  const out = [
    `Coût : ${n(x.tIn + x.tCw)} tokens d'entrée, ${n(x.tCr)} lus en cache, ${n(x.tOut)} en sortie${x.share === 1 ? '' : ` (part imputée : ${x.share * 100} %)`}.`,
    `Gain par exécution : ${n(x.cpuMs, 3)} ms CPU, ${n(x.requests, 2)} requêtes, ${n(x.bytes)} octets.`, '',
    '| Scénario | Coût tokens | Gain / exécution | Équilibre (énergie) | Équilibre (CO₂) |', '|---|---|---|---|---|',
  ];
  for (const [name, r] of Object.entries(res)) {
    const d = r.runs / x.perDay;
    let days = '';
    if (x.perDay) days = ` (${d < 0.1 ? '< 0,1' : n(d, 1)} j)`;
    out.push(`| ${name} | ${n(r.costWh, 2)} Wh · ${n(r.costGCO2, 2)} gCO₂e | ${n(r.gainMilliWhPerRun, 4)} mWh | ${n(r.runs)} exécutions${days} | ${n(r.runsCO2)} exécutions |`);
  }
  const m = res['médian'];
  out.push('', `À retenir (scénario médian) : le correctif est remboursé après ${n(m.runs)} exécutions${x.perDay ? `, soit ${n(m.runs / x.perDay, 1)} jours à ${n(x.perDay)} exécutions par jour` : ''}.`);
  out.push('Le temps réel gagné en attente réseau n\'est pas compté comme énergie côté client (le processeur attend) : seules les requêtes évitées le sont.');
  return out.join('\n');
}

export function run(argv) {
  const o = parseArgs(argv);
  const x = inputsFrom(o);
  const res = computeBreakeven(x);
  if (o.json) return JSON.stringify({ tokens: { tIn: x.tIn, tCw: x.tCw, tCr: x.tCr, tOut: x.tOut, share: x.share }, gainPerRun: { cpuMs: x.cpuMs, requests: x.requests, bytes: x.bytes }, scenarios: res }, null, 2);
  return formatBreakeven(x, res);
}

if (isMain(import.meta.url)) {
  try { console.log(run(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
