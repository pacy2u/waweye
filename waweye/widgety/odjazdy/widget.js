// wawEye departures on an airport departures board: charcoal panel, black flap cells, LED capitals, a yellow tile.
// The nearest stops come from wawEye's /api/przystanki, the departures (by the timetable) from /api/odjazdy.
const BASE = "https://waweye.vercel.app", EVERY = 15, WAIT = 8000, NEAR = 4, KEEP = 24, MIN = 60000;
// Outside Warsaw, or with no stop within 1.5 km: the favourite stop, Korsaka.
const FAV = { id: "1033", name: "Korsaka", m: null, poles: ["01", "02"] };
const inCity = p => p.latitude >= 51.95 && p.latitude <= 52.55 && p.longitude >= 20.6 && p.longitude <= 21.5;

const str = v => typeof v === "string" ? v : "", num = v => typeof v === "number" && isFinite(v) ? v : null;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
// Seconds since midnight in Warsaw, as the timetable counts them.
const secOf = now => { const p = {}; for (const { type, value } of formatOf("en-GB", { timeZone: "Europe/Warsaw", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(new Date(now))) p[type] = +value; return p.hour * 3600 + p.minute * 60 + p.second; };
const sayM = (m, acc) => m === null || acc > 150 ? "" : m < 1000 ? Math.round(m / 10) * 10 + " m" : (m / 1000).toFixed(1).replace(".", ",") + " km";
const race = p => Promise.race([p.catch(() => null), sleep(WAIT).then(() => null)]);

async function nearOf(here) {
  if (!inCity(here)) return [];
  const r = await race(fetch(BASE + "/api/przystanki?lat=" + here.latitude.toFixed(4) + "&lon=" + here.longitude.toFixed(4) + "&limit=" + NEAR));
  if (!r) throw new Error("Przystanki nie przyszły w 8 s");
  if (!r.ok) throw new Error("HTTP " + r.status + " for przystanki: " + (await r.text()).slice(0, 200));
  const j = await r.json();
  if (!Array.isArray(j?.stops)) throw new Error("przystanki gave another shape");
  return j.stops.filter(s => /^\d{4}$/.test(str(s?.id))).map(s => ({ id: s.id, name: str(s.name).slice(0, 40) || s.id, m: num(s.metres),
    poles: (Array.isArray(s.poles) ? s.poles : []).map(p => str(p?.n)).filter(n => /^\d{2}$/.test(n)).slice(0, 4) })).filter(s => s.poles.length);
}
async function departuresOf(stop) {
  return Promise.all(stop.poles.map(async pole => {
    const r = await race(fetch(BASE + "/api/odjazdy?zespol=" + stop.id + "&slupek=" + pole));
    if (!r || !r.ok) return null;
    const j = await r.json().catch(() => null);
    return Array.isArray(j?.departures) ? j.departures : null;
  }));
}

const P = (light, dark) => ({ light, dark }), FULL = { maxWidth: "infinity", maxHeight: "infinity" }, WIDE = { maxWidth: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" };
// The board of the picture: charcoal panel, black flap cells, yellow-green LED capitals, a yellow tile, light column heads.
const BOARD = "#1F1F21", CELL = "#050505", LED = "#F2DE45", DIM = "#F2DE45A8", HEAD = "#E6E6E6", SOFT = "#E6E6E6A8", YELLOW = "#FFE135", GROUND = P(BOARD, BOARD);
const MONO = { design: "monospaced" }, TW = 58, LW = 50;
const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: LED, lineLimit: 1, ...o });
const head = (s, o = {}) => t(s, 13, "semibold", { color: HEAD, ...o });
// A flap cell: capitals on black. w: its width, or none to take the rest of the row.
const cell = (s, w, o = {}) => t(String(s).toUpperCase(), 13, "semibold", { ...MONO, background: CELL, cornerRadius: 3, padding: { horizontal: 8 }, height: 24, ...(w ? { width: w } : LEFT), ...o });
const round = (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: HEAD, width: 32, height: 32, ...o }));
const badge = () => Icon("bus", { style: "fill", font: 17, color: "#111111", width: 28, height: 28, background: YELLOW, cornerRadius: 7, label: "Autobus" });
const count = n => n + (n === 1 ? " słupek" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? " słupki" : " słupków");

widget = {
  layout: 2,
  initialState: { near: [], pick: null, deps: [], at: 0, acc: null, far: false },
  refreshMinutes: EVERY,
  leftOut: { small: ["refresh", "next", "pick"], medium: ["pick", "refresh"], large: ["next"] },
  async load(ctx) {
    const s = ctx.state, here = await location.current({ maxAge: 120, precise: true }), near = await nearOf(here);
    s.far = !near.length; s.acc = num(here.accuracy);
    s.near = s.far ? [FAV] : near;
    if (!s.near.some(n => n.id === s.pick)) s.pick = s.near[0].id;
    const stop = s.near.find(n => n.id === s.pick), res = await departuresOf(stop);
    if (res.every(r => r === null)) throw new Error("Odjazdy nie przyszły dla zespołu " + stop.id);
    const now = ctx.now, sec = secOf(now);
    s.deps = res.flat().filter(Boolean).map(d => ({ at: now + (num(d.sec) - sec) * 1000, time: str(d.time).slice(0, 5), line: str(d.line).slice(0, 4), dir: str(d.direction).slice(0, 40) }))
      .filter((d, i, all) => d.time && d.line && d.at > now - MIN && all.findIndex(e => e.time === d.time && e.line === d.line && e.dir === d.dir) === i).sort((a, b) => a.at - b.at).slice(0, KEEP);
    s.at = now;
  },
  actions: {
    async refresh(ctx) { await widget.load(ctx); },
    async next(ctx) { const s = ctx.state, i = s.near.findIndex(n => n.id === s.pick); s.pick = s.near[(i + 1) % Math.max(1, s.near.length)]?.id ?? null; await widget.load(ctx); },
    async pick(ctx, args) { ctx.state.pick = args?.id ?? ctx.state.pick; await widget.load(ctx); },
  },
  // A new picture when a departure leaves (at least 5 minutes apart), so that the board moves on.
  timeline(ctx) { const out = []; for (const d of ctx.state.deps || []) { const at = d.at + 1000; if (at > ctx.now && (!out.length || at - out[out.length - 1].at >= 5 * MIN)) out.push({ at, state: {} }); } return out.slice(0, 10); },
  relevantNow(ctx) { const d = (ctx.state.deps || []).find(d => d.at > ctx.now); return !!d && d.at - ctx.now < 10 * MIN; },
  lockScreen: {
    circular: ctx => { const d = (ctx.state.deps || []).find(d => d.at > ctx.now); return VStack({ spacing: 0 }, Text(d ? d.line : "–", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }), Text(d ? d.time : "Odjazdy", { font: 13, lineLimit: 1, minScale: 0.6 })); },
    rectangular: ctx => { const s = ctx.state, n = (s.near || []).find(n => n.id === s.pick), ds = (s.deps || []).filter(d => d.at > ctx.now).slice(0, 2);
      return VStack({ align: "leading", spacing: 0, ...LEFT }, Text(n ? n.name : "Odjazdy", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }),
        ds.length ? ds.map(d => Text("Linia " + d.line + " o " + d.time, { font: 15, lineLimit: 1, minScale: 0.6 })) : Text("Brak odjazdów", { font: 15, color: "secondary", lineLimit: 1 })); },
    inline: ctx => { const d = (ctx.state.deps || []).find(d => d.at > ctx.now); return Text(d ? "Linia " + d.line + " o " + d.time : "Odjazdy wawEye", { lineLimit: 1, minScale: 0.6 }); },
  },
  extraWide: ctx => widget.render(ctx),
  render(ctx) {
    const f = ctx.family, s = ctx.state, W = ctx.width - 40, H = ctx.height - 40, now = ctx.now;
    const stop = (s.near || []).find(n => n.id === s.pick) || null, deps = (s.deps || []).filter(d => d.at > now - 30000), next = deps.find(d => d.at > now) || null;
    const late = s.at && now - s.at > 2 * EVERY * MIN;
    const where = !stop ? (s.at ? "Brak przystanku" : ctx.loadError ? "Bez położenia" : "Szukam") : stop.name;
    const dist = stop && !s.far ? sayM(stop.m, s.acc) : "";
    const root = { containerBackground: { linear: [GROUND, GROUND] }, tint: LED, color: LED, lineGap: 3, ...FULL };
    // The title line of the board: the yellow tile and the spaced word, as on the picture; then what stands at its end.
    const title = (word, font, ...right) => HStack({ spacing: 10, height: 32, ...WIDE }, badge(),
      t(word, font, "bold", { ...MONO, color: YELLOW, tracking: font > 15 ? 3 : 0, minScale: 0.6, ...(right.length ? { layoutPriority: 1 } : LEFT) }), right.length ? Spacer({ minLength: 4 }) : null, ...right);
    // "170 za 11:08": the next departure, counted live by iOS under an hour.
    const soon = next && next.at - now < 60 * MIN ? HStack({ spacing: 6 }, head(next.line + " za", { fixedSize: true }),
      Text({ date: next.at, style: "timer" }, { font: 15, weight: "bold", design: "monospaced", color: LED, monospacedDigit: true, lineLimit: 1, width: 56, textAlign: "trailing", frameAlign: "trailing" })) : null;
    const meta = late ? Text({ date: s.at, style: "relative", font: 13, color: HEAD, lineLimit: 1, fixedSize: true }) : soon;
    const empty = () => VStack({ align: "leading", spacing: 4, ...FULL, frameAlign: "topLeading" },
      t(stop ? "Brak odjazdów" : where, 15, "semibold"), head(stop ? "Do końca rozkładu na dziś" : "Włącz położenie dla Claude", { lineLimit: 2 }));
    // The column heads of the board, as the List's Header: Czas, Linia, Kierunek.
    const heads = (two = false, pad = 0) => Header({ height: 32, padding: { trailing: pad } }, two ? head("Odjazdy", { padding: { leading: 4 }, minScale: 0.8, ...LEFT }) : HStack({ spacing: 4, ...WIDE },
      head("Czas", { width: TW, padding: { leading: 8 }, frameAlign: "leading" }), head("Linia", { width: LW, padding: { leading: 8 }, frameAlign: "leading" }),
      head("Kierunek", { padding: { leading: 8 }, minScale: 0.8, ...LEFT })));
    // A board row: flap cells for time, line and direction.
    const row = (h, two = false) => d => { const o = { height: Math.min(24, h - 4) };
      return HStack({ spacing: 4, height: h, ...WIDE }, cell(d.time, TW, { monospacedDigit: true, ...o }), two ? cell(d.line, 0, o) : cell(d.line, LW, o), two ? null : cell(d.dir, 0, { minScale: 0.75, ...o })); };
    const list = (room, two = false, pad = 0) => { const n = Math.max(1, Math.floor(room / (f === "small" || f === "medium" ? 26 : 32))), h = room / n;
      return deps.length ? List({ id: "deps", spacing: 0 }, heads(two, pad), deps.map(row(h, two))) : empty(); };
    const key = (n, w) => { const on = n.id === s.pick;
      return Button({ action: "pick", args: { id: n.id } }, VStack({ align: "leading", spacing: 2, width: w, height: 44, padding: { horizontal: 8 }, frameAlign: "leading", background: CELL, cornerRadius: 6, border: { color: on ? YELLOW : "#3A3A3C", width: on ? 2 : 1 } },
        t(n.name, 13, "semibold", { color: on ? LED : HEAD, minScale: 0.7, ...LEFT }), t(s.far ? "ulubiony" : sayM(n.m, s.acc) || count(n.poles.length), 13, "regular", { color: on ? DIM : SOFT, ...LEFT }))); };
    const again = round("arrow-clockwise", "Odśwież", "refresh");

    if (f === "small") return VStack({ ...root, spacing: 4 }, title(where.toUpperCase(), 13), list(H - 36, true));
    if (f === "medium") {
      const right = HStack({ spacing: 2 }, head(where + (dist ? " · " + dist : ""), { minScale: 0.7, padding: { trailing: 4 } }), (s.near || []).length > 1 ? round("caret-right", "Następny przystanek", "next", {}) : null);
      return VStack({ ...root, spacing: 4 }, title("ODJAZDY", 15, right), list(H - 36 - 32));
    }
    // large, extraLarge, extraWide: the title line, the nearest stops as keys, then the board.
    const xl = f === "extraLarge", wide = f === "extraWide", col = wide ? (W - 32) / 2 : W;
    const byLine = []; for (const d of deps) if (!byLine.some(x => x.line === d.line)) byLine.push(d);
    const lines = (xl || wide) && byLine.length ? VStack({ align: "leading", spacing: 6, ...WIDE }, head("Najbliższy kurs linii"),
      HStack({ spacing: 4, ...WIDE }, byLine.slice(0, 3).map(d => cell(d.line + " " + d.time, (col - 8) / 3)))) : null;
    const top = title("ODJAZDY", 17, meta, again);
    if (wide) return HStack({ ...root, spacing: 32, align: "top" },
      VStack({ align: "leading", spacing: 12, width: col, maxHeight: "infinity", frameAlign: "top" }, title("ODJAZDY", 17, meta),
        VStack({ align: "leading", spacing: 8, ...WIDE }, (s.near || []).slice(0, 3).map(n => key(n, col))), lines, Spacer({ minLength: 0 })),
      ZStack({ align: "topTrailing", ...FULL }, list(H - 32, false, 32), Icon("arrow-clockwise", { hidden: true, width: 0, height: 0 }), again));
    const room = H - 32 - 12 - 44 - 12 - (xl ? 46 + 12 : 0) - 32;
    return VStack({ ...root, spacing: 12 }, top, HStack({ spacing: 8, ...WIDE, frameAlign: "leading" }, (s.near || []).slice(0, 3).map(x => key(x, (W - 16) / 3))), lines, list(room));
  },
};
