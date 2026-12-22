// Read-only probe (data thread, 22.12.2026, not for main): which cars of the active register have a row in the technical register (56063a99: the
// km at the last test, the first registration, changes), by production year. On 20.12 the page showed a 2017 car with none of these and said
// nothing, while the register held its row: if every car since some year has a row, an empty answer there is worth one more ask.
// Runs in inspect.yml (script=tech-cover.mjs). The report is PUBLIC: plates stay inside the runner, every printed line is a count.
// QUERIES: from=1996;to=2026;pages=2;limit=50 (all optional). About 5 requests a year, one at a time, under limit a minute.
const O = Object.fromEntries(String(process.env.QUERIES || "").split(/[;,]\s*(?=[a-z]+=)/).map(s => s.split("=")).filter(a => a[1]).map(([k, v]) => [k.trim(), v.trim()]));
const FROM = +(O.from || 1996), TO = +(O.to || 2026), PAGES = +(O.pages || 2), LIMIT = Math.min(55, +(O.limit || 50));
const API = "https://data.gov.il/api/3/action/datastore_search", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", TECH = "56063a99-8a3e-4ff4-912e-5966c0279bad";
const sleep = ms => new Promise(r => setTimeout(r, ms)), HITS = [], T0 = Date.now(); let n = 0, retried = 0;
async function ask(p) {
  for (let a = 0; a < 4; a++) {
    for (;;) { const t = Date.now(); while (HITS.length && HITS[0] < t - 60000) HITS.shift(); if (HITS.length < LIMIT) break; await sleep(500); }
    HITS.push(Date.now()); n++;
    try { const r = await fetch(API + "?" + new URLSearchParams(p), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30000) });
      if (r.ok) { const j = await r.json(); if (j.success) return j.result; } } catch {}
    retried++; await sleep(4000 * (a + 1));
  }
  throw new Error("no answer after 4 tries");
}
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + "%" : "-", now = new Date(), age = s => { const m = /^(\d{4})-(\d{1,2})/.exec(String(s || "")); return m ? (now.getUTCFullYear() - +m[1]) * 12 + now.getUTCMonth() + 1 - +m[2] : null; };
console.log("year | active cars | sampled | in the technical register | of them with km | missing: on the road up to 3 months / private P / commercial M / other");
const miss = {};
for (let y = TO; y >= FROM; y--) {
  const total = (await ask({ resource_id: ACTIVE, filters: JSON.stringify({ shnat_yitzur: y }), limit: 1, fields: "mispar_rechev" })).total;
  if (!total) { console.log(`${y} | 0`); continue; }
  let s = 0, has = 0, km = 0, fresh = 0; const kind = { P: 0, M: 0, x: 0 };
  for (let k = 0; k < PAGES; k++) {
    const off = Math.floor(Math.random() * Math.max(1, total - 200));
    const rows = (await ask({ resource_id: ACTIVE, filters: JSON.stringify({ shnat_yitzur: y }), limit: 200, offset: off, sort: "_id", fields: "mispar_rechev,sug_degem,moed_aliya_lakvish" })).records;
    const t = (await ask({ resource_id: TECH, filters: JSON.stringify({ mispar_rechev: rows.map(r => String(r.mispar_rechev)) }), limit: 1000, fields: "mispar_rechev,kilometer_test_aharon" })).records;
    const T = new Map(t.map(r => [String(r.mispar_rechev), r]));
    for (const r of rows) { s++; const x = T.get(String(r.mispar_rechev)); if (x) { has++; if (+x.kilometer_test_aharon > 0) km++; continue; }
      const a = age(r.moed_aliya_lakvish); if (a !== null && a <= 3) fresh++; else kind[r.sug_degem === "P" || r.sug_degem === "M" ? r.sug_degem : "x"]++; }
  }
  console.log(`${y} | ${total} | ${s} | ${has} (${pct(has, s)}) | ${km} (${pct(km, s)}) | ${s - has}: ${fresh} / ${kind.P} / ${kind.M} / ${kind.x}`);
}
console.log(`requests ${n}, retried ${retried}, ${Math.round((Date.now() - T0) / 1000)} s`);
