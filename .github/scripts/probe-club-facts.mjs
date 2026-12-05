// One-off (data thread, weekend audit 5.12.2026): an independent recount, from the raw registers, of what the December club posts and
// modelstats.json say about cars on the road. The runner reads the active register and the technical register in full, joins them by plate in
// memory, and keeps aggregates only: per maker code, maker name, model name and production year, the number of active cars, their fuel types,
// how many are white, their model codes, and the km at the last test (count, mean, median, quartiles). No plate or part of one leaves the
// runner. Everything is encrypted with .github/seo-data.pub.pem before it is written; the log prints states and row counts only.
import fs from "node:fs";
import { encrypt } from "./camp-data.mjs";
const API = "https://data.gov.il/api/3/action/", PAGE = 30000, T0 = Date.now();
const log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync("index.html", "utf8");
const def = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SET = Object.fromEntries([...def.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
for (const k of ["active", "tech"]) if (!SET[k]) throw new Error("register list changed: " + k);
const errors = [];
async function call(act, params, tries = 6) {
  let why = "";
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + act + "?" + new URLSearchParams(params), { headers: { "User-Agent": "luchit-probe/1.0" }, signal: AbortSignal.timeout(180000) });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.success) return j.result;
      why = `HTTP ${r.status}`;
    } catch (e) { why = e.name; }
    await sleep(4000 * (i + 1));
  }
  errors.push({ act, why });
  throw new Error(`${act} failed: ${why}`);
}
// the fields a register really has, so a renamed field is reported instead of failing the whole read
async function fieldsOf(id, want) {
  const r = await call("datastore_search", { resource_id: id, limit: "0" });
  const have = new Set(r.fields.map(f => f.id)), missing = want.filter(f => !have.has(f));
  return { use: want.filter(f => have.has(f)), missing, total: r.total };
}
// every row, page by page in _id order; a short page is the end only when nothing lies past it
async function scan(id, fields, onRows) {
  let total = 0;
  for (let off = 0, empty = 0; ; off += PAGE) {
    const r = await call("datastore_search", { resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields: fields.join(",") });
    if (!off && !r.records.length && empty++ < 2) { await sleep(20000); off -= PAGE; continue; }
    if (!r.records.length) break;
    onRows(r.records); total += r.records.length;
    if (r.records.length < PAGE) {
      const more = await call("datastore_search", { resource_id: id, limit: "1", offset: String(total), sort: "_id", fields: "_id" });
      if (more.records.length) throw new Error("the read stopped before the end of the register");
      break;
    }
    await sleep(250);
  }
  if (!total) throw new Error("no rows");
  return total;
}
const norm = s => String(s ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const q = (a, p) => { if (!a.length) return null; const i = (a.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return Math.round(a[lo] + (a[hi] - a[lo]) * (i - lo)); };

const out = { at: new Date().toISOString(), meta: {}, reads: {}, missingFields: {}, cohorts: [], colours: {}, fuels: {}, makers: {}, tech: {}, errors };
for (const k of ["active", "tech"]) {
  try { const r = await call("resource_show", { id: SET[k] }); out.meta[k] = { last_modified: r.last_modified || null, metadata_modified: r.metadata_modified || null, name: r.name || null }; }
  catch { out.meta[k] = null; }
}

// 1. the active register: plate -> cohort, kept in memory only
const WANT = ["mispar_rechev", "tozeret_cd", "tozeret_nm", "kinuy_mishari", "degem_nm", "shnat_yitzur", "sug_delek_nm", "tzeva_rechev"];
const fa = await fieldsOf(SET.active, WANT);
out.missingFields.active = fa.missing; out.reads.activeTotal = fa.total;
const C = new Map(), plate = new Map();
let skipped = 0;
out.reads.active = await scan(SET.active, fa.use, rows => {
  for (const r of rows) {
    const cd = String(r.tozeret_cd ?? "").trim(), nm = String(r.tozeret_nm ?? "").trim(), model = norm(r.kinuy_mishari), y = Number(r.shnat_yitzur) || 0;
    const k = cd + "|" + nm + "|" + model + "|" + y;
    let c = C.get(k);
    if (!c) { c = { cd, nm, model, y, n: 0, fuel: {}, white: 0, degem: {}, km: [] }; C.set(k, c); }
    c.n++;
    bump(c.fuel, String(r.sug_delek_nm ?? "").trim() || "-");
    const col = String(r.tzeva_rechev ?? "").trim();
    if (col.includes("לבן")) c.white++;
    bump(out.colours, col || "-");
    bump(out.fuels, String(r.sug_delek_nm ?? "").trim() || "-");
    bump(out.makers, cd + "|" + nm);
    bump(c.degem, String(r.degem_nm ?? "").trim() || "-");
    const p = Number(r.mispar_rechev);
    if (p > 0) plate.set(p, c); else skipped++;
  }
});
out.reads.activeNoPlate = skipped;
log(`active: ${out.reads.active} rows, ${C.size} cohorts`);

// 2. the technical register: km at the last test, for active cars only
const ft = await fieldsOf(SET.tech, ["mispar_rechev", "kilometer_test_aharon"]);
out.missingFields.tech = ft.missing; out.reads.techTotal = ft.total;
const T = { rows: 0, notActive: 0, noKm: 0, zero: 0, over: 0, used: 0, dup: 0 }, seen = new Set();
out.reads.tech = await scan(SET.tech, ft.use, rows => {
  for (const r of rows) {
    T.rows++;
    const p = Number(r.mispar_rechev), c = plate.get(p);
    if (!c) { T.notActive++; continue; }
    if (seen.has(p)) { T.dup++; continue; }
    seen.add(p);
    const raw = r.kilometer_test_aharon;
    if (raw === null || raw === undefined || raw === "") { T.noKm++; continue; }
    const km = Number(raw);
    if (!(km > 0)) { T.zero++; continue; }
    if (km > 999999) { T.over++; continue; }
    c.km.push(km); T.used++;
  }
});
out.tech = T;
log(`tech: ${out.reads.tech} rows`);
plate.clear(); seen.clear();

// 3. aggregates per cohort: [maker code, maker name, model, year, active cars, cars with km, mean km, median km, 25th, 75th percentile,
//    fuel counts, white cars, model codes with counts (the five largest)]
for (const c of C.values()) {
  c.km.sort((a, b) => a - b);
  const kmN = c.km.length, mean = kmN ? Math.round(c.km.reduce((s, v) => s + v, 0) / kmN) : null;
  const top = Object.entries(c.degem).sort((a, b) => b[1] - a[1]).slice(0, 5);
  out.cohorts.push([c.cd, c.nm, c.model, c.y, c.n, kmN, mean, q(c.km, 0.5), q(c.km, 0.25), q(c.km, 0.75), c.fuel, c.white, Object.fromEntries(top)]);
}
out.cols = ["makerCode", "makerName", "model", "year", "active", "kmN", "kmMean", "kmMedian", "kmP25", "kmP75", "fuel", "white", "degemTop5"];
log(`cohorts written: ${out.cohorts.length}`);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/club-facts.enc.json", JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
log("probe: written encrypted");
