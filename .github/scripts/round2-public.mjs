// Side branch only. Round 2, 27.12.2026: the tables of check/recall and check/off-road, counted again from the ministry's registers without any code of the pages.
//  1. how many cars of every model year are off the road for good: totals that the server counts by the year alone (no maker, no name), private cars and commercial cars apart where the register tells them
//  2. how many different recalls the ministry's list holds for each maker and year: every row read, numbers counted once
//  3. the models with the most cars with an open recall: the numbers in the list of open recalls against the numbers of each model's cars, asked by the model's name
// Plates stay in memory; only counts are printed.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = {new: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", oldA: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", oldB: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"}, LIST = "2c33523f-87aa-44ec-a736-edbb0a82975e", OPEN = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93";
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f, filters) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields, ...(filters ? {filters: JSON.stringify(filters)} : {})})).records; r.forEach(f); n += r.length; if (r.length < PAGE) return n; } }
const total = async (id, filters) => { const r = await call({resource_id: id, limit: "0", filters: JSON.stringify(filters)}); return r.total_was_estimated ? -1 : r.total; };
const P = JSON.parse(fs.readFileSync(new URL("round2-public.json", import.meta.url), "utf8"));

// 1
const cols = {}; for (const [k, id] of Object.entries({active: ACTIVE, ...GONE})) { cols[k] = (await call({resource_id: id, limit: "0"})).fields.map(x => x.id); console.log("SCRIPT columns", k, cols[k].join(" ")); }
const years = Object.keys(P.years).sort().reverse();
const rows = await Promise.all(years.map(async y => {
  const a = await total(ACTIVE, {shnat_yitzur: y}), g = {}; for (const [k, id] of Object.entries(GONE)) g[k] = await total(id, {shnat_yitzur: y});
  const ap = cols.active.includes("sug_degem") ? await total(ACTIVE, {shnat_yitzur: y, sug_degem: "P"}) : null, gp = {}; for (const [k, id] of Object.entries(GONE)) gp[k] = cols[k].includes("sug_degem") ? await total(id, {shnat_yitzur: y, sug_degem: "P"}) : null;
  return [y, a, g, ap, gp];
}));
for (const [y, a, g, ap, gp] of rows) { const s = Object.values(g).reduce((x, v) => x + v, 0), sp = Object.values(gp).every(v => v !== null) ? Object.values(gp).reduce((x, v) => x + v, 0) : null;
  console.log(`SCRIPT Y ${y} page ${P.years[y]} all ${(s / (a + s) * 100).toFixed(1)}% on ${a} off ${s} (${Object.values(g).join("+")})${sp !== null && ap !== null ? ` private ${(sp / (ap + sp) * 100).toFixed(1)}% on ${ap} off ${sp}` : ` private on ${ap} off ${JSON.stringify(gp)}`}`); }
console.log("SCRIPT years done", sec());

// 2
const by = new Map(); let n2 = 0;
const n = await all(LIST, "TOZAR_TEUR,RECALL_ID,SHNAT_RECALL,TEUR_TAKALA,BUILD_BEGIN_A,BUILD_END_A", r => {
  const y = String(r.SHNAT_RECALL).trim(); if (y !== P.ry[0] && y !== P.ry[1]) return; n2++;
  const k = String(r.TOZAR_TEUR || "").trim().toUpperCase() + "|" + y, e = by.get(k) || {ids: new Set(), txt: new Set()}; e.ids.add(String(r.RECALL_ID).trim()); e.txt.add(String(r.TEUR_TAKALA || "").replace(/[^\p{L}\p{N}]+/gu, "") + "|" + r.BUILD_BEGIN_A + "|" + r.BUILD_END_A); by.set(k, e);
});
console.log(`SCRIPT recall list ${n} rows, of the two years ${n2}`);
for (const mk of [...new Set([...by.keys()].map(k => k.split("|")[0]))].sort()) console.log(`SCRIPT R ${mk}: ` + P.ry.map(y => { const e = by.get(mk + "|" + y); return `${y} numbers ${e ? e.ids.size : 0} texts ${e ? e.txt.size : 0}`; }).join(", "));

// 3
const open = new Set(); console.log("SCRIPT open list", await all(OPEN, "MISPAR_RECHEV", r => open.add(Number(r.MISPAR_RECHEV))), "rows, cars", open.size);
for (const [slug, [label, per, act, names]] of Object.entries(P.top)) {
  let cars = 0, hit = 0; const seen = new Set();
  for (const nm of names) { const i = nm.indexOf("|"); await all(ACTIVE, "mispar_rechev,shnat_yitzur", r => { if (Number(r.shnat_yitzur) < 2000 || seen.has(r.mispar_rechev)) return; seen.add(r.mispar_rechev); cars++; if (open.has(Number(r.mispar_rechev))) hit++; }, {tozeret_cd: nm.slice(0, i), kinuy_mishari: nm.slice(i + 1)}); }
  console.log(`SCRIPT T ${label}: page ${per} per 1000 of ${act}, counted ${(hit / cars * 1000).toFixed(1)} of ${cars} (${hit} cars)`);
}
console.log("SCRIPT done", sec());
