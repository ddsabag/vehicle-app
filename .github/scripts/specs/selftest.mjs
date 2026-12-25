// node .github/scripts/specs.mjs --selftest: the whole job offline, on a made-up catalogue and a made-up Dutch register. The published sizes are the real tables
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import {readCatalogue, build, pack, store, lookup, cover, gate, FIELDS, sources} from "../specs.mjs";
import {width} from "./published.mjs"; import * as rdw from "./rdw.mjs";
import {page, wiki} from "./sources.mjs";
let bad = 0, done = 0; const eq = (what, a, b) => { done++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) { bad++; console.log(`WRONG ${what}: ${x}, expected ${y}`); } }, ok = (what, x) => eq(what, !!x, true);
const T = fs.mkdtempSync(path.join(os.tmpdir(), "specs-")), cat = T + "/cat", COLS = ["sug_degem", "degem_cd", "shnat_yitzur", "kinuy_mishari", "degem_nm", "ramat_gimur", "nefah_manoa", "delek_nm", "technologiat_hanaa_nm", "mishkal_kolel", "merkav", "koah_sus", "kosher_grira_im_blamim", "kosher_grira_bli_blamim", "mispar_moshavim", "mispar_dlatot", "hanaa_nm", "automatic_ind", "mispar_rechavim_pailim"];

/* the catalogue: [maker code, maker, [row, ...]], a row as an object with what differs from a plain petrol car */
const car = o => ({sug_degem: "P", degem_cd: 1, shnat_yitzur: 2022, kinuy_mishari: "", degem_nm: "", ramat_gimur: "GO", nefah_manoa: 1000, delek_nm: "בנזין", technologiat_hanaa_nm: "הנעה רגילה", mishkal_kolel: 1500, merkav: "הצ'בק", koah_sus: 100, kosher_grira_im_blamim: 0, kosher_grira_bli_blamim: 0, mispar_moshavim: 5, mispar_dlatot: 5, hanaa_nm: "הנעה קדמית", automatic_ind: 1, mispar_rechavim_pailim: 100, ...o});
const MADE = [
  [901, "סקודה צ'כיה", [
    // the old generation sold beside the new one: the code tells them apart, the sizes there are of both
    ...[2008, 2009, 2010, 2011, 2012, 2013].map(y => car({degem_cd: 11, shnat_yitzur: y, kinuy_mishari: "OCTAVIA", degem_nm: "1Z32DD", nefah_manoa: 1197, mishkal_kolel: 1895, merkav: "סדאן", koah_sus: 105})),
    car({degem_cd: 12, shnat_yitzur: 2013, kinuy_mishari: "OCTAVIA", degem_nm: "5E33DD", nefah_manoa: 1197, mishkal_kolel: 1805, merkav: "סדאן", koah_sus: 105}),
    car({sug_degem: "M", degem_cd: 13, kinuy_mishari: "OCTAVIA", nefah_manoa: 1197, mishkal_kolel: 1805, shnat_yitzur: 2013, merkav: "סדאן"})]],
  [902, "פולקסווגן גרמנ", [car({degem_cd: 21, shnat_yitzur: 2010, kinuy_mishari: "PASSAT CC", nefah_manoa: 1798, mishkal_kolel: 1980, merkav: "סדאן", koah_sus: 160}), car({degem_cd: 22, shnat_yitzur: 2010, kinuy_mishari: "PASSAT", nefah_manoa: 1798, mishkal_kolel: 2050, merkav: "סדאן", koah_sus: 160})]],
  [903, "וולבו שבדיה", [car({degem_cd: 31, kinuy_mishari: "XC40", nefah_manoa: 1969, mishkal_kolel: 2220, merkav: "פנאי-שטח", koah_sus: 197}),
    car({degem_cd: 32, kinuy_mishari: "XC40", nefah_manoa: 1477, mishkal_kolel: 2350, merkav: "פנאי-שטח", koah_sus: 262, delek_nm: "חשמל/בנזין", technologiat_hanaa_nm: "היבריד נטען"})]],
  [904, "טסלה סין", [car({degem_cd: 41, kinuy_mishari: "MODEL 3", nefah_manoa: 0, mishkal_kolel: 2149, merkav: "סדאן", koah_sus: 283, delek_nm: "חשמל", technologiat_hanaa_nm: "חשמלי"}), car({degem_cd: 42, kinuy_mishari: "MODEL 3", nefah_manoa: 0, mishkal_kolel: 2232, merkav: "סדאן", koah_sus: 498, delek_nm: "חשמל", technologiat_hanaa_nm: "חשמלי"})]],
  [905, "מרצדס בנץ גרמנ", [car({degem_cd: 51, shnat_yitzur: 2018, kinuy_mishari: "C180", nefah_manoa: 1595, mishkal_kolel: 2050, merkav: "סדאן", koah_sus: 156})]],
  [906, "אין מותג כזה", [car({degem_cd: 61, kinuy_mishari: "NOBODY"})]],
];
fs.mkdirSync(cat + "/c", {recursive: true}); for (const [cd, n, L] of MADE) { fs.writeFileSync(`${cat}/c/${cd}.json`, JSON.stringify({cd, n, cols: COLS})); fs.mkdirSync(`${cat}/c/${cd}`); fs.writeFileSync(`${cat}/c/${cd}/x.json`, JSON.stringify({rows: L.map(o => COLS.map(k => o[k]))})); }

/* the Dutch register: grouped rows as rdw.mjs gives them (numbers arrive as text) */
const row = o => Object.fromEntries(Object.entries({m: "", c: 0, i: "hatchback", t: 1500, l: 0, w: 0, h: 0, b: 0, e: 0, g: 0, v: 0, z: 4, q: 0, u: 0, s: 5, y: 2022, n: 100, ...o}).map(([k, v]) => [k, String(v)]));
const DUTCH = {
  SKODA: [...[2008, 2009, 2010, 2011].map(y => row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1895, l: 457, w: 177, h: 146, b: 258, e: 1155, v: 192, y})), ...[2012, 2013, 2014].map(y => row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1805, l: 466, w: 181, h: 146, b: 269, e: 1130, v: 196, y, n: 900})), row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1895, b: 258, e: 1155, v: 192, y: 2012, n: 3})],
  VOLKSWAGEN: [row({m: "PASSAT CC", c: 1798, i: "sedan", t: 1980, l: 480, w: 186, h: 142, b: 271, e: 1405, v: 222, y: 2010}), row({m: "PASSAT", c: 1798, i: "sedan", t: 2050, l: 477, w: 182, h: 147, b: 271, e: 1380, v: 220, y: 2010})],
  VOLVO: [row({m: "XC40", c: 1969, i: "stationwagen", t: 2220, b: 270, e: 1640, v: 180}), row({m: "XC40", c: 1477, i: "stationwagen", t: 2350, z: 3, l: 443, h: 165, b: 270, e: 1760, v: 180})],
  TESLA: [row({m: "MODEL 3", i: "sedan", t: 2149, z: 0, l: 469, w: 185, h: 144, b: 288, e: 1735, v: 225}), row({m: "MODEL 3", i: "sedan", t: 2232, z: 0, l: 469, w: 185, h: 144, b: 288, e: 1822, v: 261})],
  "MERCEDES-BENZ": [row({m: "C 180", c: 1595, i: "sedan", t: 2050, l: 476, w: 181, h: 145, b: 284, e: 1375, v: 223, y: 2018})]};
const RANGE = [{b: "TESLA", m: "MODEL 3", c: 0, t: 2149, y: 2022, fuel: "E", cls: "", kw: 208, r: 491, k: 144, rx: 0, kx: 0, n: 20}, {b: "TESLA", m: "MODEL 3", c: 0, t: 2232, y: 2022, fuel: "E", cls: "", kw: 366, r: 547, k: 165, rx: 0, kx: 0, n: 10}, {b: "TESLA", m: "MODEL 3", c: 0, t: 2232, y: 2022, fuel: "E", cls: "", kw: 366, r: 602, k: 140, rx: 0, kx: 0, n: 10},
  {b: "VOLVO", m: "XC40", c: 1477, t: 2350, y: 2022, fuel: "EF", cls: "OVC-HEV", kw: 60, r: 0, k: 0, rx: 46, kx: 154, n: 20}];
const C = readCatalogue(cat), asked = [], io = {rows: async b => (asked.push(b), DUTCH[b] || []), ranges: async need => { for (const [b, L] of need) asked.push(b + ":" + L.length); return RANGE; }}, R = await build(C, io), F = Object.fromEntries(Object.entries(pack(R, "2026-01-05", C)).map(([cd, f]) => [cd, JSON.parse(`{"d":"${f.day}",${f.body}`)])), at = (cd, id, y) => lookup(F[cd], id[0], id.slice(1), y) || {}, only = (o, ...k) => k.map(x => o[x]);

eq("the catalogue is read whole", C.length, MADE.reduce((s, m) => s + m[2].length, 0));
eq("a version sold there too: sizes, weight with fuel, speed, cylinders", only(at(901, "P12", 2013), "l", "w", "h", "b", "e", "v", "z"), [466, 181, 146, 269, 1155, 196, 4]);
ok("the old generation in the years of the new one keeps its own length", [2011, 2012, 2013].every(y => Math.abs(at(901, "P11", y).l - 457.5) < 1));
ok("a commercial version of the same weight takes the register's figures", at(901, "M13", 2013).l === 466 && at(901, "M13", 2013).e === 1155); eq("and no 0-100", only(at(901, "M13", 2013), "a", "am"), [0, 0]);
eq("a Passat CC is not a Passat", [at(902, "P21", 2010).h, at(902, "P22", 2010).h, at(902, "P22", 2010).l], [142, 147, 477]);
eq("a width the register does not write comes from the table, without the mirrors", only(at(903, "P31", 2022), "w", "b", "e"), [186, 270, 1665]);
eq("a plug-in hybrid has a range and no consumption", only(at(903, "P32", 2022), "r", "k", "z"), [46, 0, 3]);
eq("an electric car: range, consumption, no cylinders", only(at(904, "P41", 2022), "r", "k", "z", "v"), [491, 14.4, 0, 225]);
eq("two batteries under one version give no range", only(at(904, "P42", 2022), "r", "k", "v"), [0, 0, 261]);
eq("Mercedes: the longest variant's length gives way to the published one", at(905, "P51", 2018).l, 469);
ok("0-100 is reckoned where no article has it, in a sane span", at(903, "P31", 2022).a > 5 && at(903, "P31", 2022).a < 11 && at(903, "P31", 2022).am === 0);
ok("a maker without a figure still has its file, so the page never asks for a missing one", F[906] && F[906].rows.length < 2);
ok("no brand is asked for that no car needs", asked.filter(x => !/:/.test(x)).every(x => /^(SKODA|VOLKSWAGEN|VW|VOLVO|TESLA|TESLA MOTORS|MERCEDES.*)$/.test(x)));

eq("width without mirrors", ["mit/ohne Außenspiegel: 2034/1863", "1642;mit Spiegel 1890", "1829-2133", "1795-1815"].map(s => width(s, ["~A", "Made Up", "1", "", "2018", "2026", "w"])), [[1863, 1863], [1642, 1642], [1829, 1829], [1795, 1815]]);
eq("a pickup is sold in two widths", width("1829-2133", ["~A", "Made Up", "1", "", "2018", "2026", "p"]), [1829, 2133]);

/* the check before anything is published */
const get = G => r => lookup(G[r.cd], r.type, r.code, r.y), one = r => ({l: 450, w: 180, h: 150, b: 260, e: 1300, v: 180, z: 4, r: 400, k: 15, a: 9}), plenty = Array.from({length: 100}, (_, i) => ({type: "P", n: 10, fuel: i % 5 ? "בנזין" : "חשמל", i}));
eq("a full first build passes", gate(plenty, one, null).bad, []);
ok("a first build with few lengths is stopped", gate(plenty, r => ({...one(r), l: r.i % 3 ? 450 : 0}), null).bad.some(x => /^l: /.test(x)));
eq("the same figures again pass", gate(plenty, one, one).bad, []);
ok("a figure that vanishes from many cars is stopped", gate(plenty, r => ({...one(r), e: r.i % 10 ? 1300 : 0}), one).bad.some(x => /^e: /.test(x)));
ok("a figure that changes for many cars is stopped", gate(plenty, r => ({...one(r), w: r.i % 10 ? 180 : 200}), one).bad.some(x => /^w: changed/.test(x)));
eq("small moves are no change", gate(plenty, r => ({...one(r), l: 451, e: 1310}), one).bad, []);
eq("cover counts cars and not versions", cover([{type: "P", n: 90, fuel: "בנזין", i: 0}, {type: "P", n: 10, fuel: "בנזין", i: 1}], r => r.i ? {l: 0} : {l: 400}).l, 90);
eq("a range is asked of cars with a plug only", cover(plenty, r => r.i % 5 ? {} : {r: 400}).r, 100);

/* files: one that did not change keeps its day, so nothing is written over and over */
const old = T + "/specs", out = T + "/out"; store(pack(R, "2026-01-05", C), old, old); store(pack(R.map(([r, v]) => [r, r.cd === 904 ? {...v, v: v.v + 9} : v]), "2026-02-05", C), old, out);
const day = cd => JSON.parse(fs.readFileSync(`${out}/${cd}.json`, "utf8")).d; eq("a file that did not change keeps its day, the other gets today's", [day(901), day(904)], ["2026-01-05", "2026-02-05"]);
ok("every row holds every field", Object.values(F).every(f => f.f.join() === FIELDS.join() && f.rows.every(x => x.length === FIELDS.length)));

/* the page that names the sources: every article behind a figure, with a link that opens, and the licence */
const src = sources(), P = page(fs.readFileSync(new URL("../../../terms/index.html", import.meta.url), "utf8"), {...src, en: ["Lynk & Co 01", "Škoda Kodiaq"]});
ok("the articles this build used are listed", src.de.some(t => /^Škoda Octavia/.test(t)) && src.de.some(t => /^Mercedes-Benz/.test(t)) && !src.de.some(t => /^VW Käfer/.test(t)) && src.accel.length > 200);
ok("the sources page names each of them, the licences and what was changed", [...src.de, ...src.accel].every(t => P.includes(`href="${wiki("de", t)}"`)) && /by-sa\/4\.0/.test(P) && /publicdomain\/zero/.test(P) && P.includes("מה שינינו"));
ok("its links are whole", P.includes('href="https://en.wikipedia.org/wiki/Lynk_%26_Co_01">Lynk &amp; Co 01<') && P.includes("/wiki/%C5%A0koda_Kodiaq"));
ok("it stands in the shell of the terms page and is no copy of it", /<main id="sources">/.test(P) && !/id="terms"|undefined|NaN/.test(P) && /noindex/.test(P) && /<\/footer>/.test(P) && P.includes('canonical" href="https://luchit.app/sources/"'));

/* the register's licence plates: used in memory, never written. A made-up server answers with made-up plates */
const PLATE = /\b[A-Z]{2}\d{3}[A-Z]\b/, real = globalThis.fetch, urls = []; let fail = 0;
globalThis.fetch = async u => { const q = new URL(u).searchParams, w = q.get("$where") || ""; urls.push(w); if (fail) return {ok: false, status: 400, text: async () => `{"message":"no such column near ZZ999Z"}`};
  const body = /8ys7/.test(u) ? [...w.matchAll(/'([A-Z]{2}\d{3}[A-Z])'/g)].map(m => ({p: m[1], f: "Elektriciteit", r: "491", k: "144", kw: "208"})) : [{m: "MODEL 3", c: "0", t: "2149", y: "2022", mo: "3", a: "ZZ111Z", b: "ZZ222Z", n: "40"}, {m: "MODEL 3", c: "0", t: "2149", y: "2022", mo: "4", a: "ZZ333Z", b: "ZZ444Z", n: "40"}]; return {ok: true, status: 200, text: async () => JSON.stringify(body)}; };
const got = await rdw.ranges([["TESLA", [{m: "MODEL 3", c: 0, t: 2149, y: [2022]}]]]); ok("the plates are used to read the range", got.length === 1 && got[0].r === 491 && got[0].n === 4); ok("and stand in nothing that is given back", !PLATE.test(JSON.stringify(got)));
fail = 1; let said = ""; try { await rdw.ranges([["TESLA", [{m: "MODEL 3", c: 0, t: 2149, y: [2022]}]]]); } catch (e) { said = e.message; } ok("an error of the server is told without the plate in it", /answered 400/.test(said) && !PLATE.test(said)); globalThis.fetch = real;

fs.rmSync(T, {recursive: true, force: true}); console.log(`specs selftest: ${done - bad} of ${done} right`); if (bad) process.exit(1);
