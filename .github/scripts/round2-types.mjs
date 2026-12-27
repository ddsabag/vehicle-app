// Side branch only. Round 2, 25.12.2026: the cars off the road on every model page, counted by the TYPE NUMBER of the car (maker's code and degem_nm) and not by the
// name. A type belongs to a page when most of its cars carry one of the page's names; then every car of that type is counted, whatever name it carries. What the page
// misses shows as other names on the page's own types; what it takes by mistake shows as types most of whose cars carry another name. No plates are read.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase();
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
// 27.12.2026: private and commercial cars alone. The pages tell them by the CODE of the kind (isCar in model-versions.mjs); here by the WORDS the register writes for it, so the two share no key
const CARS = /^(פרטי|משא|מרכב אחוד|אמבולנס|רכב מדברי|רכב סיור|סיור|אוטובוס זעיר פרטי)/, LIGHT = /^(משא|מרכב אחוד|אמבולנס|אוטובוס זעיר פרטי)/, isCarByWords = r => { const w = String(r.sug_rechev_nm ?? "").trim(); return CARS.test(w) && !(LIGHT.test(w) && Number(r.mishkal_kolel) > 3500); };
const pages = JSON.parse(fs.readFileSync(".github/scripts/round2-types.json", "utf8")), own = new Map();
for (const [slug, [, cds, names]] of Object.entries(pages)) for (const cd of cds) for (const n of names) own.set(cd + "|" + n, slug);
const types = new Map(), names = new Map();   // type => name => cars by year
for (const id of GONE) console.log(await all(id, "tozeret_cd,degem_nm,kinuy_mishari,shnat_yitzur,sug_rechev_nm,mishkal_kolel", r => { const y = Number(r.shnat_yitzur); if (!(y >= 2000) || !isCarByWords(r)) return; const cd = Number(String(r.tozeret_cd).trim()) || 0, t = cd + "|" + up(r.degem_nm), n = up(r.kinuy_mishari);
  const m = types.get(t) || types.set(t, new Map()).get(t), e = m.get(n) || m.set(n, new Map()).get(n); e.set(y, (e.get(y) || 0) + 1); }), "rows", sec());
const sum = e => [...e.values()].reduce((a, b) => a + b, 0), res = Object.fromEntries(Object.keys(pages).map(s => [s, {byType: 0, other: {}, taken: {}, named: 0}]));
for (const [t, m] of types) { const cd = t.slice(0, t.indexOf("|")), tot = [...m.values()].reduce((a, e) => a + sum(e), 0), per = new Map(); for (const [n, e] of m) { const s = own.get(cd + "|" + n) || ""; per.set(s, (per.get(s) || 0) + sum(e)); }
  const [best, k] = [...per].sort((a, b) => b[1] - a[1])[0]; if (best && t.split("|")[1]) { res[best].byType += tot; for (const [n, e] of m) if (own.get(cd + "|" + n) !== best) { const q = n || "(no name)"; res[best].other[q] = (res[best].other[q] || 0) + sum(e); } }
  for (const [n, e] of m) { const s = own.get(cd + "|" + n); if (!s) continue; res[s].named += sum(e); if (s !== best) { const w = [...m].sort((a, b) => sum(b[1]) - sum(a[1]))[0][0] || "(no name)"; res[s].taken[w] = (res[s].taken[w] || 0) + sum(e); } } }
let ok = 0; const far = [];
for (const [slug, p] of Object.entries(pages)) { const page = Object.entries(p[3]).reduce((a, [, r]) => a + r[1], 0), r = res[slug], d = page ? (r.byType - page) / page * 100 : 0; if (Math.abs(d) <= 1 || Math.abs(r.byType - page) <= 5) ok++; else far.push(slug);
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n} ${c}`).join("; ");
  console.log(`T ${slug} page ${page} by name ${r.named} by type ${r.byType} (${d.toFixed(2)}%) | other names on its types: ${top(r.other)} | its names on other types: ${top(r.taken)}`); }
console.log(`${ok} of ${Object.keys(pages).length} pages within 1 percent by the type number; over: ${far.join(", ")}`);
