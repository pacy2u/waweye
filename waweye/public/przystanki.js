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

  // The `limit` stops nearest to a point, within `maxM` metres (to the closest pole of the group), nearest first. Groups with
  // no line in the timetable are left out: there is nothing to wait for there.
  const NEAR_LIMIT = 5, NEAR_MAX_M = 1500;
  function nearest(idx, lat, lon, { limit = NEAR_LIMIT, maxM = NEAR_MAX_M } = {}) {
    const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540, out = [];
    for (const g of idx.byId.values()) {
      if (!g.lines.length) continue;
      const metres = Math.min(...g.p.map((p) => Math.hypot((p.x - lon) * kx, (p.y - lat) * ky)));
      if (metres <= maxM) out.push({ group: g, metres });
    }
    return out.sort((a, b) => a.metres - b.metres).slice(0, limit);
  }

  // Favourite stops are group ids kept in localStorage; anything unreadable there is an empty list.
  function parseFavourites(raw) {
    try { const a = JSON.parse(raw); return Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === 'string' && x))] : []; } catch { return []; }
  }
  const toggleFavourite = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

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

  // Brigade numbers come with and without leading zeros ("013" in the timetable, "13" or "3" from the vehicle API).
  const normBrigade = (b) => String(b == null ? '' : b).trim().replace(/^0+(?=\d)/, '');

  const APPROACH_M = 20000, NEAR_ROUTE_M = 150, EARLY_S = 300, LATE_S = 5400;
  // Which of the listed departures have a live vehicle on the way: the vehicle has the departure's line and brigade, is on a
  // route variant that passes the pole (a stop of the variant with one of the pole's GTFS ids) and has not reached it yet.
  // The same brigade runs all day, so a vehicle gets the first departure of its brigade from a little ago to 90 minutes ahead;
  // one that has passed the pole gets none. vehicles: [{id, vehicle, line, brigade, lat, lon}]; routes: {line: line file};
  // poleIds: Set of strings; project: wawTrasa.project. Returns Map(departureKey -> {id, vehicle, metres}).
  const departureKey = (d) => `${d.sec}|${d.line}|${d.brigade}`;
  function approaching({ departures, vehicles, routes, poleIds, nowSec, project }) {
    const out = new Map();
    for (const v of vehicles) {
      const route = routes[v.line], b = normBrigade(v.brigade);
      if (!route || !b || !Array.isArray(route.variants)) continue;
      let best = null;
      for (const variant of route.variants) {
        const stop = (variant.stops || []).find((x) => poleIds.has(String(x[3])));
        if (!stop) continue;
        const p = project([v.lat, v.lon], variant.shape);
        if (p.d > NEAR_ROUTE_M) continue;
        const ahead = project([stop[1], stop[2]], variant.shape).s - p.s;
        if (ahead >= 0 && ahead <= APPROACH_M && (!best || p.d < best.d)) best = { d: p.d, metres: ahead };
      }
      if (!best) continue;
      const dep = departures.find((d) => d.line === v.line && normBrigade(d.brigade) === b && d.sec >= nowSec - EARLY_S && d.sec <= nowSec + LATE_S && !out.has(departureKey(d)));
      if (dep) out.set(departureKey(dep), { id: v.id, vehicle: v.vehicle, metres: best.metres });
    }
    return out;
  }
  // "800 m" (to 50 m), "1,2 km"; "przy przystanku" under 50 m.
  const formatMetres = (m) => (m < 50 ? 'przy przystanku' : m < 1000 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

  const api = { nearest, parseFavourites, toggleFavourite, normBrigade, departureKey, approaching, formatMetres, directionLabel, compareLines, index, select, poles, warsawSeconds, nextDepartures };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.wawPrzystanki = api;
})(this);
