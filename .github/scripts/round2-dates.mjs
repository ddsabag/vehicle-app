// round2-dates.mjs: which registers of the ministry hold a test date and a licence date at all, by the names of their columns, and in how many of 1,000 rows the two are filled.
// Only names of columns and counts are printed
const API = "https://data.gov.il/api/3/action/datastore_search";
const REGS = {active: "053cea08-09bc-40ec-8f7a-156f0677aff3", moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140",
  inactive: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", inactive2: "6f6acd03-f351-4a8f-8ecf-df792f4f573a", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad", owners: "bb2355dc-9ec7-4f06-9c3f-3344672171da", prices: "39f455bf-6db0-4926-859d-017f34eacbcb"};
const call = async p => { for (let i = 0; i < 6; i++) { try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(60000)}); const j = await r.json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); } return null; };
for (const [name, id] of Object.entries(REGS)) {
  const r = await call({resource_id: id, limit: "1000"}); if (!r) { console.log(`SCRIPT ${name}: no answer`); continue; }
  const f = r.fields.map(x => x.id), dates = f.filter(x => /_dt$|date|tokef|mivchan|moed|taarich/i.test(x)), own = f.filter(x => /baalut|baal|mkoriut/i.test(x));
  const full = c => r.records.filter(x => String(x[c] ?? "").trim()).length;
  console.log(`SCRIPT ${name}: rows ${r.total}, columns ${f.length}. dates: ${dates.map(c => `${c} (${full(c)} of ${r.records.length})`).join(", ") || "none"}. owner: ${own.map(c => `${c} (${full(c)})`).join(", ") || "none"}`);
  if (name === "prices" || name === "moto" || name === "heavy") console.log(`SCRIPT   ${name} columns: ${f.join(" ")}`);
}
