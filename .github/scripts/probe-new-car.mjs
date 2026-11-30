// One-off (data thread, 30.11.2026), second read: Dudu asked why a car that went on the road lately is missing from the open registers. The code
// holds no plate and no part of one: the runner reads each register's recent cars by date, and the data thread looks the car up in the decrypted
// copy on its own machine. The first read showed that data.gov.il ignores "distinct" (the newest rows came back instead) and that the main
// register writes its months unpadded ("2026-9" sorts above "2026-11" as text), so this read names the months and pages through the newest rows.
// 1. The main, two-wheeler and heavy registers: all plates of the on-the-road months 2026-10 and 2026-11; the main register's count of cars for
//    every month from 2025-11; for up to 300 of the main register's 2026-11 cars, their first registration day in the technical register.
// 2. The technical register's newest 90,000 rows by first registration day: the plates of each day, and for each of the newest 60 days how many
//    of up to 100 cars the main register, the owners log and the continuation register already hold.
// Everything is encrypted with .github/seo-data.pub.pem before it is written; the log prints states only.
import fs from "node:fs";
import { encrypt } from "./camp-data.mjs";
const API = "https://data.gov.il/api/3/action/", PAGE = 30000;
const html = fs.readFileSync("index.html", "utf8");
const def = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const sets = [...def.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"[^}]*?\}/g)].map(m => ({ key: m[1], id: m[2], field: (m[0].match(/field:"([^"]+)"/) || [])[1] || "mispar_rechev" }));
const S = Object.fromEntries(sets.map(s => [s.key, s]));
for (const k of ["active", "moto", "heavy", "tech", "owners", "cont"]) if (!S[k]) throw new Error("register list changed: " + k);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const errors = [];   // why a read failed, inside the encrypted output only
const get = async (act, p, ms = 30000) => {
  let why = "";
  for (let a = 0; a < 3; a++) {
    await sleep(400);
    try {
      const r = await fetch(API + act, { method: "POST", headers: { "User-Agent": "luchit-probe/1.0", "Content-Type": "application/json" }, body: JSON.stringify(p), signal: AbortSignal.timeout(ms) });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.success) return j.result;
      why = `HTTP ${r.status} ${JSON.stringify((j && j.error) || "").slice(0, 300)}`;
    } catch (e) { why = e.name; }
    await sleep(3000 * (a + 1));
  }
  failed++; if (errors.length < 60) errors.push({ act, keys: Object.keys(p).join(","), field: p.fields || Object.keys(p.filters || {}).join(","), why });
  return null;
};
// every row that matches the filters, page by page in a fixed order
const rows = async (k, filters, fields, sort = "_id", max = 20 * PAGE) => {
  const list = [];
  for (let off = 0; off < max; off += PAGE) {
    const r = await get("datastore_search", { resource_id: S[k].id, filters, fields, sort, limit: PAGE, offset: off }, 180000);
    if (!r) return list.length ? list : null;
    list.push(...r.records);
    if (r.records.length < PAGE) break;
  }
  return list;
};
const holds = async (k, list, fields = S[k].field) => {
  const r = await get("datastore_search", { resource_id: S[k].id, filters: { [S[k].field]: [...list, ...list.map(String)] }, fields, limit: 5000 }, 60000);
  return r ? r.records : null;
};
const out = { at: new Date().toISOString(), months: {}, recent: {}, activeNovInTech: null, tech: { pages: 0, sort: "", plates: {}, perDay: {}, byDay: {} } };

// 1. the newest on-the-road months, by name
const MONTHS = [];
for (let y = 2025, m = 11; y * 12 + m <= 2026 * 12 + 11; m === 12 ? (y++, m = 1) : m++) MONTHS.push(`${y}-${m}`);
for (const k of ["active", "moto", "heavy"]) {
  out.recent[k] = {};
  for (const v of ["2026-11", "2026-10"]) {
    const r = await rows(k, { moed_aliya_lakvish: v }, S[k].field);
    out.recent[k][v] = r ? r.map(x => Number(x[S[k].field])) : null;
    out.months[k + ":" + v] = r ? r.length : null;
  }
}
for (const v of MONTHS.filter(v => !out.months["active:" + v])) {
  const r = await get("datastore_search", { resource_id: S.active.id, filters: { moed_aliya_lakvish: v }, limit: 0 }, 180000);
  out.months["active:" + v] = r ? r.total : null;
}
const nov = (out.recent.active["2026-11"] || []).slice(0, 300);
if (nov.length) {
  const days = {}; let found = 0;
  for (let i = 0; i < nov.length; i += 100) {
    const r = await holds("tech", nov.slice(i, i + 100), "mispar_rechev,rishum_rishon_dt");
    if (!r) { found = null; break; }
    for (const x of r) { found++; const d = String(x.rishum_rishon_dt || "none"); days[d] = (days[d] || 0) + 1; }
  }
  out.activeNovInTech = { asked: nov.length, found, days };
}
console.log(`part 1: months read, ${failed} reads failed`);

// 2. the technical register's newest rows by first registration day (a tie-breaker keeps the pages apart where the server accepts one)
let tech = await rows("tech", {}, "mispar_rechev,rishum_rishon_dt", "rishum_rishon_dt desc, _id", 3 * PAGE);
out.tech.sort = "rishum_rishon_dt desc, _id";
if (!tech) { tech = await rows("tech", {}, "mispar_rechev,rishum_rishon_dt", "rishum_rishon_dt desc", 3 * PAGE); out.tech.sort = "rishum_rishon_dt desc"; }
out.tech.pages = tech ? Math.ceil(tech.length / PAGE) : 0;
for (const x of tech || []) { const d = String(x.rishum_rishon_dt || "none"); (out.tech.plates[d] = out.tech.plates[d] || []).push(Number(x.mispar_rechev)); }
for (const [d, l] of Object.entries(out.tech.plates)) out.tech.perDay[d] = l.length;
const days = Object.keys(out.tech.plates).filter(d => /^\d{4}-\d{2}-\d{2}/.test(d)).sort().reverse().slice(0, 60);
for (const d of days) {
  const sample = [...new Set(out.tech.plates[d])].slice(0, 100), row = { n: sample.length };
  for (const k of ["active", "owners", "cont"]) { const r = await holds(k, sample); row[k] = r ? new Set(r.map(x => Number(x[S[k].field]))).size : null; }
  out.tech.byDay[d] = row;
}
console.log(`part 2: ${out.tech.pages} pages, ${days.length} days checked, ${failed} reads failed`);

out.errors = errors;
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/new-car.enc.json", JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
console.log("probe: written encrypted");
