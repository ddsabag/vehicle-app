// round2-years.mjs: in how many cars on the road the model year of the register (shnat_yitzur) is the year the car went on the road (moed_aliya_lakvish), from every row of the active
// register (private and commercial up to 3.5 t) that holds both. Only counts are printed
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", REG = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const call = async p => { for (let i = 0; i < 7; i++) { try { const r = await fetch(API + "?" + new URLSearchParams({resource_id: REG, ...p}), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer"); };
const by = {}, mon = {}; let n = 0, none = 0;
for (let y = 2009; y <= 2026; y++) {
  for (let off = 0; ; off += 32000) {
    const r = await call({filters: JSON.stringify({shnat_yitzur: y}), fields: "moed_aliya_lakvish,sug_degem", sort: "_id", limit: "32000", offset: String(off)});
    for (const x of r.records) { n++; const m = String(x.moed_aliya_lakvish || "").match(/^(\d{4})-?(\d{1,2})/); if (!m) { none++; continue; }
      const d = Number(m[1]) - y, k = (x.sug_degem || "-") + " " + (d < -1 ? "2+ before" : d > 2 ? "3+ after" : d); (by[y] ||= {})[k] = (by[y][k] || 0) + 1; if (d === 1 || d === -1) { const q = (d === 1 ? "after " : "before ") + Number(m[2]); mon[q] = (mon[q] || 0) + 1; } }
    if (r.records.length < 32000) break;
  }
  const t = Object.values(by[y] || {}).reduce((a, b) => a + b, 0); console.log(`SCRIPT model year ${y}: ${t} with a month; ` + Object.entries(by[y] || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v} (${(v / t * 100).toFixed(2)}%)`).join(", "));
}
console.log(`SCRIPT rows ${n}, without a month ${none}`); console.log("SCRIPT months of the cars one year away: " + Object.entries(mon).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(", "));
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/years.json", JSON.stringify({by, mon, n, none}));
