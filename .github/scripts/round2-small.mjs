// Side branch only. Round 2, 25.12.2026: (1) names of fewer than 50 cars that are a page's own model in another spelling («MG 3»), counted by year today, on 6.10 and on 6.11
// like round2-asof.mjs; (2) what «JUMP» of Citroen is, a Jumpy or a Jumper: the names every type number of it carries. Counts of models only, no plates.
const U = "https://data.gov.il/api/3/action/datastore_search", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"], DAYS = [20261006, 20261106];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(2500 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 120)); }
const day = v => { const s = String(v ?? "").trim(); let m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(s); if (m) return m[1] * 10000 + m[2] * 100 + Number(m[3] || 1); m = /^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/.exec(s); return m ? m[3] * 10000 + m[2] * 100 + Number(m[1]) : 0; };
const code = (id, cd) => id === GONE[1] || id === GONE[2] ? String(cd).padStart(4, "0") : cd;
const rows = async (id, f, fields) => { const out = []; for (let o = 0; ; o += 5000) { const r = (await call({resource_id: id, limit: "5000", offset: String(o), sort: "_id", fields, filters: JSON.stringify(f)})).records; out.push(...r); if (r.length < 5000) return out; } };
const out = {};
for (const [cd, n] of [[443, "MG 3"], [443, "MG3"], [416, "DEED"]]) { const y = {}, put = (r, v) => { const e = y[Number(r.shnat_yitzur)] ||= [0, 0, 0, 0, 0, 0]; v.forEach((x, i) => e[i] += x); }; let name = "";
  for (const r of await rows(ACTIVE, {tozeret_cd: cd, kinuy_mishari: n}, "tozeret_nm,shnat_yitzur,moed_aliya_lakvish")) { name ||= r.tozeret_nm; const d = day(r.moed_aliya_lakvish), on = DAYS.map(D => d < D ? 1 : 0); put(r, [1, 0, on[0], 0, on[1], 0]); }
  for (const id of GONE) for (const r of await rows(id, {tozeret_cd: code(id, cd), kinuy_mishari: n}, "tozeret_nm,shnat_yitzur,moed_aliya_lakvish,bitul_dt")) { name ||= r.tozeret_nm; const b = day(r.bitul_dt), d = day(r.moed_aliya_lakvish), v = [0, 1]; DAYS.forEach(D => { const off = b < D; v.push(!off && d < D ? 1 : 0, off ? 1 : 0); }); put(r, v); }
  out[cd + "|" + n] = {name, y}; }
console.log("SMALL " + JSON.stringify(out));
const T = new Map();
for (const n of ["JUMP", "JUMP HDI"]) for (const id of GONE) for (const r of await rows(id, {tozeret_cd: code(id, 817), kinuy_mishari: n}, "degem_nm,shnat_yitzur")) { const t = String(r.degem_nm || "").trim(), e = T.get(t) || T.set(t, {n: 0, y: new Set()}).get(t); e.n++; e.y.add(r.shnat_yitzur); }
for (const [t, e] of [...T].sort((a, b) => b[1].n - a[1].n)) { const names = {}; for (const id of [ACTIVE, ...GONE]) for (const r of await rows(id, {tozeret_cd: code(id, 817), degem_nm: t}, "kinuy_mishari")) { const k = String(r.kinuy_mishari || "(no name)").trim(); names[k] = (names[k] || 0) + 1; }
  console.log(`TYPE ${t} ${e.n} ${[...e.y].sort().join(",")} | ${Object.entries(names).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + " " + v).join("; ")}`); }
