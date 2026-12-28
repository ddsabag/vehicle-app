// Builds modelstats.json: per model (tozeret_cd|kinuy_mishari) and production year, from the Ministry of Transport open datasets:
// active cars, cars taken off the road, typical km at the last test, ownership records per car, open recalls.
// Runs on a GitHub runner (data.gov.il blocks other networks). Writes out/modelstats.json, with the value estimate's counts (key "val") that
// value-table.mjs left in out/val.json before it; without that file the published ones stay.
// A failed or short scan, or a big drop against the published modelstats.json, writes nothing and exits 1 (SKIP_GATE=1 writes anyway).
import fs from "node:fs";
import {loadNames} from "./value-table.mjs";
import {brandLabel, makeOf} from "./brands.mjs";
import {brandFigures, FIRST, isCar, keptNames, sameOf} from "./model-versions.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const ID = {
  active: "053cea08-09bc-40ec-8f7a-156f0677aff3", cancel: ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"],
  tech: "56063a99-8a3e-4ff4-912e-5966c0279bad", owners: "bb2355dc-9ec7-4f06-9c3f-3344672171da", recall: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93",
};
const PAGE = 30000, T0 = Date.now();
const log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
async function call(params, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)});
      const j = await r.json(); if (j.success) return j.result;
    } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
  throw new Error("failed " + JSON.stringify(params).slice(0, 120));
}
async function scan(id, fields, onRows) {
  let total = 0;
  for (let off = 0, empty = 0; ; off += PAGE) {
    const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields});
    // the ministry reloads its tables overnight and a read can briefly return 0 rows (status.mjs): look again before calling it a failure
    if (!off && !r.records.length && empty++ < 2) { await new Promise(s => setTimeout(s, 20000)); off -= PAGE; continue; }
    if (!r.records.length) break;
    onRows(r.records); total += r.records.length;
    // a short page is the end only when no row lies past it (one more row is asked for there); the dataset's own total is no measure: for the
    // price list it is an estimate (130,885 on 24.10.2026, while every read ends at its 102,116 rows), and a gate on it fails good reads
    if (r.records.length < PAGE) {
      const more = await call({resource_id: id, limit: "1", offset: String(total), sort: "_id", fields: "_id"});
      if (more.records.length) throw new Error(`${id}: the read stopped after ${total} rows, and the dataset goes on`);
      break;
    }
  }
  // an empty read would publish zero numbers as real ones; none of these sets is ever empty
  if (!total) throw new Error(`${id}: no rows`);
  return total;
}
const norm = s => String(s || "").trim().toUpperCase();
// the maker's code as a plain number: the two old registers of cancelled cars write it as text with zeros in front ("0413"). Until 25.12.2026 those cars were
// counted under 161 makers of their own, and a third of all cancelled cars (504,381 of 1,556,350) was in no model's figure: 270 Fabias of 2006 off the road, and there were 915
const cdOf = x => String(Number(String(x ?? "").trim()) || "");
const failed = [];   // stages that did not finish: the gate below refuses to publish
const cohortIds = new Map(), cohorts = [];   // "cd|model|year" -> id
const idOf = (cd, model, y) => { const k = cd + "|" + model + "|" + y; let i = cohortIds.get(k); if (i === undefined) { i = cohorts.length; cohortIds.set(k, i); cohorts.push({cd, model, y, n: 0, c: 0, kmSum: 0, kmN: 0, own: 0, ownN: 0, rec: 0, fleet: 0, name: ""}); } return i; };

// 1. active cars: plate -> cohort
const plate = new Map();
log("active: " + await scan(ID.active, "mispar_rechev,tozeret_cd,kinuy_mishari,shnat_yitzur,tozeret_nm,baalut", rows => {
  for (const r of rows) {
    const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd); if (!y || !m || !cd) continue;
    const i = idOf(cd, m, y); cohorts[i].n++; if (/ליסינג|השכר/.test(r.baalut || "")) cohorts[i].fleet++; if (!cohorts[i].name) cohorts[i].name = String(r.tozeret_nm || "").trim();
    plate.set(Number(r.mispar_rechev), i);
  }
}));
// 2. cars taken off the road (final cancellation): private and commercial cars alone, as in the register of those on the road (isCar in model-versions.mjs). Until 1/2027 the
// taxis of these registers were counted too, and an Octavia read 49% above the average: half of its "scrapped" cars had been taxis, and most of them drive as private cars.
// A register whose makers are mostly not those of the cars on the road, or that no longer says the kind of the vehicle, is written in another way than the code here reads
// it, and its cars would be miscounted without a word: that is a failed stage
const onRoad = new Set(cohorts.map(c => c.cd));
const gone = new Map();   // "maker's code|model year" -> cars off the road, also those whose model the register does not name: the maker is known
for (const id of ID.cancel) try {
  let rows0 = 0, known = 0, kinds = 0, cars = 0;
  const n = await scan(id, "tozeret_cd,kinuy_mishari,shnat_yitzur,sug_rechev_cd,mishkal_kolel", rows => {
    for (const r of rows) {
      const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd); rows0++; if (onRoad.has(cd)) known++; if (Number(r.sug_rechev_cd) > 0) kinds++;
      if (!isCar(r.sug_rechev_cd, r.mishkal_kolel)) continue;
      cars++; if (y) gone.set(cd + "|" + y, (gone.get(cd + "|" + y) || 0) + 1);
      if (!y || !m || !cd) continue;
      cohorts[idOf(cd, m, y)].c++;
    }
  });
  log(`cancel: ${n}, ${(known / rows0 * 100).toFixed(1)}% of makers on the road today, ${cars} private and commercial cars`);
  if (known < .9 * rows0) throw new Error(`only ${known} of ${rows0} cars have a maker's code that the active cars have`);
  if (kinds < .99 * rows0) throw new Error(`only ${kinds} of ${rows0} vehicles have a kind, and taxis are told by it`);
} catch (e) { log("cancel FAILED " + e.message); failed.push("cancel " + id); }
// 3. km at the last test (active cars only)
try { log("tech: " + await scan(ID.tech, "mispar_rechev,kilometer_test_aharon", rows => {
  for (const r of rows) {
    const i = plate.get(Number(r.mispar_rechev)), km = Number(r.kilometer_test_aharon); if (i === undefined || !(km > 0) || km > 999999) continue;
    cohorts[i].kmSum += km; cohorts[i].kmN++;
  }
})); } catch (e) { log("tech FAILED " + e.message); failed.push("tech"); }
// 4. ownership records per car (log starts 2017: a floor, but comparable between models)
const seen = new Map();
try { log("owners: " + await scan(ID.owners, "mispar_rechev", rows => { for (const r of rows) { const k = Number(r.mispar_rechev); seen.set(k, (seen.get(k) || 0) + 1); }; })); } catch (e) { log("owners FAILED " + e.message); failed.push("owners"); }
for (const [p, n] of seen) { const i = plate.get(p); if (i !== undefined) { cohorts[i].own += n; cohorts[i].ownN++; } }
// 5. open recalls (cars with at least one)
const rc = new Set();
try { log("recall: " + await scan(ID.recall, "MISPAR_RECHEV", rows => { for (const r of rows) rc.add(Number(r.MISPAR_RECHEV)); })); } catch (e) { log("recall FAILED " + e.message); failed.push("recall"); }
for (const p of rc) { const i = plate.get(p); if (i !== undefined) cohorts[i].rec++; }

// output: every spelling (50+ cars, on the road or off it) of a model that has 500 on the road (keptNames in model-versions.mjs), and model years of 10+ cars.
// Until 1/2027 a spelling needed 500 cars and a year 100, and 25 model pages missed 5% of their cars or more
const models = {}, makers = {}, all = new Map();   // all: the cars of a name on the road and off it. A name with none on the road takes its maker's name by the code
for (const c of cohorts) makers[c.cd] ||= c.name;
for (const c of cohorts) { const k = c.cd + "|" + c.model, m = (models[k] ||= {name: c.name || makers[c.cd], total: 0, y: {}}); m.total += c.n; all.set(k, (all.get(k) || 0) + c.n + c.c); if (c.n + c.c >= 10) m.y[c.y] = [c.n, c.c, c.kmN >= 30 ? Math.round(c.kmSum / c.kmN / 100) * 100 : null, c.ownN >= 30 ? +(c.own / c.ownN).toFixed(2) : null, c.n ? +(c.rec / c.n * 1000).toFixed(1) : 0, c.n >= 100 ? Math.round(c.fleet / c.n * 100) : null]; }
const kept = keptNames(Object.entries(models).map(([k, m]) => { const i = k.indexOf("|"); return {id: k, maker: makers[k.slice(0, i)] || k, name: k.slice(i + 1), total: m.total, all: all.get(k)}; }), loadNames().base);
const keep = Object.fromEntries(Object.entries(models).filter(([k, m]) => kept.has(k) && Object.keys(m.y).length));
// br: the figures of each maker's page (brandFigures), of all its cars. Until 1/2027 a page added up the names kept above and the cancelled cars whose model the register names:
// the Subaru page said 45,401 cars off the road, and the registers hold 132,933 since they began, 38,925 of them of model year 2000 on; the Audi page said 3,844 cars of 2017, of 4,153
const years = {}, nat = {};
const put = (cd, y, k, n) => { const l = makeOf(makers[cd] || ""); for (const o of l ? [nat, years[l] ||= {}] : [nat]) (o[y] ||= {act: 0, off: 0, rec: 0})[k] += n; };
for (const c of cohorts) { put(c.cd, c.y, "act", c.n); put(c.cd, c.y, "rec", c.rec); }
for (const [k, n] of gone) { const i = k.indexOf("|"); put(k.slice(0, i), Number(k.slice(i + 1)), "off", n); }
const br = Object.fromEntries(Object.entries(years).map(([l, y]) => [l, brandFigures(y, nat)]).filter(([, b]) => b.act >= 1000));
// yr: the same count of all makers together by model year, [on the road, off it, on the road with an open recall]; 0: the years before FIRST together. The open statistics
// (open-stats.mjs) say how much of a model year has left the road, and the names kept above miss the models that are hardly met any more
const yr = {}; for (const [y, t] of Object.entries(nat)) { const o = yr[Number(y) >= FIRST ? y : 0] ||= [0, 0, 0]; o[0] += t.act; o[1] += t.off; o[2] += t.rec; }
// same: which of these names are one model, for the car page (the table of model-versions.mjs)
const res = {updated: new Date().toISOString().slice(0, 10), cols: ["active", "offRoad", "kmAvg", "ownRecords", "recallsPer1000", "fleetPct"], m: keep, br, yr, same: sameOf(keep, loadNames().base, n => brandLabel(makeOf(n)))};

// sanity gate, as catalog-build.mjs does: a failed stage left zeros or nulls (0 open recalls for every model in the app, the model pages and the magazine).
// Compared with the published file by column name. Thresholds are loose on purpose: between the published versions (2026-10-05, 10-06, 10-15)
// the model count did not move, the km and ownership shares moved under 1%, the cohorts with open recalls grew 403 -> 414 -> 439, and the cars
// off the road (the cancel registers only grow) 816161 -> 816582 -> 819617.
const problems = failed.map(f => `stage ${f} failed`);
const shape = j => {
  const c = n => j.cols.indexOf(n), rows = Object.values(j.m).flatMap(m => Object.values(m.y)), share = i => i < 0 || !rows.length ? null : rows.filter(r => r[i] != null && r[i] !== 0).length / rows.length;
  return {models: Object.keys(j.m).length, km: share(c("kmAvg")), own: share(c("ownRecords")), off: share(c("offRoad")), offSum: c("offRoad") < 0 ? null : rows.reduce((s, r) => s + (r[c("offRoad")] || 0), 0), rec: c("recallsPer1000") < 0 ? null : rows.filter(r => r[c("recallsPer1000")] > 0).length};
};
let prev = null; try { prev = JSON.parse(fs.readFileSync("modelstats.json", "utf8")); } catch {}
let val = null; try { val = JSON.parse(fs.readFileSync("out/val.json", "utf8")); } catch {}
if (val || (prev && prev.val)) res.val = val || prev.val;
const cur = shape(res);
if (!cur.models) problems.push("no models");
if (Object.keys(br).length < 30) problems.push(`${Object.keys(br).length} makers with 1,000 cars on the road`);
if (prev && prev.m && prev.cols) {
  const was = shape(prev);
  if (cur.models < 0.9 * was.models) problems.push(`${cur.models} models, ${was.models} before`);
  for (const [k, what] of [["km", "cohorts with a typical km"], ["own", "cohorts with ownership records"], ["off", "cohorts with cars off the road"]])
    if (was[k] && cur[k] < 0.75 * was[k]) problems.push(`${what}: ${(cur[k] * 100).toFixed(1)}%, ${(was[k] * 100).toFixed(1)}% before`);
  if (was.offSum && cur.offSum < 0.9 * was.offSum) problems.push(`cars off the road: ${cur.offSum}, ${was.offSum} before`);
  if (was.rec && cur.rec < 0.5 * was.rec) problems.push(`cohorts with open recalls: ${cur.rec}, ${was.rec} before`);
}
if (problems.length) {
  for (const p of problems) console.log(`::${process.env.SKIP_GATE === "1" ? "warning" : "error"}::modelstats.json check: ${p}`);
  if (process.env.SKIP_GATE !== "1") { log("not written: the published modelstats.json stays. If the change is real, re-run with skip_gate."); process.exit(1); }
}
fs.mkdirSync("out", {recursive: true});
fs.writeFileSync("out/modelstats.json", JSON.stringify(res));
log(`models kept ${Object.keys(keep).length}, size ${(JSON.stringify(res).length / 1024).toFixed(0)} KB, cohorts ${cohorts.length}`);
const ex = keep["413|COROLLA"]; if (ex) console.log("Corolla sample", JSON.stringify(ex).slice(0, 700));
