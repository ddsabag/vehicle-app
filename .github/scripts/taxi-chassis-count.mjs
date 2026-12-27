// The figure "off the road" of a model counts every number in the registers of cancelled cars. This asks the registers themselves, by the chassis:
// how many of the cancelled numbers belong to a car that is on the road today under another number, among taxi numbers (they end with 25 or 26) and among the rest.
// Whole registers, read once each. Counts only: no number and no chassis is printed or kept.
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
const chassis = s => { const t = norm(s).replace(/[^A-Z0-9]/g, ""); return t.length >= 11 && /\d/.test(t) ? t : ""; };
const hash = s => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return 4294967296 * (2097151 & b) + (a >>> 0); };
const pub = new Map(); log("public: " + await scan(ID.public, "mispar_rechev,bitul_cd", r => pub.set(Number(r.mispar_rechev), norm(r.bitul_cd))));
const co = new Map(), rows = [], coOf = (cd, m, y) => { const k = cd + "|" + m + "|" + y; let i = co.get(k); if (i === undefined) { i = rows.length; co.set(k, i); rows.push({cd, m, y, a: 0, aT: 0, c: 0, cT: 0, back: 0, backT: 0}); } return i; }, nm = {};
// every cancelled number: its chassis -> model cohort, whether it is a taxi number, and the code the public register gives it
const by = new Map(), noChassis = {taxi: 0, other: 0}, len = {}; let twice = 0;
for (const id of ID.cancel) {
  const f = await fieldsOf(id), ch = f.find(x => /misgeret|shilda/i.test(x)); console.log(`   chassis column: ${ch || "none"}`);
  log("cancel: " + await scan(id, ["mispar_rechev", "tozeret_cd", "kinuy_mishari", "shnat_yitzur", ch].filter(Boolean).join(","), r => {
    const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd), n = Number(r.mispar_rechev); if (!y || !m || !cd) return;
    const i = coOf(cd, m, y), t = taxi(n); rows[i].c++; if (t) rows[i].cT++;
    if (y < 2000) return;
    const s = ch ? chassis(r[ch]) : ""; if (!s) { noChassis[t ? "taxi" : "other"]++; return; }
    len[s.length] = (len[s.length] || 0) + 1; const h = hash(s); if (by.has(h)) twice++; by.set(h, {i, t, n, p: t ? pub.get(n) : undefined, hit: 0});
  }));
}
console.log(`   cancelled numbers of model years from 2000 with no chassis written: ${JSON.stringify(noChassis)}; lengths ${JSON.stringify(len)}; the same chassis on two cancelled numbers: ${twice}`);
let seen = 0, noCh = 0;
log("active: " + await scan(ID.active, "mispar_rechev,tozeret_cd,kinuy_mishari,shnat_yitzur,tozeret_nm,misgeret", r => {
  const y = Number(r.shnat_yitzur), m = norm(r.kinuy_mishari), cd = cdOf(r.tozeret_cd), n = Number(r.mispar_rechev); if (!y || !m || !cd) return;
  const o = rows[coOf(cd, m, y)]; o.a++; if (taxi(n)) o.aT++; nm[cd] ||= String(r.tozeret_nm || "").trim().split(" ")[0];
  if (y < 2000) return; const s = chassis(r.misgeret); if (!s) { noCh++; return; } seen++;
  const e = by.get(hash(s)); if (e && e.n !== n) e.hit = office(n) ? 1 : taxi(n) ? 2 : 3;
}));
console.log(`   on the road, model years from 2000: ${seen} with a chassis, ${noCh} without`);
const T = {taxi: [0, 0, 0, 0], other: [0, 0, 0, 0]}, code = {}, YR = {};
for (const e of by.values()) { T[e.t ? "taxi" : "other"][e.hit]++; const o = rows[e.i]; if (e.hit) { o.back++; if (e.t) o.backT++; } if (e.t) { const q = code[e.p ?? "not there"] ||= [0, 0]; q[e.hit ? 1 : 0]++; const z = YR[o.y] ||= [0, 0]; z[e.hit ? 1 : 0]++; } }
const line = a => `${a.reduce((x, y) => x + y, 0)} cancelled | not on the road ${a[0]} | on the road under a number of the office's series ${a[1]}, under a taxi number ${a[2]}, under another number ${a[3]}`;
console.log("\n===== taxi numbers: " + line(T.taxi) + "\n===== all the other numbers: " + line(T.other));
console.log("\n===== taxi numbers by the code in the public register: not on the road / on the road\n" + Object.entries(code).sort().map(([k, v]) => `   ${k}: ${v[0]} / ${v[1]}`).join("\n"));
console.log("\n===== taxi numbers by model year: not on the road / on the road\n" + Object.entries(YR).map(([k, v]) => `   ${k}: ${v[0]} / ${v[1]} (${Math.round(100 * v[1] / (v[0] + v[1]))}%)`).join("\n"));
// against the average: as counted today, without taxi numbers on both sides, and by the chassis (a cancelled number whose car is on the road is not off it)
const Y = {}, F = ["a", "aT", "c", "cT", "back", "backT"]; for (const o of rows) if (o.y >= 2000) { const q = Y[o.y] ||= Object.fromEntries(F.map(f => [f, 0])); for (const f of F) q[f] += o[f]; }
const G = {}; for (const o of rows) if (o.y >= 2000) {
  const g = G[o.cd + "|" + o.m] ||= {k: `${nm[o.cd] || o.cd} ${o.m}`, a: 0, aT: 0, c: 0, cT: 0, back: 0, backT: 0, e0: 0, e1: 0, e2: 0}, q = Y[o.y]; for (const f of F) g[f] += o[f];
  g.e0 += (o.a + o.c) * q.c / (q.a + q.c); g.e1 += (o.a - o.aT + o.c - o.cT) * (q.c - q.cT) / (q.a - q.aT + q.c - q.cT); g.e2 += (o.a + o.c - o.back) * (q.c - q.back) / (q.a + q.c - q.back);
}
const L = Object.values(G).filter(g => g.a >= 3000).map(g => ({...g, r0: g.c / g.e0, r1: (g.c - g.cT) / g.e1, r2: (g.c - g.back) / g.e2}));
const show = l => l.forEach(g => console.log(`${g.k}: today ${g.r0.toFixed(2)}, without taxi numbers ${g.r1.toFixed(2)}, by the chassis ${g.r2.toFixed(2)} | on the road ${g.a}, cancelled ${g.c}, of them taxi numbers ${g.cT}, of them on the road under another number ${g.back} (taxi ${g.backT})`));
console.log(`\n===== ${L.length} models with 3,000 cars on the road. The top 15 as counted today`); show([...L].sort((a, b) => b.r0 - a.r0).slice(0, 15));
console.log("\n===== the top 15 by the chassis"); show([...L].sort((a, b) => b.r2 - a.r2).slice(0, 15));
console.log("\n===== the 20 models where the simple rule (no taxi numbers) and the chassis differ most"); show([...L].sort((a, b) => Math.abs(b.r1 - b.r2) - Math.abs(a.r1 - a.r2)).slice(0, 20));
const far = (x, y, d) => L.filter(g => Math.abs(g[x] - g[y]) >= d).length;
console.log(`\n===== models whose figure moves by 0.1 or more: today against the chassis ${far("r0", "r2", .1)}, the simple rule against the chassis ${far("r1", "r2", .1)}; by 0.2 or more: ${far("r0", "r2", .2)} and ${far("r1", "r2", .2)}`);
const up = (x, y) => L.filter(g => g[x] >= 1.1 && g[y] <= 1).map(g => g.k), tot = {}; for (const f of F) tot[f] = Object.values(G).reduce((s, g) => s + g[f], 0);
console.log(`said to be a tenth or more above the average and are not, by the chassis: ${up("r0", "r2").join(", ") || "none"}; by the simple rule: ${up("r0", "r1").join(", ") || "none"}`);
console.log("all, model years from 2000: " + JSON.stringify(tot));
