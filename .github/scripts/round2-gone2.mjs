// The pages whose count of cars off the road is over 1% away from the count by the maker's name (round2-gone.mjs): which maker's codes and names hold the
// model's cars in each register, and which of them the page counts. No plates are read.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", REG = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c", "on the road": "053cea08-09bc-40ec-8f7a-156f0677aff3"};
const pages = JSON.parse(fs.readFileSync(".github/scripts/round2-gone2.json", "utf8"));
const get = async (id, filters) => { const all = []; for (let off = 0; ; off += 32000) {
  const u = `${API}?resource_id=${id}&limit=32000&offset=${off}&fields=tozeret_cd,tozeret_nm,shnat_yitzur&sort=_id&filters=${encodeURIComponent(JSON.stringify(filters))}`; let j = null;
  for (let i = 0; i < 4 && !j; i++) { try { const r = await fetch(u, {headers: {"user-agent": "datagov-external-client"}, signal: AbortSignal.timeout(60000)}); if (r.ok) j = await r.json(); } catch {} if (!j) await new Promise(r => setTimeout(r, 2000 * (i + 1))); }
  if (!j || !j.success) throw new Error("no answer " + id); all.push(...j.result.records); if (j.result.records.length < 32000) return all; } };
await Promise.all(pages.map(async p => {
  const out = [];
  for (const [reg, id] of Object.entries(REG)) {
    const t = new Map();
    for (const n of p.names) for (const r of await get(id, {kinuy_mishari: n})) { const cd = String(Number(String(r.tozeret_cd).trim()) || r.tozeret_cd), k = `${cd} ${String(r.tozeret_nm).trim()}`, y = Number(r.shnat_yitzur); const e = t.get(k) || {n: 0, inY: 0, lo: 9999, hi: 0, cd}; e.n++; if (y >= p.lo && y <= p.hi) e.inY++; e.lo = Math.min(e.lo, y); e.hi = Math.max(e.hi, y); t.set(k, e); }
    out.push(`  ${reg}: ` + [...t].sort((a, b) => b[1].n - a[1].n).slice(0, 14).map(([k, e]) => `${k}${p.cds.includes(Number(e.cd)) ? " [counted]" : ""} ${e.n} cars, ${e.inY} in the page's years (${e.lo}-${e.hi})`).join("; "));
  }
  console.log(`P ${p.slug} years ${p.lo}-${p.hi} codes ${p.cds.join(",")} off ${p.off}\n` + out.join("\n"));
}));
