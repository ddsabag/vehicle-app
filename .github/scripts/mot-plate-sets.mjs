// Which of the Ministry of Transport's open tables on data.gov.il are keyed by a vehicle number, and does the car page read each one
// (PLATE_SETS / MODEL_SETS in index.html)? Read-only: prints dataset names, ids, totals and field names, never a row. Runs on GitHub
// through inspect.yml (data.gov.il is not reachable from the development container):  script=mot-plate-sets.mjs
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async (act, params) => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(API + act + "?" + new URLSearchParams(params), {headers: {Accept: "application/json"}, signal: AbortSignal.timeout(60000)});
      if (!r.ok) throw new Error(act + " HTTP " + r.status);
      return (await r.json()).result;
    } catch (e) { if (i >= 2) throw e; await sleep(2000 * (i + 1)); }
  }
};
const html = fs.readFileSync("index.html", "utf8");
const ids = s => new Set([...s.matchAll(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g)].map(m => m[1]));
const plateRead = ids(html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS")));
const modelRead = ids(html.slice(html.indexOf("const MODEL_SETS"), html.indexOf("const MODEL_SETS") + 1200));
const anyRead = ids(html);   // any table id the page names anywhere
const PLATE = /mispar.?rechev|mispar.?rishui|מספר.?רכב|מספר.?רישוי|plate/i;
const orgs = (await get("organization_list", {all_fields: "true", limit: "1000"})).filter(o => /תחבורה|transport/i.test(`${o.title || ""} ${o.name || ""}`));
console.log("organisations: " + orgs.map(o => `${o.name} (${o.title}, ${o.package_count} datasets)`).join("; "));
const rows = [];
for (const o of orgs) {
  const pk = [];
  for (let start = 0; ; start += 200) {
    const r = await get("package_search", {fq: `organization:${o.name}`, rows: "200", start: String(start)});
    pk.push(...r.results); if (start + 200 >= r.count) break;
  }
  console.log(`\n===== ${o.title}: ${pk.length} datasets =====`);
  for (const p of pk) for (const res of p.resources.filter(r => r.datastore_active)) {
    await sleep(150);
    let f = [], total = "?";
    try { const d = await get("datastore_search", {resource_id: res.id, limit: "0"}); f = d.fields.map(x => x.id).filter(x => x !== "_id"); total = d.total; }
    catch (e) { console.log(`ERR | ${p.title} | ${res.id} | ${e.message}`); continue; }
    const key = f.find(x => PLATE.test(x)) || "";
    const tag = plateRead.has(res.id) ? "READ-PLATE" : modelRead.has(res.id) ? "READ-MODEL" : anyRead.has(res.id) ? "NAMED" : key ? "NOT-READ-PLATE" : "other";
    rows.push(tag);
    console.log(`${tag} | ${p.title} | ${res.name || ""} | ${res.id} | total=${total} | key=${key} | modified=${(res.last_modified || res.metadata_modified || "").slice(0, 10)} | fields=${f.slice(0, 14).join(",")}`);
  }
}
const n = t => rows.filter(x => x === t).length;
console.log(`\nsummary: ${rows.length} tables; read by plate ${n("READ-PLATE")} of ${plateRead.size}; read by model ${n("READ-MODEL")}; named elsewhere ${n("NAMED")}; keyed by a vehicle number and not read ${n("NOT-READ-PLATE")}`);
