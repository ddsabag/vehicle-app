// Builds market.json: car-market statistics from the Ministry of Transport open datasets.
// Run on a GitHub runner (data.gov.il blocks some other networks). Writes out/market.json and prints a short summary.
// A failed or short scan, or a big drop against the published market.json, writes nothing and exits 1 (SKIP_GATE=1 writes anyway).
import fs from "node:fs";
import {byMaker, byModel, modelNames, topModels} from "./market-intel.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const DELIV = "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", IMPORT = "03adc637-b6fe-402b-9937-7c3d3afc9140", EVAREA = "07421a4e-5b12-4444-9173-5ca297b31f79";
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
// pages through a resource, sorted by _id (unsorted pages are not stable); an extra sort keeps _id as its tie-break (deep audit 22.11 B1:
// "sgira_month desc" alone replaced it, so rows could repeat or drop at page edges). onRows may return false to stop early
async function scan(id, extra, onRows) {
  let n = 0;
  for (let off = 0, empty = 0; ; off += PAGE) {
    const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", ...extra});
    // the ministry reloads its tables overnight and a read can briefly return 0 rows (status.mjs): look again before calling it a failure
    if (!off && !r.records.length && empty++ < 2) { await new Promise(s => setTimeout(s, 20000)); off -= PAGE; continue; }
    if (!r.records.length) break;
    n += r.records.length;
    if (onRows(r.records) === false) return n;   // stopped on purpose
    // a short page is the end only when no row lies past it (one more row is asked for there); the dataset's own total is no measure: for the
    // price list it is an estimate (130,885 on 24.10.2026, while every read ends at its 102,116 rows), and a gate on it fails good reads
    if (r.records.length < PAGE) {
      const more = await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", ...extra});
      if (more.records.length) throw new Error(`${id}: the read stopped after ${n} rows, and the dataset goes on`);
      break;
    }
  }
  // an empty read would publish zero counts as real ones; none of these reads is ever empty
  if (!n) throw new Error(`${id}: no rows`);
  return n;
}
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
// The drive in the words of the car page (driveType in index.html). The catalogue's drive technology decides: the registers write a regular hybrid as
// plain petrol and keep "חשמל/בנזין" for plug-ins, so a count by the registers' fuel alone calls every regular hybrid a petrol car (27.12.2026)
const driveName = (fuel, tech) => fuel === "חשמל" || /חשמלי/.test(tech) ? "חשמלי" : /PLUG|פלאג|נטען/.test(tech) ? "פלאג-אין" : /היברידי/.test(tech) ? "היברידי" : /דיזל|סולר/.test(fuel) ? "דיזל" : /בנזין/.test(fuel) ? "בנזין" : "";
// `fuel` keeps the four names of the app that people already have (1.41.0 and before): it puts "חשמל/בנזין" under «היברידי ופלאג-אין», so every hybrid goes there
// and a phone that was not updated shows the true split too. The page itself reads `drives`
const OLD_FUEL = {"היברידי": "חשמל/בנזין", "פלאג-אין": "חשמל/בנזין", "חשמלי": "חשמל", "דיזל": "דיזל", "בנזין": "בנזין"};
// the ministry numbers private (P) and commercial (M) models apart, so one code can be two cars: the type is part of the key, as in models.mjs
const codeOf = (r, type = r.sug_degem) => [r.tozeret_cd, r.degem_cd, String(type || "").trim().toUpperCase()].join("|");

// an empty read of the year that has just begun, and of no other
const notYet = (y, n, why, now) => !n && y === now.getUTCFullYear() && now.getUTCMonth() < 2 && /: no rows$/.test(why);

// node .github/scripts/market.mjs --selftest: no network. Every pair of fuel and drive technology in the catalogue of 27.12.2026, and the words the market screen reads
if (process.argv.includes("--selftest")) {
  const bad = [["בנזין", "הנעה רגילה", "בנזין"], ["דיזל", "הנעה רגילה", "דיזל"], ["חשמל/בנזין", "PLUG IN", "פלאג-אין"], ["חשמל", "רכב חשמלי", "חשמלי"], ["בנזין", "היברידי רגיל", "היברידי"], ["דיזל", "היברידי רגיל", "היברידי"],
    ["חשמל/דיזל", "PLUG IN", "פלאג-אין"], ["לא ידוע קוד", "הנעה רגילה", ""], ['גפמ"', "הנעה רגילה", ""], ["", "", ""]].filter(([f, t, w]) => driveName(f, t) !== w).map(([f, t, w]) => `${f} + ${t}: "${driveName(f, t)}", not "${w}"`);
  const page = fs.readFileSync("index.html", "utf8"), at = page.indexOf("function renderMarket("), screen = at < 0 ? "" : page.slice(at, page.indexOf("\n}\n", at));
  if (!screen.includes("M.drives")) bad.push("the market screen does not read `drives`");
  for (const w of ["היברידי", "בנזין", "פלאג-אין", "חשמלי", "דיזל"]) {
    if (!screen.includes(`"${w}"`)) bad.push(`the market screen has no "${w}"`);
    if (!["בנזין", "דיזל", "חשמל", "חשמל/בנזין"].includes(OLD_FUEL[w])) bad.push(`"${w}" has no name that the installed app reads`);
  }
  if (Object.keys(topModels(byModel({"יונדאי|KONA HYBRID": {202611: 935}, "יונדאי|KONA": {202611: 12}}, modelNames()))).join() !== "יונדאי|KONA") bad.push("two names of one model are two rows");
  if (codeOf({tozeret_cd: 5, degem_cd: 7, sug_degem: "M"}) === codeOf({tozeret_cd: 5, degem_cd: 7}, "P")) bad.push("a commercial model and a private one share a key");
  { const day = s => new Date(s + "T04:40:00Z"), why = "053cea08: no rows"; if (!notYet(2027, 0, why, day("2027-01-05")) || notYet(2026, 0, why, day("2027-01-05")) || notYet(2027, 0, why, day("2027-03-05")) || notYet(2027, 40, why, day("2027-01-05")) || notYet(2027, 0, "failed {}", day("2027-01-05"))) bad.push("a year that has just begun may have no cars, and no other read may be empty"); }
  for (const b of bad) console.log("::error::market.mjs: " + b); console.log(bad.length ? "market selftest: failed" : "market selftest: ok"); process.exit(bad.length ? 1 : 0);
}

const out = {updated: new Date().toISOString().slice(0, 10), notes: {}};
const failed = [];   // stages that did not finish: the gate below refuses to publish

// maker (brand) per factory code
const brand = {};
try { await scan(COUNTS, {fields: "tozeret_cd,tozar"}, rows => { for (const r of rows) if (r.tozar) brand[r.tozeret_cd] = String(r.tozar).trim(); }); }
catch (e) { console.log("brands", e.message); failed.push("brands: " + e.message); }
console.log("brands", Object.keys(brand).length);

// body type (merkav) and drive per factory code, model code and type (P private, M commercial), newest catalogue year wins
const bodyOf = {}, bodyYear = {}, driveOf = {}, driveYear = {};
try { await scan(WLTP, {fields: "tozeret_cd,degem_cd,sug_degem,merkav,shnat_yitzur,delek_nm,technologiat_hanaa_nm"}, rows => { for (const r of rows) { const k = codeOf(r), y = Number(r.shnat_yitzur) || 0, b = String(r.merkav || "").trim(), d = driveName(String(r.delek_nm || "").trim(), String(r.technologiat_hanaa_nm || "").toUpperCase());
  if (b && y >= (bodyYear[k] || 0)) { bodyOf[k] = b; bodyYear[k] = y; } if (d && y >= (driveYear[k] || 0)) { driveOf[k] = d; driveYear[k] = y; } } }); }
catch (e) { console.log("body types", e.message); failed.push("body types: " + e.message); }
console.log("body keys", Object.keys(bodyOf).length, "drive keys", Object.keys(driveOf).length);

// 1. deliveries of new private cars per month, 2022 on
const months = {}, makers = {}, models = {}, bodies = {}, drives = {}; let bodyHit = 0, bodyAll = 0, driveHit = 0;
await scan(DELIV, {sort: "sgira_month desc, _id asc", filters: JSON.stringify({sug_degem: "P"}), fields: "sgira_month,tozeret_cd,degem_cd,tozeret_nm,kinuy_mishari,car_num"}, rows => {
  let go = true;
  for (const r of rows) {
    if (r.sgira_month < 202201) { go = false; continue; }
    const m = String(r.sgira_month), y = m.slice(0, 4), n = Number(r.car_num) || 0;
    const mk = brand[r.tozeret_cd] || String(r.tozeret_nm).split(" ")[0];
    inc(months, m, n);
    { const bd = bodyOf[codeOf(r, "P")]; bodyAll += n; if (bd) { bodyHit += n; (bodies[bd] ||= {})[m] = (bodies[bd][m] || 0) + n; } }
    { const dr = driveOf[codeOf(r, "P")]; if (dr) { driveHit += n; (drives[dr] ||= {})[m] = (drives[dr][m] || 0) + n; } }
    (makers[mk] ||= {})[m] = (makers[mk][m] || 0) + n;
    const key = mk + "|" + String(r.kinuy_mishari || "").trim();
    (models[key] ||= {})[m] = (models[key][m] || 0) + n;
  }
  return go;
});
out.months = months; out.makers = makers; out.bodies = bodies; out.bodyCover = bodyAll ? bodyHit / bodyAll : 0; console.log("body coverage", out.bodyCover);
out.drives = drives; out.driveCover = bodyAll ? driveHit / bodyAll : 0; console.log("drive coverage", out.driveCover, JSON.stringify(Object.fromEntries(Object.entries(drives).map(([k, v]) => [k, Object.values(v).reduce((a, x) => a + x, 0)]))));
// every name's sales of the last 12 closed months and of the 12 before, for the model pages: the list below holds 150 names, and a model that stands under
// several (a Duster, an Aygo X, a Corolla) was summed in part
{ const ks = Object.keys(months).sort(), A = new Set(ks.slice(-12)), B = new Set(ks.slice(-24, -12)), s = (v, set) => Object.entries(v).reduce((a, [k, n]) => a + (set.has(k) ? n : 0), 0);
  out.d12 = Object.fromEntries(Object.entries(models).map(([k, v]) => [k, [s(v, A), s(v, B)]]).filter(([, [a, b]]) => a + b > 0)); }
// the lists of the market screen and of the monthly article: one row for each model and each maker, as the app reads their names, and not for each name in the register
// (market-intel.mjs). `d12` above stays by name: the model pages have a finer rule of their own
out.makers = byMaker(makers); out.models = topModels(byModel(models, modelNames()));
console.log("months", Object.keys(months).length, "makers", Object.keys(makers).length, "models", Object.keys(models).length);

// 2. ownership and fuel of cars by production year (current registered owner type, a proxy for who bought)
out.ownership = {}; out.fuel = {}; out.ownershipMakers = {}; out.aging = {}; out.agingMakers = {};
for (let y = 2022; y <= new Date().getUTCFullYear(); y++) {   // 22.11 audit: was capped at 2026
  const own = {}, fuel = {}, om = {}, ag = {}; let n = 0, late = 0, dealer = 0;
  try {
    await scan(ACTIVE, {filters: JSON.stringify({shnat_yitzur: y}), fields: "baalut,sug_delek_nm,tozeret_cd,degem_cd,sug_degem,tozeret_nm,moed_aliya_lakvish"}, rows => {
      for (const r of rows) {
        n++; const b = r.baalut || "אחר"; inc(own, b); inc(fuel, OLD_FUEL[driveOf[codeOf(r)]] || r.sug_delek_nm || "אחר");
        const mk = brand[r.tozeret_cd] || String(r.tozeret_nm || "").split(" ")[0]; (om[mk] ||= {}); inc(om[mk], b);
        // aged ("גיול") signals: first registered in a later year than the production year, or held by a dealer
        const ay = Number(String(r.moed_aliya_lakvish || "").slice(0, 4)), isLate = ay > y ? 1 : 0, isDealer = b === "סוחר" ? 1 : 0;
        late += isLate; dealer += isDealer; const a = (ag[mk] ||= {n: 0, late: 0, dealer: 0}); a.n++; a.late += isLate; a.dealer += isDealer;
      }
    });
  } catch (e) {
    // in the first weeks of a year no car of it may be on the road yet: the year is left out and the run goes on (the first January of this script is 2027)
    if (notYet(y, n, e.message, new Date())) { console.log("year", y, "no car of it is on the road yet"); continue; }
    console.log("active", y, e.message); failed.push(`active ${y}: ${e.message}`);
  }
  out.aging[y] = {n, late, dealer};
  out.agingMakers[y] = Object.fromEntries(Object.entries(ag).filter(([, a]) => a.n >= 300).sort((a, b) => b[1].n - a[1].n).slice(0, 25));
  out.ownership[y] = own; out.fuel[y] = fuel;
  out.ownershipMakers[y] = Object.fromEntries(Object.entries(om).sort((a, b) => Object.values(b[1]).reduce((s, x) => s + x, 0) - Object.values(a[1]).reduce((s, x) => s + x, 0)).slice(0, 25));
  console.log("year", y, n, JSON.stringify(own));
}

// 3. personal import
const imp = {}, impYear = {}; let impFields = null;
try {
  await scan(IMPORT, {}, rows => { for (const r of rows) { const k = r.sug_yevu || "יבוא אישי", y = String(r.moed_aliya_lakvish || "").slice(0, 4); inc(imp, k); if (y >= "2018") ((impYear[y] ||= {})[k] = (impYear[y][k] || 0) + 1); } });
  const f = await call({resource_id: IMPORT, limit: "2"}); impFields = f.fields.map(x => x.id); 
} catch (e) { console.log("import", e.message); failed.push("import: " + e.message); }
out.import = imp; out.importYear = impYear; delete out.importSample; console.log("import", JSON.stringify(imp), impFields);

// sanity gate, as catalog-build.mjs does: a partial build must not replace the published file (the app would show it as real numbers).
// Thresholds are loose on purpose: between the published versions (2026-10-04 to 10-10) every count below moved by under 1%; body-type coverage was 1.
const problems = [...failed], sum = o => Object.values(o || {}).reduce((s, x) => s + x, 0);
for (const [y, a] of Object.entries(out.aging)) if (!a.n) problems.push(`no active cars of production year ${y}`);
if (!sum(imp)) problems.push("no personal-import rows");
if (out.driveCover < 0.9) problems.push(`deliveries with a drive: ${(out.driveCover * 100).toFixed(1)}%`);
let prev = null; try { prev = JSON.parse(fs.readFileSync("market.json", "utf8")); } catch {}
if (prev && prev.months) {
  const pm = Object.keys(prev.months), common = pm.filter(m => m in months), was = common.reduce((s, m) => s + prev.months[m], 0), now = common.reduce((s, m) => s + months[m], 0);
  if (Object.keys(months).length < pm.length) problems.push(`${Object.keys(months).length} months of deliveries, ${pm.length} before`);
  if (now < 0.9 * was) problems.push(`deliveries in the months both files have: ${now}, ${was} before`);
  if (Object.keys(makers).length < 0.8 * Object.keys(prev.makers || {}).length) problems.push(`${Object.keys(makers).length} makers, ${Object.keys(prev.makers).length} before`);
  for (const [y, a] of Object.entries(out.aging)) { const p = prev.aging && prev.aging[y] && prev.aging[y].n; if (p && a.n < 0.9 * p) problems.push(`production year ${y}: ${a.n} active cars, ${p} before`); }
  if (prev.bodyCover && out.bodyCover < 0.8 * prev.bodyCover) problems.push(`deliveries with a body type: ${(out.bodyCover * 100).toFixed(1)}%, ${(prev.bodyCover * 100).toFixed(1)}% before`);
  if (prev.driveCover && out.driveCover < 0.8 * prev.driveCover) problems.push(`deliveries with a drive: ${(out.driveCover * 100).toFixed(1)}%, ${(prev.driveCover * 100).toFixed(1)}% before`);
  if (sum(prev.import) && sum(imp) < 0.9 * sum(prev.import)) problems.push(`personal import: ${sum(imp)} cars, ${sum(prev.import)} before`);
}
if (problems.length) {
  for (const p of problems) console.log(`::${process.env.SKIP_GATE === "1" ? "warning" : "error"}::market.json check: ${p}`);
  if (process.env.SKIP_GATE !== "1") { console.log("not written: the published market.json stays. If the change is real, re-run with skip_gate."); process.exit(1); }
}
fs.mkdirSync("out", {recursive: true});
fs.writeFileSync("out/market.json", JSON.stringify(out));
const ms = Object.keys(months).sort();
console.log("size", JSON.stringify(out).length, "range", ms[0], ms[ms.length - 1]);
console.log("last 6 months", ms.slice(-6).map(m => m + ":" + months[m]).join(" "));
const top = Object.entries(makers).map(([k, v]) => [k, Object.entries(v).filter(([m]) => m.startsWith("2025")).reduce((s, [, x]) => s + x, 0)]).sort((a, b) => b[1] - a[1]).slice(0, 10);
console.log("top makers 2025", JSON.stringify(top));
