// "May have been a taxi", second evidence (data thread, 25.12.2026, round 2; a probe, never for main). Counts only: no plate is printed, kept or written, and no cell under 20 cars of a number series.
// The first probe (register-truth-2512.mjs) found that every taxi's number ends with 25 or 26, that no private car's does, and that every private car without a registration instruction has a
// number of a few endings: a taxi that turns private gets a new number. Eight-digit numbers began in the middle of 2017, so on a car that went on the road before 2017 one is surely a new number: the
// thousands of numbers those cars stand in are the licensing office's own series. This probe asks of each group: is its number from those series, and is its model a taxi somewhere in the register.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad"};
const FAKE = process.env.TRUTH_FAKE ? (await import(process.env.TRUTH_FAKE)).rows : null, hits = []; let calls = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { calls++;
    if (FAKE) { const all = FAKE[params.resource_id] || [], o = Number(params.offset || 0); return {total: all.length, records: all.slice(o, o + Number(params.limit))}; }
    for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < 52) break; await new Promise(r => setTimeout(r, 250)); } hits.push(Date.now());
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
async function scan(name, fields, f) { const id = ID[name], total = (await call({resource_id: id, limit: "0"})).total; let next = 0, n = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < total) { const off = next; next += PAGE; const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length; } }));
  log(`${name}: ${n} of ${total} rows, ${calls} questions`); if (n < total * .999) throw new Error(`${name}: only ${n} of ${total}`); return n; }
const S = v => String(v ?? "").trim(), ym = s => { const m = /^(\d{4})-?(\d{1,2})/.exec(S(s)); return m && +m[2] >= 1 && +m[2] <= 12 ? +m[1] * 12 + +m[2] - 1 : 0; }, pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
const pub = new Map(); await scan("public", "mispar_rechev,sug_rechev_nm,bitul_cd", r => { const p = Number(r.mispar_rechev), alive = S(r.bitul_cd) === "0"; if (alive || !pub.has(p)) pub.set(p, {k: S(r.sug_rechev_nm), alive}); });
const imp = new Set(); await scan("import", "mispar_rechev", r => imp.add(Number(r.mispar_rechev)));
const tech = new Uint8Array(100000000); await scan("tech", "mispar_rechev,mkoriut_nm", r => { tech[Number(r.mispar_rechev)] = /השכר|החכר/.test(S(r.mkoriut_nm)) ? 2 : 1; });
const G = ["taxi of today", "taxi struck off", "other public vehicle", "called: trim TAXI", "called: white diesel 2017 on", "called: white diesel 2013-2016", "called: white, other fuel, 2017 on", "called: other colour, diesel", "left out: white, other fuel, 2013-2016", "left out: other colour, other fuel", "left out: no instruction, with a history or an import",
  "instruction: white diesel", "instruction: other", "before 2013"], CAP = 4600000, plate = new Int32Array(CAP), road = new Int32Array(CAP), grp = new Uint8Array(CAP), mod = new Int32Array(CAP), fl = new Uint8Array(CAP); let N = 0;
const mid = new Map(), mname = [], M = (k, nm) => { if (!mid.has(k)) { mid.set(k, mname.length); mname.push(nm); } return mid.get(k); };
await scan("active", "mispar_rechev,sug_degem,tozeret_cd,degem_cd,tozeret_nm,moed_aliya_lakvish,horaat_rishum,tzeva_rechev,sug_delek_nm,ramat_gimur,kinuy_mishari", r => { if (S(r.sug_degem) !== "P") return;
  const p = Number(r.mispar_rechev), rd = ym(r.moed_aliya_lakvish), pb = pub.get(p), white = /לבן|שנהב/.test(S(r.tzeva_rechev)), diesel = /דיזל|סולר/.test(S(r.sug_delek_nm)) && !/חשמל/.test(S(r.sug_delek_nm)), no = !S(r.horaat_rishum), y = Math.floor(rd / 12);
  const taxi = pb && /מונית/.test(pb.k), rule = no && !tech[p] && !imp.has(p) && y >= 2013;
  const g = taxi ? pb.alive ? 0 : 1 : pb ? 2 : /(^|[^A-Z])TAXI/i.test(S(r.ramat_gimur)) ? 3 : y < 2013 ? 13 : rule && white && diesel ? y >= 2017 ? 4 : 5 : rule && white && y >= 2017 ? 6 : rule && diesel ? 7 : rule && white ? 8 : rule ? 9 : no ? 10 : white && diesel ? 11 : 12;
  plate[N] = p; road[N] = rd; grp[N] = g; mod[N] = M(`${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, `${S(r.tozeret_nm)} ${S(r.kinuy_mishari)}`.slice(0, 44)); fl[N] = (white ? 1 : 0) | (diesel ? 2 : 0) | (tech[p] ? 4 : 0) | (tech[p] === 2 ? 8 : 0) | (imp.has(p) ? 16 : 0) | (no ? 32 : 0); N++; });
// the office's series: thousands of eight-digit numbers (the first three digits and the last two) by who stands in them
const blk = p => Math.floor(p / 100000) * 100 + p % 100, old = new Map(), reg = new Map(), add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n), Y = 12, D17 = 2017 * 12;
for (let i = 0; i < N; i++) if (plate[i] >= 1e7) { if (road[i] && road[i] < D17) add(old, blk(plate[i])); else if (road[i] >= D17 + 9 && grp[i] === 12 && (fl[i] & 4)) add(reg, blk(plate[i])); }
const office = new Set([...old].filter(([k, n]) => n >= 5 && n > (reg.get(k) || 0)).map(x => x[0])), isOff = p => p >= 1e7 && office.has(blk(p));
console.log(`\n===== the office's series: ${office.size} thousands of numbers; cars that went on the road before 2017 with eight digits: ${[...old.values()].reduce((a, b) => a + b, 0)}, of them in the series ${[...old].reduce((s, [k, n]) => s + (office.has(k) ? n : 0), 0)}`);
{ const lead = {}; for (const k of office) { const h = `${Math.floor(k / 1000)}x-..-.${String(k % 100).padStart(2, "0")}`; lead[h] = (lead[h] || 0) + 1; } console.log("   by the first digit" + "s and the last two: " + Object.entries(lead).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([a, b]) => `${a} ${b}`).join(", ")); }
const taxiMod = new Map(); for (let i = 0; i < N; i++) if (grp[i] <= 1) add(taxiMod, mod[i]);
const OUT = {}; console.log("\n===== by group: cars | eight digits | in the office's series | a model that is a taxi somewhere (3 or more)");
for (let g = 0; g < G.length; g++) { const o = {n: 0, eight: 0, off: 0, tm: 0, both: 0, neither: 0, y: {}}; for (let i = 0; i < N; i++) if (grp[i] === g) { const e = plate[i] >= 1e7, f = isOff(plate[i]), t = (taxiMod.get(mod[i]) || 0) >= 3; o.n++; o.eight += e; o.off += f; o.tm += t; o.both += f && t; o.neither += e && !f && !t; const q = o.y[Math.floor(road[i] / 12)] ||= [0, 0, 0, 0]; q[0]++; q[1] += e; q[2] += f; q[3] += t; }
  OUT[G[g]] = o; console.log(`${G[g]}: ${o.n} | ${o.eight} | ${o.off} (${pct(o.off, o.eight)} of them) | ${o.tm} (${pct(o.tm, o.n)}) | both ${o.both}`); if (g > 2) console.log("     " + Object.entries(o.y).filter(([y]) => y >= 2008).map(([y, q]) => `${y}: ${q[0]}/${q[1]}/${q[2]}/${q[3]}`).join("  ")); }
const names = (f, n = 25) => { const m = new Map(); let t = 0; for (let i = 0; i < N; i++) if (f(i)) { t++; add(m, mname[mod[i]]); } return `${t}: ` + [...m].filter(x => x[1] >= 3).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(", "); };
console.log("\n===== called, and the model is no taxi anywhere"); for (const g of [3, 4, 5, 6, 7]) console.log(`${G[g]}: ${names(i => grp[i] === g && (taxiMod.get(mod[i]) || 0) < 3)}`);
console.log("\n===== called: all the models"); for (const g of [4, 5, 6, 7]) console.log(`${G[g]}: ${names(i => grp[i] === g, 40)}`);
console.log("\n===== left out: the models"); for (const g of [8, 9, 10]) console.log(`${G[g]}: ${names(i => grp[i] === g, 40)}`);
// cars the page does not call, that have a number of the office's series: what are they
console.log("\n===== with an instruction, on the road from 2013, and a number of the office's series"); const F = {}; for (let i = 0; i < N; i++) if ((grp[i] === 11 || grp[i] === 12) && isOff(plate[i])) { const k = `${fl[i] & 1 ? "white" : "other"} ${fl[i] & 2 ? "diesel" : "petrol etc"}, ${fl[i] & 8 ? "fleet origin" : fl[i] & 4 ? "with a history" : fl[i] & 16 ? "personal import" : "no history"}, ${road[i] >= D17 ? "2017 on" : "2013-2016"}, model ${(taxiMod.get(mod[i]) || 0) >= 3 ? "also a taxi" : "no taxi"}`; F[k] = (F[k] || 0) + 1; }
for (const [k, n] of Object.entries(F).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${n}  ${k}`); OUT.officeWithInstruction = F;
console.log("models, no history, white diesel: " + names(i => grp[i] === 11 && isOff(plate[i]) && !(fl[i] & 4), 30)); console.log("models, no history, the rest: " + names(i => grp[i] === 12 && isOff(plate[i]) && !(fl[i] & 4), 30));
console.log("\n===== before 2013 with a new number (eight digits): by colour, fuel and model"); const B = {}; for (let i = 0; i < N; i++) if (grp[i] === 13 && plate[i] >= 1e7) { const k = `${fl[i] & 1 ? "white" : "other"} ${fl[i] & 2 ? "diesel" : "petrol etc"}, model ${(taxiMod.get(mod[i]) || 0) >= 1 ? "also a taxi today" : "no taxi today"}`; B[k] = (B[k] || 0) + 1; } for (const [k, n] of Object.entries(B).sort((a, b) => b[1] - a[1])) console.log(`${n}  ${k}`); OUT.before2013 = B;
console.log("models: " + names(i => grp[i] === 13 && plate[i] >= 1e7, 30));
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/truth2.json", JSON.stringify(OUT)); log("done");
