// A probe, never for main (data thread, 25.12.2026): how the registers write a text value, before anything trims it. Register values with their counts only, no car.
import fs from "node:fs";
const html = fs.readFileSync("index.html", "utf8"), block = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SETS = [...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"/g)].map(m => ({key: m[1], id: m[2]}));
const ask = async p => { for (let i = 0; i < 6; i++) { try { const r = await fetch("https://data.gov.il/api/3/action/datastore_search?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); } return null; };
const hex = s => [...s].map(c => /[א-ת0-9A-Za-z .,"'\-/()]/.test(c) ? c : `<U+${c.codePointAt(0).toString(16)}>`).join("");
for (const s of SETS) {
  const head = await ask({resource_id: s.id, limit: "1"}); if (!head) { console.log(`${s.key}: no answer`); continue; }
  const cols = head.fields.filter(f => f.type === "text" && !/mispar_rechev|shilda|misgeret|manoa$|_dt$|degem_nm|kinuy|ramat_gimur|zmig|TEUR|OFEN/i.test(f.id)).map(f => f.id), out = [];
  for (const c of cols) { const r = await ask({resource_id: s.id, fields: c, distinct: "true", limit: "2000"}); if (!r) { out.push(`${c}: no answer`); continue; }
    const vals = r.records.map(x => x[c]).filter(v => typeof v === "string"), odd = vals.filter(v => v !== v.trim() || /[^\x20-\x7eא-ת׳״₪–]/.test(v)), unk = vals.filter(v => /ידוע/.test(v));
    if (odd.length || unk.length) out.push(`${c}: ${vals.length} values${odd.length ? `; odd ${odd.length}, such as ${odd.slice(0, 6).map(v => JSON.stringify(hex(v))).join(" ")}` : ""}${unk.length ? `; unknown: ${unk.map(v => JSON.stringify(hex(v))).join(" ")}` : ""}`); }
  console.log(`\n== ${s.key}, ${head.total} rows, ${cols.length} columns looked at`); out.forEach(l => console.log("  " + l));
}
// the two kinds of cars the audit saw
for (const [key, f] of [["cancel2010", {tozeret_nm: "וי.טי.בי", shnat_yitzur: 1974}], ["cancel2000", {tozeret_nm: "איווקו איטליה", shnat_yitzur: 1996}]]) { const s = SETS.find(x => x.key === key), r = await ask({resource_id: s.id, filters: JSON.stringify(f), limit: "3000"}), n = {};
  for (const x of (r || {records: []}).records) { const v = JSON.stringify(x.tzeva_rechev === null || x.tzeva_rechev === undefined ? x.tzeva_rechev ?? null : hex(String(x.tzeva_rechev))); n[v] = (n[v] || 0) + 1; } console.log(`\n${key} ${JSON.stringify(f)}: ${JSON.stringify(n)}`); }
