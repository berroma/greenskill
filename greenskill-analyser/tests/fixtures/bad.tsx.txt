// Fichier de test : chaque bloc contient exprès un anti-pattern. « expect: <règle> » = ce que scan.mjs doit trouver.
import { useEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import _ from 'lodash'; // expect: js-heavy-import

export async function loadAll(ids: string[]) {
  const out = [];
  for (const id of ids) {
    const r = await fetch(`/api/item/${id}`); // expect: js-await-loop, js-net-loop
    out.push(await r.json()); // expect: js-await-loop
  }
  return out;
}

export function common(a: number[], b: number[]) {
  return a.filter((x) => b.includes(x)); // expect: js-lookup-loop
}

export function toMap(rows: { id: string }[]) {
  return rows.reduce((acc, r) => ({ ...acc, [r.id]: r }), {}); // expect: js-spread-accumulate
}

export function clean(words: string[], banned: string) {
  for (const w of words) {
    const re = new RegExp(banned, 'g'); // expect: js-regex-loop
    w.replace(re, '');
  }
  return JSON.parse(JSON.stringify(words)); // expect: js-json-clone
}

export function Spinner() {
  const [angle, setAngle] = useState(0);
  useFrame((state) => {
    const target = new THREE.Vector3(0, 1, 0); // expect: r3f-alloc-frame
    setAngle(state.clock.elapsedTime); // expect: r3f-setstate-frame
    target.normalize();
  });
  const geo = new THREE.BoxGeometry(1, 1, 1); // expect: r3f-resource-in-render, r3f-dispose
  useEffect(() => { // expect: react-effect-no-deps
    window.addEventListener('resize', () => null); // expect: js-listener-leak
  });
  return <mesh geometry={geo} rotation-y={angle} />;
}

// Faux positifs à NE PAS signaler :
const set = new Set([1, 2, 3]);
export const ok = [1, 2].map((x) => x * 2);
// for (const x of xs) { await fetch(x) }  <- commentaire
export const s = 'for (const a of b) { await fetch(a) }';
export const has = set.has(2);

// Faux positifs vus sur des projets open source (axios, undici) : à NE PAS signaler.
export async function drain(reader: ReadableStreamDefaultReader, headers: string[], props: string[]) {
  const out = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(Buffer.from(`${value}`, 'latin1'));
  }
  for (const h of headers) {
    const client = axios.create({ baseURL: h });
    if (['options', 'parser'].includes(h)) out.push(client);
  }
  return out;
}
declare const axios: { create: (o: object) => unknown };
