// Side branch only. Round 2, 25.12.2026: a quarter of the cars struck off in recent model years are in no model's count. Who are they: rows without a model name,
// other kinds of vehicles, or names of fewer than 50 cars? By year, kind and maker, and whether the type number (degem_nm) could give them their name. No plates are read.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const t = v => String(v ?? "").trim(), inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; }, top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join("; ");
const kinds = {}, years = {}, makers = {}, models = {}, names = new Map(), code = {}, own = {}, fuel = {}, typed = {};
for (const [reg, id] of Object.entries(GONE)) {
  const n = await all(id, "tozeret_cd,tozeret_nm,degem_cd,degem_nm,sug_rechev_cd,sug_rechev_nm,shnat_yitzur,kinuy_mishari,baalut,sug_delek_nm,bitul_dt", r => {
    const y = Number(r.shnat_yitzur) || 0, has = t(r.kinuy_mishari) ? "named" : "nameless", kind = t(r.sug_rechev_cd) + " " + t(r.sug_rechev_nm);
    inc(kinds[reg + " " + has] ||= {}, kind); if (y < 1996) return;
    const e = years[y] ||= {named: 0, nameless: 0, codes: 0}; e[has]++; const cd = Number(t(r.tozeret_cd)) || 0, dg = t(r.degem_nm), key = cd + "|" + dg;
    if (has === "named") { if (dg) { const c = names.get(key) || {}; inc(c, t(r.kinuy_mishari).toUpperCase()); names.set(key, c); } }
    else { inc(code, dg ? "with a type number" : "without a type number"); if (y >= 2010) { inc(makers, t(r.tozeret_nm)); inc(own, t(r.baalut) || "-"); inc(fuel, t(r.sug_delek_nm) || "-"); inc(typed, String(t(r.bitul_dt)).slice(0, 4)); } if (dg) (models[y] ||= []).push(key); }
  });
  console.log(reg, n, "rows", sec());
}
for (const [k, o] of Object.entries(kinds)) console.log("KIND", k, ":", top(o, 12));
let found = 0, asked = 0; for (const [y, l] of Object.entries(models)) for (const k of l) { asked++; if (names.has(k)) { found++; years[y].codes++; } }
console.log("nameless, from 1996 on:", JSON.stringify(code), "; the type number has a name on another struck-off car for", found, "of", asked);
for (const y of Object.keys(years).sort()) { const e = years[y]; console.log(`Y ${y} named ${e.named} nameless ${e.nameless} (${(e.nameless / (e.named + e.nameless) * 100).toFixed(1)}%), could be named by the type number ${e.codes}`); }
console.log("nameless from 2010 on, makers:", top(makers, 40)); console.log("owners:", top(own, 10)); console.log("fuel:", top(fuel, 10)); console.log("year struck off:", top(typed, 20));
