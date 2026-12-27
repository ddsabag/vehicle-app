// Side branch only. Round 2, 27.12.2026: how many cars that are "off the road for good" still drive under another number. A taxi that turns private gets a new number,
// and its old registration is struck off; the same car then stands in two registers. The body number (misgeret) tells: it stays with the car. The numbers and the
// body numbers stay in memory, only counts by kind, year and model are printed.
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = {new: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", oldA: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", oldB: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const LIVE = {private: "053cea08-09bc-40ec-8f7a-156f0677aff3", public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", lapsed: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099"};
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), cd0 = x => String(Number(String(x ?? "").trim()) || "");
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const kindOf = nm => /מונית/.test(nm) ? "taxi" : /אוטובוס|אופנוע|קטנוע|טרקטור|גרור|גורר|נתמך|עבודה/.test(nm) ? "other" : /פרטי|שטח|זעיר|סיור|מדברי/.test(nm) ? "private" : /מרכב אחוד|משא/.test(nm) ? "commercial" : "other";
// body number -> [plate, kind, year, "code|NAME", when struck off]; the numbers as they are written, without spaces and signs
const body = v => up(v).replace(/[^A-Z0-9]/g, ""), gone = new Map(); let short = 0, twice = 0;
for (const [reg, id] of Object.entries(GONE)) {
  const cols = (await call({resource_id: id, limit: "0"})).fields.map(x => x.id), want = ["mispar_rechev", "misgeret", "sug_rechev_nm", "tozeret_cd", "kinuy_mishari", "shnat_yitzur", "bitul_dt"].filter(x => cols.includes(x));
  console.log(`SCRIPT ${reg}`, await all(id, want.join(","), r => { const y = Number(r.shnat_yitzur), b = body(r.misgeret); if (!(y >= 1996)) return; if (b.length < 9) { short++; return; } if (gone.has(b)) twice++; gone.set(b, [Number(r.mispar_rechev), kindOf(String(r.sug_rechev_nm)), y, cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari), String(r.bitul_dt || "").slice(0, 7)]); }), "rows", sec());
}
console.log(`SCRIPT body numbers ${gone.size}, too short ${short}, struck off twice ${twice}`);
const tot = new Map(), alive = new Map(), per = new Map(), same = new Map(), where = new Map(), name = new Map(), diff = new Map(), old = new Map();
for (const [, k, y, n] of gone.values()) { add(tot, k + "|" + y); add(name, n); }
const live = new Set();   // a body number once, whatever the register
for (const [reg, id] of Object.entries(LIVE)) {
  const cols = (await call({resource_id: id, limit: "0"})).fields.map(x => x.id); if (!cols.includes("misgeret")) { console.log(`SCRIPT ${reg} has no body number:`, cols.join(" ")); continue; }
  const nm = cols.includes("kinuy_mishari") ? ",kinuy_mishari,tozeret_cd" : "";
  console.log(`SCRIPT live ${reg}`, await all(id, "mispar_rechev,misgeret" + nm, r => { const b = body(r.misgeret), g = gone.get(b); if (!g || live.has(b)) return; live.add(b); if (g[0] === Number(r.mispar_rechev)) { add(same, reg + " " + g[1]); return; }
    add(alive, g[1] + "|" + g[2]); add(where, g[1] + " now in " + reg); add(per, g[3]); if (nm && cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari) !== g[3]) add(diff, g[3] + " -> " + cd0(r.tozeret_cd) + "|" + up(r.kinuy_mishari)); }), "rows", sec());
}
for (const [k, n] of [...where].sort((a, b) => b[1] - a[1])) console.log(`SCRIPT W ${k}: ${n}`);
for (const [k, n] of same) console.log(`SCRIPT S the same number on the road and struck off, ${k}: ${n}`);
for (let y = 2026; y >= 1996; y--) console.log(`SCRIPT Y ${y} ` + ["private", "taxi", "commercial", "other"].map(k => `${k} ${tot.get(k + "|" + y) || 0} alive ${alive.get(k + "|" + y) || 0}`).join("; "));
for (const [k, n] of [...per].sort((a, b) => b[1] - a[1]).slice(0, 80)) console.log(`SCRIPT M ${k} struck off ${name.get(k)} of them drive ${n}`);
for (const [k, n] of [...diff].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`SCRIPT D ${k} ${n}`);
console.log("SCRIPT done", sec());
