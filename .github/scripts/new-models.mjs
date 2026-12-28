// Quarterly "new models" data for the magazine: models whose first delivery in Israel fell in a calendar quarter (history from 2022-01 is only used to
// tell new from old), split into brand-new models and new versions of models already on sale, with each version's trim name, engine and list price.
// Sources (all Ministry of Transport open data): deliveries register (units per catalogue code and month), WLTP catalogue (trim name ramat_gimur, power, drive), price list (mehir).
// Exports newModels(quarter?) (needs network: runs on a GitHub runner) and the pure helpers used by the self-test: node new-models.mjs --selftest
import {brandLabel, makeOf} from "./brands.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const DELIV = "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb";
const PAGE = 30000, MIN_UNITS = 25;
const ORD = ["הראשון", "השני", "השלישי", "הרביעי"];

async function call(id, params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + "?" + new URLSearchParams({ resource_id: id, ...params }), { signal: AbortSignal.timeout(90000) }); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 2000 * (i + 1)));
  }
  throw new Error("failed " + id + " " + JSON.stringify(params).slice(0, 100));
}
// the shared reader, as market.mjs (deep audit 22.11 B1): sorted by _id, and an extra sort keeps _id as its tie-break, so pages are stable; an empty
// first page is read again (the ministry reloads its tables overnight); a short page is the end only when no row lies past it; an empty read throws.
// onRows may return false to stop early
async function scan(id, extra, onRows) {
  let n = 0;
  for (let off = 0, empty = 0; ; off += PAGE) {
    const r = await call(id, { limit: String(PAGE), offset: String(off), sort: "_id", ...extra });
    if (!off && !r.records.length && empty++ < 2) { await new Promise(s => setTimeout(s, 20000)); off -= PAGE; continue; }
    if (!r.records.length) break;
    n += r.records.length;
    if (onRows(r.records) === false) return n;
    if (r.records.length < PAGE) {
      const more = await call(id, { limit: "1", offset: String(n), sort: "_id", ...extra });
      if (more.records.length) throw new Error(`${id}: the read stopped after ${n} rows, and the dataset goes on`);
      break;
    }
  }
  if (!n) throw new Error(`${id}: no rows`);
  return n;
}

// a name's words, for a comparison only: upper case, "JAECOO7" and "JAECOO 7" the same, "TIGGO8PRO" as "TIGGO 8 PRO", spaces collapsed
export const tokens = s => String(s || "").toUpperCase().replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z]{3,}|EV)\b/g, "$1 $2").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
// the maker's own Latin name in front of the model's is no part of it ("BYD SEAL U" is the SEAL U), unless nothing is left; own = how many words of a name it takes
const OWN = ["BYD", "ZEEKR", "GWM", "ORA", "LEXUS", "CUPRA", "TOYOTA", "MAZDA", "AUDI", "FIAT", "JAECOO", "OMODA", "GEELY", "JAC", "WEY", "AION", "YUDO"];
const own = t => { let i = 0; while (i < t.length - 1 && OWN.includes(t[i])) i++; return i; };
// the name without it: "ZEEKR 7GT" is "7GT", "JAECOO8 PHEV" is "8 PHEV"
const bare = name => { let s = String(name).trim(); for (let x; (x = s.replace(new RegExp(`^(?:${OWN.join("|")})(?:[ -]+(?=\\S)|(?=\\d))`, "i"), "")) !== s;) s = x; return s; };
// the maker and the model as an article calls them, the maker once: "זיקר 7GT", "JAC 40", "MG3"
export const called = (brand, name) => { const b = bare(name), L = brand.toUpperCase().replace(/[^A-Z0-9]/g, ""); return L && new RegExp(`^${L}[ \\d]`, "i").test(b) ? b : `${brand} ${b}`; };
// one car in all its writings: "S CROSS" and "S-CROSS" are one name
export const flat = name => { const t = tokens(name); return t.slice(own(t)).join("").replace(/[^A-Z0-9.]/g, ""); };
const SIZE = /^(\d\.\d|\d{3}(?!\d)|4X[E4]$)/, DRIVE = /^(HYBRID|P?HEV|MHEV|EV|HSD|PLUS|FL)$/, OTHER = ["CROSS", "AIRCROSS", "CACTUS", "SPACETOURER", "PICASSO", "U"];   // U: the BYD SEAL U
// a new name is a version of a model already on sale when the words the two begin with name a model: with its number ("TIGGO 7 HEV" and "TIGGO 7 PRO"), or as a name that stood
// alone ("KONA EV" and "KONA", "BIGSTER" and "BIGSTER HYBRID"). A number that follows makes another model ("G6" beside "G9", "ZEEKR 7GT" beside "ZEEKR 7X"), unless it is an
// engine ("TIGUAN FL 1.5L", "RX350H"); so does CROSS (the YARIS CROSS is no YARIS). Until 28.12.2026 one shared word was enough: the ZEEKR 7GT would have been told as a new
// version of the "ZEEKR", and the MODEL S was one of the "MODEL". Returns the part of the name they share, as it is written, or null
export function versionOf(name, olderNames) {
  const all = tokens(name), skip = own(all), t = all.slice(skip), alone = new Set(olderNames.map(flat)); let best = 0;
  for (const o of olderNames) {
    const a = tokens(o), u = a.slice(own(a)); let p = 0; while (p < t.length && p < u.length && t[p] === u[p]) p++;
    if (p <= best) continue;
    const next = t[p], pre = t.slice(0, p);
    if (next === undefined || (!OTHER.includes(next) && (pre.some(w => /\d/.test(w)) || (/^\d/.test(next) ? SIZE.test(next) : alone.has(flat(pre.join(" "))) || DRIVE.test(u[p] || ""))))) best = p;
  }
  if (!best) return null;
  let n = all.slice(0, skip + best).join("").length, i = 0; const s = String(name).trim(); while (n && i < s.length) if (/\S/.test(s[i++])) n--;
  return s.slice(0, i).replace(/\s+[SX]DRIVE$/i, "");
}
export const quarterOf = m => String(m).slice(0, 4) + "Q" + Math.ceil(Number(String(m).slice(4)) / 3);
export const cleanTrim = s => String(s || "").replace(/\s+/g, " ").trim();
// the catalogue cuts some trim names to a fixed width ("TERRAMA 204", "ERRAMAR 1.5"): a first word that is a fragment of the model's first word is completed
export function fixTrim(trim, model) { const t = tokens(trim), m = tokens(model)[0]; if (t[0] && m && t[0] !== m && t[0].length >= 4 && m.includes(t[0])) t[0] = m; return t.join(" "); }
const driveLabel = (tech, fuel) => ({ "רכב חשמלי": "חשמלי", "היברידי רגיל": "היברידי", "PLUG IN": "פלאג-אין היברידי" }[String(tech).trim()] || String(fuel || "").trim());

// the deliveries by car: every writing of a name is one car ("S CROSS" and "S-CROSS"), and so are two spellings of a maker. The name shown is its most common writing.
// Until 28.12.2026 they were counted by the letter, and the SEAL U was "new" again in 2025, written BYD SEAL U
export function byCar(rows) {   // [{maker, name, month, n, code}]
  const g = new Map();
  for (const r of rows) {
    const mk = brandLabel(makeOf(r.maker)), id = mk + "|" + flat(r.name); if (id.endsWith("|")) continue;
    const o = g.get(id) || g.set(id, { brand: mk, names: {}, months: {}, codes: {} }).get(id), c = (o.codes[r.code] ||= {});
    o.names[r.name] = (o.names[r.name] || 0) + r.n; o.months[r.month] = (o.months[r.month] || 0) + r.n; c[r.month] = (c[r.month] || 0) + r.n;
  }
  return [...g.values()].map(({ names, ...o }) => ({ ...o, name: Object.entries(names).sort((a, b) => b[1] - a[1])[0][0] }));
}
const firstOf = o => Object.keys(o.months).filter(m => o.months[m] > 0).sort()[0], sum = (o, ms) => ms.reduce((t, m) => t + (o[m] || 0), 0);
// the cars whose first delivery fell in the months of a quarter, each new or a version of a model that was already on sale
export function detect(cars, qs) {
  const older = {}; for (const o of cars) if ((firstOf(o) || "9") < qs[0]) (older[o.brand] ||= []).push(o.name);
  return cars.map(o => ({ ...o, first: firstOf(o), units: sum(o.months, qs) })).filter(o => o.first >= qs[0] && o.first <= qs[qs.length - 1] && o.units >= MIN_UNITS)
    .map(o => ({ ...o, versionOf: versionOf(o.name, older[o.brand] || []) }));
}

export async function newModels(quarterArg) {
  const brand = {};
  await scan(COUNTS, { fields: "tozeret_cd,tozar" }, rows => { for (const r of rows) if (r.tozar) brand[r.tozeret_cd] = String(r.tozar).trim(); });
  const rowsIn = []; let latest = 0;
  await scan(DELIV, { sort: "sgira_month desc, _id asc", filters: JSON.stringify({ sug_degem: "P" }), fields: "sgira_month,tozeret_cd,degem_cd,tozeret_nm,kinuy_mishari,car_num" }, rows => {
    let go = true;
    for (const r of rows) {
      if (r.sgira_month < 202201) { go = false; continue; }
      latest = Math.max(latest, r.sgira_month);
      const name = String(r.kinuy_mishari || "").replace(/\s+/g, " ").trim(), n = Number(r.car_num) || 0;
      if (name && n) rowsIn.push({ maker: brand[r.tozeret_cd] || String(r.tozeret_nm).split(" ")[0], name, month: String(r.sgira_month), n, code: r.tozeret_cd + "|" + r.degem_cd });
    }
    return go;
  });
  // the quarter: given (2026Q2) or the latest one that is fully in the data
  let Y, Q;
  if (quarterArg) { Y = Number(quarterArg.slice(0, 4)); Q = Number(quarterArg.slice(5)); }
  else { const lq = quarterOf(latest); Y = Number(lq.slice(0, 4)); Q = Number(lq.slice(5)); if (latest % 100 < Q * 3) { Q--; if (!Q) { Q = 4; Y--; } } }
  const qm = [0, 1, 2].map(i => String(Y * 100 + (Q - 1) * 3 + 1 + i));
  if (latest < Number(qm[2])) return { Y, Q, closed: false, latest };
  const cars = byCar(rowsIn);
  const found = detect(cars, qm);
  // the quarter before, for a comparison line (only when the register has at least two quarters of history before it)
  const pY = Q === 1 ? Y - 1 : Y, pQ = Q === 1 ? 4 : Q - 1, pm = [0, 1, 2].map(i => String(pY * 100 + (pQ - 1) * 3 + 1 + i));
  let prev = null;
  if (pm[0] >= "202207") { const pf = detect(cars, pm); prev = { label: `הרבעון ${ORD[pQ - 1]} של ${pY}`, fresh: pf.filter(m => !m.versionOf).length, vers: pf.filter(m => m.versionOf).length }; }
  for (const m of found) {
    const byTrim = new Map(), importers = new Set();
    for (const [code, mo] of Object.entries(m.codes)) {
      if (!Object.values(mo).some(v => v > 0)) continue;
      const [t, g] = code.split("|"), flt = JSON.stringify({ tozeret_cd: t, degem_cd: g });
      const [w, p] = await Promise.all([call(WLTP, { filters: flt, limit: "10", sort: "shnat_yitzur desc" }), call(PRICE, { filters: flt, limit: "10", sort: "shnat_yitzur desc" })]);
      // one code can be a private and a commercial model (sug_degem P/M), each with its own trim name and price (893 code-years in 10/2026, the
      // catalogue fix of 20.10): the deliveries above are private cars, so the newest private row, else the newest row
      const priv = rs => rs.find(r => String(r.sug_degem ?? "").trim().toUpperCase() === "P") || rs[0] || {};
      const x = priv(w.records), pr = priv(p.records), price = Number(pr.mehir) || 0, imp = String(pr.shem_yevuan || "").replace(/\s*בע"מ\s*$/, "").trim(); if (imp) importers.add(imp);
      const  tn = fixTrim(cleanTrim(x.ramat_gimur), m.name) || "ללא שם";
      const e = byTrim.get(tn) || { name: tn, lo: Infinity, hi: 0, hp: 0, drive: "" };
      if (price) { e.lo = Math.min(e.lo, price); e.hi = Math.max(e.hi, price); }
      e.hp = Math.max(e.hp, Number(x.koah_sus) || 0); e.drive ||= driveLabel(x.technologiat_hanaa_nm, x.delek_nm);
      byTrim.set(tn, e);
    }
    m.importers = [...importers];
    m.trims = [...byTrim.values()].sort((a, b) => (a.lo === Infinity) - (b.lo === Infinity) || a.lo - b.lo);
  }
  found.sort((a, b) => b.units - a.units);
  return { Y, Q, closed: true, latest, label: `הרבעון ${ORD[Q - 1]} של ${Y}`, slug: `newmodels-${Y}-q${Q}`, months: qm, prev, models: found };
}

if (process.argv.includes("--selftest")) {
  const ok = (c, m) => { if (!c) { console.log("selftest FAILED:", m); process.exit(1); } };
  // [the new name, the names already on sale, the model it is a version of (null = a new model)]
  for (const [name, older, want] of [["FX HEV", ["FX EV", "TIGGO 7 PRO"], "FX"], ["ATTO 3 EVO", ["ATTO 3", "SEAL"], "ATTO 3"], ["TIGGO 7 HEV", ["TIGGO 7 PRO"], "TIGGO 7"], ["TIGGO8PRO PHEV", ["TIGGO 8 PRO"], "TIGGO8PRO"], ["C-HR PLUS", ["C-HR HYBRID"], "C-HR"],
    ["BIGSTER", ["BIGSTER HYBRID"], "BIGSTER"], ["KONA EV", ["KONA"], "KONA"], ["Q3 40 TFSI", ["Q3 SPORTBACK"], "Q3"], ["LEXUS  RX350H", ["LEXUS RX450H"], "LEXUS  RX"], ["TIGUAN FL 1.5L", ["TIGUAN FL"], "TIGUAN FL"], ["COMPASS 4XE", ["COMPASS"], "COMPASS"],
    ["JAECOO 5 HEV", ["JAECOO 5", "JAECOO7"], "JAECOO 5"], ["GENESIS GV70EV", ["GENESIS GV70"], "GENESIS GV70"], ["XC40 B3", ["XC40 T4"], "XC40"], ["X2 SDRIVE20I", ["X2 SDRIVE18I"], "X2"],
    ["ZEEKR 7GT", ["ZEEKR X", "ZEEKR 7X", "ZEEKR 001"], null], ["MODEL S", ["MODEL 3", "MODEL Y"], null], ["G6", ["G9"], null], ["S9", ["S5", "MG3"], null], ["TIGGO 9 PHEV", ["TIGGO 8 PRO"], null], ["YARIS CROSS", ["YARIS", "YARIS HYBRID"], null], ["BYD SEAL U", ["SEAL"], null],
    ["HASHTAG THREE", ["HASHTAG ONE"], null], ["C4X", ["C4"], null], ["GWM ORA 5 SUV", ["ORA FUNKY CAT", "ORA 03"], null], ["TAYRON", ["TIGUAN", "TOUAREG"], null]]) ok(versionOf(name, older) === want, `${name}: ${versionOf(name, older)}, not ${want}`);
  const names = [["זיקר", "ZEEKR 7GT"], ["JAECOO", "JAECOO8 PHEV"], ["BYD", "BYD SEAL U"], ["BYD", "SEAL U"], ["אורה", "GWM ORA 5 SUV"], ["לקסוס", "LEXUS  RX350H"], ["קופרה", "CUPRA"], ["MG", "MG3"], ["MG", "S9"], ["JAC", "JAC 40"], ["מאזדה", "MAZDA2"], ["דאצ'יה", "ORANGE"]].map(x => called(...x)).join();
  ok(names === "זיקר 7GT,JAECOO 8 PHEV,BYD SEAL U,BYD SEAL U,אורה 5 SUV,לקסוס RX350H,קופרה CUPRA,MG3,MG S9,JAC 40,מאזדה 2,דאצ'יה ORANGE", "the maker once: " + names);
  // three writings of one car are one, two spellings of a maker are one, and a car of the quarter before is not new
  const row = (maker, name, month, n) => ({ maker, name, month, n, code: "1|" + name }), Q3 = ["202607", "202608", "202609"];
  const cars = byCar([row("בי ווי די", "SEAL U", "202501", 900), row("בי ווי די", "BYD SEAL U", "202607", 241), row("סוזוקי", "S-CROSS", "202501", 600), row("סוזוקי", "S CROSS", "202608", 130), row("דאציה", "JOGGER", "202501", 500), row("דאצ'יה", "JOGGER HYBRID", "202608", 87),
    row("זיקר", "ZEEKR X", "202501", 560), row("זיקר", "ZEEKR 7GT", "202608", 100), row("זיקר", "ZEEKR 7GT", "202609", 48), row("זיקר", "ZEEKR 001", "202609", 24)]);
  ok(JSON.stringify(detect(cars, Q3).map(m => [m.brand, m.name, m.first, m.units, m.versionOf])) === JSON.stringify([["דאצ'יה", "JOGGER HYBRID", "202608", 87, "JOGGER"], ["זיקר", "ZEEKR 7GT", "202608", 148, null]]), "what a quarter brought: " + JSON.stringify(detect(cars, Q3).map(m => [m.brand, m.name, m.first, m.units, m.versionOf])));
  ok(fixTrim("ERRAMAR 1.5", "TERRAMAR") === "TERRAMAR 1.5" && fixTrim("TERRAMA 204", "TERRAMAR") === "TERRAMAR 204" && fixTrim("VIBE", "ORA 5 SUV") === "VIBE", "truncated trim");
  ok(tokens("JAECOO7 PHEV").join(" ") === "JAECOO 7 PHEV", "letter-digit split");
  ok(quarterOf("202609") === "2026Q3" && quarterOf("202601") === "2026Q1", "quarterOf");
  console.log("selftest ok");
}
