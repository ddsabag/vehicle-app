// The count behind the page about number plates (check/plate/): how the last two digits of a plate, and its length, go with the month a car
// first took to the road (8 digits) and with its year of manufacture (7 digits). Reads the ministry's open registers and prints totals only: no
// plate, and no part of one, is printed. Run it every January and when a new series starts, and put the results in PLATE (landing.mjs):
// gh workflow inspect.yml, script=plate-endings.mjs (about 3 minutes)
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now();
const SETS = {private: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e"};
const log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
async function call(p, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)}), j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
  throw new Error("failed read");
}
async function scan(id, fields, on, side = 4) {
  let n = 0, off = 0, done = false;
  while (!done) {
    const rs = await Promise.all(Array.from({length: side}, (_, i) => call({resource_id: id, limit: String(PAGE), offset: String(off + i * PAGE), sort: "_id", fields})));
    for (const r of rs) { for (const x of r.records) on(x); n += r.records.length; if (r.records.length < PAGE) done = true; }
    off += side * PAGE;
  }
  return n;
}
const inc = (o, k, v = 1) => { o[k] = (o[k] || 0) + v; };
const pc = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-";
const ym = s => { const m = /^(\d{4})-(\d{1,2})/.exec(String(s || "")); return m ? `${m[1]}-${m[2].padStart(2, "0")}` : ""; };

const len = {}, lenByYear = {}, e8 = {}, e8y = {}, e8m = {}, e7 = {}, mk7 = {}, block = {}, noDate = {};
const F = (await call({resource_id: SETS.private, limit: "1"})).fields.map(f => f.id);
const mkF = F.includes("tozeret_nm") ? "tozeret_nm" : "tozar";
const n = await scan(SETS.private, `mispar_rechev,moed_aliya_lakvish,shnat_yitzur,${mkF}`, r => {
  const p = String(r.mispar_rechev || "").replace(/\D/g, ""), L = p.length, m = ym(r.moed_aliya_lakvish), y = m.slice(0, 4), e = p.slice(-2), mk = String(r[mkF] || "").split(/[ -]/)[0];
  inc(len, L); if (y) { lenByYear[y] = lenByYear[y] || {}; inc(lenByYear[y], L); }
  if (L === 8) { inc(e8, e); if (y) { e8y[e] = e8y[e] || {}; inc(e8y[e], y); e8m[m] = e8m[m] || {}; inc(e8m[m], e); }
    for (const w of [2, 3]) { const k = w + "|" + e + "|" + p.slice(0, w); block[k] = block[k] || {}; inc(block[k], mk); } }
  // the month on the road is missing for most cars from before 2008, so the seven-digit endings go by the year of manufacture, which every row has
  const made = String(r.shnat_yitzur || "").slice(0, 4);
  if (L === 7) { e7[e] = e7[e] || {}; if (/^\d{4}$/.test(made)) inc(e7[e], made); mk7[e] = mk7[e] || {}; inc(mk7[e], mk); if (!y) inc(noDate, made); }
});
log(`private register: ${n} rows`);
console.log("digits:", Object.entries(len).map(([k, v]) => `${k}: ${v} (${pc(v, n)})`).join(" · "));
console.log("\nby year on the road: digits");
for (const y of Object.keys(lenByYear).sort().filter(y => y >= "2014")) { const o = lenByYear[y], t = Object.values(o).reduce((a, b) => a + b, 0); console.log(y, t, Object.entries(o).map(([k, v]) => `${k}=${pc(v, t)}`).join(" ")); }
console.log("\n8 digits: ending by year on the road (endings with 500 cars or more)");
for (const [e, t] of Object.entries(e8).sort((a, b) => b[1] - a[1]).filter(x => x[1] >= 500)) console.log(e, t, Object.entries(e8y[e] || {}).sort().filter(([, v]) => v / t >= 0.002).map(([y, v]) => `${y}=${pc(v, t)}`).join(" "));
console.log("\n8 digits: month on the road, share of each ending (1% or more)");
for (const m of Object.keys(e8m).sort().filter(m => m >= "2017-06")) { const o = e8m[m], t = Object.values(o).reduce((a, b) => a + b, 0); console.log(m, t, Object.entries(o).sort((a, b) => b[1] - a[1]).filter(([, v]) => v / t >= 0.01).map(([k, v]) => `${k}=${pc(v, t)}`).join(" ")); }
for (const w of [2, 3]) { let top = 0, all = 0, blocks = 0; for (const [k, o] of Object.entries(block)) if (k.startsWith(w + "|")) { const v = Object.values(o), t = v.reduce((a, b) => a + b, 0); if (t < 200) continue; blocks++; all += t; top += Math.max(...v); } console.log(`\nfirst ${w} digits with the same ending: ${blocks} groups, the biggest maker holds ${pc(top, all)} of the cars on average`); }
console.log("\n7 digits without a month on the road, by year of manufacture:", Object.entries(noDate).sort().map(([k, v]) => `${k}=${v}`).join(" "));
console.log("\n7 digits: ending, cars, the middle 90% of years of manufacture, two biggest makers");
for (const e of Object.keys(e7).sort()) { const o = e7[e], t = Object.values(o).reduce((a, b) => a + b, 0); if (t < 1500) continue; let c = 0, lo = "", hi = ""; for (const y of Object.keys(o).sort()) { c += o[y]; if (!lo && c >= t * .05) lo = y; if (!hi && c >= t * .95) hi = y; }
  const mk = Object.entries(mk7[e]).sort((a, b) => b[1] - a[1]).slice(0, 2), mt = Object.values(mk7[e]).reduce((a, b) => a + b, 0); console.log(e, t, `${lo}-${hi}`, mk.map(([k, v]) => `${k} ${pc(v, mt)}`).join(" · ")); }

// taxis in the register of public vehicles
const pub = {}; const pn = await scan(SETS.public, "mispar_rechev,sug_rechev_nm", r => { const p = String(r.mispar_rechev || "").replace(/\D/g, ""), k = String(r.sug_rechev_nm || "?").trim(); pub[k] = pub[k] || {n: 0, e: {}, L: {}}; pub[k].n++; inc(pub[k].e, p.slice(-2)); inc(pub[k].L, p.length); }, 2);
log(`public register: ${pn} rows`);
for (const [k, o] of Object.entries(pub).sort((a, b) => b[1].n - a[1].n).slice(0, 12)) console.log(k, o.n, "digits", Object.entries(o.L).map(([a, b]) => `${a}=${pc(b, o.n)}`).join(" "), "· endings", Object.entries(o.e).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a, b]) => `${a}=${pc(b, o.n)}`).join(" "));
log("done");
