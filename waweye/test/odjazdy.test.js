'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchStopDepartures, normalizeStopLines, normalizeStopDepartures } = require('../lib/warsaw');
const { departuresHandler } = require('../lib/handler');
const { warsawSeconds, nextDepartures, directionLabel } = require('../public/przystanki');

const kv = (o) => Object.entries(o).map(([key, value]) => ({ key, value }));
const LINES = [{ values: kv({ linia: '20' }) }, { values: kv({ linia: '19' }) }, { values: kv({ linia: '20' }) }, { values: kv({ linia: 'zła linia!' }) }];
const rows = (line) => (line === '19' ? [['23:40:00', '1'], ['24:10:00', '1'], ['xx', '1']] : [['14:30:00', '015'], ['06:46:00', '1'], ['06:46:00', '1']])
  .map(([czas, brygada]) => kv({ czas, brygada, kierunek: 'Okęcie', trasa: 'TP-X', symbol_1: null }));

test('normalizeStopLines: valid, unique line numbers', () => {
  assert.deepEqual(normalizeStopLines(LINES), ['20', '19']);
});

test('normalizeStopDepartures: by time, night trips past 24:00 kept (shown as 00:xx), bad and duplicate rows dropped', () => {
  const d = normalizeStopDepartures('19', rows('19'));
  assert.deepEqual(d.map((x) => [x.time, x.sec, x.line]), [['23:40', 85200, '19'], ['00:10', 87000, '19']]);
  const e = normalizeStopDepartures('20', rows('20'));
  assert.deepEqual(e.map((x) => x.time), ['06:46', '14:30']); // the duplicate 06:46 is gone
  assert.equal(e[1].brigade, '015'); assert.equal(e[1].direction, 'Okęcie');
  assert.deepEqual(normalizeStopDepartures('20', [kv({ czas: '99:00:00' }), kv({ czas: '10:61:00' }), null]), []);
});

// A fake city API: lines for the pole, then rows per line; `failLine` answers 500 for that line.
function fakeApi({ failLine } = {}) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('lista_linii') || url.includes('resource=slupek-linie')) return { ok: true, json: async () => LINES };
    const line = url.includes('resource=') ? new URL(url).searchParams.get('linia') : JSON.parse(init.body).line;
    if (line === failLine) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, json: async () => rows(line) };
  };
  return { f, calls };
}

test('fetchStopDepartures: direct mode posts the pole and each line, merges by time', async () => {
  const { f, calls } = fakeApi();
  const r = await fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: f });
  assert.deepEqual(r.lines, ['20', '19']); assert.equal(r.failed, 0);
  assert.deepEqual(r.departures.map((d) => d.time), ['06:46', '14:30', '23:40', '00:10']);
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[0].init.body), { busstopId: '5070', busstopNr: '03' });
  assert.deepEqual(JSON.parse(calls[1].init.body), { busstopId: '5070', busstopNr: '03', line: '20' });
  assert.equal(calls[0].init.headers.Authorization, 'K');
});

test('fetchStopDepartures: relay mode asks the worker with the secret', async () => {
  const { f, calls } = fakeApi();
  await fetchStopDepartures({ zespol: '5070', slupek: '03', fetchImpl: f, upstream: { url: 'https://w.dev', secret: 's' } });
  assert.equal(calls[0].url, 'https://w.dev?resource=slupek-linie&zespol=5070&slupek=03');
  assert.equal(calls[1].url, 'https://w.dev?resource=slupek-odjazdy&zespol=5070&slupek=03&linia=20');
  assert.ok(calls.every((c) => c.init.headers['x-proxy-secret'] === 's'));
});

test('fetchStopDepartures: one failing line is reported, all failing is an error, no key is an error', async () => {
  const part = await fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: fakeApi({ failLine: '19' }).f });
  assert.equal(part.failed, 1); assert.deepEqual(part.departures.map((d) => d.line), ['20', '20']);
  const dead = async (url) => (url.includes('lista_linii') ? { ok: true, json: async () => LINES } : { ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: dead }), /HTTP 500/);
  await assert.rejects(fetchStopDepartures({ zespol: '5070', slupek: '03', fetchImpl: dead }), /Missing WARSAW_API_KEY/);
  const many = async () => ({ ok: true, json: async () => Array.from({ length: 41 }, (_, i) => ({ values: kv({ linia: String(100 + i) }) })) });
  await assert.rejects(fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: many }), /Too many lines/);
});

const call = (query, opts, method = 'GET') => new Promise((resolve) => {
  const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: JSON.parse(b), headers: this.headers }); } };
  departuresHandler({ url: '/api/odjazdy' + query, method }, res, opts);
});

test('departures handler: validation, mock, caching, errors', async () => {
  assert.equal((await call('', { env: { MOCK: '1' } })).status, 400);
  assert.equal((await call('?zespol=5070&slupek=abc', { env: { MOCK: '1' } })).status, 400);
  assert.equal((await call('?zespol=5070&slupek=03', { env: { MOCK: '1' } }, 'POST')).status, 405);
  // 2026-12-18 14:00 in Warsaw (13:00 UTC): kept until 03:00 Warsaw, i.e. 13 h
  const ok = await call('?zespol=5070&slupek=03', { env: { MOCK: '1' }, now: () => Date.UTC(2026, 11, 18, 13) });
  assert.equal(ok.status, 200); assert.equal(ok.body.source, 'mock'); assert.deepEqual(ok.body.lines, ['20', '19']);
  assert.ok(ok.body.departures.some((d) => d.sec > 86400));
  assert.equal(ok.headers['Cache-Control'], 's-maxage=46800, stale-while-revalidate=21600, stale-if-error=86400');
  const live = await call('?zespol=5070&slupek=03', { env: { WARSAW_API_KEY: 'K' }, fetchImpl: fakeApi().f, poleLines: () => ['20'] });
  assert.equal(live.status, 200); assert.equal(live.body.source, 'live'); assert.equal(live.body.zespol, '5070');
  const partial = await call('?zespol=5070&slupek=03', { env: { WARSAW_API_KEY: 'K' }, fetchImpl: fakeApi({ failLine: '19' }).f, poleLines: () => [] });
  assert.equal(partial.status, 200); assert.equal(partial.headers['Cache-Control'], 'no-store'); assert.equal(partial.body.failed, 1);
  const bad = await call('?zespol=5070&slupek=03', { env: {} });
  assert.equal(bad.status, 502); assert.equal(bad.headers['Cache-Control'], 'no-store');
});

test('worker: slupek resources post the pole as JSON and validate the parameters', async () => {
  const { handle } = await import('../worker/index.js');
  const req = (q) => new Request('https://w.dev/' + q, { headers: { 'x-proxy-secret': 's' } });
  let seen;
  const f = async (u, init) => { seen = { u, init }; return new Response('[]', { status: 200 }); };
  const env = { PROXY_SECRET: 's', WARSAW_API_KEY: 'TOK' };
  assert.equal((await handle(req('?resource=slupek-odjazdy&zespol=5070&slupek=03&linia=20'), env, f)).status, 200);
  assert.equal(seen.u, 'https://dane.um.warszawa.pl/api/action/get_ztm_odjazdy_linii_z_przystanku');
  assert.deepEqual(JSON.parse(seen.init.body), { busstopId: '5070', busstopNr: '03', line: '20' }); assert.equal(seen.init.headers.Authorization, 'TOK');
  await handle(req('?resource=slupek-linie&zespol=5070&slupek=03'), env, f);
  assert.equal(seen.u, 'https://dane.um.warszawa.pl/api/action/get_ztm_lista_linii_na_przystanku');
  assert.deepEqual(JSON.parse(seen.init.body), { busstopId: '5070', busstopNr: '03' });
  for (const q of ['?resource=slupek-linie&zespol=50x&slupek=03', '?resource=slupek-linie&zespol=5070', '?resource=slupek-odjazdy&zespol=5070&slupek=03', '?resource=slupek-odjazdy&zespol=5070&slupek=03&linia=../x']) {
    assert.equal((await handle(req(q), env, f)).status, 400, q);
  }
  assert.equal((await handle(req('?resource=slupek-linie&zespol=5070&slupek=03'), { PROXY_SECRET: 's' }, f)).status, 500);
  assert.equal((await handle(req('?resource=slupek-linie&zespol=5070&slupek=03'), env, async () => { throw new Error('boom'); })).status, 502);
  // the Bearer fallback of the other resources works here too
  const calls = [];
  await handle(req('?resource=slupek-linie&zespol=5070&slupek=03'), env, async (u, init) => { calls.push(init.headers.Authorization); return new Response('{}', { status: calls.length === 1 ? 401 : 200 }); });
  assert.deepEqual(calls, ['TOK', 'Bearer TOK']);
});

test('worker: a failing city answer is explained (time, server, start of the page) and keeps its status', async () => {
  const { handle } = await import('../worker/index.js');
  const page = '<html><head><title>x</title></head><body><h1>Connection timed out</h1><p>Error code 522</p></body></html>';
  const res = await handle(new Request('https://w.dev/?resource=slupek-linie&zespol=5070&slupek=03', { headers: { 'x-proxy-secret': 's' } }), { PROXY_SECRET: 's', WARSAW_API_KEY: 'TOK' },
    async () => new Response(page, { status: 522, headers: { server: 'cloudflare', 'cf-ray': 'abc123-WAW' } }));
  assert.equal(res.status, 522);
  const { error } = await res.json();
  assert.match(error, /^miasto po \d+ ms \(cloudflare, ray abc123-WAW\): x Connection timed out Error code 522$/);
});

test('warsawSeconds and nextDepartures', () => {
  assert.equal(warsawSeconds(new Date('2026-12-15T11:30:15Z')), 12 * 3600 + 30 * 60 + 15); // CET: UTC+1
  assert.equal(warsawSeconds(new Date('2026-07-15T22:30:00Z')), 30 * 60); // CEST: UTC+2, past midnight
  const deps = [{ sec: 100 }, { sec: 4000 }, { sec: 9000 }, { sec: 87000 }];
  const r = nextDepartures(deps, 3900, 2);
  assert.deepEqual(r.shown.map((d) => [d.sec, d.minutes]), [[4000, 1], [9000, 85]]); assert.equal(r.left, 3); assert.equal(r.total, 4);
  assert.deepEqual(nextDepartures(deps, 90000, 5), { shown: [], left: 0, total: 4 });
});

test('directionLabel: depot codes are explained, real destinations stay as they are', () => {
  assert.equal(directionLabel('R1(W)'), 'Zjazd do zajezdni R1');
  assert.equal(directionLabel('R5(A)'), 'Zjazd do zajezdni R5');
  assert.equal(directionLabel('Żerań FSO'), 'Żerań FSO');
  assert.equal(directionLabel('R-1 Kabaty'), 'R-1 Kabaty');
  assert.equal(directionLabel(null), '');
});

const { normBrigade, approaching, formatMetres, departureKey } = require('../public/przystanki');
const { project } = require('../public/trasa');

test('normBrigade and formatMetres', () => {
  assert.equal(normBrigade('013'), '13'); assert.equal(normBrigade(' 3 '), '3'); assert.equal(normBrigade('0'), '0'); assert.equal(normBrigade(null), '');
  assert.equal(formatMetres(20), 'przy przystanku'); assert.equal(formatMetres(830), '850 m'); assert.equal(formatMetres(1240), '1,2 km');
});

// A line running east along 52.2 N; the pole is the stop with GTFS id "77" at lon 21.010 (about 680 m from 21.000).
const ROUTE = { variants: [{ shape: [[52.2, 21.0], [52.2, 21.02]], stops: [['Start', 52.2, 21.0, '70'], ['Pole', 52.2, 21.01, '77'], ['End', 52.2, 21.02, '80']] }] };
const NOW = 12 * 3600;
const dep = (o) => ({ line: '24', sec: NOW + 300, brigade: '013', direction: 'X', ...o });
const run = (vehicles, departures = [dep()], extra = {}) => approaching({ departures, vehicles, routes: { 24: ROUTE }, poleIds: new Set(['77', '78']), nowSec: NOW, project, ...extra });
const veh = (o) => ({ id: '1-1', vehicle: '1001', line: '24', brigade: '13', lat: 52.2, lon: 21.005, ...o });

test('approaching: a vehicle of the line and brigade that has not reached the pole gets the departure', () => {
  const r = run([veh()]);
  const hit = r.get(departureKey(dep()));
  assert.equal(hit.vehicle, '1001'); assert.ok(hit.metres > 300 && hit.metres < 400, 'metres ' + hit.metres); // 0.005° of longitude at 52.2° N ≈ 342 m
});

test('approaching: not for a vehicle past the pole, off the route, of another brigade or line, or too far', () => {
  assert.equal(run([veh({ lon: 21.015 })]).size, 0, 'passed the pole');
  assert.equal(run([veh({ lat: 52.203 })]).size, 0, 'off the route');
  assert.equal(run([veh({ brigade: '14' })]).size, 0, 'other brigade');
  assert.equal(run([veh({ line: '25' })], [dep()], { routes: { 25: ROUTE } }).size, 0, 'other line');
  assert.equal(run([veh()], [dep()], { routes: {} }).size, 0, 'no route loaded');
  assert.equal(run([veh()], [dep()], { poleIds: new Set(['99']) }).size, 0, 'the route does not pass this pole');
  assert.equal(run([veh({ brigade: '' })]).size, 0, 'unknown brigade');
  assert.equal(run([veh()], [dep({ sec: NOW + 7200 })]).size, 0, 'the brigade is due at the pole much later');
  assert.equal(run([veh()], [dep({ sec: NOW - 900 })]).size, 0, 'the departure is long gone');
});

test('approaching: the first matching departure of the brigade, each departure only once', () => {
  const early = dep({ sec: NOW - 60 }), later = dep({ sec: NOW + 1800 });
  const r = run([veh(), veh({ id: '1-2', vehicle: '1002' })], [early, later]);
  assert.equal(r.get(departureKey(early)).vehicle, '1001'); assert.equal(r.get(departureKey(later)).vehicle, '1002');
  // a route stop without an id (the files shipped before stop_id) simply gives no match
  assert.equal(run([veh()], [dep()], { routes: { 24: { variants: [{ shape: ROUTE.variants[0].shape, stops: [['Pole', 52.2, 21.01]] }] } } }).size, 0);
});

test('worker: hedged request - a stalled city answer is overtaken by a second request', async () => {
  const { hedgedFetch } = await import('../worker/index.js');
  const never = (init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  // first attempt hangs (as before a 522), the second answers: the second wins after `after` ms and the first is aborted
  let n = 0, aborted = false;
  const t0 = Date.now();
  const res = await hedgedFetch(async (u, init) => {
    if (n++ === 0) { init.signal.addEventListener('abort', () => { aborted = true; }); return never(init); }
    return new Response('ok', { status: 200 });
  }, 'https://x', {}, { after: 30, tries: 3 });
  assert.equal(await res.text(), 'ok'); assert.equal(n, 2); assert.ok(aborted, 'the stalled attempt is aborted');
  assert.ok(Date.now() - t0 < 1000);
  // a 5xx starts the next attempt at once, without waiting for `after`
  n = 0;
  const t1 = Date.now();
  const res2 = await hedgedFetch(async () => new Response('', { status: n++ === 0 ? 522 : 200 }), 'https://x', {}, { after: 60000, tries: 3 });
  assert.equal(res2.status, 200); assert.equal(n, 2); assert.ok(Date.now() - t1 < 1000);
  // 4xx is an answer, not a failure: no second request
  n = 0;
  assert.equal((await hedgedFetch(async () => { n++; return new Response('', { status: 401 }); }, 'https://x', {}, { after: 10 })).status, 401);
  assert.equal(n, 1);
  // every attempt bad: the last 5xx answer stands; only errors: the error
  n = 0;
  assert.equal((await hedgedFetch(async () => new Response('', { status: 500 + n++ }), 'https://x', {}, { after: 10, tries: 3 })).status, 502);
  await assert.rejects(hedgedFetch(async () => { throw new Error('boom'); }, 'https://x', {}, { after: 10, tries: 2 }), /boom/);
  // an error and a 5xx: the 5xx (it says more) stands
  n = 0;
  assert.equal((await hedgedFetch(async () => { if (n++ === 0) throw new Error('reset'); return new Response('', { status: 522 }); }, 'https://x', {}, { after: 10, tries: 2 })).status, 522);
});

test('fetchStopDepartures: known lines are asked for together with the list of lines, not after it', async () => {
  // the city's list answers only after the known lines' departures were requested: one round trip instead of two
  const calls = [];
  let releaseList;
  const listGate = new Promise((r) => { releaseList = r; });
  const f = async (url, init) => {
    const b = JSON.parse(init.body);
    calls.push(b.line || 'lista');
    if (!b.line) { await listGate; return { ok: true, json: async () => LINES }; }
    return { ok: true, json: async () => rows(b.line) };
  };
  const p = fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: f, knownLines: ['20', '23', 'bad line'] });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([...calls].sort(), ['20', '23', 'lista'], 'known lines go out before the list has answered; invalid ones are ignored');
  releaseList();
  const r = await p;
  assert.deepEqual(r.lines, ['20', '19'], 'the city list decides: 23 dropped, 19 added');
  assert.deepEqual(calls.slice(3), ['19'], '20 is not asked twice; 19 only after the list');
  assert.deepEqual(r.departures.map((d) => d.line), ['20', '20', '19', '19']);
  assert.equal(r.linesFrom, undefined);
  // the city list fails: the known lines stand in, and the answer says so
  const g = async (url, init) => { const b = JSON.parse(init.body); return b.line ? { ok: true, json: async () => rows(b.line) } : { ok: false, status: 400, json: async () => ({}) }; };
  const r2 = await fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: g, knownLines: ['20'] });
  assert.deepEqual(r2.lines, ['20']); assert.equal(r2.linesFrom, 'rozkład GTFS'); assert.equal(r2.departures.length, 2);
  await assert.rejects(fetchStopDepartures({ zespol: '5070', slupek: '03', apiKey: 'K', fetchImpl: g }), /HTTP 400/);
});

test('departures handler: cache until 03:00 Warsaw; lines from the stops file', async () => {
  const { secondsUntilWarsawHour, poleLines } = require('../lib/handler');
  assert.equal(secondsUntilWarsawHour(3, Date.UTC(2026, 11, 18, 13)), 13 * 3600); // 14:00 CET
  assert.equal(secondsUntilWarsawHour(3, Date.UTC(2026, 11, 18, 1, 50)), 1800); // 02:50 CET: at least 30 min
  assert.equal(secondsUntilWarsawHour(3, Date.UTC(2026, 6, 1, 1, 0)), 86400); // 03:00 CEST exactly: the next day
  const stops = () => ({ idx: { byId: new Map([['5070', { p: [{ n: '03', l: ['20', '23'] }] }]]) } });
  assert.deepEqual(poleLines('5070', '03', stops), ['20', '23']);
  assert.deepEqual(poleLines('5070', '09', stops), []);
  assert.deepEqual(poleLines('5070', '03', () => { throw new Error('no file'); }), []);
  assert.ok(Array.isArray(poleLines('5070', '03')), 'the real stops file loads');
  // an answer built on the known lines because the city list failed is not cached
  const g = async (url, init) => { const b = JSON.parse(init.body); return b.line ? { ok: true, json: async () => rows(b.line) } : { ok: false, status: 400, json: async () => ({}) }; };
  const r = await call('?zespol=5070&slupek=03', { env: { WARSAW_API_KEY: 'K' }, fetchImpl: g, poleLines: () => ['20'] });
  assert.equal(r.status, 200); assert.equal(r.headers['Cache-Control'], 'no-store'); assert.equal(r.body.linesFrom, 'rozkład GTFS');
});
