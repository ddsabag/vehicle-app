// Builds models.json: every maker + model name in the Ministry's model catalogue (WLTP + price list), so the app can match
// Hebrew free text ("צ'רי טיגו 7") to the catalogue spelling (CHERY TIGGO 7). Run on a GitHub runner.
// A skipped or short dataset, or a big drop against the published models.json, writes nothing and exits 1 (SKIP_GATE=1 writes anyway).
// A model's price is its lowest one, so three kinds of prices do not set it (price-guard.mjs, 23.12.2026): one no buyer was ever asked for (a Land Cruiser at
// 40,000), one of an importer who hardly brings the model (two Yaris Cross at 110,000), and one of a model year that has not begun (a Golf of 2027 at
// 425,000). Names that are not names ("11111") stay out.
// A row: [maker, model, first year, last year, price in thousands, body, "p125|y125", weight, seats, typical price, cars, weight now, the price's year].
//   Fuels, each with its lowest price: p petrol, d diesel, e electric, h plug-in, and y a hybrid that is not plugged in. The register writes a hybrid's fuel as
//   petrol or diesel, so its price is in p or d as well (a Corolla: p125|y125).
//   The last six are for the comparison of models (which ones are alike, which have seven seats). Weight: the register's total weight, loaded, in kg (to 10), in
//   the middle of its cars on the road. Seats: a number, or "6|7" when its cars have either, the one sold today first. Typical price: what its cars cost
//   new, in today's money, in thousands. Cars: how many are on the road; one model often stands in several rows (a Tucson of Czechia and one of Korea), and
//   whoever joins them weighs them by it. Weight now, of the cars sold today, only when it is over 3% away; the price's year, only when it is not the last year.
//   What is missing at the end of a row is left out, and 0 stands for it in the middle. The live page reads the first seven (buildModelIndex)
import fs from "node:fs";
import {oddPrices, fewPrices, priceYears, lastYear, notAName} from "./price-guard.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6";
const NAMES = "tozeret_cd,degem_cd,sug_degem,tozeret_nm,tozeret_eretz_nm,kinuy_mishari,degem_nm,shnat_yitzur";
// the catalogue, the price list with its importers, and the cars on the road per model code, type and year
const SETS = {[WLTP]: NAMES + ",tozar,merkav,delek_nm,technologiat_hanaa_nm,koah_sus,mishkal_kolel,mispar_moshavim", [PRICE]: NAMES + ",mehir,shem_yevuan", [COUNTS]: "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim"};
const PAGE = 30000;
async function call(params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(90000)});
      const j = await r.json(); if (j.success) return j.result;
    } catch {}
    await new Promise(r => setTimeout(r, 2000 * (i + 1)));
  }
  throw new Error("failed " + JSON.stringify(params).slice(0, 120));
}
const COUNTRY = /\s+(יפן|בריטניה|אנגליה|צרפת|גרמניה|קוריאה|ספרד|צ'כיה|צכיה|טורקיה|סין|ארה"ב|ארהב"?|איטליה|תאילנד|הודו|מקסיקו|הונגריה|סלובקיה|פולין|רומניה|בלגיה|שבדיה|אוסטריה|פורטוגל|דרום אפריקה|ברזיל|קנדה|הולנד|סלובניה|רוסיה|מרוקו|אינדונזיה|מלזיה|טייוואן|ישראל)$/;
const NOISE = new Set(["HB", "H/B", "HATCHBACK", "SEDAN", "SDN", "SD", "SW", "S/W", "WAGON", "ESTATE", "STATION", "LIFTBACK", "TS", "TOURING", "SPORTS", "HSD", "HEV", "HYBRID", "HV", "PHEV", "PLUG-IN", "2D", "3D", "4D", "5D", "2DR", "3DR", "4DR", "5DR"]);
const norm = m => { const t = String(m || "").trim().toUpperCase().replace(/\s+/g, " ").split(" "); const k = t.filter(x => !NOISE.has(x)); return (k.length ? k : t).join(" "); };
const NOW = new Date(), YEAR = NOW.getFullYear(), MONTH = NOW.getMonth() + 1;
const acc = new Map(), last = new Map(), spec = new Map(), act = new Map(), named = new Map(), makers = new Map(), prices = [], failed = [];
// P private, M commercial: the ministry numbers their models apart, so one code can be two cars (BYD's 3 is the private ATTO 3 and the commercial TANG; 4,118 of
// 54,099 codes, 23.12.2026). The type is part of the code everywhere here
const typeOf = v => String(v ?? "").trim().toUpperCase();
const fuelClass = dl => dl.includes("/") ? "h" : dl.includes("חשמל") ? "e" : dl.includes("דיזל") ? "d" : dl.includes("בנזין") ? "p" : "";
// each set is read sorted by _id (unsorted pages are not stable) to a short page with nothing past it, as the other register readers since 12.11
// (deep audit 22.11 B2): the dataset's own total is no measure, for the price list it is an estimate
for (const id of Object.keys(SETS)) {
  let read = 0, skipped = false;
  for (let off = 0, empty = 0; ; off += PAGE) {
    let r;
    try { r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields: SETS[id]}, 2); }
    catch { try { r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id"}); } catch (e) { console.log("skipped", id, String(e).slice(0, 100)); failed.push(`${id} skipped at row ${off}`); skipped = true; break; } }
    // the ministry reloads its tables overnight and a read can briefly return 0 rows (status.mjs): look again before calling it a failure
    if (!off && !r.records.length && empty++ < 2) { await new Promise(s => setTimeout(s, 20000)); off -= PAGE; continue; }
    read += r.records.length;
    for (const x of r.records) {
      const ty = typeOf(x.sug_degem), code = [x.tozeret_cd, x.degem_cd, ty].join("|"), y = Number(x.shnat_yitzur) || 0;
      if (id === COUNTS) { const k = code + "|" + y; act.set(k, (act.get(k) || 0) + (Number(x.mispar_rechavim_pailim) || 0)); continue; }
      let mk = String(x.tozeret_nm || "").trim(); const c = String(x.tozeret_eretz_nm || "").trim();
      if (c && mk.endsWith(" " + c)) mk = mk.slice(0, -c.length - 1);
      mk = mk.replace(COUNTRY, "");
      // one maker, one name: the price list writes some of them its own way (Kia as "קיה ד."), so there the catalogue's name for the maker's code goes
      const cd = String(x.tozeret_cd); if (id !== WLTP) mk = makers.get(cd) || mk; else if (mk && !makers.has(cd)) makers.set(cd, mk);
      const md = norm(x.kinuy_mishari || x.degem_nm); if (!mk || !md) continue;
      const k = mk + "|" + md, e = acc.get(k) || [mk, md, 9999, 0];
      if (y) { e[2] = Math.min(e[2], y); e[3] = lastYear(e[3], y, YEAR); }
      acc.set(k, e);
      for (const c of [code + "|" + y, code]) if (!named.has(c)) named.set(c, k);
      const mh = Number(x.mehir) || 0;
      if (id === WLTP) {
        const w = {y, brand: String(x.tozar || "").trim(), bd: String(x.merkav || "").trim(), fuel: fuelClass(String(x.delek_nm || "")), hybrid: /היבריד/.test(String(x.technologiat_hanaa_nm || "")), hp: Number(x.koah_sus) || 0, kg: Number(x.mishkal_kolel) || 0, seats: Number(x.mispar_moshavim) || 0};
        spec.set(code + "|" + y, w); const l = last.get(code); if (!l || y >= l.y) last.set(code, w);
      } else if (mh > 0 && y) prices.push({k, code, y, mh, ty, mk, md, imp: String(x.shem_yevuan || "").trim()});
    }
    if (r.records.length < PAGE) {
      // a short page is the end only when no row lies past it: one more row is asked for there
      try { const more = await call({resource_id: id, limit: "1", offset: String(read), sort: "_id", fields: "_id"}); if (more.records.length) failed.push(`${id}: the read stopped after ${read} rows, and the dataset goes on`); }
      catch (e) { failed.push(`${id}: the end of the read could not be confirmed at row ${read}`); }
      break;
    }
  }
  if (!skipped && !read) failed.push(`${id}: no rows`);
}
// a priced car's own row in the catalogue, else its code's newest one
const specOf = r => spec.get(r.code + "|" + r.y) || last.get(r.code) || {};
// the prices that do not set their model's price (price-guard.mjs): wrong ones, and those of importers who hardly bring the model, asked for each fuel by
// itself and for the model as a whole. The hybrids are asked for once more by themselves: beside petrol cars of the same model theirs is another price
const asked = prices.map(r => { const w = specOf(r); return {row: r, brand: w.brand || r.mk, name: r.md, imp: r.imp, type: r.ty, fuel: w.fuel || "", y: r.y, hp: w.hp || 0, kg: w.kg || 0, price: r.mh, act: act.get(r.code + "|" + r.y) || 0}; });
const guard = oddPrices(asked), few = fewPrices(asked, guard.skip), fewOf = fewPrices(asked, guard.skip, true), fewHy = fewPrices(asked.filter(a => specOf(a.row).hybrid), guard.skip, true);
for (const a of [...guard.skip.keys(), ...few.keys()]) a.row.out = true;
for (const a of fewOf.keys()) a.row.aside = true;
for (const a of guard.skip.keys()) a.row.wrong = true;
for (const a of fewHy.keys()) a.row.fewHy = true;
const per = new Map();
for (const r of prices) { const a = per.get(r.k); if (a) a.push(r); else per.set(r.k, [r]); }
const K = n => Math.round(n).toLocaleString("en-US"), kilo = n => Math.round(n / 100) / 10, low = l => kilo(Math.min(...l.map(r => r.mh)));
const cars = r => act.get(r.code + "|" + r.y) || 0;
// the value in the middle, each one weighed by its cars: [[value, cars]]
const middle = l => { const a = l.filter(x => x[0] > 0).sort((p, q) => p[0] - q[0]); let half = a.reduce((n, x) => n + x[1], 0) / 2; for (const [v, n] of a) { half -= n; if (half <= 0) return v; } return 0; };
// a list price in today's money: the same names cost 2.5% more each year since 2019, and 0.5% more each year before (measured on 2010-2026)
const today = r => r.mh / 1000 * 1.025 ** Math.max(0, YEAR - Math.max(r.y, 2019)) * 1.005 ** Math.max(0, 2019 - r.y);
// a name's cars on the road, all its years: by the name its code carries in that year, else in any year
const road = new Map();
for (const [c, n] of act) { const k = named.get(c) || named.get(c.slice(0, c.lastIndexOf("|"))); if (k && n) road.set(k, (road.get(k) || 0) + n); }
for (const [k, e] of acc) if (road.get(k)) { e[4] = 0; e[5] = e[6] = ""; e[7] = e[8] = e[9] = 0; e[10] = road.get(k); }
for (const [k, list] of per) {
  const e = acc.get(k); if (!e) continue;
  // the newest model year that has begun, the one before it, and next year's if its rows are there already. Never an older one
  const begun = list.filter(r => r.y <= YEAR), top = Math.max(...(begun.length ? begun : list).map(r => r.y)), near = list.filter(r => r.y >= top - 1);
  // the price: the lowest that counts, of the years whose prices speak for the model today; a fuel's price of the same years, or of its own when it has none there
  const own = near.filter(r => !r.out && !r.aside), counts = near.filter(r => !r.out), l = own.length ? own : counts;
  const years = priceYears(l.map(r => r.y), YEAR, MONTH), fp = new Map(), bodies = new Map();
  for (const r of counts) { const c = specOf(r).fuel; if (c) { const a = fp.get(c); if (a) a.push(r); else fp.set(c, [r]); } }
  const hybrids = near.filter(r => specOf(r).hybrid && !r.wrong && !r.fewHy); if (hybrids.length) fp.set("y", hybrids);
  for (const r of near) { const b = specOf(r).bd; if (b) bodies.set(b, (bodies.get(b) || 0) + 1); }
  const bd = [...bodies.entries()].sort((a, b) => b[1] - a[1])[0];
  const speak = l.filter(r => years.includes(r.y)); e[4] = l.length ? low(speak) : 0; e[5] = bd ? bd[0] : "";
  e[6] = [...fp].map(([c, a]) => { const y = a.some(r => years.includes(r.y)) ? years : priceYears(a.map(r => r.y), YEAR, MONTH); return c + low(a.filter(r => y.includes(r.y))); }).join("|");
  // what its cars are like: all the ones on the road, and by themselves the ones whose prices speak for it today (a row with no car yet counts as one)
  const driven = list.some(cars) ? list.filter(cars) : near, sold = speak.length ? speak : near, one = r => cars(r) + 1;
  // the seat numbers that one car in twenty has or more: of the ones sold today, then of all on the road (a Sorento is sold with 6 today, and stood with 7 for years)
  const seatsOf = l => { const m = new Map(); for (const r of l) { const n = specOf(r).seats; if (n) m.set(n, (m.get(n) || 0) + one(r)); } const all = [...m.values()].reduce((a, n) => a + n, 0); return [...m].filter(([, n]) => n >= 0.05 * all).sort((a, b) => b[1] - a[1]).map(([n]) => n); };
  const st = [...new Set([...seatsOf(sold), ...seatsOf(driven)])];
  const kg = middle(driven.map(r => [specOf(r).kg, cars(r) || 1])), kgNow = middle(sold.map(r => [specOf(r).kg, one(r)])), best = speak.filter(r => kilo(r.mh) === e[4]).map(r => r.y);
  const ten = v => Math.round(v / 10) * 10; e[7] = ten(kg || kgNow); e[8] = st.length > 1 ? st.join("|") : st[0] || 0; e[9] = Math.round(middle(driven.filter(r => !r.wrong).map(r => [today(r), cars(r) || 1])));
  e[10] ||= 0; e[11] = kg && kgNow && Math.abs(kgNow / kg - 1) > 0.03 ? ten(kgNow) : 0; e[12] = best.length && Math.max(...best) !== e[3] ? Math.max(...best) : 0;
  while (e.length > 7 && !e[e.length - 1]) e.pop();
}
// the bodies a name's cars have, with their cars, when they are not the one body of the row (e[5], the newest years'): for the model pages
const bods = new Map();
for (const [c, n] of act) { const any = c.slice(0, c.lastIndexOf("|")), k = named.get(c) || named.get(any), b = (spec.get(c) || last.get(any) || {}).bd; if (k && n && b) { const m = bods.get(k) || bods.set(k, new Map()).get(k); m.set(b, (m.get(b) || 0) + n); } }
for (const [k, m] of bods) {
  const e = acc.get(k), all = [...m.values()].reduce((a, n) => a + n, 0), l = [...m].filter(([, n]) => n >= 0.03 * all).sort((a, b) => b[1] - a[1]);
  if (!e || all < 300 || l.length === 1 && l[0][0] === e[5]) continue;
  while (e.length < 13) e.push(e.length === 5 || e.length === 6 ? "" : 0);
  e[13] = l.map(x => x.join(":")).join("|");
}
const all = [...acc.values()].filter(e => e[3] > 0), rows = all.filter(e => !notAName(e[1])).sort((a, b) => a[0].localeCompare(b[0], "he") || a[1].localeCompare(b[1]));
// what does not count, for the run's log: rows of this year and the last one (never the importer's name: many are private people)
const recent = m => [...m].filter(([a]) => a.y >= YEAR - 1);
console.log(`wrong prices: ${guard.skip.size} of ${prices.length} (${guard.judged} had something to be compared with)`);
for (const [a, w] of recent(guard.skip).sort((p, q) => q[0].y - p[0].y || p[0].name.localeCompare(q[0].name)))
  console.log(`  ${w.why === "low" ? "low " : "high"} ${a.row.mk} ${a.name} ${a.y}: ${K(a.price)}, the same model from others ${w.same ? K(w.same) : "-"}, cars like it ${w.like ? K(w.like) : "-"}`);
console.log(`prices of importers who hardly bring the model: ${few.size}, and ${[...fewOf.keys()].filter(a => !a.row.out).length} more that count for their fuel only`);
const lows = new Map(); for (const [a, base] of recent(few)) { const k = `${a.row.mk} ${a.name}`, l = lows.get(k); if (!l || a.price < l[0]) lows.set(k, [a.price, base]); }
console.log("  " + [...lows].sort((p, q) => p[1][0] - q[1][0]).slice(0, 60).map(([k, [p, base]]) => `${k} ${K(p)} (the others from ${K(base)})`).join("; "));
console.log("names left out: " + (all.filter(e => notAName(e[1])).map(e => `${e[0]} ${e[1]} ${e[3]}`).join(", ") || "none"));

// sanity gate, as catalog-build.mjs does: a skipped dataset leaves names without prices or body types (the budget finder and similar cars go empty).
// Thresholds are loose on purpose: the biggest change between published versions was -5.3% rows (6498 -> 6153 on 2026-10-17, a folding-rule
// change, reverted the same day); makers 203-205; priced, body and fuel shares moved under 1%.
const problems = [...failed];
// 0.1% of the prices are wrong, 1.8% come from importers who hardly bring the model, and 96% have something to be compared with (23.12.2026): far from
// that, a column changed its meaning. The counts register holds about 100,000 rows, so a read far below that is a failed one (as in catalog-build.mjs)
if (act.size < 10000) problems.push(`cars on the road: only ${act.size} model codes`);
if (guard.skip.size > 0.01 * prices.length) problems.push(`${guard.skip.size} of ${prices.length} prices look wrong, about 0.1% is usual`);
if (few.size > 0.05 * prices.length) problems.push(`${few.size} of ${prices.length} prices are of importers who hardly bring the model, about 1.8% is usual`);
if (prices.length && guard.judged < 0.6 * prices.length) problems.push(`only ${guard.judged} of ${prices.length} prices could be checked (engine power, weight or importer missing?)`);
const shape = list => ({rows: list.length, makers: new Set(list.map(r => r[0])).size, price: list.filter(r => r[4] > 0).length / (list.length || 1), body: list.filter(r => r[5]).length / (list.length || 1), fuel: list.filter(r => r[6]).length / (list.length || 1)});
let prev = null; try { prev = JSON.parse(fs.readFileSync("models.json", "utf8")); } catch {}
const cur = shape(rows);
if (!cur.rows) problems.push("no models");
if (prev && Array.isArray(prev.rows) && prev.rows.length) {
  const was = shape(prev.rows.map(r => [String(r[0]).replace(COUNTRY, ""), ...r.slice(1)]));   // a country this list cuts off a maker's name is no maker less
  if (cur.rows < 0.8 * was.rows) problems.push(`${cur.rows} models, ${was.rows} before`);
  if (cur.makers < 0.9 * was.makers) problems.push(`${cur.makers} makers, ${was.makers} before`);
  for (const [k, what] of [["price", "with a list price"], ["body", "with a body type"], ["fuel", "with a price per fuel"]])
    if (was[k] && cur[k] < 0.8 * was[k]) problems.push(`models ${what}: ${(cur[k] * 100).toFixed(1)}%, ${(was[k] * 100).toFixed(1)}% before`);
}
if (problems.length) {
  for (const p of problems) console.log(`::${process.env.SKIP_GATE === "1" ? "warning" : "error"}::models.json check: ${p}`);
  if (process.env.SKIP_GATE !== "1") { console.log("not written: the published models.json stays. If the change is real (e.g. a folding-rule change), re-run with skip_gate."); process.exit(1); }
}
fs.mkdirSync("out", {recursive: true});
fs.writeFileSync("out/models.json", JSON.stringify({updated: new Date().toISOString().slice(0, 10), rows}));
console.log("models", rows.length, "makers", new Set(rows.map(r => r[0])).size);
