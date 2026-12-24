// Third count over the registers (data thread, 24.12.2026, a probe for the audit; never for main). Counts only: no plate is printed or kept, and a model is named only when it has 5 cars or more.
//   private cars of 2013 on with an empty registration instruction, white and not white, against today's public vehicles of every kind: how sure is "may have been a public vehicle"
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
const pub = new Set(), kinds = {}, kindOf = new Map(); const nP = await scan(ID.public, "mispar_rechev,sug_rechev_nm,bitul_cd,tozeret_cd,degem_cd,kinuy_mishari,tzeva_rechev", r => { pub.add(Number(r.mispar_rechev)); const k = S(r.sug_rechev_nm) || "?", c = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`; inc(kinds, k, /לבן|שנהב/.test(S(r.tzeva_rechev)) ? "white" : S(r.tzeva_rechev) ? "other" : "no colour");
  if (!kindOf.has(c)) kindOf.set(c, new Set()); kindOf.get(c).add(k); });
log(`public register: ${nP}`);
const imp = new Set(); await scan(ID.import, "mispar_rechev", r => imp.add(Number(r.mispar_rechev)));
const wt = {}; await scan(ID.wltp, "tozeret_cd,degem_cd,mishkal_kolel", r => { const k = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, w = Number(r.mishkal_kolel) || 0; if (w > (wt[k] || 0)) wt[k] = w; });
const G = {}, models = {}, all = {}, cols = {}, makers = {};
const nA = await scan(ID.active, "mispar_rechev,sug_degem,moed_aliya_lakvish,horaat_rishum,tzeva_rechev,sug_delek_nm,tozeret_cd,tozeret_nm,degem_cd,ramat_gimur,kinuy_mishari,baalut", r => {
  const p = Number(r.mispar_rechev), road = ym(r.moed_aliya_lakvish); if (S(r.sug_degem).toUpperCase() !== "P" || road === null || road < 2013 * 12 || pub.has(p) || imp.has(p)) return;
  const code = `${Number(r.tozeret_cd)}|${Number(r.degem_cd)}`, w = wt[code] || 0; if (w > 3500) return;
  const h = S(r.horaat_rishum), ho = h === "" || h === "0" ? "none" : h === "999998" ? "999998" : "set", white = /לבן|שנהב/.test(S(r.tzeva_rechev)) ? "white" : "other", era = road < 2017 * 12 ? "13-16" : "17+", ks = kindOf.get(code), fuel = S(r.sug_delek_nm), tx = /TAXI/i.test(S(r.ramat_gimur));
  const taxi = !!ks && ks.has("מונית") || !!ks && [...ks].some(k => /מונית/.test(k)), any = !!ks, dies = /דיזל/.test(fuel);
  const c = [era, ho, white]; inc(G, ...c, "all"); if (taxi) inc(G, ...c, "a taxi has its code"); if (any) inc(G, ...c, "a public vehicle has its code"); if (dies) inc(G, ...c, "diesel"); if (tx) inc(G, ...c, "TAXI"); if (tx || any || dies) inc(G, ...c, "any sign"); if (!w) inc(G, ...c, "no weight known");
  if (ho === "none" && white === "other") { for (const k of ks || ["(no public vehicle has its code)"]) inc(G, era, "none", "other", "kind " + k); inc(cols, era, S(r.tzeva_rechev)); inc(makers, era, S(r.tozeret_nm).split(" ")[0]); inc(models, era, any ? "code" : "no code", dies ? "diesel" : fuel.slice(0, 10), `${S(r.tozeret_nm).split(" ")[0]} ${S(r.kinuy_mishari)}`); inc(G, era, "none", "other", "owner " + S(r.baalut)); }
  if (ho === "none" && white === "white" && !any && !dies && !tx) inc(models, era, "WHITE without any sign", `${S(r.tozeret_nm).split(" ")[0]} ${S(r.kinuy_mishari)}`);
});
log(`active register: ${nA} rows, ${calls} requests`);
const top = (o, n, m = 5) => Object.fromEntries(Object.entries(o).filter(([k, v]) => v >= m).sort((a, b) => b[1] - a[1]).slice(0, n));
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/census3.json", JSON.stringify({rows: {nP, nA}, kinds, G, models: top(models, 160), cols: top(cols, 40), makers: top(makers, 60)}, null, 1)); fs.writeFileSync("out/report.txt", "register-census3-2412: see census3.json\n"); log("done");
