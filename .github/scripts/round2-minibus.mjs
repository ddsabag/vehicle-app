// Side branch only. Round 2, 27.12.2026: two doubts about which struck-off vehicles belong beside the register of private and commercial cars on the road.
// 1. kind 640, a private minibus: is it a car of that register (its type numbers stand there), or of the register of public vehicles?
// 2. trucks: the active register ends at 3,500 kg. How many struck-off vehicles with a name that the model pages count are heavier than that? Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = {new: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", oldA: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", oldB: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const PUBLIC = "cf29862d-ca25-4691-84f6-1be60dcb4a1e", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), cd0 = x => String(Number(String(x ?? "").trim()) || "");
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const here = f => new URL("./round2-tree/" + f, import.meta.url), pages = JSON.parse(fs.readFileSync(here("model-names.json"), "utf8")).pages, kept = new Set(Object.keys(JSON.parse(fs.readFileSync(here("modelstats.json"), "utf8")).m));
const own = new Map(); for (const p of pages) for (const c of p.cds) for (const n of p.names) own.set(cd0(c) + "|" + up(n), p.slug);
const typeKind = new Map(), heavy = new Map(), com = new Map(), kinds2 = new Map(); let weightCol = "";
for (const [reg, id] of Object.entries(GONE)) {
  const cols = (await call({resource_id: id, limit: "0"})).fields.map(x => x.id); console.log(`SCRIPT ${reg} columns ${cols.join(" ")}`);
  const w = cols.find(c => /mishkal/i.test(c)) || ""; weightCol = w;
  const n = await all(id, ["tozeret_cd", "kinuy_mishari", "degem_nm", "shnat_yitzur", "sug_rechev_cd", w].filter(Boolean).join(","), r => {
    const k = cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari), s = Number(r.sug_rechev_cd) || 0, t = cd0(r.tozeret_cd) + "|" + up(r.degem_nm);
    if (up(r.degem_nm)) add(typeKind, t + "|" + (s === 640 ? 640 : s >= 600 && s < 700 ? "bus" : s >= 120 && s < 130 || s === 150 ? "taxi" : "car"));
    if (!kept.has(k)) return; if (s >= 200 && s < 400) { add(com, k); if (w && Number(r[w]) > 3500) { add(heavy, k); add(kinds2, s); } }
  }); console.log(`SCRIPT ${reg} ${n} rows, weight column ${w || "none"} ${sec()}`);
}
const s = m => [...m.values()].reduce((a, b) => a + b, 0);
console.log(`SCRIPT commercial with a kept name ${s(com)}, over 3,500 kg ${s(heavy)}`);
for (const [k, n] of [...heavy].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`SCRIPT H ${k} heavy ${n} of ${com.get(k)}${own.has(k) ? " page " + own.get(k) : ""}`);
console.log("SCRIPT heavy kinds " + [...kinds2].sort((a, b) => b[1] - a[1]).map(x => x.join(":")).join(" "));
// the kind of a type number, by its struck-off vehicles
const kindOf = new Map(); for (const [k, n] of typeKind) { const i = k.lastIndexOf("|"), t = k.slice(0, i), q = k.slice(i + 1), o = kindOf.get(t) || {}; o[q] = n; kindOf.set(t, o); }
const seen = new Map(), names = new Map();
const nA = await all(ACTIVE, "tozeret_cd,degem_nm,kinuy_mishari,sug_degem", r => { const o = kindOf.get(cd0(r.tozeret_cd) + "|" + up(r.degem_nm)); if (!o || !o[640]) return; const q = Object.entries(o).sort((a, b) => b[1] - a[1])[0][0]; add(seen, `types mostly ${q}, ${r.sug_degem}`); if (q === "640") add(names, up(r.kinuy_mishari)); });
console.log(`SCRIPT active ${nA} ${sec()}`); for (const [k, n] of [...seen].sort((a, b) => b[1] - a[1])) console.log(`SCRIPT A ${k}: ${n}`);
console.log("SCRIPT A names of types mostly 640: " + [...names].sort((a, b) => b[1] - a[1]).slice(0, 25).map(x => x.join(" ")).join("; "));
const pub = new Map(), pk = new Map(); await all(PUBLIC, "tozeret_cd,degem_nm,sug_rechev_cd", r => { add(pk, Number(r.sug_rechev_cd)); const o = kindOf.get(cd0(r.tozeret_cd) + "|" + up(r.degem_nm)); if (o && o[640]) add(pub, Object.entries(o).sort((a, b) => b[1] - a[1])[0][0] + " -> " + r.sug_rechev_cd); });
console.log("SCRIPT public kinds " + [...pk].sort((a, b) => b[1] - a[1]).map(x => x.join(":")).join(" ")); for (const [k, n] of [...pub].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`SCRIPT P ${k}: ${n}`);
console.log("SCRIPT done", sec());
