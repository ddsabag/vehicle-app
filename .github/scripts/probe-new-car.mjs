// One-off (data thread, 30.11.2026): Dudu asked why a car that went on the road lately is missing from the open registers. The code holds no
// plate and no part of one: the runner reads each register's recent cars by date, and the data thread looks the car up in the decrypted copy
// on its own machine.
// 1. How fresh each register is: data.gov.il's update times, totals and columns; the main register's newest test and licence dates and its
//    count of cars for each of the last 14 on-the-road months.
// 2. The recent cars of every register that has an on-the-road month: all plates of its newest 3 months.
// 3. How long a new car takes to reach the registers: the technical register's cars by first registration day (all plates of its newest 75
//    days), and how many of them (up to 100 a day) the main register, the owners log and the continuation register already hold.
// Everything is encrypted with .github/seo-data.pub.pem before it is written; the log prints states only.
import fs from "node:fs";
import { encrypt } from "./camp-data.mjs";
const API = "https://data.gov.il/api/3/action/", PAGE = 30000;
const html = fs.readFileSync("index.html", "utf8");
const def = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const sets = [...def.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"[^}]*?\}/g)].map(m => ({ key: m[1], id: m[2], field: (m[0].match(/field:"([^"]+)"/) || [])[1] || "mispar_rechev" }));
const S = Object.fromEntries(sets.map(s => [s.key, s]));
for (const k of ["active", "tech", "owners", "cont"]) if (!S[k]) throw new Error("register list changed: " + k);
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
const out = { at: new Date().toISOString(), fresh: {}, months: {}, recent: {}, lag: { days: 0, perDay: {}, byDay: {}, plates: {} } };
// the newest distinct values of a column; where distinct is refused, the newest rows (empty values may sort first there)
const newest = async (k, field, limit = 40) => {
  const r = await get("datastore_search", { resource_id: S[k].id, fields: field, distinct: true, sort: field + " desc", limit }, 180000)
    || await get("datastore_search", { resource_id: S[k].id, fields: field, sort: field + " desc", limit: PAGE }, 180000);
  return r ? [...new Set(r.records.map(x => x[field]))].slice(0, limit) : null;
};
// every plate that matches the filters, page by page in a fixed order
const plates = async (k, filters) => {
  const list = [];
  for (let off = 0; off < 20 * PAGE; off += PAGE) {
    const r = await get("datastore_search", { resource_id: S[k].id, filters, fields: S[k].field, sort: "_id", limit: PAGE, offset: off }, 180000);
    if (!r) return null;
    list.push(...r.records.map(x => Number(x[S[k].field])));
    if (r.records.length < PAGE) return list;
  }
  return list;
};
const mkey = v => { const m = /^(\d{4})-(\d{1,2})/.exec(String(v || "")); return m ? +m[1] * 12 + +m[2] : 0; };

// 1. freshness
for (const s of sets) {
  const m = await get("resource_show", { id: s.id }), h = await get("datastore_search", { resource_id: s.id, limit: 0 }, 60000);
  out.fresh[s.key] = { last_modified: m && m.last_modified, metadata_modified: m && m.metadata_modified, total: h && h.total,
    fields: ((h && h.fields) || []).map(x => x.id + ":" + x.type), newest: {} };
}
out.fresh.active.newest.mivchan_acharon_dt = await newest("active", "mivchan_acharon_dt");
out.fresh.active.newest.tokef_dt = await newest("active", "tokef_dt");
console.log(`part 1: ${sets.length} registers described, ${failed} reads failed`);

// 2. each register's recent cars by on-the-road month (unpadded months do not sort as text: all months are read and sorted here)
for (const s of sets.filter(s => out.fresh[s.key].fields.some(f => f.startsWith("moed_aliya_lakvish:")))) {
  const mons = ((await newest(s.key, "moed_aliya_lakvish", 3000)) || []).filter(Boolean).sort((a, b) => mkey(b) - mkey(a));
  out.fresh[s.key].newest.moed_aliya_lakvish = mons.slice(0, 14);
  out.recent[s.key] = {};
  for (const [i, v] of mons.slice(0, s.key === "active" ? 14 : 3).entries()) {
    if (i < 3) { const p = await plates(s.key, { moed_aliya_lakvish: v }); out.recent[s.key][v] = p; out.months[s.key + ":" + v] = p ? p.length : null; continue; }
    const r = await get("datastore_search", { resource_id: S[s.key].id, filters: { moed_aliya_lakvish: v }, limit: 0 }, 180000);
    out.months[s.key + ":" + v] = r ? r.total : null;
  }
}
console.log(`part 2: ${Object.keys(out.recent).length} registers read by month, ${failed} reads failed`);

// 3. the technical register's newest first registration days: each day's cars, and how many of them the other registers hold already
const days = ((await newest("tech", "rishum_rishon_dt", 120)) || []).filter(Boolean).sort().reverse().slice(0, 75);
out.lag.days = days.length;
const holds = async (k, list) => {
  const r = await get("datastore_search", { resource_id: S[k].id, filters: { [S[k].field]: [...list, ...list.map(String)] }, fields: S[k].field, limit: 5000 }, 60000);
  return r ? new Set(r.records.map(x => Number(x[S[k].field]))) : null;
};
for (const d of days) {
  const p = await plates("tech", { rishum_rishon_dt: d });
  out.lag.plates[d] = p; out.lag.perDay[d] = p ? p.length : null;
  if (!p) continue;
  const sample = [...new Set(p)].slice(0, 100), row = { n: sample.length };
  for (const k of ["active", "owners", "cont"]) { const got = await holds(k, sample); row[k] = got ? sample.filter(x => got.has(x)).length : null; }
  out.lag.byDay[d] = row;
}
console.log(`part 3: ${days.length} days read, ${failed} reads failed`);

out.errors = errors;
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/new-car.enc.json", JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
console.log("probe: written encrypted");
