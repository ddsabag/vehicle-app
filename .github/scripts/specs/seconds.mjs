// 0-100 km/h of a private car: which of four answers it gets. {a: seconds, am: 1 a published figure, 0 worked out, v: a top speed read beside it}
//   1. READ: the figure published in the Israeli car press for the version sold here, read by hand on 28.12.2026, one page a model. For models the German tables do not hold, or held with the
//      figure of another engine (an MG EHS plug-in with the petrol HS's 9.9 seconds for 6.9)
//   2. accel.json: the maker's figure from the German Wikipedia's tables
//   3. a regular hybrid: the figure of another hybrid of the maker with the same engine. Never the reckoning: the register writes for one hybrid the petrol engine's power alone (Tiggo 4: 95 hp of 163,
//      Jaecoo 5: 143 of 224, Juke: 94 of 143) and for the next the whole system's (FX: 246), and nothing in it says which. Reckoned from it a Jaecoo 5 came out slower than a Chery FX by three
//      seconds, and both take 7.9. Tried on the hybrids whose figure is known: told from another version 95% of the cars are within .4 of a
//      second, told from another model altogether 71% within .5 and 85% within 1
//   4. accel.mjs reckons the rest from power and weight. Of the hybrids only the mild ones, whose small motor adds next to nothing to the engine the register writes
// No answer is 0, and the page shows no line. A plug-in hybrid is never worked out.
import fs from "node:fs";
import {accel} from "./accel.mjs";
const ACCEL = JSON.parse(fs.readFileSync(new URL("accel.json", import.meta.url), "utf8"));   // {"<tozeret_cd>|<sug_degem>|<degem_cd>|<shnat_yitzur>": [seconds, 1]}

/* [maker, name, first model year, last one, {k: kind of drive hev|plug|ev|ice, hp, cc, d: driven wheels, g: 1 automatic 0 manual, c: version code}, seconds, {v: top speed, am: 0 worked out from a figure that was read}]
   The first row that fits wins. 0 seconds: what is published is not this car's, so there is no line. null: only take the table's figure away, it is another engine's */
export const READ = [
  [/JAECOO/, /^JAECOO ?5/, 2025, 2027, {k: "hev"}, 7.9], [/JAECOO/, /^JAECOO ?7/, 2026, 2027, {k: "hev"}, 8.3], [/JAECOO/, /^JAECOO ?8/, 2025, 2027, {k: "plug"}, 5.8],
  [/JAECOO/, /^JAECOO ?7/, 2024, 2027, {k: "ice", hp: 147, d: "4X2"}, 10.8], [/JAECOO/, /^JAECOO ?7/, 2024, 2027, {k: "ice", hp: 147, d: "4X4"}, 12],
  [/צ'רי/, /^TIGGO ?4/, 2025, 2027, {k: "hev"}, 8.9], [/צ'רי/, /^TIGGO ?7/, 2025, 2027, {k: "hev"}, 8.7], [/צ'רי/, /^FX/, 2025, 2027, {k: "hev"}, 7.9],
  [/צ'רי/, /^TIGGO ?7/, 2025, 2027, {k: "plug"}, 8.4], [/צ'רי/, /^TIGGO ?8/, 2025, 2027, {k: "plug"}, 9], [/צ'רי/, /^TIGGO ?9/, 2025, 2027, {k: "plug", d: "4X2"}, 8.9], [/צ'רי/, /^TIGGO ?9/, 2025, 2027, {k: "plug", d: "4X4"}, 5.4],
  [/צ'רי/, /^TIGGO ?7/, 2025, 2027, {k: "ice", hp: 147}, 10.5],
  [/אומודה/, /^OMODA ?7/, 2025, 2027, {k: "plug"}, 8.4], [/אומודה/, /^OMODA ?9/, 2025, 2027, {k: "plug"}, 4.9],
  [/^MG$/, /^EHS/, 2021, 2025, {k: "plug", hp: 162}, 6.9], [/^MG$/, /^E?HS/, 2025, 2027, {k: "plug", hp: 143}, 6.8], [/^MG$/, /^HS/, 2025, 2027, {k: "hev"}, 7.9], [/^MG$/, /^HS/, 2025, 2027, {k: "ice", hp: 170}, 9.6],
  [/BYD/, /SEAL U/, 2024, 2027, {k: "plug", hp: 218, d: "4X2"}, 8.9], [/BYD/, /SEAL U/, 2024, 2027, {k: "plug", hp: 324, d: "4X4"}, 5.9], [/BYD/, /SEAL U/, 2024, 2027, {k: "ev", c: /^SA3-SA3$/}, 9.3],
  [/BYD/, /^(BYD )?SEAL$/, 2024, 2027, {k: "ev", hp: 312}, 5.9], [/BYD/, /^(BYD )?SEAL$/, 2024, 2027, {k: "ev", hp: 530}, 3.8], [/BYD/, /^(BYD )?SEAL$/, 2023, 2023, {k: "ev", hp: 204}, 0],
  [/ליפמוטור/, /^C10/, 2025, 2027, {k: "plug", hp: 215}, 8.5],
  [/דיפאל/, /^S05/, 2025, 2027, {k: "ev", hp: 272}, 7.3], [/דיפאל/, /^S05/, 2025, 2027, {k: "ev", hp: 435}, 5.5], [/דיפאל/, /^S05/, 2025, 2027, {k: "plug"}, 7.9],
  [/אורה/, /ORA 5/, 2026, 2027, {k: "hev"}, 7.8], [/^KGM$/, /^TORRES/, 2025, 2027, {k: "hev"}, 9], [/^KGM$/, /^TORRES/, 2024, 2027, {k: "ice", hp: 163, d: "4X2"}, 10.7], [/^KGM$/, /^TORRES/, 2024, 2027, {k: "ice", hp: 163, d: "4X4"}, 10.9],
  [/יונדאי/, /^SONATA/, 2020, 2027, {k: "hev", hp: 192}, 9.2], [/יונדאי/, /^KONA/, 2024, 2024, {k: "hev", hp: 139}, 10.9], [/יונדאי/, /^KONA/, 2023, 2024, {k: "ice", hp: 120, cc: 998}, 11.7], [/יונדאי/, /^KONA/, 2024, 2025, {k: "ice", hp: 138}, null],
  [/קיה/, /^SPORTAGE/, 2024, 2027, {k: "hev", hp: 210}, 8.4], [/קיה/, /^SPORTAGE/, 2022, 2024, {k: "ice", hp: 156, cc: 1999}, 11.4],
  [/ניסאן/, /^JUKE/, 2022, 2027, {k: "hev"}, 10.1], [/ניסאן/, /^QASHQAI/, 2022, 2027, {k: "hev", cc: 1497}, 7.9], [/ניסאן/, /^X-?TRAIL/, 2022, 2027, {k: "hev", cc: 1497, d: "4X2"}, 8], [/ניסאן/, /^X-?TRAIL/, 2022, 2027, {k: "hev", cc: 1497, d: "4X4"}, 7.2],
  [/ניסאן/, /^LEAF/, 2018, 2022, {k: "ev", hp: 150}, 7.9],
  [/דאצ'יה/, /DUSTER/, 2024, 2027, {k: "hev", cc: 1598}, 10.1], [/דאצ'יה/, /DUSTER/, 2026, 2027, {k: "hev", cc: 1789}, 9.4], [/דאצ'יה/, /DUSTER/, 2026, 2027, {k: "hev", hp: 140, cc: 1199, d: "4X4"}, 9.2],
  [/דאצ'יה/, /^JOGGER/, 2023, 2027, {k: "hev", cc: 1598}, 10], [/דאצ'יה/, /^BIGSTER/, 2025, 2027, {k: "hev", cc: 1794}, 9.7], [/דאצ'יה/, /^BIGSTER/, 2026, 2027, {k: "hev", hp: 140, cc: 1199, d: "4X4"}, 9.8],
  [/רנו/, /^SYMBIOZ/, 2025, 2027, {k: "hev", cc: 1789}, 9.1],
  [/טויוטה/, /^HIGHLANDER(?!GRAND)/, 2020, 2027, {k: "hev"}, 8.3], [/טויוטה/, /C-?HR/, 2023, 2027, {k: "hev", hp: 140}, 9.9], [/טויוטה/, /COROLLA(?!.*CROSS)/, 2023, 2027, {k: "hev", c: /^ZWE219/}, 9.3],
  [/טויוטה/, /AYGO X/, 2026, 2027, {k: "hev"}, 9.2], [/טויוטה/, /COROLLA CROSS/, 2022, 2027, {k: "hev", cc: 1798}, 10], [/טויוטה/, /CAMRY/, 2024, 2027, {k: "hev", c: /^AXVH80/}, 7.2], [/טויוטה/, /C-?HR/, 2023, 2027, {k: "hev", hp: 152, cc: 1987, d: "4X2"}, 8.1],
  [/הונדה/, /^HR-?V/, 2024, 2027, {k: "hev"}, 10.6], [/הונדה/, /^ZR-?V/, 2025, 2027, {k: "hev", d: "4X2"}, 7.8], [/הונדה/, /^CIVIC/, 2022, 2027, {k: "hev", cc: 1993}, 7.8], [/הונדה/, /^JAZZ HYBRID/, 2026, 2027, {k: "hev", hp: 122}, 9.4],
  [/הונדה/, /^CR-?V/, 2019, 2023, {k: "hev", hp: 145, d: "4X4"}, 9.2], [/הונדה/, /^CR-?V/, 2019, 2023, {k: "hev", hp: 145, d: "4X2"}, 8.9],
  [/לקסוס/, /RX ?350H/, 2022, 2027, {k: "hev"}, 7.9], [/לקסוס/, /RX ?500H/, 2022, 2027, {k: "hev"}, 6.2],
  [/מזדה/, /^MAZDA 2$/, 2019, 2023, {k: "ice", hp: 116, g: 1}, 10.3], [/מזדה/, /^MAZDA 2$/, 2024, 2025, {k: "ice", hp: 116, g: 1}, 10.4], [/מזדה/, /^MAZDA 2$/, 2015, 2019, {k: "ice", hp: 112, cc: 1496, g: 1}, 10.7, {am: 0}],   // the same car with 4 hp less
  [/מזדה/, /^MAZDA 3$/, 2019, 2023, {k: "ice", hp: 165, g: 1, c: /^BP6S/}, 8.5], [/מזדה/, /^MAZDA 3$/, 2019, 2023, {k: "ice", hp: 165, g: 1, c: /^BP6H/}, 8.4],
  [/שברולט/, /^TRAX/, 2023, 2027, {k: "ice", hp: 139, cc: 1199}, 8.6],
  [/אלפא/, /^STELVIO/, 2017, 2027, {k: "ice", hp: 200}, 7.2, {v: 215}], [/אלפא/, /^STELVIO/, 2017, 2027, {k: "ice", hp: 280}, 5.7, {v: 230}],
  [/פיג'ו/, /^3008/, 2020, 2024, {k: "plug", d: "4X2", hp: 180}, 8.7], [/פיג'ו/, /^3008/, 2020, 2024, {k: "plug", d: "4X4", hp: 200}, 5.9], [/סיטרואן/, /^C5 AIRCROSS/, 2021, 2024, {k: "plug"}, 8.7],
  [/סוזוקי/, /^IGNIS/, 2020, 2025, {k: "hev", hp: 83, g: 1}, 12.4, {v: 155}], [/סוזוקי/, /^IGNIS/, 2020, 2025, {k: "hev", hp: 83, g: 0}, 12.7], [/סוזוקי/, /^SWIFT/, 2020, 2024, {k: "hev", hp: 83, g: 1}, 12.2], [/סוזוקי/, /^SWIFT/, 2020, 2024, {k: "hev", hp: 83, g: 0}, 13.1],
  [/סוזוקי/, /^JIMNY/, 2018, 2027, {cc: 1462}, 0],   // what is published for the new one, 14.1 and 17.2, are the figures of the old one of 85 hp
];

export const kind = r => r.fuel === "חשמל" ? "ev" : /PLUG/i.test(r.tech) || r.fuel === "חשמל/בנזין" ? "plug" : /היברידי/.test(r.tech) ? "hev" : "ice";
const close = (a, b, by) => a > 0 && b > 0 && Math.abs(a / b - 1) <= by;
export const read = r => READ.find(([mk, name, y1, y2, o]) => r.y >= y1 && r.y <= y2 && mk.test(r.mk) && name.test(r.name) && (!o.k || o.k === kind(r)) && (!o.hp || close(r.hp, o.hp, .012)) && (!o.cc || close(r.cc, o.cc, .01)) && (!o.d || o.d === r.drive) && (o.g === undefined || o.g === (r.auto ? 1 : 0)) && (!o.c || o.c.test(r.nm)));

/* a published figure: null when there is none, seconds 0 when what is published is another car's */
const published = r => { const h = read(r); if (h && h[5] !== null) return {a: h[5], am: 1, ...h[6]}; const own = !h && ACCEL[[r.cd, r.type, r.code, r.y].join("|")]; return own ? {a: own[0], am: 1} : null; };

// makers whose regular hybrids are mild. Of Suzuki's the 1.2 and the 1.4 turbo; its 1.5 is a full one, and the Swace is Toyota's
const MILD = /^(מרצדס-בנץ|BMW|אאודי|פולקסווגן|סקודה|סיאט|קופרה|וולוו|לנדרובר|רובר|יגואר|פורשה)$/, mild = r => MILD.test(r.mk) || /סוזוקי/.test(r.mk) && r.cc < 1400;

let HEV = new Map();   // the maker's hybrids with a published figure
export const forgetSeconds = () => { HEV = new Map(); };
export function learnSeconds(L) { for (const r of L) if (r.type === "P" && kind(r) === "hev" && r.t > 0) { const p = published(r); if (p && p.a && p.am) (HEV.get(r.mk) || HEV.set(r.mk, []).get(r.mk)).push({...r, a: p.a}); } }

/* the hybrid of the maker with the same engine and the same driven wheels. First of the same type code or the same name and with the same power; then of the same type code with another power,
   because the register writes one car both ways (Yaris MXPH11: 92 hp and 116, Camry AXVH71: 176 and 208); then of another name with the same power. Then the nearest year and the nearest weight */
const EXP = .6;   // seconds follow the weight: a car a tenth heavier takes 6% longer, over pairs of hybrids with one engine
const bare = r => r.name.replace(/\b(TOYOTA|LEXUS|HONDA|HYBRID|HYBRIDE|HYBRIB|F?HEV)\b/g, " ").replace(/ +/g, " ").trim();
export function sister(r, gross) {
  let best = null, d = null; for (const s of HEV.get(r.mk) || []) { const c = !!r.nm && s.nm.slice(0, 5) === r.nm.slice(0, 5), Y = Math.abs(s.y - r.y), W = Math.abs(s.t - gross); if (s.drive !== r.drive || !close(s.cc, r.cc, .01) || Y > (c ? 4 : 2) || !close(s.t, gross, .2)) continue;
    const p = close(s.hp, r.hp, .03), k = p ? c || bare(s) === bare(r) ? 0 : 2 : c && close(s.t, gross, .05) ? 1 : -1, e = [k, Y, W], i = d ? e.findIndex((x, n) => x !== d[n]) : 0; if (k >= 0 && i >= 0 && (!d || e[i] < d[i])) { best = s; d = e; } }
  return best ? Math.round(best.a * (gross / best.t) ** EXP * 10) / 10 : 0;
}

/* worked out from the register, with the total weight told apart, because for some cars the register's is an empty one (weight.mjs) */
export function reckon(r, gross) {
  const k = kind(r); if (k === "plug" || !(gross > 0)) return 0; if (k === "hev") { const s = sister(r, gross); if (s || !mild(r)) return s; }
  const a = accel({hp: r.hp, gross, drive: r.drive, fuel: r.fuel, tech: r.tech, auto: r.auto, cc: r.cc, year: r.y, maker: r.raw, name: r.name}); return a < 3 ? 0 : a;   // so quick a car lies outside what the reckoning was fitted on
}
export const seconds = r => published(r) || {a: reckon(r, r.t), am: 0};
