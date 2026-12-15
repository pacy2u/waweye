'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pairs, parseStops, parseGtfsStops, groupPoles, attachLines, checkStops, fetchStops, build, main } = require('../scripts/przystanki');

const rec = (zespol, slupek, nazwa, lat, lon) => ({ values: [{ value: zespol, key: 'zespol' }, { value: slupek, key: 'slupek' }, { value: nazwa, key: 'nazwa_zespolu' },
  { value: '2336', key: 'id_ulicy' }, { value: String(lat), key: 'szer_geo' }, { value: String(lon), key: 'dlug_geo' }] });
// Records as the dataset returned them on 2026-12-15 (no `kierunek` and no `obowiazuje_od`, in no order).
const SAMPLE = [rec('4225', '03', 'Sympatyczna', '52.2103', '20.91986'), rec('4034', '02', 'Baleya', '52.195996', '20.983278'),
  rec('4034', '01', 'Baleya', '52.195621', '20.98267'), rec('5070', '03', 'Ratusz Arsenał', '52.2497', '21.0007')];

test('pairs reads {values:[{key,value}]} and a bare list of pairs', () => {
  assert.deepEqual(pairs(SAMPLE[0]), { zespol: '4225', slupek: '03', nazwa_zespolu: 'Sympatyczna', id_ulicy: '2336', szer_geo: '52.2103', dlug_geo: '20.91986' });
  assert.deepEqual(pairs([{ key: 'a', value: 1 }, null, { value: 2 }]), { a: 1 });
  assert.deepEqual(pairs(null), {});
});

test('parseStops keeps good records, pads the pole number and reports what it drops', () => {
  const { poles, dropped } = parseStops([...SAMPLE, rec('4034', '2', 'Baleya', '52.2', '20.98'), rec('4034', '02', 'Baleya', '52.2', '20.98'),
    rec('1', '01', 'X', '52.2', '21'), rec('4000', '01', 'Daleko', '50.0', '19.9'), rec('4001', '01', 'Brak', 'x', '21'), rec('4002', '01', '', '52.2', '21')]);
  assert.equal(poles.length, 4, 'the sample\'s four; the two extra 4034/02 are duplicates');
  assert.deepEqual(poles[0], { zespol: '4225', slupek: '03', name: 'Sympatyczna', lat: 52.2103, lon: 20.91986 });
  assert.ok(poles.some((p) => p.zespol === '4034' && p.slupek === '02' && p.lat === 52.196), 'first "02" wins, later duplicates dropped');
  assert.deepEqual(dropped, { 'powtórzony słupek': 2, 'brak numeru zespołu, słupka albo nazwy': 2, 'poza okolicą Warszawy': 1, 'brak współrzędnych': 1 });
  assert.equal(parseStops({ result: SAMPLE }).poles.length, 4, 'a list under result is accepted');
  assert.throws(() => parseStops('<html>Strona zablokowana</html>'), /nie jest listą/);
});

test('groupPoles groups by stop group, sorts, and gives each group its centre', () => {
  const g = groupPoles(parseStops(SAMPLE).poles);
  assert.deepEqual(g.map((x) => x.id), ['4034', '4225', '5070']);
  assert.deepEqual(g[0].p.map((p) => p.n), ['01', '02']);
  assert.equal(g[0].y, 52.19581);
});

const route = (line, type, stops) => ({ line, type, variants: [{ dir: 0, headsign: 'X', stops }] });
// stops.txt of the ZTM feed: stop_id is a running number, stop_code the pole number, the group number is not there.
const GTFS = 'stop_id,stop_code,stop_name,stop_lat,stop_lon\n1,03,"Ratusz Arsenał",52.2497000000,21.0007000000\n2,01,"Baleya",52.1956210000,20.9826700000\n3,02,"Baleya",52.1959960000,20.9832780000\n9,01,"Nigdzie",52.0,20.0\n';
test('parseGtfsStops reads the ZTM stops.txt (BOM, quotes) and rejects a file without the columns', () => {
  const t = parseGtfsStops('\uFEFF' + GTFS);
  assert.equal(t.length, 4);
  assert.deepEqual(t[0], { id: '1', code: '03', name: 'Ratusz Arsenał', lat: 52.2497, lon: 21.0007 });
  assert.deepEqual(parseGtfsStops(''), []);
  assert.throws(() => parseGtfsStops('a,b\n1,2'), /bez kolumn/);
});

test('attachLines without stops.txt matches route stops by name and position only', () => {
  const g = groupPoles(parseStops(SAMPLE).poles);
  const lines = [
    route('20', 'tram', [['Ratusz Arsenał', 52.2497, 21.0007, 1]]),   // an id that cannot be resolved without stops.txt: falls back to the position
    route('175', 'bus', [['Baleya 01', 52.1957, 20.98265]]),            // name starts with the group's, 5 m from 4034/01
    route('9', 'tram', [['Gdzieś', 52.1957, 20.98265]]),                 // other name: no match
    route('1', 'tram', [['Baleya', 52.2, 20.99]])];                      // right name, 600 m away: no match
  const { types, stats } = attachLines(g, lines);
  const pole = (z, n) => g.find((x) => x.id === z).p.find((p) => p.n === n);
  assert.deepEqual(pole('5070', '03').l, ['20']);
  assert.deepEqual(pole('4034', '01').l, ['175']);
  assert.deepEqual(pole('4225', '03').l, []);
  assert.equal(pole('5070', '03').g, undefined, 'no GTFS ids without stops.txt');
  assert.deepEqual(types, { 20: 'tram', 175: 'bus', 9: 'tram', 1: 'tram' });
  assert.deepEqual({ ...stats, gtfs: undefined }, { byId: 0, byPosition: 2, unmatched: 2, gtfs: undefined });
});

test('attachLines with stops.txt gives poles their GTFS ids and resolves route stops through them', () => {
  const g = groupPoles(parseStops(SAMPLE).poles);
  const lines = [
    route('20', 'tram', [['Ratusz Arsenał', 52.2497, 21.0007, '1']]),
    route('N25', 'bus', [['Baleya', 52.3, 21.0, '3']]),               // wrong position on purpose: the id decides
    route('175', 'bus', [['Baleya', 52.1957, 20.98265]])];             // an old file without ids: position
  const { stats } = attachLines(g, lines, parseGtfsStops(GTFS));
  const pole = (z, n) => g.find((x) => x.id === z).p.find((p) => p.n === n);
  assert.deepEqual(pole('5070', '03').g, [1]);
  assert.deepEqual(pole('4034', '02').g, [3]);
  assert.deepEqual(pole('4034', '02').l, ['N25']);
  assert.deepEqual(pole('4034', '01').l, ['175']);
  assert.deepEqual(stats.gtfs, { total: 4, matched: 3, codeAgrees: 3 });
  assert.deepEqual({ byId: stats.byId, byPosition: stats.byPosition, unmatched: stats.unmatched }, { byId: 2, byPosition: 1, unmatched: 0 });
});

test('attachLines prefers the pole whose number equals stop_code when two poles of one name are close', () => {
  const two = [rec('4034', '01', 'Baleya', '52.19562', '20.98267'), rec('4034', '02', 'Baleya', '52.19566', '20.98267')]; // ~4 m apart
  const g = groupPoles(parseStops(two).poles);
  attachLines(g, [], parseGtfsStops('stop_id,stop_code,stop_name,stop_lat,stop_lon\n7,02,"Baleya",52.19562,20.98267\n8,01,"Baleya",52.19566,20.98267\n'));
  assert.deepEqual(g[0].p.map((p) => [p.n, p.g]), [['01', [8]], ['02', [7]]], 'stop_code wins over the nearer pole');
});

test('attachLines sorts a pole\'s lines naturally and lists each once', () => {
  const g = groupPoles(parseStops([rec('4034', '01', 'Baleya', '52.195621', '20.98267')]).poles);
  attachLines(g, [route('175', 'bus', [['Baleya', 52.195621, 20.98267, '1'], ['Baleya', 52.195621, 20.98267, '1']]), route('9', 'tram', [['Baleya', 52.195621, 20.98267]]), route('N25', 'bus', [['Baleya', 52.195621, 20.98267]])]);
  assert.deepEqual(g[0].p[0].l, ['9', '175', 'N25']);
});

// A network big enough to pass the completeness checks.
const bigAnswer = () => {
  const out = [rec('5070', '03', 'Ratusz Arsenał', '52.2497', '21.0007')];
  for (let i = 0; i < 2600; i++) for (const s of ['01', '02']) out.push(rec(String(1000 + i), s, 'Przystanek ' + i, (52.1 + i * 0.0001).toFixed(5), (20.9 + (i % 50) * 0.001).toFixed(5)));
  return out;
};
test('checkStops: complete answer passes; a short one, a missing example pole and too many dropped records fail', () => {
  assert.deepEqual(build(bigAnswer(), []).problems, []);
  const short = build(SAMPLE, []).problems.join(' | ');
  assert.match(short, /tylko 3 zespołów/); assert.match(short, /tylko 4 słupków/);
  assert.match(build(bigAnswer().slice(1), []).problems.join(' | '), /brak słupka 5070\/03/);
  assert.match(build([...bigAnswer(), ...Array.from({ length: 700 }, () => rec('x', '1', 'Zły', '52.2', '21'))], []).problems.join(' | '), /odrzucono 700/);
});
test('checkStops: too few GTFS stops matched to poles fails the check', () => {
  const g = build(bigAnswer(), []).groups;
  assert.match(checkStops(g, { gtfs: { total: 100, matched: 20, codeAgrees: 20 } }).join(' | '), /tylko 20 z 100 przystanków GTFS/);
  assert.deepEqual(checkStops(g, { gtfs: { total: 100, matched: 80, codeAgrees: 80 } }), []);
});
test('checkStops: lines must reach most poles when route files are given', () => {
  const r = build(bigAnswer(), [route('1', 'bus', [['Przystanek 1', 52.1001, 20.901]])]);
  assert.match(r.problems.join(' | '), /linie przypisano tylko do/);
});

test('fetchStops sends the key in Authorization and explains a block page', async () => {
  let seen;
  const ok = await fetchStops('KEY', async (url, init) => { seen = { url, init }; return { ok: true, status: 200, text: async () => JSON.stringify(SAMPLE) }; });
  assert.equal(ok.length, 4); assert.equal(seen.init.method, 'POST'); assert.equal(seen.init.headers.Authorization, 'KEY');
  assert.match(seen.url, /get_ztm_przystanki_komunikacji_miejskiej$/);
  await assert.rejects(fetchStops('K', async () => ({ ok: false, status: 403, text: async () => '<html>Strona zablokowana</html>' })), /HTTP 403 \(portal zablokował/);
  await assert.rejects(fetchStops('K', async () => ({ ok: true, status: 200, text: async () => '<html>x</html>' })), /nie jest JSON-em/);
});

test('main writes the file only when the checks pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'przystanki-'));
  const routes = path.join(dir, 'trasy'); fs.mkdirSync(routes);
  fs.writeFileSync(path.join(routes, '20.json'), JSON.stringify(route('20', 'tram', [['Ratusz Arsenał', 52.2497, 21.0007, '5070_03']])));
  const good = path.join(dir, 'ok.json'), bad = path.join(dir, 'bad.json'), out = path.join(dir, 'przystanki.json');
  fs.writeFileSync(good, JSON.stringify(bigAnswer())); fs.writeFileSync(bad, JSON.stringify(SAMPLE));
  const logs = []; const log = (s) => logs.push(s);
  assert.equal(await main({ file: bad, log, out, routesDir: routes }), 1);
  assert.ok(!fs.existsSync(out), 'nothing written on a failed check');
  assert.equal(await main({ file: good, log: () => {}, out, routesDir: routes }), 1, 'lines reach too few poles in this fixture');
  assert.equal(await main({ file: good, log: () => {}, out, routesDir: path.join(dir, 'brak') }), 0);
  const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(doc.meta.groups, 2601); assert.equal(doc.meta.poles, 5201); assert.equal(doc.z[doc.z.length - 1].id, '5070');
  const stops = path.join(dir, 'stops.txt'); fs.writeFileSync(stops, 'stop_id,stop_code,stop_name,stop_lat,stop_lon\n1,03,"Ratusz Arsenał",52.2497,21.0007\n');
  assert.equal(await main({ file: good, stopsFile: stops, log, out, routesDir: routes }), 1, 'stops.txt is read; the lines of this fixture still reach too few poles');
  assert.equal(await main({ log, out }), 1, 'no file and no key');
  assert.match(logs.join('\n'), /Podaj plik/);
});
