// Side branch only. Round 2, 27.12.2026: three claims of the pages, each by a key that the pages do not use. Counts only, never a plate.
// A. the fuel article: plug-ins among the cars of model years 2025 and 2026, by the TECHNOLOGY the catalogue writes for the type (the article reads the fuel field of each car).
// B. the starting price of each model page (round2-prices.json: page => [price, year, words, names]): how many cars of the page's own types cost that or less, by the ministry's count of each type.
// C. the list of open recalls by plate: how old is the newest recall in it (the pages say: only half a year after the importer's letter).
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), N = v => Number(String(v ?? "").trim()) || 0;
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", ...(fields ? {fields} : {})})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const COUNT = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", CAT = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb", OPEN = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", LIST = "2c33523f-87aa-44ec-a736-edbb0a82975e";
const key = r => [N(r.tozeret_cd), N(r.degem_cd), up(r.sug_degem), N(r.shnat_yitzur)].join("|"), cars = new Map(), tech = new Map(), name = new Map(), price = new Map(), open = [];
await Promise.all([
  all(COUNT, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim", r => cars.set(key(r), (cars.get(key(r)) || 0) + N(r.mispar_rechavim_pailim))).then(n => console.log("SCRIPT count", n, sec())),
  all(CAT, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari,technologiat_hanaa_nm,delek_nm", r => { tech.set(key(r), up(r.technologiat_hanaa_nm) + " / " + up(r.delek_nm)); name.set(key(r), up(r.kinuy_mishari)); }).then(n => console.log("SCRIPT catalogue", n, sec())),
  all(PRICE, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari,mehir", r => { const m = N(r.mehir); if (!(m > 0)) return; const k = key(r); if (!price.has(k) || m < price.get(k)) price.set(k, m); if (!name.has(k)) name.set(k, up(r.kinuy_mishari)); }).then(n => console.log("SCRIPT prices", n, sec())),
  all(OPEN, "", r => { const {MISPAR_RECHEV, ...x} = r; open.push(x); }).then(n => console.log("SCRIPT open", n, sec())),
]);
// A
for (const y of [2025, 2026]) { const by = new Map(); let sum = 0, none = 0; for (const [k, n] of cars) if (k.endsWith("|" + y)) { sum += n; const t = tech.get(k); if (!t) { none += n; continue; } by.set(t, (by.get(t) || 0) + n); }
  console.log(`SCRIPT A ${y}: ${sum} cars, ${none} of types not in the catalogue; ` + [...by].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([t, n]) => `${t} ${n} (${(n / sum * 100).toFixed(1)}%)`).join("; ")); }
// B
const pages = JSON.parse(fs.readFileSync(new URL("round2-prices.json", import.meta.url), "utf8")), rows = [];
for (const [slug, [p, y, words, ks]] of Object.entries(pages)) {
  const own = new Set(ks); let all0 = 0, le = 0, eq = 0, two = 0, le2 = 0, types = 0; const L = [];
  for (const [k, n] of cars) { const [cd, , , yy] = k.split("|"); if (N(yy) !== y && N(yy) !== y - 1) continue; if (!own.has(cd + "|" + name.get(k))) continue; const m = price.get(k); if (!m) continue; two += n; if (m <= p) le2 += n; if (N(yy) !== y) continue; all0 += n; L.push([m, n]); if (m <= p) le += n; if (m === p) { eq += n; types++; } }
  L.sort((a, b) => a[0] - b[0]); let c = 0, five = 0; for (const [m, n] of L) { c += n; if (c >= all0 * .05) { five = m; break; } }
  rows.push([slug, p, y, all0, eq, types, le, five, two, le2, words]);
}
const bad = rows.filter(r => !r[5]), thin = rows.filter(r => r[5] && r[3] && r[6] / r[3] < .02), under = rows.filter(r => r[7] && r[7] < r[1] * .97), over = rows.filter(r => r[7] && r[7] > r[1] * 1.15);
console.log(`SCRIPT B ${rows.length} pages with a price; the price stands in the ministry's list for a type of the page in that year: ${rows.length - bad.length}; under 2% of the year's cars cost that or less: ${thin.length}; the cheapest 5% cost less by over 3%: ${under.length}; more by over 15%: ${over.length}`);
for (const [t, l] of [["NOT FOUND", bad], ["THIN", thin], ["UNDER", under], ["OVER", over]]) for (const r of l) console.log(`SCRIPT B ${t} ${r[0]}: ${r[10]}${r[1]} in ${r[2]}; cars of the year with a price ${r[3]}, at that price ${r[4]}, that or less ${r[6]}; the cheapest 5% from ${r[7]}; with the year before ${r[8]}, that or less ${r[9]}`);
// C
console.log("SCRIPT C fields", Object.keys(open[0]).join(" ")); const at = r => String(r.TAARICH_PTICHA || "").slice(0, 10), days = new Map(); for (const r of open) days.set(at(r), (days.get(at(r)) || 0) + 1);
const iso = s => /^\d{4}-\d\d-\d\d/.test(s) ? s : s.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, "$3-$2-$1"), D = [...days].map(([d, n]) => [iso(d), n]).sort((a, b) => a[0] < b[0] ? 1 : -1);
console.log("SCRIPT C newest opening dates in the list by plate:", D.slice(0, 8).map(([d, n]) => d + " x" + n).join(", "), "; oldest", D.at(-1).join(" x"), "; rows", open.length);
const cut = new Date(Date.now() - 183 * 864e5).toISOString().slice(0, 10); console.log(`SCRIPT C rows opened after ${cut}: ${D.filter(([d]) => d > cut).reduce((a, [, n]) => a + n, 0)}`);
const l = []; await all(LIST, "", r => l.push(r)); const inOpen = new Set(open.map(r => String(r.RECALL_ID))), y26 = l.filter(r => String(r.SHNAT_RECALL).trim() === "2026"), ids = new Set(y26.map(r => String(r.RECALL_ID)));
console.log(`SCRIPT C fields of the list by model ${Object.keys(l[0]).join(" ")}`); console.log(`SCRIPT C recalls of 2026 in the list by model: ${ids.size}; of them with cars in the list by plate: ${[...ids].filter(i => inOpen.has(i)).length}`);
console.log("SCRIPT done", sec());
