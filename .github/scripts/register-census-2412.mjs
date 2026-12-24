// A count over whole registers (data thread, 24.12.2026, a probe for the audit; never for main). Counts only: no plate is printed or kept, and a model is named only when it has 10 cars or more.
//   which private cars the history registers leave out, when a car has its first test, and how km readings are spread.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", wltp: "142afde2-6228-49f9-8a29-9b6c3a0cbe40"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 100)); }
async function scan(id, fields, f) { let n = 0; for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length;
    if (r.records.length < PAGE) { const more = await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"}); if (more.records.length) throw new Error(`${id}: stopped after ${n} rows`); break; } } return n; }
const S = v => String(v ?? "").trim(), day = s => { const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(S(s)); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5) : null; }, ym = s => { const m = /^(\d{4})-?(\d{1,2})/.exec(S(s)); return m ? +m[1] * 12 + +m[2] - 1 : null; };
const inc = (o, ...ks) => { const k = ks.join("|"); o[k] = (o[k] || 0) + 1; }, TOP = 1e8;
const cap = {tech: 2.6e6}; const OR = [""], orIx = new Map([["", 0]]); const hasTech = new Uint8Array(TOP), origin = new Uint8Array(TOP), km = new Uint32Array(TOP), reg = new Uint16Array(TOP), D0 = Math.round(Date.UTC(1990, 0, 1) / 864e5);
const nT = await scan(ID.tech, "mispar_rechev,mkoriut_nm,rishum_rishon_dt,kilometer_test_aharon", r => { const p = Number(r.mispar_rechev); if (!(p > 0 && p < TOP)) return; hasTech[p] = 1; const o = S(r.mkoriut_nm); if (!orIx.has(o) && OR.length < 250) { orIx.set(o, OR.length); OR.push(o); } origin[p] = orIx.get(o) || 0; km[p] = Math.min(4e9, Number(r.kilometer_test_aharon) || 0); const d = day(r.rishum_rishon_dt); reg[p] = d && d > D0 ? d - D0 : 0; });
log(`technical register: ${nT} rows, origins ${OR.length}`);
const pub = new Map(), pubModel = {}, pubKinds = {}; const nP = await scan(ID.public, "mispar_rechev,sug_rechev_nm,bitul_cd,tozeret_cd,degem_cd,shnat_yitzur", r => { const p = Number(r.mispar_rechev); pub.set(p, S(r.bitul_cd)); inc(pubKinds, S(r.sug_rechev_nm), S(r.bitul_cd)); if (/מונית/.test(S(r.sug_rechev_nm))) inc(pubModel, Number(r.tozeret_cd), Number(r.degem_cd)); }); log(`public register: ${nP} rows`);
const imp = new Set(); const nI = await scan(ID.import, "mispar_rechev", r => imp.add(Number(r.mispar_rechev))); log(`personal imports: ${nI}`);
const wt = {}; const nW = await scan(ID.wltp, "tozeret_cd,degem_cd,mishkal_kolel", r => { const k = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, w = Number(r.mishkal_kolel) || 0; if (w > (wt[k] || 0)) wt[k] = w; }); log(`model rows: ${nW}`);
const A = {}, X = {}, cover = {}, coverMake = {}, first = {}, kmT = {}, kmLow = {}, old = {}, tests1900 = {}, noInstr = {}, group = {}, models = {}, allModels = {}, taxiModels = {}, share = {}, instrYear = {}, recent = {}, trims = {}, kmBig = {}; const today = Math.round(Date.now() / 864e5), nowM = new Date().getFullYear() * 12 + new Date().getMonth();
const DEAD = new Set(["8"]);   // a public row that is gone for good
const nA = await scan(ID.active, "mispar_rechev,sug_degem,shnat_yitzur,moed_aliya_lakvish,horaat_rishum,tzeva_rechev,sug_delek_nm,tozeret_cd,tozeret_nm,degem_cd,ramat_gimur,kinuy_mishari,baalut,mivchan_acharon_dt,tokef_dt", r => {
  const p = Number(r.mispar_rechev); if (!(p > 0 && p < TOP)) return; const sd = S(r.sug_degem).toUpperCase(), road = ym(r.moed_aliya_lakvish), y = Number(r.shnat_yitzur) || 0, hist = hasTech[p] === 1, pb = pub.has(p) && !DEAD.has(pub.get(p)), code = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, w = wt[code] || 0, im = imp.has(p);
  const h = S(r.horaat_rishum), ho = h === "" || h === "0" ? "none" : h === "999998" ? "999998" : "set", col = S(r.tzeva_rechev), white = /לבן|שנהב|שן פיל/.test(col), trim = S(r.ramat_gimur).toUpperCase(), tx = /TAXI|מונית/.test(trim + " " + S(r.kinuy_mishari).toUpperCase()), t = day(r.mivchan_acharon_dt), ex = day(r.tokef_dt);
  // coverage by the month a car went on the road, private and commercial
  if (road !== null && road >= 2015 * 12) inc(cover, sd, road < 2016 * 12 + 6 || road >= 2018 * 12 ? Math.floor(road / 12) : `${Math.floor(road / 12)}-${String(road % 12 + 1).padStart(2, "0")}`, hist ? 1 : 0); else inc(cover, sd, road === null ? "no month" : "before 2015", hist ? 1 : 0);
  if (sd !== "P") return;
  if (tx) inc(trims, road !== null && road >= 2017 * 12 ? "2017+" : "older", pb ? "public" : "private", hist ? "history" : "-", ho);
  if (road !== null) inc(instrYear, Math.floor(road / 12), pb ? "public" : hist ? "history" : "-", ho);
  // the first test, on every private car with a technical row: the renewal is the licence's end less a year
  if (road !== null && ex !== null && t !== null && !pb) { const e = new Date(ex * 864e5), prev = e.getUTCFullYear() * 12 + e.getUTCMonth() - road - 12, pe = Math.round(Date.UTC(e.getUTCFullYear() - 1, e.getUTCMonth(), e.getUTCDate()) / 864e5), ok = pe - t >= -60 && pe - t <= 100;
    if (prev >= 6 && prev <= 50) { const o = OR[origin[p]]; inc(first, hist ? /השכר|החכר/.test(o) ? "fleet" : /משומש/.test(o) ? "used import" : /נהיגה/.test(o) ? "driving school" : "private" : road >= 2017 * 12 ? "no row" : "old", prev, ok ? 1 : 0); } }
  if (t !== null && t < day("1950-01-01")) inc(tests1900, road !== null && road >= 2017 * 12 ? "2017+" : "older", pb ? "public" : "private", hist ? "history" : "-", ho, white ? "white" : "other");
  // km readings: a year's pace since the road month
  if (hist && km[p] && t !== null && road !== null) { const yrs = (t - Math.round(Date.UTC(Math.floor(road / 12), road % 12, 1) / 864e5)) / 365.25; if (yrs >= 0.5) { const pace = km[p] / yrs, b = [1e6, 7e5, 5e5, 4e5, 3e5].find(x => km[p] >= x) || 0; inc(kmT, pace >= 3e5 ? "300k+" : pace >= 2e5 ? "200k+" : pace >= 1.5e5 ? "150k+" : pace >= 1.2e5 ? "120k+" : pace >= 1e5 ? "100k+" : pace >= 8e4 ? "80k+" : pace >= 6e4 ? "60k+" : pace >= 3e4 ? "30k+" : "under 30k", b ? `${b / 1000}k` : "-"); }
    if (yrs >= 2) inc(kmLow, km[p] < 10 ? "<10" : km[p] < 100 ? "<100" : km[p] < 300 ? "<300" : km[p] < 1000 ? "<1000" : km[p] < 3000 ? "<3000" : km[p] < 1e4 ? "<10000" : "more", yrs >= 5 ? "5+" : yrs >= 3 ? "3-5" : "2-3"); }
  if (!(road !== null ? road >= 2017 * 12 : y >= 2017)) return;
  inc(A, hist ? "history" : "no history", pb ? "taxi now" : "private", im ? "import" : "-", w > 3500 ? "over 3.5t" : w ? "light" : "no weight", ho, white ? "white" : "other");
  const name = `${S(r.tozeret_nm).split(" ")[0]} ${S(r.kinuy_mishari)}`, G = pb ? "taxi now" : im || w > 3500 ? null : hist ? "history" : ho === "none" ? (white ? "X white" : "X other colour") : "no history, instruction set"; if (!G) return;
  inc(allModels, name); if (pb) inc(taxiModels, name); if (G.startsWith("X") || G.startsWith("no")) inc(models, G, name);
  inc(group, G, "all"); inc(group, G, "fuel " + S(r.sug_delek_nm)); inc(group, G, "a live taxi has the same model code: " + (pubModel[code.replace("|", "|")] ? "yes" : "no")); inc(group, G, "taxi in the trim: " + (tx ? "yes" : "no")); inc(group, G, "year " + (road === null ? "?" : Math.floor(road / 12))); inc(group, G, "owner " + S(r.baalut)); if (!pb && G !== "history") inc(group, G, "colour " + col);
  if (G !== "history" && road !== null && nowM - road <= 6) inc(recent, G, nowM - road); });
log(`active register: ${nA} rows, ${calls} requests`);
const top = (o, pre, n = 60) => Object.entries(o).filter(([k, v]) => k.startsWith(pre + "|") && v >= 10).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => { const nm = k.slice(pre.length + 1); return `${nm}: ${v} of ${allModels[nm] || "?"}, taxis now ${taxiModels[nm] || 0}`; });
const out = {rows: {nT, nP, nI, nW, nA}, pubKinds, cover, A, group, trims, tests1900, recent, first, kmT, kmLow, instrYear, origins: OR.length, topWhite: top(models, "X white", 120), topOther: top(models, "X other colour", 60), topSet: top(models, "no history, instruction set", 60)};
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/census.json", JSON.stringify(out, null, 1)); log("done");
for (const k of ["rows", "A", "trims", "group"]) console.log(k, JSON.stringify(out[k]));
