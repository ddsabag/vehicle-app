// Side branch only. Round 2, 27.12.2026. Counts only, never a plate.
// 1. for which model years the ministry publishes the km of the last test, the changes made to a car and its owners (the pages promise them for every car)
// 2. the average km by model year, private cars alone and with the commercial ones (check/test says "a private car")
// 3. of the young cars that already have a km: whose are they (check/test says: mostly companies')
// 4. the vehicles that are a car by the words of their kind and not by its code, or the other way round, in the registers of struck-off vehicles
// 5. the starting price of each model page, which is rounded to a hundred
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), N = v => Number(String(v ?? "").trim()) || 0, say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", ...(fields ? {fields} : {})})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", TECH = "56063a99-8a3e-4ff4-912e-5966c0279bad", OWN = "bb2355dc-9ec7-4f06-9c3f-3344672171da";
const GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const COUNT = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", CAT = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb";
async function prices() {
  const key = r => [N(r.tozeret_cd), N(r.degem_cd), up(r.sug_degem), N(r.shnat_yitzur)].join("|"), cars = new Map(), name = new Map(), price = new Map();
  await all(COUNT, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim", r => cars.set(key(r), (cars.get(key(r)) || 0) + N(r.mispar_rechavim_pailim)));
  await all(CAT, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari", r => name.set(key(r), up(r.kinuy_mishari)));
  await all(PRICE, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari,mehir", r => { const m = N(r.mehir); if (!(m > 0)) return; const k = key(r); if (!price.has(k) || m < price.get(k)) price.set(k, m); if (!name.has(k)) name.set(k, up(r.kinuy_mishari)); });
  const pages = JSON.parse(fs.readFileSync(new URL("round2-prices.json", import.meta.url), "utf8")); let found = 0; const no = [], less = [];
  for (const [slug, [p, y, , ks]] of Object.entries(pages)) {
    const own = new Set(ks); let hit = false, two = 0, under = 0, low = 0;
    for (const [k, m] of price) { const [cd, , , yy] = k.split("|"); if (!own.has(cd + "|" + name.get(k))) continue; const n = cars.get(k) || 0, yn = N(yy);
      if (yn === y && Math.abs(m - p) <= 50) hit = true; if (yn === y || yn === y - 1) { two += n; if (m < p - 50) { under += n; if (!low || m < low) low = m; } } }
    if (hit) found++; else no.push(slug); if (under) less.push([slug, p, y, under, two, low]);
  }
  say(`5 ${Object.keys(pages).length} pages with a starting price; the list of the ministry has it, rounded to a hundred, for a type of the page in that year: ${found}; not: ${no.join(" ") || "none"}`);
  less.sort((a, b) => b[3] / b[4] - a[3] / a[4]); say(`5 pages where cars of that year and the one before cost less: ${less.length}; the largest shares: ` + less.slice(0, 12).map(([s, p, y, u, t, l]) => `${s} ${p} (${y}): ${u} of ${t} = ${(u / t * 100).toFixed(1)}%, from ${l}`).join("; "));
}
async function kinds() {
  const LIGHT0 = /^(משא|מרכב אחוד|אמבולנס|אוטובוס זעיר פרטי)/, CARS = /^(פרטי|משא|מרכב אחוד|אמבולנס|רכב מדברי|רכב סיור|סיור|אוטובוס זעיר פרטי)/;
  const byWords = (w, kg) => CARS.test(w) && !(LIGHT0.test(w) && kg > 3500), isCar = (kind, kg) => { const k = N(kind), small = !(kg > 3500); return k >= 100 && k < 200 && !(k >= 120 && k < 130) && k !== 150 || (k >= 200 && k < 400 || k === 640 || k === 0) && small; };
  const dif = new Map(), traf = new Map(), tot = {code: 0, words: 0};
  for (const [reg, id] of Object.entries(GONE)) await all(id, "sug_rechev_cd,sug_rechev_nm,mishkal_kolel,kinuy_mishari", r => { const w = String(r.sug_rechev_nm ?? "").trim(), kg = N(r.mishkal_kolel), a = isCar(r.sug_rechev_cd, kg), b = byWords(w, kg); if (a) tot.code++; if (b) tot.words++; if (a !== b) { const k = `${N(r.sug_rechev_cd)} ${w} ${kg > 3500 ? "over 3.5 t" : "up to 3.5 t"} ${a ? "car by code only" : "car by words only"}`; dif.set(k, (dif.get(k) || 0) + 1); if (up(r.kinuy_mishari).includes("TRAFIC")) traf.set(k, (traf.get(k) || 0) + 1); } });
  say(`4 cars by code ${tot.code}, by words ${tot.words}; differ: ` + [...dif].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `${k}: ${n}`).join("; ")); say("4 of them TRAFIC: " + [...traf].map(([k, n]) => `${k}: ${n}`).join("; ") + "; " + sec());
}
async function years() {
  const idx = new Map(), yr = [], pv = [], ow = [], rd = []; const kindOf = b => /ליסינג/.test(b) ? "leasing" : /השכר/.test(b) ? "rental" : /חברה/.test(b) ? "company" : /סוחר/.test(b) ? "dealer" : /פרטי/.test(b) ? "private" : b || "empty";
  say("1 active", await all(ACTIVE, "mispar_rechev,sug_degem,shnat_yitzur,baalut,moed_aliya_lakvish", r => { idx.set(N(r.mispar_rechev), yr.length); yr.push(N(r.shnat_yitzur)); pv.push(up(r.sug_degem) === "P" ? 1 : 0); ow.push(kindOf(String(r.baalut || ""))); rd.push(String(r.moed_aliya_lakvish || "")); }), sec());
  const has = new Uint8Array(yr.length), T = {}, at = y => T[y] ||= {n: 0, row: 0, km: 0, sP: 0, nP: 0, own: 0}; for (const y of yr) at(y).n++;
  const cols = (await call({resource_id: TECH, limit: "0"})).fields.map(x => x.id); say("1 columns of the test register:", cols.join(" ")); let min = 9999; const young = {}, ch = cols.filter(c => /^(shinui_mivne|gapam|shnui_zeva|shinui_zmig)/.test(c));
  say("1 test register", await all(TECH, ["mispar_rechev", "kilometer_test_aharon", "shnat_yitzur"].filter(c => cols.includes(c)).join(","), r => { if (N(r.shnat_yitzur) && N(r.shnat_yitzur) < min) min = N(r.shnat_yitzur); const i = idx.get(N(r.mispar_rechev)); if (i === undefined) return; const t = at(yr[i]), km = N(r.kilometer_test_aharon); t.row++; if (!(km > 0) || km > 999999) return; t.km++; t.s = (t.s || 0) + km; if (pv[i]) { t.sP += km; t.nP++; } if (yr[i] >= 2023 && pv[i]) { const c = young[yr[i]] ||= {}; c[ow[i]] = (c[ow[i]] || 0) + 1; } }), "earliest model year in it", min, "columns of changes", ch.join(" "), sec());
  let first = "9999", late = ""; say("1 owners", await all(OWN, "mispar_rechev,baalut_dt", r => { const d = String(r.baalut_dt || ""); if (d && d < first) first = d; if (d > late) late = d; const i = idx.get(N(r.mispar_rechev)); if (i !== undefined) has[i] = 1; }), "earliest and latest date", first, late, sec());
  for (let i = 0; i < yr.length; i++) if (has[i]) at(yr[i]).own++;
  const old = {n: 0, row: 0, km: 0, own: 0}; for (const [y, t] of Object.entries(T)) if (N(y) < 2017) for (const k of ["n", "row", "km", "own"]) old[k] += t[k]; const sum = Object.values(T).reduce((a, t) => a + t.n, 0);
  say(`1 made before 2017: ${old.n} of ${sum} active cars (${(old.n / sum * 100).toFixed(1)}%); of them in the test register ${old.row}, with km ${old.km}, with an owners' record ${old.own}`);
  for (const y of Object.keys(T).filter(y => N(y) >= 2015).sort()) { const t = T[y], p = x => (x / t.n * 100).toFixed(1) + "%"; say(`1 ${y}: ${t.n} cars, in the test register ${p(t.row)}, with km ${p(t.km)}, owners ${p(t.own)}; average km all ${t.km ? Math.round(t.s / t.km) : "-"}, private alone ${t.nP ? Math.round(t.sP / t.nP) : "-"}`); }
  const M = {}; for (let i = 0; i < yr.length; i++) { const m = /^(201[67])-(\d+)/.exec(rd[i]); if (!m) continue; const k = m[1] + "-" + m[2].padStart(2, "0"); if (k < "2016-10" || k > "2017-03") continue; (M[k] ||= [0, 0])[0]++; if (has[i]) M[k][1]++; }
  say("1 owners by the month a car went on the road: " + Object.keys(M).sort().map(k => `${k} ${M[k][1]} of ${M[k][0]}`).join("; "));
  for (const [y, c] of Object.entries(young)) { const s = Object.values(c).reduce((a, b) => a + b, 0); say(`3 private-type cars of ${y} with a km: ${s}; ` + Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${(n / s * 100).toFixed(1)}%`).join(", ")); }
}
await prices(); await Promise.all([kinds(), years()]); say("done", sec());
