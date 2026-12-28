// Side branch only. Round 2, 28.12.2026: the monthly article ranks the month's cars by the register's own names, from a list of the 150 biggest names. The whole
// deliveries register of the same months, every name of it: which model leads when its versions are added, and what the small names add. Counts of new cars only.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", wait = ms => new Promise(r => setTimeout(r, ms)), say = (...a) => console.log("SCRIPT", ...a);
const DELIV = "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", FROM = 202201;
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer"); }
const h = fs.readFileSync("index.html", "utf8"), a = h.indexOf("const NOISE_TOKENS"), b = h.indexOf("\n};", h.indexOf("const normModel")) + 3, nm = new Function(h.slice(a, b) + "\nreturn normModel;")();
const first = s => String(s || "").trim().split(/\s+/)[0], key = (mk, n) => first(mk) + "|" + nm(n).replace(/([A-Z]{2,}) (?=\d)/g, "$1");
const brand = {}; for (let n = 0; ;) { const r = (await call({resource_id: COUNTS, limit: "30000", offset: String(n), sort: "_id", fields: "tozeret_cd,tozar"})).records; for (const x of r) if (x.tozar) brand[x.tozeret_cd] = String(x.tozar).trim(); n += r.length; if (r.length < 30000) break; }
const N = {}, M = {}; let rows = 0;
for (let n = 0, go = true; go;) { const r = (await call({resource_id: DELIV, limit: "20000", offset: String(n), sort: "sgira_month desc, _id asc", filters: JSON.stringify({sug_degem: "P"}), fields: "sgira_month,tozeret_cd,tozeret_nm,kinuy_mishari,car_num"})).records;
  for (const x of r) { if (x.sgira_month < FROM) { go = false; break; } const m = String(x.sgira_month), c = Number(x.car_num) || 0, k = (brand[x.tozeret_cd] || first(x.tozeret_nm)) + "|" + String(x.kinuy_mishari || "").trim(); (N[k] ||= {})[m] = (N[k][m] || 0) + c; M[m] = (M[m] || 0) + c; rows++; }
  n += r.length; if (r.length < 20000) break; }
const months = Object.keys(M).sort(); say("rows", rows, "names", Object.keys(N).length, "months", months.map(m => m + ":" + M[m]).join(" "));
const G = {}; for (const [k, v] of Object.entries(N)) { const i = k.indexOf("|"), kk = key(k.slice(0, i), k.slice(i + 1)), g = (G[kk] ||= {t: {}, p: {}}); g.p[k.slice(i + 1)] = v; for (const [m, c] of Object.entries(v)) g.t[m] = (g.t[m] || 0) + c; }
for (const m of months.slice(-14)) {
  say(m, "names :", Object.entries(N).map(([k, v]) => [k, v[m] || 0]).sort((x, y) => y[1] - x[1]).slice(0, 6).map(e => e.join(" ")).join(" , "));
  say(m, "models:", Object.entries(G).map(([k, g]) => [k, g.t[m] || 0, Object.entries(g.p).filter(([, v]) => v[m]).map(([n, v]) => n + " " + v[m])]).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, n, p]) => `${k} ${n}${p.length > 1 ? " (" + p.join(" + ") + ")" : ""}`).join(" , "));
}
const sum = (o, ms) => ms.reduce((t, m) => t + (o[m] || 0), 0), back = ms => ms.map(m => String(+m.slice(0, 4) - 1) + m.slice(4));
for (const end of ["202610", "202611"]) { const w = months.filter(m => m <= end).slice(-3), pw = back(w); say("window", w.join(","), "against", pw.join(","), "market", M[w[0]] + M[w[1]] + M[w[2]], sum(M, pw));
  for (const re of [/QASHQAI/, /SPORTAGE/, /KAMIQ/, /JAECOO ?7/, /JAECOO ?5/, /\|G6/, /IBIZA/, /LYNK/, /PICANTO/, /MODEL ?3/, /^צ'רי\|FX/, /SCALA/, /KONA/]) for (const [k, g] of Object.entries(G)) if (re.test(k) || Object.keys(g.p).some(n => re.test("|" + n))) { const now = sum(g.t, w), was = sum(g.t, pw); if (now || was) say("  ", k, was, "→", now, "|", Object.entries(g.p).map(([n, v]) => [n, sum(v, pw), sum(v, w)]).filter(e => e[1] || e[2]).map(e => `${e[0]} ${e[1]}→${e[2]}`).join(" ; ")); } }
// a list of the 150 biggest names since 2022 (as in market.json): which models it holds in part, in the last three months
const B = JSON.parse(fs.readFileSync("market.json", "utf8")).models, w = months.slice(-3), short = [];
for (const [k, g] of Object.entries(G)) { const t = sum(g.t, w); if (t < 100) continue; const inn = Object.entries(g.p).filter(([n]) => Object.keys(B).some(x => first(x) === first(k) && x.split("|")[1] === n && key(x.split("|")[0], n) === k)).reduce((s, [, v]) => s + sum(v, w), 0); if (t - inn > 0.03 * t) short.push(`${k} ${inn} of ${t}`); }
say("in the last three months, models of 100 cars and more that the list of 150 names holds in part or not at all:", short.length, "|", short.join(" ; "));
// the whole table (new private cars by the register's name and month, no other field), for the comparison by hand
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/month-names.json", JSON.stringify({months, total: M, names: Object.fromEntries(Object.entries(N).map(([k, v]) => [k, months.map(m => v[m] || 0)]))})); say("table written", Object.keys(N).length);
