// Builds static model pages (model/<slug>/index.html), model/index.html and sitemap.xml from modelstats.json + models.json.
// Only data already in the repo is used; run: node .github/scripts/pages.mjs [count]
import fs from "node:fs";
import {siteFooter, siteHeader, HEADER_CSS, PLATE_CSS, plateForm} from "./site-footer.mjs";
import {themeCss, fontFaces} from "./brand.mjs";
import {carArt, appIcon} from "./app-art.mjs";
// the colours and the fonts come from brand.mjs (product), so every generated page has the app's; Barlow, the figures' face, comes with PLATE_CSS
const THEME = themeCss(), FACES = fontFaces({only: ["Google Sans 400", "Google Sans 500"]});
import {brandLabel, makeOf, BRAND_ALT} from "./brands.mjs";
import {buildLanding, brandPage} from "./landing.mjs";
import {stlState, stlUnique, stlYearsFor} from "./stl-words.mjs";
import {recallBuilder} from "./model-recalls.mjs";
import {REC_RULE, recRate, STL_WHO, PAST_CAR, offLate, whole, dmy} from "./page-words.mjs";
import {factsHash} from "./model-answers.mjs";
import {loadNames} from "./value-table.mjs";
import {FIRST, homeOf, follows, OLDER, NOISE, normModel, offRate} from "./model-versions.mjs";
import {datesBefore, datesAfter} from "./page-dates.mjs";
import {fewPrices} from "./price-guard.mjs";
const DATES = datesBefore();   // before the first page is written
// how many pages on disk have the recall section before the first one is written: the run ends red when more than a tenth of them lose it (CEO audit 24.12.2026)
const RECALL_H2 = "<h2>ריקולים שפורסמו ל", recallBefore = (() => { try { return fs.readdirSync("model").filter(d => { try { return fs.readFileSync(`model/${d}/index.html`, "utf8").includes(RECALL_H2); } catch { return false; } }).length; } catch { return 0; } })();
const N = Number(process.argv[2]) || 200, SITE = "https://luchit.app/";
const ms = JSON.parse(fs.readFileSync("modelstats.json", "utf8")), cat = JSON.parse(fs.readFileSync("models.json", "utf8"));
const COUNTRY = /\s+(יפן|בריטניה|אנגליה|צרפת|גרמניה|קוריאה|ד\. קוריאה|ספרד|צ'כיה|צכיה|טורקיה|סין|ארה"ב|ארהב|איטליה|תאילנד|הודו|מקסיקו|הונגריה|סלובקיה|פולין|רומניה|בלגיה|שבדיה|אוסטריה|פורטוגל|דרום אפריקה|ברזיל|קנדה|הולנד|סלובניה|רוסיה|מרוקו|אינדונזיה|מלזיה|טייוואן|ישראל|אפרי)\.?$/;
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const fmt = n => Math.round(n).toLocaleString("he-IL");
// maker names in the data are cut at 14 letters and carry the production country; keep the first word(s) before any country fragment
const CFRAG = /^(גרמנ|ד\.|קוריא|תאילנ|פורט|ארגנ|מקסי|ספרד|ארה|סלוב|צ'כ|צכ|טורק|יפן|סין|הודו|אנגל|בריט|צרפת|איטל|הונג|פולי|רומנ|בלג|שבד|אוסטר|ברזיל|קנדה|הולנד|רוסי|מרוק|אינדונ|מלזי|טייוו|ישראל|אפרי|דרום)/;
const cleanMake = n => { const t = n.replace(/-/g, " ").split(/\s+/); return [t[0], ...t.slice(1).filter(x => !CFRAG.test(x))].join(" "); };
// the register cuts the maker at 14 letters, so a country can end mid-word ("יונדאי ד. קורי"): the same cut the app makes (COUNTRY_CUT in index.html)
const COUNTRY_CUT = /\s+(ארהב"|תורכיה|ד\.? ?(קור|אפ)\S*)$/;
// the register writes these two makers in two ways, and the app joins them (MAKE_FIX in index.html): the Audis made in Mexico and the Dacias made in
// Morocco were left out of their brand and of their models until 24.12.2026
const sameMaker = s => ({"אודי": "אאודי", "דאציה": "דאצ'יה"})[s] || s;
export const makerName = n => sameMaker(cleanMake(String(n).replace(COUNTRY, "").replace(COUNTRY, "").replace(COUNTRY_CUT, "").trim()));
for (const [raw, want] of [["יונדאי ד. קורי", "יונדאי"], ["קיה ד. קוריאה", "קיה"], ["סאנגיונג ד.קור", "סאנגיונג"], ["מרצדס בנץ ארהב\"", "מרצדס בנץ"], ["טויוטה יפן", "טויוטה"], ["אודי מקסיקו", "אאודי"], ["דאציה מרוקו", "דאצ'יה"], ["פולקסווגן פורט", "פולקסווגן"]])
  if (makerName(raw) !== want) throw new Error(`makerName("${raw}") = "${makerName(raw)}", expected "${want}"`);
// the first word of a maker's name: the lists write "פולקסווגן-ספרד" and "פולקסווגן ספרד"
const first = s => sameMaker(String(s).split(/[\s-]/)[0]);
const hebKey = m => m.replace(/\s+/g, "");
const HEB = {"COROLLA": "קורולה", "PICANTO": "פיקנטו", "MAZDA 3": "מאזדה 3", "MAZDA 2": "מאזדה 2", "MAZDA 6": "מאזדה 6", "SPORTAGE": "ספורטאז׳", "OCTAVIA": "אוקטביה", "OUTLANDER": "אאוטלנדר", "TUCSON": "טוסון", "IBIZA": "איביזה", "FOCUS": "פוקוס", "QASHQAI": "קשקאי", "CIVIC": "סיוויק", "YARIS": "יאריס", "ATTO 3": "אטו 3", "SWIFT": "סוויפט", "MICRA": "מיקרה", "BERLINGO": "ברלינגו", "STONIC": "סטוניק", "GOLF": "גולף", "ARONA": "ארונה", "FABIA": "פביה", "NIRO": "נירו", "FORESTER": "פורסטר", "RIO": "ריו", "HILUX": "היילקס", "VITARA": "ויטרה", "KODIAQ": "קודיאק", "ACCENT": "אקסנט", "FORTE": "פורטה", "SELTOS": "סלטוס", "MEGANE": "מגאן", "MODEL 3": "מודל 3", "MODEL Y": "מודל Y", "CEED": "סיד", "JUKE": "ג׳וק", "X-TRAIL": "אקס-טרייל", "CLIO": "קליאו", "POLO": "פולו", "LANCER": "לנסר", "JAZZ": "ג׳אז", "ELANTRA": "אלנטרה", "SANTA FE": "סנטה פה", "KONA": "קונה", "LEON": "לאון", "ATECA": "אטקה", "SUPERB": "סופרב", "KAROQ": "קארוק", "KAMIQ": "קאמיק", "SORENTO": "סורנטו", "CORSA": "קורסה", "DUSTER": "דאסטר", "SENTRA": "סנטרה", "LAND CRUISER": "לנד קרוזר", "SPACE STAR": "ספייס סטאר", "ATTRAGE": "אטראז׳", "IONIQ": "איוניק", "SPARK": "ספארק", "TRAX": "טראקס", "PRIUS": "פריוס", "IGNIS": "איגניס", "GETZ": "גטס", "SONATA": "סונטה", "ECLIPSE CROSS": "אקליפס קרוס", "S-CROSS": "אס-קרוס", "COROLLA CROSS": "קורולה קרוס", "YARIS CROSS": "יאריס קרוס"};
const HEBN = Object.fromEntries(Object.entries(HEB).map(([k, v]) => [hebKey(normModel(k)), v]));
// class-action settlements live in settlements.json, compiled by the app's own stlCompile (index.html); pages list the ones that may apply to the model
const num = x => { const n = parseFloat(x); return isNaN(n) ? 0 : n; };
const normS = t => String(t || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
const stlCompile = new Function("num", fs.readFileSync("index.html", "utf8").match(/\/\* stl-compile \*\/([\s\S]*?)\/\* \/stl-compile \*\//)[1] + "\nreturn stlCompile;")(num);
const STL = JSON.parse(fs.readFileSync("settlements.json", "utf8")), SETTLEMENTS = STL.items.map(stlCompile).filter(Boolean);
const STL_CHECKED = /^\d{4}-\d\d-\d\d$/.test(STL.checked || STL.updated || "") ? (STL.checked || STL.updated).split("-").reverse().map((x, i) => i < 2 ? String(+x) : x).join(".") : "";   // the last day the list was checked against the importers' notices
const VARIANTS = [{}, {tzeva_rechev: "לבן"}, {sug_delek_nm: "בנזין", nefach_manoa: 1500}, {sug_delek_nm: "דיזל", nefach_manoa: 2000}, {sug_delek_nm: "היברידי", ramat_gimur: "HYBRID", nefach_manoa: 1500}, {sug_delek_nm: "חשמל"}];
// the rows of the ministry's catalogue (CAT_DIR, catalog-data, folder c) that are this model, under every name the page counts: x("mehir") is a column of the row
const CAT_C = (process.env.CAT_DIR || "cat-data") + "/c", readC = f => { try { return JSON.parse(fs.readFileSync(`${CAT_C}/${f}.json`, "utf8")); } catch { return null; } }, idxMemo = new Map();
const typesOf = m => m.types || (m.types = [...m.cds].flatMap(cd => {
  if (!idxMemo.has(cd)) idxMemo.set(cd, readC(cd)); const i = idxMemo.get(cd); if (!i) return [];
  const at = Object.fromEntries(i.cols.map((c, k) => [c, k]));
  return Object.entries(i.models).filter(([name]) => m.raws.has(name.trim().toUpperCase())).flatMap(([name, [file]]) => (readC(`${cd}/${file}`) || {rows: []}).rows.map(r => ({name, cd, maker: i.n, x: k => r[at[k]]})));
}));
// the model's cars as the register has them, one of each kind (year, engine, fuel, trim, body)
const carsOf = m => { if (m.cars) return m.cars; const out = new Map();
  for (const {name, cd, maker, x} of typesOf(m)) {
    if (!(x("mispar_rechavim_pailim") > 0)) continue;
    const w = {kinuy_mishari: name, degem_nm: x("degem_nm"), technologiat_hanaa_nm: x("technologiat_hanaa_nm"), delek_nm: x("delek_nm"), merkav: x("merkav"), ramat_gimur: x("ramat_gimur"), nefah_manoa: x("nefah_manoa"), shnat_yitzur: x("shnat_yitzur")};
    const v = {kinuy_mishari: name, degem_nm: w.degem_nm, ramat_gimur: w.ramat_gimur, sug_delek_nm: w.delek_nm, nefach_manoa: w.nefah_manoa, tozeret_nm: maker, shnat_yitzur: w.shnat_yitzur, tzeva_rechev: "לבן"};
    out.set(cd + "|" + Object.values(w).join("|"), {cd, v, w});
  }
  return m.cars = [...out.values()]; };
// a list price that hardly anybody paid does not open the page's "from". The model list asks that name by name (fewPrices in price-guard.mjs), and a version's name can
// hold one car: a Q5 Sportback of a small importer made the Q5 "from 399,000" until 1/2027, and everybody else's start at 428,800. Here the same question is asked over
// all the names of the page. (year, price in thousands) => true: nobody else's price, and next to no buyers. A price the catalogue does not hold stays
const hardlyPaid = m => {
  const rows = typesOf(m).filter(t => t.x("mehir") > 0).map(t => ({brand: m.label, name: m.model, imp: t.x("shem_yevuan"), fuel: "all", y: t.x("shnat_yitzur"), price: t.x("mehir"), act: t.x("mispar_rechavim_pailim") || 0})), few = fewPrices(rows, new Map(), true);
  return (y, k) => { const here = rows.filter(r => r.y === y && Math.abs(r.price - k * 1000) < 100); return here.length > 0 && here.every(r => few.has(r)); };
};
const stlFor = (make, model, years, cars = []) => {
  if (cars.length) return stlUnique(SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < new Date()) && cars.some(({v, w}) => { const y = Number(v.shnat_yitzur), x = {mk: normS(v.tozeret_nm), md: normS(v.kinuy_mishari)};
    try { return s.mk.test(x.mk) && (s.md ? s.md.test(x.md) : s.y || s.m) && (!s.y || y >= s.y[0] && y <= s.y[1]) && (!s.ok || s.ok(v, y, x, w)); } catch { return false; } })));
  const x = {mk: normS(make), md: normS(model)}, now = new Date();
  return stlUnique(SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < now) && s.mk.test(x.mk) && (s.md ? s.md.test(x.md) : s.y || s.m) && years.some(y => (!s.y || y >= s.y[0] && y <= s.y[1]) && (!s.ok || VARIANTS.some(v => { try { return s.ok(v, y, x); } catch { return false; } })))));
};
const slugBase = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model";
// a merged model keeps the URL Google already indexed (.github/model-slug-keep.json), not the bigger code's
const KEEP = JSON.parse(fs.readFileSync(".github/model-slug-keep.json", "utf8"));
// the registry writes some models with the Latin make in front ("TOYOTA CITY"); withBrand drops it from the display name
const LATIN_BRAND = {"טויוטה": "TOYOTA", "מזדה": "MAZDA"};
// when the registry lists one model both with and without that prefix ("MAZDA CX-5" and "CX-5"), the two are one page:
// it takes the bare name, unless model-slug-keep.json lists the prefixed slug base ("mazda-cx3"), so the indexed URL stays
// a page is made for names of 500+ cars; the rarer spellings join it below
const twinKeys = new Set(Object.entries(ms.m).filter(([, v]) => v.total >= 500).map(([key, v]) => makerName(v.name) + "|" + normModel(key.split("|")[1])));
// the maker and the model whose page counts a name: a typing slip, an engine, a trim or a body in the name are the model itself (model-versions.mjs)
const foldModel = (make, model) => { const label = brandLabel(make), home = homeOf(label, model); if (home) return [home[0] === label ? make : home[0], home[1]];
  const lat = LATIN_BRAND[label]; if (!lat) return [make, model];
  const bare = model.startsWith(lat + " ") ? model.slice(lat.length + 1) : model, pre = lat + " " + bare;
  if (!twinKeys.has(make + "|" + bare) || !twinKeys.has(make + "|" + pre)) return [make, model];
  return [make, KEEP[slugBase(pre)] ? pre : bare]; };
// the pages count from model year FIRST on (model-versions.mjs says why). The recalls of the older cars stay on the page (the airbags of the Grand Vitara of 1998)
const g = new Map(), base = loadNames().base;
for (const [key, v] of Object.entries(ms.m)) {
  const [cd, raw] = key.split("|"), own = normModel(raw), [make, model] = foldModel(makerName(v.name), own);
  const k = make + "|" + model, e = g.get(k) || {make, model, cd, big: 0, total: 0, y: {}, cds: new Set(), raws: new Set(), names: new Set(), bases: new Set()};
  e.cds.add(cd); e.raws.add(raw); e.names.add(own); e.bases.add(slugBase(own));   // names: the registry's own spellings, for the catalog and deliveries
  if (v.total > e.big) { e.big = v.total; e.cd = cd; e.reg = v.name; e.disp = raw.toUpperCase().replace(/\s+/g, " ").split(" ").filter(x => !NOISE.has(x)).join(" ") || raw; }
  e.total += v.total; (e.fams ||= new Set()).add(base(raw) + (/\bPHEV\b/i.test(raw) ? "|PHEV" : ""));   // the app's own name for the model; a plug-in keeps its own page
  for (const [yr, a] of Object.entries(v.y)) {
    e.since = Math.min(e.since || yr, yr); if (Number(yr) < FIRST) continue;   // since: its first model year of all, for the recalls
    const t = e.y[yr] || (e.y[yr] = {act: 0, off: 0, kmw: 0, kmn: 0, ow: 0, own: 0, rc: 0, rcn: 0});
    t.act += a[0]; t.off += a[1];
    if (a[2]) { t.kmw += a[2] * a[0]; t.kmn += a[0]; }
    if (a[3]) { t.ow += a[3] * a[0]; t.own += a[0]; }
    // a[4]: active cars with an open (unfixed) recall per 1,000 active cars, from the per-car recall list; only years with 100+ active cars (data 21.11)
    if (a[0] >= 100) { t.rcn += a[0]; if (a[4]) t.rc += a[4] * a[0] / 1000; }
  }
  g.set(k, e);
}
// a model that slips just below the top N keeps its page, so a URL Google already has does not turn into a 404;
// .github/model-pages-keep.json "restore" brings back pages dropped before this rule
const slugFor = m => (m.model.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model") + "-" + m.cd;
const prevSlugs = new Set(); try { for (const s of Object.values(JSON.parse(fs.readFileSync("model/slugs.json", "utf8")))) prevSlugs.add(s); } catch {}
try { for (const s of JSON.parse(fs.readFileSync(".github/model-pages-keep.json", "utf8")).restore || []) prevSlugs.add(s); } catch {}
const ranked = [...g.values()].sort((a, b) => b.total - a.total);
const models = [...ranked.slice(0, N), ...ranked.slice(N, Math.round(N * 1.5)).filter(m => prevSlugs.has(slugFor(m)))];
// the model's other spellings, too rare for a page of their own (AUDI A3, NEW YETI, CLIO III), are counted on its page
{ const homes = new Map(); for (const m of models.slice().sort((a, b) => a.total - b.total)) for (const f of m.fams) homes.set(first(m.make) + "|" + f, m);
  for (const [k, e] of g) {
    if (models.includes(e) || Object.values(OLDER).includes(k)) continue;
    const m = [...e.fams].map(f => homes.get(first(e.make) + "|" + f)).find(Boolean); if (!m) continue;
    for (const x of ["cds", "raws", "names"]) for (const v of e[x]) m[x].add(v);
    m.total += e.total; m.since = Math.min(m.since || e.since, e.since); for (const [yr, t] of Object.entries(e.y)) { const o = m.y[yr] || (m.y[yr] = {act: 0, off: 0, kmw: 0, kmn: 0, ow: 0, own: 0, rc: 0, rcn: 0}); for (const x in o) o[x] += t[x]; }
    g.delete(k);
  } }
for (const m of models) { m.label = brandLabel(m.make); m.brand = makeOf(makerName(m.reg) === m.make ? m.reg : m.make); }   // brand: whose brand page the model is on (a Baleno made by Maruti Suzuki is on Suzuki's; a Jeep filed under Chrysler is Jeep's)
for (const m of models) { const base = m.model.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model", cd = KEEP[base]; if (cd && m.cds.has(cd)) m.cd = cd; }
const brandPath = l => brandPage(l, models.filter(o => o.label === l).length);   // brand pages from landing.mjs
const withBrand = m => { const d = String(m.disp), D = d.toUpperCase(), L = String(m.label).toUpperCase(), lat = LATIN_BRAND[m.label];
  if (D.startsWith(L + " ") || new RegExp("^" + L.replace(/[^A-Z0-9]/g, "") + "\\d").test(D) && /^[A-Z0-9]+$/.test(L)) return d;   // no "BYD BYD ATTO 2", "MG MG3", "JAECOO JAECOO7"
  return lat && D.startsWith(lat + " ") ? `${m.label} ${d.slice(lat.length + 1)}` : `${m.label} ${d}`; };   // "מזדה CX-30", not "מזדה MAZDA CX-30"   // no "BYD BYD ATTO 2"   // display name; m.make stays the registry spelling for matching
// typical km comes from the yearly test, and a new private car has its first test only three years after it goes on the road. In the years after that a
// cohort's readings are of the few cars tested early (leasing, hire, driving schools), so a page shows km up to the model year that is past its first test
const KM_MAX = (() => { const d = new Date(`${String(ms.updated || new Date().toISOString()).slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 42); return d.getUTCFullYear(); })();
// national yardsticks per vintage from every model (not only the pages built): off-road share, typical km, ownership records
const NAT = {};
for (const e of g.values()) for (const [yr, t] of Object.entries(e.y)) {
  const n = NAT[yr] || (NAT[yr] = {act: 0, off: 0, kmw: 0, kmn: 0, ow: 0, own: 0});
  n.act += t.act; n.off += t.off; n.kmw += t.kmw; n.kmn += t.kmn; n.ow += t.ow; n.own += t.own;
}
// new-car deliveries by model (market.json); matched by first word of the maker + normalised model
// "=maker|model" of the page that counts a name of the sales and price lists. A version sold for a few months is not in modelstats.json yet (Q3 SB 35), and its sales and price are the model's
const homeMemo = new Map(), homeKey = (mk, own) => { const k = mk + "|" + own; if (!homeMemo.has(k)) { const h = homeOf(brandLabel(makerName(mk)), own); homeMemo.set(k, h ? "=" + h.join("|") : ""); } return homeMemo.get(k); }, keyOf = m => "=" + m.label + "|" + m.model;
const MK = JSON.parse(fs.readFileSync("market.json", "utf8"));
const mkKeys = Object.keys(MK.months).sort(), lastKey = mkKeys[mkKeys.length - 1];
const ymAdd = (k, d) => { let y = Number(k.slice(0, 4)), m = Number(k.slice(4)) + d; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1; return String(y) + String(m).padStart(2, "0"); };
const sumRange = (obj, from, to) => Object.entries(obj).filter(([k]) => k >= from && k <= to).reduce((a, [, v]) => a + v, 0);
const deliv = new Map();   // maker|model -> [the last 12 closed months, the 12 before]
// a market.json from before d12 (its list of 150 names) still gives what it knew
const d12All = MK.d12 || Object.fromEntries(Object.entries(MK.models || {}).map(([k, v]) => [k, lastKey ? [sumRange(v, ymAdd(lastKey, -11), lastKey), sumRange(v, ymAdd(lastKey, -23), ymAdd(lastKey, -12))] : [0, 0]]));
for (const [k, [a, b]] of Object.entries(d12All)) {
  const [mk, ...md] = k.split("|"), own = normModel(md.join("|")), key = homeKey(mk, own) || first(mk) + "|" + own, t = deliv.get(key) || [0, 0];
  deliv.set(key, [t[0] + a, t[1] + b]);   // body-style and drive variants fold into one model
}
const MKLAST = lastKey || "";
// "x% fewer / more than the average for the same vintages"
const relText = (r, unit) => { if (r === null) return ""; const d = Math.round((r - 1) * 100); return Math.abs(d) < 5 ? `בקירוב כמו הממוצע ${unit}` : `${Math.abs(d)}% ${d < 0 ? "פחות" : "יותר"} מהממוצע ${unit}`; };
const weighted = (rows, f, nat) => { let a = 0, b = 0; for (const r of rows) { const v = f(r), n = nat(NAT[r.yr]); if (v && n) { a += r.act * v; b += r.act * n; } } return b ? a / b : null; };
const slugOf = m => (m.model.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model") + "-" + m.cd;
const css = `${THEME}${FACES}
body{margin:0;background:var(--bg);color:var(--fg);font:400 1rem/1.6 var(--f-body);direction:rtl;overflow-wrap:break-word}main{max-width:1080px;box-sizing:border-box;margin:0 auto;padding:24px 22px 56px}main>*{max-width:708px;box-sizing:border-box}.stg>p.muted:first-child a{padding:10px 0}
h1{margin:0 0 8px;font-size:1.75rem;font-weight:500;line-height:1.25;text-wrap:balance}h2{margin:34px 0 10px;font-size:1.375rem;font-weight:500;line-height:1.3;text-wrap:balance}h3{margin:20px 0 4px;font-size:1.125rem;font-weight:500;line-height:1.35}b,strong{font-weight:500}p{margin:0 0 14px}
a{color:var(--fg);text-decoration-thickness:1px;text-underline-offset:3px}a:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:4px}.muted{color:var(--muted);font-size:.875rem}
.card{margin:0 0 12px;padding:16px 18px;border-radius:16px;background:var(--soft)}.card>:last-child{margin-bottom:0!important}
.cta{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:48px;padding:6px 24px;border-radius:999px;background:var(--accent);color:var(--accent-fg);font-weight:500;text-align:center;text-decoration:none}.card .cta{background:var(--bg);color:var(--fg)}.cta:focus-visible{border-radius:999px}
.wrap{overflow-x:auto;margin:0 0 8px}table{width:100%;border-collapse:collapse;font-size:.875rem;line-height:1.4}th,td{padding:9px 8px;border-bottom:1px solid var(--line);text-align:right}th{color:var(--muted);font-size:.8125rem;font-weight:400;vertical-align:bottom}:is(th,td):first-child{padding-inline-start:0}td.n,th.n{font-variant-numeric:tabular-nums}
ul.g{list-style:none;margin:0 0 16px;padding:0}ul.g>li{position:relative;margin:0 0 9px;padding-inline-start:20px}ul.g>li::before{content:"";position:absolute;right:2px;top:.6em;width:7px;height:7px;border-radius:50%;background:var(--k)}ol.g{margin:0 0 16px;padding-inline-start:22px}ol.g li{margin:0 0 9px}
p.lk{display:flex;flex-wrap:wrap;gap:8px}p.lk a{display:inline-flex;align-items:center;box-sizing:border-box;min-height:44px;padding:5px 16px;border-radius:999px;background:var(--soft);font-size:.875rem;line-height:1.3;text-decoration:none}:is(p.lk,ul.l) a:hover{text-decoration:underline}
svg.i{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.bart .bd{stroke:var(--car-e,rgba(0,0,0,.2))}${HEADER_CSS}${PLATE_CSS}
@media (min-width:1000px){main.side{display:grid;grid-template-columns:minmax(0,1fr) 324px;column-gap:48px}main.side>*{grid-column:1;min-width:0}main.side>.stg{grid-column:1/-1}main.side>h2{margin-top:20px}main.side>form.pcheck{--h:60px;grid-column:2;grid-row:2/span 400;align-self:start;position:sticky;top:20px;margin:14px 0 0;padding:20px;border-radius:20px;background:var(--soft)}main.side>form.pcheck :is(.pr,ul){flex-wrap:wrap}main.side>form.pcheck :is(.pl,button){flex:1 0 100%}}
p.gp{margin:0;padding:0 22px;font-size:.875rem;text-align:center}p.gp a{display:inline-flex;align-items:center;min-height:44px;color:var(--muted);text-decoration:none}main :is(h1,h2,h3),.hero :is(strong,em){overflow-wrap:anywhere}p.gp a:hover{text-decoration:underline}ul.l{columns:3 9rem;column-gap:28px;margin:0;padding:0;list-style:none}ul.l li{break-inside:avoid;display:flex;flex-wrap:wrap;align-items:baseline;gap:0 8px}ul.l :is(a,.muted){unicode-bidi:isolate}ul.l li>a{min-width:44px;padding:9px 0}.skip{position:absolute;inset-inline-start:8px;top:-90px;z-index:10;background:var(--fg);color:var(--bg);border-radius:999px;padding:11px 20px;font-weight:500;text-decoration:none}.skip:focus{top:8px}#main:focus{outline:none}`;
// design review 20.12.2026 (Dudu: «כל השבע לפי הסדר»): the page's main figures under the intro, and long year tables cut to 10 rows with a "show all" button
// (every row stays in the HTML). The figures stand on the band as on the app's car page: a blue line icon and the label, the figure in the plate's typeface.
export const MB_CSS = `ul.mkt{list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,7.5rem),1fr));gap:16px 18px;margin:14px 0 0;padding:0}ul.mkt li{display:flex;flex-direction:column;gap:1px;margin:0}ul.mkt span{display:flex;align-items:center;gap:7px;color:var(--muted);font-size:.875rem;line-height:1.3}ul.mkt svg{flex:none;width:20px;height:20px;color:var(--k)}ul.mkt b{font:500 1.75rem/1.2 var(--f-num)}ul.mkt small{color:var(--muted);font-size:.8125rem;line-height:1.3}tr.mx{display:none}table.all tr.mx{display:table-row}button.more{display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;min-height:48px;margin:12px 0 0;padding:6px 20px;border:0;border-radius:999px;background:var(--soft);color:var(--fg);font:500 1rem/1.3 var(--f-body);cursor:pointer}button.more+p,.wrap+p{margin-top:14px}
.yb{display:flex;align-items:flex-end;gap:2px;height:112px;margin:8px 0 34px}.yb i{position:relative;flex:1;min-width:0;border-radius:3px 3px 0 0;background:var(--k)}.yb .hi{background:var(--fg)}.yb small{position:absolute;top:calc(100% + 6px);right:50%;transform:translateX(50%);color:var(--muted);font:400 min(.8125rem,4.4vw)/1.3 var(--f-body)}.yb .hi small{color:var(--fg)}.yb i:first-child small{right:0;transform:none}.yb i:last-child small{right:auto;left:0;transform:none}
.tp{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr));gap:4px 24px}.tp a{display:flex;align-items:center;gap:14px;min-height:60px;line-height:1.35;text-decoration:none}.tp a:hover{text-decoration:underline}.tp .tic{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:14px;background:var(--stage);color:var(--k)}.tp svg{width:24px;height:24px}.tp.ln{grid-template-columns:minmax(0,1fr);gap:14px}.tp.ln li{display:flex;align-items:center;gap:14px;line-height:1.5}.tp.ln a{display:inline;min-height:0;font-weight:500;text-decoration:underline;text-decoration-thickness:1px}
.br{display:block;height:8px;margin-top:6px;border-radius:4px;background:linear-gradient(var(--k),var(--k)) right/var(--w) 100% no-repeat var(--line)}`;
export const mbTiles = rows => `<ul class="mkt">${rows.filter(Boolean).map(([n, l, s, ic]) => `<li><span>${ic ? appIcon(ic) : ""}${l}</span><b>${n}</b>${s ? `<small>${s}</small>` : ""}</li>`).join("")}</ul>`;
// the active cars by model year as columns, the oldest on the right, as the months stand on the app's market screen; the table under it holds the figures
const yearBars = rows => {
  const lo = +rows[0].yr, all = Array.from({length: +rows[rows.length - 1].yr - lo + 1}, (_, i) => (rows.find(r => +r.yr === lo + i) || {act: 0}).act);
  const top = Math.max(...all), at = all.indexOf(top), last = all.length - 1;
  if (all.length < 6 || !top) return "";
  const named = new Set([at, ...(at > last * .14 ? [0] : []), ...(at < last * .86 ? [last] : [])]);   // the first, the last and the fullest year, unless two would touch
  return `<div class="yb" aria-hidden="true">${all.map((n, i) => `<i${i === at ? ' class="hi"' : ""} style="height:${n ? Math.max(1.5, n / top * 100).toFixed(1) : 0}%">${named.has(i) ? `<small>${lo + i}</small>` : ""}</i>`).join("")}</div>`;
};
// a row of links to pages of one kind, as the app's pills
export const pills = links => `<p class="lk">${links.join(" ")}</p>`;
// a share of the list's first row as a bar under its name
export const mbBar = (part, whole) => `<i class="br" style="--w:${Math.max(1, part / whole * 100).toFixed(1)}%" aria-hidden="true"></i>`;
// rows past the first 10 get class mx (hidden until the button is pressed); "noun" names what the button shows, e.g. "השנתונים"
export const mbMore = (tableHtml, n, noun) => n <= 10 ? tableHtml : (() => { let i = 0; return tableHtml.replace(/<tr>(?=<td)/g, m => ++i > 10 ? '<tr class="mx">' : m) + `<button type="button" class="more" onclick="this.previousElementSibling.querySelector('table').classList.add('all');this.remove()">הצגת כל ${n} ${noun}</button>`; })();
const PLAY = "https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&referrer=" + encodeURIComponent("utm_source=luchit.app&utm_medium=web&utm_campaign=model_page");   // tagged so Play Console shows web-to-store visits; head()'s camp swaps the campaign per page type (check_page, brand_page, guide_page, 404; magazine has its own PLAY)
// side: the plate form stands beside the text on a computer
const head = (title, desc, url, type = "website", camp, side = false) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}"><meta name="robots" content="max-image-preview:large"><meta property="og:type" content="${type}"><meta property="og:site_name" content="לוחית"><meta property="og:url" content="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${SITE}og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="לוחית, בדיקת רכב לפי מספר"><meta property="og:locale" content="he_IL"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${SITE}og.png"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#141413"><link rel="manifest" href="${SITE}manifest.json"><link rel="apple-touch-icon" href="${SITE}apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="לוחית"><meta name="apple-mobile-web-app-status-bar-style" content="default"><link rel="icon" href="${SITE}icon-512.png"><link rel="preload" href="${SITE}lib/fonts/google-sans-hebrew-400-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="${SITE}lib/fonts/google-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="${SITE}lib/fonts/barlow-figures-500-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="${SITE}lib/fonts/google-sans-hebrew-500-normal.woff2" as="font" type="font/woff2" crossorigin><style>${css}</style></head><body><a class="skip" href="#main">דילוג לתוכן הראשי</a>${siteHeader({base: SITE, style: false})}<p class="gp"><a href="${camp ? PLAY.replace("model_page", camp) : PLAY}" rel="noopener"><span>באפליקציה: התראות על ריקול וטסט · <bdi>Google Play</bdi></span></a></p><main id="main" tabindex="-1"${side ? ' class="side"' : ""}>`;
const foot = `<script src="/lib/cfb.js" defer></script></main>${siteFooter({base: SITE})}</body></html>`;
// slugs that were live before this run: a page that merges into another (one model under two maker codes) keeps its old URL as a redirect
let oldSlugs = []; try { oldSlugs = Object.values(JSON.parse(fs.readFileSync("model/slugs.json", "utf8"))); } catch {}
let movedMap = {}; try { movedMap = JSON.parse(fs.readFileSync("model/moved.json", "utf8")); } catch {}   // old slug -> live slug, kept across runs
fs.rmSync("model", {recursive: true, force: true}); fs.mkdirSync("model", {recursive: true});
const MOD = ms.updated ? String(ms.updated).slice(0, 10) : "", AS_OF = MOD ? `נכון ל-${dmy(MOD)}` : "", lastmod = {};   // AS_OF: the day the ministry's files were read
const urls = [SITE, SITE + "privacy.html", SITE + "accessibility/", SITE + "terms/", SITE + "about/", SITE + "business/", SITE + "model/"], slugMap = {};
if (MOD) lastmod[SITE + "model/"] = MOD;
const actOf = m => Object.values(m.y).reduce((t, r) => t + r.act, 0);
// models whose name begins with this page's name and are not in its figure (C4 CACTUS on the page of the C4), from 2% of its cars: people read the figure as all of
// them, so the page names what it leaves out, and an earlier car of the same name with its years
const apartOf = m => { const a = actOf(m); return [...g.values()].filter(e => e !== m && follows(m.label, e.model, m.model, brandLabel(e.make)) && actOf(e) >= 0.02 * a).sort((x, y) => actOf(y) - actOf(x)); };
const olderText = m => { const e = g.get(OLDER[m.make + "|" + m.model]), ys = e ? Object.keys(e.y).filter(y => e.y[y].act).sort() : []; if (!e || actOf(e) < 0.02 * actOf(m)) return "";
  return `הספירה לא כוללת ${fmt(actOf(e))} רכבים משנתוני ${ys[0]} עד ${ys[ys.length - 1]}: דגם אחר באותו שם. `; };
const apartText = m => { const L = apartOf(m).map(e => `<bdi>${esc(e.raws.size === 1 ? [...e.raws][0].toUpperCase() : e.disp)}</bdi> (${fmt(actOf(e))})`); if (!L.length) return olderText(m);
  return olderText(m) + `הספירה לא כוללת את ${L.length > 1 ? L.slice(0, -1).join(", ") + " ו-" + L[L.length - 1] : L[0]}, ${L.length > 1 ? "שרשומים במשרד התחבורה כדגמים נפרדים" : "שרשום במשרד התחבורה כדגם נפרד"}. `; };
const bodyMemo = new Map();
// the rows of the model list (models.json) that are this model. The list leaves PHEV out of a name and gives the plug-in's own price in r[6] ("h180|p169.9")
const plugIn = m => [...m.names].every(n => / PHEV$/.test(n)), catNames = m => new Set([...m.names].flatMap(n => [n, n.replace(/ PHEV$/, "")]));
const catRows = m => { const own = catNames(m), f = first(m.make); return cat.rows.filter(r => { const n = normModel(r[1]); return own.has(n) && first(r[0]) === f || homeKey(r[0], n) === keyOf(m); }); };
const priceOf = (m, r) => plugIn(m) ? Number((/(?:^|\|)h([\d.]+)/.exec(r[6] || "") || [])[1]) || 0 : r[4];
// the bodies of its cars: r[13] holds them with their cars ("סטיישן:900|הצ'בק:300"); without it r[5], the body of the newest years, stands for all of the row's cars
const bodiesOf = m => { const c = new Map(); for (const r of catRows(m)) for (const [b, n] of r[13] ? r[13].split("|").map(x => x.split(":")) : r[5] ? [[r[5], r[10] || 1]] : []) c.set(b, (c.get(b) || 0) + Number(n));
  const all = [...c.values()].reduce((a, n) => a + n, 0); return [...c].filter(([, n]) => n >= 0.05 * all).sort((a, b) => b[1] - a[1]).map(([b]) => b); };
const bodyOf = m => { if (!bodyMemo.has(m)) bodyMemo.set(m, bodiesOf(m)[0] || ""); return bodyMemo.get(m); };
// the model's drawing, of the generation that its most common model year is of (the year its page names)
const artOf = m => carArt(m.make.split(" ")[0], n => m.names.has(normModel(n)), Number(Object.entries(m.y).reduce((a, b) => b[1].act > a[1].act ? b : a)[0]));
// recalls published for each model (model-recalls.mjs, from the catalog-data branch the workflows put in CAT_DIR); brand model names for the matcher
const RB = await recallBuilder({brandOf: n => brandLabel(makerName(n)), fallbackMakers: cat.rows.map(r => ({n: r[0], m: [r[1]]}))});
console.log(RB.build ? "recall sections: matcher from " + RB.kind : `::warning::pages: the model pages are built without their recall section (${RB.why})`);
let recallPages = 0;
let magPosts = []; try { magPosts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")); } catch {}
// a short summary per model page, written by Claude from that page's own facts (model-answers.mjs); shown only while the facts it was
// written from are still the page's facts (hash), so a figure in it never drifts from the table. MODEL_FACTS=<file> writes the facts out.
let ANSWERS = {}; try { ANSWERS = JSON.parse(fs.readFileSync("model-answers.json", "utf8")); } catch {}
const factsOut = {}; let answerPages = 0;
for (const m of models) {
  const years = Object.keys(m.y).sort();
  const rows = years.map(yr => { const t = m.y[yr]; return {yr, act: t.act, off: t.off, km: t.kmn && Number(yr) <= KM_MAX ? Math.round(t.kmw / t.kmn / 100) * 100 : null, ow: t.own ? t.ow / t.own : null}; });
  const act = rows.reduce((s, r) => s + r.act, 0), off = rows.reduce((s, r) => s + r.off, 0);
  const cr = catRows(m), bodies = bodiesOf(m);
  const lo = rows[0].yr, hi = rows[rows.length - 1].yr, heb = HEBN[hebKey(m.model)], hebName = heb && (heb.startsWith("מאזדה") ? `מזדה ${heb.slice(6)}` : `${m.label} ${heb}`), name = hebName ? `${hebName} (${m.disp})` : withBrand(m);
  const yrs = lo === hi ? `בשנתון ${lo}` : `בשנתונים ${lo} עד ${hi}`;
  const kmRows = rows.filter(r => r.km), hasKm = kmRows.length > 0, hasOw = rows.some(r => r.ow);   // a page with no km figure at all has no km column, and the same for ownership records
  const url = `${SITE}model/${slugOf(m)}/`, title0 = hasKm ? `${name}: כמה רכבים על הכביש, ק״מ ושנתונים | לוחית` : `${name}: כמה רכבים על הכביש לפי שנתון | לוחית`;
  // a title past seo-check's 65-character warning gets the first shorter form that fits 60 (Google cuts near 60): a shorter tail, then the name without its Latin twin
  const short = hebName || withBrand(m), title = title0.length <= 65 ? title0 : [`${name}: רכבים${hasKm ? " וק״מ" : ""} לפי שנתון | לוחית`, `${short}: רכבים${hasKm ? " וק״מ" : ""} לפי שנתון | לוחית`, `${short} | לוחית`].find(t => t.length <= 60) || `${short} | לוחית`;
  const alt = BRAND_ALT[m.label] ? ` (${BRAND_ALT[m.label]})` : "";
  const desc = `${name}${alt} בישראל לפי נתוני משרד התחבורה: ${fmt(act)} רכבים פעילים ${yrs}, ${hasKm ? "ק״מ טיפוסי לפי שנתון" : "כמה מכל שנתון"} וכמה ירדו מהכביש. בדיקת רכב לפי מספר רישוי.`;
  const stl = stlFor(m.make, m.model, years.map(Number), carsOf(m));
  const offR = offRate(m.y, NAT), offRel = offR.rate, offPct = act + off ? off / (act + off) * 100 : 0;
  const kmRel = weighted(rows, r => r.km, n => n && n.kmn ? n.kmw / n.kmn : 0), owRel = weighted(rows, r => r.ow, n => n && n.own ? n.ow / n.own : 0);
  const rc = years.reduce((s, y) => s + m.y[y].rc, 0), rcn = years.reduce((s, y) => s + m.y[y].rcn, 0), rcPer = rcn ? rc / rcn * 1000 : 0;
  const [d12, p12] = [keyOf(m), ...[...m.names].map(n => first(m.make) + "|" + n)].map(k => deliv.get(k)).filter(Boolean).reduce((a, t) => [a[0] + t[0], a[1] + t[1]], [0, 0]);
  // the list price as [model year, thousands]: the lowest one of the newest year. A row of the list is a name with its lowest price and not a version, so the
  // page says "from" and counts nothing (until 1/2027 it said "one version in the catalogue" of a model that is sold in seven)
  const top = Math.max(0, ...rows.filter(r => r.act >= 100).map(r => Number(r.yr)));   // the newest year that was really sold here
  const few = hardlyPaid(m), listed = top >= 2023 && cr.filter(r => priceOf(m, r) > 0 && r[3] >= top - 1).map(r => [plugIn(m) ? r[3] : r[12] || r[3], priceOf(m, r)]).filter(([y, k]) => !few(y, k)).sort((a, b) => b[0] - a[0] || a[1] - b[1])[0];
  const kmRef = kmRows.filter(r => Number(r.yr) <= 2021).pop() || kmRows[0];
  const peakRow = rows.reduce((a, b) => b.act > a.act ? b : a);
  // against the 12 months before: only when those held 100 cars or more (a new model went "up 10544%"), and from three times on as "פי 4.2"
  const mkPct = Math.abs(Math.round((d12 / p12 - 1) * 100));
  const mkTxt = p12 < 100 ? "" : d12 / p12 >= 3 ? "פי " + (d12 / p12).toFixed(1).replace(/\.0$/, "") : mkPct < 3 ? "בלי שינוי משמעותי" : (d12 > p12 ? "עלייה" : "ירידה") + ` של ${mkPct}%`;
  const mkRel = mkTxt ? `, ${mkTxt} לעומת 12 החודשים שלפניהם` : "";
  const facts = [
    `<b>${fmt(act)}</b> רכבים פעילים ו-<b>${fmt(off)}</b> שירדו מהכביש סופית (${offPct.toFixed(1)}% מסך שניהם) ${yrs}. השנתון הנפוץ ביותר הוא ${peakRow.yr} עם ${fmt(peakRow.act)} רכבים.`,
    offRel === null ? "" : [`שיעור הירידה מהכביש הוא ${relText(offRel, "בשנתונים המקבילים")}.`, offLate(offR, r => relText(r, "")), "ההשוואה נעשית שנתון מול שנתון, ואינה מסבירה למה הרכבים ירדו מהכביש."].filter(Boolean).join(" "),
    kmRel === null ? "" : `הק״מ הטיפוסי בטסט האחרון הוא ${relText(kmRel, "של רכבים מאותם שנתונים")}.`,
    owRel === null ? "" : `מספר רשומות הבעלות לרכב הוא ${relText(owRel, "בשנתונים המקבילים")}.`,
    rcPer >= 0.5 ? recRate(rcPer.toFixed(0), "מהדגם") : "",
    d12 >= 50 ? `מכירות רכב חדש: ${fmt(d12)} רכבים ב-12 החודשים שעד ${MKLAST.slice(4)}/${MKLAST.slice(0, 4)}${mkRel}.` : "",
    listed ? `מחיר המחירון כחדש לפי משרד התחבורה: החל מ-<b>${fmt(listed[1] * 1000)}</b> ₪ בשנתון ${listed[0]}.` : ""
  ].filter(Boolean);
  const af = {name, years: yrs, active: fmt(act), off_road: fmt(off), off_road_share: offPct.toFixed(1) + "%", peak_year: peakRow.yr, peak_year_active: fmt(peakRow.act),
    body_types: bodies, by_year: rows.slice().reverse().map(r => ({year: r.yr, active: fmt(r.act), off_road: fmt(r.off), ...(r.km ? {typical_km: fmt(r.km)} : {})})),
    ...(offRel === null || offR.apart ? {} : {off_road_rate_vs_same_years: relText(offRel, "בשנתונים המקבילים")}), ...(kmRel === null ? {} : {km_vs_same_years: relText(kmRel, "של רכבים מאותם שנתונים")}),
    ...(owRel === null ? {} : {ownership_records_vs_same_years: relText(owRel, "בשנתונים המקבילים")}), ...(rcPer >= 0.5 ? {open_recall_cars_per_1000_active: rcPer.toFixed(0)} : {}),
    ...(d12 >= 50 ? {new_sales_12_months: fmt(d12), new_sales_until: `${MKLAST.slice(4)}/${MKLAST.slice(0, 4)}`, ...(mkTxt ? {new_sales_change: mkTxt} : {})} : {}),
    ...(listed ? {list_price_shekel: `החל מ-${fmt(listed[1] * 1000)}`, list_price_model_year: listed[0]} : {})};
  factsOut[slugOf(m)] = af;
  const ans = ANSWERS[slugOf(m)], answerHtml = ans && ans.text && ans.h === factsHash(af) ? `<p>${esc(ans.text)}</p><p class="muted">הסיכום נכתב בעזרת מודל שפה מהנתונים שבעמוד, ונבדק אוטומטית מולם.</p>` : "";
  if (answerHtml) answerPages++;
  const sibs = models.filter(o => o.make === m.make && o !== m).slice(0, 6);
  const bd = bodiesOf(m).find(b => models.some(o => o !== m && o.make !== m.make && bodyOf(o) === b)) || "", actM = actOf(m);   // its commonest body that another maker's model has too (the Ceed is the only one that is mostly an estate)
  const like = bd ? models.filter(o => o !== m && o.make !== m.make && bodyOf(o) === bd).sort((a, b) => Math.abs(Math.log(actOf(a) / actM)) - Math.abs(Math.log(actOf(b) / actM))).slice(0, 6) : [];
  const ments = magPosts.filter(p => (p.models || []).includes(slugOf(m)));
  const extra2 = (like.length ? `<h2>דגמים באותה קטגוריה (${esc(bd)})</h2>${pills(like.map(o => `<a href="${SITE}model/${slugOf(o)}/">${esc(withBrand(o))}</a>`))}` : "") + (ments.length ? `<h2>אזכורים במגזין</h2><p>${ments.map(p => `<a href="${SITE}magazine/${p.slug}/">${esc(p.title)}</a>`).join(" · ")}</p>` : "") + (magPosts.length ? `<div class="card"><b>המגזין החודשי של לוחית</b><p class="muted" style="margin:6px 0 12px">סיכום של שוק הרכב בישראל מנתוני משרד התחבורה, פעם בחודש. הכתבה האחרונה במגזין: <a href="${SITE}magazine/${magPosts[0].slug}/">${esc(magPosts[0].title)}</a></p><a class="cta" href="${SITE}magazine/#nl">לקבלת המגזין למייל</a></div>` : "");
  const faq = [
    [`כמה רכבים מדגם ${name} יש בישראל?`, `לפי מאגרי משרד התחבורה${AS_OF ? `, ${AS_OF},` : ""} כ-${fmt(act)} רכבים פעילים ${yrs}. השנתון הנפוץ ביותר הוא ${peakRow.yr}.`],
    kmRef ? [`מה הק״מ הטיפוסי של ${name}?`, `בשנתון ${kmRef.yr} הק״מ הטיפוסי בטסט האחרון הוא כ-${fmt(Math.round(kmRef.km / 1000) * 1000)}.`] : null,
    [`כמה רכבים מדגם ${name} ירדו מהכביש?`, `${fmt(off)} רכבים בוטלו סופית במשרד התחבורה, שהם ${offPct.toFixed(1)}% מסך הפעילים והמבוטלים ${yrs}${offRel === null || offR.apart ? "" : `, ${relText(offRel, "בשנתונים המקבילים")}`}.`]
  ].filter(Boolean);
  const recalls = RB.build ? RB.build({cds: [...m.cds], names: [...m.raws], lo: m.since, hi: Number(hi), make: m.reg || m.make, label: m.label, name, cars: carsOf(m)}) : "";
  if (recalls) recallPages++;
  const firstYear = Math.min(Number(m.since) || 9999, ...years.map(Number), ...carsOf(m).map(c => Number(c.v.shnat_yitzur) || 9999));   // of the page's cars, on the road or off it
  const stlHtml = stl.length ? `<h2>הסדרי פשרה שעשויים לחול על ${esc(name)}</h2><p class="muted">לפי הודעות היבואנים והעיתונות${STL_CHECKED ? `, נבדק לאחרונה ב-${STL_CHECKED}` : ""}. ${STL_WHO} בבדיקה לפי מספר רישוי רואים אילו הסדרים עשויים לחול על הרכב עצמו.</p>${stl.map(t => [t, stlYearsFor(t, normS(m.model), SETTLEMENTS, firstYear)]).map(([t, ys]) => `<div class="card"><b>${esc(t.t)}</b> <span class="muted">${stlState(t)}</span>${ys ? `<p style="margin:6px 0 0">שנתונים: ${ys}.</p>` : ""}<p style="margin:6px 0 0">${esc(t.b)}</p><p class="muted" style="margin:6px 0 0">${esc(t.cond)}</p></div>`).join("")}` : "";
  const extra = `<h2>${esc(name)} במספרים</h2><ul class="g">${facts.map(f => `<li>${f}</li>`).join("")}</ul>${recalls}${stlHtml}${sibs.length ? `<h2>עוד דגמים של ${esc(m.label)}</h2>${pills(sibs.map(o => `<a href="${SITE}model/${slugOf(o)}/">${esc(o.disp)}</a>`))}` : ""}<h2>שאלות נפוצות</h2>${faq.map(([q, a]) => `<div class="card"><b>${esc(q)}</b><p style="margin:6px 0 0">${esc(a.replace(/<[^>]+>/g, ""))}</p></div>`).join("")}\n`;
  const ld = {"@context": "https://schema.org", "@graph": [
    {"@type": "Dataset", name: `${name}: רכבים פעילים${hasKm ? ", ק״מ" : ""} וירידה מהכביש לפי שנתון`, description: desc, url, inLanguage: "he", isBasedOn: "https://data.gov.il/", temporalCoverage: `${lo}/${hi}`, ...(MOD ? {dateModified: MOD} : {}), creator: {"@type": "Organization", name: "לוחית", url: SITE}, distribution: [{"@type": "DataDownload", encodingFormat: "application/json", contentUrl: SITE + "modelstats.json"}], variableMeasured: ["רכבים פעילים", "רכבים שירדו מהכביש", ...(hasKm ? ["ק״מ טיפוסי בטסט האחרון"] : []), ...(hasOw ? ["רשומות בעלות לרכב"] : [])]},
    {"@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: "לוחית", item: SITE}, {"@type": "ListItem", position: 2, name: "כל הדגמים", item: SITE + "model/"}, ...(brandPath(m.label) ? [{"@type": "ListItem", position: 3, name: m.label, item: SITE + brandPath(m.label)}, {"@type": "ListItem", position: 4, name}] : [{"@type": "ListItem", position: 3, name}])]},
    {"@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))}]};
  const peak = rows.reduce((a, b) => b.act > a.act ? b : a);
  const rcM = recalls.match(/פרסם (\d+) ריקולים|פרסם ריקול אחד/), rcFirst = (recalls.match(/הראשון פורסם ב-(\d{4})/) || [])[1];
  const tiles = mbTiles([[fmt(act), "רכבים פעילים", yrs, "car"], [peak.yr, "השנתון הנפוץ", `${fmt(peak.act)} רכבים`, "cal"],
    rcM ? [rcM[1] || "1", "ריקולים שפורסמו", rcFirst ? `לדגם, מ-${rcFirst}` : "לדגם", "alert"] : null, [offPct.toFixed(1) + "%", "ירדו מהכביש סופית", "מסך הפעילים והמבוטלים", "tow"]]);
  const yearTable = mbMore(`<div class="wrap"><table><thead><tr><th>שנתון</th><th class="n">פעילים</th><th class="n">ירדו מהכביש</th>${hasKm ? `<th class="n">ק״מ טיפוסי</th>` : ""}${hasOw ? `<th class="n">רשומות בעלות לרכב</th>` : ""}</tr></thead><tbody>
${rows.slice().reverse().map(r => `<tr><td>${r.yr}</td><td class="n">${fmt(r.act)}</td><td class="n">${fmt(r.off)}</td>${hasKm ? `<td class="n">${r.km ? fmt(r.km) : "–"}</td>` : ""}${hasOw ? `<td class="n">${r.ow ? r.ow.toFixed(1) : "–"}</td>` : ""}</tr>`).join("\n")}
</tbody></table></div>`, rows.length, "השנתונים");
  // the ministry's test register and its ownership log hold private cars that went on the road from 2017 on, and no other: a model has cars without them when its pages
  // begin before 2017, or when a part of its cars are commercial (the catalogue's body says so)
  const vans = bodies.some(b => /קומבי|משלוח|ואן|משא|תא /.test(b)), mixed = Number(lo) < 2017 || vans;
  const from2017 = !(hasKm || hasOw) || !mixed ? "" : `${hasKm && hasOw ? "ק״מ ורשומות בעלות מתפרסמים" : hasKm ? "הק״מ מתפרסם" : "רשומות הבעלות מתפרסמות"} במאגרי משרד התחבורה רק לרכבים פרטיים שעלו לכביש מ-2017. `;
  const buy = !(hasKm || hasOw) ? `ריקול פתוח, תוקף טסט וסוג הבעלות, והשוו למחיר ביד שנייה. ק״מ ובעלים קודמים משרד התחבורה מפרסם רק ל${PAST_CAR}, ולכן מבקשים מהמוכר ספר טיפולים וחשבוניות עם ק״מ.`
    : mixed ? `ריקול פתוח ותוקף טסט, ול${PAST_CAR} גם ${hasKm ? "הק״מ בטסט האחרון ו" : ""}היסטוריית בעלויות. השוו גם למחיר ביד שנייה.`
    : `ריקול פתוח, תוקף טסט${hasKm ? ", הק״מ בטסט האחרון" : ""} והיסטוריית בעלויות, והשוו למחיר ביד שנייה.`;
  const body = `${head(title, desc, url, "website", undefined, true).replace("</style>", MB_CSS + "</style>")}<div class="stg"><p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}model/">כל הדגמים</a> › ${brandPath(m.label) ? `<a href="${SITE}${brandPath(m.label)}">${esc(m.label)}</a>` : esc(m.label)}</p><h1>${esc(name)}</h1>${artOf(m)}
<p>${AS_OF ? AS_OF + " " : ""}יש בישראל כ-${fmt(act)} רכבים פעילים מדגם ${esc(name)}${esc(alt)} ${yrs}, לפי מאגרי משרד התחבורה.${bodies.length ? ` סוגי מרכב בקטלוג: ${bodies.map(esc).join(", ")}.` : ""} השנתון הנפוץ ביותר הוא ${peak.yr} (${fmt(peak.act)} רכבים).</p>
${tiles}</div>
${answerHtml}${plateForm({label: `בדיקת ${short} לפי מספר רישוי`})}
<h2>רכבים פעילים${hasKm ? " וקילומטראז׳" : ""} לפי שנתון</h2>${yearBars(rows)}${yearTable}<p class="muted">${apartText(m)}נספרים רכבים פרטיים ומסחריים, בלי מוניות. ${hasKm ? "הק״מ הטיפוסי הוא הממוצע בטסט האחרון של רכבים מהשנתון, ומוצג רק כשיש מספיק נתונים. " : ""}${from2017}${hasKm && Number(hi) > KM_MAX ? "רכב פרטי חדש עובר טסט ראשון רק אחרי שלוש שנים, ולכן לשנתונים הצעירים לא מוצג ק״מ. " : ""}${hasOw ? "רשומות בעלות כוללות גם מעברים בין חברות ליסינג וסוחרים, ולכן אינן בהכרח מספר בעלים פרטיים." : ""}</p>
${extra}${extra2}<h2>לפני שקונים ${esc(name)}</h2><p>בדקו את הרכב הספציפי לפי מספר רישוי: ${buy}</p>
<p><a class="cta" href="${SITE}">בדיקת רכב בלוחית</a></p>${foot.replace("</body></html>", "" + `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` + "</body></html>")}`;
  fs.mkdirSync(`model/${slugOf(m)}`, {recursive: true}); fs.writeFileSync(`model/${slugOf(m)}/index.html`, whole(body));
  urls.push(url); if (MOD) lastmod[url] = MOD; m.slug = slugOf(m); m.act = act; m.short = short; slugMap[m.make + "|" + m.model] = m.slug;
}
// the list says "by active vehicles": order by m.act (active), not by m.total (active + off the road), within a maker and between makers
const by = new Map(); for (const m of [...models].sort((a, b) => b.act - a.act)) (by.get(m.label) || by.set(m.label, []).get(m.label)).push(m);
const byAct = a => a.reduce((t, m) => t + m.act, 0), top5 = [...models].sort((a, b) => b.act - a.act).slice(0, 5);
const idx = `${head("דגמי רכב בישראל לפי נתוני משרד התחבורה | לוחית", "רשימת הדגמים הנפוצים בישראל עם מספר הרכבים הפעילים, ק״מ ושנתונים, לפי מאגרי משרד התחבורה.", SITE + "model/").replace("</head>", `<script type="application/ld+json">${JSON.stringify({"@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: "לוחית", item: SITE}, {"@type": "ListItem", position: 2, name: "כל הדגמים"}]})}</script></head>`)}<div class="stg"><p class="muted"><a href="${SITE}">לוחית</a> › כל הדגמים</p><h1>הדגמים הנפוצים בישראל</h1>${artOf(models[0])}<p>הדגם הנפוץ ביותר בישראל הוא ${esc(top5[0].short)}, עם כ-${fmt(top5[0].act)} רכבים פעילים. אחריו: ${top5.slice(1, 4).map(m => `${esc(m.short)} (${fmt(m.act)})`).join(", ")} ו${/^[A-Za-z0-9]/.test(top5[4].short) ? "-" : ""}${esc(top5[4].short)} (${fmt(top5[4].act)}).</p><p class="muted">לפי מאגרי משרד התחבורה${AS_OF ? `, ${AS_OF}` : ""}. מסודר לפי יצרן, ובכל יצרן מהדגם הנפוץ ביותר.</p></div>
${[...by.entries()].sort((x, y) => byAct(y[1]) - byAct(x[1])).map(([mk, a]) => `<h2>${brandPath(mk) ? `<a href="${SITE}${brandPath(mk)}">${esc(mk)}</a>` : esc(mk)}</h2><ul class="l">${a.map(m => `<li><a href="${SITE}model/${m.slug}/">${esc(m.disp)}</a> <span class="muted">${fmt(m.act)}</span></li>`).join("")}</ul>`).join("\n")}${foot}`;
fs.writeFileSync("model/index.html", whole(idx));
fs.writeFileSync("model/slugs.json", JSON.stringify(slugMap));
const live = new Set(models.map(slugOf)), bySlug = new Map(models.map(m => [slugOf(m), m]));
for (const o of oldSlugs) {
  if (live.has(o) || movedMap[o]) continue;
  const cut = o.lastIndexOf("-"), base = o.slice(0, cut), cd = o.slice(cut + 1), to = models.find(m => slugOf(m) !== o && m.bases.has(base) && m.cds.has(cd));   // same name under another code, or the registry's other spelling (MAZDA CX-5 / CX-5)
  if (to) movedMap[o] = slugOf(to);   // a page that left the top list just goes; Google drops it on its own
}
for (const [o, t] of Object.entries(movedMap)) {
  const to = bySlug.get(t);
  if (!to || live.has(o)) { delete movedMap[o]; continue; }   // the target left the list, or the old address is a page again
  const u = `${SITE}model/${t}/`;
  fs.mkdirSync(`model/${o}`, {recursive: true});
  fs.writeFileSync(`model/${o}/index.html`, `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(withBrand(to))} | לוחית</title><meta name="robots" content="noindex"><link rel="canonical" href="${u}"><meta http-equiv="refresh" content="0; url=${u}"></head><body><p><a href="${u}">${esc(withBrand(to))}</a></p></body></html>`);
}
fs.writeFileSync("model/moved.json", JSON.stringify(movedMap));
if (Object.keys(movedMap).length) console.log(`merged pages kept as redirects: ${Object.keys(movedMap).length}`);

// guide: one evergreen buying guide. Its steps follow the app's "קנייה" tab, in more detail; every legal or official claim was checked
// against its source on 3.12.2026 (gov.il service pages, the recall rule in the traffic regulations, the used-car sale law, INFOCAR).
// Article image: the guide's own picture only (the site logo card is a fallback when the ledger is empty; Google asks for images relevant to the article, not logos).
// Images: only from guide/images-ledger.json (Canva AI illustrations, no real model, logo, person's face or plate), as in the magazine.
{
  const L = (u, t) => `<a href="${u}" rel="noopener">${esc(t)}</a>`;
  const I = (p, t) => `<a href="${SITE}${p}">${esc(t)}</a>`;
  const ul = items => `<ul class="g">${items.map(i => `<li>${i}</li>`).join("")}</ul>`;
  const UPDATED = "2026-12-27", UPDATED_HE = "27 בדצמבר 2026", PUBLISHED = "2026-10-10";   // one date on the page (audit 24.12.2026). The last full check of every claim against its source; 6.12 changed only the insurance-report line (only the owner orders it), 24.12 the ownership records (from 2017), the transfer fee and a company as the seller, 27.12 the disabled badge (an online form, after the difference in the fee is paid)
  let IMG = {};
  try { for (const x of JSON.parse(fs.readFileSync("guide/images-ledger.json", "utf8")).images || []) if (x && x.key && x.url) IMG[x.key] = x; } catch {}
  // a figure for one ledger image; the first one on the page loads at once, the rest when scrolled to
  const fig = (key, first = false) => { const x = IMG[key]; if (!x) return "";
    const p = x.url.replace(SITE, "/"), s = x.small ? x.small.replace(SITE, "/") : "";
    // a phone gets the 720 px copy, also with a dense screen: `sizes` alone gives it to a screen of x1.75 (the speed tests' phone) and the 1200 px file to every x2 to x3 phone
    return `<figure class="gimg">${s ? `<picture><source media="(max-width: 720px)" srcset="${s}">` : ""}<img src="${p}"${s ? ` srcset="${s} ${x.smallWidth}w, ${p} ${x.width}w" sizes="688px"` : ""} alt="${esc(x.alt)}" width="${x.width}" height="${x.height}"${first ? ` fetchpriority="high"` : ` loading="lazy"`} decoding="async">${s ? "</picture>" : ""}<figcaption>${esc(x.credit)}</figcaption></figure>`; };
  const steps = [
    ["home", "1. בבית, לפני שנפגשים", `<p>שלוש בדיקות שאפשר לעשות מהבית, עם מספר הרישוי בלבד, ודוח אחד שמבקשים מהמוכר:</p>${ul([
      `<b>מה רשום במשרד התחבורה:</b> בבדיקה לפי מספר רישוי ב${L(SITE, "לוחית")} רואים ${I("check/recall/", "ריקולים פתוחים")}, ${I("check/test/", "תוקף הטסט")} וסוג הבעלות. ל${PAST_CAR} רואים גם ${I("check/owners/", "היסטוריית בעלויות")} (כולל חברת השכרה או ליסינג), את הק״מ שנרשם בטסט האחרון ושינויים שנרשמו ברכב. לרכב ישן יותר, וגם לרכב מסחרי, שואלים על אלה את המוכר ומבקשים מסמכים. השוו לפרטים שבמודעה: דגם, שנתון, רמת גימור ומספר הידיים.`,
      `<b>משכון:</b> ${L("https://www.gov.il/he/service/pawn_perusal", "עיון במרשם המשכונות")} של רשות התאגידים, לפי מספר הרישוי ובתשלום סמלי. כשרשום משכון, הנושה (לרוב בנק או חברת מימון) צריך להסיר אותו לפני העסקה. כשהמוכר הוא חברה, מבקשים גם נסח חברה מרשם החברות: שעבודים של חברה נרשמים שם, ולא לפי מספר הרכב.`,
      `<b>עבר ביטוחי:</b> את דוח העבר הביטוחי של מרכז הסליקה של חברות הביטוח מזמין בעל הרכב, בתשלום, ולכן בקשו מהמוכר להזמין אותו ולשלוח לכם לפני הפגישה. הדוח מראה רק תביעות שדווחו לחברות הביטוח: נזק לרכב, אובדן גמור וגניבה. דוח נקי לא מוכיח שלא היו נזקים.`,
      `<b>גניבה:</b> ${L("https://www.gov.il/he/service/licence_plate_stolen_vehicle_identification", "בדיקת רכב שדווח כגנוב")} באתר המשטרה. התשובה מתייחסת רק לדיווחים שהגיעו למשטרה.`
    ])}<p>כדי לדעת אם המחיר סביר, השוו אותו למחירון ולמודעות של רכבים דומים, באותו שנתון ועם ק״מ דומה. ראו גם ${I("check/value/", "שווי רכב לפי מספר רישוי")}.</p>`, "home"],
    ["seller", "2. המוכר והמסמכים", ul([
      "ודאו שמי שמציג את הרכב הוא הבעלים החוקי: שמו ומספר תעודת הזהות שלו מופיעים ברישיון הרכב העדכני. אם הוא מיופה כוח, כדאי לדבר גם עם הבעלים.",
      "שעבוד של בנק או עיקול שנרשמו במשרד הרישוי מופיעים ברישיון הרכב, בשדה ההגבלות. בקשו לראות את הרישיון העדכני.",
      "בקשו את ספר הטיפולים או את החשבוניות מכל המוסכים שטיפלו ברכב.",
      "במכירה פרטית, מומלץ להיפגש בבית המוכר ובאור יום.",
      "בקנייה מסוחר, החוק מחייב חוזה בכתב, ועד החתימה הסוחר מוסר טופס גילוי עם הפגיעות שידועות לו ברכב, כמו נזק בטיחותי או אובדן להלכה (חוק מכירת רכב משומש). בקשו בכתב גם את תנאי האחריות.",
      "בעסקה פרטית, כתבו חוזה קצר: פרטי הצדדים והרכב, הק״מ, המחיר, מועד התשלום והצהרה של המוכר על תאונות וליקויים ידועים."
    ])],
    ["meeting", "3. בפגישה עם הרכב", ul([
      "בקשו שהמנוע יהיה קר כשאתם מגיעים: בהנעה קרה קל יותר לשמוע רעשים ולראות עשן.",
      "הניעו את הרכב, הפעילו מזגן ותנו לו לעבוד כמה דקות בזמן שאתם בודקים אותו מבחוץ.",
      "בדקו בלוח המחוונים שהמנוע מתחמם ושומר על טמפרטורה תקינה, ושנורות האזהרה כבות אחרי ההנעה.",
      "חפשו עשן לבן או אפור מהאגזוז, ונזילות מים או שמן תחת המנוע.",
      "מבחוץ: הבדלי גוון בצבע ומרווחים לא אחידים בין חלקי הפח עשויים להעיד על תיקון. ציינו אותם לפני הבדיקה במכון.",
      "בנסיעת מבחן בדקו את הבלמים, הגה שלא מושך לצד והחלפת הילוכים חלקה."
    ])],
    ["inspection", "4. בדיקה במכון", `<p>מומלץ לבדוק במכון מורשה אחרי שהסכמתם על מחיר עם המוכר, וליידע מראש שתיקונים שיתגלו יקוזזו מהמחיר. סכמו מראש מי משלם על הבדיקה אם יתגלו תקלות קריטיות במנוע, בגיר או בשלדה. בדיקה כזו עולה לרוב כמה מאות שקלים (הערכה). את מכוני הבדיקה המורשים באזורכם אפשר למצוא באפליקציה, ברשימת המוסכים המורשים של משרד התחבורה.</p><p>המכון בודק את המצב המכני. הוא לא מחליף את הבדיקות במאגרים ואת המסמכים משלבים 1 ו-2.</p>`, "inspection"],
    ["price", "5. מה לשקלל במחיר", ul([
      "<b>מצבר:</b> מחזיק לרוב כשלוש שנים. תאריך הייצור מוטבע עליו. בדקו את גילו ואם הוא עדיין באחריות.",
      "<b>צמיגים:</b> בדקו את עומק החריצים ואת הגיל. ארבע הספרות האחרונות בקוד DOT שעל דופן הצמיג הן שבוע ושנת הייצור, למשל 1624 הוא שבוע 16 של 2024. יצרני רכב רבים ממליצים להחליף צמיג בן יותר משש שנים, גם כשהחריצים עמוקים.",
      "<b>טסט קרוב:</b> חשבו אגרה, עלות טסט, הכנה ויום חופש.",
      "<b>טיפולים:</b> בקשו פירוט מהמוסך ובדקו שהתאריכים והק״מ הגיוניים מול המד. בררו מתי הטיפול הבא ומה עלותו.",
      "<b>ריקול פתוח:</b> היבואן מבצע את התיקון ללא עלות, אבל צריך לתאם תור לפני העסקה."
    ])],
    ["payment", "6. לפני התשלום", `<p>ייתכן שלא ניתן יהיה להעביר בעלות, ולכן הסדירו מראש:</p>${ul([
      "רישיון רכב בתוקף: טסט שעבר ואגרה שנתית ששולמה.",
      "ריקול פתוח שטופל. לפי משרד התחבורה, ריקול שלא בוצע תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות.",
      "הסרת שעבוד, משכון או עיקול, עם אישור בכתב מהגורם שרשם אותם.",
      `הסרת הרכב מתג חניה לנכה, כשהוא משויך לתג: המוכר משלם קודם את הפרש האגרה, ואז מסיר אותו ב${L("https://www.gov.il/he/pages/terms_conditions_use_disability_parking_badge?chapterIndex=5", "טופס מקוון של משרד התחבורה")}.`,
      "רישום היורשים, אם הבעלים נפטר."
    ])}<p><b>אל תעבירו תשלום לפני שפעלתם לפי השלבים, ושלמו רק במעמד העברת הבעלות.</b> העדיפו אמצעי תשלום מתועד, כמו העברה בנקאית, ושמרו את האסמכתה. החוק לצמצום השימוש במזומן מגביל גם תשלום במזומן על רכב.</p>`, "payment"],
    ["transfer", "7. העברת הבעלות ואחריה", `<p>את ${L("https://www.gov.il/he/service/ownership-vehicles-transfer", "העברת הבעלות")} עושים בסניף הדואר או באזור האישי ב-gov.il, ובמקרים מיוחדים במשרד הרישוי. האגרה היא 235 ₪ באזור האישי ו-257 ₪ בדואר (מ-1 באפריל 2026).</p>${ul(["<b>באזור האישי:</b> המוכר והקונה מחוברים בו בזמן. מהרגע שהמוכר הגיש את הבקשה יש 60 דקות עד תשלום האגרה, ואם הזמן עבר הבקשה מתבטלת.", "<b>רכב של כמה בעלים:</b> כל השותפים חותמים קודם על ייפוי כוח לשותף שמבצע את ההעברה.", "<b>אחרי תשלום האגרה אי אפשר להתחרט.</b> ביטול אפשרי רק כשהועבר בטעות רכב לא נכון, בבקשה תוך 24 שעות. לכן התשלום הוא הצעד האחרון."])}<p>עדכנו את הביטוח מיד, ורק אז התחילו לנהוג ברכב: ביטוח חובה על שמכם צריך להיות בתוקף כבר בנסיעה הראשונה. אפשר להשוות מחירי ביטוח חובה ב${L("https://car.cma.gov.il/", "אתר רשות שוק ההון")}.</p>`]
  ];
  const extra = [
    ["not-in-registry", "מה אי אפשר לדעת ממאגרי משרד התחבורה", "<p>שעבודים ומשכונות, תאונות, אובדן גמור, ירידת ערך מביטוח וגניבה לא מופיעים במאגרים הפתוחים. אותם בודקים במרשם המשכונות, בדוח העבר הביטוחי שהמוכר מזמין ובאתר המשטרה (שלב 1), ואת מצב הרכב במכון (שלב 4).</p><p>גם ריקול חדש לא מופיע לפי מספר הרכב. " + REC_RULE + " ריקול חדש יותר בודקים באתר היבואן.</p>"],
    ["warnings", "סימני אזהרה ומה לשאול", ul([
      "<b>ריקול פתוח:</b> האם הריקול תוקן? כדאי לבקש אישור תיקון מהיבואן. ריקול שלא תוקן תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות.",
      "<b>קילומטראז׳ גבוה ביחס לשנתון:</b> בדקו שהק״מ בטסט האחרון תואם לטסטים הקודמים ולחשבוניות הטיפול. ק״מ שירד בין טסטים הוא סימן אזהרה.",
      "<b>היה רכב השכרה:</b> רכבי השכרה עוברים בין נהגים רבים. קחו את זה בחשבון במחיר, ובקשו בדיקה יסודית במכון.",
      "<b>מחיר נמוך בהרבה מרכבים דומים, או בקשה למקדמה לפני שראיתם את הרכב:</b> בדקו את כל השלבים לפני כל תשלום.",
      "<b>רכב היברידי, חשמלי או פלאג-אין:</b> עד מתי ועד כמה ק״מ יש אחריות יצרן על הסוללה, אפשר לבטח או להאריך אחריות ובכמה, וברכב חשמלי ופלאג-אין גם אם יש דוח בדיקת בריאות סוללה."
    ])],
    ["cost", "כמה הרכב באמת עולה", "<p>מחיר הרכב הוא רק חלק. בעלות של חמש שנים נכללים דלק או חשמל, אגרת רישוי וירידת ערך, וצריך להוסיף ביטוח וטיפולים. השוו בין רכבים לפי העלות הכוללת ולא רק לפי המחיר המבוקש.</p>"]
  ];
  const faq = [
    ["איך בודקים רכב יד שנייה לפי מספר רישוי?", "מקלידים את מספר הרישוי באפליקציה או באתר ומקבלים נתונים ממאגרי משרד התחבורה: ריקולים פתוחים, תוקף וטסט אחרון וסוג הבעלות, ול" + PAST_CAR + " גם רשומות בעלות, קילומטראז׳ מהטסט האחרון ושינויים שנרשמו ברכב."],
    ["האם בדיקה לפי מספר רישוי מחליפה בדיקה במכון?", "לא. היא מראה מה רשום במאגרים הממשלתיים, אבל לא מצב מכני, תאונות או טיפולים. מומלץ להשלים בבדיקה במכון בדיקה עצמאי."],
    ["מה ההבדל בין שעבוד למשכון?", "שעבוד נרשם במשרד הרישוי ומופיע ברישיון הרכב. משכון נרשם במרשם המשכונות של רשות התאגידים. בנק או חברת מימון רושמים לרוב את שניהם, ולכן בודקים את שני המקומות."],
    ["האם ריקול פתוח אומר שאסור לקנות?", "לא בהכרח. היבואן מבצע את התיקון בדרך כלל ללא עלות. ריקול שלא בוצע תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות, ולכן כדאי לבקש מהמוכר לבצע אותו לפני העסקה או להתחשב בכך במחיר."],
    ["איך יודעים אם הרכב היה בהשכרה או בליסינג?", "לרכבים פרטיים שעלו לכביש מינואר 2017 משרד התחבורה מפרסם את רשומות הבעלות ואת סוג כל בעלות: פרטי, ליסינג, השכרה או סוחר. בלוחית רואים אותן בבדיקה לפי מספר רישוי. לרכב ישן יותר, וגם לרכב מסחרי, מפורסם רק סוג הבעלות הנוכחי, ולכן שואלים את המוכר ומבקשים מסמכים."],
    ["אפשר להעביר בעלות על רכב באינטרנט?", "כן, באזור האישי ב-gov.il, כשהמוכר והקונה מחוברים בו בזמן. אפשר גם בסניף הדואר."],
    ["מתי משלמים על רכב יד שנייה?", "רק במעמד העברת הבעלות, אחרי שפעלתם לפי השלבים: טסט בתוקף, ריקול שטופל, הסרת שעבוד ושאר הסדרים."]
  ];
  const url = `${SITE}guide/buy-used-car/`, title = "מדריך לקנייה בטוחה של רכב יד שנייה | לוחית", h1 = "מדריך לקנייה בטוחה של רכב יד שנייה";
  const desc = "שבעה שלבים לקנייה בטוחה: בדיקות מהבית, המוכר והמסמכים, בדיקה במכון, מה לשקלל במחיר ומה לעשות לפני התשלום. כולל סימני אזהרה ושאלות למוכר.";   // unchanged since 11.11 (SEO 21-day rule)
  const pics = Object.values(IMG).map(x => x.url);
  const ld = {"@context": "https://schema.org", "@graph": [
    {"@type": "Article", headline: h1, description: desc, inLanguage: "he", mainEntityOfPage: url, datePublished: PUBLISHED, dateModified: UPDATED,
      image: pics.length ? pics.slice(0, 1) : [`${SITE}og.png`], author: {"@type": "Organization", name: "לוחית", url: SITE}, publisher: {"@type": "Organization", name: "לוחית", url: SITE, logo: {"@type": "ImageObject", url: `${SITE}icon-512.png`}}},
    {"@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: "לוחית", item: SITE}, {"@type": "ListItem", position: 2, name: "מדריך לקונה", item: url}]},
    {"@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))}]};
  const gcss = "figure.gimg{margin:0 0 18px}figure.gimg img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:16px;background:var(--line)}figure.gimg figcaption{margin-top:6px;font-size:.8125rem;color:var(--muted)}nav.toc ol{margin:8px 0 0;padding-inline-start:20px;columns:2 12rem;column-gap:24px}nav.toc li{margin:0;padding:5px 0;break-inside:avoid}h2[id]{scroll-margin-top:12px}";
  const body = `${head(title, desc, url, "article", "guide_page", true).replace("</style>", gcss + "</style>")}<div class="stg"><p class="muted"><a href="${SITE}">לוחית</a> › מדריך</p><h1>${h1}</h1>
<p class="muted upd">עודכן לאחרונה: <time datetime="${UPDATED}">${UPDATED_HE}</time></p></div>
${fig("hero", true)}<p>שבעה שלבים, לפי הסדר שבו כדאי לעשות אותם: מהבדיקות שאפשר לעשות מהבית ועד העברת הבעלות. בדיקות המאגרים נעשות לפי מספר הרישוי בלבד. אותם שלבים מופיעים בקיצור בלשונית "קנייה" באפליקציית לוחית.</p>
${plateForm({label: "בדיקת רכב לפי מספר רישוי"})}
<nav class="toc card" aria-label="שלבי המדריך"><b>בעמוד הזה</b><ol>${steps.map(([id, h]) => `<li><a href="#${id}">${esc(h.replace(/^\d+\.\s*/, ""))}</a></li>`).join("")}</ol></nav>
${steps.map(([id, h, t, img]) => `<h2 id="${id}">${h}</h2>${img ? fig(img) : ""}${t}`).join("")}
${extra.map(([id, h, t]) => `<h2 id="${id}">${h}</h2>${t}`).join("")}
<h2 id="faq">שאלות נפוצות</h2>${faq.map(([q, a]) => `<div class="card"><b>${esc(q)}</b><p style="margin:6px 0 0">${esc(a)}</p></div>`).join("")}
<p class="muted">המדריך מסכם מידע כללי מאתרי gov.il, מחוק מכירת רכב משומש ומתקנות התעבורה, ואינו ייעוץ משפטי.</p>
<p><a class="cta" href="${SITE}">בדיקת רכב בלוחית</a></p>${foot}<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
  fs.mkdirSync("guide/buy-used-car", {recursive: true}); fs.writeFileSync("guide/buy-used-car/index.html", whole(body));
  urls.push(url); lastmod[url] = UPDATED;
}
// the figures of all the cars of a maker (brandFigures in model-versions.mjs); null in a modelstats.json built before 1/2027, and then its page speaks of the common models alone
const brandCars = l => (ms.br || {})[l] || null;
buildLanding({brandCars, SITE, head, foot, esc, fmt, models, g, NAT, SETTLEMENTS, STL_CHECKED, KM_MAX, urls, lastmod, MOD, slugOf, withBrand, MB_CSS, mbTiles, mbMore, mbBar, pills, artOf});
// the monthly magazine (magazine.mjs) keeps its own pages; keep them in the sitemap
try { const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")); urls.push(SITE + "magazine/", ...posts.map(p => `${SITE}magazine/${p.slug}/`)); for (const p of posts) if (p.date) lastmod[`${SITE}magazine/${p.slug}/`] = p.updated || p.date; const newest = posts.reduce((d, p) => [d, p.date || "", p.updated || ""].sort().pop(), ""); if (newest) lastmod[SITE + "magazine/"] = newest; } catch {}
// the magazine's about page (magazine-page.mjs), with the date on its "updated" line
try { const ab = fs.readFileSync("magazine/about/index.html", "utf8"), d = (ab.match(/עודכן לאחרונה: <time datetime="(\d{4}-\d\d-\d\d)"/) || [])[1]; urls.push(SITE + "magazine/about/"); if (d) lastmod[SITE + "magazine/about/"] = d; } catch {}
// the open statistics pages (open-stats.mjs), only once .github/open-stats.json says enabled (while a draft they are noindex and outside the sitemap)
try { if (JSON.parse(fs.readFileSync(".github/open-stats.json", "utf8")).enabled === true) for (const f of ["magazine/stats/index.html", ...fs.readdirSync("magazine/stats", {withFileTypes: true}).filter(d => d.isDirectory()).map(d => `magazine/stats/${d.name}/index.html`)]) { if (!fs.existsSync(f)) continue; const u = SITE + f.slice(0, -10), d = (fs.readFileSync(f, "utf8").match(/"dateModified":"(\d{4}-\d\d-\d\d)/) || [])[1]; urls.push(u); if (d) lastmod[u] = d; } } catch {}
Object.assign(lastmod, datesAfter(DATES, urls.filter(u => !u.startsWith(SITE + "magazine/"))));   // the magazine has its own dates (posts.json)
fs.writeFileSync("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${u}</loc>${lastmod[u] ? `<lastmod>${lastmod[u]}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`);
if (process.env.MODEL_FACTS) fs.writeFileSync(process.env.MODEL_FACTS, JSON.stringify(factsOut));
// which names stand behind every page, with its cars by year: model-count.mjs counts them again another way, once a month (magazine.yml)
if (process.env.MODEL_NAMES) fs.writeFileSync(process.env.MODEL_NAMES, JSON.stringify({updated: ms.updated, pages: models.map(m => ({slug: slugOf(m), label: m.label, cds: [...m.cds], names: [...m.raws], name: withBrand(m), he: HEBN[hebKey(m.model)] || "", y: Object.fromEntries(Object.entries(m.y).map(([k, t]) => [k, [t.act, t.off]]))})),
  // the models without a page, folded the same way: the open statistics (open-stats.mjs) list them beside the others
  rest: [...g.values()].filter(e => !models.includes(e)).map(e => { const m = {...e, label: brandLabel(e.make)}; return {label: m.label, name: withBrand(m), y: Object.fromEntries(Object.entries(e.y).map(([k, t]) => [k, [t.act, t.off]]))}; })}));
console.log("pages", models.length, "sitemap urls", urls.length, "with a recall section", recallPages, "with a summary", answerPages);
if (N >= 200 && recallPages < recallBefore * 0.9) { console.error(`::error::only ${recallPages} model pages have a recall section, ${recallBefore} had one before: the recall lists are missing or cut (bash .github/scripts/recall-lists.sh), so do not publish these pages`); process.exitCode = 1; }
