// Side branch only. An independent look at modelstats.json and market.json: the ministry's own totals (datastore_search with filters), against what our builds counted.
// Prints counts of models and makers only, never a plate. run: inspect.yml, script verify-counts.mjs
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3",
  CANCEL = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const DELIV = (fs.readFileSync(".github/scripts/market.mjs", "utf8").match(/DELIV = "([0-9a-f-]{36})"/) || [])[1];
const ms = JSON.parse(fs.readFileSync("modelstats.json", "utf8")), mk = JSON.parse(fs.readFileSync("market.json", "utf8"));
async function call(params, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try { const j = await (await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(90000)})).json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 3000 * (i + 1)));
  }
  throw new Error("failed " + JSON.stringify(params).slice(0, 160));
}
const total = async (id, filters) => (await call({resource_id: id, limit: "1", fields: "_id", include_total: "true", total_estimation_threshold: "100000000", filters: JSON.stringify(filters)})).total;
const out = [], bad = [];
const cmp = (what, ours, theirs, tol = 0.01, abs = 5) => { const d = theirs ? (ours - theirs) / theirs : ours ? 1 : 0, ok = Math.abs(ours - theirs) <= abs || Math.abs(d) <= tol; out.push(`${ok ? "ok  " : "DIFF"} ${what}: ours ${ours}, register ${theirs} (${(d * 100).toFixed(2)}%)`); if (!ok) bad.push(what); };
// a fixed choice, so that a second run asks the same: the 20 biggest names and every 21st of the rest
const keys = Object.entries(ms.m).sort((a, b) => b[1].total - a[1].total), pick = [...keys.slice(0, 20), ...keys.slice(20).filter((_, i) => i % 21 === 0)];
console.log("names checked", pick.length, "of", keys.length, "| file of", ms.updated);
for (const [k, m] of pick) { const [cd, ...md] = k.split("|"); cmp(`${m.name} ${md.join("|")}`, m.total, await total(ACTIVE, {tozeret_cd: Number(cd), kinuy_mishari: md.join("|")})); }
// model years: three of each of the ten biggest
for (const [k, m] of keys.slice(0, 10)) { const [cd, ...md] = k.split("|"), ys = Object.keys(m.y).sort(), three = [ys[Math.floor(ys.length * .3)], ys[Math.floor(ys.length * .6)], ys[ys.length - 3]];
  for (const y of new Set(three)) cmp(`${m.name} ${md.join("|")} ${y}`, m.y[y][0], await total(ACTIVE, {tozeret_cd: Number(cd), kinuy_mishari: md.join("|"), shnat_yitzur: Number(y)})); }
// off the road, for five of them
for (const [k, m] of keys.slice(0, 5)) { const [cd, ...md] = k.split("|"); let t = 0; for (const id of CANCEL) t += await total(id, {tozeret_cd: Number(cd), kinuy_mishari: md.join("|")});
  cmp(`off the road: ${m.name} ${md.join("|")}`, Object.values(m.y).reduce((s, c) => s + c[1], 0), t, 0.02); }
// whole makers, by their codes
for (const [name, cds] of [["Audi", [19, 21, 268, 283, 551, 990]], ["Dacia", [351, 544, 1394, 1507]], ["Volkswagen", Object.entries(ms.mk).filter(([, x]) => x[0].startsWith("פולקסווגן")).map(([c]) => Number(c))], ["BYD", [1014]], ["Mazda", Object.entries(ms.mk).filter(([, x]) => x[0].startsWith("מזדה")).map(([c]) => Number(c))]]) {
  let t = 0; for (const c of cds) t += await total(ACTIVE, {tozeret_cd: c}); cmp(`maker ${name} (${cds.length} codes)`, cds.reduce((s, c) => s + ((ms.mk[c] || [])[1] || 0), 0), t); }
cmp("all active cars", Object.values(ms.mk).reduce((s, x) => s + x[1], 0), await total(ACTIVE, {}), 0.005);
// new cars of the last 12 closed months: every row of a name in the deliveries file, summed here
const last12 = new Set(Object.keys(mk.months).sort().slice(-12)), top = Object.entries(mk.d12 || {}).sort((a, b) => b[1][0] - a[1][0]);
console.log("months", [...last12][0], "to", [...last12].pop());
for (const [k, [a]] of [...top.slice(0, 8), ...top.filter(([x]) => /\|COROLLA$/.test(x))]) {
  const name = k.slice(k.indexOf("|") + 1); let t = 0, off = 0; const makers = new Set();
  for (;;) { const r = await call({resource_id: DELIV, limit: "10000", offset: String(off), sort: "_id", fields: "sgira_month,tozeret_nm,car_num", filters: JSON.stringify({sug_degem: "P", kinuy_mishari: name})});
    for (const x of r.records) if (last12.has(String(x.sgira_month))) { t += Number(x.car_num) || 0; makers.add(String(x.tozeret_nm).split(" ")[0]); }
    off += r.records.length; if (r.records.length < 10000) break; }
  const same = Object.entries(mk.d12).filter(([x]) => x.slice(x.indexOf("|") + 1) === name).reduce((s, [, v]) => s + v[0], 0);
  cmp(`new cars ${k} (${[...makers].join("+")})`, same, t); }
console.log(out.join("\n")); console.log(bad.length ? `${bad.length} of ${out.length} differ: ${bad.join("; ")}` : `all ${out.length} agree`);
