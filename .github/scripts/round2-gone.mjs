// Side branch only. Round 2, 25.12.2026: the cars off the road for good on every model page, counted again without the maker's code. The page builder joins the
// ministry's registers by the maker's code, and the two older registers write that code in another way ("0413"), so a third of the cars fell out of the count.
// Here a car belongs to a page by the NAME of its maker (makeOf, as the app reads it), the model's name and the year; the code is only printed as a form.
// It also asks what a count of rows cannot see: the same car struck off twice, and a car struck off that is on the road again. Plates stay in memory; only counts of models are printed.
import fs from "node:fs";
// the app's own reading of a maker's name, from the branch that is checked
const RAW = "https://raw.githubusercontent.com/ddsabag/vehicle-app/seo/offroad-2512/", W = fs.mkdtempSync("/tmp/w-") + "/"; fs.mkdirSync(W + ".github/scripts", {recursive: true});
for (const f of [".github/scripts/brands.mjs", "index.html"]) fs.writeFileSync(W + f, await (await fetch(RAW + f)).text());
process.chdir(W); const {makeOf, brandLabel} = await import("file://" + W + ".github/scripts/brands.mjs");
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now();
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase();
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
// 27.12.2026: private and commercial cars alone. The pages tell them by the CODE of the kind (isCar in model-versions.mjs); here by the WORDS the register writes for it, so the two share no key
const CARS = /^(פרטי|משא|מרכב אחוד|אמבולנס|רכב מדברי|רכב סיור|סיור|אוטובוס זעיר פרטי)/, LIGHT = /^(משא|מרכב אחוד|אמבולנס|אוטובוס זעיר פרטי)/, isCarByWords = r => { const w = String(r.sug_rechev_nm ?? "").trim(); return CARS.test(w) && !(LIGHT.test(w) && Number(r.mishkal_kolel) > 3500); };
const memo = new Map(), label = nm => { if (!memo.has(nm)) { let l = ""; try { l = brandLabel(makeOf(nm.replace(/-/g, " ")));   // the old registers write the maker and its country with a hyphen («דייהטסו-יפן»)
   } catch {} memo.set(nm, l); } return memo.get(nm); };
const cnt = new Map(), once = new Map(), seen = new Map(), forms = {}, info = [];   // key "label|NAME|year" => rows per register; plate => its key
for (const [reg, id] of Object.entries(GONE)) {
  const fields = (await call({resource_id: id, limit: "0"})).fields.map(x => x.id); console.log(reg, "columns:", fields.join(" "));
  const want = ["mispar_rechev", "tozeret_cd", "tozeret_nm", "kinuy_mishari", "shnat_yitzur", "sug_rechev_nm", "mishkal_kolel"].filter(x => fields.includes(x)); let noName = 0, twice = 0, others = 0; forms[reg] = {};
  const n = await all(id, want.join(","), r => {
    if (!isCarByWords(r)) { others++; return; }
    const f = typeof r.tozeret_cd === "number" ? "number" : /^0\d+$/.test(String(r.tozeret_cd).trim()) ? "text with a zero" : "text"; forms[reg][f] = (forms[reg][f] || 0) + 1;
    const l = label(String(r.tozeret_nm || "").trim()); if (!l) noName++;
    const k = l + "|" + up(r.kinuy_mishari) + "|" + r.shnat_yitzur, c = cnt.get(k) || {}; c[reg] = (c[reg] || 0) + 1; cnt.set(k, c);
    const p = Number(r.mispar_rechev); if (seen.has(p)) twice++; else { seen.set(p, k); once.set(k, (once.get(k) || 0) + 1); }
  });
  console.log(`${reg}: ${n} rows, code written as ${JSON.stringify(forms[reg])}, without a maker's name ${noName}, already in an earlier register ${twice}, not a car by its words ${others}, ${Math.round((Date.now() - T0) / 1000)} s`);
}
let back = 0; const again = new Map();
console.log("on the road:", await all(ACTIVE, "mispar_rechev", r => { const k = seen.get(Number(r.mispar_rechev)); if (k !== undefined) { back++; again.set(k, (again.get(k) || 0) + 1); } }), "of them also struck off once:", back, Math.round((Date.now() - T0) / 1000) + " s");
const pages = JSON.parse(fs.readFileSync(new URL("round2-gone.json", import.meta.url), "utf8")); let ok = 0, P = 0, M = 0, OLD = 0, D = 0; const far = [];
for (const [slug, [labs, names, years]] of Object.entries(pages)) {
  let page = 0, m = 0, a = 0, uni = 0, bk = 0;
  for (const [y, off] of Object.entries(years)) { page += off; for (const lab of labs) for (const x of names) { const k = lab + "|" + x + "|" + y, c = cnt.get(k); if (!c) continue; for (const [reg, n] of Object.entries(c)) { m += n; if (reg !== "2016 on") a += n; } uni += once.get(k) || 0; bk += again.get(k) || 0; } }
  const d = page ? (m - page) / page * 100 : m ? 999 : 0; P += page; M += m; OLD += a; D += m - uni; if (Math.abs(d) <= 1 || Math.abs(m - page) <= 5) ok++; else far.push([slug, page, m, d]);
  console.log(`G ${slug} page ${page} names ${m} (${d.toFixed(2)}%) before 2016 ${a} twice ${m - uni} back ${bk}`);
}
console.log(`${ok} of ${Object.keys(pages).length} pages within 1 percent; pages ${P}, by the maker's name ${M}, of them before 2016 ${OLD}, rows of a car already counted ${D}`);
for (const [s, p, m, d] of far.sort((a, b) => Math.abs(b[2] - b[1]) - Math.abs(a[2] - a[1]))) console.log(`FAR ${s} page ${p} names ${m} ${d.toFixed(2)}%`);
