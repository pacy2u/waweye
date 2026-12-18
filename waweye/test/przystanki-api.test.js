'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nearStopsHandler } = require('../lib/handler');
const { index } = require('../public/przystanki');

// A tiny stops file: 2 groups near Korsaka, 1 with no line (left out), 1 far away.
const DATA = { meta: { generated: '2026-12-15' }, types: {}, z: [
  { id: '1033', name: 'Korsaka', y: 52.25575, x: 21.04928, p: [{ n: '01', y: 52.2556, x: 21.0491, l: ['138', '170'] }, { n: '02', y: 52.2559, x: 21.0495, l: ['170'] }, { n: '88', y: 52.2558, x: 21.0493, l: [] }] },
  { id: '1032', name: 'Markowska', y: 52.2543, x: 21.0437, p: [{ n: '01', y: 52.2543, x: 21.0437, l: ['138'] }] },
  { id: '9999', name: 'Bez linii', y: 52.2557, x: 21.0492, p: [{ n: '01', y: 52.2557, x: 21.0492, l: [] }] },
  { id: '7009', name: 'Marszałkowska', y: 52.218, x: 21.0199, p: [{ n: '01', y: 52.218, x: 21.0199, l: ['118'] }] },
] };
const stops = () => ({ data: DATA, idx: index(DATA) });

function call(url, method = 'GET') {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  nearStopsHandler({ url, method }, res, { stops });
  return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null };
}

test('nearStopsHandler: nearest groups with lines, nearest first, poles by distance, technical poles dropped', () => {
  const r = call('/api/przystanki?lat=52.25575&lon=21.04928');
  assert.equal(r.status, 200);
  assert.match(r.headers['Cache-Control'], /s-maxage=86400/);
  assert.equal(r.json.generated, '2026-12-15');
  assert.deepEqual(r.json.stops.map((s) => s.id), ['1033', '1032']); // no line: out; Marszałkowska: past 1500 m
  const k = r.json.stops[0];
  assert.equal(k.name, 'Korsaka'); assert.deepEqual(k.lines, ['138', '170']);
  assert.deepEqual(k.poles.map((p) => p.n).sort(), ['01', '02']);
  assert.ok(k.poles[0].metres <= k.poles[1].metres);
  assert.ok(r.json.stops[1].metres > k.metres && r.json.stops[1].metres < 500);
});

test('nearStopsHandler: limit and maxM, the point rounded to 4 decimals', () => {
  const r = call('/api/przystanki?lat=52.255754321&lon=21.049281234&limit=1&maxM=5000');
  assert.deepEqual(r.json.at, { lat: 52.2558, lon: 21.0493 });
  assert.equal(r.json.stops.length, 1);
  assert.equal(call('/api/przystanki?lat=52.2557&lon=21.0493&maxM=5000&limit=10').json.stops.length, 3);
});

test('nearStopsHandler: 400 for a missing or bad point or limits, 405 for writes', () => {
  for (const q of ['', '?lat=52.2', '?lat=x&lon=21', '?lat=50&lon=21', '?lat=52.2&lon=19', '?lat=52.2&lon=21&limit=0', '?lat=52.2&lon=21&limit=11', '?lat=52.2&lon=21&limit=2.5', '?lat=52.2&lon=21&maxM=10', '?lat=52.2&lon=21&maxM=9000']) {
    const r = call('/api/przystanki' + q);
    assert.equal(r.status, 400, q); assert.equal(r.headers['Cache-Control'], 'no-store'); assert.match(r.json.error, /lat i lon/);
  }
  assert.equal(call('/api/przystanki?lat=52.2&lon=21', 'POST').status, 405);
});

test('nearStopsHandler: reads the real stops file by default', () => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  nearStopsHandler({ url: '/api/przystanki?lat=52.25575&lon=21.04928&limit=3', method: 'GET' }, res);
  const j = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(j.stops[0].name, 'Korsaka');
  assert.ok(Buffer.byteLength(res.body) < 8000);
});
