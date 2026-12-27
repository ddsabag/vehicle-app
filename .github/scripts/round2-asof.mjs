// Side branch only. Round 2, 25.12.2026: the cars on the road and off the road for good, per maker's code, model name and year, as they stood on the day of each
// article about them (6.10 and 6.11.2026) and today, from the date of cancellation and the date a car went on the road. The two articles counted without the
// cars struck off before 2016 (their registers write the maker's code as "0413"), so their lists are counted again for their own dates.
// Also the whole country by year: the average the articles and the model pages compare with is made of the models in modelstats.json only.
// Writes out/asof.json: counts of models, no plates.
import fs from "node:fs";
import {isCar} from "./model-versions.mjs";   // 27.12.2026: private and commercial cars alone, as in the register of those on the road
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"], DAYS = [20261006, 20261106];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const cdOf = x => String(Number(String(x ?? "").trim()) || ""), up = v => String(v ?? "").trim().toUpperCase();
// 2016-05-31T00:00:00, 2016-05, 2016-5 or 31/05/2016 => 20160531 (a month alone: its first day); 0: not a date
const day = v => { const s = String(v ?? "").trim(); let m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(s); if (m) return m[1] * 10000 + m[2] * 100 + Number(m[3] || 1); m = /^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(s); return m ? m[3] * 10000 + m[2] * 100 + Number(m[1]) : 0; };
const C = new Map(), nat = {}, forms = {}, note = (k, v) => { const f = String(v ?? "").replace(/\d/g, "9"); (forms[k] ||= {})[f] = (forms[k][f] || 0) + 1; };
// [on the road, off] today, on 6.10 and on 6.11
const put = (r, v) => { const y = Number(r.shnat_yitzur), m = up(r.kinuy_mishari), cd = cdOf(r.tozeret_cd); if (!y) return; const t = nat[y] ||= [0, 0, 0, 0, 0, 0]; v.forEach((n, i) => t[i] += n); if (!m || !cd) return;
  const k = cd + "|" + m; let c = C.get(k); if (!c) C.set(k, c = {name: "", y: {}, n: 0}); if (!c.name && r.tozeret_nm) c.name = String(r.tozeret_nm).trim(); const e = c.y[y] ||= [0, 0, 0, 0, 0, 0]; v.forEach((n, i) => e[i] += n); c.n++; };
const F = "tozeret_cd,tozeret_nm,kinuy_mishari,shnat_yitzur"; let late = [0, 0], young = [0, 0], other = 0;
console.log("on the road:", await all(ACTIVE, F + ",moed_aliya_lakvish", r => { note("road", r.moed_aliya_lakvish); const d = day(r.moed_aliya_lakvish), on = DAYS.map(D => d < D ? 1 : 0); on.forEach((x, i) => { if (!x) young[i]++; }); put(r, [1, 0, on[0], 0, on[1], 0]); }), sec());
for (const id of GONE) console.log("off the road:", await all(id, F + ",moed_aliya_lakvish,bitul_dt,sug_rechev_cd,mishkal_kolel", r => { if (!isCar(r.sug_rechev_cd, r.mishkal_kolel)) { other++; return; } note("gone", r.bitul_dt); note("gone, road", r.moed_aliya_lakvish); const b = day(r.bitul_dt), d = day(r.moed_aliya_lakvish), v = [0, 1]; DAYS.forEach((D, i) => { const off = b < D; if (!off) late[i]++; v.push(!off && d < D ? 1 : 0, off ? 1 : 0); }); put(r, v); }), sec());
console.log("taxis, trucks, buses, motorcycles left out:", other);
console.log("forms of the dates", JSON.stringify(forms)); console.log("not yet on the road on the two days", young.join(", "), "struck off after them", late.join(", "));
const m = Object.fromEntries([...C].filter(([, c]) => c.n >= 50).map(([k, c]) => [k, {name: c.name, y: c.y}]));
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/asof.json", JSON.stringify({days: ["today", ...DAYS], nat, m}));
console.log(Object.keys(m).length, "names of 50 cars or more of", C.size, sec());
