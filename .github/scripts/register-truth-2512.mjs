// Four statements of the car page against evidence the page does not use (data thread, 25.12.2026, round 2; a probe, never for main). Counts only: no plate is printed, kept or written.
//   1. "may have been a taxi": the last two digits of the number. Are they special on the taxis of today, and are they on the cars the page calls former taxis?
//   2. "the licence is valid until" in place of "the test": is a km reading recorded (only a test records one), by months on the road and origin
//   3. the deduction inside the value: the origin column against the first line of the ownership log
//   4. recalls by model: the cars of the ministry's per-car list, by recall, model code and year, for a check of the name rule offline
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad", owners: "bb2355dc-9ec7-4f06-9c3f-3344672171da", recall: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93"};
const FAKE = process.env.TRUTH_FAKE ? (await import(process.env.TRUTH_FAKE)).rows : null, hits = []; let calls = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { calls++;
    if (FAKE) { const all = FAKE[params.resource_id] || [], o = Number(params.offset || 0); return {total: all.length, records: all.slice(o, o + Number(params.limit))}; }
    for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < 52) break; await new Promise(r => setTimeout(r, 250)); } hits.push(Date.now());
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
// a whole register, three pages at a time; the rows go to f in no particular order
async function scan(name, fields, f) { const id = ID[name], total = (await call({resource_id: id, limit: "0"})).total; let next = 0, n = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < total) { const off = next; next += PAGE; const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length; } }));
  log(`${name}: ${n} of ${total} rows, ${calls} questions`); if (n < total * .999) throw new Error(`${name}: only ${n} of ${total}`); return n; }
const S = v => String(v ?? "").trim(), ym = s => { const m = /^(\d{4})-?(\d{1,2})/.exec(S(s)); return m && +m[2] >= 1 && +m[2] <= 12 ? +m[1] * 12 + +m[2] - 1 : 0; }, inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const NOW = new Date(), nowM = NOW.getFullYear() * 12 + NOW.getMonth();
// a big table by plate: plates sorted once, then found by halves
function table(cap, cols) { let n = 0, order = null; const p = new Int32Array(cap), c = cols.map(() => new Int32Array(cap));
  return {add(plate, vals) { if (n < cap) { p[n] = plate; vals.forEach((v, i) => { c[i][n] = v; }); n++; } }, size: () => n, seal() { const ix = Float64Array.from({length: n}, (_, i) => p[i] * 8388608 + i).sort(); order = Int32Array.from(ix, v => v % 8388608); },
    find(plate) { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (p[order[m]] < plate) a = m + 1; else b = m; } const out = []; for (; a < n && p[order[a]] === plate; a++) out.push(c.map(x => x[order[a]])); return out; }}; }
const words = [], wid = new Map(), W = s => { s = S(s); if (!wid.has(s)) { wid.set(s, words.length); words.push(s); } return wid.get(s); }; W("");
const pub = new Map(); await scan("public", "mispar_rechev,sug_rechev_nm,bitul_cd,shnat_yitzur", r => { const p = Number(r.mispar_rechev), alive = S(r.bitul_cd) === "0"; if (alive || !pub.has(p)) pub.set(p, {k: S(r.sug_rechev_nm), alive, y: Number(r.shnat_yitzur) || 0}); });
const imp = new Set(); await scan("import", "mispar_rechev", r => imp.add(Number(r.mispar_rechev)));
const rec = new Map(); await scan("recall", "MISPAR_RECHEV,RECALL_ID,TAARICH_PTICHA", r => { const p = Number(r.MISPAR_RECHEV); if (!rec.has(p)) rec.set(p, new Set()); rec.get(p).add(Number(r.RECALL_ID)); });
const tech = table(4000000, ["km", "origin", "first"]); await scan("tech", "mispar_rechev,kilometer_test_aharon,mkoriut_nm,rishum_rishon_dt", r => tech.add(Number(r.mispar_rechev), [Number(r.kilometer_test_aharon) || 0, W(r.mkoriut_nm), ym(r.rishum_rishon_dt)])); tech.seal();
const own = table(8000000, ["when", "who"]); await scan("owners", "mispar_rechev,baalut_dt,baalut", r => own.add(Number(r.mispar_rechev), [Number(S(r.baalut_dt).replace(/\D/g, "").slice(0, 6)) || 0, W(r.baalut)])); own.seal();
const out = {when: NOW.toISOString().slice(0, 10), ends: {}, test: {}, value: {}, listed: {}, seen: {}};
const end = (g, p, road) => { const o = out.ends[g] ||= {n: 0, seven: new Array(100).fill(0), eight: new Array(100).fill(0), years: {}}; o.n++; (p >= 10000000 ? o.eight : o.seven)[p % 100]++; const y = road ? Math.floor(road / 12) : 0, e = p % 100 === 25 || p % 100 === 26; const q = o.years[y] ||= [0, 0]; q[0]++; if (e) q[1]++; };
await scan("active", "mispar_rechev,sug_degem,tozeret_cd,degem_cd,shnat_yitzur,moed_aliya_lakvish,horaat_rishum,tzeva_rechev,sug_delek_nm,ramat_gimur,kinuy_mishari,baalut,tokef_dt,mivchan_acharon_dt", r => {
  const p = Number(r.mispar_rechev), P = S(r.sug_degem) === "P", road = ym(r.moed_aliya_lakvish), pb = pub.get(p), t = tech.find(p)[0] || null, white = /לבן|שנהב/.test(S(r.tzeva_rechev)), diesel = /דיזל|סולר/.test(S(r.sug_delek_nm)) && !/חשמל/.test(S(r.sug_delek_nm)), no = !S(r.horaat_rishum), y = Math.floor(road / 12), named = /(^|[^A-Z])TAXI/i.test(S(r.ramat_gimur));
  inc(out.seen, P ? "private" : "commercial");
  // 1
  const taxiNow = pb && pb.alive && /מונית/.test(pb.k), busNow = pb && pb.alive && !taxiNow, rule = P && !pb && no && !t && !imp.has(p) && road >= 2013 * 12;
  const g = taxiNow ? "taxi of today" : busNow ? "other public vehicle of today" : pb ? "in the public register, struck off" : !P ? "commercial" : named ? "trim named TAXI" : rule && white && diesel ? "rule: white diesel, " + (y >= 2017 ? "from 2017" : "2013 to 2016") : rule && white && y >= 2017 ? "rule: white, other fuel, from 2017" : rule && diesel ? "rule: other colour, diesel" : rule && white ? "not called: white, other fuel, 2013 to 2016" : rule ? "not called: other colour, other fuel" : P && no && road >= 2013 * 12 ? "not called: no instruction, with a history or an import" : P && white && diesel && road >= 2013 * 12 ? "not called: white diesel with an instruction" : "other private";
  end(g, p, road);
  // 2
  if (P && road && nowM - road >= 0 && nowM - road <= 60 && !pb) { const o = t ? words[t[1]] : "", kind = !t ? "no row" : /השכר|החכר/.test(o) ? "fleet" : /משומש/.test(o) ? "used import" : /לנהיגה/.test(o) ? "school" : "private"; const last = ym(r.mivchan_acharon_dt), first = t ? t[2] : 0;
    inc(out.test, [kind, nowM - road, t && t[0] > 0 ? "km" : "no km", last && Math.abs(last - (first || road)) > 1 ? "test date" : "registration date", ym(r.tokef_dt) ? ym(r.tokef_dt) - road : "-"].join("|")); }
  // 3
  if (P && t) { const L = own.find(p).sort((a, b) => a[0] - b[0]), f = L[0], lag = f && t[2] ? (Math.floor(f[0] / 100) * 12 + f[0] % 100 - 1) - t[2] : null; inc(out.value, [words[t[1]] || "-", f ? words[f[1]] : "no log", lag === null ? "?" : lag <= 1 ? "from the start" : lag <= 12 ? "within a year" : "later", L.length > 1 ? words[L[1][1]] : "only one", S(r.baalut)].join("|")); }
  // 4
  const ids = rec.get(p); if (ids) for (const id of ids) inc(out.listed, [id, Number(r.tozeret_cd), S(r.sug_degem), Number(r.degem_cd), Number(r.shnat_yitzur), S(r.kinuy_mishari)].join("|"));
});
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/truth.json", JSON.stringify(out));
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
console.log("\n===== 1. the last two digits, by group");
for (const [g, o] of Object.entries(out.ends).sort((a, b) => b[1].n - a[1].n)) { const top = (h, n) => { const t = h.reduce((a, b) => a + b, 0); return `${t} cars: ` + h.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, n).map(([v, i]) => `${String(i).padStart(2, "0")} ${pct(v, t)}`).join(", "); }; console.log(`${g}: ${o.n}\n   seven digits ${top(o.seven, 6)}\n   eight digits ${top(o.eight, 6)}\n   25 or 26 by year on the road: ${Object.entries(o.years).filter(([y]) => y >= 2010).map(([y, [n, e]]) => `${y} ${e}/${n}`).join(" ")}`); }
console.log("\n===== 2. a km reading by months on the road"); const M = {}; for (const [k, n] of Object.entries(out.test)) { const [kind, m, km] = k.split("|"), q = (M[kind] ||= {})[m] ||= [0, 0]; q[0] += n; if (km === "km") q[1] += n; } for (const [kind, o] of Object.entries(M)) console.log(`${kind}: ` + Object.entries(o).map(([m, [n, e]]) => `${m}:${pct(e, n)}/${n}`).join(" "));
console.log("\n===== 3. origin and the first line of the log"); const V = {}; for (const [k, n] of Object.entries(out.value)) { const [o, f, lag] = k.split("|"); inc(V, [o, f, lag].join(" | "), n); } for (const [k, n] of Object.entries(V).sort((a, b) => b[1] - a[1]).slice(0, 70)) console.log(`${n}  ${k}`);
console.log(`\n===== 4. ${Object.keys(out.listed).length} kinds of cars with an open recall`); log("done");
