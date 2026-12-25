// A probe of the CEO thread (25.12.2026, proof round, line 3), never for main. Counts only: no plate is printed, kept or written, and a cell under 20 cars is "few".
// The data thread's proof of "may have been a taxi" says that a former public vehicle gets a new number out of the licensing office's own series (first digits 900 to 945, last two 01).
// The public ownership file holds cars with a history whose number is of that series too. What are they: personal imports, or former taxis that the page does not know?
const API = "https://data.gov.il/api/3/action/datastore_search", OWN = "https://raw.githubusercontent.com/ddsabag/vehicle-app/own-data/o/";
const ID = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140"};
async function call(params, tries = 7) { for (let i = 0; i < tries; i++) { try { const r = await fetch(API, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(params), signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("no answer from the register"); }
const S = v => String(v ?? "").trim(), c = n => n < 20 ? "few" : n, tab = (name, m, k = 14) => console.log(name + ": " + [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([a, b]) => `${a} ${c(b)}`).join(" | ")), add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
const own = new Map();
for (let x = 0; x < 10; x++) { const t = await (await fetch(`${OWN}${x}01.txt`)).text(); for (const l of t.split("\n")) { const [p, r] = l.trim().split("|"); if (!/^9[0-4]\d{5}1$/.test(p || "") || p.slice(-2) !== "01") continue; const rec = (r || "").split(",").map(a => a.split(":").map(Number)); own.set(Number(p), rec); } }
console.log("cars of the series with a history:", own.size);
const imp = new Map(); { const r = await call({resource_id: ID.import, limit: 32000, fields: ["mispar_rechev", "sug_yevu"]}); console.log("personal imports:", r.records.length, "of", r.total); for (const x of r.records) imp.set(Number(x.mispar_rechev), S(x.sug_yevu)); }
const inSeries = p => p >= 90000000 && p < 95000000 && p % 100 === 1; let k = 0; for (const p of imp.keys()) if (inSeries(p)) k++; console.log("personal imports in the series:", k);
const kind = new Map(), rest = []; for (const p of own.keys()) if (imp.has(p)) add(kind, imp.get(p) || "no kind"); else rest.push(p);
tab("with a history and a personal import", kind); console.log("with a history and NOT a personal import:", rest.length);
const A = []; for (let i = 0; i < rest.length; i += 400) { const r = await call({resource_id: ID.active, limit: 2000, filters: {mispar_rechev: rest.slice(i, i + 400)}}); A.push(...r.records); }
console.log("of them in the active register:", A.length, "| first field names seen:", Object.keys(A[0] || {}).length);
const y = d => Number((/^(\d{4})/.exec(S(d)) || [])[1] || 0), m = {};
for (const n of ["sug_degem", "instruction", "born", "gap", "fuel", "colour", "trim", "maker", "together"]) m[n] = new Map();
for (const r of A) { const p = Number(r.mispar_rechev), f = Math.floor((own.get(p)[0] || [0])[0] / 100), ro = y(r.moed_aliya_lakvish), gap = f - ro, no = !S(r.horaat_rishum), w = /לבן|שנהב/.test(S(r.tzeva_rechev)), d = /דיזל|סולר/.test(S(r.sug_delek_nm));
  add(m.sug_degem, S(r.sug_degem) || "empty"); add(m.instruction, no ? "empty" : "has one"); add(m.born, ro); add(m.gap, "history starts " + (gap <= 0 ? "the same year" : gap + " years later")); add(m.fuel, S(r.sug_delek_nm)); add(m.colour, w ? "white" : "other"); add(m.trim, /TAXI/i.test(S(r.ramat_gimur)) ? "TAXI" : "other"); add(m.maker, S(r.tozeret_nm).split(" ")[0]); add(m.together, `${no ? "no instruction" : "instruction"}, ${w ? "white" : "other colour"} ${d ? "diesel" : "other fuel"}, ${gap <= 0 ? "same year" : "later"}`); }
for (const [n, v] of Object.entries(m)) tab(n, v);
const pub = []; for (let i = 0; i < rest.length; i += 400) { const r = await call({resource_id: ID.public, limit: 2000, filters: {mispar_rechev: rest.slice(i, i + 400)}, fields: ["mispar_rechev", "sug_rechev_nm"]}); pub.push(...r.records); } console.log("of them in the public vehicles' register:", c(pub.length));
