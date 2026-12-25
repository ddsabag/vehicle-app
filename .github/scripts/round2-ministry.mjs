// Side branch only. Round 2 of the check of 25.12.2026: every model page against a count the ministry makes itself. The pages count the cars one by one in the
// register of cars; the ministry also publishes how many cars of each type (maker, type number, private or commercial, year) are on the road. Here the names
// that stand behind each of the pages (round2-pages.json: page => [figure, names]) are looked up in the ministry's list of types, and its own counts are added up.
// It shares no code with modelstats.mjs or pages.mjs. Prints counts of models only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", TYPES = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", PAGE = 30000, T0 = Date.now();
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const up = v => String(v ?? "").trim().toUpperCase(), key = x => [x.tozeret_cd, x.degem_cd, up(x.sug_degem), x.shnat_yitzur].join("|");
const names = new Map(); let two = 0;
console.log("types", await all(TYPES, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari", x => { const k = key(x), n = x.tozeret_cd + "|" + up(x.kinuy_mishari); if (names.has(k) && names.get(k) !== n) two++; names.set(k, n); }), "with two names:", two);
const on = new Map(), off = new Map(); let orphan = 0, cars = 0;
console.log("counts", await all(COUNTS, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim,mispar_rechavim_le_pailim", x => { const n = names.get(key(x)), a = Number(x.mispar_rechavim_pailim) || 0, b = Number(x.mispar_rechavim_le_pailim) || 0; cars += a; if (!n) { orphan += a; return; } on.set(n, (on.get(n) || 0) + a); off.set(n, (off.get(n) || 0) + b); }),
  "cars on the road", cars, "of types that are not in the list", orphan, Math.round((Date.now() - T0) / 1000) + " s");
const pages = JSON.parse(fs.readFileSync(new URL("round2-pages.json", import.meta.url), "utf8")); let ok = 0, P = 0, M = 0; const far = [];
for (const [slug, [page, ks]] of Object.entries(pages)) {
  const m = ks.reduce((s, k) => s + (on.get(k) || 0), 0), gone = ks.reduce((s, k) => s + (off.get(k) || 0), 0), d = page ? (m - page) / page * 100 : 0; P += page; M += m;
  if (Math.abs(d) <= 1 || Math.abs(m - page) <= 10) ok++; else far.push([slug, page, m, d]);
  console.log(`P ${slug} ${page} ${m} ${d.toFixed(2)} ${gone}`);
}
console.log(`${ok} of ${Object.keys(pages).length} pages within 1 percent; pages ${P}, ministry ${M}`);
for (const [s, p, m, d] of far.sort((a, b) => Math.abs(b[3]) - Math.abs(a[3]))) console.log(`FAR ${s} ${p} ${m} ${d.toFixed(2)}`);
// names of 50 cars or more in the ministry's own list that the pages do not count, for the reading by eye
const used = new Set(Object.values(pages).flatMap(x => x[1])); let line = [];
for (const [k, v] of [...on].filter(([k, v]) => v >= 50 && !used.has(k)).sort()) { line.push(`${k}=${v}`); if (line.length === 40) { console.log("N " + line.join("; ")); line = []; } } if (line.length) console.log("N " + line.join("; "));
