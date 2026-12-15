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
  const ok = await call('?zespol=5070&slupek=03', { env: { MOCK: '1' } });
  assert.equal(ok.status, 200); assert.equal(ok.body.source, 'mock'); assert.deepEqual(ok.body.lines, ['20', '19']);
  assert.ok(ok.body.departures.some((d) => d.sec > 86400)); assert.match(ok.headers['Cache-Control'], /s-maxage=1800/);
  const live = await call('?zespol=5070&slupek=03', { env: { WARSAW_API_KEY: 'K' }, fetchImpl: fakeApi().f });
  assert.equal(live.status, 200); assert.equal(live.body.source, 'live'); assert.equal(live.body.zespol, '5070');
  const partial = await call('?zespol=5070&slupek=03', { env: { WARSAW_API_KEY: 'K' }, fetchImpl: fakeApi({ failLine: '19' }).f });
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
