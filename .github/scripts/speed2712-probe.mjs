// One-off (27.12.2026, measurement thread; probe-perf branch only): how long every register of the Ministry answers, asked the way a car check asks
// them, for cars picked at random. The half-hourly pulse asks three registers for one car that is always the same, so it cannot see a register it does
// not ask, nor a car whose rows are not already in the Ministry's memory. The log holds times only: no plate, no maker, no row. About 50 requests a minute.
const API = "https://data.gov.il/api/3/action/datastore_search", sleep = ms => new Promise(r => setTimeout(r, ms));
const REG = { active: ["053cea08-09bc-40ec-8f7a-156f0677aff3"], public: ["cf29862d-ca25-4691-84f6-1be60dcb4a1e"], import: ["03adc637-b6fe-402b-9937-7c3d3afc9140"], cont: ["0866573c-40cd-4ca8-91d2-9dd2d7a492e5"],
  tech: ["56063a99-8a3e-4ff4-912e-5966c0279bad"], owners: ["bb2355dc-9ec7-4f06-9c3f-3344672171da"], recall: ["36bf1404-0be4-49d2-82dc-2f1ead4a8b93", "MISPAR_RECHEV"], tag: ["c8b9f9c8-4612-4068-934f-d4acd2e3c06e", "MISPAR RECHEV"], dpf: ["7cb2bd95-bf2e-49b6-aea1-fcb5ff6f0473"] };
const MODEL = { wltp: "142afde2-6228-49f9-8a29-9b6c3a0cbe40", counts: "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", price: "39f455bf-6db0-4926-859d-017f34eacbcb" };
async function ask(id, filters, limit, sort) {
  const p = new URLSearchParams({ resource_id: id, filters: JSON.stringify(filters), limit: String(limit) }); if (sort) p.set("sort", sort);
  const t0 = Date.now(); let rows = null, why = "";
  try { const r = await fetch(API + "?" + p, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) why = "HTTP " + r.status; else { const j = await r.json(); rows = j.result.records || []; if (limit === 0) rows = j.result.total; } }
  catch (e) { why = /abort|timeout/i.test(e.name + e.message) ? "no answer in 20 s" : "network"; }
  return { ms: Date.now() - t0, rows, why };
}
// one check: nine registers together, the three model lists from the moment the active register has answered
async function check(plate, more) {
  const T = {}, t0 = Date.now(); let bad = "";
  const act = ask(REG.active[0], { mispar_rechev: plate }, 100 + more).then(async r => { T.active = r.ms; if (r.why) bad += " active:" + r.why; const c = r.rows && r.rows[0]; if (!c) return;
    await Promise.all(Object.entries(MODEL).map(([k, id]) => ask(id, { tozeret_cd: Number(c.tozeret_cd), degem_cd: Number(c.degem_cd) }, 300 + more, "shnat_yitzur desc").then(x => { T[k] = x.ms; if (x.why) bad += ` ${k}:${x.why}`; }))); });
  await Promise.all([act, ...Object.entries(REG).filter(([k]) => k !== "active").map(([k, [id, f]]) => ask(id, { [f || "mispar_rechev"]: plate }, 100 + more).then(x => { T[k] = x.ms; if (x.why) bad += ` ${k}:${x.why}`; }))]);
  const all = Date.now() - t0, chain = T.active + Math.max(0, T.wltp || 0, T.counts || 0, T.price || 0), side = Object.keys(REG).filter(k => k !== "active").sort((a, b) => T[b] - T[a])[0];
  return { T, all, last: chain >= T[side] ? "active+model" : side, bad };
}
const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; }, top = a => Math.max(0, ...a);
const total = (await ask(REG.active[0], {}, 0)).rows; if (!total) { console.log("the active register's size did not arrive"); process.exit(1); }
const N = Number(process.env.CARS || 14), cold = [], warm = [];
for (let i = 0; i < N; i++) {
  const t0 = Date.now(); let row = null;
  for (let k = 0; k < 4 && !row; k++) { const r = await ask(REG.active[0], { _id: 1 + Math.floor(Math.random() * total) }, 1); row = r.rows && r.rows[0]; }
  if (!row) { console.log(`car ${i + 1}: no car found`); continue; }
  await sleep(2500);
  const plate = String(row.mispar_rechev), a = await check(plate, 0); await sleep(2500); const b = await check(plate, 2); cold.push(a); warm.push(b);
  const f = x => Object.keys({ ...REG, ...MODEL }).map(k => `${k} ${x.T[k] ?? "-"}`).join(", ");
  console.log(`car ${i + 1} first: ${a.all} ms, last ${a.last}${a.bad} | ${f(a)}`); console.log(`car ${i + 1} again: ${b.all} ms, last ${b.last}${b.bad} | ${f(b)}`);
  await sleep(Math.max(0, 30000 - (Date.now() - t0)));
}
for (const [n, L] of [["first", cold], ["again", warm]]) {
  console.log(`SUMMARY ${n}: ${L.length} cars, median ${med(L.map(x => x.all))} ms, over 2 s ${L.filter(x => x.all >= 2000).length}, over 5 s ${L.filter(x => x.all >= 5000).length}; last: ${Object.entries(L.reduce((o, x) => (o[x.last] = (o[x.last] || 0) + 1, o), {})).map(([k, v]) => k + " " + v).join(", ")}`);
  console.log(`SUMMARY ${n} by register, median/max: ` + Object.keys({ ...REG, ...MODEL }).map(k => { const v = L.map(x => x.T[k]).filter(x => x != null); return `${k} ${med(v)}/${top(v)}`; }).join(", "));
}
