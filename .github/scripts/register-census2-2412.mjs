// Second count over the registers (data thread, 24.12.2026, a probe for the audit; never for main). Counts only: no plate is printed or kept, and a model is named only when it has 10 cars or more.
//   private cars whose registration instruction is empty (a former taxi keeps none), by year, colour, model and trim; and cars with no on-road month.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", wltp: "142afde2-6228-49f9-8a29-9b6c3a0cbe40"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 100)); }
async function scan(id, fields, f) { let n = 0; for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); for (const x of r.records) f(x); n += r.records.length;
    if (r.records.length < PAGE) { const more = await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"}); if (more.records.length) throw new Error(`${id}: stopped after ${n} rows`); break; } } return n; }
const S = v => String(v ?? "").trim(), ym = s => { const m = /^(\d{4})-?(\d{1,2})/.exec(S(s)); return m ? +m[1] * 12 + +m[2] - 1 : null; };
const inc = (o, ...ks) => { const k = ks.join("|"); o[k] = (o[k] || 0) + 1; };
const pub = new Map(), pubModel = new Set(), pubSame = {}; const nP = await scan(ID.public, "mispar_rechev,sug_rechev_nm,bitul_cd,tozeret_cd,degem_cd,shnat_yitzur", r => { pub.set(Number(r.mispar_rechev), S(r.bitul_cd)); if (/מונית/.test(S(r.sug_rechev_nm))) pubModel.add(`${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`); });
log(`public register: ${nP}`);
const imp = new Set(); await scan(ID.import, "mispar_rechev", r => imp.add(Number(r.mispar_rechev)));
const wt = {}; await scan(ID.wltp, "tozeret_cd,degem_cd,mishkal_kolel", r => { const k = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, w = Number(r.mishkal_kolel) || 0; if (w > (wt[k] || 0)) wt[k] = w; });
const G = {}, models = {}, all = {}, noMonth = {}, cols = {}, pubCodes = {}, cat = {}, fee = {}, own = {}, test = {};
const nA = await scan(ID.active, "mispar_rechev,sug_degem,shnat_yitzur,moed_aliya_lakvish,horaat_rishum,tzeva_rechev,sug_delek_nm,tozeret_cd,tozeret_nm,degem_cd,ramat_gimur,kinuy_mishari,baalut", r => {
  const p = Number(r.mispar_rechev), sd = S(r.sug_degem).toUpperCase(), road = ym(r.moed_aliya_lakvish), y = Number(r.shnat_yitzur) || 0; if (sd !== "P") return;
  const h = S(r.horaat_rishum), ho = h === "" || h === "0" ? "none" : h === "999998" ? "999998" : "set", code = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, im = imp.has(p), heavy = (wt[code] || 0) > 3500;
  if (road === null) inc(noMonth, y < 1980 ? "before 1980" : y < 2000 ? "1980-1999" : y < 2013 ? "2000-2012" : y, ho);
  const pc = pub.has(p) ? pub.get(p) || "empty" : ""; if (pc) inc(pubCodes, pc, road !== null && road >= 2017 * 12 ? "2017+" : "older", ho);
  const Y = road !== null ? Math.floor(road / 12) : y; if (Y < 2012) return;
  const live = pc === "0" || /^[CSAZRB]$/.test(pc), who = live ? "taxi now" : im ? "import" : heavy ? "over 3.5t" : ho, col = S(r.tzeva_rechev), white = /לבן|שנהב|שן פיל/.test(col), tx = /TAXI|מונית/i.test(S(r.ramat_gimur) + " " + S(r.kinuy_mishari)), tm = pubModel.has(code);
  inc(G, Y, who, "all"); if (white) inc(G, Y, who, "white"); if (tx) inc(G, Y, who, "TAXI in the name"); if (tm) inc(G, Y, who, "a taxi now has its model code"); if (white || tx || tm) inc(G, Y, who, "any of the three"); if (who === "none") inc(G, Y, who, "owner " + S(r.baalut)), inc(G, Y, who, "fuel " + S(r.sug_delek_nm));
  const name = `${S(r.tozeret_nm).split(" ")[0]} ${S(r.kinuy_mishari)}`, era = Y < 2013 ? "2012" : Y < 2017 ? "2013-2016" : "2017+"; inc(all, era, name); if (who === "none") { inc(models, era, name); inc(cols, era, col); }
});
log(`active register: ${nA} rows, ${calls} requests`);
const top = (o, pre, n) => Object.entries(o).filter(([k, v]) => k.startsWith(pre + "|") && v >= 10).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k.slice(pre.length + 1)}: ${v} of ${all[k] || "?"}`);
const out = {rows: {nP, nA}, G, noMonth, pubCodes, models1316: top(models, "2013-2016", 80), models17: top(models, "2017+", 80), models12: top(models, "2012", 30), cols1316: top(cols, "2013-2016", 25)};
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/census2.json", JSON.stringify(out, null, 1)); fs.writeFileSync("out/report.txt", "register-census2-2412: see census2.json\n"); log("done");
