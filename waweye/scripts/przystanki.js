'use strict';
// Stops of public transport: the city's dataset "Lokalizacja przystanków komunikacji miejskiej"
// (https://dane.um.warszawa.pl/api/action/get_ztm_przystanki_komunikacji_miejskiej, ZTM, CC BY, updated daily)
// -> public/data/przystanki.json: stop groups (zespół) with their poles (słupek), and per pole the lines that serve it.
// The lines come from the route files in public/data/trasy/ (GTFS ZTM), because the city's dataset "Linie dostępne
// na przystanku" answers one pole per request (about 8 thousand requests for all of them); the app asks it on demand.
// A route stop is matched to a pole by name and position (at most 40 m); with GTFS stops.txt also by its GTFS stop_id (the 4th
// element of a route stop since 2026-12): every stop.txt row is matched to a pole once (name, stop_code = pole number, position).
//
//   node scripts/przystanki.js <odpowiedz.json> [stops.txt]  – the saved answer of the stops dataset (e.g. from curl) and,
//                                                    optionally, stops.txt of the GTFS feed (adds the GTFS ids `g` to poles)
//   WARSAW_API_KEY=… node scripts/przystanki.js      – fetches it (the portal may refuse some cloud addresses)
//
// Prints a report in Polish; exit code 1 and nothing written when a check fails. Pure parts are unit-tested.

const fs = require('fs');
const path = require('path');
const { splitCsv } = require('./trasy');

const ENDPOINT = 'https://dane.um.warszawa.pl/api/action/get_ztm_przystanki_komunikacji_miejskiej';
const OUT = path.join(__dirname, '..', 'public', 'data', 'przystanki.json');
const TRASY_DIR = path.join(__dirname, '..', 'public', 'data', 'trasy');
const AREA = { lat: [51.9, 52.6], lon: [20.5, 21.6] }; // Warsaw and the suburbs ZTM lines reach (as in scripts/trasy.js)
const MATCH_M = 40; // a route stop without stop_id belongs to a pole at most this far away
// Lower bounds for "the answer is complete", set cautiously: ZTM has several thousand groups (October 2026 figure not checked).
const MIN_GROUPS = 2500, MIN_POLES = 5000, MIN_LINE_SHARE = 0.6, MIN_GTFS_SHARE = 0.5;
const MUST_HAVE = { zespol: '5070', slupek: '03' }; // the example of the dataset's own documentation

const round = (x) => +(+x).toFixed(5); // ~1 m

// One record of the answer ({values: [{key, value}, …]}, or just the pairs) -> { key: value }.
function pairs(rec) {
  const list = Array.isArray(rec) ? rec : rec && Array.isArray(rec.values) ? rec.values : [];
  const o = {};
  for (const p of list) if (p && typeof p.key === 'string') o[p.key] = p.value;
  return o;
}

// The answer of the stops dataset -> { poles: [{ zespol, slupek, name, lat, lon }], dropped: { reason: n } }.
// The answer is a list of records; an object with such a list under `values` or `result` is accepted too.
function parseStops(body) {
  const list = Array.isArray(body) ? body : body && Array.isArray(body.result) ? body.result : body && Array.isArray(body.values) ? body.values : null;
  if (!list) throw new Error('odpowiedź nie jest listą przystanków');
  const poles = [], dropped = {};
  const drop = (why) => { dropped[why] = (dropped[why] || 0) + 1; };
  const seen = new Set();
  for (const rec of list) {
    const r = pairs(rec);
    const zespol = String(r.zespol ?? '').trim(), slupek = String(r.slupek ?? '').trim(), name = String(r.nazwa_zespolu ?? '').trim();
    const lat = Number(r.szer_geo), lon = Number(r.dlug_geo);
    if (!/^\d{3,5}$/.test(zespol) || !/^\d{1,3}$/.test(slupek) || !name) { drop('brak numeru zespołu, słupka albo nazwy'); continue; }
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { drop('brak współrzędnych'); continue; }
    if (lat < AREA.lat[0] || lat > AREA.lat[1] || lon < AREA.lon[0] || lon > AREA.lon[1]) { drop('poza okolicą Warszawy'); continue; }
    const key = zespol + '_' + slupek.padStart(2, '0');
    if (seen.has(key)) { drop('powtórzony słupek'); continue; }
    seen.add(key);
    poles.push({ zespol, slupek: slupek.padStart(2, '0'), name, lat: round(lat), lon: round(lon) });
  }
  return { poles, dropped };
}

// Poles -> groups sorted by number, each with its centre and poles sorted by number.
function groupPoles(poles) {
  const by = new Map();
  for (const p of poles) {
    if (!by.has(p.zespol)) by.set(p.zespol, { id: p.zespol, name: p.name, p: [] });
    by.get(p.zespol).p.push({ n: p.slupek, y: p.lat, x: p.lon, l: [] });
  }
  const out = [...by.values()];
  for (const g of out) {
    g.p.sort((a, b) => a.n.localeCompare(b.n));
    g.y = round(g.p.reduce((s, q) => s + q.y, 0) / g.p.length);
    g.x = round(g.p.reduce((s, q) => s + q.x, 0) / g.p.length);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, ' ').trim();
// Metres between two points (flat approximation, fine for tens of metres).
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));

// GTFS stops.txt -> [{ id, code, name, lat, lon }]. In the ZTM feed stop_id is a plain running number and stop_code the
// pole number within the group ("01"); the group number of the city's dataset is not in the feed at all.
function parseGtfsStops(text) {
  const rows = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (!rows.length) return [];
  const head = splitCsv(rows[0]), col = (n) => head.indexOf(n);
  const [ci, cc, cn, cy, cx] = ['stop_id', 'stop_code', 'stop_name', 'stop_lat', 'stop_lon'].map(col);
  if ([ci, cn, cy, cx].some((i) => i < 0)) throw new Error('stops.txt bez kolumn stop_id, stop_name, stop_lat, stop_lon');
  const out = [];
  for (const line of rows.slice(1)) {
    const f = splitCsv(line), lat = Number(f[cy]), lon = Number(f[cx]);
    if (f[ci] && Number.isFinite(lat) && Number.isFinite(lon)) out.push({ id: f[ci], code: cc >= 0 ? f[cc] : '', name: f[cn], lat, lon });
  }
  return out;
}

// Adds to every pole the lines that stop there, from the route files ({ line, type, variants: [{ stops: [[name, lat, lon, stop_id?]] }] }).
// A route stop is matched to a pole in two ways: through its GTFS stop_id, when `gtfsStops` (stops.txt) says which pole that id is
// (name, pole number = stop_code and position <= MATCH_M), and otherwise by name and position alone. A pole also gets the GTFS ids
// that were matched to it (`g`), which is the exact key the app uses to go from a route stop to its pole.
// Returns { types: { line: 'bus'|'tram' }, stats: { byId, byPosition, unmatched, gtfs: { total, matched, codeAgrees } } }.
function attachLines(groups, routeLines, gtfsStops = []) {
  const poles = [];
  for (const g of groups) for (const p of g.p) poles.push({ g, p });
  const cell = (lat, lon) => `${Math.floor(lat * 100)}|${Math.floor(lon * 100)}`; // ~1.1 km cells
  const grid = new Map();
  for (const e of poles) { const k = cell(e.p.y, e.p.x); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(e); }
  const near = (lat, lon) => {
    const out = [], cy = Math.floor(lat * 100), cx = Math.floor(lon * 100);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(grid.get(`${cy + dy}|${cx + dx}`) || []));
    return out;
  };
  const sameName = (a, b) => { const x = norm(a), y = norm(b); return x === y || x.startsWith(y + ' ') || y.startsWith(x + ' '); };
  // The pole of that name within MATCH_M; among several the one with the given pole number, then the nearest.
  const locate = (name, lat, lon, code) => {
    const want = code ? String(code).padStart(2, '0') : null;
    let hit = null, rank = null;
    for (const e of near(lat, lon)) {
      if (!sameName(name, e.g.name)) continue;
      const d = metres([lat, lon], [e.p.y, e.p.x]);
      if (d > MATCH_M) continue;
      const r = [want && want === e.p.n ? 0 : 1, d];
      if (!rank || r[0] < rank[0] || (r[0] === rank[0] && r[1] < rank[1])) { rank = r; hit = e; }
    }
    return hit;
  };
  const idMap = new Map(), gtfs = { total: gtfsStops.length, matched: 0, codeAgrees: 0 };
  for (const t of gtfsStops) {
    const e = locate(t.name, t.lat, t.lon, t.code);
    if (!e) continue;
    gtfs.matched++;
    if (t.code && String(t.code).padStart(2, '0') === e.p.n) gtfs.codeAgrees++;
    idMap.set(String(t.id), e);
    (e.p.g || (e.p.g = [])).push(/^\d+$/.test(t.id) ? +t.id : t.id);
  }
  const types = {}, stats = { byId: 0, byPosition: 0, unmatched: 0, gtfs };
  const cache = new Map(); // route stop -> { e, how } or null
  const find = ([name, lat, lon, id]) => {
    const ck = id != null ? 'i' + id : `p${name}|${lat}|${lon}`;
    if (cache.has(ck)) return cache.get(ck);
    let res = null;
    if (id != null && idMap.has(String(id))) res = { e: idMap.get(String(id)), how: 'byId' };
    else { const e = locate(name, lat, lon, null); if (e) res = { e, how: 'byPosition' }; }
    cache.set(ck, res);
    return res;
  };
  const counted = new Set();
  for (const L of routeLines) {
    types[L.line] = L.type;
    for (const v of L.variants) for (const s of v.stops) {
      const r = find(s);
      const ck = s[3] != null ? 'i' + s[3] : `p${s[0]}|${s[1]}|${s[2]}`;
      if (!counted.has(ck)) { counted.add(ck); stats[r ? r.how : 'unmatched']++; }
      if (r && !r.e.p.l.includes(L.line)) r.e.p.l.push(L.line);
    }
  }
  for (const e of poles) e.p.l.sort((a, b) => a.localeCompare(b, 'pl', { numeric: true }));
  return { types, stats };
}

// Problems that make the data unusable (empty list = fine).
function checkStops(groups, { dropped = {}, total = 0, routeLines = 0, gtfs = null } = {}) {
  const problems = [];
  const poles = groups.reduce((n, g) => n + g.p.length, 0);
  if (groups.length < MIN_GROUPS) problems.push(`tylko ${groups.length} zespołów przystankowych (oczekiwane co najmniej ${MIN_GROUPS})`);
  if (poles < MIN_POLES) problems.push(`tylko ${poles} słupków (oczekiwane co najmniej ${MIN_POLES})`);
  const g = groups.find((x) => x.id === MUST_HAVE.zespol);
  if (!g || !g.p.some((p) => p.n === MUST_HAVE.slupek)) problems.push(`brak słupka ${MUST_HAVE.zespol}/${MUST_HAVE.slupek}`);
  const bad = Object.values(dropped).reduce((a, b) => a + b, 0);
  if (total && bad > total * 0.05) problems.push(`odrzucono ${bad} z ${total} rekordów (${Object.entries(dropped).map(([k, v]) => `${k}: ${v}`).join('; ')})`);
  if (routeLines) {
    const withLines = groups.reduce((n, x) => n + x.p.filter((p) => p.l.length).length, 0);
    if (withLines < poles * MIN_LINE_SHARE) problems.push(`linie przypisano tylko do ${withLines} z ${poles} słupków (oczekiwane co najmniej ${Math.round(MIN_LINE_SHARE * 100)}%): sprawdź zgodność numerów z GTFS`);
  }
  if (gtfs && gtfs.total && gtfs.matched < gtfs.total * MIN_GTFS_SHARE) problems.push(`tylko ${gtfs.matched} z ${gtfs.total} przystanków GTFS dopasowano do słupków miejskiego zbioru (oczekiwane co najmniej ${Math.round(MIN_GTFS_SHARE * 100)}%)`);
  return problems;
}

// Fetches the answer of the stops dataset. The key goes in the Authorization header, as for the app's other datasets.
async function fetchStops(apiKey, fetchImpl = fetch) {
  const res = await fetchImpl(ENDPOINT, { method: 'POST', headers: { Authorization: apiKey }, signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}${/zablokowana/i.test(text) ? ' (portal zablokował adres: strona „Strona zablokowana”)' : ''}`);
  try { return JSON.parse(text); } catch { throw new Error(`odpowiedź nie jest JSON-em: ${text.slice(0, 80).replace(/\s+/g, ' ')}`); }
}

function readRouteLines(dir = TRASY_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

// The whole pipeline from the parsed answer: { groups, types, stats, problems, dropped }.
function build(body, routeLines, gtfsStops = []) {
  const { poles, dropped } = parseStops(body);
  const groups = groupPoles(poles);
  const total = Array.isArray(body) ? body.length : poles.length;
  const { types, stats } = attachLines(groups, routeLines, gtfsStops);
  return { groups, types, stats, dropped, total, problems: checkStops(groups, { dropped, total, routeLines: routeLines.length, gtfs: gtfsStops.length ? stats.gtfs : null }) };
}

async function main({ file, stopsFile, apiKey, log = console.log, fetchImpl, out = OUT, routesDir = TRASY_DIR } = {}) {
  log('## Przystanki komunikacji miejskiej (ZTM)\n');
  let body;
  if (file) body = JSON.parse(fs.readFileSync(file, 'utf8'));
  else if (apiKey) body = await fetchStops(apiKey, fetchImpl);
  else { log('Podaj plik z odpowiedzią zbioru albo ustaw WARSAW_API_KEY.'); return 1; }
  const routeLines = readRouteLines(routesDir);
  const gtfsStops = stopsFile ? parseGtfsStops(fs.readFileSync(stopsFile, 'utf8')) : [];
  const r = build(body, routeLines, gtfsStops);
  const poles = r.groups.reduce((n, g) => n + g.p.length, 0), withLines = r.groups.reduce((n, g) => n + g.p.filter((p) => p.l.length).length, 0);
  log(`Rekordów: ${r.total}; zespołów: ${r.groups.length}; słupków: ${poles}; ze znanymi liniami: ${withLines}; plików linii: ${routeLines.length}.`);
  if (gtfsStops.length) log(`Przystanki GTFS (stops.txt): ${r.stats.gtfs.total}; dopasowane do słupków: ${r.stats.gtfs.matched}; numer słupka zgodny ze stop_code: ${r.stats.gtfs.codeAgrees}.`);
  else log('Bez stops.txt: linie tylko po nazwie i położeniu, bez kluczy GTFS (g).');
  log(`Przystanki tras dopasowane po stop_id: ${r.stats.byId}, po nazwie i położeniu: ${r.stats.byPosition}, bez dopasowania: ${r.stats.unmatched}.`);
  if (Object.keys(r.dropped).length) log(`Odrzucone: ${Object.entries(r.dropped).map(([k, v]) => `${k}: ${v}`).join('; ')}.`);
  if (r.problems.length) { log('\nProblemy (plik nie został zapisany):\n' + r.problems.map((p) => `- ${p}`).join('\n')); return 1; }
  const doc = { meta: { source: 'Lokalizacja przystanków komunikacji miejskiej, ZTM, m.st. Warszawa (dane.um.warszawa.pl), CC BY', generated: new Date().toISOString().slice(0, 10), groups: r.groups.length, poles }, types: r.types, z: r.groups };
  const text = JSON.stringify(doc);
  fs.writeFileSync(out, text + '\n');
  log(`\nZapisano ${path.relative(process.cwd(), out) || out} (${(text.length / 1024).toFixed(0)} KB).`);
  return 0;
}

module.exports = { pairs, parseStops, parseGtfsStops, groupPoles, attachLines, checkStops, fetchStops, build, main, norm, metres };

if (require.main === module) {
  main({ file: process.argv[2], stopsFile: process.argv[3], apiKey: process.env.WARSAW_API_KEY }).then((c) => process.exit(c), (e) => { console.error(`Błąd: ${e.message}`); process.exit(1); });
}
