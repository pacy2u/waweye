// wawEye on Vercel: how many of its parts answer, the response time of each check as a slope, and the parts that are down or slow. Flat plum, white ink.
const BASE = "https://waweye.vercel.app", APP = BASE + "/";
const EVERY = 30, WAIT = 15000, SLOW = 5000, KEEP = 24;
// The parts that answer fast enough for a widget. Each is a GET that only reads.
const PARTS = [
  { id: "map", name: "Map page", path: "/" },
  { id: "vehicles", name: "Vehicles", path: "/api/vehicles", api: true },
  { id: "parking", name: "Parking", path: "/api/parking", api: true },
  { id: "incidents", name: "Road works", path: "/api/incidents", api: true },
  { id: "events", name: "Events", path: "/api/wydarzenia", api: true },
  { id: "routes", name: "Routes", path: "/api/trasa?meta=1" },
];

const str = v => typeof v === "string" ? v : "", num = v => typeof v === "number" && isFinite(v) ? v : null;
// The number of items in a reply: the reply itself as a list, or its longest list (vehicles comes after an empty "errors").
const countOf = j => { if (Array.isArray(j)) return j.length; let n = null;
  if (j && typeof j === "object") for (const v of Object.values(j)) { if (Array.isArray(v)) n = Math.max(n ?? 0, v.length); else if (v && typeof v === "object") for (const w of Object.values(v)) if (Array.isArray(w)) n = Math.max(n ?? 0, w.length); }
  return n; };
async function probe(p) {
  const t0 = Date.now();
  try {
    const r = await Promise.race([fetch(BASE + p.path), sleep(WAIT).then(() => null)]);
    const ms = Date.now() - t0;
    if (!r) return { id: p.id, state: "slow", ms: WAIT, n: null, code: null };
    if (!r.ok) return { id: p.id, state: "down", ms, n: null, code: r.status };
    let n = null;
    if (p.api) { try { n = countOf(await r.json()); } catch { n = null; } }
    return { id: p.id, state: p.api && n === 0 ? "empty" : ms > SLOW ? "slow" : "up", ms, n, code: r.status };
  } catch (e) { return { id: p.id, state: "down", ms: Date.now() - t0, n: null, code: null }; }
}
const median = a => { const s = a.filter(v => v !== null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const sayMs = ms => ms === null ? "–" : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s";
const WHY = { down: "Down", slow: "Slow", empty: "No data", up: "Up" };
const count = (n, one, many = one + "s") => n + " " + (+n === 1 ? one : many);
const lineOf = r => r.state === "down" ? "Down" + (r.code ? " · HTTP " + r.code : " · no answer") : r.state === "slow" && r.ms >= WAIT ? "No answer in 15 s" : WHY[r.state] + (num(r.n) !== null ? " · " + count(r.n, "item") : "");
const timeOf = r => r.state === "down" ? "–" : r.ms >= WAIT ? "15 s+" : sayMs(r.ms);
const rank = r => ({ down: 0, slow: 1, empty: 2, up: 3 })[r.state] ?? 4;

const FULL = { maxWidth: "infinity", maxHeight: "infinity" }, WIDE = { maxWidth: "infinity" }, LEFT = { maxWidth: "infinity", frameAlign: "leading" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    hero: (label, value, font = 34, o = {}) => Link(APP, VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o }))),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const P = (light, dark) => ({ light, dark });
const S = system({ ground: P("#861A55", "#4E0F32"), well: P("#6A1243", "#3A0A25"), ink: "#FFFFFF", gray: P("#F4CCDD", "#E9BDD0"), accent: P("#FF9CC8", "#FF8CC0"), muted: P("#F4CCDD", "#E9BDD0") });
const RISK = P("#FFD3A6", "#FFC896");
// The response time of each check, the middle of all parts, in a box of w x h points on its bottom edge: a pink area up to the last check's dot,
// a flag where the last check stands. With fewer than 2 checks, a dim floor.
const slope = (hist, w, h) => { const box = { width: w, height: h }, dim = { fill: S.accent, opacity: 0.3 }, pole = 1 - 14 / w;
  const pts = hist.filter(c => num(c.ms) !== null).slice(-KEEP).map((c, i) => [i, c.ms]);
  if (pts.length < 2) return Path({ d: [["M", 0, 1], ["L", 0, 1 - 10 / h], ["L", pole, 1 - 10 / h], ["L", pole, 1], ["Z"]], ...dim, ...box });
  const top = Math.max(500, ...pts.map(p => p[1])), X = p => p[0] / (KEEP - 1) * pole, Y = p => 1 - (8 + p[1] / top * (h - 24)) / h, last = pts[pts.length - 1], x = Math.max(8 / w, X(last)), y = Y(last);
  const dot = r => [["M", x + r / w, y], ["A", x, y, r / Math.min(w, h), 0, 360], ["Z"]];
  return ZStack({ ...box, label: "Response time of the last checks" },
    Path({ d: [["M", X(last), 1], ["L", X(last), 1 - 8 / h], ["L", pole, 1 - 8 / h], ["L", pole, 1], ["Z"]], ...dim }),
    Path({ d: [["M", X(pts[0]), 1], ...pts.map(p => ["L", X(p), Y(p)]), ["L", X(last), 1], ["Z"]], fill: S.accent }),
    Path({ d: pts.map((p, i) => [i ? "L" : "M", X(p), Y(p)]), stroke: S.accent, lineWidth: 2 }),
    Path({ d: [["M", pole, 1], ["L", pole, 1 - 22 / h], ["L", 1, 1 - 17 / h], ["L", pole + 2 / w, 1 - 12 / h], ["L", pole + 2 / w, 1], ["Z"]], fill: S.ink }),
    Path({ d: dot(8), fill: S.ground }), Path({ d: dot(5), fill: S.ink })); };

// What every size says: the parts up, the word for the status and its color.
const sum = ctx => { const s = ctx.state, rows = (s.parts || []).slice().sort((a, b) => rank(a) - rank(b));
  const up = rows.filter(r => r.state === "up").length, bad = rows.filter(r => r.state === "down").length, slow = rows.length - up - bad;
  const [say, tone, icon] = !rows.length ? [s.at ? "No answer" : ctx.loadError ? "Not checked" : "Checking", S.gray] : bad ? [bad + " down", RISK, "warning"] : slow ? [slow + " slow", RISK, "warning"] : ["All up", S.accent, "check-circle"];
  return { rows, up, all: rows.length, say, tone, icon }; };

widget = {
  layout: 2,
  initialState: { parts: [], hist: [], at: 0 },
  refreshMinutes: EVERY,
  leftOut: { small: ["refresh"] },
  async load(ctx) {
    const res = await Promise.all(PARTS.map(probe)), s = ctx.state;
    s.parts = res.map(r => ({ ...r, name: PARTS.find(p => p.id === r.id).name }));
    s.at = ctx.now;
    s.hist = [...(s.hist || []), { at: ctx.now, up: res.filter(r => r.state === "up").length, ms: median(res.map(r => r.state === "down" ? null : r.ms)) }].slice(-KEEP);
  },
  actions: { async refresh(ctx) { await widget.load(ctx); } },
  lockScreen: {
    circular: ctx => { const m = sum(ctx); return m.all ? Gauge({ value: m.up, min: 0, max: m.all, valueLabel: m.up + "/" + m.all, label: "Up", style: "circularCapacity" }) : Icon("eye", { font: 24, label: "wawEye" }); },
    rectangular: ctx => { const m = sum(ctx), s = ctx.state; return VStack({ align: "leading", spacing: 0, ...LEFT },
      Text("wawEye", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(m.all ? m.up + " of " + m.all + " up" : "Not checked", { font: 15, lineLimit: 1, minScale: 0.6 }),
      s.at ? HStack({ spacing: 4 }, Text("Checked", { font: 15, color: "secondary" }), Text({ date: s.at, style: "time", font: 15, color: "secondary" })) : Text(m.say, { font: 15, color: "secondary", lineLimit: 1 })); },
    inline: ctx => { const m = sum(ctx); return Text(m.all ? "wawEye " + m.up + " of " + m.all + " up" : "wawEye not checked", { lineLimit: 1, minScale: 0.6 }); },
  },
  extraWide: ctx => widget.render(ctx),
  render(ctx) {
    const { t, second, gray, well } = S, W = ctx.width, H = ctx.height, f = ctx.family, s = ctx.state, m = sum(ctx), rows = m.rows, hist = s.hist || [];
    const late = s.at && ctx.now - s.at > 2 * EVERY * 60000;
    const meta = (font, o = {}) => s.at ? HStack({ spacing: 4, ...o }, second(late ? "Checked" : "At", font, { fixedSize: true }), Text({ date: s.at, style: late ? "relative" : "time", font, color: gray, lineLimit: 1 })) : second("Not checked yet", font, o);
    const status = (font, o) => t(m.say, font, "semibold", { color: m.tone, ...o }), mark = font => m.icon ? Icon(m.icon, { style: "fill", font, color: m.tone }) : null;
    const count = m.all ? m.up + "/" + m.all + " up" : "–", hero = S.hero("wawEye", f === "medium" ? count : m.all ? m.up + " of " + m.all + " up" : "–", f === "medium" ? 28 : 34, { minScale: 0.72 });
    const root = { ...S.root, fullBleed: true, padding: 0 }, again = side => S.round("arrow-clockwise", "Refresh", "refresh", undefined, { frameAlign: side });
    const row = (h, font) => r => HStack({ height: h, spacing: 8, ...WIDE }, S.pair(r.name, lineOf(r), font, r.state === "up" ? {} : { color: RISK }), t(timeOf(r), font, "semibold", { monospacedDigit: true, width: font > 13 ? 64 : 52, frameAlign: "trailing", color: r.state === "up" ? S.ink : RISK }));
    const list = (h, font, pad) => rows.length ? List({ id: "parts", spacing: 0 }, Header({ height: 32, padding: { trailing: pad } }, status(f === "medium" ? 15 : 17, { minScale: 0.87, ...LEFT })), rows.map(row(h, font)))
      : VStack({ align: "leading", spacing: 6, ...FULL, frameAlign: "topLeading" }, HStack({ spacing: 6, height: 32 }, status(f === "medium" ? 15 : 17), mark(17)), second(PARTS.length + " parts to check", font));

    // small: the count is the first page, each part has a page after it
    if (f === "small") { const page = (...kids) => VStack({ align: "leading", spacing: 2, height: 54, ...WIDE, frameAlign: "topLeading" }, kids);
      const part = r => page(t(r.name, 13, "semibold"), t(lineOf(r), 13, "regular", { color: r.state === "up" ? gray : RISK, lineLimit: 2, lineGap: 0 }));
      return ZStack({ ...root, align: "bottomLeading" }, slope(hist, W - 26, H - 104), VStack({ padding: { horizontal: 20, top: 13, bottom: H - 99 }, ...FULL },
        List({ id: "parts", spacing: 0 }, Header({ height: 32 }, Link(APP, HStack({ height: 32, ...LEFT }, second("wawEye", 15)))),
          page(t(count, 28, "bold", { minScale: 0.8, contentTransition: "numericText", accentable: true, margin: { top: -4 } }), late ? meta(13) : HStack({ spacing: 4 }, status(13), mark(17))), rows.map(part)))); }

    if (f === "medium") return ZStack({ ...root, align: "bottomLeading" }, slope(hist, 122, H - 100),
      HStack({ align: "top", spacing: 14, padding: { horizontal: 20 }, ...FULL }, VStack({ align: "leading", spacing: 2, width: 96, padding: { top: 20 }, frameAlign: "leading" }, hero, s.at ? Text({ date: s.at, style: late ? "relative" : "time", font: 15, color: gray, lineLimit: 1, fixedSize: true }) : second("Not checked", 15)),
        ZStack({ align: "topTrailing", padding: { top: 13, bottom: 16 }, ...FULL }, list((H - 61) / 2, 13, 32), again("trailing"))));

    // large, extraLarge and the wide iPad size: the count, the slope from edge to edge, then the parts on the darker foot. extraLarge adds the checks' history.
    const xl = f === "extraLarge", n = rows.length || 1, foot = 8 + 32 + Math.min(n, xl ? 6 : 4) * 48 + 14;
    const okRuns = hist.filter(c => c.up === PARTS.length).length;
    const facts = xl ? VStack({ align: "leading", spacing: 8, padding: { horizontal: 20, top: 8, bottom: 4 }, background: well, ...WIDE },
      HStack({ spacing: 8, ...WIDE }, S.pair(okRuns + " of " + hist.length, "Checks all up", 13), S.pair(sayMs(median(hist.map(c => c.ms))), "Typical time", 13), S.pair(sayMs(hist.length ? hist[hist.length - 1].ms : null), "Last check", 13))) : null;
    const top = HStack({ align: "top", spacing: 8, padding: { horizontal: 20, top: 20 }, ...WIDE }, VStack({ align: "leading", spacing: 2, ...LEFT }, hero, meta(15)), HStack({ margin: { top: -7 } }, again("trailing")));
    if (f === "extraWide") return HStack({ ...root, align: "top", spacing: 32 },
      VStack({ align: "leading", spacing: 0, ...FULL }, VStack({ align: "leading", spacing: 2, padding: { horizontal: 20, top: 20 }, ...LEFT }, hero, meta(15)),
        HStack({ spacing: 8, padding: { horizontal: 20, top: 24 }, ...WIDE }, S.pair(okRuns + " of " + hist.length, "Checks all up", 15), S.pair(sayMs(median(hist.map(c => c.ms))), "Typical time", 15), S.pair(sayMs(hist.length ? hist[hist.length - 1].ms : null), "Last check", 15)),
        Spacer({ minLength: 4 }), slope(hist, (W - 32) / 2, H - 200)),
      ZStack({ align: "topTrailing", padding: { horizontal: 20, top: 16, bottom: 20 }, background: well, ...FULL }, list((H - 68) / 5, 15, 32), again("trailing")));
    return VStack({ ...root, align: "leading", spacing: 0 }, top,
      Spacer({ minLength: 4 }), slope(hist, W - 20, H - foot - (xl ? 150 : 100)), facts,
      VStack({ height: foot, padding: { horizontal: 20, top: 8, bottom: 14 }, background: well, ...WIDE }, list(48, 13, 0)));
  },
};
