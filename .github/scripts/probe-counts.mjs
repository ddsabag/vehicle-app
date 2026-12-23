// Read-only probe (data thread, 23.12.2026, not for main): what the ministry's register of car counts per model code holds, and whether it tells a private
// model from a commercial one that carries the same code. Model-level public data only, no plates.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(p, tries = 5) { for (let i = 0; i < tries; i++) { try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) { await sleep(1200); return j.result; } } catch {} await sleep(3000 * (i + 1)); } throw new Error("failed " + JSON.stringify(p).slice(0, 150)); }
const out = []; const say = s => { console.log(s); out.push(s); };
const head = await call({resource_id: COUNTS, limit: "3"}); say("fields: " + head.fields.map(f => f.id + ":" + f.type).join(", ")); for (const r of head.records) say(JSON.stringify(r));
const all = []; for (let off = 0; ; off += 30000) { const r = await call({resource_id: COUNTS, limit: "30000", offset: String(off), sort: "_id"}); all.push(...r.records); if (r.records.length < 30000) break; }
say("rows " + all.length); const by = new Map(); for (const r of all) { const k = [r.tozeret_cd, r.degem_cd, r.shnat_yitzur].join("|"); (by.get(k) || by.set(k, []).get(k)).push(r); }
const multi = [...by].filter(([, a]) => a.length > 1); say(`keys ${by.size}, with more than one row ${multi.length}`); for (const [k, a] of multi.slice(0, 8)) say(k + ": " + a.map(r => JSON.stringify(r)).join(" // "));
// codes that both a private and a commercial model carry in the same year
const w = []; for (let off = 0; ; off += 30000) { const r = await call({resource_id: WLTP, limit: "30000", offset: String(off), sort: "_id", fields: "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari,tozeret_nm"}); w.push(...r.records); if (r.records.length < 30000) break; }
const t = new Map(); for (const r of w) { const k = [r.tozeret_cd, r.degem_cd, r.shnat_yitzur].join("|"); (t.get(k) || t.set(k, {}).get(k))[String(r.sug_degem).trim()] = `${r.tozeret_nm} ${r.kinuy_mishari}`; }
const both = [...t].filter(([, o]) => Object.keys(o).length > 1), sum = k => (by.get(k) || []).reduce((n, r) => n + (Number(r.mispar_rechavim_pailim) || 0), 0);
say(`catalogue keys ${t.size}, both types in one year ${both.length}, cars under them ${both.reduce((n, [k]) => n + sum(k), 0)}`);
both.sort((a, b) => sum(b[0]) - sum(a[0]));
for (const [k, o] of [...both.slice(0, 14), ...both.filter((x, i) => i > 14 && i % 60 === 0).slice(0, 12)]) {
  const [cd, dg, y] = k.split("|"), n = {}; for (const ty of ["P", "M"]) { try { n[ty] = (await call({resource_id: ACTIVE, limit: "1", include_total: "true", fields: "sug_degem", filters: JSON.stringify({tozeret_cd: Number(cd), degem_cd: Number(dg), shnat_yitzur: Number(y), sug_degem: ty})})).total; } catch (e) { n[ty] = "?"; } }
  say(`${k} P ${o.P} / M ${o.M}: counts register ${(by.get(k) || []).map(r => `${r.kinuy_mishari || r.degem_nm || ""}=${r.mispar_rechavim_pailim}`).join(" + ") || "-"} | active register P ${n.P}, M ${n.M}`);
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/report.md", out.join("\n") + "\n");
