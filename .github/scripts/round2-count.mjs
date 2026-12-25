// Side branch only. Round 2 of the check of 25.12.2026: 40 numbers as printed on 20 small and middling model pages (round2-sample.json: a random draw, none of them
// among the 111 of verify-counts.mjs), counted again car by car. It shares no code with modelstats.mjs. Prints counts of models only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", REG = "053cea08-09bc-40ec-8f7a-156f0677aff3", TEST = "56063a99-8a3e-4ff4-912e-5966c0279bad",
  HANDS = "bb2355dc-9ec7-4f06-9c3f-3344672171da", OPEN = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function ask(p) { for (let i = 1; i <= 10; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(90000)})).json(); if (j.success) return j.result; } catch {} await wait(2500 * i); } throw new Error("no answer: " + p.resource_id); }
async function all(id, fields, filters, extra = {}) { const rows = []; for (;;) { const r = await ask({resource_id: id, fields, sort: "_id", limit: "5000", offset: String(rows.length), filters: JSON.stringify(filters), ...extra}); rows.push(...r.records); if (r.records.length < 5000) return rows; } }
async function byPlate(id, col, fields, plates) { const out = []; for (let i = 0; i < plates.length; i += 250) out.push(...await all(id, fields, {[col]: plates.slice(i, i + 250)})); return out; }
const pages = JSON.parse(fs.readFileSync(new URL("round2-sample.json", import.meta.url), "utf8"));
let ok = 0, n = 0;
async function one(p) {
  const console = {log: x => p.log.push(x)}, say = (slug, what, page, now, good) => { n++; if (good) ok++; console.log(`${good ? "ok  " : "DIFF"} ${slug} ${what}: page ${page}, counted ${now}`); };
  try {
    const want = new Set(p.keys), names = [...new Set(p.keys.map(k => k.slice(k.indexOf("|") + 1)))], years = new Set(p.years), cars = new Map(), other = {};
    for (const nm of names) for (const r of await all(REG, "mispar_rechev,tozeret_cd,shnat_yitzur,kinuy_mishari", {kinuy_mishari: nm})) {
      const k = r.tozeret_cd + "|" + String(r.kinuy_mishari).trim().toUpperCase();
      if (want.has(k)) cars.set(Number(r.mispar_rechev), Number(r.shnat_yitzur)); else other[k] = (other[k] || 0) + 1;
    }
    const act = [...cars.values()].filter(y => years.has(y)).length, off = cars.size - act;
    say(p.slug, "on the road", p.active, act, Math.abs(act - p.active) <= Math.max(5, p.active * 0.01));
    if (off || Object.keys(other).length) console.log(`       in years the page leaves out: ${off}; same name, another code: ${JSON.stringify(other)}`);
    // names the page may have missed: every spelling that holds the first word of the model, by the same codes
    const cds = [...new Set(p.keys.map(k => Number(k.split("|")[0])))], word = names.map(x => x.replace(/^AUDI /, "").split(" ")[0]).sort((a, b) => a.length - b.length)[0], near = {};
    try { for (const r of await all(REG, "kinuy_mishari,tozeret_cd", {tozeret_cd: cds}, {q: JSON.stringify({kinuy_mishari: word})})) { const k = r.tozeret_cd + "|" + String(r.kinuy_mishari).trim().toUpperCase(); if (!want.has(k)) near[k] = (near[k] || 0) + 1; } console.log("       near names, not on the page: " + JSON.stringify(near)); } catch (e) { console.log("       near names: " + e.message); }
    const q = p.q, plates = y => [...cars].filter(([, v]) => y === undefined ? years.has(v) : v === y).map(([k]) => k);
    if (q.kind === "off") { let t = 0; for (const id of GONE) for (const k of want) t += (await all(id, "_id", {tozeret_cd: Number(k.split("|")[0]), kinuy_mishari: k.slice(k.indexOf("|") + 1), shnat_yitzur: q.year})).length; say(p.slug, `off the road, ${q.year}`, q.page, t, Math.abs(t - q.page) <= Math.max(2, q.page * 0.02)); }
    if (q.kind === "km") { const km = (await byPlate(TEST, "mispar_rechev", "mispar_rechev,kilometer_test_aharon", plates(q.year))).map(r => Number(r.kilometer_test_aharon)).filter(x => x > 0 && x < 1e6), avg = km.reduce((s, x) => s + x, 0) / km.length; say(p.slug, `km at the last test, ${q.year} (${km.length} cars)`, q.page, Math.round(avg), Math.abs(avg - q.page) <= Math.max(100, q.page * 0.01)); }
    if (q.kind === "own") { const rows = await byPlate(HANDS, "mispar_rechev", "mispar_rechev", plates(q.year)), a = rows.length / new Set(rows.map(r => Number(r.mispar_rechev))).size; say(p.slug, `ownership records, ${q.year}`, q.page, a.toFixed(3), Math.abs(a - q.page) <= 0.06); }
    if (q.kind === "rec") { const c = new Set((await byPlate(OPEN, "MISPAR_RECHEV", "MISPAR_RECHEV", plates())).map(r => Number(r.MISPAR_RECHEV))).size, a = c / act * 1000; say(p.slug, `open recall per 1,000 (${c} cars)`, q.page, a.toFixed(2), Math.abs(a - q.page) <= 0.6); }
  } catch (e) { console.log(`FAILED ${p.slug}: ${e.message}`); }
}
const queue = pages.map(p => (p.log = [], p));
await Promise.all([0].map(async () => { for (let p; (p = queue.shift());) await one(p); }));   // the ones the ministry did not answer the first time, one by one
for (const p of pages) console.log(p.log.join("\n"));
console.log(`${ok} of ${n} agree`);
