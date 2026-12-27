// Side branch only. Round 2, 27.12.2026: how many cars of each model page are commercial, by the ministry's own count of each type. The registers of tests and of owners
// hold private cars alone, first on the road from 1.2017 on, and a page that sends to "the km and the owners" of a van promises what is not published. Counts only.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), N = v => Number(String(v ?? "").trim()) || 0;
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer"); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const name = new Map(), rows = []; const key = r => [N(r.tozeret_cd), N(r.degem_cd), up(r.sug_degem), N(r.shnat_yitzur)].join("|");
await all("142afde2-6228-49f9-8a29-9b6c3a0cbe40", "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari", r => name.set(key(r), up(r.kinuy_mishari)));
await all("5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim", r => rows.push([key(r), up(r.sug_degem), N(r.shnat_yitzur), N(r.tozeret_cd), N(r.mispar_rechavim_pailim)]));
const at = new Map(); for (const [k, s, y, cd, n] of rows) { const id = cd + "|" + name.get(k), a = at.get(id) || {}; const c = (y >= 2017 ? "new" : "old") + (s === "M" ? "M" : "P"); a[c] = (a[c] || 0) + n; at.set(id, a); }
const pages = JSON.parse(fs.readFileSync(new URL("round2-pages.json", import.meta.url), "utf8"));
for (const [slug, [, ks]] of Object.entries(pages)) { const t = {newP: 0, newM: 0, oldP: 0, oldM: 0}; for (const k of ks) for (const [c, n] of Object.entries(at.get(k) || {})) t[c] += n; console.log(`V ${slug} ${t.newP} ${t.newM} ${t.oldP} ${t.oldM}`); }
