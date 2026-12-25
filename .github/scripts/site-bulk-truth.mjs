// The daily data audit on some thousands of real cars at once, by kind of vehicle (data thread, 25.12.2026, round 2; a probe, never for main).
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
/* ---------- 1. the kinds, a new choice for the second round (25.12.2026): KINDS cars of every kind a part, drawn blindly within the kind ---------- */
const KINDS = num("kinds", 35), act = SET("active"), all = await total(act.id), from = Math.floor(all * PART / OF), to = Math.floor(all * (PART + 1) / OF); log(`active register: ${all} rows, this part ${from} to ${to}`);
const RNDS = {n: 0, p: []}, GROUP = new Map(), other = {}, FIELDS = "mispar_rechev,sug_degem,shnat_yitzur,baalut,tzeva_rechev,sug_delek_nm,horaat_rishum,moed_aliya_lakvish,ramat_gimur";
const kindsOf = x => { const P = String(x.sug_degem).trim() === "P", y = Number(x.shnat_yitzur) || 0, own = String(x.baalut ?? "").trim(), fuel = String(x.sug_delek_nm ?? "").trim(), m = String(x.moed_aliya_lakvish ?? "").match(/^(\d{4})-(\d{1,2})$/), ry = m ? +m[1] : 0, age = m ? (NOW.getFullYear() - +m[1]) * 12 + NOW.getMonth() + 1 - +m[2] : -1;
  const no = blank(x.horaat_rishum), white = /לבן|שנהב/.test(String(x.tzeva_rechev)), diesel = /דיזל|סולר/.test(fuel), o = [];
  if (P && own === "פרטי") o.push("private"); if (!P) o.push("commercial"); if (fuel === "חשמל") o.push("electric"); if (/^חשמל\//.test(fuel)) o.push("plug-in"); if (P && y >= 2024) o.push("new, from 2024"); if (P && y < 2017) o.push("old, before 2017");
  if (P && age >= 20 && age <= 40) o.push("20 to 40 months on the road"); if (own !== "פרטי" && own) o.push("owner now: " + own);
  if (P && ry >= 2013 && no) o.push((white && ry >= 2017) || diesel || /TAXI/i.test(String(x.ramat_gimur)) ? "no instruction, a former taxi by the rule" : "no instruction, not by the rule");
  if (P && ry >= 2013 && !no && white && diesel) o.push("white diesel with an instruction"); if (P && ry === 2012 && no) o.push("no instruction, on the road in 2012"); return o; };
let seen = 0; for (let off = from; off < to; off += PAGE) { const r = await call({resource_id: act.id, limit: String(Math.min(PAGE, to - off)), offset: String(off), sort: "_id", fields: FIELDS}); if (!r.records.length) break; seen += r.records.length;
  for (const x of r.records) { const p = String(x.mispar_rechev); RNDS.n++; if (RNDS.p.length < RND) RNDS.p.push(p); else { const j = Math.floor(rnd() * RNDS.n); if (j < RND) RNDS.p[j] = p; } for (const k of kindsOf(x)) pickFrom(GROUP, k, p, KINDS); } }
log(`read ${seen} rows, ${reqs} questions`);
for (const p of RNDS.p) add(p, "active", "blind", true);
for (const [k, e] of GROUP) for (const p of e.p) add(p, "active", "kind: " + k);
/* ---------- 2. the kinds of the other registers: seven blocks of five rows at random places of the kind ---------- */
const ASK = [["two-wheeler", "moto", {}], ["truck", "heavy", {kvutzat_sug_rechev: "משא"}], ["bus", "heavy", {kvutzat_sug_rechev: "אוטובוס"}], ["trailer", "heavy", {kvutzat_sug_rechev: "גרור נתמך"}], ["tractor", "heavy", {kvutzat_sug_rechev: "טרקטור"}], ["work vehicle", "heavy", {kvutzat_sug_rechev: "רכב עבודה"}], ["heavy, commercial", "heavy", {kvutzat_sug_rechev: "מסחרי"}], ["heavy, private", "heavy", {kvutzat_sug_rechev: "פרטי"}],
  ["inactive", "inactive", {}], ["inactive, no model code", "inactive2", {}], ["off the road, from 2017", "cancel", {}], ["off the road, 2010 to 2016", "cancel2010", {}], ["off the road, 2000 to 2009", "cancel2000", {}],
  ["taxi of today", "public", {sug_rechev_nm: "מונית", bitul_cd: "0"}], ["public bus of today", "public", {sug_rechev_EU_cd: "M3", bitul_cd: "0"}], ["licence deposited", "public", {bitul_cd: "C"}], ["deposited by a dealer", "public", {bitul_cd: "S"}], ["police or safety patrol", "public", {bitul_cd: ["A", "Z", "R", "B", "M"]}], ["public, off for good", "public", {bitul_cd: ["2", "3", "5", "6", "8"]}],
  ["personal import", "import", {}], ["first owner: rental", "tech", {mkoriut_nm: "השכרה"}], ["first owner: lease", "tech", {mkoriut_nm: "החכר"}], ["first owner: lease and rental", "tech", {mkoriut_nm: "החכר-השכרה"}], ["first owner: driving school", "tech", {mkoriut_nm: "ביס לנהיגה\""}], ["first owner: the state", "tech", {mkoriut_nm: "מדינת ישראל"}], ["first owner: diplomat", "tech", {mkoriut_nm: "דפלומטי"}], ["first owner: tours", "tech", {mkoriut_nm: "סיור ותיור"}], ["used personal import, in the tests register", "tech", {mkoriut_nm: "יבוא אישי-משומש"}],
  ["a company in the ownership log", "owners", {baalut: "חברה"}], ["a dealer in the ownership log", "owners", {baalut: "סוחר"}], ["changed structure", "tech", {shinui_mivne_ind: "1"}], ["changed colour", "tech", {shnui_zeva_ind: "1"}], ["changed tyres", "tech", {shinui_zmig_ind: "1"}], ["gas system added", "tech", {gapam_ind: "1"}], ["open recall", "recall", {}], ["disabled badge", "tag", {}], ["particle filter", "dpf", {}]];
for (const s of SETS) if (s.key !== "active") { try { other[s.key] = await total(s.id); } catch (e) { log(`${s.key}: ${e.message}`); } }
for (const [name, reg, f] of ASK) { const s = SET(reg), flt = Object.keys(f).length ? {filters: JSON.stringify(f)} : {}; let t = 0, got = 0; try { t = Object.keys(f).length ? (await call({resource_id: s.id, limit: "0", ...flt})).total : other[reg]; } catch (e) { log(`${name}: ${e.message}`); continue; }
  for (let i = 0; i < Math.ceil(KINDS / 5) + 2 && got < KINDS && t; i++) { let r; try { r = (await call({resource_id: s.id, limit: "5", offset: String(Math.floor(rnd() * Math.max(1, t - 5))), sort: "_id", ...flt})).records; } catch (e) { log(`${name}: ${e.message}`); continue; } for (const x of r) if (got < KINDS && add(String(x[s.field]).trim().replace(/^0+/, ""), ["moto", "heavy", "inactive", "inactive2", "cancel", "cancel2010", "cancel2000", "public", "import"].includes(reg) ? reg : "active", "kind: " + name)) got++; }
  log(`${name}: ${t} in the register, ${got} taken`); }
const CENSUS = {};
log(`chosen: ${chosen.size} cars (${[...chosen.values()].filter(c => c.rnd).length} blind)`);
for (const [k, e] of GROUP) log(`  ${k}: ${e.n} in this part, ${e.p.length} taken`);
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
