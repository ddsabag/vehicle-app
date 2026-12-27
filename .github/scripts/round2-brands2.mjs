// Side branch only. Round 2, 27.12.2026: the makers' pages say how many cars of the maker went off the road. Every row of the three registers of vehicles struck off is read
// again, by the maker's name and the WORDS of the kind, and split: model year from 2000 on or before, and with a model's name or without one. The cars on the road are read
// row by row too, because the server's list of distinct names turned out to leave names out. Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 200)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const src = fs.readFileSync(new URL("round2-brands.mjs", import.meta.url), "utf8"), RX = Function("return " + src.match(/const RX = (\{[\s\S]*?\});/)[1])();
const want = JSON.parse(fs.readFileSync(new URL("round2-brands.json", import.meta.url), "utf8")), of = n => Object.keys(RX).find(k => RX[k].test(n));
const B = Object.fromEntries(Object.keys(RX).map(k => [k, {act: 0, act2000: 0, off: 0, off2000: 0, off2000named: 0, before: 0, beforeNamed: 0, noYear: 0}])), ALL = {act: 0, act2000: 0, off: 0, off2000: 0, off2000named: 0, before: 0, beforeNamed: 0, noYear: 0};
const names = new Map(), Y = {}, yr = y => (Y[y] ||= [0, 0, 0]);   // model year -> on the road, struck off, struck off with a model's name
say("on the road, rows", await all(ACTIVE, "tozeret_nm,shnat_yitzur", r => { const n = String(r.tozeret_nm ?? "").trim(), y = Number(r.shnat_yitzur) || 0, k = of(n); names.set(n, (names.get(n) || 0) + 1); yr(y)[0]++; for (const t of [ALL, B[k]]) if (t) { t.act++; if (y >= 2000) t.act2000++; } }), sec());
const d = (await call({resource_id: ACTIVE, distinct: "true", fields: "tozeret_nm", limit: "32000"})).records.map(x => String(x.tozeret_nm ?? "").trim());
say("names of makers: by the rows", names.size, "by the server's list of distinct names", new Set(d).size, "cars under the names it leaves out", [...names].filter(([n]) => !d.includes(n)).reduce((s, [, c]) => s + c, 0));
const byWords = Function(src.match(/const SMALL = .*/)[0].replace(/\/\/.*$/, "") + "; return byWords")();
for (const [reg, id] of Object.entries(GONE)) say("read", reg, await all(id, "tozeret_nm,sug_rechev_nm,mishkal_kolel,shnat_yitzur,kinuy_mishari", r => {
  const w = String(r.sug_rechev_nm ?? "").trim(); if (!byWords(w, Number(r.mishkal_kolel) || 0)) return;
  const y = Number(r.shnat_yitzur) || 0, named = String(r.kinuy_mishari ?? "").trim() !== "", k = of(String(r.tozeret_nm ?? "").trim());
  yr(y)[1]++; if (named) yr(y)[2]++;
  for (const t of [ALL, B[k]]) if (t) { t.off++; if (!y) t.noYear++; else if (y >= 2000) { t.off2000++; if (named) t.off2000named++; } else { t.before++; if (named) t.beforeNamed++; } }
}), sec());
const line = (k, t) => `${k} road ${t.act} (from 2000 on ${t.act2000}) | off ${t.off}: from 2000 on ${t.off2000} (${t.off2000named} with a model's name), before ${t.before} (${t.beforeNamed} with a name), no year ${t.noYear}`;
say(line("ALL", ALL));
let ok = 0; for (const [k, [, , a]] of Object.entries(want)) { if (Math.abs(B[k].act - a) <= a * .01) ok++; say(line(k, B[k]), "| page road", a); }
say("on the road within 1%:", ok, "of", Object.keys(want).length, sec());
for (let y = 1990; y <= 2027; y++) if (Y[y]) say(`year ${y}: road ${Y[y][0]}, off ${Y[y][1]}, off with a name ${Y[y][2]}, share off ${(Y[y][1] / (Y[y][0] + Y[y][1]) * 100).toFixed(1)}%, by the named alone ${(Y[y][2] / (Y[y][0] + Y[y][2]) * 100).toFixed(1)}%`);
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/brands2.json", JSON.stringify({ALL, B, Y}, null, 1));
