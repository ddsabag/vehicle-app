// round2-puretech.mjs: which engine codes the 1.0 and 1.2 petrol and the 1.5 diesel cars of Peugeot, Citroen, DS and Opel carry in the active register, with the power and the drive the catalogue gives them. Counts only: no plate is asked for
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", T0 = Date.now(), log = m => console.log(`SCRIPT [${Math.round((Date.now() - T0) / 1000)}s] ${m}`); let calls = 0;
async function call(id, p) { for (let i = 1; i <= 8; i++) { calls++; try { const j = await (await fetch(API + "?" + new URLSearchParams({resource_id: id, ...p}), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, i * 6000)); } throw Error("no answer: " + JSON.stringify(p)); }
const ACT = "053cea08-09bc-40ec-8f7a-156f0677aff3", CAT = "142afde2-6228-49f9-8a29-9b6c3a0cbe40";
const CODES = [33, 57, 76, 103, 138, 237, 279, 310, 335, 403, 492, 496, 504, 516, 568, 739, 743, 811, 817, 822, 858, 862, 968, 1029, 1049, 1365, 1384, 1427, 1614, 1660, 1686];
const cat = new Map(), E = {}, add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; }; let cars = 0, unknown = 0; const B = {}, BM = {}, BX = {};
for (const c of CODES) { for (let o = 0; ; o += 32000) { const r = (await call(CAT, {limit: "32000", offset: String(o), filters: JSON.stringify({tozeret_cd: c}), fields: "tozeret_cd,degem_cd,shnat_yitzur,nefah_manoa,koah_sus,delek_nm,technologiat_hanaa_nm"})).records; for (const x of r) cat.set(`${x.tozeret_cd}|${x.degem_cd}|${x.shnat_yitzur}`, x); if (r.length < 32000) break; } }
log(`${cat.size} rows of the catalogue, ${calls} questions`);
for (const c of CODES) for (let o = 0; ; o += 32000) {
  const r = (await call(ACT, {limit: "32000", offset: String(o), sort: "_id", filters: JSON.stringify({tozeret_cd: c}), fields: "tozeret_cd,degem_cd,shnat_yitzur,degem_manoa,sug_delek_nm,kinuy_mishari"})).records;
  for (const x of r) { cars++; const w = cat.get(`${x.tozeret_cd}|${x.degem_cd}|${x.shnat_yitzur}`), cc = w ? Number(w.nefah_manoa) : 0; if (!w) unknown++;
    const code = String(x.degem_manoa || "?").trim(), want = [998, 999, 1199, 1498, 1499].includes(cc) || /^(HN|HM|YH|ZM|EB|DV5)/.test(code); if (!want) continue;
    if (cc === 1199 && w) { const okCode = /^HN0[1-7]$/.test(code), hp = Number(w.koah_sus), okHp = [110, 130, 131].includes(hp), y = Number(x.shnat_yitzur), per = y <= 2016 ? "to 2016" : y <= 2025 ? "2017-2025" : "2026"; if (okCode || /^HN/.test(code)) { add(B, `${okCode ? "code of the list" : /^HN09$/.test(code) ? "HN09" : "HN written another way"}, ${okHp ? "110/130" : "another power"}, ${per}`); if (okCode && okHp && per === "2017-2025") add(BM, x.kinuy_mishari); if (okCode && !okHp) add(BX, `${hp} ${x.kinuy_mishari} ${per}`); } }
    const e = E[`${cc || "no row"} ${String(x.sug_delek_nm || "?").trim()} ${code}`] ||= {n: 0, hp: {}, y: {}, t: {}, m: {}}; e.n++; add(e.hp, w ? w.koah_sus : "?"); add(e.y, x.shnat_yitzur); add(e.t, w ? w.technologiat_hanaa_nm : "?"); add(e.m, x.kinuy_mishari); }
  if (r.length < 32000) break; }
const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ");
log(`${cars} private and commercial cars of the four makes on the road, ${unknown} without a row in the catalogue, ${calls} questions`);
for (const [k, e] of Object.entries(E).filter(([, e]) => e.n >= 5).sort((a, b) => b[1].n - a[1].n)) log(`${k}: ${e.n} | hp ${top(e.hp, 5)} | ${Object.keys(e.y).sort()[0]}-${Object.keys(e.y).sort().pop()}, 2017-2025 ${Object.entries(e.y).reduce((s, [y, n]) => s + (y >= 2017 && y <= 2025 ? n : 0), 0)} | ${top(e.t, 3)} | ${top(e.m, 6)}`);
for (const [k, n] of Object.entries(B).sort()) log(`LIST ${k}: ${n}`);
log(`LIST models, code and power of the list, 2017-2025: ${top(BM, 14)}`); log(`LIST code of the list with another power: ${top(BX, 14)}`);
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/puretech.json", JSON.stringify(E));
