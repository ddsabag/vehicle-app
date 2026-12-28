// round2-moto.mjs: what the open register of two-wheelers holds, from every row: engine size, power, the word for the kind, years. Only counts are printed; no plate is read
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", REG = "bf9df4e2-d90d-4c0a-a400-19e15af8e95f";
const call = async p => { for (let i = 0; i < 7; i++) { try { const r = await fetch(API + "?" + new URLSearchParams({resource_id: REG, ...p}), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("the register did not answer"); };
const S = v => String(v ?? "").trim(), N = v => { const t = S(v); return t === "" || isNaN(Number(t)) ? null : Number(t); }, add = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const top = (o, n = 30, min = 1) => Object.entries(o).filter(x => x[1] >= min).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}: ${v}`).join(", ");
const kind = {}, eu = {}, fuel = {}, year = {}, ccB = {}, hpB = {}, lic = {}, mod = {}, own = {}, seats = {}, names = {}; let n = 0, noCc = 0, noHp = 0, noYear = 0, total = 0;
const SC = /JET ?14|JOY ?MAX|MAXSYM|CITYCOM|SYMPHONY|ORBIT|CRUISYM|X ?-?MAX|T ?-?MAX|N ?-?MAX|TRICITY|PCX|FORZA|SH ?1[25]|SH ?300|SH ?350|VISION|DOWNTOWN|X ?CITING|AGILITY|PEOPLE|BURGMAN|VESPA|BEVERLY|MP3|LIBERTY|MEDLEY|ELYSTAR|TWEET|CITYSTAR|DJANGO|SATELIS|C ?650|C ?400|CE ?04/i;
for (let off = 0; ; off += 32000) {
  const r = await call({fields: "tozeret_nm,degem_nm,shnat_yitzur,nefach_manoa,hespek,sug_rechev_nm,sug_rechev_EU_cd,sug_delek_nm,baalut,mispar_mekomot", sort: "_id", limit: "32000", offset: String(off)}); total = r.total;
  for (const x of r.records) { n++; const cc = N(x.nefach_manoa), hp = N(x.hespek), k = S(x.sug_rechev_nm) || "-", f = S(x.sug_delek_nm) || "-", y = N(x.shnat_yitzur), el = /חשמל/.test(f) && !/בנזין/.test(f), nm = `${S(x.tozeret_nm)} | ${S(x.degem_nm)}`;
    add(kind, k); add(eu, S(x.sug_rechev_EU_cd) || "-"); add(fuel, f); add(own, S(x.baalut) || "-"); add(seats, S(x.mispar_mekomot) || "-"); if (y) add(year, y); else noYear++;
    if (!cc && !el) noCc++; if (!hp) noHp++;
    add(ccB, el ? "electric" : !cc ? "no size" : cc <= 50 ? "1-50" : cc <= 125 ? "51-125" : cc <= 250 ? "126-250" : cc <= 400 ? "251-400" : cc <= 500 ? "401-500" : cc <= 800 ? "501-800" : "801+");
    add(hpB, !hp ? "no power" : hp <= 5 ? "0-5" : hp <= 11 ? "5-11" : hp <= 15 ? "11-15" : hp <= 25 ? "15-25" : hp <= 35 ? "25-35" : hp <= 47.6 ? "35-47.6" : hp <= 100 ? "47.6-100" : "100+");
    // the levels of the driving licence: A2 up to 125 cc and 11 kW (14.916 hp), A1 up to 35 kW (47.46 hp), A above; a row with no power says nothing
    add(lic, !hp ? "no power" : (el || cc && cc <= 125) && hp <= 15 ? "A2" : hp <= 47.6 ? "A1" : "A");
    const m = mod[nm] ||= {n: 0, cc: {}, hp: {}, k: {}}; m.n++; add(m.cc, cc ?? "-"); add(m.hp, hp ?? "-"); add(m.k, k); if (SC.test(S(x.degem_nm))) add(names, k); }
  if (r.records.length < 32000) break; }
const best = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];
console.log(`SCRIPT rows ${n} of ${total}; no engine size (petrol) ${noCc}; no power ${noHp}; no year ${noYear}`);
for (const [t, o, k, m] of [["kind", kind], ["EU class", eu], ["fuel", fuel], ["ownership", own], ["seats", seats, 8], ["engine size", ccB], ["power", hpB], ["licence level by the row", lic], ["year", year, 40], ["kind of the rows whose name is a known scooter", names]]) console.log(`SCRIPT ${t}: ${top(o, k || 14, m || 1)}`);
for (const [k, m] of Object.entries(mod).filter(x => x[1].n >= 700).sort((a, b) => b[1].n - a[1].n).slice(0, 60)) console.log(`SCRIPT model ${k}: ${m.n}; cc ${best(m.cc)}; power ${best(m.hp)}; ${top(m.k, 2)}`);
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/moto.json", JSON.stringify({n, total, noCc, noHp, noYear, kind, eu, fuel, own, seats, ccB, hpB, lic, year, names}));
