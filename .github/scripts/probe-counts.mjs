// Read-only probe (data thread, 23.12.2026, not for main): the ministry's count of cars for every model code and year that a private and a commercial
// model share, by type. Model-level public data only, no plates.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(p, tries = 5) { for (let i = 0; i < tries; i++) { try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) { await sleep(1200); return j.result; } } catch {} await sleep(3000 * (i + 1)); } throw new Error("failed " + JSON.stringify(p).slice(0, 150)); }
const by = new Map(); let n = 0; for (let off = 0; ; off += 30000) { const r = await call({resource_id: COUNTS, limit: "30000", offset: String(off), sort: "_id", fields: "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim,mispar_rechavim_le_pailim"});
  for (const x of r.records) { n++; const k = [x.tozeret_cd, x.degem_cd, x.shnat_yitzur].join("|"); (by.get(k) || by.set(k, []).get(k)).push([String(x.sug_degem).trim(), Number(x.mispar_rechavim_pailim) || 0, Number(x.mispar_rechavim_le_pailim) || 0]); } if (r.records.length < 30000) break; }
const both = Object.fromEntries([...by].filter(([, a]) => a.length > 1)); console.log("rows", n, "keys", by.size, "shared by two types", Object.keys(both).length, "same type twice", Object.values(both).filter(a => new Set(a.map(x => x[0])).size < a.length).length);
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/both.json", JSON.stringify(both));
