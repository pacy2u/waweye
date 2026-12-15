// Stops layer logic shared by the browser (window.wawPrzystanki) and the unit tests: indexing public/data/przystanki.json,
// choosing the stops to draw and sorting line numbers. No DOM, no Leaflet.
(function (root) {
  'use strict';

  // 4 < 20 < 102 < 102A < N01 < E-1: numbers first (by value), then letters.
  const lineKey = (l) => { const m = /^(\d+)(.*)$/.exec(l); return m ? [0, +m[1], m[2]] : [1, 0, l]; };
  function compareLines(a, b) {
    const x = lineKey(a), y = lineKey(b);
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
  }

  // The file as lookups: groups by id, poles by GTFS stop_id (the 4th element of a route stop), lines per group.
  function index(data) {
    const byId = new Map(), byGid = new Map();
    for (const g of data.z) {
      const lines = new Set();
      for (const p of g.p) { for (const l of p.l) lines.add(l); for (const id of p.g || []) byGid.set(String(id), { group: g, pole: p }); }
      g.lines = [...lines].sort(compareLines);
      byId.set(g.id, g);
    }
    return { byId, byGid, types: data.types || {} };
  }

  // Groups inside [south, west, north, east] to draw. scope 'visible': only those served by a line in `lines` (a Set of the
  // lines of the vehicles on the map); 'all': every group whose lines include a type in `types` ({bus, tram} booleans);
  // groups with no known line stay with 'all' only when both types are on (nothing says what they are).
  function select(idx, bounds, { scope, lines, types }) {
    const [s, w, n, e] = bounds, out = [];
    for (const g of idx.byId.values()) {
      if (g.y < s || g.y > n || g.x < w || g.x > e) continue;
      if (scope === 'visible') { if (g.lines.some((l) => lines.has(l))) out.push(g); continue; }
      if (!g.lines.length) { if (types.bus && types.tram) out.push(g); continue; }
      if (g.lines.some((l) => types[idx.types[l] || 'bus'])) out.push(g);
    }
    return out;
  }

  // Poles of a group for the panel: [{n, lines:[{l, type}]}] with natural line order.
  function poles(idx, g) {
    return g.p.map((p) => ({ n: p.n, lines: [...p.l].sort(compareLines).map((l) => ({ l, type: idx.types[l] || 'bus' })) }));
  }

  // Seconds since midnight in Warsaw (the timetable's clock, whatever the device's time zone is).
  function warsawSeconds(date) {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const g = (t) => +p.find((x) => x.type === t).value;
    return g('hour') * 3600 + g('minute') * 60 + g('second');
  }

  // The next `limit` departures from `nowSec` on (the list is by time; "sec" may pass 86400 for night trips) and how many
  // are left in all; `minutes` is the wait, rounded down.
  function nextDepartures(departures, nowSec, limit) {
    const rest = departures.filter((d) => d.sec >= nowSec);
    return { shown: rest.slice(0, limit).map((d) => ({ ...d, minutes: Math.floor((d.sec - nowSec) / 60) })), left: rest.length, total: departures.length };
  }

  // The "direction" of a depot run is the depot's code ("R1(W)": zjazd do zajezdni), not a stop: say what it is.
  const directionLabel = (direction) => { const m = /^(R\d+)\(.+\)$/.exec(direction || ''); return m ? `Zjazd do zajezdni ${m[1]}` : direction || ''; };

  const api = { directionLabel, compareLines, index, select, poles, warsawSeconds, nextDepartures };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.wawPrzystanki = api;
})(this);
