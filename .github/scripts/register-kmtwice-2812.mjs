// Does the range «צפוי היום» beside the dashboard's km hold? (data thread, 28.12.2026; a probe, never for main)
// Cars tested again since the last vanished-cars run have two readings: the one in that run's own saved state (km-latest, details), and today's in the ministry's tests
// register. The page's rule is asked at the second test with the first one's reading, exactly as a buyer asks it. Read only; plates stay in memory; the log holds counts only.
import fs from "node:fs"; import zlib from "node:zlib"; import path from "node:path"; import {REC} from "./vanished.mjs"; import {decode} from "./km-history.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`), DIR = process.env.DIR || "vanished-state";
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad"}, hits = []; let calls = 0;
const FAKE = process.env.TRUTH_FAKE ? JSON.parse(fs.readFileSync(process.env.TRUTH_FAKE)) : null;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { calls++;
    if (FAKE) { const all = FAKE[params.resource_id] || [], o = Number(params.offset || 0); return {total: all.length, records: all.slice(o, o + Number(params.limit))}; }
    for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < 52) break; await new Promise(r => setTimeout(r, 250)); } hits.push(Date.now());
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
async function scan(name, fields, f) { const id = ID[name], total = (await call({resource_id: id, limit: "0"})).total; let next = 0, n = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < total) { const off = next; next += PAGE; const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length; } }));
  log(`${name}: ${n} of ${total} rows, ${calls} questions`); if (n < total * .999) throw new Error(`${name}: only ${n} of ${total}`); }
const D0 = Date.UTC(1990, 0, 1), YR = 365.25, dayOf = s => { const t = Date.parse(String(s || "").slice(0, 10)); return isNaN(t) ? 0 : Math.round((t - D0) / 864e5); };
const ls = f => fs.existsSync(path.join(DIR, f)); if (!ls("km-latest.bin.gz") || !ls("details.bin.gz")) { console.log("no saved state here:", fs.existsSync(DIR) ? fs.readdirSync(DIR).join(" ") : "nothing"); process.exit(0); }
const old = decode(zlib.gunzipSync(fs.readFileSync(path.join(DIR, "km-latest.bin.gz")))), det = zlib.gunzipSync(fs.readFileSync(path.join(DIR, "details.bin.gz"))); let last = {}; try { last = JSON.parse(fs.readFileSync(path.join(DIR, "km-last.json"))); } catch {}
log(`the saved state of ${last.date || "?"}: ${old.size} readings, ${det.length / REC} cars`);
const find = p => { let a = 0, b = det.length / REC; while (a < b) { const m = (a + b) >> 1; if (det.readUInt32LE(m * REC) < p) a = m + 1; else b = m; } return a * REC < det.length && det.readUInt32LE(a * REC) === p ? a * REC : -1; };
const now = new Map(); await scan("tech", "mispar_rechev,kilometer_test_aharon", r => { const p = Number(r.mispar_rechev), km = Number(r.kilometer_test_aharon) || 0, o = old.get(p); if (km > 0 && o && o[0] !== km) now.set(p, [km, 0]); });
log(`another reading than the saved one: ${now.size}`);
await scan("active", "mispar_rechev,mivchan_acharon_dt", r => { const x = now.get(Number(r.mispar_rechev)); if (x) x[1] = dayOf(r.mivchan_acharon_dt); });
const why = {}, inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; }, C = [];
for (const [p, [km2, d2]] of now) { const [km1, d1] = old.get(p), o = find(p); if (o < 0) { inc(why, "no details"); continue; }
  if (String.fromCharCode(det[o + 20]).trim().toUpperCase() !== "P") { inc(why, "not a private car"); continue; }
  const rm = det.readUInt16LE(o + 18); if (!rm || !d1 || !d2) { inc(why, "a date is missing"); continue; }
  const road = Math.round((Date.UTC(Math.floor(rm / 12), rm % 12, 1) - D0) / 864e5), a = (d1 - road) / YR, s = (d2 - d1) / YR;
  if (d2 <= d1) { inc(why, "the same test day, or an earlier one"); continue; } if (Math.abs(d1 - road) < 60) { inc(why, "the first reading is the delivery's"); continue; }
  if (a < .5) { inc(why, "first test under half a year"); continue; } if (km1 >= 7e5 || km1 / a >= 1e5 || a >= 2 && km1 < 100 || km2 >= 7e5) { inc(why, "a slip of the keyboard"); continue; }
  inc(why, "two readings"); C.push([km1, km2, a, s, Math.round(km1 / a / 100) * 100]); }
log("kinds: " + JSON.stringify(why));
// the page's rule (kmJudge, 28.12.2026): what it says of the second reading, typed on that day
const kmTyp = a => a <= 3 ? 20000 * a : 60000 + 13500 * (a - 3);
const OLD = {c: 1, l: .5, h: .5, m: 3000}, NEW = {c: 1, l: .7, h: .8, m: 3000};
function judge([base, km, a, since, pace], q = OLD) { const drive = pace * since, yr = (km - base) / Math.max(since, 1 / 12);
  if (km > base + 5000 && yr > Math.max(1e5, pace * 3)) return "typo"; if (km < base - 500) return "below"; if (km < base) return "round";
  const mid = drive * q.c, lo = Math.floor(Math.max(base, base + mid - Math.max(mid * q.l, q.m)) / 1000) * 1000, hi = Math.ceil((base + mid + Math.max(mid * q.h, q.m)) / 1000) * 1000;
  return km < lo ? "low" : km > hi ? "high" : "in"; }
const pct = (n, t) => t ? (n / t * 100).toFixed(1) : "-", q = (L, x) => { const S = [...L].sort((m, n) => m - n); return S.length ? S[Math.min(S.length - 1, Math.floor(x * S.length))] : NaN; };
const ages = [["under 2.5", 0, 2.5], ["2.5-3.5", 2.5, 3.5], ["3.5-5", 3.5, 5], ["5-7", 5, 7], ["7 and more", 7, 99]], sins = [["under 6 months", 0, .5], ["6-10 months", .5, .84], ["10-14 months", .84, 1.17], ["14-24 months", 1.17, 2], ["over 2 years", 2, 99]];
const words = (L, r) => { const o = {}; for (const c of L) inc(o, judge(c, r)); return ["low", "in", "high", "typo", "round", "below"].map(k => `${k} ${pct(o[k] || 0, L.length)}`).join("  "); };
for (const [name, RULE] of [["until 28.12.2026, half to one and a half", OLD], ["the coming version, .3 to 1.8", NEW]]) {
console.log(`\nTHE PAGE'S RULE at the second test, ${name}: ${C.length} cars\n  all: ${words(C, RULE)}`);
for (const [t, f, g] of ages) { const L = C.filter(c => c[2] >= f && c[2] < g); if (L.length > 99) console.log(`  age at the first reading ${t} (${L.length}): ${words(L, RULE)}`); }
for (const [t, f, g] of sins) { const L = C.filter(c => c[3] >= f && c[3] < g); if (L.length > 99) console.log(`  between the readings ${t} (${L.length}): ${words(L, RULE)}`); }
for (const [f, g] of [[0, 7000], [7000, 13000], [13000, 19000], [19000, 26000], [26000, 1e5]]) { const L = C.filter(c => c[4] >= f && c[4] < g); if (L.length > 99) console.log(`  pace ${f}-${g} (${L.length}): ${words(L, RULE)}`); }
{ const w = C.map(c => { const d = c[4] * c[3], lo = c[0] + Math.max(0, Math.min(d * (1 - RULE.l), d - 3000)), hi = c[0] + Math.max(d * (1 + RULE.h), d + 3000); return hi - lo; }).sort((x, y) => x - y); console.log(`  how wide the range is, km: middle ${Math.round(w[w.length >> 1] / 100) * 100}, nine of ten under ${Math.round(w[Math.floor(w.length * .9)] / 100) * 100}`); } }
const P = C.filter(c => c[3] >= .75 && c[3] < 1.6 && c[1] >= c[0] && (c[1] - c[0]) / c[3] < 1e5), R = c => (c[1] - c[0]) / (c[4] * c[3]), Y = c => (c[1] - c[0]) / c[3];
console.log(`\nTHE DRIVE AFTER THE FIRST TEST as a share of the pace until it, ${P.length} cars with 9-19 months between: 5% 10% 25% 50% 75% 90% 95%`);
const row = (t, L, f) => { if (L.length > 99) console.log(`  ${t} (${L.length}): ${[.05, .1, .25, .5, .75, .9, .95].map(x => { const v = f(L, x); return v; }).join("  ")}`); }, rr = (L, x) => q(L.map(R), x).toFixed(2), yy = (L, x) => Math.round(q(L.map(Y), x) / 100) * 100;
row("all", P, rr); for (const [t, f, g] of ages) row(t, P.filter(c => c[2] >= f && c[2] < g), rr);
console.log("\nby the pace until the first test, km a year: the share, and the km a year after it");
for (const [f, g] of [[0, 4000], [4000, 7000], [7000, 10000], [10000, 13000], [13000, 16000], [16000, 19000], [19000, 22000], [22000, 26000], [26000, 32000], [32000, 45000], [45000, 1e5]]) { const L = P.filter(c => c[4] >= f && c[4] < g); row(`${f}-${g}`, L, rr); row(`   km a year after`, L, yy); }
const fit = L => { const n = L.length, mx = L.reduce((s, c) => s + c[4], 0) / n, my = L.reduce((s, c) => s + Y(c), 0) / n; let a = 0, b = 0; for (const c of L) { a += (c[4] - mx) * (Y(c) - my); b += (c[4] - mx) ** 2; } return `after = ${Math.round(my - a / b * mx)} + ${(a / b).toFixed(2)} x pace, mean before ${Math.round(mx)}, after ${Math.round(my)}`; };
console.log("\nstraight lines"); console.log("  all: " + fit(P)); for (const [t, f, g] of ages) { const L = P.filter(c => c[2] >= f && c[2] < g); if (L.length > 99) console.log(`  ${t}: ${fit(L)}`); }
console.log("\nother rules, all intervals: middle x pace, down, up, at least"); 
for (const c of [1, .9, .8, .75, .7]) for (const [l, h] of [[.5, .5], [.6, .6], [.6, .8], [.65, .9], [.7, 1], [.75, 1], [.8, 1.2]]) for (const m of [3000]) console.log(`  ${c} -${l} +${h} (${(c * (1 - l)).toFixed(2)}-${(c * (1 + h)).toFixed(2)}): ${words(C, {c, l, h, m})}`);
const neg = C.filter(c => c[1] < c[0]); console.log(`\na lower reading than the test before: ${neg.length} of ${C.length} (${pct(neg.length, C.length)}%); up to 500 km ${neg.filter(c => c[0] - c[1] <= 500).length}, up to 5,000 ${neg.filter(c => c[0] - c[1] <= 5000).length}, more ${neg.filter(c => c[0] - c[1] > 5000).length}`);
log("done");
