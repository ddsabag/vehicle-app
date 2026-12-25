// Which cancellation codes the public vehicles' register writes, and which of them stand in a register of vehicles off the road for good, with the same date
// (data thread, 25.12.2026, a probe for the audit; never for main). Counts only: no plate is printed or kept.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const PUB = "cf29862d-ca25-4691-84f6-1be60dcb4a1e", OFF = {cancel: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", cancel2010: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", cancel2000: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"}, ON = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 60)); }
const S = v => String(v ?? "").replace(/\s+/g, " ").trim(), P = v => S(v).replace(/^0+/, ""), day = v => { const t = S(v), a = t.match(/^(\d{4})-(\d{2})-(\d{2})/), b = t.match(/^(\d{2})[\/.-](\d{2})[\/.-](\d{4})/); return a ? `${a[1]}-${a[2]}-${a[3]}` : b ? `${b[3]}-${b[2]}-${b[1]}` : t; };
const by = {}, rows = []; let n = 0;
for (let off = 0; ; off += PAGE) { const r = await call({resource_id: PUB, limit: String(PAGE), offset: String(off), sort: "_id", fields: "mispar_rechev,bitul_cd,bitul_nm,bitul_dt"});
  for (const x of r.records) { n++; const k = `${S(x.bitul_cd)}|${S(x.bitul_nm)}`; by[k] = (by[k] || 0) + 1; if (S(x.bitul_cd) !== "0" && !/לא מבוטל/.test(S(x.bitul_nm)) && (S(x.bitul_cd) || S(x.bitul_nm))) rows.push({p: P(x.mispar_rechev), k, d: day(x.bitul_dt)}); }
  if (r.records.length < PAGE) break; }
log(`${n} rows of the public register, ${rows.length} with a code, ${calls} requests`);
const at = {}; for (const [name, id] of Object.entries({...OFF, ...ON})) { const m = at[name] = new Map(), dt = OFF[name] ? ",bitul_dt" : "";
  for (let i = 0; i < rows.length; i += 200) { const list = rows.slice(i, i + 200).map(r => Number(r.p)); const r = await call({resource_id: id, limit: "1000", filters: JSON.stringify({mispar_rechev: list}), fields: "mispar_rechev" + dt}); for (const x of r.records) m.set(P(x.mispar_rechev), day(x.bitul_dt)); }
  log(`${name}: ${m.size} of them stand here, ${calls} requests`); }
const T = {}; for (const r of rows) { const o = T[r.k] ||= {rows: 0}, add = c => { o[c] = (o[c] || 0) + 1; }; o.rows++; const off = Object.keys(OFF).filter(k => at[k].has(r.p));
  add(off.length ? (off.some(k => at[k].get(r.p) === r.d) ? "off the road for good, same date" : "off the road for good, another date") : "in no register of vehicles off the road for good"); for (const k of Object.keys(ON)) if (at[k].has(r.p)) add("also in " + k);
  const y = r.d.slice(0, 7); if (/^[0-9]{4}-/.test(y)) { o.first = !o.first || y < o.first ? y : o.first; o.newest = !o.newest || y > o.newest ? y : o.newest; } }
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/public-codes.json", JSON.stringify({rows: n, by, table: T}, null, 1)); console.log(JSON.stringify({rows: n, by, table: T}, null, 1));
