// What a page says about one entry of settlements.json: which makers, which models and model years, until when.
//
//   import {stlCars, …} from "./stl-words.mjs"         landing.mjs (check/settlements/, the makers' pages) and pages.mjs (the model pages)
//   node .github/scripts/stl-words.mjs --selftest      patterns of every kind, made-up entries, and every entry of the list as it is now
//   node .github/scripts/stl-words.mjs                 prints the line of every entry, and of every maker's page, to read against the terms
//
// An entry matches cars by patterns, and since 12.2026 also by type codes (OUTLANDERGM4W, 5G1.[DGNH]). The weekly review writes new ones without a person,
// so a pattern is READ here and never cut with a knife: on 27.12.2026 "^(?:Q7|Q8|A8|TOUAREG)", left without its brackets, stopped the whole build of the pages.
// A reader gets names of models. A type code is no name: it is left out, and an entry that has nothing else tells its model years.
import fs from "node:fs";
import {brandLabel, makeOf} from "./brands.mjs";

const STL_NAME = {SANTAFE: "סנטה פה", ACCENT: "אקסנט", I20: "i20", I25: "i25", ELANTRA: "אלנטרה", I35: "i35", SONATA: "סונטה", I30: "i30", TUCSON: "טוסון", VELOSTER: "ולוסטר", OUTLANDER: "אאוטלנדר", CEED: "סיד", SPORTAGE: "ספורטאז׳", NIRO: "נירו",
  SORENTO: "סורנטו", FORTE: "פורטה", RIO: "ריו", AVENSIS: "אוונסיס", COROLLA: "קורולה", CAMRY: "קאמרי", HILUX: "היילקס", LANDCRUISER: "לנד קרוזר", GS: "לקסוס GS", IS: "לקסוס IS", LS: "לקסוס LS", RX: "לקסוס RX", FORESTER: "פורסטר", LEGACY: "לגאסי",
  OUTBACK: "אאוטבק", IMPREZA: "אימפרזה", LEVORG: "לבורג", EVOLTIS: "אבולטיס", TRIBECA: "טרייבקה", STI: "STI", KAMIQ: "קאמיק", SCALA: "סקאלה", OCTAVIA: "אוקטביה", SUPERB: "סופרב", KODIAQ: "קודיאק", KAROQ: "קארוק", YETI: "יטי", RAPID: "ראפיד", SPACEBACK: "ספייסבק",
  FABIA: "פביה", ENYAQ: "אניאק", CITIGO: "סיטיגו", CX3: "CX-3", CX5: "CX-5", CX9: "CX-9", CX30: "CX-30", MAZDA3: "מאזדה 3", MAZDA6: "מאזדה 6", SWIFT: "סוויפט", IGNIS: "איגניס", VITARA: "ויטרה", SCROSS: "אס-קרוס", CROSS: "", BALENO: "בלנו",
  SILVERADO: "סילברדו", SAVANA: "סוואנה", CIVIC: "סיוויק", CRV: "CR-V", TYPER: "סיוויק טייפ-R", GOLF: "גולף", JETTA: "ג׳טה", PASSAT: "פאסאט", POLO: "פולו", SCIROCCO: "שירוקו", TIGUAN: "טיגואן", TOURAN: "טוראן", TOUAREG: "טוארג", TCROSS: "טי-קרוס",
  BEETLE: "ביטל", UP: "UP", CADDY: "קאדי", CRAFTER: "קראפטר", LEON: "לאון", IBIZA: "איביזה", ARONA: "ארונה", ATECA: "אטקה", TOLEDO: "טולדו", ALHAMBRA: "אלהמברה", MII: "Mii", FORMENTOR: "פורמנטור", KUGA: "קוגה", EDGE: "אדג׳", ETRON: "e-tron",
  SANDERO: "סנדרו", LOGAN: "לוגאן"};
// Entries whose rule does not read as a list of names: the words come from the entry's own terms. Each stands beside the mark of the rule it was written for
// (stlMark). When the list changes the rule, the words fall away by themselves and the rule is read like any other; seo-check then asks for new words.
// Third, when a model's own page needs more than years: its words there, by the model's name
const HONDA_OIL = "סיוויק ו-CR-V טורבו (2017 עד 2021), סיוויק טייפ-R (2022 עד 2023)", OUTLANDER4 = "אאוטלנדר מהדור הרביעי (2021 עד 2022)";
export const STL_TOLD = {
  "honda-oil": ["1fz3jp2", HONDA_OIL], "honda-oil-typer": ["o1bbgb", HONDA_OIL], "honda-belt": ["11utb5s", "סיוויק 1.0 טורבו (2017 עד 2021)"],
  "mi-outl22": ["1t939gu", OUTLANDER4], "mi-outl21": ["eb0pii", OUTLANDER4],
  "bmw-pump": ["3y41fv", "135i (2008 עד 2010), 335i (2007 עד 2013), 535i (2008 עד 2016), 640i (2012 עד 2017), 740i (2008 עד 2015), X3 (2011 עד 2017), X4 (2015 עד 2018), X5 עם מנוע 3.0 (2007 עד 2013), X6 (2008 עד 2019), Z4 (2009 עד 2016)"],
  "bmw-oilchain": ["1azcm70", "סדרה 2 (220i), סדרה 3 (320i, 328i), סדרה 4 (420i, 428i), סדרה 5 (520i, 528i), X1, X4 ו-Z4 (2012 עד 2015), X3 (2011 עד 2015), כולם במנוע בנזין 2.0 טורבו"],
  "chev-urea": ["189fpk1", "סילברדו, סוואנה ודומותיהן בדיזל, שנת דגם 2016 לפי היצרן"],
  "ram-turbo": ["p23nmb", "RAM דיזל (2015)"],
  "toy-hilux-dpf": ["1amnwzy", "היילקס דיזל (2015 עד 2016)"], "toy-leather": ["1p0g4sk", "קאמרי היברידי (2017 עד 2024)"],
  "mazda-mirror": ["1t8o8fa", "כל הדגמים עם מראות מתקפלות (2014 עד 2022)"],
  "vag-tiguan-airbag": ["ltbnn2", "טיגואן אולספייס (2021 עד 2023)"],
  "fiat-500e": ["k6he8o", "500 חשמלית (2021 עד 2023)"],
  "opel-takata": ["193dvuz", "אסטרה (2005 עד 2018, חוץ מהדור שיצא ב-2016), וקטרה (2005 עד 2009), זאפירה טורר (2012 עד 2018), מריבה, מוקה וקסקדה (2014 עד 2018)", {ASTRA: "2005 עד 2018, חוץ מהדור שיצא ב-2016"}]};
// the makers of a card, where the names the register uses are not the ones a reader looks for
const STL_MK = {"ram-turbo": ["דודג׳ RAM"]};
const STL_MAKER = {"מזדה": "מאזדה", "וולבו": "וולוו", "פולקסוואגן": "פולקסווגן", "שברולה": "שברולט", "במוו": "BMW", "FIAT": "פיאט", "DACIA": "דאצ'יה", "דאציה": "דאצ'יה", "דודג": "דודג׳", "ראם": "RAM"};   // the patterns list spellings; a card names each maker once

const srcOf = r => r && r.source !== undefined ? r.source : r;
const norm = t => String(t || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
// the models of the catalogue with cars on the road: the maker's name, the brand a page calls it, the model as the register writes it, its first and last model year, cars
const LIST = JSON.parse(fs.readFileSync("models.json", "utf8")).rows.filter(r => r[10] > 0).map(r => ({mk: norm(r[0]), label: brandLabel(makeOf(r[0])), name: String(r[1]).trim(), md: norm(r[1]), from: r[2], to: r[3], n: r[10]}));
const FEW = 10;   // the register also files a slip or a type code as the name of a car or two
const ofMaker = mk => { const re = new RegExp(srcOf(mk)); return LIST.filter(r => re.test(r.mk)); };

// Every spelling a pattern speaks of: "^(?:NEW)?(?:A1|A3)[A-Z]*$" is A1 and A3. What is optional is left out, a look ahead or behind is skipped, and "any letter
// or digit" is written ·, which no name of a model holds
export const spellings = src => {
  const s = String(src || ""), MANY = 500; let i = 0;
  const alt = () => {
    const out = []; let seq = [""];
    while (i < s.length && s[i] !== ")") {
      const c = s[i++]; let a;
      if (c === "|") { out.push(...seq); seq = [""]; continue; }
      if (c === "(") { const q = /^\?(?::|<?[=!]|<\w+>)/.exec(s.slice(i)); if (q) i += q[0].length; a = alt(); i++; if (q && /[=!]$/.test(q[0])) a = [""]; }
      else if (c === "[") { while (i < s.length && s[i] !== "]") i += s[i] === "\\" ? 2 : 1; i++; a = ["·"]; }
      else if (c === "\\") { const d = s[i++] || ""; a = [/[bB]/.test(d) ? "" : /[a-z]/i.test(d) ? "·" : d]; }
      else a = [c === "." ? "·" : c === "^" || c === "$" ? "" : c];
      const q = /^(?:[?*+]|\{\d*,?\d*\})\??/.exec(s.slice(i)); if (q) { i += q[0].length; if (/^(?:[?*]|\{0?,)/.test(q[0])) a = [""]; }
      seq = seq.flatMap(x => a.map(y => x + y)).slice(0, MANY);
    }
    return [...out, ...seq].slice(0, MANY);
  };
  return [...new Set(alt())].filter(Boolean);
};
// a spelling as a reader knows it, "" for a type code. cars: the maker's models in the catalogue
const nameOf = (w, cars) => {
  if (w in STL_NAME) return STL_NAME[w];
  if (/[א-ת·]/.test(w)) { const b = /^([1-8])··I$/.exec(w); return b ? `סדרה ${b[1]}` : ""; }   // a Hebrew spelling only repeats the Latin one beside it. 2··I: any engine of BMW's series 2
  const own = h => (cars.filter(r => r.md === h && r.n >= FEW).sort((a, b) => b.n - a.n)[0] || {}).name || "";
  if (own(w)) return own(w);   // T-ROC, as the register writes it
  if (cars.some(r => r.name.split(/\s+/).some(x => norm(x) === w || /^[A-Z]{2,}$/.test(w) && norm(x).startsWith(w) && /^\d/.test(norm(x).slice(w.length))))) return w;   // a word of longer names (Z4 SDRIVE30I, TOYOTA BZ4X), or the letters of a family (NX for LEXUS NX350H)
  for (let k = w.length - 1; k > 1; k--) { const h = w.slice(0, k); if (h in STL_NAME) return STL_NAME[h]; if (own(h)) return own(h); }   // a type code behind a name (OUTLANDERGM4W)
  return "";
};
export const heList = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " ו" + (/^[A-Za-z0-9]/.test(a[a.length - 1]) ? "-" : "") + a[a.length - 1];
const yrsOf = y => !y ? "" : y[0] === y[1] ? String(y[0]) : `${y[0]} עד ${y[1]}`;
// model years that touch or overlap are one range
const joinYears = l => l.map(y => [...y]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).reduce((o, y) => { const p = o[o.length - 1]; if (p && y[0] <= p[1] + 1) p[1] = Math.max(p[1], y[1]); else o.push(y); return o; }, []);
// one settlement kept as several entries (another car, the same words) is one card
const twinsOf = (s, all) => [s, ...all.filter(o => o !== s && o.id !== s.id && o.t === s.t && o.b === s.b && o.cond === s.cond)];
export const stlUnique = a => a.filter((s, i) => a.findIndex(o => o.t === s.t && o.b === s.b && o.cond === s.cond) === i);
// two tracks of one court case count as one settlement; a benefit by a court's verdict is not a settlement at all
export const stlCount = a => new Set(a.map(s => (String(s.cond).match(/ת["״]צ\s*[\d-]+/) || [s.id])[0])).size;
export const stlVerdict = s => /^פסק דין/.test(s.cond);
export const stlState = s => s.st !== "ok" ? "ממתין לאישור בית המשפט" : stlVerdict(s) ? "פסק דין" : "אושר";
export const stlMark = s => { const t = JSON.stringify([srcOf(s.md) || "", s.not || "", s.y || 0, (s.m || []).map(a => [srcOf(a.md) || "", srcOf(a.not) || "", a.y || 0]), ...["fuel", "nofuel", "txt", "cc", "made", "color"].map(k => s[k] || 0)]); let h = 5381; for (const c of t) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return h.toString(36); };
const toldAt = (s, i) => STL_TOLD[s.id] && STL_TOLD[s.id][0] === stlMark(s) ? STL_TOLD[s.id][i] : "", toldOf = s => toldAt(s, 1);
const stale = items => items.filter(s => STL_TOLD[s.id] && !toldOf(s)).map(s => s.id);

// a rule that takes (nearly) every car its maker sold in those years, and more than a couple of models, is about all the models: MAZDA|CX|MX
const takesAll = (md, y, cars) => { const c = cars.filter(r => !y || r.from <= y[1] && r.to >= y[0]), n = l => l.reduce((a, r) => a + r.n, 0), re = new RegExp(md); return new Set(c.map(r => r.md)).size > 5 && n(c.filter(r => re.test(r.md))) >= 0.97 * n(c); };
// An exception is told to a reader only when cars of that name are on the road. The weekly review also leaves out a name that is one slip in the register (a
// Volkswagen van filed as 12CILINDRI, which is a Ferrari): the car page needs it, and a reader of "all the models except 12CILINDRI" does not
const onRoad = (w, cars) => !w.includes("·") && cars.some(r => r.md.includes(w));
// On a maker's page a name is said when the maker's own cars carry it. One slip in the register (an Audi filed as LEON) does not count, and neither does silence: a
// name of no car in the catalogue is said on every maker's page of the entry. A name that holds its own maker (לקסוס GS) is for that maker alone
const ofBrand = (w, cars, label) => { if (!label) return true; const own = /^(לקסוס) /.exec(STL_NAME[w] || ""); if (own) return own[1] === label;
  const l = cars.filter(r => r.md.startsWith(w)), n = x => x.reduce((a, r) => a + r.n, 0); return !l.length || n(l.filter(r => r.label === label)) >= 0.05 * n(l); };

// The first line of a card, "דגמים ושנתונים: טוסון (2015 עד 2020)": the models and model years the entry is about; the years alone when it names no model.
// all: the whole list, to find the twins of the entry. label: on a maker's page, only that maker's models
export const stlCars = (s, all = [], label = "") => {
  const told = toldOf(s); if (told) return `דגמים ושנתונים: ${told}.`;
  const names = new Map(), rest = [], add = (n, y) => names.set(n, [...(names.get(n) || []), ...(y ? [y] : [])]);
  for (const e of twinsOf(s, all)) {
    const cars = ofMaker(e.mk);
    for (const a of e.m && e.m.length ? e.m : [{md: e.md, y: e.y}]) {
      const md = srcOf(a.md) || srcOf(e.md), y = a.y || e.y, no = srcOf(a.not) || srcOf(e.not);
      if (!md || takesAll(md, y, cars)) {
        const but = [...new Set(spellings(no).filter(w => onRoad(w, cars) && ofBrand(w, cars, label)).map(w => nameOf(w, cars)).filter(Boolean)), ...(/^\^?חשמל\$?$/.test(e.nofuel || "") ? ["רכבים חשמליים"] : [])];
        rest.push({y, but, all: !!md}); continue; }
      const words = spellings(md), latin = words.filter(w => nameOf(w, cars));
      for (const w of latin.length ? latin : words.filter(w => /^[א-ת]+$/.test(w))) if (ofBrand(w, cars, label)) add(latin.length ? nameOf(w, cars) : w, y);   // a rule in Hebrew letters alone is told in its own words
    }
  }
  const byYears = new Map(); for (const [n, l] of names) { const k = joinYears(l).map(yrsOf).join(", "); byYears.set(k, [...(byYears.get(k) || []), n]); }
  const parts = [...byYears].map(([k, l]) => heList(l) + (k ? ` (${k})` : ""));
  if (!parts.length) for (const r of rest) if (r.but.length || r.all) parts.push("כל הדגמים" + (r.y ? ` (${yrsOf(r.y)})` : "") + (r.but.length ? ` חוץ מ${/^[A-Za-z0-9]/.test(r.but[0]) ? "-" : ""}${heList(r.but)}` : ""));
  if (parts.length) return `דגמים${/\d{4}/.test(parts.join(" ")) ? " ושנתונים" : ""}: ${parts.join(", ")}.`;
  const ys = joinYears(twinsOf(s, all).flatMap(e => e.y ? [e.y] : (e.m || []).map(a => a.y).filter(Boolean))).map(yrsOf).join(", ");
  return ys ? `שנתונים: ${ys}.` : "";
};
// the years of one model inside an entry, for that model's own page (key: the name as stlCompile compares it, "TIGUAN"). A twin that knows the model only by its type code counts too.
// first: the first model year of the page's cars. A deal of a whole group begins before some of its models were here: "2013 to 2021" on the page of the T-Cross, which came in 2019
export const stlYearsFor = (s, key, all = [], first = 0) => {
  const own = (toldAt(s, 2) || {})[key]; if (own) return own;
  const about = md => !md || new RegExp(srcOf(md)).test(key) || spellings(srcOf(md)).some(w => w.startsWith(key) && !w.includes("·")), off = a => a.not && new RegExp(srcOf(a.not)).test(key);
  const l = twinsOf(s, all).filter((e, i) => !i || e.md && about(e.md) || (e.m || []).some(a => a.md && about(a.md)))
    .map(e => { const sub = (e.m || []).filter(a => a.md && about(a.md) && !off(a))[0] || (e.m || []).filter(a => !a.md && !off(a))[0]; return sub && sub.y || e.y; }).filter(Boolean);
  return joinYears(l).filter(y => y[1] >= first).map(y => yrsOf([Math.max(y[0], first), y[1]])).join(", ");
};
// "until" is the day the app stops showing an entry. A page prints it only when it is a day from a notice or a ruling: while an entry waits for the court it has
// no end date yet, a month's first or last day is an estimate (the review writes one when the notice names none), like an entry marked est, and "the later of the
// two" is the last day of some of the cars only
export const stlUntil = s => {
  if (s.st !== "ok" || s.est || /המאוחר מ/.test(s.b)) return "";
  const [y, m, d] = String(s.until).split("-").map(Number);
  return d === 1 || d === new Date(Date.UTC(y, m, 0)).getUTCDate() ? "" : `${d}.${m}.${y}`;
};
export const stlMakers = s => STL_MK[s.id] || [...new Set(s.mk.source.split("|").filter(tk => !/[\\.\[\]()?]/.test(tk)).map(tk => STL_MAKER[tk] || brandLabel(tk)))];

// ---------- by hand and in the self test
// the list as the app compiles it: its own stlCompile, out of index.html
export const stlRead = () => { const num = x => { const n = parseFloat(x); return isNaN(n) ? 0 : n; }, src = fs.readFileSync("index.html", "utf8").match(/\/\* stl-compile \*\/([\s\S]*?)\/\* \/stl-compile \*\//)[1];
  const compile = new Function("num", src + "\nreturn stlCompile;")(num); return {compile, items: JSON.parse(fs.readFileSync("settlements.json", "utf8")).items.map(compile)}; };
const brandsOf = s => [...new Set(ofMaker(s.mk).map(r => r.label))];
// what is wrong with a line a reader gets, "" when nothing is. A type code mixes letters and digits and is no name of the catalogue; X5, CX-30, 135i, i20 and GE3 are names
const wrongLine = line => {
  if (!line) return "no line";
  if (!/^(דגמים|דגמים ושנתונים|שנתונים): \S.*\.$/.test(line)) return "not the form of a line";
  if (/[\\^$|?*+[\]{}·]|undefined|null|NaN|\(\)|\(\s|, ,|: ,|,\./.test(line)) return "a piece of the pattern";
  const words = t => t.match(/[A-Za-z0-9][A-Za-z0-9!-]*/g) || [], known = new Set(words([...Object.values(STL_NAME), ...Object.values(STL_TOLD).map(t => t[1]), ...LIST.filter(r => r.n >= FEW).map(r => r.name)].join(" "))), code = words(line).find(w => /[A-Z]/i.test(w) && !known.has(w));
  return code ? `«${code}» is no name of a model` : "";
};
// what a person should look at after the list changed; seo-check.mjs prints it as warnings. None of it stops a build: the card still stands, with its title and its terms
export const stlNotes = items => [...stale(items).map(id => `${id}: its words by hand were written for another rule, so the rule itself is told. Read the notice and write them again (STL_TOLD in stl-words.mjs)`),
  ...stlUnique(items).flatMap(s => { const l = stlCars(s, items), w = wrongLine(l); return w ? [`${s.id}: ${w}: ${l}`] : /^שנתונים/.test(l) && twinsOf(s, items).some(e => e.md || (e.m || []).some(a => a.md)) ? [`${s.id}: the card names no model, only type codes stand in the rule: ${l}`] : []; })];

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file://").href) {
  const {compile, items} = stlRead();
  if (process.argv.includes("--selftest")) {
    let bad = 0, n = 0; const ok = (what, c, got) => { n++; if (!c) { bad++; console.log(`FAIL ${what}${got === undefined ? "" : `: ${got}`}`); } };
    // the reader of patterns
    for (const [src, want] of [["TUCSON", "TUCSON"], ["^(?:Q7|Q8|A8|TOUAREG)", "Q7 Q8 A8 TOUAREG"], ["^(?:NEW)?(?:A1|A3)[A-Z]*$", "A1 A3"], ["CX5(?!0)", "CX5"], ["(?<!GRAND)SANTAFE", "SANTAFE"], ["TIGUAN(ALLSPAC|AS)", "TIGUANALLSPAC TIGUANAS"],
      ["^R?S3|^A3", "S3 A3"], ["KUGA|קוגה", "KUGA קוגה"], ["(?:5G1.[DGNH]|AD1.[PB]).$", "5G1··· AD1···"], ["^C[CGK][23]", "C··"], ["^2\\d\\dI$", "2··I"], ["X\\.5{1,2}", "X.5"], ["(?<n>A4)", "A4"], ["A(?:B(?:C|D)){0,2}E", "AE"], ["", ""],
      ["(", ""], ["A|(B", "A B"], ["[A", "·"], ["A)", "A"], ["\\", ""], ["((((", ""]])
      { let got; try { got = spellings(src).join(" "); } catch (e) { got = "threw " + e.message; } ok(`spellings of ${src}`, got === want, got); }
    ok("a pattern of very many spellings ends", spellings("(A|B|C|D|E|F|G|H)".repeat(12)).length <= 500);
    // made-up entries of every kind the weekly review may write
    const e0 = {id: "x", mk: "פולקסווגן|סקודה|אאודי|סיאט|קופרה", t: "בטענה לתקלה", b: "תיקון", cond: "אושר", until: "2099-12-31", st: "ok"}, line = (e, all = [], label) => { try { return stlCars(compile({...e0, ...e}), all.map(o => compile({...e0, ...o})), label); } catch (x) { return "threw " + x.message; } };
    for (const [what, got, want] of [
      ["all the models but some", line({not: "^(?:Q7|Q8|A8|TOUAREG)", y: [2016, 2026]}), "דגמים ושנתונים: כל הדגמים (2016 עד 2026) חוץ מ-Q7, Q8, A8 וטוארג."],
      ["and the electric cars", line({not: "^(?:Q7|TOUAREG)", nofuel: "^חשמל$", y: [2016, 2026]}, [], "סקודה"), "דגמים ושנתונים: כל הדגמים (2016 עד 2026) חוץ מרכבים חשמליים."],
      ["an exception that is a slip in the register", line({not: "12CILINDRI", y: [2023, 2026]}), "שנתונים: 2023 עד 2026."],
      ["names and years of their own", line({m: [{md: "GOLF", y: [2015, 2017]}, {md: "JETTA", y: [2016, 2017]}, {md: "POLO", y: [2015, 2017]}]}), "דגמים ושנתונים: גולף ופולו (2015 עד 2017), ג׳טה (2016 עד 2017)."],
      ["on a maker's page, its own", line({md: "GOLF|OCTAVIA|LEON|^A3", y: [2015, 2019]}, [], "סקודה"), "דגמים ושנתונים: אוקטביה (2015 עד 2019)."],
      ["a type code behind a name", line({mk: "מיצובישי", md: "^OUTLANDERGM4W", y: [2021, 2021]}), "דגמים ושנתונים: אאוטלנדר (2021)."],
      ["nothing but type codes", line({mk: "דאציה|דאצ.יה", md: "7SDKJK|7SDCJJ", y: [2016, 2020]}), "שנתונים: 2016 עד 2020."],
      ["type codes beside a name", line({mk: "טויוטה", m: [{md: "GUN12", y: [2015, 2016]}, {md: "^HILUX$", y: [2015, 2016]}]}), "דגמים ושנתונים: היילקס (2015 עד 2016)."],
      ["Hebrew letters alone", line({mk: "קיה", md: "^סיד", y: [2013, 2018]}), "דגמים ושנתונים: סיד (2013 עד 2018)."],
      ["a pattern that takes the whole maker", line({mk: "מאזדה|מזדה", md: "MAZDA|CX|MX|מאזדה|מזדה", y: [2018, 2025]}), "דגמים ושנתונים: כל הדגמים (2018 עד 2025)."],
      ["BMW's series by their engines", line({mk: "במוו|BMW", md: "^(?:3[0-9][0-9]I|5[0-9][0-9]I|X1)", y: [2012, 2015]}), "דגמים ושנתונים: סדרה 3, סדרה 5 ו-X1 (2012 עד 2015)."],
      ["two entries of one settlement", line({mk: "מיצובישי", md: "OUTLANDER", y: [2022, 2022]}, [{id: "y", mk: "מיצובישי", md: "^OUTLANDERGM4W", y: [2021, 2021]}]), "דגמים ושנתונים: אאוטלנדר (2021 עד 2022)."],
      ["a name behind the maker's", line({mk: "טויוטה|לקסוס", md: "BZ4X|NX", y: [2022, 2026]}), "דגמים ושנתונים: BZ4X ו-NX (2022 עד 2026)."],
      ["no model and no years", line({color: "לבן"}), ""]]) ok(what, got === want, got);
    for (const [l, bad] of [["דגמים ושנתונים: OUTLANDERGM4W (2021).", 1], ["דגמים ושנתונים: GUN12 ו-HILUX (2015).", 1], ["דגמים ושנתונים: ?:Q7 (2016).", 1], ["דגמים ושנתונים: , (2016).", 1], ["", 1], ["דגמים ושנתונים: CX-30 ו-XV (2019 עד 2021).", 0], ["שנתונים: 2015 עד 2018.", 0]]) ok(`a reader's line is read as it should be: ${l || "(none)"}`, !!wrongLine(l) === !!bad, wrongLine(l));
    // words written by hand hold only for the rule they were written for
    { const id = Object.keys(STL_TOLD)[0], it = items.find(s => s && s.id === id); if (it) { ok("words by hand stand", stlCars(it, items).includes(STL_TOLD[id][1])); const other = {...it, y: [1999, 2000], m: []}; ok("and fall when the rule changes", !stlCars(other, []).includes(STL_TOLD[id][1]) && stlNotes([other]).some(n => n.startsWith(id + ": its words"))); } }
    // a model's own page
    { const G = compile({...e0, md: "GOLF|TCROSS|^A3", y: [2013, 2021]}), T = compile({...e0, m: [{md: "TCROSS", y: [2013, 2015]}, {md: "GOLF", y: [2013, 2021]}]}), y = (...a) => stlYearsFor(...a);
      for (const [what, got, want] of [["the years of the deal", y(G, "TCROSS"), "2013 עד 2021"], ["and from the first year of the model", y(G, "TCROSS", [], 2019), "2019 עד 2021"], ["one year is left", y(G, "TCROSS", [], 2021), "2021"], ["a model older than the deal", y(G, "GOLF", [], 2000), "2013 עד 2021"],
        ["years that ended before the model came", y(T, "TCROSS", [], 2019), ""]]) ok(what, got === want, got);
      const O = items.find(s => s && s.id === "opel-takata"), w = STL_TOLD["opel-takata"]; if (O && stlMark(O) === w[0]) ok("a model with words of its own, and the model beside it", y(O, "ASTRA", items, 2000) === w[2].ASTRA && y(O, "MOKKA", items, 2014) === "2014 עד 2018" && y({...O, y: [2006, 2018]}, "ASTRA", items, 2000) !== w[2].ASTRA, y(O, "MOKKA", items, 2014)); }
    // cards, states and counts
    const A = compile({...e0, y: [2015, 2016], cond: "אושר (ת״צ 1-2-20)"}), B = compile({...e0, id: "y", y: [2017, 2018], cond: "אושר (ת״צ 1-2-20)"}), C = compile({...e0, id: "z", b: "החזר", cond: "מחכה (ת״צ 1-2-20)", st: "wait"}), D = compile({...e0, id: "w", t: "אחר", cond: "פסק דין של בית המשפט (ת״צ 3-4-20)"});
    ok("one settlement in two entries is one card", stlUnique([A, B, C, D]).length === 3); ok("two tracks of one case count once", stlCount([A, C, D]) === 2);
    ok("states", [A, C, D].map(stlState).join() === "אושר,ממתין לאישור בית המשפט,פסק דין", [A, C, D].map(stlState).join()); ok("years of both entries", stlCars(A, [A, B]) === "שנתונים: 2015 עד 2018.", stlCars(A, [A, B]));
    ok("an end date that is certain", stlUntil({...A, until: "2027-04-19"}) === "19.4.2027"); ok("an estimate is not a date", !stlUntil({...A, until: "2027-04-19", est: true}) && !stlUntil({...A, until: "2027-12-31"}) && !stlUntil({...A, until: "2027-04-26", b: "עד 26.4.2027 או עד 6 שנים, המאוחר מביניהם"}));
    // the list as it is now: every card has a line, on its own page and on the page of every maker it speaks of, and no reader gets a code
    ok("the app reads every entry", items.every(Boolean));
    for (const s of items.filter(Boolean)) {
      let l; try { l = stlCars(s, items); } catch (e) { l = ""; ok(`${s.id} does not stop the build`, false, e.message); continue; }
      const w = wrongLine(l); ok(`the line of ${s.id}`, !w, `${w} | ${l}`);
      for (const b of brandsOf(s)) { const lb = stlCars(s, items, b), wb = wrongLine(lb); ok(`the line of ${s.id} for ${b}`, !wb, `${wb} | ${lb}`); }
      const mk = stlMakers(s); ok(`the maker of ${s.id}`, mk.length && mk.every(m => m && !/[\\^$|()?*+[\]]/.test(m)), mk.join());
      for (const r of ofMaker(s.mk)) { const y = stlYearsFor(s, r.md, items); if (y !== (toldAt(s, 2) || {})[r.md] && !/^(\d{4}( עד \d{4})?(, \d{4}( עד \d{4})?)*)?$/.test(y)) { ok(`the years of ${s.id} for ${r.name}`, false, y); break; } }
    }
    ok("a card of type codes alone is told to a person", stlNotes([compile({...e0, mk: "דאציה|דאצ.יה", md: "7SDKJK", y: [2016, 2020]})]).length === 1); ok("a card with a name is not", !stlNotes([compile({...e0, md: "GOLF", y: [2016, 2020]})]).length);
    for (const t of stlNotes(items.filter(Boolean))) console.log("note", t);
    console.log(bad ? `${bad} of ${n} failed` : `stl-words selftest ok: ${n} checks, ${items.length} entries`); process.exit(bad ? 1 : 0);
  }
  for (const s of stlUnique(items.filter(Boolean))) { console.log(`${s.id} [${stlMakers(s).join(", ")}] ${stlState(s)}${stlUntil(s) ? ` · עד ${stlUntil(s)}` : ""}${toldOf(s) ? " (by hand)" : ""} ${stlMark(s)}\n  ${stlCars(s, items)}`);
    const by = brandsOf(s); if (by.length > 1) for (const b of by) console.log(`    ${b}: ${stlCars(s, items, b)}`); }
  for (const t of stlNotes(items.filter(Boolean))) console.log("note", t);
}
