// Market-intelligence agent: turns the monthly market.json (new-car deliveries per model) and modelstats.json (cars on the road per model
// and production year, with the share held by leasing/rental companies) into short, hedged market tags per model.
// Only the monthly magazine uses them: magazine.mjs imports build() for its section "תנודות בהיצע של דגמים". Nothing is published as a file
// (the app no longer shows a card, because delivery volume does not say how a model prices on the used market).
// Usage: node market-intel.mjs [--selftest]   (inputs: market.json, modelstats.json, index.html in the working directory; prints the tags)
// It also holds what one model is (modelNames, byModel): market.mjs writes the deliveries by it, and the magazine reads them.
// The data guard workflow runs --selftest daily: magazine.mjs skips the section without an alert when the app's naming functions are no longer found in index.html.
import fs from "node:fs";
import {brandLabel, makeOf} from "./brands.mjs";
import {loadNames} from "./value-table.mjs";

const RECENT = 3;                                // months in the comparison window (deliveries are seasonal, so each window is compared with the same months a year earlier)
const MIN_NOW = 450, MIN_PREV_UP = 150, MIN_PREV_DOWN = 600, UP = 1.5, DOWN = 0.5;
const MAX_UP = 4, MIN_DOWN = 0.1;   // beyond these the catalogue name most likely changed (new generation or a renamed variant), not the supply: no tag   // deliveries in the window, and the model-vs-market ratio that counts as a swing
const FLEET_MIN = 1000, FLEET_JUMP = 1.4, FLEET_SHARE = 25;                          // cars still in leasing/rental hands in the cohort that is about to leave a 3-year contract

// the app's own model-name folding, read from index.html so the two never drift apart
export function loadNormModel(html) {
  const a = html.indexOf("const NOISE_TOKENS"), b = html.indexOf("\n};", html.indexOf("const normModel")) + 3;
  if (a < 0 || b < 3) throw new Error("normModel not found in index.html");
  return new Function(html.slice(a, b) + "\nreturn normModel;")();
}

/* What one model is. The register files a car under a name for its drive, its trim and its typing: "YARIS CROSS HSD", "YARIS CROSS HEV" and "YARIS CROSS" are one
   model, and so are "JAECOO7 PHEV" and "JAECOO 7 PHEV". The names are folded the way the app folds them (value-table.mjs reads its functions out of index.html).
   An electric version has a name of its own there (KONA EV) and stays a model of its own. One pair is a model here and two in the app's search: the TIGGO 4 is
   called "PRO" with a petrol engine and not as a hybrid, and the market list had it in two rows (28.12.2026).
     idOf("maker|NAME")   the same for all the names of a model, and only for them
     plain("NAME")        the model's name out of one of its names: the shortest run of its words that is still the same model ("TOYOTA YARIS HYBRID" -> "YARIS",
                          and "MAZDA 2" stays, because "2" alone is no name) */
export function modelNames(file = "index.html") {
  const norm = loadNormModel(fs.readFileSync(file, "utf8")), {base} = loadNames(file), cut = k => { const i = k.indexOf("|"); return [k.slice(0, i), k.slice(i + 1)]; };
  const plain = name => { const w = norm(name).split(" "), id = base(name); for (let n = 1; n < w.length; n++) for (let i = 0; i + n <= w.length; i++) { const t = w.slice(i, i + n).join(" "); if (base(t) === id) return t; } return w.join(" "); };
  return {idOf: k => { const [mk, nm] = cut(k); return brandLabel(makeOf(mk)) + "|" + base(nm).replace(/^(TIGGO\d+)PRO$/, "$1"); }, plain, cut};
}
const add = (to, v) => { for (const [m, n] of Object.entries(v)) to[m] = (to[m] || 0) + n; return to; }, all = v => Object.values(v).reduce((a, n) => a + n, 0);
/* {"maker|NAME": {yyyymm: cars}} by the register's names -> the same by model, for market.json. A model with one name keeps it ("ELANTRA HEV"); one with several gets the
   name they share, in the spelling of the biggest. Until 28.12.2026 the file held names, and a list of names puts the wrong model first: Kona Hybrid led November
   2026 with 947 cars, while the Yaris Cross had 981 under three names; in 2025 Kona Hybrid stood over the Jaecoo 7, whose 15,211 were in three parts */
export function byModel(models, names) {
  const g = new Map();
  for (const [k, v] of Object.entries(models)) { const id = names.idOf(k); (g.get(id) || g.set(id, []).get(id)).push([k, v, all(v)]); }
  return Object.fromEntries([...g.values()].map(l => { l.sort((a, b) => b[2] - a[2]); const [mk, nm] = names.cut(l[0][0]); return [l.length > 1 ? mk + "|" + names.plain(nm) : l[0][0], l.reduce((to, x) => add(to, x[1]), {})]; }));
}
/* the rows market.json keeps: the 150 biggest since 2022, and every model that stood among the first 20 of a month. With the 150 alone a list could lack a model that
   sold for a few months only (Marvel R, the sixth in April 2024); with both, no list of 20 lacks one, in any month, quarter or year */
export function topModels(models, most = 150, first = 20) {
  const rows = Object.entries(models), n = new Map(rows.map(([k, v]) => [k, all(v)])), keep = new Set(rows.map(r => r[0]).sort((a, b) => n.get(b) - n.get(a)).slice(0, most));
  for (const m of new Set(rows.flatMap(r => Object.keys(r[1])))) for (const [k] of rows.filter(r => r[1][m]).sort((a, b) => b[1][m] - a[1][m]).slice(0, first)) keep.add(k);
  return Object.fromEntries(rows.filter(r => keep.has(r[0])).sort((a, b) => n.get(b[0]) - n.get(a[0])));
}
/* the makers in the same way: the ministry writes four of them in two ways ("מרצדס" and "מרצדס בנץ", "אאודי" and "אודי"), and the screen shows both under one name */
export function byMaker(makers) {
  const g = new Map();
  for (const [k, v] of Object.entries(makers)) { const id = brandLabel(makeOf(k)); (g.get(id) || g.set(id, []).get(id)).push([k, v, all(v)]); }
  return Object.fromEntries([...g.values()].map(l => { l.sort((a, b) => b[2] - a[2]); return [l[0][0], l.reduce((to, x) => add(to, x[1]), {})]; }));
}

export function build(market, stats, names, now = new Date()) {
  const months = Object.keys(market.months || {}).sort();
  const win = months.slice(-RECENT), prevWin = win.map(m => String(Number(m.slice(0, 4)) - 1) + m.slice(4));
  const sum = (o, ms) => ms.reduce((t, m) => t + (o[m] || 0), 0);
  const mkNow = sum(market.months, win), mkPrev = sum(market.months, prevWin), mkRatio = mkPrev ? mkNow / mkPrev : 1;
  const tags = {}, tag = (k, t) => (tags[k] ||= []).push(t);

  // 1. new-car deliveries: a model whose recent deliveries moved much more than the whole market, against the same months a year earlier
  // the figures are the whole model's, so the name is the model's too: by its biggest name in the register the line read "Sportage HEV" for all the Sportages (28.12.2026)
  for (const [raw, v] of Object.entries(byModel(market.models || {}, names))) {
    const k = names.idOf(raw), d = {now: sum(v, win), prev: sum(v, prevWin)};
    const rel = d.prev ? d.now / d.prev / mkRatio : Infinity;
    if (d.now >= MIN_NOW && d.prev >= MIN_PREV_UP && rel >= UP && d.now / d.prev <= MAX_UP * mkRatio)
      tag(k, {m: raw, r: +rel.toFixed(2), v: d.now, k: "supply_up", t: "נמסרו יותר רכבים חדשים מהדגם", h: "ייתכן שמחיר היד השנייה של הדגם הזה יהיה נמוך יותר", s: "יש יותר רכבים חדשים מהדגם מהרגיל, וזה עשוי להגדיל את ההיצע ביד שנייה. כדאי להשוות מחירים ולהתמקח.", x: `ב-${RECENT} החודשים האחרונים נמסרו ${d.now.toLocaleString("en")} רכבים חדשים מהדגם, פי ${(d.now / d.prev).toFixed(1)} מאשר באותם חודשים אשתקד (השוק כולו: פי ${mkRatio.toFixed(1)}). ייתכן שההיצע הגדול יעלה את הלחץ על מחירי היד השנייה של הדגם.`});
    else if (d.prev >= MIN_PREV_DOWN && rel <= DOWN && d.now >= MIN_DOWN * d.prev)
      tag(k, {m: raw, r: +rel.toFixed(2), v: d.now, k: "supply_down", t: "נמסרים פחות רכבים חדשים מהדגם", h: "ייתכן שהדגם הזה ישמור על מחירו ביד שנייה", s: "נמסרים ממנו פחות רכבים חדשים מהרגיל, כך שיש פחות רכבים כאלה בשוק. כדאי לא לצפות להנחה גדולה.", x: `ב-${RECENT} החודשים האחרונים נמסרו ${d.now.toLocaleString("en")} רכבים חדשים מהדגם, לעומת ${d.prev.toLocaleString("en")} באותם חודשים אשתקד. ייתכן שהיצע חדש נמוך יותר יתמוך במחירי היד השנייה.`});
  }

  // 2. fleet wave: cars of the cohort that is about to finish a typical 3-year contract and are still held by leasing or rental companies (current owner type, so cars
  //    already sold on to private owners are not counted). The cohort a year older only tells that the wave has not passed: most of its contracts have ended, so the
  //    ratio between the two says nothing of the model ("110.9 times the year before", January's rehearsal) and is not told
  const y0 = now.getFullYear() - 3, held = new Map();
  for (const [k, m] of Object.entries(stats.m || {})) {
    const raw = makeOf(m.name) + "|" + k.slice(k.indexOf("|") + 1), id = names.idOf(raw), f = held.get(id) || held.set(id, {cars: {}}).get(id);
    for (const y of [y0, y0 - 1]) { const r = m.y[y]; if (r && r[5] != null) { const o = (f[y] ||= {n: 0, fleet: 0}); o.n += r[0]; o.fleet += r[0] * r[5] / 100; } }
    if (m.y[y0]) f.cars[raw] = (f.cars[raw] || 0) + m.y[y0][0];
  }
  for (const [k, f] of held) {
    const a = f[y0], b = f[y0 - 1]; if (!a || !b) continue;
    // the model year's own name when all its cars carry one, else the model's: the first name of the list called 1,300 hybrid Niros "Niro PHEV"
    const [[top], ...more] = Object.entries(f.cars).sort((x, y) => y[1] - x[1]), raw = more.length ? names.cut(top)[0] + "|" + names.plain(names.cut(top)[1]) : top;
    const share = a.n ? a.fleet / a.n * 100 : 0;
    if (a.fleet >= FLEET_MIN && b.fleet > 0 && a.fleet / b.fleet >= FLEET_JUMP && share >= FLEET_SHARE)
      tag(k, {m: raw, r: +(a.fleet / b.fleet).toFixed(2), v: Math.round(a.fleet), k: "fleet_wave", t: "גל רכבי ליסינג והשכרה לקראת השוק", h: "ייתכן שיגיעו בקרוב הרבה רכבים כאלה ליד שנייה", s: "הרבה רכבי ליסינג והשכרה מהדגם מסיימים חוזה, ובדרך כלל הם נמכרים אחר כך. ההיצע הגדול עשוי להוריד מחיר. כדאי להשוות ולהתמקח.", x: `כ-${Math.round(a.fleet / 100) * 100} רכבים משנתון ${y0} עדיין רשומים על חברות ליסינג והשכרה (${Math.round(share)}% מהשנתון). בסוף חוזה של כ-3 שנים הם עוברים בדרך כלל למכירה, ולכן ייתכן שיעלה ההיצע של הדגם בשוק היד השנייה בחודשים הקרובים.`});
  }
  return {updated: now.toISOString().slice(0, 10), window: win, marketYoY: +mkRatio.toFixed(2), fleetYear: y0, tags};
}

function selftest(names) {
  const M = (a) => Object.fromEntries(a);
  const mk = (over) => { const o = {}; for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) o[`${y}${String(m).padStart(2, "0")}`] = 0; return {...o, ...over}; };
  const months = M(Object.keys(mk({})).filter(k => k <= "202609").map(k => [k, 10000]));
  const surge = mk({}), flat = mk({}), drop = mk({});
  for (const k of Object.keys(months)) { surge[k] = k >= "202607" ? 400 : 100; flat[k] = 300; drop[k] = k >= "202607" ? 100 : 400; }
  const market = {months, models: {"קיה|SURGE X": surge, "טויוטה|FLAT": flat, "מאזדה|DROP": drop}};
  const stats = {m: {"1|SURGE X": {name: "קיה ד. קוריאה", y: {2023: [6000, 0, null, null, 0, 60], 2022: [5000, 0, null, null, 0, 20]}},
                      "2|FLAT": {name: "טויוטה יפן", y: {2023: [6000, 0, null, null, 0, 10], 2022: [6000, 0, null, null, 0, 10]}},
                      "3|NIRO PHEV": {name: "קיה ד. קוריאה", y: {2023: [300, 0, null, null, 0, 1], 2022: [4000, 0, null, null, 0, 0]}}, "3|NIRO HEV": {name: "קיה ד. קוריאה", y: {2023: [2500, 0, null, null, 0, 50], 2022: [10, 0, null, null, 0, 10]}}}};
  const r = build(market, stats, names, new Date("2026-10-15"));
  const k = x => (r.tags[names.idOf(x)] || []).map(t => t.k).sort().join(","), bad = [], ok = (c, m) => { if (!c) bad.push(m); };
  ok(k("קיה|SURGE X") === "fleet_wave,supply_up" && k("מאזדה|DROP") === "supply_down" && !k("טויוטה|FLAT"), "the tags: " + JSON.stringify(r.tags));
  const wave = (r.tags[names.idOf("קיה|NIRO")] || [])[0] || {};
  ok(wave.m === "קיה|NIRO" && wave.v === 1253 && !/פי \d/.test(wave.x), "a leasing line names the model, not one of its names, and gives no ratio to the year before: " + JSON.stringify(wave));
  const one = byModel({"טויוטה|YARIS CROSS HSD": {202611: 899, 202610: 5}, "טויוטה|YARIS CROSS HEV": {202611: 42}, "טויוטה|YARIS CROSS": {202611: 40}, "יונדאי|KONA HYBRID": {202611: 935}, "יונדאי|KONA": {202611: 12}, "יונדאי|KONA EV": {202611: 5}, "יונדאי|ELANTRA HEV": {202611: 500},
    "ג'אקו|JAECOO7 PHEV": {202611: 4}, "ג'אקו|JAECOO 7 PHEV": {202611: 3}, "בי ווי די|SEAL U": {202611: 2}, "בי ווי די|BYD SEAL U": {202611: 1}, "מזדה|MAZDA 2": {202611: 2}, "מזדה|MAZDA2": {202611: 1}, "דאצ'יה|SANDERO STEPWAY": {202611: 2}, "דאציה|SANDERO STEPWAY": {202611: 1}, "מ.ג'י|ZS": {202611: 7}, "מ.ג'י|ZS EV": {202611: 6},
    "צ'רי|TIGGO 4 HYBRID": {202611: 6}, "צ'רי|TIGGO 4 PRO": {202611: 2}, "צ'רי|TIGGO7 PRO PHEV": {202611: 9}, "צ'רי|TIGGO 7 HEV": {202611: 1}, "צ'רי|TIGGO 9 PHEV": {202611: 3}}, names);
  const want = {"טויוטה|YARIS CROSS": 981, "יונדאי|KONA": 947, "יונדאי|KONA EV": 5, "יונדאי|ELANTRA HEV": 500, "ג'אקו|JAECOO 7": 7, "בי ווי די|SEAL U": 3, "מזדה|MAZDA 2": 3, "דאצ'יה|SANDERO STEPWAY": 3, "מ.ג'י|ZS": 7, "מ.ג'י|ZS EV": 6, "צ'רי|TIGGO 4": 8, "צ'רי|TIGGO 7 PRO": 10, "צ'רי|TIGGO 9 PHEV": 3};
  ok(JSON.stringify(Object.keys(one).sort()) === JSON.stringify(Object.keys(want).sort()) && Object.entries(want).every(([n, c]) => one[n][202611] === c) && one["טויוטה|YARIS CROSS"][202610] === 5, "one row for each model: " + JSON.stringify(one));
  ok(JSON.stringify(byModel(one, names)) === JSON.stringify(one), "a table that is by model stays as it is");
  ok(JSON.stringify(byMaker({"מרצדס": {202611: 9}, "מרצדס בנץ": {202611: 1}, "אודי": {202611: 1}, "אאודי": {202611: 2}, "קיה": {202611: 3}})) === JSON.stringify({"מרצדס": {202611: 10}, "אאודי": {202611: 3}, "קיה": {202611: 3}}), "one row for each maker");
  const many = Object.fromEntries(Array.from({length: 200}, (_, i) => [`קיה|M${i}`, {202601: 1000 - i}])); many["קיה|ONCE"] = {202602: 30};
  { const t = Object.keys(topModels(many)); ok(t.length === 151 && t.includes("קיה|M149") && !t.includes("קיה|M150") && t.includes("קיה|ONCE"), "the 150 biggest, and a model that led a month: " + t.length); }
  for (const b of bad) console.log("::error::market-intel.mjs: " + b); console.log(bad.length ? "selftest FAILED" : "selftest ok"); if (bad.length) process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith("market-intel.mjs")) {
  const names = modelNames();
  if (process.argv.includes("--selftest")) selftest(names);
  else {
    const out = build(JSON.parse(fs.readFileSync("market.json", "utf8")), JSON.parse(fs.readFileSync("modelstats.json", "utf8")), names);
    const c = {}; for (const t of Object.values(out.tags).flat()) c[t.k] = (c[t.k] || 0) + 1;
    for (const [k, ts] of Object.entries(out.tags)) console.log(k, ts.map(t => t.k + " " + t.r).join(", "));
    console.log("market tags:", Object.keys(out.tags).length, "models", JSON.stringify(c), "window", out.window.join(","), "marketYoY", out.marketYoY);
  }
}
