// round2-owners.mjs: who holds the cars of model years 2025 and 2026, counted from every row of the active register (private and commercial up to 3.5 t), for the magazine's article
import fs from "node:fs";
import {brandLabel, makeOf} from "./brands.mjs";
const out = {};
const API = "https://data.gov.il/api/3/action/datastore_search", REG = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const call = async p => { for (let i = 0; i < 7; i++) { try { const r = await fetch(API + "?" + new URLSearchParams({resource_id: REG, ...p}), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 2000 * (i + 1))); } throw new Error("no answer"); };
for (const year of [2025, 2026]) {
  const all = {}, mk = {}, fuel = {}; let n = 0, total = null;
  for (let off = 0; ; off += 32000) {
    const r = await call({filters: JSON.stringify({shnat_yitzur: year}), fields: "tozeret_nm,baalut,sug_delek_nm", sort: "_id", limit: "32000", offset: String(off)}); total = r.total;
    for (const x of r.records) { n++; const b = String(x.baalut || "-").trim(), m = brandLabel(makeOf(x.tozeret_nm)); all[b] = (all[b] || 0) + 1; (mk[m] ||= {})[b] = (mk[m][b] || 0) + 1; const f = String(x.sug_delek_nm || "-").trim(); fuel[f] = (fuel[f] || 0) + 1; }
    if (r.records.length < 32000) break;
  }
  out[year] = {n, all, fuel, mk};
  const pc = (a, t) => (a / t * 100).toFixed(1) + "%", list = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v} (${pc(v, n)})`).join("; ");
  console.log(`SCRIPT ${year} rows ${n} of ${total}`); console.log("SCRIPT   held by: " + list(all)); console.log("SCRIPT   fuel: " + list(fuel));
  if (year === 2026) for (const [m, o] of Object.entries(mk).map(([m, o]) => [m, o, Object.values(o).reduce((a, b) => a + b, 0)]).sort((a, b) => b[2] - a[2]).slice(0, 26)) { const t = Object.values(o).reduce((a, b) => a + b, 0); console.log(`SCRIPT   ${m} ${t} | private ${pc(o["פרטי"] || 0, t)} leasing ${pc(o["ליסינג"] || 0, t)} company ${pc(o["חברה"] || 0, t)} hire ${pc(o["השכרה"] || 0, t)} dealer ${pc(o["סוחר"] || 0, t)}`); }
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/owners.json", JSON.stringify(out));
