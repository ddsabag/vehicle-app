// How the registers write a maker's name (data thread, 25.12.2026, a probe for the audit; never for main). Counts only: no plate is asked for, printed or kept.
//   every maker name of the registers that hold cars off the road, two-wheelers and heavy vehicles, with how many rows have it, its code and its country
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {inactive2: "6f6acd03-f351-4a8f-8ecf-df792f4f573a", moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", inactive: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", cancel: "851ecab1-0622-4dbe-a6c7-f950cf82abf9",
  cancel2010: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", cancel2000: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c", import: "03adc637-b6fe-402b-9937-7c3d3afc9140"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 100)); }
const S = v => String(v ?? "").replace(/\s+/g, " ").trim(), out = {};
for (const [k, id] of Object.entries(ID)) {
  const head = await call({resource_id: id, limit: "1"}), cols = head.fields.map(f => f.id), has = c => cols.includes(c), want = ["tozeret_cd", "tozeret_nm", "tozeret_eretz_nm", "shnat_yitzur", "tkina_EU", "sug_degem"].filter(has);
  const names = {}; let n = 0, len = {};
  for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields: want.join(",")});
    for (const x of r.records) { n++; const nm = S(x.tozeret_nm), o = names[nm] = names[nm] || {n: 0, y96: 0, p: 0, cd: {}, er: {}}; o.n++; if (Number(x.shnat_yitzur) >= 1996) o.y96++; if (/^M1/.test(S(x.tkina_EU)) || S(x.sug_degem) === "P") o.p++; const c = S(x.tozeret_cd), e = S(x.tozeret_eretz_nm); o.cd[c] = (o.cd[c] || 0) + 1; if (e) o.er[e] = (o.er[e] || 0) + 1; len[nm.length] = (len[nm.length] || 0) + 1; }
    if (r.records.length < PAGE) break; }
  const top = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 3));
  out[k] = {rows: n, total: head.total, cols, len, names: Object.fromEntries(Object.entries(names).filter(([, o]) => o.n >= 20).sort((a, b) => b[1].n - a[1].n).slice(0, 700).map(([m, o]) => [m, {...o, cd: top(o.cd), er: top(o.er)}])), rare: Object.values(names).filter(o => o.n < 20).length};
  log(`${k}: ${n} rows, ${Object.keys(names).length} names, ${calls} requests`);
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/names.json", JSON.stringify(out, null, 1)); fs.writeFileSync("out/report.txt", "register-names-2512\n" + Object.entries(out).map(([k, o]) => `${k}: ${o.rows} rows, name lengths ${JSON.stringify(o.len)}`).join("\n") + "\n");
console.log(fs.readFileSync("out/report.txt", "utf8"));
