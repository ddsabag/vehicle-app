// The daily data audit on thousands of real cars at once (data thread, 24.12.2026; a probe, never for main).
//   QUERIES: part=0;of=4;cars=3400;rnd=800;jobs=7;minutes=80;seed=2412
// The daily check asks the ministry about 25 questions for each car, so it reads 40 cars a day. Here the registers are read with lists of 200 plates a question,
// and every car is then opened from that store: 3,400 cars for about 450 questions.
// 1. One part of the register of active cars is read whole (every field the page shows): a count of every value that exists, and the cars that hold it.
// 2. The cars: one or two of every value, of every model and maker and of every odd combination of dates, some hundreds drawn blindly, and cars of the other registers.
// 3. All their rows, from all the registers; the model rows; the recall list.
// 4. site-data-audit.mjs opens each car on the page of this checkout and compares every field with the rows.
// Plates stay in the runner's memory and its temporary folder. The public report holds register values with their counts and totals of the checks;
// the lines about single cars are encrypted (.github/seo-data.pub.pem).
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import zlib from "node:zlib"; import {spawn} from "node:child_process"; import {encryptTo} from "./anomaly-review.mjs";
const O = Object.fromEntries(String(process.env.QUERIES || "").split(";").map(s => s.split("=")).filter(a => a[0]).map(([k, v]) => [k.trim(), v])), num = (k, d) => O[k] === undefined ? d : Number(O[k]);
const PART = num("part", 0), OF = num("of", 4), CARS = num("cars", 3400), RND = num("rnd", 800), JOBS = num("jobs", 7), MIN = num("minutes", 80), PAGE = num("page", 30000), PACE = num("pace", 54);
const T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`), TMP = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "bulk-")), OUT = process.env.OUT || "out"; fs.mkdirSync(OUT, {recursive: true});
let s0 = (num("seed", 2412) * 2654435761 + PART * 7919) >>> 0; const rnd = () => { s0 = (s0 + 0x6D2B79F5) | 0; let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const html = fs.readFileSync("index.html", "utf8"), block = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SETS = [...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"[^}]*?\}/g)].map(m => ({key: m[1], id: m[2], field: (m[0].match(/field:"([^"]+)"/) || [])[1] || "mispar_rechev", text: /pad:true/.test(m[0])}));
const MODEL = Object.fromEntries([...html.slice(html.indexOf("const MODEL_SETS")).slice(0, 700).matchAll(/(\w+):\s*"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]])), SET = k => SETS.find(s => s.key === k);
/* ---------- the ministry, at most PACE questions a minute ---------- */
const FAKE = process.env.BULK_FAKE ? await import(process.env.BULK_FAKE) : null, hits = []; let reqs = 0;
async function call(p, tries = 7) {
  for (let i = 0; i < tries; i++) {
    if (FAKE) { reqs++; const r = FAKE.answer("https://data.gov.il/api/3/action/datastore_search?" + new URLSearchParams(p)).result; return r; }
    for (;;) { const t = Date.now() - 60000; while (hits.length && hits[0] < t) hits.shift(); if (hits.length < PACE) break; await new Promise(r => setTimeout(r, 200)); }
    hits.push(Date.now()); reqs++;
    try { const r = await fetch("https://data.gov.il/api/3/action/datastore_search?" + new URLSearchParams(p), {headers: {Accept: "application/json"}, signal: AbortSignal.timeout(150000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 5000 * (i + 1)));
  }
  throw new Error("no answer: " + JSON.stringify(p).replace(/"filters":"[^}]*\}"/, '"filters":"…"').slice(0, 200));
}
const total = async id => (await call({resource_id: id, limit: "0"})).total;
/* ---------- the choice of cars: a value -> a few cars that hold it, drawn evenly (reservoir) ---------- */
const chosen = new Map();   // plate -> {plate, from, why[]}
const pickFrom = (m, k, plate, keep) => { let e = m.get(k); if (!e) m.set(k, e = {n: 0, p: []}); e.n++; if (e.p.length < keep) e.p.push(plate); else { const j = Math.floor(rnd() * e.n); if (j < keep) e.p[j] = plate; } };
const add = (plate, from, why, rndCar) => { const k = String(plate); if (!/^\d{4,8}$/.test(k) || k === "7654321") return false; const e = chosen.get(k); if (e) { if (e.why.length < 6) e.why.push(why); if (rndCar) e.rnd = true; return false; } chosen.set(k, {plate: k, from, why: [why], ...(rndCar ? {rnd: true} : {})}); return true; };
const blank = v => v === null || v === undefined || String(v).trim() === "", D = v => { const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }, NOW = new Date(), mon = (a, b) => Math.round((a - b) / 2.63e9);
const shape = v => blank(v) ? "(empty)" : String(v).replace(/[0-9]/g, "9").replace(/[A-Z]/g, "A").replace(/[a-z]/g, "a").replace(/[א-ת]/g, "א").replace(/A{2,}/g, "A+").replace(/א{2,}/g, "א+").replace(/9{3,}/g, "9+");
const step = (n, cuts) => { for (const c of cuts) if (n < c) return `<${c}`; return `>=${cuts[cuts.length - 1]}`; };
// what is looked at in one row of a car register: [name, value, how many cars of each value]
function traits(r) {
  const t = D(r.tokef_dt), m = D(r.mivchan_acharon_dt), y = Number(r.shnat_yitzur) || 0, road = String(r.moed_aliya_lakvish ?? "").match(/^(\d{4})-(\d{1,2})$/), b = D(r.bitul_dt), o = [];
  for (const k of ["baalut", "sug_delek_nm", "ramat_eivzur_betihuty", "kvutzat_zihum", "shnat_yitzur", "sug_degem", "tzeva_rechev", "bitul_nm", "sug_rechev_nm", "sug_yevu", "sug_rechev_EU_cd", "tkina_EU", "hanaa_nm"]) if (k in r) o.push([k, blank(r[k]) ? "(empty)" : String(r[k]).trim(), 2]);
  if ("tozeret_nm" in r) o.push(["tozeret_nm", String(r.tozeret_nm ?? "(empty)").trim(), 2]);
  if ("kinuy_mishari" in r) o.push(["model", `${r.tozeret_cd}|${String(r.kinuy_mishari ?? "(empty)").trim()}`, 1]);
  for (const k of ["zmig_kidmi", "zmig_ahori", "moed_aliya_lakvish", "tokef_dt", "mivchan_acharon_dt", "degem_nm", "ramat_gimur", "degem_manoa", "kinuy_mishari", "horaat_rishum", "bitul_dt", "nefach_manoa", "hespek", "mishkal_kolel"]) if (k in r) o.push([k + " shape", shape(r[k]), 1]);
  if ("tokef_dt" in r) o.push(["test until, months from today", t ? step(mon(t, NOW), [-120, -60, -24, -12, -6, -1, 0, 1, 2, 6, 11, 12, 13, 24, 36, 48]) : "(empty)", 3]);
  if (t && m) o.push(["test until minus last test, months", step(mon(t, m), [0, 1, 5, 6, 7, 11, 12, 13, 14, 24, 36, 48]) + (y >= NOW.getFullYear() - 3 ? " young" : " older"), 3]);
  if (m) o.push(["last test, months ago", step(mon(NOW, m), [-1, 0, 1, 6, 12, 13, 18, 24, 60, 120]), 2]);
  if (road) o.push(["on the road minus model year", step(+road[1] - y, [-3, -1, 0, 1, 2, 3, 6]), 3], ["month on the road", +road[2] < 1 || +road[2] > 12 ? "impossible " + road[2] : "fine", 2]);
  if (b) o.push(["cancelled, months ago", step(mon(NOW, b), [0, 1, 6, 12, 60, 120, 240]), 2]);
  // round 2 (24.12 night): the rules of the 27.12 window. The first test of a new car, month by month; former public vehicles by colour, fuel and year
  if (road && r.sug_degem !== undefined) { const age = (NOW.getFullYear() - +road[1]) * 12 + NOW.getMonth() + 1 - +road[2], P = String(r.sug_degem).trim() === "P";
    if (age >= 0 && age <= 40) o.push(["new car", `${age} ${P ? "P" : "M"} ${m && (m - new Date(+road[1], +road[2] - 1, 1)) / 2.63e9 > 3 ? "tested" : "not tested"} ${String(r.baalut || "").trim()}`, 1]);
    if (P && +road[1] >= 2012 && "horaat_rishum" in r && blank(r.horaat_rishum)) o.push(["no instruction", `${+road[1] >= 2017 ? "17+" : +road[1] >= 2013 ? "13-16" : "12"} ${/לבן|שנהב/.test(String(r.tzeva_rechev)) ? "white" : "other"} ${/דיזל|סולר/.test(String(r.sug_delek_nm)) ? "diesel" : "else"}`, 14]);
    if (/TAXI/i.test(String(r.ramat_gimur))) o.push(["trim TAXI", String(r.ramat_gimur).trim(), 3]); }
  o.push(["empty fields", Object.keys(r).filter(k => k !== "_id" && k !== "rank" && blank(r[k])).sort().join(",") || "none", 1]);
  if (r.zmig_kidmi && r.zmig_ahori) o.push(["tyres", String(r.zmig_kidmi).trim() === String(r.zmig_ahori).trim() ? "same" : "different", 2]);
  return o;
}
const CENSUS = {};   // register -> trait -> Map(value -> {n, p})
function look(reg, field, rows) { const C = CENSUS[reg] = CENSUS[reg] || {}; for (const r of rows) for (const [k, v, keep] of traits(r)) pickFrom(C[k] = C[k] || new Map(), v, String(r[field]).trim(), keep); }
/* ---------- 1. the active register, this part of it ---------- */
const act = SET("active"), all = await total(act.id), from = Math.floor(all * PART / OF), to = Math.floor(all * (PART + 1) / OF); log(`active register: ${all} rows, this part ${from} to ${to}`);
const RNDS = {n: 0, p: []}, one = new Map(), FIELDS = "mispar_rechev,tozeret_cd,sug_degem,tozeret_nm,degem_cd,degem_nm,ramat_gimur,ramat_eivzur_betihuty,kvutzat_zihum,shnat_yitzur,degem_manoa,mivchan_acharon_dt,tokef_dt,baalut,tzeva_cd,tzeva_rechev,zmig_kidmi,zmig_ahori,sug_delek_nm,horaat_rishum,moed_aliya_lakvish,kinuy_mishari";
let seen = 0;
for (let off = from; off < to; off += PAGE) { const r = await call({resource_id: act.id, limit: String(Math.min(PAGE, to - off)), offset: String(off), sort: "_id", fields: FIELDS}); if (!r.records.length) break; seen += r.records.length; look("active", "mispar_rechev", r.records);
  for (const x of r.records) { RNDS.n++; const p = String(x.mispar_rechev); if (RNDS.p.length < RND) RNDS.p.push(p); else { const j = Math.floor(rnd() * RNDS.n); if (j < RND) RNDS.p[j] = p; } } }
log(`read ${seen} rows, ${reqs} questions`);
for (const p of RNDS.p) add(p, "active", "blind", true);
/* ---------- 2. the other registers: blocks at random places ---------- */
const other = {};
for (const s of SETS.filter(s => s.key !== "active")) { let t = 0; try { t = await total(s.id); } catch (e) { log(`${s.key}: ${e.message}`); continue; } other[s.key] = t; if (!t) continue;
  const main = !["cont", "tech", "owners", "recall", "tag", "dpf"].includes(s.key), n = main ? 6 : 5, size = main ? 500 : 2000, C = new Map();
  for (let i = 0; i < n; i++) { let r; try { r = (await call({resource_id: s.id, limit: String(size), offset: String(Math.floor(rnd() * Math.max(1, t - size))), sort: "_id"})).records; } catch (e) { log(`${s.key}: ${e.message}`); continue; }
    if (main) look(s.key, s.field, r);
    else for (const x of r) { const p = String(x[s.field]).trim(), T = CENSUS[s.key] = CENSUS[s.key] || {}, put = (k, v, keep) => pickFrom(T[k] = T[k] || new Map(), v, p, keep);
      if (s.key === "tech") { const km = Number(x.kilometer_test_aharon); put("km", blank(x.kilometer_test_aharon) ? "(empty)" : step(km, [1, 10, 100, 1000, 10000, 50000, 200000, 400000, 600000, 900000, 1000000]), 4);
        for (const k of ["shinui_mivne_ind", "gapam_ind", "shnui_zeva_ind", "shinui_zmig_ind", "mkoriut_nm"]) put(k, blank(x[k]) ? "(empty)" : String(x[k]).trim(), k === "mkoriut_nm" && !blank(x[k]) ? 45 : 6); put("rishum_rishon_dt shape", shape(x.rishum_rishon_dt), 3); }
      if (s.key === "cont") for (const k of ["grira_nm", "kvutzat_sug_rechev", "sug_rechev_EU_cd", "tkina_EU", "sug_mamir_nm", "mida_zmig_kidmi"]) if (k in x) put(k + (k.startsWith("mida") ? " shape" : ""), blank(x[k]) ? "(empty)" : k.startsWith("mida") ? shape(x[k]) : String(x[k]).trim(), 5);
      if (s.key === "owners") put("baalut", String(x.baalut ?? "(empty)").trim(), 25);
      if (s.key === "recall") { put("SUG_TAKALA", String(x.SUG_TAKALA ?? "(empty)").trim(), 4); put("TAARICH_PTICHA shape", shape(x.TAARICH_PTICHA), 3); C.set(p, (C.get(p) || 0) + 1); }
      if (s.key === "tag" || s.key === "dpf") C.set(p, 1); } }
  for (const p of [...C.keys()].sort(() => rnd() - .5).slice(0, s.key === "recall" ? 80 : 25)) add(p, "active", s.key); }
log(`the other registers: ${Object.entries(other).map(([k, t]) => k + " " + t).join(", ")}; ${reqs} questions`);
// the share of each kind of choice: values and odd dates first, then makers, then one car of every model
const RARE = new Set(["moto", "heavy", "inactive", "inactive2", "cancel", "cancel2010", "cancel2000", "public", "import"]);
for (const [reg, C] of Object.entries(CENSUS)) if (RARE.has(reg)) { let left = Math.round(CARS * .022); for (const [k, m] of Object.entries(C)) if (k !== "model") for (const [v, e] of [...m].sort((a, b) => a[1].n - b[1].n)) { if (left <= 0) break; if (add(e.p[0], reg, `${k}=${v}`)) left--; } }
for (const reg of ["tech", "cont", "owners", "recall"]) for (const [k, m] of Object.entries(CENSUS[reg] || {})) for (const [v, e] of m) for (const p of e.p) add(p, "active", `${reg} ${k}=${v}`);
const A = CENSUS.active, order = Object.keys(A).filter(k => k !== "model"), queue = []; for (const k of order) for (const [v, e] of A[k]) e.p.forEach((p, i) => queue.push([i * 1e9 + e.n, p, `${k}=${v}`]));
queue.sort((a, b) => a[0] - b[0]); const room = () => CARS - chosen.size, half = chosen.size + Math.round(room() * .6);
for (const [, p, w] of queue) { if (chosen.size >= half) break; add(p, "active", w); }
for (const [v, e] of [...A.model].sort((a, b) => a[1].n - b[1].n || rnd() - .5).sort((a, b) => (a[1].n < 3) - (b[1].n < 3) || rnd() - .5)) { if (room() <= 0) break; add(e.p[0], "active", "model=" + v); }
log(`chosen: ${chosen.size} cars (${[...chosen.values()].filter(c => c.rnd).length} blind)`);
/* ---------- 3. their rows ---------- */
const plates = [...chosen.keys()], byPlate = {};
for (const s of SETS) { const rows = {}; byPlate[s.id] = {field: s.field, text: s.text, total: other[s.key] ?? all, rows};
  for (let i = 0; i < plates.length; i += 200) { const part = plates.slice(i, i + 200), vals = s.text ? [...new Set(part.flatMap(p => [p, p.padStart(7, "0"), p.padStart(8, "0")]))] : part;
    for (let j = 0; j < vals.length; j += 200) for (let off = 0; ; off += 32000) { const r = await call({resource_id: s.id, limit: "32000", offset: String(off), filters: JSON.stringify({[s.field]: vals.slice(j, j + 200)})});
      for (const x of r.records) (rows[s.text ? String(x[s.field]) : String(Number(x[s.field]))] ||= []).push(x); if (r.records.length < 32000) break; } }
  log(`${s.key}: rows for ${Object.keys(rows).length} of the cars; ${reqs} questions`); }
const need = new Set(); for (const s of SETS) for (const L of Object.values(byPlate[s.id].rows)) for (const r of L) if (!blank(r.tozeret_cd) && !blank(r.degem_cd)) need.add(Number(r.tozeret_cd) + "|" + Number(r.degem_cd));
const byModel = {}; for (const k of ["wltp", "price", "counts"]) { const M = byModel[MODEL[k]] = {}; let n = 0; const size = k === "wltp" ? 10000 : 30000;
  for (let off = 0; ; off += size) { const r = await call({resource_id: MODEL[k], limit: String(size), offset: String(off), sort: "_id"}); n += r.records.length; for (const x of r.records) { const key = Number(x.tozeret_cd) + "|" + Number(x.degem_cd); if (need.has(key)) (M[key] ||= []).push(x); } if (r.records.length < size) break; }
  log(`model ${k}: ${n} rows read, ${Object.keys(M).length} of ${need.size} codes; ${reqs} questions`); }
const recalls = []; for (let off = 0; ; off += 1000) { const r = await call({resource_id: MODEL.recalls, limit: "1000", offset: String(off), sort: "_id"}); recalls.push(...r.records); if (r.records.length < 1000) break; }
const STORE = path.join(TMP, "store.json"); fs.writeFileSync(STORE, JSON.stringify({plates: [...chosen.values()].sort(() => rnd() - .5).map(c => ({...c, why: c.why.join(" ; ").replace(/\d{5,8}/g, "#")})), byPlate, byModel, recalls, recallsId: MODEL.recalls}));
log(`store: ${Math.round(fs.statSync(STORE).size / 1e6)} MB, ${recalls.length} recalls, ${reqs} questions in all`);
/* ---------- the census, public: values of the registers with their counts ---------- */
const cen = {}; for (const [reg, C] of Object.entries(CENSUS)) for (const [k, m] of Object.entries(C)) { if (k === "model") { cen[`${reg}.models`] = m.size; continue; } const L = [...m].sort((a, b) => b[1].n - a[1].n); cen[`${reg}.${k}`] = {values: L.length, top: Object.fromEntries(L.slice(0, 400).map(([v, e]) => [v, e.n])), ...(L.length > 400 ? {rare: Object.fromEntries(L.slice(-60).map(([v, e]) => [v, e.n]))} : {})}; }
fs.writeFileSync(`${OUT}/census-${PART}.json`, JSON.stringify(cen));
/* ---------- 4. the audit, JOBS at a time ---------- */
const left = Math.max(1, Math.round(MIN - (Date.now() - T0) / 60000)); log(`opening the cars: ${JOBS} at a time, ${left} minutes`);
const done = await Promise.all(Array.from({length: JOBS}, (_, i) => new Promise(ok => { const f = path.join(TMP, `log-${i}.txt`), fd = fs.openSync(f, "w");
  const c = spawn(process.execPath, [".github/scripts/site-data-audit.mjs"], {stdio: ["ignore", fd, fd], env: {...process.env, AUDIT_LOCAL_MOCK: path.resolve(".github/scripts/bulk-mock.mjs"), BULK_STORE: STORE, BULK_PART: String(i), BULK_OF: String(JOBS), DEEP_OUT: (d => (fs.mkdirSync(d, {recursive: true}), d))(path.join(TMP, `deep-${i}`)), QUERIES: `makers=0;limit=1000000;appslot=1;gap=0;again=1;last=1;minutes=${left}`}});
  c.on("exit", code => { log(`job ${i}: exit ${code}`); ok(f); }); })));
const F = {}, MIS = [], texts = done.map(f => fs.readFileSync(f, "utf8")); let audited = 0;
texts.forEach((t, i) => { const m = t.match(/===== SUMMARY: (\d+) cars audited/); audited += m ? +m[1] : 0; for (const x of t.matchAll(/^FIELD (\S+)\s+checked=(\d+) mismatched=(\d+)/gm)) { const e = F[x[1]] = F[x[1]] || [0, 0]; e[0] += +x[2]; e[1] += +x[3]; } for (const l of t.split("\n")) if (/^(MISMATCH|CASE \S+ (compare error|skipped))/.test(l)) MIS.push(`${i} ${l}`); });
console.log(`\n===== part ${PART} of ${OF}: ${audited} real cars opened of ${chosen.size}, ${MIS.length} lines to look at, ${Math.round((Date.now() - T0) / 60000)} minutes`);
for (const [k, [n, b]] of Object.entries(F).sort((a, b) => b[1][1] - a[1][1] || (a[0] < b[0] ? -1 : 1))) console.log(`${k.padEnd(30)} checked ${n}${b ? "   WRONG " + b : ""}`);
const list = JSON.parse(fs.readFileSync(STORE, "utf8")).plates;
encryptTo(zlib.gzipSync(JSON.stringify({part: PART, audited, fields: F, lines: MIS, tails: texts.map(t => t.slice(-6000))})), `${OUT}/bulk-${PART}.enc.json`);
// every opened car as the deep audit keeps it: the page's text and the rows, without the plate, the chassis and the engine number
const gz = zlib.createGzip({level: 9}), parts = []; gz.on("data", d => parts.push(d)); const end = new Promise(ok => gz.on("end", ok)); let snaps = 0;
for (let i = 0; i < JOBS; i++) { const mine = list.filter((_, k) => k % JOBS === i), dir = path.join(TMP, `deep-${i}`); for (const f of fs.readdirSync(dir)) { const m = f.match(/^c(\d+)\.json$/), c = m && mine[+m[1] - 1]; if (!c) continue; gz.write(JSON.stringify({job: i, rnd: !!c.rnd, why: c.why, ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))}) + "\n"); snaps++; } }
gz.end(); await end; encryptTo(Buffer.concat(parts), `${OUT}/snaps-${PART}.enc.json`); log(`${snaps} cars kept, ${Math.round(fs.statSync(`${OUT}/snaps-${PART}.enc.json`).size / 1e5) / 10} MB`);
fs.rmSync(TMP, {recursive: true, force: true}); log("done");
