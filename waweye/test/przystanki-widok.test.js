'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compareLines, index, select, poles } = require('../public/przystanki');

const data = { types: { 20: 'bus', 102: 'bus', 19: 'tram', '102A': 'bus' }, z: [
  { id: '5070', name: 'Rondo', y: 52.2, x: 21.0, p: [{ n: '01', y: 52.2, x: 21.0, l: ['20', '19'], g: [11] }, { n: '02', y: 52.2, x: 21.0, l: ['102A', '102'], g: [12, 13] }] },
  { id: '1001', name: 'Kijowska', y: 52.25, x: 21.04, p: [{ n: '01', y: 52.25, x: 21.04, l: ['20'] }] },
  { id: '9999', name: 'Bez linii', y: 52.21, x: 21.01, p: [{ n: '01', y: 52.21, x: 21.01, l: [] }] },
] };

test('compareLines: numbers by value, then letters', () => {
  assert.deepEqual(['N01', '102A', '20', '102', '4', 'E-1'].sort(compareLines), ['4', '20', '102', '102A', 'E-1', 'N01']);
});

test('index: groups by id, poles by GTFS id, sorted lines per group', () => {
  const idx = index(JSON.parse(JSON.stringify(data)));
  assert.equal(idx.byId.get('5070').lines.join(), '19,20,102,102A');
  assert.equal(idx.byGid.get('13').pole.n, '02');
  assert.equal(idx.byGid.get('13').group.id, '5070');
  assert.equal(idx.byGid.get('999'), undefined);
});

test('select: visible scope keeps groups served by a visible vehicle line, inside the bounds', () => {
  const idx = index(JSON.parse(JSON.stringify(data)));
  const ids = (r) => r.map((g) => g.id).sort().join();
  assert.equal(ids(select(idx, [52, 20.9, 52.3, 21.1], { scope: 'visible', lines: new Set(['20']), types: {} })), '1001,5070');
  assert.equal(ids(select(idx, [52, 20.9, 52.22, 21.1], { scope: 'visible', lines: new Set(['20']), types: {} })), '5070');
  assert.equal(ids(select(idx, [52, 20.9, 52.3, 21.1], { scope: 'visible', lines: new Set(), types: {} })), '');
});

test('select: all scope follows the bus and tram chips; groups without lines need both', () => {
  const idx = index(JSON.parse(JSON.stringify(data)));
  const b = [52, 20.9, 52.3, 21.1], ids = (t) => select(idx, b, { scope: 'all', lines: new Set(), types: t }).map((g) => g.id).sort().join();
  assert.equal(ids({ bus: true, tram: true }), '1001,5070,9999');
  assert.equal(ids({ bus: false, tram: true }), '5070');
  assert.equal(ids({ bus: true, tram: false }), '1001,5070');
  assert.equal(ids({ bus: false, tram: false }), '');
});

test('poles: sorted lines with their type, unknown line counts as bus', () => {
  const idx = index(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(poles(idx, idx.byId.get('5070'))[1], { n: '02', lines: [{ l: '102', type: 'bus' }, { l: '102A', type: 'bus' }] });
  assert.equal(poles(idx, idx.byId.get('5070'))[0].lines[0].type, 'tram');
  assert.equal(poles(idx, { p: [{ n: '01', l: ['X'] }] })[0].lines[0].type, 'bus');
});
