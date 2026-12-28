// What do private cars drive by their age at the last test, and how many of a hundred get each word of the km finding (data thread, 28.12.2026; a probe, never for main).
// Every private car of the active register with a reading in the tests register. Counts only: no plate is printed, kept or written.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad"}, hits = []; let calls = 0;
const FAKE = process.env.TRUTH_FAKE ? JSON.parse(fs.readFileSync(process.env.TRUTH_FAKE)) : null;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { calls++;
    if (FAKE) { const all = FAKE[params.resource_id] || [], o = Number(params.offset || 0); return {total: all.length, records: all.slice(o, o + Number(params.limit))}; }
    for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < 52) break; await new Promise(r => setTimeout(r, 250)); } hits.push(Date.now());
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
async function scan(name, fields, f) { const id = ID[name], total = (await call({resource_id: id, limit: "0"})).total; let next = 0, n = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < total) { const off = next; next += PAGE; const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length; } }));
  log(`${name}: ${n} of ${total} rows, ${calls} questions`); if (n < total * .999) throw new Error(`${name}: only ${n} of ${total}`); return n; }
const S = v => String(v ?? "").trim(), E = v => !S(v), DAY = 864e5;
const toD = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(S(s)); return m && +m[1] > 1900 ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const ym = s => { const m = /^(\d{4})-?(\d{1,2})/.exec(S(s)); return m && +m[2] >= 1 && +m[2] <= 12 ? new Date(+m[1], +m[2] - 1, 1) : null; };
const monthsB = (a, b) => (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + (b.getDate() - a.getDate()) / 30;
// plates are held in memory only, in sorted arrays
function table(cap, cols) { let n = 0, order = null; const p = new Int32Array(cap), c = cols.map(() => new Int32Array(cap));
  return {add(plate, vals) { if (n < cap) { p[n] = plate; vals.forEach((v, i) => { c[i][n] = v; }); n++; } }, size: () => n, seal() { const ix = Float64Array.from({length: n}, (_, i) => p[i] * 8388608 + i).sort(); order = Int32Array.from(ix, v => v % 8388608); },
    find(plate) { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (p[order[m]] < plate) a = m + 1; else b = m; } return a < n && p[order[a]] === plate ? c.map(x => x[order[a]]) : null; }}; }
const words = [""], wid = new Map([["", 0]]), W = s => { s = S(s); if (!wid.has(s)) { wid.set(s, words.length); words.push(s); } return wid.get(s); };
const tech = table(4000000, ["km", "origin", "first"]);
await scan("tech", "mispar_rechev,kilometer_test_aharon,mkoriut_nm,rishum_rishon_dt", r => { const f = toD(r.rishum_rishon_dt); tech.add(Number(r.mispar_rechev), [Math.min(2e9, Number(r.kilometer_test_aharon) || 0), W(r.mkoriut_nm), f ? Math.round(f / DAY) : 0]); }); tech.seal();
const KMB = 2500, RB = .025, out = {when: new Date().toISOString().slice(0, 10), n: {}, age: {}, orig: {}, by: {}}, inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const typ = a => a <= 3 ? 20400 * a : 61200 + 13700 * (a - 3);
await scan("active", "mispar_rechev,sug_degem,tozeret_cd,kinuy_mishari,shnat_yitzur,moed_aliya_lakvish,mivchan_acharon_dt", r => {
  if (S(r.sug_degem).toUpperCase() !== "P") return; inc(out.n, "private");
  const t0 = tech.find(Number(r.mispar_rechev)); if (!t0) return inc(out.n, "not in the tests register");
  const [km, o, f] = t0; if (!(km > 0)) return inc(out.n, "no reading");
  const t = toD(r.mivchan_acharon_dt), road = ym(r.moed_aliya_lakvish), y = Number(r.shnat_yitzur), born = y > 1900 ? new Date(y, 6, 1) : null, origin = words[o], used = /משומש/.test(origin), first = f ? new Date(f * DAY) : null;
  if (!t) return inc(out.n, "no test date"); const near = d => !!d && Math.abs(t - d) < 60 * DAY;
  if (!used && (near(first) || near(road))) return inc(out.n, "a delivery reading");
  const s = used ? born : road || born, a = s && t > s ? monthsB(s, t) / 12 : 0;
  if (km >= 7e5 || a >= .5 && km / a >= 1e5 || a >= 2 && km < 100) return inc(out.n, "a slip of the keyboard"); if (a < .5) return inc(out.n, "under half a year");
  inc(out.n, "with a pace");
  const kind = /השכר/.test(origin) && !/החכר/.test(origin) ? "rental" : /החכר/.test(origin) ? "lease" : /לנהיגה/.test(origin) ? "school" : used ? "used import" : E(origin) ? "private" : "other", q = Math.round(km / a / 100) * 100 / 15000, old = q >= 1.6 ? 3 : q >= 1.25 ? 2 : q <= .5 ? 0 : 1;
  // by the age, in tenths of a year: how many, the sum of km, the old word, and the readings in steps of 2,500 km
  const g = out.age[Math.floor(a * 10)] ||= {n: 0, km: 0, a: 0, old: [0, 0, 0, 0], h: {}}; g.n++; g.km += km; g.a += a; g.old[old]++; inc(g.h, Math.floor(km / KMB));
  const k = out.orig[kind + "|" + Math.floor(a * 2) / 2] ||= [0, 0, 0]; k[0]++; k[1] += km; k[2] += a;
  // by maker, name and model year: how many, the sum of km and of the years, the share of the typical km in steps of 0.025, and the old word
  const m = out.by[Number(r.tozeret_cd) + "|" + S(r.kinuy_mishari).toUpperCase() + "|" + y] ||= {n: 0, km: 0, a: 0, h: {}}; m.n++; m.km += km; m.a += a; inc(m.h, Math.min(400, Math.floor(km / typ(a) / RB + 1e-9)) + "|" + old);
});
for (const g of Object.values(out.age)) g.a = +g.a.toFixed(1); for (const m of Object.values(out.by)) m.a = +m.a.toFixed(1); for (const k of Object.values(out.orig)) k[2] = +k[2].toFixed(1);
// a kind of car with fewer than 20 of them is not written by its name
const few = {n: 0, km: 0, a: 0, h: {}, kinds: 0}; for (const [k, m] of Object.entries(out.by)) if (m.n < 20) { few.n += m.n; few.km += m.km; few.a += m.a; few.kinds++; for (const [i, n] of Object.entries(m.h)) inc(few.h, i, n); delete out.by[k]; } few.a = +few.a.toFixed(1); out.few = few;
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/km.json", JSON.stringify(out));
console.log(JSON.stringify(out.n)); const T = out.n["with a pace"], old = [0, 0, 0, 0]; for (const g of Object.values(out.age)) g.old.forEach((x, i) => { old[i] += x; });
console.log(`today's words of ${T} cars: low ${(old[0] / T * 100).toFixed(1)}%, fair ${(old[1] / T * 100).toFixed(1)}%, high ${(old[2] / T * 100).toFixed(1)}%, very high ${(old[3] / T * 100).toFixed(1)}%`);
for (let y = 1; y < 12; y++) { const L = Object.entries(out.age).filter(([k]) => Math.floor(k / 10) === y).map(([, g]) => g), n = L.reduce((s, g) => s + g.n, 0), km = L.reduce((s, g) => s + g.km, 0), a = L.reduce((s, g) => s + g.a, 0); if (n) console.log(`${y} years: ${n} cars, mean age ${(a / n).toFixed(2)}, mean ${Math.round(km / n)} km, against the line ${(km / n / typ(a / n)).toFixed(3)}`); }
log("done");
