// Side branch only. Round 2, 27.12.2026: which vehicles stand in the registers of cars struck off, by kind and model year, against the cars on the road.
// The off-road page says how many PRIVATE cars of each model year are off the road; it counts them through the names of the models that have 500 cars on the road.
// Here every row counts by its kind, whatever its name. Also: which recalls of BMW and Ford the table of the recall page leaves out. Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = {new: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", oldA: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", oldB: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"}, LIST = "2c33523f-87aa-44ec-a736-edbb0a82975e";
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), cd0 = x => String(Number(String(x ?? "").trim()) || "");
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
// the names of the pages' own yardstick: every name of modelstats.json (the branch's file, copied beside this script)
const kept = new Set(JSON.parse(fs.readFileSync(new URL("round2-kept.json", import.meta.url), "utf8")));
const kinds = new Map(), byKind = new Map(), keptOff = new Map(), lostNames = new Map();
await Promise.all(Object.entries(GONE).map(async ([reg, id]) => {
  const n = await all(id, "tozeret_cd,sug_rechev_cd,sug_rechev_nm,kinuy_mishari,shnat_yitzur", r => {
    const k = String(r.sug_rechev_cd ?? "").trim() + " " + String(r.sug_rechev_nm ?? "").trim(), y = Number(r.shnat_yitzur); add(kinds, reg + " | " + k); if (!(y >= 1996)) return; add(byKind, k + "|" + y);
    const nm = cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari); if (kept.has(nm)) add(keptOff, k + "|" + y); else add(lostNames, k + "|" + nm);
  }); console.log(`SCRIPT ${reg} ${n} rows`, sec());
}));
for (const [k, n] of [...kinds].sort((a, b) => b[1] - a[1])) console.log(`SCRIPT K ${k}: ${n}`);
const act = new Map(); console.log("SCRIPT active", await all(ACTIVE, "tozeret_cd,sug_degem,kinuy_mishari,shnat_yitzur", r => { const y = Number(r.shnat_yitzur); if (!(y >= 1996)) return; const k = kept.has(cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari)) ? "kept" : "lost"; add(act, up(r.sug_degem) + "|" + y); add(act, k + up(r.sug_degem) + "|" + y); }), sec());
const K = [...new Set([...byKind.keys()].map(k => k.slice(0, k.lastIndexOf("|"))))];
for (let y = 2026; y >= 1996; y--) console.log(`SCRIPT Y ${y} on P ${act.get("P|" + y) || 0} M ${act.get("M|" + y) || 0} kept P ${act.get("keptP|" + y) || 0} M ${act.get("keptM|" + y) || 0} off ` + K.map(k => [k, byKind.get(k + "|" + y) || 0, keptOff.get(k + "|" + y) || 0]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).map(([k, n, q]) => `${k}: ${n} (kept ${q})`).join("; "));
for (const [k, n] of [...lostNames].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`SCRIPT L ${k} ${n}`);
const rc = new Map(); await all(LIST, "TOZAR_CD,TOZAR_TEUR,DEGEM,RECALL_ID,SHNAT_RECALL,SUG_RECALL", r => { const m = up(r.TOZAR_TEUR); if ((m !== "BMW" && m !== "FORD") || !/^202[56]$/.test(String(r.SHNAT_RECALL).trim())) return; const k = [m, r.TOZAR_CD, r.SHNAT_RECALL].join(" "); if (!rc.has(k)) rc.set(k, new Map()); rc.get(k).set(r.RECALL_ID, up(r.DEGEM)); });
for (const [k, m] of [...rc].sort()) console.log(`SCRIPT B ${k}: ${m.size} numbers; ${[...m].slice(0, 90).map(([i, d]) => i + " " + d).join(", ")}`);
console.log("SCRIPT done", sec());
