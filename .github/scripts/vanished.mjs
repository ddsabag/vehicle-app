// Vanished cars (data thread, 11.11.2026; Dudu "תבנה את הבוט שאוסף"): a plate that leaves the active register without moving to an inactive or a
// final-cancel register is gone from the ministry's open data with no word why. The inactive register says it holds only cars that are "not
// stolen", so many of these may be stolen cars; some may be withheld for other reasons. This bot keeps the last details the active register showed
// for each such car, so a later app version can say "ייתכן" and show what the register said until then (not before 22.11, and never "stolen").
// Twice a week on a runner. Nothing readable goes to the public repository (constitution rules 10-11):
//   REPO (a clone of the private luchit-history)       vanished/list.json  {plate: {gone, seen, rec}} for the cars still gone, one car a line
//   DIR (an Actions cache of main)                      details.bin.gz  every active car's compact record at the last run (REC bytes each, by plate)
//                                                        last.json       {date, cars}
//                                                        vanished.json   the list again, only while its copy in REPO failed: a pull request from a
//                                                        fork can read a cache of main, so the workflow takes it out once the private copy stands
//   OUT (the vanished-data branch, public)              vanished.enc.json  vanished.json encrypted with .github/seo-data.pub.pem (data thread decrypts)
//                                                        meta.json          counts only
// A lost cache (24.12.2026): the list comes back from the private copy, a new snapshot is taken, and the alert router tells which days were not
// compared. Until then such a run ended green and wrote an empty list over the good one. Neither the cache nor the copy = stop, red, before the
// long read; so does a private repository that did not answer when the cache holds no list. BASELINE=true starts again from nothing.
//   node vanished.mjs            node vanished.mjs selftest (offline)
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib";
import { encrypt } from "./camp-data.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now();
const log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const INACTIVE = ["f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", "6f6acd03-f351-4a8f-8ecf-df792f4f573a"];
const CANCEL = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const FIELDS = "mispar_rechev,tozeret_cd,degem_cd,sug_degem,shnat_yitzur,tzeva_cd,mivchan_acharon_dt,tokef_dt,moed_aliya_lakvish";

// one car in REC bytes: plate u32, maker u16, model u32, year u16, colour u16, last test u16, licence u16 (days from 1990-01-01), on the road u16
// (month index), model type u8 (P, M, ...)
export const REC = 25;
const D0 = Date.UTC(1990, 0, 1);
const day = s => { const t = Date.parse(String(s || "").slice(0, 10)); return isNaN(t) ? 0 : Math.max(0, Math.min(65535, Math.round((t - D0) / 864e5))); };
const unday = n => n ? new Date(D0 + n * 864e5).toISOString().slice(0, 10) : "";
const mon = s => { const m = /^(\d{4})-(\d{1,2})/.exec(String(s || "")); return m ? +m[1] * 12 + +m[2] - 1 : 0; };
const unmon = n => n ? `${Math.floor(n / 12)}-${n % 12 + 1}` : "";
const u = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : 0; };
export function pack(r, buf, o) {
  buf.writeUInt32LE(u(r.mispar_rechev, 4294967295), o); buf.writeUInt16LE(u(r.tozeret_cd, 65535), o + 4); buf.writeUInt32LE(u(r.degem_cd, 4294967295), o + 6);
  buf.writeUInt16LE(u(r.shnat_yitzur, 65535), o + 10); buf.writeUInt16LE(u(r.tzeva_cd, 65535), o + 12); buf.writeUInt16LE(day(r.mivchan_acharon_dt), o + 14);
  buf.writeUInt16LE(day(r.tokef_dt), o + 16); buf.writeUInt16LE(mon(r.moed_aliya_lakvish), o + 18); buf[o + 20] = String(r.sug_degem || " ").charCodeAt(0) & 255;
  buf.fill(0, o + 21, o + REC);
}
export const unpack = (buf, o) => ({ tozeret_cd: buf.readUInt16LE(o + 4), degem_cd: buf.readUInt32LE(o + 6), shnat_yitzur: buf.readUInt16LE(o + 10),
  tzeva_cd: buf.readUInt16LE(o + 12), mivchan_acharon_dt: unday(buf.readUInt16LE(o + 14)), tokef_dt: unday(buf.readUInt16LE(o + 16)),
  moed_aliya_lakvish: unmon(buf.readUInt16LE(o + 18)), sug_degem: String.fromCharCode(buf[o + 20]).trim() });
// records sorted by plate, so last run's file is read in one pass
export function sortRecs(buf, n) {
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => buf.readUInt32LE(a * REC) - buf.readUInt32LE(b * REC));
  const out = Buffer.alloc(n * REC); idx.forEach((i, k) => buf.copy(out, k * REC, i * REC, i * REC + REC)); return out;
}

// the comparison itself: last run's records, this run's plates, the other registers' plates, and the cars still gone
export function compare({ prev, cur, elsewhere, vanished, today, prevDate }) {
  let left = 0, back = 0;
  for (const p of Object.keys(vanished)) if (cur.has(Number(p)) || elsewhere.has(Number(p))) { delete vanished[p]; back++; }   // 22.11 audit: back on the road, or now in an inactive or cancel register (no longer "gone with no word")
  if (prev) for (let o = 0; o + REC <= prev.length; o += REC) {
    const p = prev.readUInt32LE(o);
    if (!p || cur.has(p) || elsewhere.has(p) || vanished[p]) continue;
    vanished[p] = { gone: today, seen: prevDate, rec: unpack(prev, o) }; left++;
  }
  return { left, back };
}

// the list in the private repository: one car a line, so a run adds and removes only its own lines there
export const listText = (updated, cars) => `{"updated":${JSON.stringify(updated)},"cars":{\n${Object.keys(cars).sort((a, b) => a - b).map(p => `${JSON.stringify(p)}:${JSON.stringify(cars[p])}`).join(",\n")}\n}}\n`;
// what a run starts from: the newer of the two lists (the cache's own when they are of one day), and whether the days since the last run can be compared at all
export function start({ last, prev, list, kept, baseline, repo = true }) {
  const own = list && last ? { at: last.date, cars: list } : null, priv = kept && kept.cars && kept.updated ? { at: kept.updated, cars: kept.cars } : null;
  const use = own && priv ? (priv.at > own.at ? priv : own) : own || priv;
  if (!use && !repo) return { stop: "the list of vanished cars is in the private repository, and it did not answer: stopped, nothing was changed and the next run tries again. If this comes back, look at the HISTORY_TOKEN secret" };
  if (!use && !baseline) return { stop: "no list of vanished cars, neither in the Actions cache nor in the private repository: stopped, so the published list is not replaced by an empty one. A new start is asked for by hand (the baseline input)" };
  return { cars: use ? use.cars : {}, lost: use && !prev ? use.at : "" };
}

async function call(params, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + "?" + new URLSearchParams(params), { signal: AbortSignal.timeout(120000) }); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
  throw new Error("failed " + JSON.stringify(params).slice(0, 100));
}
async function scan(id, fields, f) {
  let n = 0;
  for (let off = 0; ; off += PAGE) {
    const r = await call({ resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields });
    for (const x of r.records) f(x); n += r.records.length;
    // a short page is the end only when no row lies past it (one more row is asked for there); the dataset's own total is no measure: for the
    // price list it is an estimate (130,885 on 24.10.2026, while every read ends at its 102,116 rows), and a gate on it fails good reads
    if (r.records.length < PAGE) {
      // a half-read register would look like thousands of cars vanishing: refuse to continue
      const more = await call({ resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id" });
      if (more.records.length) throw new Error(`${id}: the read stopped after ${n} rows, and the register goes on`);
      break;
    }
  }
  return n;
}

async function run() {
  const DIR = process.env.DIR || "vanished-state", OUT = process.env.OUT || "vanished-out", today = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(DIR, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
  const rd = f => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return null; } };
  const REPO = process.env.REPO || "", KEPT = REPO && path.join(REPO, "vanished", "list.json");
  const last = rd("last.json"), prev = last && fs.existsSync(path.join(DIR, "details.bin.gz")) ? zlib.gunzipSync(fs.readFileSync(path.join(DIR, "details.bin.gz"))) : null;
  let kept = null; try { kept = JSON.parse(fs.readFileSync(KEPT, "utf8")); } catch {}
  const from = start({ last, prev, list: rd("vanished.json"), kept, baseline: process.env.BASELINE === "true", repo: !!REPO && fs.existsSync(REPO) });
  if (from.stop) { console.log("::error::" + from.stop); process.exit(1); }
  const vanished = from.cars;
  log(prev ? `last run ${last.date}: ${last.cars} cars` : from.lost ? `the Actions cache is gone: the list of ${from.lost} came back from the private repository, and this run takes a new snapshot` : "a new start, asked for by hand");
  // 1. the active register, every car's record
  let buf = Buffer.alloc(5e6 * REC), n = 0; const cur = new Set();
  log("active rows " + await scan(ACTIVE, FIELDS, r => {
    const p = Number(r.mispar_rechev); if (!(p > 0) || cur.has(p)) return;
    if ((n + 1) * REC > buf.length) { const b = Buffer.alloc(buf.length * 1.5); buf.copy(b); buf = b; }
    cur.add(p); pack(r, buf, n * REC); n++;
  }) + ", cars " + n);
  if (n < 3e6) throw new Error("active register too small (" + n + "), not trusting this run");
  // 2. the other registers, plates only: a car there left the road the usual way
  const elsewhere = new Set();
  for (const id of [...INACTIVE, ...CANCEL]) { const k = await scan(id, "mispar_rechev", r => elsewhere.add(Number(r.mispar_rechev))); log("other register rows " + k); if (!k) throw new Error(id + ": no rows read, not trusting this run"); }   // 22.11 audit: an empty read would make every car moved there look vanished
  // 3. compare and save
  const { left, back } = compare({ prev, cur, elsewhere, vanished, today, prevDate: last && last.date });
  const total = Object.keys(vanished).length;
  log(`vanished since the last run ${left}, back on the register ${back}, still vanished ${total}`);
  fs.writeFileSync(path.join(DIR, "details.bin.gz"), zlib.gzipSync(sortRecs(buf, n), { level: 6 }));
  fs.writeFileSync(path.join(DIR, "vanished.json"), JSON.stringify(vanished));
  fs.writeFileSync(path.join(DIR, "last.json"), JSON.stringify({ date: today, cars: n }));
  fs.writeFileSync(path.join(OUT, "vanished.enc.json"), JSON.stringify(encrypt(vanished, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
  fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify({ updated: today, baseline: !prev, left, back, vanished: total }) + "\n");
  if (REPO && fs.existsSync(REPO)) { fs.mkdirSync(path.dirname(KEPT), { recursive: true }); fs.writeFileSync(KEPT, listText(today, vanished)); }
  log("written");
  if (from.lost) await tell("state", `בוט הנעלמים איבד את הזיכרון ב-GitHub והמשיך לבד: רשימת הרכבים שוחזרה מהמאגר הפרטי. רכבים שירדו מהמרשם מאז ${from.lost.split("-").reverse().join(".")} ועד היום לא נספרו.`);
}

// the router's line (as km-history.mjs): the state came back by itself, or the private copy was not written; a good run closes both
async function tell(kind, text) {
  let router = null; try { router = await import("./alert.mjs"); } catch {}
  if (!router) return;
  try {
    if (kind === "resolve") await router.resolve(["vanished:copy"]);
    else await router.alert("summary", "vanished:" + kind, text, process.env.RUN_URL || "", { today: "silent", legacy: () => false });
  } catch (e) { console.log("router: " + e.message); }
}

function selftest() {
  let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
  const rows = [
    { mispar_rechev: 99000011, tozeret_cd: 413, degem_cd: 1234, sug_degem: "P", shnat_yitzur: 2025, tzeva_cd: 10, mivchan_acharon_dt: "2025-12-29T00:00:00", tokef_dt: "2027-01-01", moed_aliya_lakvish: "2025-1" },
    { mispar_rechev: 99000002, tozeret_cd: 100, degem_cd: 9, sug_degem: "M", shnat_yitzur: 2019, tzeva_cd: 3, mivchan_acharon_dt: "", tokef_dt: "2026-05-01", moed_aliya_lakvish: "2019-11" },
    { mispar_rechev: 99000003, tozeret_cd: 7, degem_cd: 70000, sug_degem: "P", shnat_yitzur: 2010, tzeva_cd: 1, mivchan_acharon_dt: "2024-02-02", tokef_dt: "2025-02-02", moed_aliya_lakvish: "2010-3" }];
  const b = Buffer.alloc(rows.length * REC); rows.forEach((r, i) => pack(r, b, i * REC));
  const s = sortRecs(b, rows.length);
  ok([0, 1, 2].map(i => s.readUInt32LE(i * REC)).join() === "99000002,99000003,99000011", "records sorted by plate");
  const r0 = unpack(s, 2 * REC);
  ok(r0.tozeret_cd === 413 && r0.degem_cd === 1234 && r0.shnat_yitzur === 2025 && r0.mivchan_acharon_dt === "2025-12-29" && r0.tokef_dt === "2027-01-01" && r0.moed_aliya_lakvish === "2025-1" && r0.sug_degem === "P", "a record keeps every field");
  ok(unpack(s, 0).mivchan_acharon_dt === "" && unpack(s, REC).degem_cd === 70000, "an empty date stays empty, a large model code fits");
  // 99000011 vanished, 99000003 moved to a final-cancel register, 99000002 still active; 999 was gone and came back
  const vanished = { 999: { gone: "2026-11-01", seen: "2026-10-28", rec: {} } };
  const c = compare({ prev: s, cur: new Set([99000002, 999]), elsewhere: new Set([99000003]), vanished, today: "2026-11-15", prevDate: "2026-11-11" });
  ok(c.left === 1 && c.back === 1 && Object.keys(vanished).join() === "99000011" && vanished[99000011].seen === "2026-11-11" && vanished[99000011].rec.shnat_yitzur === 2025, "a car gone to no register is kept, one gone elsewhere is not, one back leaves the list");
  const c2 = compare({ prev: s, cur: new Set([99000002]), elsewhere: new Set([99000003]), vanished, today: "2026-11-18", prevDate: "2026-11-15" });
  ok(c2.left === 0 && vanished[99000011].gone === "2026-11-15", "a car already on the list keeps the date it vanished");
  { const v3 = { 5: { gone: "x", seen: "y", rec: {} } }; const c3 = compare({ prev: null, cur: new Set(), elsewhere: new Set([5]), vanished: v3, today: "z" }); ok(!v3[5] && c3.back === 1, "a vanished car later found in an inactive or cancel register leaves the list"); }
  ok(compare({ prev: null, cur: new Set([1]), elsewhere: new Set(), vanished: {}, today: "x" }).left === 0, "no last run: a baseline, nothing vanished");
  // what a run starts from
  const A = { 7: { gone: "a" } }, B2 = { 8: { gone: "b" } }, L = { date: "2026-12-23", cars: 4 }, buf = Buffer.alloc(REC);
  const st = (o, want, m) => { const r = start(o); ok(want === "stop" ? !!r.stop : !r.stop && Object.keys(r.cars).join() === want[0] && r.lost === want[1], m); };
  st({ last: L, prev: buf, list: A, kept: null }, ["7", ""], "the cache is there: its own list, compared as always");
  st({ last: L, prev: buf, list: A, kept: { updated: "2026-12-23", cars: B2 } }, ["7", ""], "both of one day: the cache's list");
  st({ last: L, prev: buf, list: A, kept: { updated: "2026-12-27", cars: B2 } }, ["8", ""], "an older cache came back: the newer list, compared with the older snapshot");
  st({ last: null, prev: null, list: null, kept: { updated: "2026-12-23", cars: B2 } }, ["8", "2026-12-23"], "the cache is gone: the private list, and the days since it are told");
  st({ last: L, prev: null, list: A, kept: null }, ["7", "2026-12-23"], "the snapshot alone is gone: told too");
  st({ last: L, prev: buf, list: null, kept: { updated: "2026-12-23", cars: B2 } }, ["8", ""], "the list stands in the private repository alone: compared as always, and nothing is told");
  st({ last: L, prev: buf, list: null, kept: null, repo: false }, "stop", "the private repository did not answer and the cache holds no list: stopped");
  st({ last: L, prev: buf, list: null, kept: null, repo: false, baseline: true }, "stop", "a new start by hand does not run over a private repository that did not answer");
  st({ last: L, prev: buf, list: A, kept: null, repo: false }, ["7", ""], "it did not answer, and the last copy had failed too: the cache's list");
  st({ last: null, prev: null, list: null, kept: null }, "stop", "nothing at all: stopped, not an empty list");
  st({ last: null, prev: null, list: null, kept: { cars: null } }, "stop", "a broken private copy is no list");
  st({ last: null, prev: null, list: null, kept: null, baseline: true }, ["", ""], "a new start asked for by hand");
  const T = listText("2026-12-27", { 20: { rec: { a: 1 } }, 3: { rec: {} } });
  ok(JSON.parse(T).cars[20].rec.a === 1 && T.split("\n")[1].startsWith('"3"') && T.split("\n").length === 5 && JSON.parse(listText("x", {})).updated === "x", "the private copy: one car a line, by plate, and an empty one reads too");
  console.log(bad ? `selftest: ${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith("vanished.mjs")) { const a = process.argv[2]; if (a === "selftest") selftest(); else if (a === "tell") await tell(process.argv[3], process.argv[4]); else await run(); }
