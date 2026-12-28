// Quarterly "new models" data for the magazine: the models that came to the market in a calendar quarter (detect below; the months from 2022-01 on are read to tell new from
// old), split into brand-new models and new versions of known ones, with each version's trim name, engine and list price.
// Sources (all Ministry of Transport open data): deliveries register (units per catalogue code and month), WLTP catalogue (trim name ramat_gimur, power, drive), price list (mehir);
// and modelstats.json of this repository (the cars of every model by model year), for a name that was on the road years before.
// Exports newModels(quarter?) (needs network: runs on a GitHub runner) and the pure helpers used by the self-test: node new-models.mjs --selftest
import fs from "node:fs";
import {brandLabel, makeOf} from "./brands.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search";
const DELIV = "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6", WLTP = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", PRICE = "39f455bf-6db0-4926-859d-017f34eacbcb";
const PAGE = 30000, MIN_UNITS = 25, FIRST_MONTH = "202201";
const ORD = ["הראשון", "השני", "השלישי", "הרביעי"];

async function call(id, params, tries = 7) {   // about a minute of patience: one read of a hundred that gives up costs the whole article (28.12.2026, the second quarter of a run)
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

// a name's words, for a comparison only: upper case, "JAECOO7" and "JAECOO 7" the same, "ID.4" and "ID4", "TIGGO8PRO" as "TIGGO 8 PRO", "I20N" as "I20 N", spaces collapsed
export const tokens = s => String(s || "").toUpperCase().replace(/(?<!\b4)([A-Z])\.?(\d)/g, "$1 $2").replace(/(\d)([A-Z]{3,}|EV|N)\b/g, "$1 $2").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
// the maker's own Latin name in front of the model's is no part of it ("BYD SEAL U" is the SEAL U), unless nothing is left; own = how many words of a name it takes
const OWN = ["BYD", "ZEEKR", "GWM", "ORA", "LEXUS", "CUPRA", "TOYOTA", "MAZDA", "AUDI", "FIAT", "JAECOO", "OMODA", "GEELY", "JAC", "WEY", "AION", "YUDO", "RENAULT", "SERES", "DEEPAL", "LYNKCO", "AVATR", "POLESTAR", "MAXUS", "HONDA", "JEEP", "MINI"];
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
  // a lone letter that belongs to the number after it is no word they share: the "DEFENDER P300" is a DEFENDER, not a "DEFENDER P"
  const s = String(name).trim(), AN = /[A-Z0-9]/i, cut = k => { let n = all.slice(0, skip + k).join("").replace(/[^A-Z0-9]/g, "").length, i = 0; while (n && i < s.length) if (AN.test(s[i++])) n--; return i; };
  if (best > 1 && /^[A-Z]$/.test(t[best - 1]) && /\d/.test(s[cut(best)] || "")) best--;
  return s.slice(0, cut(best)).replace(/\s+[SX]DRIVE$/i, "");
}
export const quarterOf = m => String(m).slice(0, 4) + "Q" + Math.ceil(Number(String(m).slice(4)) / 3);
export const cleanTrim = s => String(s || "").replace(/\s+/g, " ").trim();
// the catalogue cuts some trim names to a fixed width ("TERRAMA 204", "ERRAMAR 1.5"): a first word that is a fragment of the model's first word is completed
export function fixTrim(trim, model) { const t = tokens(trim), m = tokens(model)[0]; if (t[0] && m && t[0] !== m && t[0].length >= 4 && m.includes(t[0])) t[0] = m; return t.join(" "); }
const driveLabel = (tech, fuel) => ({ "רכב חשמלי": "חשמלי", "היברידי רגיל": "היברידי", "PLUG IN": "פלאג-אין היברידי" }[String(tech).trim()] || String(fuel || "").trim());

// a brand that the register files under two names in turn is one: the Aion cars were GAC's until the summer of 2026, KGM was SsangYong until 2024; and a Mini stands under BMW
const brandOf = (maker, name) => { const b = brandLabel(makeOf(maker)); return /^AION\b/i.test(name) ? "איון" : /^((JOHN )?COOPER|COUNTRYMAN|CLUBMAN|ACEMAN|MINI)\b/i.test(name) ? "מיני" : b === "סאנגיונג" ? "קיי ג'י מובילי" : b; };
// the deliveries by car: every writing of a name is one car ("S CROSS" and "S-CROSS"), and so are two spellings of a maker. The name shown is its most common writing.
// Until 28.12.2026 they were counted by the letter, and the SEAL U was "new" again in 2025, written BYD SEAL U
export function byCar(rows) {   // [{maker, name, month, n, code}]
  const g = new Map();
  for (const r of rows) {
    const name = String(r.name).replace(/^LYNK[ &]+CO\b/i, "LYNKCO"), mk = brandOf(r.maker, name), id = mk + "|" + flat(name); if (id.endsWith("|")) continue;
    const o = g.get(id) || g.set(id, { brand: mk, names: {}, months: {}, codes: {} }).get(id), c = (o.codes[r.code] ||= {});
    o.names[name] = (o.names[name] || 0) + r.n; o.months[r.month] = (o.months[r.month] || 0) + r.n; c[r.month] = (c[r.month] || 0) + r.n;
  }
  return [...g.values()].map(({ names, ...o }) => ({ ...o, name: Object.entries(names).sort((a, b) => b[1] - a[1])[0][0] }));
}
const firstOf = o => Object.keys(o.months).filter(m => o.months[m] > 0).sort()[0], sum = (o, ms) => ms.reduce((t, m) => t + (o[m] || 0), 0);
const qNum = m => Number(String(m).slice(0, 4)) * 4 + Math.ceil(Number(String(m).slice(4)) / 3) - 1;   // the quarters in a row
// The cars that came to the market in a quarter (its months): the first one in which at least 25 were delivered, when their deliveries began in the year that ends with it, or when it
// brought at least twice as many as all the time before (the SPORTAGE PHEV: one car in 2022, 68 in the summer of 2026). Each is new, or a version of a model that was on sale before it.
// Until 28.12.2026 the very first car had to come in the quarter itself, and a few cars for show in the month before kept a model out for good: the COROLLA CROSS, the GRAND PANDA and
// more than a hundred others since 2022. known(car): a car of this name was on the road years earlier (the TRAX of 2013), so it is no new model
export function detect(cars, qs, known = () => false) {
  const q = qNum(qs[0]), all = cars.map(o => { const by = {}; for (const [m, n] of Object.entries(o.months)) if (n > 0) by[qNum(m)] = (by[qNum(m)] || 0) + n; return { o, by, from: Math.min(...Object.keys(by).map(Number)) }; });
  return all.filter(({ by, from }) => { const past = Object.keys(by).map(Number).filter(k => k < q), units = by[q] || 0;
    return units >= MIN_UNITS && past.every(k => by[k] < MIN_UNITS) && (q - from <= 3 || units >= 2 * past.reduce((t, k) => t + by[k], 0)); })
    // on sale before it: the cars of its maker that came in an earlier quarter than its own first ones, or reached their 25 in a quarter before this one
    .map(({ o, from }) => { const older = all.filter(x => x.o.brand === o.brand && x.o !== o && (x.from < from || Object.keys(x.by).some(k => k < q && x.by[k] >= MIN_UNITS))).map(x => x.o.name);
      const back = !!known(o), version = versionOf(o.name, older) || seriesOf(o, older); return { ...o, first: firstOf(o), units: sum(o.months, qs), back, versionOf: version || (back ? o.name : null) }; });
}
// a BMW is called by its engine ("116", "520I"): with another one of its series on sale it is a version of the series
const series = (brand, name) => brand === "BMW" ? (String(name).match(/^M?(\d)\d\d(?!\d)/) || [])[1] : null;
const seriesOf = (o, older) => { const n = series(o.brand, o.name); return n && older.some(x => series(o.brand, x) === n) ? `סדרה ${n}` : null; };
// a name that stood on the road at least two model years before its first delivery since 2022: from modelstats.json, which holds every model by model year
export function knownIn(stats) {
  const y = {}; for (const [k, m] of Object.entries(stats?.m || {})) { const name = k.slice(k.indexOf("|") + 1), id = brandOf(m.name, name) + "|" + flat(name); for (const [year, a] of Object.entries(m.y || {})) if (a[0] + (a[1] || 0) >= 5) y[id] = Math.min(y[id] || 9999, Number(year)); }
  return o => (y[o.brand + "|" + flat(o.name)] || 9999) <= Number(firstOf(o).slice(0, 4)) - 2;
}
// the importer of a price list's row, only when it is a company: a quarter of the ministry's rows carry the name of a private person who brought a few cars, and that is never told.
// The large importers that are written without the "Ltd", and the names the ministry cuts at its width ("... בע"), are companies too
const LARGE = [[/^כלמוביל/, "כלמוביל"], [/^טל ?- ?קאר/, "טל קאר"], [/^חברת המזרח/, "חברת המזרח"]];
export const company = s => { const n = String(s || "").replace(/\s+/g, " ").trim(), l = LARGE.find(x => x[0].test(n)); return l ? l[1] : (n.match(/^(.+?),? \(?בע["״'׳]{0,2}(?:מ\)?\.?)?$/) || ["", ""])[1].trim(); };

// the versions and the importers of a car, out of a row for every type code that was delivered in the quarter: {n, trim, hp, drive, price, importer}. A few cars of the same name that were
// brought one by one stand among them, with the trims and the prices of another market: an importer of less than a tenth of the quarter's cars is left out (28.12.2026: the PALISADE
// HYBRID came from its importer in two trims, and in the register in five). Two writings of one company are one, and a type that the catalogue does not hold yet has nothing to show
export function versions(codes) {
  const who = c => company(c.importer) || c.importer, by = new Map(), total = codes.reduce((t, c) => t + c.n, 0), trims = new Map(); for (const c of codes) by.set(who(c), (by.get(who(c)) || 0) + c.n);
  const main = [...by].filter(x => x[1] * 10 >= total).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  for (const c of codes) {
    if ((main.length && !main.includes(who(c))) || (!c.trim && !c.price && !c.hp)) continue;
    const name = c.trim || "ללא שם", e = trims.get(name) || trims.set(name, { name, lo: Infinity, hi: 0, hp: 0, drive: "" }).get(name);
    if (c.price) { e.lo = Math.min(e.lo, c.price); e.hi = Math.max(e.hi, c.price); }
    e.hp = Math.max(e.hp, c.hp); e.drive ||= c.drive;
  }
  const firms = new Set(codes.map(c => company(c.importer)).filter(Boolean));
  // left: the cars of the importers that were left out, so that the article says it
  return { importers: main.filter(x => firms.has(x)), left: main.length ? codes.reduce((t, c) => t + (main.includes(who(c)) ? 0 : c.n), 0) : 0, trims: [...trims.values()].sort((a, b) => (a.lo === Infinity) - (b.lo === Infinity) || a.lo - b.lo) };
}

export async function newModels(quarterArg) {
  const brand = {};
  await scan(COUNTS, { fields: "tozeret_cd,tozar" }, rows => { for (const r of rows) if (r.tozar) brand[r.tozeret_cd] = String(r.tozar).trim(); });
  const rowsIn = []; let latest = 0;
  await scan(DELIV, { sort: "sgira_month desc, _id asc", filters: JSON.stringify({ sug_degem: "P" }), fields: "sgira_month,tozeret_cd,degem_cd,tozeret_nm,kinuy_mishari,car_num" }, rows => {
    let go = true;
    for (const r of rows) {
      if (r.sgira_month < Number(FIRST_MONTH)) { go = false; continue; }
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
  const cars = byCar(rowsIn), known = knownIn(JSON.parse(fs.readFileSync(new URL("../../modelstats.json", import.meta.url), "utf8")));
  const found = detect(cars, qm, known);
  // the quarter before, for a comparison line (only when the register has at least two quarters of history before it)
  const pY = Q === 1 ? Y - 1 : Y, pQ = Q === 1 ? 4 : Q - 1, pm = [0, 1, 2].map(i => String(pY * 100 + (pQ - 1) * 3 + 1 + i));
  let prev = null;
  if (pm[0] >= "202207") { const pf = detect(cars, pm, known); prev = { label: `הרבעון ${ORD[pQ - 1]} של ${pY}`, fresh: pf.filter(m => !m.versionOf).length, vers: pf.filter(m => m.versionOf).length }; }
  for (const m of found) {
    const codes = [];
    for (const [code, mo] of Object.entries(m.codes)) {
      const n = sum(mo, qm); if (!(n > 0)) continue;   // the versions that were delivered in this quarter
      const [t, g] = code.split("|"), flt = JSON.stringify({ tozeret_cd: t, degem_cd: g });
      const [w, p] = await Promise.all([call(WLTP, { filters: flt, limit: "10", sort: "shnat_yitzur desc" }), call(PRICE, { filters: flt, limit: "10", sort: "shnat_yitzur desc" })]);
      // one code can be a private and a commercial model (sug_degem P/M), each with its own trim name and price (893 code-years in 10/2026, the
      // catalogue fix of 20.10): the deliveries above are private cars, so the newest private row, else the newest row; and of the model years that were on sale in the
      // quarter: in December the list holds next year's price already
      const priv = rs => { const l = rs.filter(r => Number(r.shnat_yitzur) <= Y), of = l.length ? l : rs; return of.find(r => String(r.sug_degem ?? "").trim().toUpperCase() === "P") || of[0] || {}; };
      const x = priv(w.records), pr = priv(p.records);
      codes.push({ n, trim: fixTrim(cleanTrim(x.ramat_gimur), m.name), hp: Number(x.koah_sus) || 0, drive: driveLabel(x.technologiat_hanaa_nm, x.delek_nm), price: Number(pr.mehir) || 0, importer: String(pr.shem_yevuan || "").replace(/\s+/g, " ").trim() });
    }
    Object.assign(m, versions(codes));
  }
  found.sort((a, b) => b.units - a.units);
  return { Y, Q, closed: true, latest, label: `הרבעון ${ORD[Q - 1]} של ${Y}`, slug: `newmodels-${Y}-q${Q}`, months: qm, prev, models: found };
}

if (process.argv.includes("--selftest")) {
  const ok = (c, m) => { if (!c) { console.log("selftest FAILED:", m); process.exit(1); } };
  // [the new name, the names already on sale, the model it is a version of (null = a new model)]
  for (const [name, older, want] of [["FX HEV", ["FX EV", "TIGGO 7 PRO"], "FX"], ["ATTO 3 EVO", ["ATTO 3", "SEAL"], "ATTO 3"], ["TIGGO 7 HEV", ["TIGGO 7 PRO"], "TIGGO 7"], ["TIGGO8PRO PHEV", ["TIGGO 8 PRO"], "TIGGO8PRO"], ["C-HR PLUS", ["C-HR HYBRID"], "C-HR"],
    ["BIGSTER", ["BIGSTER HYBRID"], "BIGSTER"], ["KONA EV", ["KONA"], "KONA"], ["Q3 40 TFSI", ["Q3 SPORTBACK"], "Q3"], ["LEXUS  RX350H", ["LEXUS RX450H"], "LEXUS  RX"], ["TIGUAN FL 1.5L", ["TIGUAN FL"], "TIGUAN FL"], ["COMPASS 4XE", ["COMPASS"], "COMPASS"], ["FORMENTOR 4X4", ["FORMENTOR"], "FORMENTOR"],
    ["JAECOO 5 HEV", ["JAECOO 5", "JAECOO7"], "JAECOO 5"], ["GENESIS GV70EV", ["GENESIS GV70"], "GENESIS GV70"], ["XC40 B3", ["XC40 T4"], "XC40"], ["XC40 B4", ["XC40 B3"], "XC40"], ["I20N", ["I20"], "I20"], ["DEFENDER P300", ["DEFENDER P400"], "DEFENDER"], ["ID.4 CROZZ", ["ID4"], "ID.4"], ["ID4 PRO", ["ID.4", "ID.3"], "ID4"], ["X2 SDRIVE20I", ["X2 SDRIVE18I"], "X2"],
    ["ZEEKR 7GT", ["ZEEKR X", "ZEEKR 7X", "ZEEKR 001"], null], ["MODEL S", ["MODEL 3", "MODEL Y"], null], ["G6", ["G9"], null], ["S9", ["S5", "MG3"], null], ["TIGGO 9 PHEV", ["TIGGO 8 PRO"], null], ["YARIS CROSS", ["YARIS", "YARIS HYBRID"], null], ["BYD SEAL U", ["SEAL"], null],
    ["HASHTAG THREE", ["HASHTAG ONE"], null], ["C4X", ["C4"], null], ["GWM ORA 5 SUV", ["ORA FUNKY CAT", "ORA 03"], null], ["TAYRON", ["TIGUAN", "TOUAREG"], null], ["SERES M5", ["SERES", "SERES 3"], null], ["RENAULT 4", ["RENAULT 5"], null], ["ID.7", ["ID.3", "ID4"], null], ["P7 PLUS", ["P7I", "G6"], null], ["RIFTER", ["E-RIFTER"], null]]) ok(versionOf(name, older) === want, `${name}: ${versionOf(name, older)}, not ${want}`);
  const names = [["זיקר", "ZEEKR 7GT"], ["JAECOO", "JAECOO8 PHEV"], ["BYD", "BYD SEAL U"], ["BYD", "SEAL U"], ["אורה", "GWM ORA 5 SUV"], ["לקסוס", "LEXUS  RX350H"], ["קופרה", "CUPRA"], ["MG", "MG3"], ["MG", "S9"], ["JAC", "JAC 40"], ["מאזדה", "MAZDA2"], ["דאצ'יה", "ORANGE"], ["רנו", "RENAULT 4"], ["סרס", "SERES M5"], ["לינק אנד קו", "LYNKCO08 PHEV"]].map(x => called(...x)).join();
  ok(names === "זיקר 7GT,JAECOO 8 PHEV,BYD SEAL U,BYD SEAL U,אורה 5 SUV,לקסוס RX350H,קופרה CUPRA,MG3,MG S9,JAC 40,מאזדה 2,דאצ'יה ORANGE,רנו 4,סרס M5,לינק אנד קו 08 PHEV", "the maker once: " + names);
  // what a quarter brought. Three writings of one car are one, two spellings of a maker are one; a few cars before the quarter do not keep a model out; a model is told once
  const row = (maker, name, ...months) => months.map(([month, n]) => ({ maker, name, month, n, code: "1|" + name })), Q2 = ["202604", "202605", "202606"], Q3 = ["202607", "202608", "202609"], Q4 = ["202610", "202611", "202612"];
  const cars = byCar([row("בי ווי די", "SEAL U", ["202501", 900]), row("בי ווי די", "BYD SEAL U", ["202607", 241]), row("סוזוקי", "S-CROSS", ["202501", 600]), row("סוזוקי", "S CROSS", ["202608", 130]), row("דאציה", "JOGGER", ["202501", 500]), row("דאצ'יה", "JOGGER HYBRID", ["202608", 87]),
    row("זיקר", "ZEEKR X", ["202501", 560]), row("זיקר", "ZEEKR 7GT", ["202608", 100], ["202609", 48]), row("זיקר", "ZEEKR 001", ["202609", 24]), row("רנו", "SYMBIOZ HYBRID", ["202606", 12], ["202607", 27], ["202608", 176], ["202610", 129]),
    row("קיה", "SPORTAGE", ["202201", 400]), row("קיה", "SPORTAGE PHEV", ["202207", 1], ["202608", 22], ["202609", 46]), row("ב מ וו", "750E XDRIVE", ["202406", 20], ["202412", 24], ["202509", 24], ["202608", 26]), row("ב מ וו", "120", ["202501", 25]), row("ב מ וו", "116", ["202608", 52]), row("ב מ וו", "I5 EDRIVE40", ["202608", 27]),
    row("מ.ג'י", "HS", ["202501", 20], ["202504", 20], ["202608", 101]), row("מ.ג'י", "HS HYBRID", ["202504", 56]), row("לינק אנד קו", "LYNKCO 01", ["202301", 113]), row("לינק אנד קו", "LYNK CO 01", ["202608", 97]), row("ג'אקו", "JAECOO 5", ["202606", 3], ["202608", 511]), row("ג'אקו", "JAECOO 5 BEV", ["202606", 2], ["202608", 379]), row("שברולט", "TRAX", ["202607", 399]),
    row("גי.איי.סי", "AION HT", ["202509", 400]), row("איון", "AION HT", ["202608", 30]), row("ב מ וו", "ACEMAN SE", ["202608", 51]), row("מ.ג'י", "MG4", ["202501", 471]), row("מ.ג'י", "MG4 URBAN", ["202606", 2], ["202607", 201]),
    row("סיטרואן", "C3", ["202201", 300]), row("סיטרואן", "C3 AIRCROSS", ["202201", 3], ["202608", 81]), row("אודי", "Q3 SPORTBACK", ["202201", 90]), row("אאודי", "Q3 SBACK ETRON", ["202201", 4], ["202608", 42])].flat());
  const known = knownIn({ m: { "1|TRAX": { name: "שברולט ארה\"ב", y: { 2013: [230, 8], 2020: [207, 0] } }, "2|C3 AIRCROSS": { name: "סיטרואן ספרד", y: { 2018: [90, 1] } }, "3|SYMBIOZ HYBRID": { name: "רנו ספרד", y: { 2025: [40, 0], 2026: [215, 0] } }, "4|MG4 URBAN": { name: "מ.ג'י סין", y: { 2015: [4, 0] } } } });
  const told = qs => detect(cars, qs, known).map(m => `${m.brand} ${m.name} ${m.first} ${m.units} ${m.versionOf || "new"}${m.back ? " back" : ""}`).sort().join("; "), want = (qs, l) => ok(told(qs) === l.sort().join("; "), "what a quarter brought: " + told(qs));
  want(Q3, ["BMW 116 202608 52 סדרה 1", "BMW I5 EDRIVE40 202608 27 new", "MG HS 202501 101 HS", "JAECOO JAECOO 5 202606 511 new", "JAECOO JAECOO 5 BEV 202606 379 new", "דאצ'יה JOGGER HYBRID 202608 87 JOGGER", "זיקר ZEEKR 7GT 202608 148 new", "רנו SYMBIOZ HYBRID 202606 203 new", "קיה SPORTAGE PHEV 202207 68 SPORTAGE", "שברולט TRAX 202607 399 TRAX back", "מיני ACEMAN SE 202608 51 new", "MG MG4 URBAN 202606 201 MG4", "סיטרואן C3 AIRCROSS 202201 81 C3 AIRCROSS back", "אאודי Q3 SBACK ETRON 202201 42 Q3"]);
  want(Q4, []); want(Q2, []);
  const co = ["דלק מוטורס בע\"מ", "אלבר ציי רכב (ר.צ.) בע'מ", "קרסו מוטורס בעמ", "יוניברסל מוטורס ישראל בע״מ.", "מאיר חברה למכוניות ומשאיות בע\"", "כלמוביל  יונדאי", "טל - קאר", "ישראל ישראלי", "ישראל בעז", "", null, "בע\"מ"].map(company).join("|");
  ok(co === "דלק מוטורס|אלבר ציי רכב (ר.צ.)|קרסו מוטורס|יוניברסל מוטורס ישראל|מאיר חברה למכוניות ומשאיות|כלמוביל|טל קאר|||||", "only a company is named: " + co);
  const C = (n, trim, price, importer, hp = 329) => ({ n, trim, hp, drive: "היברידי", price, importer }), V = versions([C(30, "EXCELLENCE", 356890, "כלמוביל יונדאי"), C(20, "EXCELLENCE", 349990, "כלמוביל יונדאי"), C(3, "LUXURY", 440000, "ישראל ישראלי", 258), C(24, "CALLIGRAPHY", 0, "כלמוביל יונדאי")]);
  ok(JSON.stringify(V) === JSON.stringify({ importers: ["כלמוביל"], left: 3, trims: [{ name: "EXCELLENCE", lo: 349990, hi: 356890, hp: 329, drive: "היברידי" }, { name: "CALLIGRAPHY", lo: Infinity, hi: 0, hp: 329, drive: "היברידי" }] }), "the importer's own versions: " + JSON.stringify(V));
  { const two = versions([C(10, "A", 100, "ישראל ישראלי"), C(12, "B", 90, "דלק מוטורס בע\"מ"), C(9, "C", 120, "")]); ok(two.importers.join() === "דלק מוטורס" && !two.left && two.trims.map(t => t.name).join() === "B,A,C", "a private person's cars are shown and the name is not: " + JSON.stringify(two)); }
  { const two = versions([C(50, "A", 100, "דלק מוטורס בע\"מ"), C(4, "B", 90, "דלק מוטורס בע'מ"), C(20, "", 0, "", 0), C(9, "", 120, "דלק מוטורס")]); ok(two.importers.join() === "דלק מוטורס" && two.trims.map(t => t.name).join() === "B,A,ללא שם", "two writings of one importer, and a type with no row in the catalogue: " + JSON.stringify(two)); }
  ok(fixTrim("ERRAMAR 1.5", "TERRAMAR") === "TERRAMAR 1.5" && fixTrim("TERRAMA 204", "TERRAMAR") === "TERRAMAR 204" && fixTrim("VIBE", "ORA 5 SUV") === "VIBE", "truncated trim");
  ok(tokens("JAECOO7 PHEV").join(" ") === "JAECOO 7 PHEV", "letter-digit split");
  ok(quarterOf("202609") === "2026Q3" && quarterOf("202601") === "2026Q1", "quarterOf");
  console.log("selftest ok");
}
