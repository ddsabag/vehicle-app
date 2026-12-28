// round2-openrecalls.mjs: how many cars that are on the road today have an open recall, in which system, how old it is and how it is repaired. Counts only: plates stay in memory, none is printed or kept
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`SCRIPT [${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {byPlate: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", byModel: "2c33523f-87aa-44ec-a736-edbb0a82975e", active: "053cea08-09bc-40ec-8f7a-156f0677aff3", moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", pub: "cf29862d-ca25-4691-84f6-1be60dcb4a1e",
  lapsed: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", lapsed2: "6f6acd03-f351-4a8f-8ecf-df792f4f573a", gone: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", gone2: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", gone3: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const hits = []; let calls = 0;
async function call(p, tries = 8) { for (let i = 0; i < tries; i++) { calls++; for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < 50) break; await new Promise(r => setTimeout(r, 250)); } hits.push(Date.now());
    try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
async function scan(name, fields, f) { const id = ID[name], total = (await call({resource_id: id, limit: "0"})).total; let next = 0, n = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < total) { const off = next; next += PAGE; const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length; } }));
  if (n < total * .999) throw new Error(`${name}: only ${n} of ${total}`); return n; }
const S = v => String(v ?? "").trim(), add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; }, top = (o, n = 40) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}: ${v}`).join(", "), out = {when: new Date().toISOString().slice(0, 10)};
const day = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(S(s)) || /^(\d{4})(\d\d)(\d\d)/.exec(S(s)); if (m) return Date.UTC(+m[1], m[2] - 1, +m[3]); const d = /^(\d\d)[/.](\d\d)[/.](\d{4})/.exec(S(s)); return d ? Date.UTC(+d[3], d[2] - 1, +d[1]) : null; };
const fix = new Map(); await scan("byModel", "RECALL_ID,OFEN_TIKUN,SHNAT_RECALL", r => fix.set(S(r.RECALL_ID), S(r.OFEN_TIKUN)));
const by = new Map(); let rows = 0, form = {}; await scan("byPlate", "MISPAR_RECHEV,RECALL_ID,SUG_RECALL,SUG_TAKALA,TAARICH_PTICHA", r => { rows++; const p = Number(r.MISPAR_RECHEV); add(form, S(r.TAARICH_PTICHA).replace(/\d/g, "9")); (by.get(p) || by.set(p, []).get(p)).push([S(r.SUG_RECALL), S(r.SUG_TAKALA), fix.get(S(r.RECALL_ID)) || "not in the list by model", day(r.TAARICH_PTICHA), S(r.RECALL_ID)]); });
log(`open recalls by plate: ${rows} rows, ${by.size} vehicles; recalls by model ${fix.size}; form of the date ${top(form, 4)}`); out.rows = rows; out.vehicles = by.size;
const today = Date.now(), Y = 365.25 * 864e5;
for (const name of ["active", "moto", "heavy", "pub", "lapsed", "lapsed2", "gone", "gone2", "gone3"]) {
  const o = out[name] = {total: 0, cars: 0, recalls: 0, two: 0, sys: {}, sysCars: {}, kind: {}, fix: {}, age: {}, year: {}, fuel: {}, exp: [0, 0, 0, 0], ages: []}, full = name === "active" || name === "moto", tok = name === "active";
  const fields = tok ? "mispar_rechev,shnat_yitzur,sug_delek_nm,tokef_dt,sug_degem" : full ? "mispar_rechev,shnat_yitzur,sug_delek_nm" : "mispar_rechev";
  await scan(name, fields, r => { o.total++; const l = by.get(Number(r.mispar_rechev)), y = Number(r.shnat_yitzur), t = tok ? day(r.tokef_dt) : null, old = t !== null && t < today - 864e5; if (tok) o.exp[(l ? 2 : 0) + (old ? 1 : 0)]++; if (tok) add(o.year, `${y} all`);
    if (!l) return; o.cars++; o.recalls += l.length; if (l.length > 1) o.two++; if (full) { add(o.year, `${y}`); add(o.fuel, S(r.sug_delek_nm) || "-"); }
    for (const s of new Set(l.map(x => x[1]))) add(o.sysCars, s); for (const [k, s, f, d] of l) { add(o.sys, s); add(o.kind, k); add(o.fix, f); if (d) o.ages.push((today - d) / Y); } });
  o.ages.sort((a, b) => a - b); const q = p => o.ages.length ? +o.ages[Math.floor(p * (o.ages.length - 1))].toFixed(1) : null; o.age = {min: q(0), p10: q(.1), p25: q(.25), median: q(.5), p75: q(.75), p90: q(.9), max: q(1)}; delete o.ages;
  log(`${name}: ${o.total} vehicles, ${o.cars} with an open recall, ${o.recalls} recalls, ${o.two} with two or more; ${calls} questions`);
  if (o.cars) { log(`${name} systems (recalls): ${top(o.sys)}`); log(`${name} systems (vehicles): ${top(o.sysCars)}`); log(`${name} kind: ${top(o.kind)}`); log(`${name} repair: ${top(o.fix)}`); log(`${name} years since it opened: ${JSON.stringify(o.age)}`); }
  if (full) { log(`${name} fuel: ${top(o.fuel)}`); log(`${name} model years with one: ${Object.entries(o.year).filter(([k]) => !/all/.test(k)).sort().map(([k, v]) => `${k} ${v}${o.year[k + " all"] ? "/" + o.year[k + " all"] : ""}`).join(", ")}`); }
  if (tok) log(`licence past its day: of the cars with an open recall ${o.exp[3]} of ${o.exp[2] + o.exp[3]}, of the others ${o.exp[1]} of ${o.exp[0] + o.exp[1]}`); }
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/openrecalls.json", JSON.stringify(out));
