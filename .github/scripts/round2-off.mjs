// Side branch only. Round 2 of the check of 25.12.2026, third part: the cars off the road on the pages where that figure moved most (round2-off.json), by asking the
// ministry's three lists of cars struck off how many they hold under each maker's code and name. No code of modelstats.mjs or pages.mjs. Counts of models only.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", REG = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function total(id, cd, name, year) {
  for (let i = 1; i <= 8; i++) {
    try { const j = await (await fetch(U + "?" + new URLSearchParams({resource_id: id, limit: "0", filters: JSON.stringify({tozeret_cd: Number(cd), kinuy_mishari: name, ...(year ? {shnat_yitzur: year} : {})})}), {signal: AbortSignal.timeout(60000)})).json(); if (j.success) return j.result.total; } catch {}
    await wait(1500 * i);
  }
  return null;
}
const pages = JSON.parse(fs.readFileSync(new URL("round2-off.json", import.meta.url), "utf8")), jobs = pages.flatMap(p => p.keys.flatMap(k => [...(p.on ? [[p, k, REG]] : []), ...GONE.map(id => [p, k, id])]));
await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) { const [p, k, id] = j, i = k.indexOf("|"), n = await total(id, k.slice(0, i), k.slice(i + 1)), at = id === REG ? "act" : "gone"; p[at] = (p[at] || 0) + (n || 0); if (n === null) (p.none ||= []).push(k); } }));
let ok = 0, all = 0;
for (const p of pages) for (const [what, page, got] of [["off the road", p.off, p.gone], ...(p.on ? [["on the road", p.on, p.act]] : [])]) {
  const good = !p.none && Math.abs(got - page) <= Math.max(10, page * 0.02); all++; if (good) ok++;
  console.log(`${good ? "ok  " : "DIFF"} ${p.slug} ${what}: page ${page}, ministry ${got}, under ${p.keys.length} names${p.none ? ", NO ANSWER for " + p.none.join("; ") : ""}`);
}
console.log(`${ok} of ${all} agree`);
