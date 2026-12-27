// The figure "off the road" of a model counts every number in the registers of cancelled cars. A taxi that turns private gets a new number (the office's own
// series: 900 to 944 at the start, 01 at the end), and its old number (it ends with 25 or 26) is cancelled although the car still drives.
// How much of the figure is that? Whole registers, read once each. Counts only: no number is printed or kept.
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", cancel: ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"]};
async function call(p, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
  throw new Error("no answer " + p.resource_id);
}
async function scan(id, fields, f) { let n = 0; for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields}); r.records.forEach(f); n += r.records.length; if (r.records.length < PAGE) return n; } }
const fieldsOf = async id => (await call({resource_id: id, limit: "1"})).fields.map(f => f.id);
const norm = s => String(s || "").trim().toUpperCase(), cdOf = x => String(Number(String(x ?? "").trim()) || "");
const taxi = n => n % 100 === 25 || n % 100 === 26, office = n => n >= 90000000 && n < 94500000 && n % 100 === 1;
const pf = await fieldsOf(ID.public); log("public register: " + pf.join(","));
const cf = await fieldsOf(ID.cancel[0]); log("cancelled register: " + cf.join(","));
const FINAL = new Set(["2", "3", "5", "6", "8", "M"]), pub = new Map(), codeF = pf.find(f => /bitul_cd/i.test(f)), codes = {};
log("public: " + await scan(ID.public, ["mispar_rechev", codeF].filter(Boolean).join(","), r => { const c = norm(r[codeF]); codes[c] = (codes[c] || 0) + 1; pub.set(Number(r.mispar_rechev), c); }));
console.log("   codes: " + JSON.stringify(codes));
const C = new Map(), get = (cd, m, y) => { const k = cd + "|" + m + "|" + y; let o = C.get(k); if (!o) C.set(k, o = {cd, m, y, a: 0, aT: 0, aO: 0, c: 0, cT: 0}); return o; }, nm = {};
const dtF = cf.find(f => /bitul_dt|bitul_date|taarich_bitul/i.test(f)), month = {};
for (const id of ID.cancel) log("cancel: " + await scan(id, ["mispar_rechev", "tozeret_cd", "kinuy_mishari", "shnat_yitzur", id === ID.cancel[0] ? dtF : null].filter(Boolean).join(","), r => {
  const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd), n = Number(r.mispar_rechev); if (!y || !m || !cd) return;
  const o = get(cd, m, y); o.c++; if (taxi(n)) o.cT++;
  if (taxi(n) && dtF && r[dtF]) { const d = String(r[dtF]).replace(/\D/g, "").slice(0, 6), k = /^20\d\d(0[1-9]|1[0-2])$/.test(d) ? d : "other", q = month[k] ||= {all: 0, final: 0, other: 0, none: 0}, p = pub.get(n); q.all++; if (p === undefined) q.none++; else if (FINAL.has(p)) q.final++; else q.other++; }
}));
const mk = Object.keys(month).sort().slice(-16); console.log("   taxi numbers cancelled, by month: all / of them in the public register as scrapped, total loss, abroad or destroyed / not there at all\n   " + mk.map(k => `${k}: ${month[k].all}/${month[k].final}/${month[k].none}`).join("  "));
log("active: " + await scan(ID.active, "mispar_rechev,tozeret_cd,kinuy_mishari,shnat_yitzur,tozeret_nm", r => {
  const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd), n = Number(r.mispar_rechev); if (!y || !m || !cd) return;
  const o = get(cd, m, y); o.a++; if (taxi(n)) o.aT++; if (office(n)) o.aO++; nm[cd] ||= String(r.tozeret_nm || "").trim().split(" ")[0];
}));
const Y = {}; for (const o of C.values()) if (o.y >= 2000) { const q = Y[o.y] ||= {a: 0, aT: 0, aO: 0, c: 0, cT: 0}; for (const f of ["a", "aT", "aO", "c", "cT"]) q[f] += o[f]; }
console.log("\n===== by model year: share off the road as counted today | without taxi numbers on both sides | cancelled taxi numbers | cars with a number of the office's series, on the road");
for (const y of Object.keys(Y)) { const q = Y[y]; console.log(`${y}: ${(100 * q.c / (q.a + q.c)).toFixed(1)}% | ${(100 * (q.c - q.cT) / (q.a - q.aT + q.c - q.cT)).toFixed(1)}% | ${q.cT} | ${q.aO}`); }
const G = {}; for (const o of C.values()) if (o.y >= 2000) { const g = G[o.cd + "|" + o.m] ||= {k: `${nm[o.cd] || o.cd} ${o.m}`, a: 0, aT: 0, aO: 0, c: 0, cT: 0, e0: 0, e1: 0}, q = Y[o.y]; for (const f of ["a", "aT", "aO", "c", "cT"]) g[f] += o[f]; g.e0 += (o.a + o.c) * q.c / (q.a + q.c); g.e1 += (o.a - o.aT + o.c - o.cT) * (q.c - q.cT) / (q.a - q.aT + q.c - q.cT); }
const L = Object.values(G).filter(g => g.a >= 3000).map(g => ({...g, r0: g.c / g.e0, r1: (g.c - g.cT) / g.e1, s0: 100 * g.c / (g.a + g.c), s1: 100 * (g.c - g.cT) / (g.a - g.aT + g.c - g.cT)}));
const show = l => l.forEach(g => console.log(`${g.k}: against the average ${g.r0.toFixed(2)} -> ${g.r1.toFixed(2)} | off the road ${g.s0.toFixed(1)}% -> ${g.s1.toFixed(1)}% | on the road ${g.a}, cancelled ${g.c}, taxi numbers among them ${g.cT}, office's series on the road ${g.aO}`));
console.log(`\n===== ${L.length} models with 3,000 cars on the road. The top 15 as counted today`); show([...L].sort((a, b) => b.r0 - a.r0).slice(0, 15));
console.log("\n===== the top 15 without taxi numbers"); show([...L].sort((a, b) => b.r1 - a.r1).slice(0, 15));
console.log("\n===== the 25 models that change the most"); show([...L].sort((a, b) => (b.r0 - b.r1) - (a.r0 - a.r1)).slice(0, 25));
const side = L.filter(g => (g.r0 >= 1.1 && g.r1 <= 1.0)); console.log(`\n===== ${side.length} models said to be above the average by a tenth or more that are not: ${side.map(g => g.k).join(", ")}`);
const all = Object.values(G).reduce((s, g) => { for (const f of ["a", "aT", "aO", "c", "cT"]) s[f] += g[f]; return s; }, {a: 0, aT: 0, aO: 0, c: 0, cT: 0}); console.log("\nall, model years from 2000: " + JSON.stringify(all));
