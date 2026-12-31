// Cloudflare Worker: relay to the Warsaw API from Cloudflare's network
// (the Warsaw API may refuse connections from Vercel/AWS addresses).
// Secrets (Settings -> Variables and Secrets): WARSAW_API_KEY, PROXY_SECRET.
// KV binding GEOKODY (added by the deploy workflow): address -> coordinates, see geocodes() below.
// New open-data portal API: POST {"type": 1|2}, token in the Authorization header.
const ENDPOINT = 'https://dane.um.warszawa.pl/api/action/get_ztm_lokalizacja_pojazdow';
// Resources without a request body: ?resource=parking | toalety | incidents | fleet
const RESOURCES = {
  parking: 'https://dane.um.warszawa.pl/api/action/get_m_parkingi_wolne_miejsca',
  toalety: 'https://dane.um.warszawa.pl/api/action/get_m_toalety',
  fleet: 'https://dane.um.warszawa.pl/api/action/get_ztm_pojazdy',
  incidents: 'https://dane.um.warszawa.pl/api/action/get_bin_utrudnienia_drogowe',
  sport: 'https://dane.um.warszawa.pl/api/action/get_bmm_zajecia_sportowe',
  wydarzenia: 'https://dane.um.warszawa.pl/api/action/get_bmm_kalendarz_wydarzen',
};

// Stop poles (JSON body with the pole): ?resource=slupek-linie | slupek-odjazdy&zespol=5070&slupek=03[&linia=20].
// The pieces of the departures list: lib/warsaw.js asks for the lines of a pole, then for the departures of each line.
const STOP_APIS = {
  'slupek-linie': { url: 'https://dane.um.warszawa.pl/api/action/get_ztm_lista_linii_na_przystanku', line: false },
  'slupek-odjazdy': { url: 'https://dane.um.warszawa.pl/api/action/get_ztm_odjazdy_linii_z_przystanku', line: true },
};
const goodZespol = (v) => typeof v === 'string' && /^\d{3,5}$/.test(v);
const goodSlupek = (v) => typeof v === 'string' && /^\d{1,3}$/.test(v);

// Official ZTM timetable (GTFS ZIP, ~10 days ahead). ?resource=gtfs streams it through (no parsing, so it fits the free
// plan's CPU limit); &probe=1 answers only with the upstream status, size, date and the Cloudflare location (colo) the
// request went out from - the Warsaw servers refuse some locations (the Warsaw API answers 522 to Workers run in the USA).
const GTFS_URL = 'https://gtfs.ztm.waw.pl/last';
const GTFS_UA = 'wawEye/1.0 (+https://github.com/pacy2u/waweye)';

const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Geocodes shared by every Vercel instance, kept across deploys and cold starts (lib/geocoding.js uses them).
// POST ?resource=geokody with {"get": [query, ...]} -> {"found": {query: {lat, lon} | null}} (stored queries only),
// or {"put": {query: {lat, lon} | null}} -> {"saved": n}. null means "Nominatim did not find it"; that answer
// expires after 30 days so the address gets another chance, coordinates are kept for good.
const GEO_PREFIX = 'v1:';
const GEO_MAX_GET = 100; // keys per request (the client sends more in chunks)
const GEO_MAX_PUT = 20;
const GEO_MAX_KEY = 300; // characters; KV allows 512 bytes
const GEO_MISS_TTL = 30 * 86400;
const inWarsaw = (v) => v && typeof v === 'object' && Number.isFinite(v.lat) && Number.isFinite(v.lon)
  && v.lat > 51.9 && v.lat < 52.6 && v.lon > 20.5 && v.lon < 21.6;
const goodKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= GEO_MAX_KEY;

async function geocodes(request, env) {
  if (!env.GEOKODY) return json({ error: 'worker has no GEOKODY binding' }, 501);
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  if (body && Array.isArray(body.get)) {
    const keys = [...new Set(body.get)];
    if (keys.length > GEO_MAX_GET || !keys.every(goodKey)) return json({ error: `get: up to ${GEO_MAX_GET} non-empty strings of at most ${GEO_MAX_KEY} characters` }, 400);
    const found = {};
    await Promise.all(keys.map(async (k) => {
      const v = await env.GEOKODY.get(GEO_PREFIX + k, 'json');
      if (v === null) return; // not stored
      if (v.miss) found[k] = null;
      else if (inWarsaw(v)) found[k] = { lat: v.lat, lon: v.lon };
    }));
    return json({ found }, 200);
  }
  if (body && body.put && typeof body.put === 'object' && !Array.isArray(body.put)) {
    const entries = Object.entries(body.put);
    if (entries.length > GEO_MAX_PUT || !entries.every(([k, v]) => goodKey(k) && (v === null || inWarsaw(v)))) {
      return json({ error: `put: up to ${GEO_MAX_PUT} entries, each {lat, lon} inside Warsaw or null` }, 400);
    }
    await Promise.all(entries.map(([k, v]) => (v === null
      ? env.GEOKODY.put(GEO_PREFIX + k, '{"miss":true}', { expirationTtl: GEO_MISS_TTL })
      : env.GEOKODY.put(GEO_PREFIX + k, JSON.stringify({ lat: v.lat, lon: v.lon })))));
    return json({ saved: entries.length }, 200);
  }
  return json({ error: 'expected {"get": [...]} or {"put": {...}}' }, 400);
}

// Routes of the lines (lib/handler.js routesRefreshHandler writes them once a day from the ZTM GTFS, routeHandler reads
// them for the app), in the same KV namespace as the geocodes under their own prefix. One key per line plus a meta key
// (timetable validity, refresh time, fingerprints of the lines), and one key per day with the departures per hour of
// every line (the timelapse). GET &linia=175 | GET &dzien=2026-10-09 | GET &meta=1 | POST {put, del, days, delDays, meta}.
const ROUTE_PREFIX = 'trasy:v1:';
const ROUTE_MAX_PUT = 20; // per request, so parsing stays within the free plan's CPU time
const ROUTE_MAX_VALUE = 300000; // characters; a line is ~11 KB, the biggest ~60 KB
const goodLine = (l) => typeof l === 'string' && /^[A-Za-z0-9-]{1,10}$/.test(l);
const goodDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const DAY_MAX_PUT = 3; // a day is ~50 KB

async function routes(request, env, params) {
  if (!env.GEOKODY) return json({ error: 'worker has no GEOKODY binding' }, 501);
  if (request.method === 'GET') {
    const day = params.get('dzien');
    if (day !== null && !goodDay(day)) return json({ error: 'bad dzien' }, 400);
    const key = params.get('meta') === '1' ? 'meta' : day !== null ? 'day:' + day : params.get('linia');
    if (key !== 'meta' && day === null && !goodLine(key)) return json({ error: 'bad linia' }, 400);
    const v = await env.GEOKODY.get(ROUTE_PREFIX + (key === 'meta' || day !== null ? key : 'line:' + key));
    return v === null ? json({ error: 'not found' }, 404) : new Response(v, { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (request.method !== 'POST') return json({ error: 'use GET or POST' }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const put = Object.entries((body && body.put) || {}), del = (body && body.del) || [];
  const days = Object.entries((body && body.days) || {}), delDays = (body && body.delDays) || [];
  const meta = body && body.meta;
  if (put.length > ROUTE_MAX_PUT || !put.every(([k, v]) => goodLine(k) && typeof v === 'string' && v.length <= ROUTE_MAX_VALUE)
    || !Array.isArray(del) || del.length > 100 || !del.every(goodLine) || (meta !== undefined && (typeof meta !== 'string' || meta.length > ROUTE_MAX_VALUE))
    || days.length > DAY_MAX_PUT || !days.every(([k, v]) => goodDay(k) && typeof v === 'string' && v.length <= ROUTE_MAX_VALUE)
    || !Array.isArray(delDays) || delDays.length > 100 || !delDays.every(goodDay)) {
    return json({ error: `put: up to ${ROUTE_MAX_PUT} lines as JSON strings, del: up to 100 lines, days: up to ${DAY_MAX_PUT} days as JSON strings, delDays: up to 100 days, meta: a JSON string` }, 400);
  }
  await Promise.all([...put.map(([k, v]) => env.GEOKODY.put(ROUTE_PREFIX + 'line:' + k, v)), ...del.map((k) => env.GEOKODY.delete(ROUTE_PREFIX + 'line:' + k)),
    ...days.map(([k, v]) => env.GEOKODY.put(ROUTE_PREFIX + 'day:' + k, v)), ...delDays.map((k) => env.GEOKODY.delete(ROUTE_PREFIX + 'day:' + k))]);
  if (meta !== undefined) await env.GEOKODY.put(ROUTE_PREFIX + 'meta', meta);
  return json({ saved: put.length, deleted: del.length, days: days.length, deletedDays: delDays.length, meta: meta !== undefined }, 200);
}

async function gtfs(request, fetchImpl, probe) {
  const t0 = Date.now(), colo = (request.cf && request.cf.colo) || null;
  let res;
  try {
    res = await fetchImpl(GTFS_URL, { redirect: 'follow', headers: { 'User-Agent': GTFS_UA } });
  } catch (e) {
    return json({ error: 'upstream: ' + e.message, colo, ms: Date.now() - t0 }, 502);
  }
  const info = { status: res.status, url: res.url || GTFS_URL, type: res.headers.get('content-type'), length: res.headers.get('content-length'),
    modified: res.headers.get('last-modified'), disposition: res.headers.get('content-disposition'), colo, ms: Date.now() - t0 };
  if (probe || !res.ok) {
    try { if (res.body) await res.body.cancel(); } catch {}
    return json(res.ok ? info : { error: `gtfs: HTTP ${res.status}`, ...info }, res.ok ? 200 : 502);
  }
  const headers = { 'Content-Type': info.type || 'application/zip', 'x-gtfs-url': info.url, 'x-gtfs-modified': info.modified || '', 'x-colo': colo || '' };
  if (info.length) headers['Content-Length'] = info.length;
  return new Response(res.body, { status: 200, headers });
}

// Hedged request. When the city's own Cloudflare cannot reach the city's server it answers 522 only after ~20 s, and a fresh
// request then usually gets through at once: production monitoring (Oct-Dec 2026) saw answers of 0.05-1 s or of 19.9-23.7 s
// (the 522 plus lib/warsaw.js's retry), nothing in between. So if an attempt has not answered within `after` ms, or answered
// 5xx or failed, start another (at most `tries` in all) and use the first answer below 500; the others are aborted. The city
// endpoints used here only read data, so a repeated POST changes nothing. All attempts bad: the last answer (or error) stands.
const HEDGE_MS = 1500, HEDGE_LIST_MS = 5000, HEDGE_TRIES = 3; // 2026-12-19: 40 of 45 cold /api/odjazdy answered in 0.27-0.55 s in all, the other 5 in 19.7-39 s
function hedgedFetch(fetchImpl, url, init, { after = HEDGE_MS, tries = HEDGE_TRIES } = {}) {
  return new Promise((resolve, reject) => {
    const ctrls = [];
    let started = 0, settled = 0, done = false, timer = null, last = null;
    const finish = (fn, v) => { done = true; clearTimeout(timer); fn(v); };
    const start = () => {
      if (done || started >= tries) return;
      const i = started++, ctrl = new AbortController();
      ctrls[i] = ctrl;
      clearTimeout(timer);
      if (started < tries) timer = setTimeout(start, after);
      Promise.resolve().then(() => fetchImpl(url, { ...init, signal: ctrl.signal })).then((res) => {
        settled++;
        if (done) return;
        if (res.status < 500) { ctrls.forEach((c, j) => { if (j !== i) c.abort(); }); return finish(resolve, res); }
        last = { res };
        if (settled === tries) return finish(resolve, res);
        start();
      }, (e) => {
        settled++;
        if (done) return;
        if (!last || !last.res) last = { err: e };
        if (settled === tries) return last.res ? finish(resolve, last.res) : finish(reject, e);
        start();
      });
    };
    start();
  });
}

// POST to the Warsaw API. The docs say "Authorization: token uzytkownika"; try the raw token, then "Bearer <token>" on 401/403.
async function callWarsaw(env, fetchImpl, url, body, hedge) {
  let res;
  for (const auth of [env.WARSAW_API_KEY, `Bearer ${env.WARSAW_API_KEY}`]) {
    res = await hedgedFetch(fetchImpl, url, body
      ? { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'POST', headers: { Authorization: auth } }, hedge);
    if (res.status !== 401 && res.status !== 403) break;
  }
  return res;
}

// The readable start of an HTML (or plain text) error page; styles and scripts are dropped with their contents.
const pageText = (html, max) => html.replace(/<(style|script)\b[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const isJson = (text) => { try { JSON.parse(text); return true; } catch { return false; } };

export { hedgedFetch };

export async function handle(request, env, fetchImpl) {
  if (!env.PROXY_SECRET || request.headers.get('x-proxy-secret') !== env.PROXY_SECRET) return json({ error: 'forbidden' }, 403);
  const params = new URL(request.url).searchParams;
  const resource = params.get('resource');
  if (resource === 'geokody') {
    try { return await geocodes(request, env); } catch (e) { return json({ error: 'kv: ' + e.message }, 502); }
  }
  if (resource === 'gtfs') return gtfs(request, fetchImpl, params.get('probe') === '1');
  if (resource === 'trasy') {
    try { return await routes(request, env, params); } catch (e) { return json({ error: 'kv: ' + e.message }, 502); }
  }
  if (Object.hasOwn(STOP_APIS, resource)) {
    const api = STOP_APIS[resource], zespol = params.get('zespol'), slupek = params.get('slupek'), linia = params.get('linia');
    if (!goodZespol(zespol) || !goodSlupek(slupek) || (api.line && !goodLine(linia))) return json({ error: 'bad zespol, slupek or linia' }, 400);
    if (!env.WARSAW_API_KEY) return json({ error: 'worker is missing WARSAW_API_KEY' }, 500);
    const colo = (request.cf && request.cf.colo) || '';
    try {
      const t0 = Date.now();
      const res = await callWarsaw(env, fetchImpl, api.url, { busstopId: zespol, busstopNr: slupek, ...(api.line ? { line: linia } : {}) }, { after: HEDGE_MS });
      const text = await res.text();
      if (res.ok) return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json', 'x-colo': colo } });
      // The city's errors (a 522 from its own Cloudflare is an HTML page) say little by status alone: add how long it took, who
      // answered and the start of the page, so a failing pole can be diagnosed from the app's error message.
      const snippet = pageText(text, 160);
      const who = [res.headers.get('server'), res.headers.get('cf-ray') && 'ray ' + res.headers.get('cf-ray')].filter(Boolean).join(', ');
      return json({ error: `miasto po ${Date.now() - t0} ms${who ? ' (' + who + ')' : ''}${snippet ? ': ' + snippet : ''}` }, res.status);
    } catch (e) {
      return json({ error: 'upstream: ' + e.message }, 502);
    }
  }
  const resourceUrl = Object.hasOwn(RESOURCES, resource) ? RESOURCES[resource] : undefined;
  const type = params.get('type');
  if (!resourceUrl && type !== '1' && type !== '2') return json({ error: 'bad type' }, 400);
  if (!env.WARSAW_API_KEY) return json({ error: 'worker is missing WARSAW_API_KEY' }, 500);
  // Which Cloudflare location the request went out from: the Warsaw API answers 522 to some of them (monitoring reports it).
  const colo = (request.cf && request.cf.colo) || '';
  try {
    // Whole datasets (vehicles are ~1 MB) are given longer before a second request, so a merely slow answer is not fetched twice.
    const res = await callWarsaw(env, fetchImpl, resourceUrl || ENDPOINT, resourceUrl ? null : { type: Number(type) }, { after: HEDGE_LIST_MS });
    let text = await res.text();
    // An error that is a web page becomes {error} with the start of its text: during the city's outage (since 2026-12-28) every
    // resource answers 404 with the page "Niedostępność serwisu", which scripts/check-production.js must tell from a changed
    // address (also a 404). Short, because the app shows it in the status bar. JSON errors pass through unchanged.
    if (!res.ok && !isJson(text)) {
      const snippet = pageText(text, 80);
      if (snippet) text = JSON.stringify({ error: `miasto: ${snippet}` });
    }
    return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json', 'x-colo': colo } });
  } catch (e) {
    const r = json({ error: 'upstream: ' + e.message }, 502);
    r.headers.set('x-colo', colo);
    return r;
  }
}

export default {
  // Cloudflare calls fetch(request, env, ctx) - ctx is NOT a fetch function.
  fetch(request, env) {
    return handle(request, env, fetch);
  },
};
