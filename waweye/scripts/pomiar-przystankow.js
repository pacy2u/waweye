#!/usr/bin/env node
'use strict';
// Pomiar czasu odpowiedzi tego, co widzi użytkownik przystanków: plik przystanków, /api/przystanki i /api/odjazdy.
// Uruchom z własnego komputera (sesja Claude'a nie ma dostępu do produkcji):
//   node waweye/scripts/pomiar-przystankow.js [https://waweye.vercel.app] [liczba słupków, domyślnie 12]
// Dla każdego losowego słupka odjazdy są pobierane dwa razy: pierwszy raz zwykle bez cache CDN (zimno), drugi z cache.
// Wynik: tabela w Markdown (czas do pierwszego bajtu, czas całkowity, x-vercel-cache) i mediany. Nie wypisuje żadnych sekretów.
const base = (process.argv[2] || 'https://waweye.vercel.app').replace(/\/$/, '');
const count = Number(process.argv[3] || 12);
const stops = require('../public/data/przystanki.json');

async function timed(path) {
  const t0 = performance.now();
  try {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(60000) });
    const ttfb = performance.now() - t0;
    const body = await res.text();
    return { path, status: res.status, ttfb: Math.round(ttfb), total: Math.round(performance.now() - t0), bytes: body.length, cache: res.headers.get('x-vercel-cache') || '-', body };
  } catch (e) {
    return { path, status: 0, ttfb: null, total: Math.round(performance.now() - t0), bytes: 0, cache: '-', error: e.message };
  }
}
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const row = (r, note = '') => `| ${r.path} | ${r.status}${r.error ? ' ' + r.error : ''} | ${r.ttfb ?? '-'} | ${r.total} | ${r.bytes} | ${r.cache} | ${note} |`;

(async () => {
  const out = [`Pomiar ${base}, ${new Date().toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })} (czas warszawski)`, '',
    '| adres | status | TTFB ms | razem ms | bajty | x-vercel-cache | uwagi |', '|---|---|---|---|---|---|---|'];
  out.push(row(await timed('/data/przystanki.json')));
  out.push(row(await timed('/api/przystanki?lat=52.2297&lon=21.0122&limit=5')));
  const poles = stops.z.flatMap((g) => g.p.filter((p) => p.l.length).map((p) => ({ z: g.id, n: p.n, lines: p.l.length })));
  const cold = [], warm = [];
  for (let i = 0; i < count; i++) {
    const p = poles[Math.floor(Math.random() * poles.length)], path = `/api/odjazdy?zespol=${p.z}&slupek=${p.n}`;
    const a = await timed(path), b = await timed(path);
    cold.push(a.total); warm.push(b.total);
    let note = `${p.lines} linii wg pliku`;
    try { const j = JSON.parse(a.body); note += `, ${j.departures ? j.departures.length : 0} odjazdów${j.failed ? `, ${j.failed} linii bez odpowiedzi` : ''}${j.linesFrom ? ', linie z GTFS' : ''}`; } catch {}
    out.push(row(a, '1. ' + note), row(b, '2. (powtórka)'));
  }
  const slow = cold.filter((t) => t >= 15000).length;
  out.push('', `Odjazdy: mediana 1. wywołania ${median(cold)} ms, 2. wywołania ${median(warm)} ms; 1. wywołań ≥ 15 s: ${slow} z ${cold.length}.`);
  console.log(out.join('\n'));
})();
