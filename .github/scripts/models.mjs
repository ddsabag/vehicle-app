// Builds models.json: every maker + model name in the Ministry's model catalogue (WLTP + price list), so the app can match
// Hebrew free text ("צ'רי טיגו 7") to the catalogue spelling (CHERY TIGGO 7). Run on a GitHub runner.
// A skipped or short dataset, or a big drop against the published models.json, writes nothing and exits 1 (SKIP_GATE=1 writes anyway).
// A model's price is its lowest one, so two kinds of prices do not set it (price-guard.mjs, 23.12.2026): one no buyer was ever asked for (a Land Cruiser at
// 40,000), and one of an importer who hardly brings the model (two Yaris Cross at 110,000). Names that are not names ("11111") stay out.
import fs from "node:fs";
import {oddPrices, fewPrices, notAName} from "./price-guard.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6";
const NAMES = "tozeret_cd,degem_cd,sug_degem,tozeret_nm,tozeret_eretz_nm,kinuy_mishari,degem_nm,shnat_yitzur";
// the catalogue, the price list with its importers, and the cars on the road per model code and year
const SETS = {[WLTP]: NAMES + ",tozar,merkav,delek_nm,koah_sus,mishkal_kolel", [PRICE]: NAMES + ",mehir,shem_yevuan", [COUNTS]: "tozeret_cd,degem_cd,shnat_yitzur,mispar_rechavim_pailim"};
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
const COUNTRY = /\s+(יפן|בריטניה|אנגליה|צרפת|גרמניה|קוריאה|ספרד|צ'כיה|צכיה|טורקיה|סין|ארה"ב|ארהב|איטליה|תאילנד|הודו|מקסיקו|הונגריה|סלובקיה|פולין|רומניה|בלגיה|שבדיה|אוסטריה|פורטוגל|דרום אפריקה|ברזיל|קנדה|הולנד|סלובניה|רוסיה|מרוקו|אינדונזיה|מלזיה|טייוואן|ישראל)$/;
const NOISE = new Set(["HB", "H/B", "HATCHBACK", "SEDAN", "SDN", "SD", "SW", "S/W", "WAGON", "ESTATE", "STATION", "LIFTBACK", "TS", "TOURING", "SPORTS", "HSD", "HEV", "HYBRID", "HV", "PHEV", "PLUG-IN", "2D", "3D", "4D", "5D", "2DR", "3DR", "4DR", "5DR"]);
const norm = m => { const t = String(m || "").trim().toUpperCase().replace(/\s+/g, " ").split(" "); const k = t.filter(x => !NOISE.has(x)); return (k.length ? k : t).join(" "); };
const acc = new Map(), wmap = new Map(), spec = new Map(), act = new Map(), prices = [], failed = [];
const typeOf = v => String(v ?? "").trim().toUpperCase();   // P private, M commercial: the ministry numbers their models apart, so one code can be two cars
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
      const cd = String(x.tozeret_cd), dg = String(x.degem_cd), y = Number(x.shnat_yitzur) || 0;
      if (id === COUNTS) { const k = [cd, dg, y].join("|"); act.set(k, (act.get(k) || 0) + (Number(x.mispar_rechavim_pailim) || 0)); continue; }
      let mk = String(x.tozeret_nm || "").trim(); const c = String(x.tozeret_eretz_nm || "").trim();
      if (c && mk.endsWith(" " + c)) mk = mk.slice(0, -c.length - 1);
      mk = mk.replace(COUNTRY, "");
      const md = norm(x.kinuy_mishari || x.degem_nm); if (!mk || !md) continue;
      const k = mk + "|" + md, e = acc.get(k) || [mk, md, 9999, 0];
      if (y) { e[2] = Math.min(e[2], y); e[3] = Math.max(e[3], y); }
      acc.set(k, e);
      const mh = Number(x.mehir) || 0, ty = typeOf(x.sug_degem);
      if (id === WLTP) {
        const w = wmap.get(cd + "|" + dg); if (!w || y >= w.y) wmap.set(cd + "|" + dg, {y, bd: String(x.merkav || "").trim(), dl: String(x.delek_nm || "")});
        spec.set([cd, dg, ty, y].join("|"), {brand: String(x.tozar || "").trim(), fuel: fuelClass(String(x.delek_nm || "")), hp: Number(x.koah_sus) || 0, kg: Number(x.mishkal_kolel) || 0});
      } else if (mh > 0 && y) prices.push({k, cd, dg, y, mh, ty, mk, md, imp: String(x.shem_yevuan || "").trim()});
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
// the prices that do not set their model's price (price-guard.mjs): wrong ones, and those of importers who hardly bring the model
const asked = prices.map(r => { const w = spec.get([r.cd, r.dg, r.ty, r.y].join("|")) || {}; return {row: r, brand: w.brand || r.mk, name: r.md, imp: r.imp, type: r.ty, fuel: w.fuel || "", y: r.y, hp: w.hp || 0, kg: w.kg || 0, price: r.mh, act: act.get([r.cd, r.dg, r.y].join("|")) || 0}; });
const guard = oddPrices(asked), few = fewPrices(asked, guard.skip);
for (const a of [...guard.skip.keys(), ...few.keys()]) a.row.out = true;
const per = new Map();
for (const r of prices) { const o = per.get(r.k) || {top: 0, list: []}; o.top = Math.max(o.top, r.y); o.list.push(r); per.set(r.k, o); }
const K = n => Math.round(n).toLocaleString("en-US");
for (const [k, o] of per) {
  const e = acc.get(k); if (!e) continue;
  let best = 0; const fp = {}, bodies = new Map();
  // the newest year that has a price to show: the newest one, or the year before when none of the newest year's prices counts. Never an older one
  const at = Math.max(0, ...o.list.filter(r => !r.out && r.y >= o.top - 1).map(r => r.y));
  for (const r of o.list) {
    if (r.y < o.top - 1) continue;
    const m = r.out ? 0 : Math.round(r.mh / 100) / 10; if (m && r.y === at) best = best ? Math.min(best, m) : m;
    const w = wmap.get(r.cd + "|" + r.dg); if (!w) continue;
    const c = fuelClass(w.dl); if (c && m) fp[c] = fp[c] ? Math.min(fp[c], m) : m;
    if (w.bd) bodies.set(w.bd, (bodies.get(w.bd) || 0) + 1);
  }
  const bd = [...bodies.entries()].sort((a, b) => b[1] - a[1])[0];
  e[4] = best; e[5] = bd ? bd[0] : ""; e[6] = Object.entries(fp).map(([c, m]) => c + m).join("|");
}
const all = [...acc.values()].filter(e => e[3] > 0), rows = all.filter(e => !notAName(e[1])).sort((a, b) => a[0].localeCompare(b[0], "he") || a[1].localeCompare(b[1]));
// what does not count, for the run's log: rows of this year and the last one (never the importer's name: many are private people)
const recent = m => [...m].filter(([a]) => a.y >= new Date().getFullYear() - 1);
console.log(`wrong prices: ${guard.skip.size} of ${prices.length} (${guard.judged} had something to be compared with)`);
for (const [a, w] of recent(guard.skip).sort((p, q) => q[0].y - p[0].y || p[0].name.localeCompare(q[0].name)))
  console.log(`  ${w.why === "low" ? "low " : "high"} ${a.row.mk} ${a.name} ${a.y}: ${K(a.price)}, the same model from others ${w.same ? K(w.same) : "-"}, cars like it ${w.like ? K(w.like) : "-"}`);
console.log(`prices of importers who hardly bring the model: ${few.size}`);
const lows = new Map(); for (const [a, base] of recent(few)) { const k = `${a.row.mk} ${a.name}`, l = lows.get(k); if (!l || a.price < l[0]) lows.set(k, [a.price, base]); }
console.log("  " + [...lows].sort((p, q) => p[1][0] - q[1][0]).slice(0, 60).map(([k, [p, base]]) => `${k} ${K(p)} (the others from ${K(base)})`).join("; "));
console.log("names left out: " + (all.filter(e => notAName(e[1])).map(e => `${e[0]} ${e[1]} ${e[3]}`).join(", ") || "none"));

// sanity gate, as catalog-build.mjs does: a skipped dataset leaves names without prices or body types (the budget finder and similar cars go empty).
// Thresholds are loose on purpose: the biggest change between published versions was -5.3% rows (6498 -> 6153 on 2026-10-17, a folding-rule
// change, reverted the same day); makers 203-205; priced, body and fuel shares moved under 1%.
const problems = [...failed];
// 0.1% of the prices are wrong, 1.6% come from importers who hardly bring the model, and 96% have something to be compared with (22.12.2026): far from
// that, a column changed its meaning. The counts register holds about 100,000 rows, so a read far below that is a failed one (as in catalog-build.mjs)
if (act.size < 10000) problems.push(`cars on the road: only ${act.size} model codes`);
if (guard.skip.size > 0.01 * prices.length) problems.push(`${guard.skip.size} of ${prices.length} prices look wrong, about 0.1% is usual`);
if (few.size > 0.05 * prices.length) problems.push(`${few.size} of ${prices.length} prices are of importers who hardly bring the model, about 1.6% is usual`);
if (prices.length && guard.judged < 0.6 * prices.length) problems.push(`only ${guard.judged} of ${prices.length} prices could be checked (engine power, weight or importer missing?)`);
const shape = list => ({rows: list.length, makers: new Set(list.map(r => r[0])).size, price: list.filter(r => r[4] > 0).length / (list.length || 1), body: list.filter(r => r[5]).length / (list.length || 1), fuel: list.filter(r => r[6]).length / (list.length || 1)});
let prev = null; try { prev = JSON.parse(fs.readFileSync("models.json", "utf8")); } catch {}
const cur = shape(rows);
if (!cur.rows) problems.push("no models");
if (prev && Array.isArray(prev.rows) && prev.rows.length) {
  const was = shape(prev.rows);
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
