// Side branch only. Round 2, 25.12.2026: what stands in the ministry's own column of cars that are not on the road (mispar_rechavim_le_pailim), which reads far
// above the cars struck off on our pages. If it is the cars struck off and the cars whose licence ran out together, the two must add up to it, page after page;
// then the column proves the count of the cars struck off as well. By the name of the car, model years from 2000. No plates are read.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const IDLE = ["f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", "6f6acd03-f351-4a8f-8ecf-df792f4f573a"], TYPES = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6";
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), code = v => Number(String(v ?? "").trim()) || 0;
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n), key = x => [x.tozeret_cd, x.degem_cd, up(x.sug_degem), x.shnat_yitzur].join("|");
const names = new Map(), col = new Map(), gone = new Map(), idle = new Map();
console.log("types", await all(TYPES, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari", x => names.set(key(x), code(x.tozeret_cd) + "|" + up(x.kinuy_mishari))), sec());
console.log("counts", await all(COUNTS, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_le_pailim", x => { if (Number(x.shnat_yitzur) >= 2000) add(col, names.get(key(x)) || "?", Number(x.mispar_rechavim_le_pailim) || 0); }), sec());
const one = m => r => { if (Number(r.shnat_yitzur) >= 2000) add(m, code(r.tozeret_cd) + "|" + up(r.kinuy_mishari)); };
for (const id of IDLE) { const f = (await call({resource_id: id, limit: "0"})), has = f.fields.map(x => x.id); console.log("idle register", id.slice(0, 8), f.total, "rows; columns:", has.join(" "));
  if (["tozeret_cd", "kinuy_mishari", "shnat_yitzur"].every(x => has.includes(x))) console.log("read", await all(id, "tozeret_cd,kinuy_mishari,shnat_yitzur", one(idle)), sec()); else console.log("no name of a car in it: not added"); }
for (const id of GONE) console.log("struck off", id.slice(0, 8), await all(id, "tozeret_cd,kinuy_mishari,shnat_yitzur", one(gone)), sec());
const pages = JSON.parse(fs.readFileSync(new URL("round2-pages.json", import.meta.url), "utf8")), S = {page: 0, gone: 0, idle: 0, col: 0}, near = {1: 0, 2: 0, 5: 0}, far = [];
for (const [slug, [, ks, off]] of Object.entries(pages)) { const at = m => ks.reduce((s, k) => s + (m.get(k) || 0), 0), g = at(gone), i = at(idle), c = at(col), d = c ? (g + i - c) / c * 100 : 0; S.page += off; S.gone += g; S.idle += i; S.col += c;
  for (const t of [1, 2, 5]) if (Math.abs(d) <= t || Math.abs(g + i - c) <= 10) near[t]++; if (Math.abs(d) > 2 && Math.abs(g + i - c) > 10) far.push([slug, d]);
  console.log(`I ${slug} page ${off} struck ${g} idle ${i} together ${g + i} column ${c} ${d.toFixed(2)}%`); }
console.log("TOTAL", JSON.stringify(S), "together", S.gone + S.idle, "within 1, 2, 5 percent:", JSON.stringify(near), "of", Object.keys(pages).length, sec());
console.log("OVER 2:", far.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([s, d]) => `${s} ${d.toFixed(1)}`).join("; "));
