// node .github/scripts/specs.mjs --selftest: the whole job offline, on a made-up catalogue and a made-up Dutch register. The published sizes are the real tables
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import {readCatalogue, build, pack, store, lookup, cover, gate, jumps, FIELDS, sources} from "../specs.mjs";
import {width} from "./published.mjs"; import * as rdw from "./rdw.mjs";
import {page, wiki} from "./sources.mjs"; import {fit, facts, weigh, bare, emptied, FEW} from "./weight.mjs";
let bad = 0, done = 0; const eq = (what, a, b) => { done++; const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) { bad++; console.log(`WRONG ${what}: ${x}, expected ${y}`); } }, ok = (what, x) => eq(what, !!x, true);
const T = fs.mkdtempSync(path.join(os.tmpdir(), "specs-")), cat = T + "/cat", COLS = ["sug_degem", "degem_cd", "shnat_yitzur", "kinuy_mishari", "degem_nm", "ramat_gimur", "nefah_manoa", "delek_nm", "technologiat_hanaa_nm", "mishkal_kolel", "merkav", "koah_sus", "kosher_grira_im_blamim", "kosher_grira_bli_blamim", "mispar_moshavim", "mispar_dlatot", "hanaa_nm", "automatic_ind", "mispar_rechavim_pailim"];

/* the catalogue: [maker code, maker, [row, ...]], a row as an object with what differs from a plain petrol car */
const car = o => ({sug_degem: "P", degem_cd: 1, shnat_yitzur: 2022, kinuy_mishari: "", degem_nm: "", ramat_gimur: "GO", nefah_manoa: 1000, delek_nm: "בנזין", technologiat_hanaa_nm: "הנעה רגילה", mishkal_kolel: 1500, merkav: "הצ'בק", koah_sus: 100, kosher_grira_im_blamim: 0, kosher_grira_bli_blamim: 0, mispar_moshavim: 5, mispar_dlatot: 5, hanaa_nm: "הנעה קדמית", automatic_ind: 1, mispar_rechavim_pailim: 100, ...o});
const MADE = [
  [901, "סקודה צ'כיה", [
    // the old generation sold beside the new one: the code tells them apart, the sizes there are of both
    ...[2008, 2009, 2010, 2011, 2012, 2013].map(y => car({degem_cd: 11, shnat_yitzur: y, kinuy_mishari: "OCTAVIA", degem_nm: "1Z32DD", nefah_manoa: 1197, mishkal_kolel: 1895, merkav: "סדאן", koah_sus: 105})),
    car({degem_cd: 12, shnat_yitzur: 2013, kinuy_mishari: "OCTAVIA", degem_nm: "5E33DD", nefah_manoa: 1197, mishkal_kolel: 1805, merkav: "סדאן", koah_sus: 105}),
    car({degem_cd: 11, shnat_yitzur: 2017, kinuy_mishari: "OCTAVIA", degem_nm: "1Z32DD", nefah_manoa: 1197, mishkal_kolel: 1895, merkav: "סדאן", koah_sus: 105, mispar_rechavim_pailim: 2}),
    car({degem_cd: 16, shnat_yitzur: 2012, kinuy_mishari: "OCTAVIA", degem_nm: "1Z54ZC", nefah_manoa: 1798, mishkal_kolel: 2110, merkav: "סטיישן", koah_sus: 160}),
    car({degem_cd: 14, shnat_yitzur: 2008, kinuy_mishari: "ROOMSTER", degem_nm: "5J7254", nefah_manoa: 1390, mishkal_kolel: 1700, koah_sus: 86}), car({degem_cd: 15, shnat_yitzur: 2013, kinuy_mishari: "ROOMSTER", degem_nm: "5J72KC", nefah_manoa: 1197, mishkal_kolel: 1755, koah_sus: 105}),
    car({sug_degem: "M", degem_cd: 13, kinuy_mishari: "OCTAVIA", nefah_manoa: 1197, mishkal_kolel: 1805, shnat_yitzur: 2013, merkav: "סדאן"})]],
  [902, "פולקסווגן גרמנ", [car({degem_cd: 21, shnat_yitzur: 2010, kinuy_mishari: "PASSAT CC", nefah_manoa: 1798, mishkal_kolel: 1980, merkav: "סדאן", koah_sus: 160}), car({degem_cd: 22, shnat_yitzur: 2010, kinuy_mishari: "PASSAT", nefah_manoa: 1798, mishkal_kolel: 2050, merkav: "סדאן", koah_sus: 160})]],
  [903, "וולבו שבדיה", [car({degem_cd: 31, kinuy_mishari: "XC40", nefah_manoa: 1969, mishkal_kolel: 2220, merkav: "פנאי-שטח", koah_sus: 197}),
    car({degem_cd: 32, kinuy_mishari: "XC40", nefah_manoa: 1477, mishkal_kolel: 2350, merkav: "פנאי-שטח", koah_sus: 262, delek_nm: "חשמל/בנזין", technologiat_hanaa_nm: "היבריד נטען"})]],
  [904, "טסלה סין", [car({degem_cd: 41, kinuy_mishari: "MODEL 3", nefah_manoa: 0, mishkal_kolel: 2149, merkav: "סדאן", koah_sus: 283, delek_nm: "חשמל", technologiat_hanaa_nm: "חשמלי"}), car({degem_cd: 42, kinuy_mishari: "MODEL 3", nefah_manoa: 0, mishkal_kolel: 2232, merkav: "סדאן", koah_sus: 498, delek_nm: "חשמל", technologiat_hanaa_nm: "חשמלי"})]],
  [905, "מרצדס בנץ גרמנ", [car({degem_cd: 51, shnat_yitzur: 2018, kinuy_mishari: "C180", nefah_manoa: 1595, mishkal_kolel: 2050, merkav: "סדאן", koah_sus: 156}),
    car({degem_cd: 52, shnat_yitzur: 2018, kinuy_mishari: "C180", degem_nm: "205.340", nefah_manoa: 1595, mishkal_kolel: 2010, merkav: "קופה", koah_sus: 156, mispar_dlatot: 2}), car({degem_cd: 53, shnat_yitzur: 2018, kinuy_mishari: "C63 AMG", degem_nm: "205.086", nefah_manoa: 3982, mishkal_kolel: 2230, merkav: "סדאן", koah_sus: 476}),
    car({degem_cd: 54, shnat_yitzur: 2018, kinuy_mishari: "C180", degem_nm: "205.040", nefah_manoa: 1595, mishkal_kolel: 2055, merkav: "סדאן", koah_sus: 156}), car({degem_cd: 55, shnat_yitzur: 2023, kinuy_mishari: "EQE 300", degem_nm: "EG1B", nefah_manoa: 0, mishkal_kolel: 2880, merkav: "סדאן", koah_sus: 245, delek_nm: "חשמל", technologiat_hanaa_nm: "חשמלי"})]],
  [906, "אין מותג כזה", [car({degem_cd: 61, kinuy_mishari: "NOBODY"})]],
  [907, "יונדאי תורכיה", [
    // two generations of one length: only the width tells which of them the cars there of 2021 are
    ...[2015, 2016, 2017, 2018, 2019, 2020, 2021].map(y => car({degem_cd: 71, shnat_yitzur: y, kinuy_mishari: "I20", degem_nm: "B351A", nefah_manoa: 1197, mishkal_kolel: 1580, koah_sus: 84})),
    ...[2021, 2022, 2023].map(y => car({degem_cd: 72, shnat_yitzur: y, kinuy_mishari: "I20", degem_nm: "BC381", nefah_manoa: 1197, mishkal_kolel: 1580, koah_sus: 84}))]],
  // a longer body under the same name, told by the seats or by the code; and a maker the page knows by a shorter name than the catalogue's
  [909, "סיטרואן ספרד", [car({degem_cd: 91, kinuy_mishari: "BERLINGO", degem_nm: "ECYHZR", ramat_gimur: "SHINE", nefah_manoa: 1499, mishkal_kolel: 2375, merkav: "MPV", koah_sus: 130, delek_nm: "דיזל", mispar_moshavim: 7}), car({degem_cd: 92, kinuy_mishari: "BERLINGO", degem_nm: "ECYHZR", ramat_gimur: "SHINE", nefah_manoa: 1499, mishkal_kolel: 2175, merkav: "MPV", koah_sus: 130, delek_nm: "דיזל"}),
    ...[[93, "SHINE PK N1", 5], [94, "MAXI N1", 3]].map(([cd, trim, seats]) => car({sug_degem: "M", degem_cd: cd, kinuy_mishari: "BERLINGO", degem_nm: "EFYHZR", ramat_gimur: trim, nefah_manoa: 1499, mishkal_kolel: 2330, merkav: "קומבי", koah_sus: 102, delek_nm: "דיזל", mispar_moshavim: seats}))]],
  [910, "קיה ד. קוריאה", [car({degem_cd: 101, shnat_yitzur: 2026, kinuy_mishari: "SPORTAGE HEV", degem_nm: "PV3DG", nefah_manoa: 1598, mishkal_kolel: 2260, merkav: "פנאי-שטח", koah_sus: 230}), car({degem_cd: 102, shnat_yitzur: 2026, kinuy_mishari: "SPORTAGE HEV", degem_nm: "PV81G", nefah_manoa: 1598, mishkal_kolel: 2195, merkav: "פנאי-שטח", koah_sus: 230})]],
  [911, "קיי ג'י מובילי", [car({degem_cd: 111, kinuy_mishari: "TIVOLI", degem_nm: "XK1", nefah_manoa: 1497, mishkal_kolel: 1810, merkav: "פנאי-שטח", koah_sus: 163})]],
  // one code before and after the face-lift: the trim says which; and a model with a row of its own that gives way to the register
  [908, "טויוטה אנגליה", [car({degem_cd: 81, shnat_yitzur: 2015, kinuy_mishari: "AURIS", degem_nm: "ZRE185L-DHXNPW", ramat_gimur: "SOL T2", nefah_manoa: 1598, mishkal_kolel: 1815, koah_sus: 132}), car({degem_cd: 82, shnat_yitzur: 2015, kinuy_mishari: "AURIS", degem_nm: "ZRE185L-DHXNPW", ramat_gimur: "SOL", nefah_manoa: 1598, mishkal_kolel: 1815, koah_sus: 132})]],
];
fs.mkdirSync(cat + "/c", {recursive: true}); for (const [cd, n, L] of MADE) { fs.writeFileSync(`${cat}/c/${cd}.json`, JSON.stringify({cd, n, cols: COLS})); fs.mkdirSync(`${cat}/c/${cd}`); fs.writeFileSync(`${cat}/c/${cd}/x.json`, JSON.stringify({rows: L.map(o => COLS.map(k => o[k]))})); }

/* the Dutch register: grouped rows as rdw.mjs gives them (numbers arrive as text) */
const row = o => Object.fromEntries(Object.entries({m: "", c: 0, i: "hatchback", t: 1500, l: 0, w: 0, h: 0, b: 0, e: 0, g: 0, v: 0, z: 4, q: 0, u: 0, s: 5, y: 2022, n: 100, ...o}).map(([k, v]) => [k, String(v)]));
const DUTCH = {
  CITROEN: [row({m: "BERLINGO", c: 1499, i: "MPV", t: 2375, l: 440, w: 185, h: 185, b: 279, e: 1500, v: 184, n: 30}), row({m: "BERLINGO", c: 1499, i: "MPV", t: 2175, l: 440, w: 185, h: 185, b: 279, e: 1430, v: 185}), row({m: "BERLINGO", c: 1499, i: "gesloten opbouw", t: 2330, l: 475, w: 185, h: 188, b: 298, e: 1430, v: 170, s: 2})],
  KIA: [row({m: "SPORTAGE", c: 1598, i: "stationwagen", t: 2195, l: 454, w: 187, h: 165, b: 268, e: 1600, v: 193, y: 2026}), row({m: "SPORTAGE", c: 1598, i: "stationwagen", t: 2260, l: 454, w: 187, h: 165, b: 268, e: 1650, v: 193, y: 2026})],
  SSANGYONG: [row({m: "TIVOLI", c: 1497, i: "stationwagen", t: 1810, l: 423, w: 181, h: 159, b: 260, e: 1300, v: 181})],
  SKODA: [row({m: "OCTAVIA", c: 1798, i: "stationwagen", t: 2110, l: 458, w: 178, h: 153, b: 258, e: 1420, v: 210, y: 2012}), row({m: "ROOMSTER", c: 1197, t: 1755, l: 421, w: 168, h: 165, b: 262, e: 1160, v: 184, y: 2013}), ...[2008, 2009, 2010, 2011].map(y => row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1895, l: 457, w: 177, h: 146, b: 258, e: 1155, v: 192, y})), ...[2012, 2013, 2014].map(y => row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1805, l: 466, w: 181, h: 146, b: 269, e: 1130, v: 196, y, n: 900})), row({m: "OCTAVIA", c: 1197, i: "sedan", t: 1895, b: 258, e: 1155, v: 192, y: 2012, n: 3})],
  VOLKSWAGEN: [row({m: "PASSAT CC", c: 1798, i: "sedan", t: 1980, l: 480, w: 186, h: 142, b: 271, e: 1405, v: 222, y: 2010}), row({m: "PASSAT", c: 1798, i: "sedan", t: 2050, l: 477, w: 182, h: 147, b: 271, e: 1380, v: 220, y: 2010})],
  VOLVO: [row({m: "XC40", c: 1969, i: "stationwagen", t: 2220, b: 270, e: 1640, v: 180}), row({m: "XC40", c: 1477, i: "stationwagen", t: 2350, z: 3, l: 443, h: 165, b: 270, e: 1760, v: 180})],
  TESLA: [row({m: "MODEL 3", i: "sedan", t: 2149, z: 0, l: 469, w: 185, h: 144, b: 288, e: 1735, v: 225}), row({m: "MODEL 3", i: "sedan", t: 2232, z: 0, l: 469, w: 185, h: 144, b: 288, e: 1822, v: 261})],
  "MERCEDES-BENZ": [row({m: "C 180", c: 1595, i: "sedan", t: 2050, l: 476, w: 181, h: 145, b: 284, e: 1375, v: 223, y: 2018}), row({m: "C 180", c: 1595, i: "coupe", t: 2010, l: 476, w: 188, h: 142, b: 284, e: 1400, v: 225, y: 2018}), row({m: "C 180", c: 1595, i: "sedan", t: 2055, l: 476, w: 184, h: 145, b: 284, e: 1380, v: 223, y: 2018}),
    row({m: "AMG C 63", c: 3982, i: "sedan", t: 2230, l: 476, w: 184, h: 143, b: 284, e: 1640, v: 250, y: 2018}), row({m: "EQE 300", i: "sedan", t: 2880, z: 0, l: 496, w: 196, h: 151, b: 312, e: 2310, v: 210, y: 2023})],
  HYUNDAI: [...[2016, 2017, 2018, 2019, 2020].map(y => row({m: "I20", c: 1197, t: 1580, l: 404, w: 173, h: 147, b: 257, e: 1005, v: 171, y, n: 300})), ...[2021, 2022, 2023].map(y => row({m: "I20", c: 1197, t: 1580, l: 404, w: 178, h: 145, b: 258, e: 1013, v: 171, y, n: 900}))]};
const RANGE = [{b: "TESLA", m: "MODEL 3", c: 0, t: 2149, y: 2022, fuel: "E", cls: "", kw: 208, r: 491, k: 144, rx: 0, kx: 0, n: 20}, {b: "TESLA", m: "MODEL 3", c: 0, t: 2232, y: 2022, fuel: "E", cls: "", kw: 366, r: 547, k: 165, rx: 0, kx: 0, n: 10}, {b: "TESLA", m: "MODEL 3", c: 0, t: 2232, y: 2022, fuel: "E", cls: "", kw: 366, r: 602, k: 140, rx: 0, kx: 0, n: 10},
  {b: "VOLVO", m: "XC40", c: 1477, t: 2350, y: 2022, fuel: "EF", cls: "OVC-HEV", kw: 60, r: 0, k: 0, rx: 46, kx: 154, n: 20}];
const C = readCatalogue(cat), asked = [], io = {rows: async b => (asked.push(b), DUTCH[b] || []), ranges: async need => { for (const [b, L] of need) asked.push(b + ":" + L.length); return RANGE; }}, R = await build(C, io), F = Object.fromEntries(Object.entries(pack(R, "2026-01-05", C)).map(([cd, f]) => [cd, JSON.parse(`{"d":"${f.day}",${f.body}`)])), at = (cd, id, y) => lookup(F[cd], id[0], id.slice(1), y) || {}, only = (o, ...k) => k.map(x => o[x]);

eq("the catalogue is read whole", C.length, MADE.reduce((s, m) => s + m[2].length, 0));
eq("a version sold there too: sizes, weight with fuel, speed, cylinders", only(at(901, "P12", 2013), "l", "w", "h", "b", "e", "v", "z"), [466, 181, 146, 269, 1155, 196, 4]);
ok("the old generation in the years of the new one keeps its own length", [2011, 2012, 2013].every(y => Math.abs(at(901, "P11", y).l - 457.5) < 1));
ok("and so does a car of it with a slip in its year", Math.abs(at(901, "P11", 2017).l - 457.5) < 1 && at(901, "P11", 2017).b === 258);
eq("generations of one length: the width tells them apart", [at(907, "P71", 2020).w, at(907, "P71", 2021).w, at(907, "P72", 2021).w], [173, 173, 178]);
eq("one code before and after a face-lift: the trim tells", [at(908, "P81", 2015).l, at(908, "P82", 2015).l], [428, 433]);
eq("one code with two bodies: the seats tell", [at(909, "P91", 2022).l, at(909, "P91", 2022).b, at(909, "P92", 2022).l, at(909, "P92", 2022).b], [475, 298, 440, 279]);
eq("a commercial version: the importer's word tells the body, and vans with two seats say nothing of a car with five", [...only(at(909, "M93", 2022), "l", "b", "e"), ...only(at(909, "M94", 2022), "l", "b", "e")], [440, 279, 0, 475, 298, 1455]);
eq("a longer body the register does not know: the code tells", [at(910, "P101", 2026).l, at(910, "P101", 2026).b, at(910, "P102", 2026).b], [469, 276, 268]);
ok("a maker the page calls by another name than the catalogue has its sizes", at(911, "P111", 2022).l > 419 && at(911, "P111", 2022).b === 260);
eq("a figure read by hand fills a gap and gives way to the register's own", [at(901, "P14", 2008).h, at(901, "P15", 2013).h, at(901, "P16", 2012).h], [161, 165, 153]);
ok("a commercial version of the same weight takes the register's figures", at(901, "M13", 2013).l === 466 && at(901, "M13", 2013).e === 1155); eq("and no 0-100", only(at(901, "M13", 2013), "a", "am"), [0, 0]);
eq("a Passat CC is not a Passat", [at(902, "P21", 2010).h, at(902, "P22", 2010).h, at(902, "P22", 2010).l], [142, 147, 477]);
eq("a width the register does not write comes from the table, without the mirrors", only(at(903, "P31", 2022), "w", "b", "e"), [186, 270, 1665]);
eq("a plug-in hybrid has a range and no consumption", only(at(903, "P32", 2022), "r", "k", "z"), [46, 0, 3]);
eq("an electric car: range, consumption, no cylinders", only(at(904, "P41", 2022), "r", "k", "z", "v"), [491, 14.4, 0, 225]);
eq("two batteries under one version give no range", only(at(904, "P42", 2022), "r", "k", "v"), [0, 0, 261]);
eq("Mercedes: the longest variant's length gives way to the published one", at(905, "P51", 2018).l, 469);
eq("a coupé of Mercedes is not the sedan", only(at(905, "P52", 2018), "l", "w", "h"), [469, 181, 142]);
eq("Mercedes: the width of a plain version is the plain one, of an AMG the wide one", [at(905, "P54", 2018).w, at(905, "P53", 2018).w], [181, 184]);
eq("also where the code is letters", only(at(905, "P55", 2023), "l", "w"), [496, 191]);
ok("0-100 is reckoned where no article has it, in a sane span", at(903, "P31", 2022).a > 5 && at(903, "P31", 2022).a < 11 && at(903, "P31", 2022).am === 0);
ok("a maker without a figure still has its file, so the page never asks for a missing one", F[906] && F[906].rows.length < 2);
ok("no brand is asked for that no car needs", asked.filter(x => !/:/.test(x)).every(x => /^(SKODA|VOLKSWAGEN|VW|VOLVO|TESLA|TESLA MOTORS|MERCEDES.*|HYUNDAI|TOYOTA|CITROEN|KIA|SSANGYONG|KG MOBILITY)$/.test(x)));

eq("width without mirrors", ["mit/ohne Außenspiegel: 2034/1863", "1642;mit Spiegel 1890", "1829-2133", "1795-1815"].map(s => width(s, ["~A", "Made Up", "1", "", "2018", "2026", "w"])), [[1863, 1863], [1642, 1642], [1829, 1829], [1795, 1815]]);
eq("a pickup is sold in two widths", width("1829-2133", ["~A", "Made Up", "1", "", "2018", "2026", "p"]), [1829, 2133]);

/* the check before anything is published */
const get = G => r => lookup(G[r.cd], r.type, r.code, r.y), one = r => ({l: 450, w: 180, h: 150, b: 260, e: 1300, v: 180, z: 4, r: 400, k: 15, a: 9}), plenty = Array.from({length: 100}, (_, i) => ({type: "P", n: 10, fuel: i % 5 ? "בנזין" : "חשמל", i}));
eq("a full first build passes", gate(plenty, one, null).bad, []);
ok("a first build with few lengths is stopped", gate(plenty, r => ({...one(r), l: r.i % 3 ? 450 : 0}), null).bad.some(x => /^l: /.test(x)));
eq("the same figures again pass", gate(plenty, one, one).bad, []);
ok("a figure that vanishes from many cars is stopped", gate(plenty, r => ({...one(r), e: r.i % 10 ? 1300 : 0}), one).bad.some(x => /^e: /.test(x)));
ok("a figure that changes for many cars is stopped", gate(plenty, r => ({...one(r), w: r.i % 10 ? 180 : 200}), one).bad.some(x => /^w: changed/.test(x)));
const years = plenty.map(r => ({...r, cd: 1, name: "X", nm: "AB" + (r.i % 10), body: "סדאן", y: 2000 + r.i})), mix = r => ({...one(r), b: r.i % 10 === 3 && r.i > 80 ? 270 : 260 + r.i % 2});
const two = plenty.map(r => ({...r, cd: r.i < 4 ? 9 : 8, mk: r.i < 4 ? "GONE" : "HERE", n: r.i < 4 ? 100 : 200}));
ok("a small maker that lost all its sizes is stopped, by name", gate(two, r => ({...one(r), l: r.cd === 9 ? 0 : 450}), one).bad.some(x => /^GONE \(9\): 400 cars had a length and 0/.test(x)) && !gate(two, one, one).bad.length);
eq("a code with one wheelbase does not jump", [jumps(years, one), gate(years, one, null).bad], [0, []]);
ok("a code that has the wheelbase of two generations stops the build", jumps(years, mix) === 2 && gate(years, mix, null).bad.some(x => /^b: 2% .* jumps/.test(x)));
eq("small moves are no change", gate(plenty, r => ({...one(r), l: 451, e: 1310}), one).bad, []);
eq("cover counts cars and not versions", cover([{type: "P", n: 90, fuel: "בנזין", i: 0}, {type: "P", n: 10, fuel: "בנזין", i: 1}], r => r.i ? {l: 0} : {l: 400}).l, 90);
eq("a range is asked of cars with a plug only", cover(plenty, r => r.i % 5 ? {} : {r: 400}).r, 100);

/* total weights that are empty ones. Made-up versions whose weight follows a known law of size and engine: the fit has to find the law, and with it the ones that lie */
const V = Array.from({length: 3 * FEW}, (_, i) => { const r = {type: "P", n: 1 + i % 8, y: 2002 + i % 24, cc: i % 7 ? 1000 + i * 37 % 1900 : 0, fuel: i % 7 ? i % 5 ? "בנזין" : "דיזל" : "חשמל", drive: i % 4 ? "4X2" : "4X4", hp: 60 + i * 53 % 240}, v = {l: 360 + i * 7 % 140, w: 160 + i * 11 % 32, h: 140 + i * 13 % 45, b: 235 + i * 17 % 60, a: 10, am: 0};
  const kg = Math.exp(-9 + 1.3 * Math.log(v.l) + .9 * Math.log(v.w) + .55 * Math.log(v.h) + .12 * Math.log(Math.max(r.hp, 40)) + (r.fuel === "חשמל" ? .22 : 0) + (r.drive === "4X4" ? .06 : 0)); return [{...r, t: Math.round(1.4 * kg)}, {...v, e: Math.round(kg)}, kg]; });
{ const g = fit(V.map(([r, v]) => [facts(r, v), Math.log(v.e), r.n])); ok("the fit finds the law behind the weights", V.every(([r, v, kg]) => Math.abs(g(facts(r, v)) / kg - 1) < .004));
  // two of three have a weight of their own, and one of twenty-five holds it in the total's place
  const has = i => i % 3 > 0, lies = i => i % 25 === 4, L = V.map(([r, v, kg], i) => [{...r, t: lies(i) ? Math.round(1.02 * kg) : r.t}, {...v, e: has(i) ? v.e : 0}]), S = weigh(L, (r, t) => t / 100), n = f => L.filter((_, i) => f(i)).reduce((s, [r]) => s + r.n, 0);
  ok("a version whose own weight is known gets no estimate, and one without it gets the least its total can be", L.every(([r, v], i) => has(i) ? v.u === 0 : Math.abs(v.u - V[i][2] - 150) <= 12));
  eq("the empty ones are found, known and estimated, and nothing else", [S.known, S.found, S.wrong, S.more, S.again], [n(i => lies(i) && has(i)), n(i => lies(i) && has(i)), 0, n(i => lies(i) && !has(i)), n(lies)]);
  ok("their 0-100 is reckoned again from the weight ready to drive", L.every(([r, v], i) => lies(i) ? Math.abs(v.a - 1.28 * V[i][2] / 100) < .1 : v.a === 10));
  // a two-seater has less to carry: a sound total is taken from 110 kg over the car's own weight, an empty one leaves no 0-100, and nothing is estimated
  const two = (t, e) => [{...V[0][0], s: 2, t}, {...V[0][1], e}], T2 = [two(2110, 1885), two(985, 1000), two(1840, 0)]; weigh([...L, ...T2], (r, t) => t / 100);
  eq("a two-seater's own line", T2.map(([r, v]) => [v.u, bare(r, v), v.a]), [[1995, false, 10], [1110, true, 0], [0, false, 10]]);
  const few = V.slice(0, 40).map(([r, v]) => [{...r}, {...v, e: 0}]); weigh(few, () => 0); ok("a few versions make no estimate", few.every(([, v]) => v.u === 0 && v.a === 10));
  const C1 = L.map(([r], i) => ({...r, i})), G1 = r => L[r.i][1]; eq("their share of the cars is counted", emptied(C1, G1), Math.round(1000 * n(lies) / n(() => true)) / 10); ok("and too many of them stop the build", gate(C1, G1, null).bad.some(x => /^u: /.test(x))); }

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

// 0-100: which source answers
{ const S = await import("./seconds.mjs"), car = (o) => ({cd: "1", mk: "טויוטה", raw: "טויוטה יפן", code: "1", type: "P", y: 2022, name: "MADE UP", nm: "ABC123", cc: 1798, fuel: "בנזין", tech: "היברידי רגיל", t: 1800, hp: 98, drive: "4X2", auto: 1, n: 5, ...o}), a = r => S.seconds(car(r));
  S.forgetSeconds(); ok("a hybrid without a sister gets no 0-100", a({}).a === 0 && a({}).am === 0); ok("a mild one is reckoned", a({mk: "BMW", raw: "ב מ וו גרמניה", hp: 184, cc: 1998}).a > 6 && a({mk: "BMW", raw: "ב מ וו גרמניה", hp: 184, cc: 1998}).am === 0);
  const tiggo = car({mk: "צ'רי", raw: "צ'רי סין", name: "TIGGO 4", nm: "T19AB1", cc: 1498, hp: 95, y: 2026, t: 1880}); S.learnSeconds([tiggo]);
  ok("a figure read by hand stands as published", S.seconds(tiggo).a === 8.9 && S.seconds(tiggo).am === 1); const like = {mk: "צ'רי", raw: "צ'רי סין", name: "TIGGO 5", nm: "T20", cc: 1498, hp: 95, y: 2027};
  ok("another hybrid with the same engine takes it, by its weight", a({...like, t: 1880}).a === 8.9 && a({...like, t: 1880}).am === 0 && a({...like, t: 2068}).a > 9.3 && a({...like, t: 2068}).a < 9.6);
  ok("not one of another power, another engine, other wheels or three years away", [{hp: 143}, {cc: 1598}, {drive: "4X4"}, {y: 2029}].every(o => a({...like, t: 1880, ...o}).a === 0)); ok("the same type code is the same car, whatever power is written", a({...like, nm: "T19AB9", hp: 143, t: 1880}).a === 8.9 && a({...like, nm: "T19XY9", hp: 143, t: 1880}).a === 0);
  ok("a plug-in is never worked out", a({mk: "צ'רי", name: "MADE UP", tech: "PLUG IN", fuel: "חשמל/בנזין", hp: 143}).a === 0); ok("a petrol car is", a({tech: "הנעה רגילה", hp: 140}).a > 7 && a({tech: "הנעה רגילה", hp: 140}).a < 13);
  ok("a figure of another car is not shown", a({mk: "סוזוקי", raw: "סוזוקי יפן", name: "JIMNY", cc: 1462, hp: 102, tech: "הנעה רגילה", drive: "4X4", t: 1435}).a === 0); S.forgetSeconds(); }

fs.rmSync(T, {recursive: true, force: true}); console.log(`specs selftest: ${done - bad} of ${done} right`); if (bad) process.exit(1);
