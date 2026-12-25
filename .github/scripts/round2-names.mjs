// Side branch only. Round 2 of the check of 25.12.2026, second part: the model pages that changed when every version was put on the page of its model.
// For each page (round2-names.json) the ministry itself is asked how many cars are registered under each maker's code and name, and the sum is held against
// the figure printed on the page. It shares no code with modelstats.mjs or pages.mjs. Prints counts of models only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", REG = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const wait = ms => new Promise(r => setTimeout(r, ms));
async function total(cd, name) {
  for (let i = 1; i <= 8; i++) {
    try { const j = await (await fetch(U + "?" + new URLSearchParams({resource_id: REG, limit: "0", filters: JSON.stringify({tozeret_cd: Number(cd), kinuy_mishari: name})}), {signal: AbortSignal.timeout(60000)})).json(); if (j.success) return j.result.total; } catch {}
    await wait(1500 * i);
  }
  return null;
}
const pages = JSON.parse(fs.readFileSync(new URL("round2-names.json", import.meta.url), "utf8")), jobs = pages.flatMap(p => p.keys.map(k => ({p, k})));
let asked = 0; const t0 = Date.now();
await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) { const i = j.k.indexOf("|"); (j.p.got ||= {})[j.k] = await total(j.k.slice(0, i), j.k.slice(i + 1)); if (++asked % 100 === 0) console.log(`${asked} asked, ${Math.round((Date.now() - t0) / 1000)} s`); } }));
let ok = 0; const bad = [];
for (const p of pages) {
  const none = Object.entries(p.got).filter(([, v]) => v === null).map(([k]) => k), sum = Object.values(p.got).reduce((s, v) => s + (v || 0), 0);
  const good = !none.length && Math.abs(sum - p.active) <= Math.max(10, p.active * 0.01); if (good) ok++; else bad.push(p.slug);
  console.log(`${good ? "ok  " : "DIFF"} ${p.slug}: page ${p.active}, ministry ${sum}, under ${p.keys.length} names${p.was ? `, the page said ${p.was} before` : ""}${none.length ? ", NO ANSWER for " + none.join("; ") : ""}`);
}
console.log(`${ok} of ${pages.length} agree${bad.length ? "; look at " + bad.join(", ") : ""}`);
