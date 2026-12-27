// Side branch only. Round 2, 27.12.2026: the makers' pages also name a peak model year, and say how often the maker's cars left the road against the average of the same model
// years. Both counted again from every row of the registers, by the maker's name and the words of the kind, also the cars whose model no register names. Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 200)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const src = fs.readFileSync(new URL("round2-brands.mjs", import.meta.url), "utf8"), RX = Function("return " + src.match(/const RX = (\{[\s\S]*?\});/)[1])();
const byWords = Function(src.match(/const SMALL = .*/)[0].replace(/\/\/.*$/, "") + "; return byWords")(), of = n => Object.keys(RX).find(k => RX[k].test(n));
const C = {ALL: {}}, add = (k, y, i) => { if (!k || y < 2000) return; const b = (C[k] ||= {}), t = (b[y] ||= [0, 0]); t[i]++; };
say("on the road", await all(ACTIVE, "tozeret_nm,shnat_yitzur", r => { const y = Number(r.shnat_yitzur) || 0; add("ALL", y, 0); add(of(String(r.tozeret_nm ?? "").trim()), y, 0); }), sec());
for (const id of GONE) say("off", await all(id, "tozeret_nm,sug_rechev_nm,mishkal_kolel,shnat_yitzur", r => { if (!byWords(String(r.sug_rechev_nm ?? "").trim(), Number(r.mishkal_kolel) || 0)) return; const y = Number(r.shnat_yitzur) || 0; add("ALL", y, 1); add(of(String(r.tozeret_nm ?? "").trim()), y, 1); }), sec());
const A = C.ALL, share = y => A[y][1] / (A[y][0] + A[y][1]);
for (const k of Object.keys(RX)) { const b = C[k], ys = Object.keys(b).map(Number).sort((x, y) => y - x), act = ys.reduce((s, y) => s + b[y][0], 0), sum = Y => [Y.reduce((s, y) => s + b[y][1], 0), Y.reduce((s, y) => s + (b[y][0] + b[y][1]) * share(y), 0)];
  const peak = ys.map(y => [y, b[y][0]]).sort((x, y) => y[1] - x[1])[0], [o, e] = sum(ys); let a = 0; const late = []; for (const y of ys) { if (a >= .8 * act) break; a += b[y][0]; late.push(y); } const [o2, e2] = sum(late);
  say(`${k} peak ${peak[0]} ${peak[1]} | off ${o} expected ${e.toFixed(0)} rate ${(o / e).toFixed(3)} | from ${late.at(-1)} on ${(a / act * 100).toFixed(0)}% rate ${(o2 / e2).toFixed(3)} expected ${e2.toFixed(0)}`); }
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/brands3.json", JSON.stringify(C));
