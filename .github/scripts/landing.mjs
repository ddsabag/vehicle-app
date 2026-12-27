// Search-intent pages (check/<topic>/), brand pages (brand/<slug>/) and 404.html, built by pages.mjs from the same data.
// Every page answers one search intent with its own explanation and data, and starts with a plate form that opens the
// check on the home page (?plate=). No claims beyond what the app itself shows.
import fs from "node:fs";
import {brandLabel, brandKey, makeOf} from "./brands.mjs";
import {plateForm} from "./site-footer.mjs";
import {topicTile, iconTile} from "./app-art.mjs";
import {recallsByMaker, recallItem, recallModels} from "./model-recalls.mjs";
import {REC_RULE, REC_COUNT, recRate, STL_WHO, PAST_CAR, offLate, OFF_LIST, oneLine, dmy} from "./page-words.mjs";
import {FIRST, brandFigures, offRate, offTop} from "./model-versions.mjs";

export const BRAND_SLUG = {"טויוטה": "toyota", "קיה": "kia", "מזדה": "mazda", "סקודה": "skoda", "יונדאי": "hyundai", "מיצובישי": "mitsubishi", "סיאט": "seat", "פורד": "ford", "הונדה": "honda", "ניסאן": "nissan", "סיטרואן": "citroen", "BYD": "byd", "סוזוקי": "suzuki", "פולקסווגן": "volkswagen", "סובארו": "subaru", "שברולט": "chevrolet", "JAECOO": "jaecoo", "פיג'ו": "peugeot", "טסלה": "tesla", "רנו": "renault", "גילי": "geely", "ג'ילי": "geely", "איסוזו": "isuzu", "דייהטסו": "daihatsu", "צ'רי": "chery", "דאצ'יה": "dacia", "אופל": "opel", "MG": "mg", "אאודי": "audi"};

// a brand page needs two model pages; one already published stays when the brand drops to one model page, so its links and sitemap entry hold
export const brandPage = (label, count) => BRAND_SLUG[label] && (count >= 2 || fs.existsSync(`brand/${BRAND_SLUG[label]}/index.html`)) ? `brand/${BRAND_SLUG[label]}/` : null;

// what a test costs at a licensing institute: set by order, renewed every 1 June and 1 December (Kovetz HaTakanot 12580 of 26.11.2026, gov.il/he/pages/2027-licensing-institute-rates)
const TEST_PAGE = "https://www.gov.il/he/pages/2027-licensing-institute-rates";
const TEST_PRICE = {from: "מ-1 בדצמבר 2026", car: "131.38", ev: "110.69", again: "31.09", againEv: "27.94"};

// the makers of check/recall/ and of the brand pages: the name in the ministry's recall list, the name a reader knows, the brand page's label.
// A maker with no list name has no recall in that list; its row leads to the importer's own check
const MAKERS = [["AUDI", "אאודי", "אאודי"], ["OPEL", "אופל", "אופל"], ["ISUZU", "איסוזו", "איסוזו"], ["ALFA ROMEO", "אלפא רומיאו"], ["", "BYD", "BYD"], ["BMW", "BMW"], ["GEELY", "ג׳ילי", "ג'ילי"], ["JEEP", "ג׳יפ"], ["JAECOO", "JAECOO", "JAECOO"],
  ["DACIA", "דאצ׳יה", "דאצ'יה"], ["HONDA", "הונדה", "הונדה"], ["VOLVO", "וולוו"], ["", "זיקר"], ["TOYOTA", "טויוטה", "טויוטה"], ["TESLA", "טסלה", "טסלה"], ["HYUNDAI", "יונדאי", "יונדאי"], ["LEXUS", "לקסוס"], ["MAZDA", "מאזדה", "מזדה"], ["MG", "MG", "MG"],
  ["MINI", "מיני"], ["MITSUBISHI", "מיצובישי", "מיצובישי"], ["MERCEDES BENZ", "מרצדס"], ["NISSAN", "ניסאן", "ניסאן"], ["SSANGYONG", "סאנגיונג ו-KGM"], ["SUBARU", "סובארו", "סובארו"], ["SUZUKI", "סוזוקי", "סוזוקי"], ["SEAT", "סיאט וקופרה", "סיאט"],
  ["CITROEN", "סיטרואן", "סיטרואן"], ["SMART", "סמארט"], ["SKODA", "סקודה", "סקודה"], ["VOLKSWAGEN", "פולקסווגן", "פולקסווגן"], ["FORD", "פורד", "פורד"], ["PORSCHE", "פורשה"], ["FIAT PROFESSIONAL", "פיאט"], ["PEUGEOT", "פיג׳ו", "פיג'ו"],
  ["", "צ׳אנגן ודיפאל"], ["", "צ׳רי", "צ'רי"], ["KIA", "קיה", "קיה"], ["RENAULT", "רנו", "רנו"], ["CHEVROLET", "שברולט", "שברולט"]];
// importers whose page is not a check by plate or by chassis number: what the reader finds there
const IMPORTER_HAS = {"זיקר": "מוקד טלפוני", "פורשה": "בדיקה בתחתית העמוד", "שברולט": "טופס"};

// check/plate/: how the last two digits of a number go with the time a car took to the road, counted over the whole register of private and light
// commercial cars (4.2 million rows) by plate-endings.mjs on 24.12.2026: 8 digits by the month on the road; 7 digits by the year of manufacture of the middle 90%, since the month is
// missing for most cars from before 2008. Count again every January, and when a new series starts
const PLATE = {asOf: "24.12.2026", eight: 58, taxi26: 99.8,
  s8: [["01", "יולי 2017 עד סוף 2020", "98%", 631063], ["02", "2020 עד 2022", "97%", 575342], ["03", "2022 עד 2024", "96%", 629175], ["04", "2025 ו-2026", "96%", 602851], ["05", "מאוקטובר 2026", "100%", 3962]],
  s7: [["01", 2005, 2005], ["08", 2016, 2017], ["09", 2017, 2017], ["10", 2001, 2002], ["11", 2013, 2014], ["12", 2012, 2013], ["13", 2006, 2013], ["14", 2005, 2006], ["16", 1998, 2011], ["17", 1997, 2005], ["23", 1999, 2005],
    ["27", 1998, 2000], ["28", 1997, 2006], ["30", 2014, 2017], ["31", 2014, 2015], ["32", 2014, 2015], ["33", 2015, 2016], ["34", 2015, 2016], ["35", 2001, 2002], ["36", 2002, 2003], ["37", 2015, 2017], ["38", 2016, 2017],
    ["39", 2016, 2017], ["50", 2002, 2006], ["51", 2003, 2004], ["52", 2013, 2014], ["53", 2013, 2015], ["54", 2014, 2016], ["55", 2017, 2017], ["56", 2004, 2005], ["57", 2004, 2014], ["58", 2005, 2014], ["59", 2005, 2014],
    ["60", 2006, 2008], ["61", 2006, 2008], ["62", 2007, 2008], ["63", 2007, 2008], ["64", 2008, 2014], ["65", 2008, 2009], ["66", 2008, 2009], ["67", 2008, 2010], ["68", 2008, 2010], ["69", 2009, 2010], ["70", 2009, 2011],
    ["71", 2010, 2011], ["72", 2009, 2011], ["73", 2010, 2011], ["74", 2010, 2011], ["75", 2011, 2013], ["76", 2011, 2013], ["78", 2011, 2012], ["79", 2012, 2013], ["80", 2016, 2017], ["81", 2016, 2017], ["84", 2016, 2017],
    ["85", 2016, 2017], ["86", 2017, 2017], ["87", 2017, 2017]]};

// --- class-action settlements: what a page may say about one compiled entry of settlements.json ---
// The entries match cars by patterns (SANTAFE|ACCENT|I25); a reader gets names and model years. A Latin name with no line here is shown as it is.
const STL_NAME = {SANTAFE: "סנטה פה", ACCENT: "אקסנט", I25: "i25", ELANTRA: "אלנטרה", I35: "i35", SONATA: "סונטה", I30: "i30", TUCSON: "טוסון", OUTLANDER: "אאוטלנדר", CEED: "סיד", SPORTAGE: "ספורטאז׳", NIRO: "נירו",
  SORENTO: "סורנטו", FORTE: "פורטה", RIO: "ריו", AVENSIS: "אוונסיס", COROLLA: "קורולה", CAMRY: "קאמרי", LANDCRUISER: "לנד קרוזר", GS: "לקסוס GS", IS: "לקסוס IS", LS: "לקסוס LS", RX: "לקסוס RX", FORESTER: "פורסטר", LEGACY: "לגאסי",
  OUTBACK: "אאוטבק", IMPREZA: "אימפרזה", LEVORG: "לבורג", EVOLTIS: "אבולטיס", KAMIQ: "קאמיק", SCALA: "סקאלה", OCTAVIA: "אוקטביה", SUPERB: "סופרב", KODIAQ: "קודיאק", KAROQ: "קארוק", YETI: "יטי", RAPID: "ראפיד", SPACEBACK: "ספייסבק", FABIA: "פביה",
  CX3: "CX-3", CX5: "CX-5", CX9: "CX-9", CX30: "CX-30", MAZDA3: "מאזדה 3", MAZDA6: "מאזדה 6", SWIFT: "סוויפט", IGNIS: "איגניס", VITARA: "ויטרה", SCROSS: "אס-קרוס", CROSS: "", BALENO: "בלנו", SILVERADO: "סילברדו", SAVANA: "סוואנה",
  CIVIC: "סיוויק", CRV: "CR-V", TYPER: "סיוויק טייפ-R", GOLF: "גולף", JETTA: "ג׳טה", PASSAT: "פאסאט", POLO: "פולו", SCIROCCO: "שירוקו", TIGUAN: "טיגואן", TOURAN: "טוראן", CADDY: "קאדי", CRAFTER: "קראפטר", LEON: "לאון", IBIZA: "איביזה", ARONA: "ארונה",
  ATECA: "אטקה", TOLEDO: "טולדו", ALHAMBRA: "אלהמברה", KUGA: "קוגה", ETRON: "e-tron", SANDERO: "סנדרו", LOGAN: "לוגאן"};
// entries whose pattern does not read as a list of names: the words come from the entry's own conditions
const STL_CARS = {"honda-oil": "סיוויק ו-CR-V טורבו (2017 עד 2021), סיוויק טייפ-R (2022 עד 2023)", "mazda-screen": "מאזדה 3 (2017 עד 2018), ושאר הדגמים (2015 עד 2022) חוץ מ-CX-30 ו-CX-9",
  "vag-tiguan-airbag": "טיגואן אולספייס (2021 עד 2023)", "fiat-500e": "500 חשמלית (2021 עד 2023)"};
const stlNames = (src, told) => { const r = []; for (const tk of String(src || "").replace(/\(\?<?[!=][^)]*\)|\(\?:\^\|\[\^[^\]]*\]\)/g, "").replace(/[()^$]/g, "").split("|")) {
  if (told && tk && !told(tk)) continue;
  const n = tk in STL_NAME ? STL_NAME[tk] : /[א-ת\\.\[\]?*+{}]/.test(tk) ? "" : tk;   // a Hebrew spelling only repeats the Latin one beside it
  if (n && !r.includes(n)) r.push(n); } return r; };
const heList = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " ו" + (/^[A-Za-z0-9]/.test(a[a.length - 1]) ? "-" : "") + a[a.length - 1];
const yrsOf = y => !y ? "" : y[0] === y[1] ? String(y[0]) : `${y[0]} עד ${y[1]}`;
// the first line of a settlement's card, "דגמים ושנתונים: טוסון (2015 עד 2020)": the models and model years the entry is about; the years alone when it names no model
const srcOf = r => r && r.source !== undefined ? r.source : r;
// An exception is told to a reader only when cars of that name are on the road. The weekly review of the settlements also leaves out a name that is one slip in the register (a Volkswagen van filed
// as 12CILINDRI, which is a Ferrari): the car page needs it, and a reader of "all the models except 12CILINDRI" does not
const LIST = JSON.parse(fs.readFileSync("models.json", "utf8")).rows.filter(r => r[10] > 0);
const onRoad = mk => tk => LIST.some(r => new RegExp(mk).test(r[0]) && new RegExp(tk).test(String(r[1]).toUpperCase().replace(/[^A-Z0-9א-ת]/g, "")));
export const stlCars = s => {
  const parts = [], sub = s.m && s.m.length ? s.m : [{md: s.md, y: s.y}];
  const text = STL_CARS[s.id] && (s.id !== "mazda-screen" || s.m && s.m.length) ? STL_CARS[s.id] : "";
  if (text) parts.push(text);
  else for (const a of sub) { const md = srcOf(a.md) || srcOf(s.md), but = md ? [] : stlNames(srcOf(a.not) || srcOf(s.not), onRoad(srcOf(s.mk))), n = md ? heList(stlNames(md)) : but.length ? "כל הדגמים" : "", y = yrsOf(a.y || s.y);
    if (n) parts.push(n + (y ? ` (${y})` : "") + (but.length ? ` חוץ מ${/^[A-Za-z0-9]/.test(but[0]) ? "-" : ""}${heList(but)}` : "")); }
  const years = parts.length ? "" : yrsOf(s.y);
  return parts.length ? `דגמים${/\d{4}/.test(parts.join(" ")) ? " ושנתונים" : ""}: ${parts.join(", ")}.` : years ? `שנתונים: ${years}.` : "";
};
// the years of one model inside an entry, for that model's own page (key: the name as stlCompile compares it, "TIGUAN")
export const stlYearsFor = (s, key) => {
  const sub = (s.m || []).filter(a => a.md && new RegExp(srcOf(a.md)).test(key) && !(a.not && new RegExp(srcOf(a.not)).test(key)))[0] || (s.m || []).filter(a => !a.md && !(a.not && new RegExp(srcOf(a.not)).test(key)))[0];
  return yrsOf(sub && sub.y || s.y);
};
// "until" is the day the app stops showing an entry. A page prints it only when it is a day from a notice or a ruling: while an entry waits for the
// court it has no end date yet, and a month's first or last day is an estimate (the review writes one when the notice names none), like an entry marked est
export const stlUntil = s => {
  if (s.st !== "ok" || s.est) return "";
  const [y, m, d] = String(s.until).split("-").map(Number);
  return d === 1 || d === new Date(Date.UTC(y, m, 0)).getUTCDate() ? "" : `${d}.${m}.${y}`;
};
const STL_MAKER = {"מזדה": "מאזדה", "וולבו": "וולוו", "פולקסוואגן": "פולקסווגן", "שברולה": "שברולט", "במוו": "BMW", "FIAT": "פיאט", "DACIA": "דאצ'יה", "דאציה": "דאצ'יה"};   // the patterns list spellings; a card names each maker once
export const stlMakers = s => [...new Set(s.mk.source.split("|").filter(tk => !/[\\.\[\]()?]/.test(tk)).map(tk => STL_MAKER[tk] || brandLabel(tk)))];
// one settlement kept as two entries (another car, the same words) is one card; two tracks of one court case count as one settlement
export const stlUnique = a => a.filter((s, i) => a.findIndex(o => o.t === s.t && o.b === s.b && o.cond === s.cond) === i);
export const stlCount = a => new Set(a.map(s => (String(s.cond).match(/ת["״]צ\s*[\d-]+/) || [s.id])[0])).size;

export function buildLanding(x) {
  const {SITE, head, foot, esc, fmt, models, g, NAT, SETTLEMENTS, STL_CHECKED = "", KM_MAX = 9999, urls, lastmod, MOD, slugOf, withBrand, brandCars = () => null, MB_CSS = "", mbTiles = () => "", mbMore = t => t, mbBar = () => "", pills = a => `<p>${a.join(" ")}</p>`, artOf = () => ""} = x;
  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  const form = (label = "בדיקת רכב לפי מספר רישוי", own = false) => plateForm({label, ...(own ? {trust: ["בחינם", "בלי הרשמה"]} : {})});   // own: the page's number or list is not the ministry's, so the line under the plate does not name it   // product's one plate component (design review 20.12, rec 2)
  const page = (path, title, desc, crumbs, h1, intro, sections, faq, ldExtra = [], art = "") => {
    const url = SITE + path;
    const ld = {"@context": "https://schema.org", "@graph": [
      {"@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: "לוחית", item: SITE}, ...crumbs.map(([n, u], i) => u ? {"@type": "ListItem", position: i + 2, name: n, item: SITE + u} : {"@type": "ListItem", position: i + 2, name: n})]},
      ...(faq.length ? [{"@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))}] : []), ...ldExtra]};
    const crumb = `<p class="muted"><a href="${SITE}">לוחית</a> › ${crumbs.map(([n, u]) => u ? `<a href="${SITE}${u}">${esc(n)}</a>` : esc(n)).join(" › ")}</p>`;
    const cut = intro.indexOf("<form"), at = cut < 0 ? intro.length : cut;   // the band holds the title and all that comes before the plate form
    const body = `${head(title, desc, url, "website", path.startsWith("brand/") ? "brand_page" : "check_page", true).replace("</style>", MB_CSS + "</style>")}<div class="stg">${crumb}<h1>${esc(h1)}</h1>${art || topicTile(path.split("/")[1])}${intro.slice(0, at)}</div>${intro.slice(at)}${sections.map(([h, t]) => `<h2>${esc(h)}</h2>${t}`).join("\n")}${faq.length ? `<h2>שאלות נפוצות</h2>${faq.map(([q, a]) => `<div class="card"><b>${esc(q)}</b><p style="margin:6px 0 0">${esc(a)}</p></div>`).join("")}` : ""}${foot.replace("</body></html>", "" + `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` + "</body></html>")}`;
    fs.mkdirSync(path, {recursive: true}); fs.writeFileSync(path + "index.html", body);
    urls.push(url); lastmod[url] = MOD > "2026-10-15" ? MOD : "2026-10-15"; out.push(url);   // first published 2026-10-15
  };
  const ul = a => `<ul class="g">${a.map(i => `<li>${i}</li>`).join("")}</ul>`;
  const table = (heads, rows) => `<div class="wrap"><table><thead><tr>${heads.map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const mlink = m => `<a href="${SITE}model/${slugOf(m)}/">${esc(withBrand(m))}</a>`;

  // per-model figures used by several pages
  const stats = models.map(m => {
    let rc = 0, rcn = 0; for (const t of Object.values(m.y)) { rc += t.rc; rcn += t.rcn; }
    const r = offRate(m.y, NAT);
    return {m, act: r.act, off: r.off, rcPer: rcn ? rc / rcn * 1000 : 0, offRel: r.rate, late: r.late};
  });
  // per-model figures for the data articles (magazine-data.mjs). late: the off-road figure of the newest model years, those that hold most of its cars (offRate in model-versions.mjs)
  const r3 = x => Math.round(x * 1000) / 1000;
  fs.writeFileSync("model/stats.json", JSON.stringify({updated: MOD, models: stats.map(s => ({slug: slugOf(s.m), label: s.m.label, disp: s.m.disp, name: withBrand(s.m), act: s.act, off: s.off, rcPer: Math.round(s.rcPer * 10) / 10, offRel: s.offRel === null ? null : r3(s.offRel), ...(s.late ? {late: {from: s.late.from, share: r3(s.late.share), rate: r3(s.late.rate)}} : {})}))}));
  const vint = Object.keys(NAT).filter(y => Number(y) >= 2005 && Number(y) <= new Date().getFullYear()).sort().reverse();
  const kmVint = vint.filter(y => NAT[y].kmn && Number(y) <= KM_MAX);   // only years whose cars have already had their first regular test (KM_MAX in pages.mjs)

  const TOPICS = [
    ["recall", "ריקולים"], ["test", "טסט ותוקף רישיון"], ["owners", "היסטוריית בעלויות"], ["license-fee", "אגרת רישוי"],
    ["value", "שווי רכב"], ["settlements", "הסדרי פשרה"], ["off-road", "רכב שירד מהכביש"], ["plate", "לוחית הרישוי"]];
  // the settlements page keeps its links until 27.12.2026 (21-day rule); the first build after that adds the plate page there too
  const others = cur => `<h2>עוד בדיקות לפי מספר רישוי</h2>${pills([...TOPICS.filter(([k]) => k !== cur && !(cur === "settlements" && k === "plate" && today < "2026-12-27")).map(([k, n]) => `<a href="${SITE}check/${k}/">${esc(n)}</a>`), `<a href="${SITE}guide/buy-used-car/">מדריך לקונה</a>`, `<a href="${SITE}check/">כל הבדיקות</a>`])}`;
  const gov = (u, t, d = "24.12.2026") => `<p class="muted">מקור: <a href="${u}" rel="noopener">${esc(t)}</a>, נבדק ב-${d}.</p>`;
  // recalls by maker: the ministry's list (catalog-data) and the importers' own check pages, as the app links them (IMPORTER_RECALL)
  const YEAR = Number(today.slice(0, 4)), byMaker = recallsByMaker();
  const IMPORTERS = (() => { try { return new Function(fs.readFileSync("index.html", "utf8").match(/const IMPORTER_RECALL = \[[\s\S]*?\n\];/)[0] + "\nreturn IMPORTER_RECALL;")(); } catch { return []; } })();
  const importerOf = name => IMPORTERS.find(e => e.re.test(name.replace(/׳/g, "'")));
  const importerLink = (e, t) => `<a href="${esc(e.url)}" rel="noopener">${esc(t)}</a>${e.vin ? ` <span class="muted">(לפי מספר שלדה)</span>` : ""}`;
  const inYear = (mk, y) => (byMaker.get(mk) || []).filter(r => Number(r.SHNAT_RECALL) === y).length;
  const AS_OF = MOD ? `נכון ל-${dmy(MOD)}` : "", asOf = AS_OF && `, ${AS_OF}`;   // the day the ministry's files behind the tables were read (modelstats.json)

  // one line on what each check gives, for the hub and the plate page
  const TOPIC_LINE = {
    recall: `<a href="${SITE}check/recall/">ריקולים</a>: אילו ריקולים עוד פתוחים לרכב, מה התקלה ואיך פונים ליבואן.`,
    test: `<a href="${SITE}check/test/">טסט ותוקף רישיון</a>: עד מתי הרישיון בתוקף, מתי היה הטסט האחרון, ול${PAST_CAR} גם הק״מ שנרשם בו.`,
    owners: `<a href="${SITE}check/owners/">היסטוריית בעלויות</a>: כמה ידיים היו, מתי הרכב עבר ומה סוג הבעלים, ל${PAST_CAR}.`,
    "license-fee": `<a href="${SITE}check/license-fee/">אגרת רישוי</a>: כמה תעלה האגרה השנתית (הערכה), לפי קבוצת המחיר ושנת הייצור.`,
    value: `<a href="${SITE}check/value/">שווי רכב</a>: שווי משוער לרכב עצמו, לפי הגרסה, הגיל, הק״מ והבעלות הקודמת.`,
    settlements: `<a href="${SITE}check/settlements/">הסדרי פשרה</a>: הטבות והארכות אחריות של יבואנים שעשויות לחול על הרכב.`,
    "off-road": `<a href="${SITE}check/off-road/">רכב שירד מהכביש</a>: אם רישום הרכב בוטל, ומתי.`,
    plate: `<a href="${SITE}check/plate/">לוחית הרישוי</a>: מה אומרים הצבע, מספר הספרות והסיומת.`};
  const brandPath = label => brandPage(label, models.filter(m => m.brand === label).length);

  // 1. recalls
  {
    const top = stats.filter(s => s.act >= 3000 && s.rcPer > 0).sort((a, b) => b.rcPer - a.rcPer).slice(0, 12);
    // the table by maker shows two years. A new year joins it once the ministry has published 20 recalls of it: in January its column was a row of dashes
    const RY = [...byMaker.keys()].reduce((n, k) => n + inYear(k, YEAR), 0) >= 20 ? YEAR : YEAR - 1;
    page("check/recall/", "בדיקת ריקול לפי מספר רכב | לוחית", "בודקים אם יש לרכב ריקול פתוח לפי מספר הרישוי, בחינם, ממאגר הריקולים של משרד התחבורה. מה זה ריקול, מי מתקן ומה עושים כשיש ריקול פתוח.",
      [["ריקול לפי מספר רכב"]], "בדיקת ריקול לפי מספר רכב",
      `<p>ריקול הוא קריאה של היצרן או היבואן לתקן תקלה שהתגלתה בסדרת רכבים. בלוחית מקלידים את מספר הרישוי ורואים אם רשום לרכב ריקול שעדיין לא טופל, מה הבעיה ואיך פונים ליבואן.</p>${form("בדיקת ריקול לפי מספר רישוי")}`,
      [["מה רואים בבדיקה", ul(["ריקולים פתוחים שרשומים לרכב במאגר הריקולים של משרד התחבורה.", "תיאור התקלה והתיקון כפי שהיבואן מסר.", "קישור לבדיקת הריקולים באתר היבואן, כשיש לו בדיקה כזו.", "באפליקציה: התראה כשמשרד התחבורה רושם ריקול לרכב ששמרתם."])],
       ["מה עושים כשיש ריקול פתוח", `<p>ריקול הוא תיקון שהיבואן מבצע בדרך כלל ללא עלות, במרכז שירות מורשה. מתאמים תור מול היבואן ושומרים את אישור התיקון. לפי משרד התחבורה, ריקול שלא בוצע תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות, ולכן כשקונים רכב יד שנייה כדאי לבקש מהמוכר לבצע אותו לפני העסקה או להתחשב בכך במחיר.</p><p class="muted">מקור: <a href="https://www.gov.il/he/service/recall-vehicle" rel="noopener">בירור קריאה חוזרת בטיחותית באתר gov.il</a>, נבדק ב-24.12.2026.</p>`],
       ["מה הבדיקה לא מראה", ul([`<b>ריקול שהמכתב עליו נשלח בחצי השנה האחרונה.</b> ${REC_RULE} כשנפתח לדגם ריקול חדש יותר, לוחית מציגה הערה שייתכן שהרכב נכלל בו, ואת הרכב עצמו בודקים באתר היבואן. קיבלתם מכתב? מתקנים גם אם הרכב עוד לא מופיע ברשימה.`, "<b>ריקול שהיבואן עוד לא דיווח עליו למשרד התחבורה,</b> ותיקון שנעשה מחוץ לרשת השירות של היבואן. אם יש ספק, אפשר לפנות ליבואן עם מספר השלדה."])],
       ...(byMaker.size && IMPORTERS.length ? [["בדיקת ריקול לפי יצרן", `<p>ריקול שפורסם לאחרונה כדאי לבדוק גם באתר היבואן. הטבלה מראה כמה ריקולים שונים פרסם משרד התחבורה ל-${MAKERS.filter(([, name]) => importerOf(name)).length} יצרנים, ומובילה לבדיקה באתר היבואן.</p>${table(["יצרן", `ב-${RY - 1}`, `ב-${RY}`, "בדיקה באתר היבואן"], MAKERS.map(([mk, name, label]) => { const e = importerOf(name), b = label && brandPath(label); return e ? [b ? `<a href="${SITE}${b}">${esc(name)}</a>` : esc(name), inYear(mk, RY - 1) || "–", inYear(mk, RY) || "–", importerLink(e, e.name) + (IMPORTER_HAS[name] ? ` <span class="muted">(${IMPORTER_HAS[name]})</span>` : "")] : null; }).filter(Boolean))}<p class="muted">לפי סדר האלף-בית, מרשימת הריקולים לפי דגם של משרד התחבורה. קו: אין ברשימה ריקול מאותה שנה. מספר גבוה אינו אומר שהיצרן בטוח פחות: יצרן שמוכר כאן יותר דגמים, או מודיע גם על תקלות קטנות, מפרסם יותר ריקולים.</p>`]] : []),
       ["הדגמים עם הכי הרבה רכבים עם ריקול פתוח", `<p>לכמה מכל 1,000 רכבים פעילים מהדגם יש ריקול פתוח${asOf}, בדגמים עם לפחות 3,000 רכבים על הכביש. ${REC_COUNT} מספר גבוה אינו אומר שהרכב מסוכן: הוא אומר שברכבים רבים מהדגם התיקון עוד לא נעשה, או נעשה ולא דווח.</p>${table(["דגם", "עם ריקול פתוח ל-1,000 רכבים", "רכבים פעילים"], top.map(s => [mlink(s.m), s.rcPer.toFixed(0), fmt(s.act)]))}`],
       ["עוד בדיקות", others("recall").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך בודקים ריקול לפי מספר רכב?", "מקלידים את מספר הרישוי בלוחית ורואים את הריקולים הפתוחים שרשומים לרכב במאגר של משרד התחבורה. הבדיקה חינמית."],
       ["מי משלם על תיקון ריקול?", "היבואן. לפי משרד התחבורה התיקון נעשה ללא עלות לבעל הרכב, במרכז שירות מורשה."],
       ["איפה בודקים ריקול לטויוטה, ליונדאי או ליצרן אחר?", "בלוחית אפשר לבדוק כל יצרן לפי מספר הרישוי. לריקול שפורסם לאחרונה כדאי לבדוק גם באתר היבואן: בטבלה שבעמוד יש קישורים לבדיקה באתרי היבואנים."],
       ["האם אפשר לקנות רכב עם ריקול פתוח?", "כן, אבל כדאי לבקש מהמוכר לבצע את הריקול לפני העסקה או להתחשב בכך במחיר. ריקול שלא בוצע תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות."]]);
  }
  // 2. test and licence validity
  const kmOf = y => fmt(Math.round(NAT[y].kmw / NAT[y].kmn / 1000) * 1000);
  const TY = today.slice(5) >= "10-01" ? YEAR + 1 : YEAR;   // from October people already ask about the next year
  page("check/test/", "מתי הטסט? בדיקת תוקף רישיון רכב לפי מספר | לוחית", "בודקים עד מתי רישיון הרכב בתוקף, מתי היה הטסט האחרון ומה הקילומטראז׳ שנרשם בו, לפי מספר הרישוי. בחינם, ממאגרי משרד התחבורה.",
    [["תוקף טסט לפי מספר רכב"]], "מתי הטסט? תוקף רישיון רכב לפי מספר",
    `<p>במאגר הרכבים של משרד התחבורה רשומים לכל רכב תאריך הטסט האחרון ועד מתי רישיון הרכב בתוקף. בלוחית מקלידים מספר רישוי ורואים את שניהם, ול${PAST_CAR} גם את הקילומטראז׳ שנמדד בטסט.</p>${form("בדיקת טסט לפי מספר רישוי")}`,
    [["מה רואים בבדיקה", ul(["<b>טסט בתוקף עד:</b> התאריך שבו פג רישיון הרכב. כשהוא קרוב או עבר, לוחית מסמנת זאת בראש התוצאה.", "<b>טסט אחרון:</b> מתי הרכב עבר את המבחן השנתי האחרון.", "<b>ק״מ בטסט האחרון:</b> הקילומטראז׳ שנרשם במבחן, וממנו הערכה של נסועה שנתית.", "באפליקציה: תזכורת לפני שהטסט מגיע, וקובץ ליומן."])],
     ["מתי רכב צריך לעבור טסט", ul([`<b>רכב פרטי חדש:</b> הטסט הראשון אחרי שלוש שנים, ומאז פעם בשנה. ב-${TY} יעברו טסט ראשון רכבים פרטיים שעלו לכביש ב-${TY - 3}.`, "<b>רכב חדש של חברת ליסינג או השכרה:</b> הטסט הראשון אחרי שנתיים, ומאז פעם בשנה.", "<b>רכב בן 15 שנים ומעלה:</b> לפני הטסט צריך אישור ממוסך מורשה שמערכת הבלמים תקינה.", "<b>רכב מיושן, 19 שנים ומעלה משנת הייצור:</b> טסט ואגרה פעמיים בשנה, עם אישור ממוסך מורשה שהרכב תקין."]) + `<p>את הטסט אפשר לעשות עד 60 יום לפני שתוקף הרישיון נגמר, אחרי שמשלמים את אגרת הרישוי. גם רכב חדש שעדיין פטור מטסט משלם אגרה בכל שנה.</p><p class="muted">מקור: <a href="https://www.gov.il/he/pages/vehicles_licences?chapterIndex=13" rel="noopener">מדריך רישיון הרכב של משרד התחבורה</a>, נבדק ב-24.12.2026.</p>`],
     ["כמה עולה טסט", `<p>טסט לרכב פרטי עולה ${TEST_PRICE.car} ₪, ולרכב פרטי חשמלי ${TEST_PRICE.ev} ₪. מבחן חוזר עולה ${TEST_PRICE.again} ₪, ולרכב חשמלי ${TEST_PRICE.againEv} ₪. המחיר מפוקח בצו: הוא בתוקף ${TEST_PRICE.from}, ומתעדכן ב-1 ביוני וב-1 בדצמבר. את אגרת הרישוי השנתית משלמים בנפרד.</p>${gov(TEST_PAGE, "תעריפי מכוני רישוי, משרד התחבורה")}`],
     ["למה זה חשוב כשקונים רכב", "<p>טסט בתוקף הוא תנאי להעברת בעלות, ונהיגה ברכב שרישיונו פג אסורה ועלולה לפגוע בכיסוי הביטוחי. הקילומטראז׳ מהטסט עוזר לזהות פער מול מה שמופיע בלוח המחוונים.</p>"],
     ["הקילומטראז׳ הטיפוסי לפי שנתון", `<p>בדגמים הנפוצים, רכב פרטי משנתון ${kmVint[2]} הגיע לטסט האחרון עם כ-${kmOf(kmVint[2])} ק״מ בממוצע, ורכב משנתון ${kmVint[4]} עם כ-${kmOf(kmVint[4])} ק״מ${asOf}. הטבלה מתחילה בשנתון ${kmVint[0]}: רכב פרטי חדש עובר טסט ראשון רק אחרי שלוש שנים, ולכן לשנתונים צעירים יותר רשום ק״מ בעיקר לרכבי חברות. אם הרכב שאתם בודקים רחוק מאוד מהמספר, שווה לשאול למה.</p>${table(["שנתון", "ק״מ טיפוסי בטסט האחרון"], kmVint.map(y => [y, kmOf(y)]))}`],
     ["מחפשים את תוקף רישיון הנהיגה?", `<p>זו בדיקה אחרת, שלא נעשית לפי מספר רכב. פרטי רישיון הנהיגה מופיעים באזור האישי הממשלתי, ואת הרישיון מחדשים בעמוד <a href="https://www.gov.il/he/service/driving_license_renewal" rel="noopener">חידוש רישיון נהיגה</a> באתר gov.il.</p>`],
     ["עוד בדיקות", others("test").replace(/^<h2>[^<]*<\/h2>/, "")]],
    [["איך יודעים מתי הטסט של הרכב?", "מקלידים את מספר הרישוי בלוחית ורואים עד מתי רישיון הרכב בתוקף ומתי היה הטסט האחרון, לפי מאגר משרד התחבורה."],
     ["האם אפשר להעביר בעלות על רכב בלי טסט בתוקף?", "לא. אחד התנאים להעברת בעלות הוא רישיון רכב בתוקף, כלומר שהטסט בוצע ואגרת הרישוי שולמה. שני תנאים נוספים: אין על הרכב שעבוד או עיקול, ואין לו ריקול בטיחותי פתוח."],
     ["מאיפה מגיע הקילומטראז׳?", `מהמדידה שנרשמה בטסט האחרון. משרד התחבורה מפרסם אותה ל${PAST_CAR}. זה הנתון הרשמי האחרון, ולא בהכרח הקילומטראז׳ היום.`],
     ["כמה עולה טסט לרכב?", `${TEST_PRICE.car} ₪ לרכב פרטי ו-${TEST_PRICE.ev} ₪ לרכב פרטי חשמלי, ${TEST_PRICE.from}. המחיר מפוקח בצו. בנפרד משלמים את אגרת הרישוי השנתית, ובלוחית אפשר לראות הערכה שלה לפי מספר הרישוי.`],
     ["מה צריך כדי לחדש את רישיון הרכב?", "בדרך כלל שלושה דברים: לשלם את אגרת הרישוי השנתית, להחזיק ביטוח חובה בתוקף ולעבור טסט במכון רישוי כשהרכב חייב בו."]]);
  // 3. ownership history
  page("check/owners/", "כמה ידיים היו לרכב? בדיקת בעלויות לפי מספר | לוחית", "בודקים כמה ידיים היו לרכב, מתי הוא עבר בעלות ואם היה בליסינג, בהשכרה או אצל סוחר, לפי מספר הרישוי. בחינם, ממאגרי משרד התחבורה.",
    [["היסטוריית בעלויות לפי מספר רכב"]], "כמה ידיים היו לרכב? היסטוריית בעלויות לפי מספר",
    `<p>משרד התחבורה מפרסם את רשומות הבעלות של רכבים פרטיים שעלו לכביש מינואר 2017: מתי הרכב עבר יד ומה סוג הבעלים (פרטי, ליסינג, השכרה, חברה או סוחר). בלוחית מקלידים מספר רישוי ורואים את הרשימה לפי הסדר, עם ספירת ידיים. לרכב ישן יותר, וגם לרכב מסחרי, מפורסם רק סוג הבעלות הנוכחי.</p>${form("בדיקת ידיים לפי מספר רישוי")}`,
    [["מה רואים בבדיקה", ul(["כל רשומות הבעלות לפי תאריך, וסוג הבעלים בכל אחת.", "ספירת ידיים שאינה כוללת רשומות של סוחרים.", "סימון כשהרכב היה רכב השכרה או ליסינג.", "באפליקציה: הודעה אם רכב ששמרתם עבר בעלות."])],
     ["איך לקרוא את מספר הידיים", "<p>לא כל רשומה היא בעלים פרטי. רכב שעבר בין חברות ליסינג או אצל סוחר בדרך לקונה יקבל כמה רשומות בלי שמישהו נהג בו בפועל. לכן כדאי להסתכל על סוג הבעלים ולא רק על המספר. רכב שהיה רכב השכרה עבר בין נהגים רבים, ושווה לבדוק אותו יסודית במכון.</p>"],
     ["כמה רשומות בעלות יש לרכב ממוצע", `<p>ממוצע רשומות הבעלות לרכב, לפי שנתון, בכל הרכבים הפרטיים הפעילים${asOf}. הטבלה מתחילה בשנתון 2017, כי רשומות הבעלות של משרד התחבורה מתחילות בינואר 2017.</p>${table(["שנתון", "רשומות בעלות לרכב"], vint.filter(y => NAT[y].own).map(y => [y, (NAT[y].ow / NAT[y].own).toFixed(1)]))}`],
     ["אפשר למצוא את בעל הרכב לפי מספר רישוי?", "<p>לא. השם, הטלפון והכתובת של בעל הרכב אינם מידע פתוח, ולוחית לא מציגה אותם. מה שרואים הוא סוג הבעלות (פרטי, ליסינג, השכרה, חברה או סוחר) ותאריכי ההעברה.</p><p>אחרי תאונה מחליפים פרטים במקום. אם הנהג השני עזב, מגישים תלונה במשטרה ופונים לחברת הביטוח עם מספר הרישוי. לפני קנייה מבקשים מהמוכר את רישיון הרכב ומשווים אותו לתעודת הזהות שלו.</p>"],
     ["עוד בדיקות", others("owners").replace(/^<h2>[^<]*<\/h2>/, "")]],
    [["איך בודקים כמה ידיים היו לרכב?", "מקלידים את מספר הרישוי בלוחית ורואים את רשומות הבעלות מהמאגר של משרד התחבורה, לפי הסדר ועם סוג הבעלים. הרשומות קיימות לרכבים פרטיים שעלו לכביש מינואר 2017."],
     ["האם אפשר לבדוק כמה ידיים היו לרכב ישן?", "לרכב שעלה לכביש לפני 2017 המאגר הפתוח מראה רק את סוג הבעלות הנוכחי, בלי רשימת הבעלים הקודמים. ברכב כזה שואלים את המוכר ומבקשים ממנו מסמכים."],
     ["האם יד 3 אומרת שהיו שלושה נהגים?", "לא בהכרח. רשומות בעלות כוללות גם מעברים בין חברות ליסינג וסוחרים, ולכן מספר הבעלים הפרטיים יכול להיות קטן יותר."],
     ["אפשר לדעת מי הבעלים של רכב לפי מספר?", "לא. המאגר הפתוח מראה תאריכים וסוג בעלות בלבד, בלי שמות או פרטים מזהים."]]);
  // 4. licence fee, from the app's own fee table
  {
    const FEE = new Function(fs.readFileSync("index.html", "utf8").match(/const FEE_TABLE = \{[\s\S]*?\n\};/)[0] + "\nreturn FEE_TABLE;")();
    const feeSrc = (fs.readFileSync("index.html", "utf8").match(/const FEE_SOURCE = "([^"]+)"/) || [])[1];
    const FEE_PAGE = "https://www.gov.il/he/pages/drivers-car-license-fee-boards?chapterIndex=2";
    // the ministry's ranges for a model first registered from 1.1.2026; a new table comes with the fees of every April
    const FEE_GROUPS = [["1", "עד 117,000"], ["2", "117,001 עד 141,000"], ["3", "141,001 עד 167,000"], ["4", "167,001 עד 188,000"], ["5", "188,001 עד 244,000"], ["6", "244,001 עד 347,000"], ["7", "מעל 347,000"]];
    // the ministry sets the four columns by the car's age (up to 3 years, 4 to 6, 7 to 10, over 10; the fees procedure of 4/2026), so the years move
    // by one every 1 January; the amounts change on 1 April
    const colsOf = y => [`${y - 2} עד ${y}`, `${y - 5} עד ${y - 3}`, `${y - 9} עד ${y - 6}`, `${y - 10} ומטה`], FY = Number(today.slice(0, 4)), cols = colsOf(FY);
    // from October people already ask about the next year; from January the section tells what moved
    const ahead = today.slice(5) >= "10-01", NY = ahead ? FY + 1 : FY, nc = colsOf(NY), mv = [NY - 3, NY - 6, NY - 10], ex = [fmt(FEE[1][1] + 135), fmt(FEE[1][0] + 135)];
    const move = [`אגרת רישוי ${NY}: מה ${ahead ? "משתנה" : "השתנה"} ב-1 בינואר`, `<p>האגרה נקבעת לפי גיל הרכב: עד 3 שנים, 4 עד 6, 7 עד 10, ומעל 10. לכן ${ahead ? `ב-1 בינואר ${NY} שנות הייצור שבראש הטבלה זזות בשנה אחת` : `ב-1 בינואר ${NY} זזו שנות הייצור שבראש הטבלה בשנה אחת`}, והסכומים עצמם מתעדכנים ב-1 באפריל. ${ahead ? "העמודות יהיו" : "העמודות עכשיו הן"} ${nc[0]}, ${nc[1]}, ${nc[2]} ו-${nc[3]}.</p><p>רכבים משנות הייצור ${mv[0]}, ${mv[1]} ו-${mv[2]} ${ahead ? "עוברים" : "עברו"} לעמודה זולה יותר. למשל, רכב משנת ${mv[0]} בקבוצת מחיר 1 ${ahead ? "ישלם" : "משלם"} ${ex[0]} ₪ במקום ${ex[1]} ₪.</p>`];
    page("check/license-fee/", `בדיקת אגרת רישוי לפי מספר רכב: טבלת ${FY} | לוחית`, `אגרת רישוי לפי מספר רכב: מקלידים מספר רישוי ומקבלים הערכה של האגרה השנתית לפי קבוצת המחיר ושנת הייצור, עם טבלת ${FY} לרכב פרטי. בדקו עכשיו את הרכב שלכם בחינם.`,
      [["אגרת רישוי לפי מספר רכב"]], "אגרת רישוי לפי מספר רכב",
      `<p>אגרת הרישוי לרכב פרטי ב-${FY} היא ${fmt(Math.min(...Object.values(FEE).flat()) + 135)} עד ${fmt(Math.max(...Object.values(FEE).flat()) + 135)} ₪ בשנה, לפי קבוצת המחיר של הדגם (1 עד 7) ושנת הייצור. בלוחית מקלידים מספר רישוי ומקבלים הערכה של האגרה השנתית לרכב הזה, בכרטיס "רישוי וטסט".</p>${form("חישוב אגרה לפי מספר רישוי")}`,
      [[`טבלת אגרת רישוי ${FY} לרכב פרטי (₪)`, `<p>הסכומים בתוקף מ-1 באפריל 2026, וכוללים תוספת של 135 ₪ לתאגיד השידור שנגבית יחד עם האגרה. לא כולל הנחות.</p>${table(["קבוצת מחיר", ...cols], Object.entries(FEE).map(([gp, a]) => [gp, ...a.map(v => fmt(v + 135))]))}${feeSrc ? `<p class="muted">מקור: <a href="${feeSrc}" rel="noopener">דף האגרות של משרד התחבורה</a>. הסכומים מתעדכנים ב-1 באפריל.</p>` : ""}`],
       move,
       ["תשלום אגרת רישוי: איך משלמים ועד מתי", `<div class="card"><p style="margin:0">משלמים לפני שתוקף הרישיון פג. אפשר לשלם החל מ-60 יום לפני סוף התוקף, ולא צריך לחכות לטופס שמגיע בדואר.</p>${ul(["באזור האישי הממשלתי או באתר משרד התחבורה", "ב-Apple Pay או ב-Google Pay", "במוקד הטלפוני של משרד התחבורה, 4515*. התשלום הממוחשב פועל 24 שעות ביממה", "בעמדות שירות עצמי בסניפי שירות ממשלתיים", "בסניפי דואר ישראל", "בהעברה בנקאית דרך שירות התשלומים הממשלתי"])}<p style="margin:0">בכרטיס אשראי אפשר לחלק את התשלום לעד 12 תשלומים. הסכום הקובע הוא הסכום שבמערכת, ולא זה שבטופס שהגיע בדואר. הרישיון החדש נכנס לתוקף רק אחרי שהאגרה שולמה במלואה והרכב עבר טסט, ואת הטסט אפשר לעשות רק אחרי שהתשלום נקלט.</p><p class="muted" style="margin:8px 0 0">מקור: <a href="https://www.gov.il/he/service/car_licence_renewal" rel="noopener">חידוש רישיון רכב באתר gov.il</a>, נבדק ב-24.12.2026.</p></div>`],
       ["איך יודעים מה קבוצת המחיר", `<p>קבוצת המחיר מודפסת בצד שמאל של רישיון הרכב, והיא רשומה גם במאגר הדגמים של משרד התחבורה לכל גרסה. היא נקבעת לפי מחיר הרכב כשהיה חדש, ולא לפי השווי שלו היום. לוחית מחשבת ממנה את האגרה, ומציגה אותה בכרטיס "רישוי וטסט" בסקירת הרכב.</p><p>כך נקבעת הקבוצה לדגם שנרשם לראשונה מ-1 בינואר 2026:</p>${table(["קבוצת מחיר", "מחיר לצרכן כשהרכב חדש (₪)"], FEE_GROUPS)}<p>לדגמים שנרשמו בשנים קודמות הטווחים היו אחרים. ברכב כזה הולכים לפי הקבוצה שמודפסת ברישיון, ולא לפי הטבלה.</p>${gov(FEE_PAGE, "אגרות לחידוש רישיון רכב, משרד התחבורה")}`],
       ["הנחה באגרה למשרתים במילואים", `<p>מי שקיבל נקודות זיכוי על שירות מילואים משלם פחות: 70 ₪ פחות על נקודה אחת, 141 ₪ על נקודה וחצי ו-211 ₪ על שתי נקודות.</p>${gov(FEE_PAGE, "אגרות לחידוש רישיון רכב, משרד התחבורה")}`],
       ["עוד בדיקות", others("license-fee").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["כמה עולה אגרת רישוי לרכב פרטי?", "תלוי בקבוצת המחיר ובשנת הייצור. ב-" + FY + " הטווח הוא בערך מ-" + fmt(Math.min(...Object.values(FEE).flat()) + 135) + " עד " + fmt(Math.max(...Object.values(FEE).flat()) + 135) + " ₪ בשנה, לפי הטבלה בעמוד."],
       ["איך בודקים אגרת רישוי לפי מספר רכב?", "מקלידים את מספר הרישוי בלוחית ומקבלים הערכה של האגרה השנתית לרכב הזה, לפי קבוצת המחיר ושנת הייצור שלו."],
       ["האם האגרה יורדת כשהרכב מתיישן?", "כן. לרכב ישן יותר באותה קבוצת מחיר יש אגרה נמוכה יותר, כפי שרואים בעמודות הטבלה."],
       ["כמה עולה רישיון רכב לשנה?", "לרכב פרטי, האגרה השנתית ב-" + FY + " היא בערך " + fmt(Math.min(...Object.values(FEE).flat()) + 135) + " עד " + fmt(Math.max(...Object.values(FEE).flat()) + 135) + " ₪, לפי קבוצת המחיר ושנת הייצור. רכב חדש בקבוצת מחיר גבוהה משלם יותר."],
       ["כמה אגרת רישוי משלמים על רכב חשמלי?", "לפי אותה טבלה כמו רכב בנזין: קבוצת המחיר ושנת הייצור. בטבלת האגרות של משרד התחבורה אין תעריף נפרד לרכב פרטי חשמלי."],
       ["כמה עולה לחדש רישיון רכב?", "חידוש הרישיון כולל את אגרת הרישוי השנתית שבטבלה, ואם הרכב חייב בטסט, גם את התשלום במכון הרישוי, שמחירו מפוקח בצו (לרכב פרטי " + TEST_PRICE.car + " ₪ ולרכב חשמלי " + TEST_PRICE.ev + " ₪, " + TEST_PRICE.from + "). בנוסף צריך ביטוח חובה בתוקף."]]);
  }
  // 5. value estimate
  page("check/value/", "מחירון רכב לפי מספר רישוי: כמה שווה הרכב (הערכה) | לוחית", "כמה שווה הרכב? מקלידים מספר רישוי ומקבלים בחינם שווי משוער לרכב עצמו, לפי מחיר המחירון כשהיה חדש, הגיל, הקילומטראז׳ והבעלות הקודמת.",
    [["מחירון רכב לפי מספר רישוי"]], "מחירון רכב לפי מספר רישוי: כמה שווה הרכב?",
    `<p>לוחית מחשבת שווי משוער לרכב יד שנייה לפי מה שידוע עליו במאגרים: מחיר המחירון של הגרסה כשהייתה חדשה, הגיל, הקילומטראז׳ מהטסט האחרון וסוג הבעלות הקודמת. זו הערכה, לא מחירון רשמי.</p>${form("הערכת שווי לפי מספר רישוי", true)}`,
    [["איך ההערכה מחושבת", ul(["<b>נקודת המוצא:</b> מחיר המחירון של משרד התחבורה לגרסה המדויקת.", "<b>ירידת ערך לפי גיל:</b> עקומה ממוצעת שבה השנה הראשונה תלולה יותר. רכבים חשמליים ורכבי יוקרה מאבדים ערך מהר יותר, רכבי שטח וטנדרים לאט יותר.", "<b>כמה הדגם נפוץ:</b> דגם שנמכרו ממנו הרבה רכבים, ושעדיין נמכר חדש, שומר טוב יותר על ערכו.", "<b>היסטוריה:</b> רכב שהיה בליסינג או בהשכרה מקבל התאמה כלפי מטה.", `<b>קילומטראז׳:</b> לפי הק״מ בטסט האחרון ביחס לרכב ממוצע באותו גיל. משרד התחבורה מפרסם אותו ל${PAST_CAR}.`, "ההערכה כוילה ונבדקה מול מחירי יד שנייה של יותר מ-500 גרסאות רכב."])],
     ["מה השווי לא כולל", "<p>המאגרים לא יודעים על מצב מכני, תאונות, תוספות או ביקוש מקומי. השתמשו בשווי המשוער כנקודת התחלה למשא ומתן והשוו למודעות של אותו דגם ושנתון.</p>"],
     ["מחירון רכב לפי מספר רכב: מה ההבדל בין מחירון לשווי", "<p>מחירון רכב הוא בדרך כלל טבלה לפי דגם, שנתון ומספר ידיים, ולכן הוא נותן מחיר אחד לכל הרכבים שנכנסים לאותה שורה. כשמקלידים מספר רכב, ההערכה יורדת לרמת הרכב עצמו: הגרסה שרשומה במשרד התחבורה, הגיל (ברכב צעיר גם חודש העלייה לכביש), הקילומטראז׳ בטסט האחרון וסוג הבעלות הקודמת. לכן שני רכבים מאותו דגם ושנתון יכולים לקבל שווי משוער שונה.</p>"],
     ["מחירון רכב משוקלל: מה זה", "<p>מחיר משוקלל הוא מחיר המחירון אחרי התאמות לרכב עצמו: הקילומטראז׳, מספר הידיים והבעלות הקודמת. ההערכה בלוחית כבר כוללת את ההתאמות האלה, לפי מה שרשום על הרכב במאגרים, ולכן לא צריך לחשב אותן בנפרד.</p>"],
     ["מחירון לרכב ישן", "<p>ההערכה עובדת גם לרכב ישן, כשבמאגר של משרד התחבורה רשום מחיר מחירון לגרסה שלו. ככל שהרכב ישן יותר, הטווח שלוחית מציגה רחב יותר, כי המצב של הרכב משפיע על המחיר יותר מהשנתון. אם אין מחיר מחירון לגרסה, משווים למודעות של אותו דגם ושנתון.</p>"],
     ["ירידת ערך: איך הגיל משפיע על המחיר", "<p>ברוב הרכבים הירידה החדה ביותר בערך היא בשנים הראשונות אחרי העלייה לכביש, ואחר כך הקצב מתמתן. רכב שמגיע לגיל שבו האחריות של היצרן מסתיימת, או שעבר טסט עם קילומטראז׳ גבוה, עשוי לרדת במחיר מהר יותר. ברכב צעיר ההערכה בלוחית מחשבת את הגיל בחודשים, ולכן רכב שעלה לכביש בינואר ורכב שעלה בדצמבר של אותה שנה לא מקבלים אותו שווי. ככל שהרכב מתבגר החודש משפיע פחות, ומגיל שבע קובעת רק שנת הייצור.</p>"],
     ["מה עשוי להעלות או להוריד את המחיר", ul(["<b>מספר הידיים:</b> רכב עם פחות בעלים קודמים נמכר בדרך כלל ביותר.", "<b>סוג הבעלות:</b> רכב שהיה בליסינג או בהשכרה נסע לרוב יותר ומקבל התאמה כלפי מטה.", "<b>קילומטראז׳ ביחס לגיל:</b> מעט ק״מ לגיל מעלה את השווי, הרבה ק״מ מוריד אותו.", "<b>ריקול פתוח או טסט שפג:</b> לא תמיד משנים את המחיר, אבל כדאי לסגור אותם לפני העסקה או להתחשב בהם."])],
     ["איך משתמשים בשווי המשוער בקנייה או במכירה", "<ol class=\"g\"><li>מקלידים את מספר הרישוי ורואים את השווי המשוער ואת הנתונים שמאחוריו.</li><li>מחפשים כמה מודעות של אותו דגם ושנתון עם קילומטראז׳ דומה, ולא מסתמכים על מודעה אחת.</li><li>בודקים באותה בדיקה ריקולים פתוחים, תוקף טסט והיסטוריית בעלות, ומתחשבים בהם במחיר.</li><li>לפני שסוגרים: בדיקה במכון בדיקה מורשה, שרואה את מה שהמאגרים לא רואים.</li></ol>"],
     ["עוד בדיקות", others("value").replace(/^<h2>[^<]*<\/h2>/, "")]],
    [["כמה שווה הרכב שלי?", "מקלידים את מספר הרישוי בלוחית ומקבלים שווי משוער לפי מחיר המחירון, הגיל, הקילומטראז׳ והיסטוריית הבעלות."],
     ["האם זה מחירון רשמי?", "לא. זו הערכה של לוחית לפי נתונים פתוחים, ואינה מחליפה שמאות או מחירון מסחרי."],
     ["איך בודקים מחירון רכב לפי מספר רכב?", "מקלידים את מספר הרכב בלוחית ומקבלים שווי משוער לרכב הספציפי, לפי מחיר המחירון של הגרסה כשהייתה חדשה, הגיל, הקילומטראז׳ והיסטוריית הבעלות. הבדיקה חינמית."],
     ["למה השווי בלוחית שונה מהמחיר במודעות?", "במודעות מופיע מחיר מבוקש ולא מחיר עסקה, והמאגרים לא יודעים על מצב מכני, תאונות ותוספות. כדאי להשוות לכמה מודעות של אותו דגם ושנתון."],
     ["האם ליסינג או השכרה קודמים משפיעים על המחיר?", "ייתכן. בהערכה של לוחית, רכב שהיה בליסינג או בהשכרה מקבל התאמה כלפי מטה, כי רכבים כאלה נוסעים לרוב יותר."]]);
  // 6. class-action settlements, listed from the app's own data
  {
    const now = new Date();
    const act = stlUnique(SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < now)));
    const okN = stlCount(act.filter(s => s.st === "ok")), waitN = stlCount(act.filter(s => s.st !== "ok"));   // only approved settlements count as active ones; pending ones are listed but not counted
    const rows = act.map(s => ({b: stlMakers(s).join(", "), s})).sort((a, b) => a.b.localeCompare(b.b, "he"));
    page("check/settlements/", "הסדרי פשרה לרכב: רשימה מעודכנת ובדיקה לפי מספר | לוחית", `${okN} הסדרי פשרה מאושרים של יבואני רכב בישראל, ועוד ${waitN} שממתינים לאישור: מה ההטבה, לאילו דגמים ושנתונים, ועד מתי. בודקים לפי מספר רישוי אם הסדר עשוי לחול על הרכב.`,
      [["הסדרי פשרה לרכב"]], "הסדרי פשרה לרכב",
      `<p>הסדר פשרה בתובענה ייצוגית מחייב לפעמים את היבואן לתקן את הרכב, להאריך אחריות או לתת זיכוי לבעלי דגמים מסוימים. רוב הבעלים לא יודעים שההסדר קיים. בלוחית מקלידים מספר רישוי ורואים אילו הסדרים עשויים לחול על הרכב.</p>${form("בדיקת הסדרי פשרה לפי מספר רישוי", true)}`,
      [[`ההסדרים: ${okN} מאושרים, ${waitN} ממתינים לאישור`, `<p class="muted">לפי הודעות היבואנים והעיתונות${STL_CHECKED ? `, נבדק לאחרונה ב-${STL_CHECKED}` : ""}. ${STL_WHO} תאריך סיום מופיע רק כשהוא ידוע: בהסדר שממתין לאישור הוא עוד לא נקבע, ובחלק מההסדרים הוא תלוי ברכב עצמו.</p>${rows.map(({b, s}) => `<div class="card"><b>${esc(b)}: ${esc(s.t)}</b> <span class="muted">${s.st === "ok" ? "אושר" : "ממתין לאישור בית המשפט"}${stlUntil(s) ? ` · עד ${stlUntil(s)}` : ""}</span>${stlCars(s) ? `<p style="margin:6px 0 0">${esc(stlCars(s))}</p>` : ""}<p style="margin:6px 0 0">${esc(s.b)}</p><p class="muted" style="margin:6px 0 0">${oneLine(esc(s.cond))}${s.url ? ` <a href="${esc(s.url)}" rel="noopener nofollow">לפרטים</a>` : ""}</p></div>`).join("")}`],
       ["מה עושים אם הסדר עשוי לחול על הרכב", "<p>פונים ליבואן או למרכז שירות מורשה עם מספר הרישוי והשלדה, ושואלים אם הרכב נכלל בהסדר. שימו לב למועד הסיום: חלק מההסדרים מוגבלים בזמן, ומי שלא פנה בתקופה מאבד את ההטבה.</p>"],
       ["עוד בדיקות", others("settlements").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך יודעים אם יש הסדר פשרה לרכב שלי?", "מקלידים את מספר הרישוי בלוחית ורואים אילו הסדרים עשויים לחול לפי היצרן, הדגם והשנתון. אם הרכב שלכם נכלל בהסדר בודקים מול היבואן, לפי תנאי ההסדר."],
       ["האם צריך עורך דין כדי ליהנות מהסדר פשרה?", "בדרך כלל לא. ההטבה ניתנת דרך היבואן או מרכזי השירות שלו, לפי התנאים שאושרו בבית המשפט."]]);
  }
  // 7. cancelled / off-road
  {
    const hi = offTop(stats);   // the ten of the quarterly article too (magazine-data.mjs)
    const LIC = n => `https://www.gov.il/he/pages/vehicles_licences?chapterIndex=${n}`;   // the ministry's guide to vehicle licences, by chapter
    page("check/off-road/", "רכב שירד מהכביש: בדיקה לפי מספר רישוי | לוחית", "בודקים אם רכב ירד מהכביש (ביטול סופי) או אינו פעיל, לפי מספר הרישוי. מה זה אומר, ואילו דגמים יורדים מהכביש מהר מהממוצע.",
      [["רכב שירד מהכביש"]], "בדיקה אם רכב ירד מהכביש",
      `<p>רכב שבוטל סופית (ירד מהכביש) אינו יכול לנסוע. בדרך כלל זה סופי, ורק במקרים מסוימים משרד התחבורה מאפשר להחזיר אותו לכביש אחרי בדיקת כשירות. לוחית בודקת לפי מספר הרישוי גם את מאגרי הרכבים שבוטלו, ומסמנת רכב לא פעיל בראש התוצאה.</p>${form("בדיקה לפי מספר רישוי")}`,
      [["הורד מהכביש או בוטל סופית: מה ההבדל", ul(["<b>הורדה מהכביש בביקורת:</b> המשטרה או ניידת בטיחות מצאו ברכב ליקוי בטיחותי, והרישיון שלו בוטל. אחרי שמתקנים את הליקוי ועוברים בדיקת כשירות במכון רישוי, הכשירות מתעדכנת במערכת של משרד התחבורה ומותר לנהוג ברכב מיד.", "<b>ביטול סופי:</b> רישום הרכב עצמו בוטל, לבקשת הבעלים או אחרי אובדן גמור. הרכב לא יכול לנסוע, והוא עובר למאגר הרכבים שירדו מהכביש. את זה לוחית מסמנת בראש התוצאה.", "<b>מונית שנמכרה לשימוש פרטי:</b> היא מקבלת מספר רישוי חדש, והמספר הישן מופיע כמבוטל. לכן ייתכן שרכב שהמספר שלו בוטל נוסע היום עם מספר אחר. לפי ספירה שלנו מ-27.12.2026, 61% מהמוניות משנתון 2010 ואילך שהמספר שלהן בוטל רשומות היום עם מספר אחר."]) + `<p class="muted">מקורות: <a href="${LIC(16)}" rel="noopener">ביטול רישיון עקב הורדת הרכב מהכביש, המדריך לרישיון רכב</a> ו<a href="https://www.gov.il/he/service/change-registration-of-taxi-to-private-car" rel="noopener">שינוי ייעוד ממונית לרכב פרטי</a> באתר gov.il, נבדקו ב-27.12.2026.</p>`],
       ["למה זה חשוב", "<p>מספרי רישוי של רכבים שבוטלו עדיין מופיעים במודעות ובמסמכים ישנים. לפני תשלום על רכב, ודאו שהוא פעיל ושיש לו טסט בתוקף. אם הבדיקה מראה שהרכב ירד מהכביש, אל תשלמו לפני שהעניין מתברר.</p>"],
       ["החזרת רכב לכביש: מתי זה אפשרי", `<p>כשהבעלים ביטל את הרישום ורוצה להחזיר את הרכב לכביש, מגישים למשרד הרישוי תצהיר חתום בידי עורך דין שהרכב תקין ושלם על כל חלקיו. אם עבר יותר מחודש מהביטול, צריך גם בדיקה במוסך מורשה לפי תקנה 308, והמוסך נותן אישור על תקינות הרכב.</p>${gov(LIC(18), "ביטול רישיון רכב והחזרה לכשירות, המדריך לרישיון רכב")}`],
       ["הרכב שלכם יורד מהכביש? הרישיון והאגרה", ul(["<b>לא נוסעים ברכב חודש או יותר:</b> אפשר להפקיד את הרישיון במשרד הרישוי, בדואר או באינטרנט, ולקבל בחזרה את האגרה על תקופת ההפקדה. הכסף מגיע לחשבון הבנק תוך 45 יום.", "<b>הרכב יורד לתמיד:</b> מבטלים את הרישום. מהרגע שהוא בוטל אסור לנסוע ברכב. אם נשארו לרישיון 30 יום או יותר, מקבלים בחזרה חלק מהאגרה. אי אפשר לבטל רכב שרשום עליו שעבוד או עיקול.", "<b>אובדן גמור:</b> כשהשמאי קובע שהנזק הגולמי גבוה מ-60 אחוז משווי הרכב, או שהרכב יצא מכלל שימוש, הוא מדווח לרשות הרישוי תוך 15 יום והיא מבטלת את הרישום."]) + `<p class="muted">מקורות: <a href="https://www.gov.il/he/service/request_to_deposit_vehicle_license" rel="noopener">הפקדת רישיון רכב</a>, <a href="https://www.gov.il/he/service/request_to_cancel_vehicle_registration" rel="noopener">ביטול רישום רכב</a> ו<a href="${LIC(15)}" rel="noopener">רכב באובדן גמור</a> באתר gov.il, נבדקו ב-24.12.2026.</p>`],
       ["כמה רכבים יורדים מהכביש לפי שנתון", `<p>שיעור הרכבים מכל שנתון שירדו מהכביש סופית, מתוך הפעילים והמבוטלים יחד${asOf}. נספרים רכבים פרטיים ומסחריים עד 3.5 טון. מוניות, ורכבים שרק הרישיון שלהם פג, לא נספרים.</p>${table(["שנתון", "ירדו מהכביש"], vint.filter(y => NAT[y].act + NAT[y].off).map(y => [y, (NAT[y].off / (NAT[y].act + NAT[y].off) * 100).toFixed(1) + "%"]))}`],
       ["דגמים שיורדים מהכביש יותר מהממוצע", `<p>ביחס לרכבים מאותם שנתונים. ${OFF_LIST} מוניות לא נספרות. הנתון אינו מסביר למה הרכבים ירדו מהכביש, ומשקף גם החלטות של בעלים, חברות ביטוח ומשווקים.</p>${table(["דגם", "ביחס לממוצע", "רכבים פעילים"], hi.map(s => [mlink(s.m), "פי " + s.offRel.toFixed(1), fmt(s.act)]))}`],
       ["עוד בדיקות", others("off-road").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך יודעים אם רכב ירד מהכביש?", "מקלידים את מספר הרישוי בלוחית. אם הרכב בוטל סופית, זה מופיע בראש התוצאה עם תאריך הביטול כשהוא ידוע."],
       ["אפשר להחזיר לכביש רכב שבוטל סופית?", "לפעמים. כשהבעלים ביטל את הרישום בעצמו, מגישים למשרד הרישוי תצהיר חתום בידי עורך דין שהרכב תקין ושלם. אחרי יותר מחודש מהביטול צריך גם בדיקה במוסך מורשה לפי תקנה 308."],
       ["מה זה רכב שהורד מהכביש?", "רכב שנמצא בו ליקוי בטיחותי בביקורת, או רכב שהרישום שלו בוטל סופית. במקרה הראשון חוזרים לנסוע אחרי תיקון ובדיקה במכון רישוי. במקרה השני הרכב נמחק ממאגר הרכבים הפעילים."]]);
  }
  // 8. the number plate itself: colours, digits, endings, a lost or worn plate (new page 25.12.2026)
  // Sources, read on 24.12.2026: the Traffic Regulations (regs 165, 300 to 303 and the third schedule), the ministry's plate procedure S-23-04 (update 2, 8.9.2025),
  // the ministry's guide to vehicle licences (collectors, diplomats) and the service page of the trade plate; the counts are our own (PLATE above)
  {
    const REGS = encodeURI("https://he.wikisource.org/wiki/תקנות_התעבורה"), PROC = "https://www.gov.il/BlobFolder/policy/procedure-s-23-04/he/" + encodeURIComponent("נוהל מספר S-23-04- עדכון 02 יבוא, ייצור, הטבעה, שיווק, הנפקה ורישום לוחיות זיהוי לכלי רכב.pdf").replace(/%2C/g, ",");
    const half = Math.ceil(PLATE.s7.length / 2), yr7 = x => !x ? "" : x[1] === x[2] ? String(x[1]) : `${x[1]} עד ${x[2]}`;
    page("check/plate/", "לוחית רישוי: מה אומרים הצבע, המספר והסיומת | לוחית", "מה אומר הצבע של לוחית הרישוי, למה יש מספרים של 7 ו-8 ספרות, מאיזו שנה הרכב לפי הסיומת, ומה עושים כשלוחית אבדה, נגנבה או נשחקה.",
      [["לוחית רישוי"]], "לוחית רישוי בישראל: צבעים, מספרים וסיומות",
      `<p>הצבע של לוחית הרישוי אומר לאיזה סוג רכב היא שייכת, הסיומת רומזת מתי הרכב עלה לכביש, והמספר המלא פותח את כל מה שמשרד התחבורה מפרסם על הרכב: דגם ושנה, טסט, ריקולים ובעלויות.</p>${form("בדיקת רכב לפי לוחית רישוי")}`,
      [["מה אומר הצבע של הלוחית", table(["הלוחית", "על איזה רכב"], [
         ["<b>צהובה</b>, ספרות שחורות", "רכב רגיל: פרטי, מסחרי, מונית, משאית או אופנוע"],
         ["<b>צהובה</b> עם פס כחול בצד שמאל", "אותו דבר. בפס יש דגל, IL והמילה ישראל בעברית ובערבית"],
         ["<b>צהובה</b> עם המילים רכב אספנות", "רכב בן 30 שנה או יותר שנרשם כרכב אספנות. בימים א׳ עד ה׳ הוא לא נוסע בין 07:00 ל-09:00, חוץ מחגים"],
         ["<b>לבנה</b>, המילה במבחן וספרות באדום", "רכב בנסיעת מבחן של סוחר, יבואן, מוסך או מכון בדיקה. לידה כתובה השנה שבה הלוחית בתוקף"],
         ["<b>לבנה</b>, ספרות שחורות", "נציגות דיפלומטית או קונסולרית, או ארגון בין-לאומי. גם קורקינט ואופניים חשמליים להשכרה של חברה"],
         ["<b>ירוקה</b>, ספרות שחורות", "טרקטורון או רכב שטח"],
         ["<b>אדומה</b>, ספרות לבנות והאות מ", "משטרת ישראל"],
         ["<b>שחורה</b>, ספרות לבנות והאות צ", "צה״ל"],
         ["<b>כחולה</b>, ספרות לבנות והאותיות מצ", "המשטרה הצבאית"]]).replace(/ class="n"/g, "") + `<p class="muted">מקור: <a href="${REGS}" rel="noopener">תקנות התעבורה</a> (תוספת שלישית, לוחיות זיהוי), נבדק ב-24.12.2026. הלוחיות של המשטרה, הצבא והארגונים הבין-לאומיים מתוארות כפי שהן נראות בכביש, ולא לפי התקנות.</p>`],
       ["למה יש מספרים של 7 ספרות ושל 8 ספרות", `<p>עד אמצע 2017 רכב חדש קיבל מספר של 7 ספרות, שנכתב בקבוצות של 2, 3 ו-2, כמו ${oneLine("76-543-21")}. מיולי 2017 רכבים חדשים מקבלים 8 ספרות, בקבוצות של 3, 2 ו-3. מי שכבר היה לו מספר נשאר איתו. היום ל-${PLATE.eight}% מהרכבים הפרטיים והמסחריים הפעילים יש מספר של 8 ספרות.</p><p>מוניות ממשיכות לקבל 7 ספרות, וכמעט לכולן (${PLATE.taxi26}%) המספר נגמר ב-26.</p>`],
       ["הסיומת של 8 ספרות: מתי הרכב עלה לכביש", `<p>שתי הספרות האחרונות הן הסדרה. בערך כל שנתיים וחצי נפתחת סדרה חדשה, והיא מחליפה את הקודמת בהדרגה, ולכן הסיומת מתאימה לתקופה ולא לשנה אחת. ספרנו את כל הרכבים הפעילים במאגר של משרד התחבורה:</p>${table(["סיומת", "מתי עלו לכביש", "כמה מהם", "רכבים פעילים"], PLATE.s8.map(([e, w, p, n]) => [`<b>${e}</b>`, w, p, fmt(n)]))}<p class="muted">נספר ב-${PLATE.asOf} ממאגר הרכב הפרטי והמסחרי של משרד התחבורה. "כמה מהם" הוא החלק של הרכבים עם אותה סיומת שעלו לכביש בתקופה הזו.</p>`],
       ["הסיומת של 7 ספרות: שנת הייצור", `<p>גם המספרים הישנים חולקו בסדרות, ולכן רוב הסיומות שייכות לתקופה קצרה. ברוב הסיומות יש רכבים של כמה יצרנים, כך שהסיומת לא אומרת מי היצרן. אלה שנות הייצור של 90% מהרכבים הפעילים עם כל סיומת:</p>${table(["סיומת", "שנת ייצור", "סיומת", "שנת ייצור"], Array.from({length: half}, (_, k) => { const a = PLATE.s7[k], b = PLATE.s7[k + half]; return [`<b>${a[0]}</b>`, yr7(a), b ? `<b>${b[0]}</b>` : "", yr7(b)]; }))}<p class="muted">נספר ב-${PLATE.asOf}, לסיומות עם 1,500 רכבים פעילים או יותר. טווח רחב פירושו שהסיומת חולקה בכמה תקופות. לא מצאנו רשימה רשמית של סיומות, ולכן זה רמז בלבד. את השנה המדויקת רואים בבדיקה לפי מספר רישוי.</p>`],
       ["הלוחית אבדה, נגנבה או נשחקה: מה עושים", "<ol class=\"g\"><li><b>אבדה או נגנבה:</b> מודיעים קודם למשטרה ומקבלים אישור על ההודעה. הוא בתוקף כ-30 יום.</li><li><b>מזמינים לוחיות אצל יצרן או מטביע מורשה.</b> אפשר גם בחלק ממכוני הרישוי. מביאים את רישיון הרכב המקורי ותעודת זהות מקורית, ואם אבדה לוחית גם את האישור מהמשטרה.</li><li><b>שולחים מישהו אחר?</b> הוא מביא גם ייפוי כוח מקורי מבעל הרכב.</li><li><b>שתי הלוחיות צריכות להיות זהות,</b> עם פס כחול או בלי. את הישנות משמידים.</li></ol>" + `<p>המחיר לא קבוע בנוהל ומשתנה ממקום למקום, לרוב כמה עשרות שקלים ללוחית (הערכה). לוחית פגומה או דהויה חייבים להחליף: היא צריכה להיות נקייה וקריאה ממרחק של 40 מטר ביום.</p><p class="muted">מקורות: <a href="${PROC}" rel="noopener">נוהל S-23-04 של משרד התחבורה</a> (עדכון 2, 8.9.2025) ו<a href="${REGS}" rel="noopener">תקנות התעבורה</a> 300 עד 303, נבדקו ב-24.12.2026.</p>`],
       ["מה אסור לעשות עם הלוחית", ul(["להסתיר אותה, גם חלקית. הלוחית צריכה להיות נקייה וגלויה, גם כשיש על הרכב מטען או מנשא.", "להוסיף עליה פרטים, לשנות את הצבע שלה או לטשטש אותה.", "להסיר אותה, אלא כדי להחליף. לרכב יש שתי לוחיות, מלפנים ומאחור, ולאופנוע ולגרור יש אחת מאחור."])],
       ["מה אפשר לדעת לפי המספר", `<p>המספר נשאר עם הרכב גם כשהוא מחליף בעלים, ולכן הוא המפתח להיסטוריה שלו. בלוחית רואים לפיו:</p>${ul(TOPICS.filter(([k]) => k !== "plate").map(([k]) => TOPIC_LINE[k]))}<p>את שם הבעלים אי אפשר לדעת: הוא לא מידע פתוח.</p>`]],
      [["באיזו שנה עלה לכביש רכב עם סיומת 03?", "כמעט תמיד בין 2022 ל-2024: כך ב-96% מהרכבים הפעילים עם 8 ספרות וסיומת 03. את התאריך המדויק רואים בבדיקה לפי מספר רישוי."],
       ["מה זו לוחית רישוי אדומה?", "לוחית אדומה עם ספרות לבנות והאות מ שייכת לרכב של משטרת ישראל."],
       ["מה זו לוחית רישוי לבנה?", "לבנה עם ספרות שחורות היא של נציגות דיפלומטית או ארגון בין-לאומי. לבנה עם המילה במבחן באדום היא של סוחר, יבואן, מוסך או מכון בדיקה, לנסיעת מבחן."],
       ["איפה מחליפים לוחית רישוי?", "אצל יצרן או מטביע לוחיות מורשה, וגם בחלק ממכוני הרישוי. מביאים רישיון רכב מקורי ותעודת זהות. אם הלוחית אבדה או נגנבה, מביאים גם אישור על הודעה למשטרה."],
       ["אפשר לבדוק רכב לפי לוחית הרישוי בלבד?", "כן. מקלידים את המספר בלוחית ורואים את הדגם, השנה, תוקף הטסט, הריקולים הפתוחים וסוג הבעלות, בחינם ובלי הרשמה."]]);
  }
  // hub for the topics
  page("check/", "היסטוריית רכב לפי מספר רישוי: כל הבדיקות | לוחית", "מה אפשר לדעת על היסטוריית הרכב לפי מספר רישוי, בחינם: ריקולים, טסט וקילומטראז׳, ידיים ובעלות קודמת, אגרה, שווי משוער, הסדרי פשרה ורכב שירד מהכביש.",
    [["כל הבדיקות"]], "היסטוריית רכב: מה אפשר לבדוק לפי מספר רישוי",
    `<p>בדיקה אחת בלוחית מחזירה את הנתונים של משרד התחבורה על הרכב. ל<a href="${SITE}">בדיקת רכב לפי מספר רישוי</a> מקלידים את המספר בעמוד הראשי או בטופס כאן, ובהמשך מוסבר כל נושא בנפרד.</p>${form()}`,
    [["מה רואים בהיסטוריית הרכב", `<ul class="tp ln">${TOPICS.map(([k]) => `<li>${topicTile(k)}<span>${TOPIC_LINE[k]}</span></li>`).join("")}</ul>`],
     ["מה לא רואים", `<p>תאונות, טיפולים במוסך, תביעות ביטוח ואובדן גמור לא מופיעים במאגרים הפתוחים, וגם לא שעבודים ומשכונות. שעבוד ועיקול שנרשמו במשרד הרישוי מופיעים ברישיון הרכב, משכון בודקים במרשם המשכונות, ואת דוח העבר הביטוחי מזמין בעל הרכב. ב<a href="${SITE}guide/buy-used-car/">מדריך לקנייה בטוחה של רכב יד שנייה</a> מוסבר איך עושים כל אחד מהם.</p>`],
     ["מאיפה המידע", ul(["<b>הנתונים על הרכב:</b> מאגרים פתוחים של משרד התחבורה באתר data.gov.il.", "<b>בעלויות וק״מ:</b> מתפרסמים לרכבים פרטיים שעלו לכביש מינואר 2017. לרכב ישן יותר, וגם לרכב מסחרי, רואים רק את סוג הבעלות הנוכחי.", `<b>ריקולים:</b> ${REC_RULE}`, "<b>שווי ואגרה:</b> הערכה של לוחית לפי הנתונים האלה.", "<b>הסדרי פשרה:</b> הודעות היבואנים והעיתונות."])],
     ["נתונים לפי דגם", `<p>רוצים לבדוק דגם לפני שיש רכב מסוים? ב<a href="${SITE}model/">נתונים לפי דגם</a> רואים כמה רכבים פעילים יש מכל דגם, הק״מ הטיפוסי לפי שנתון וכמה ירדו מהכביש.</p>`]],
    [["איך בודקים היסטוריה של רכב בחינם?", `מקלידים את מספר הרישוי בלוחית. הבדיקה חינמית ובלי הרשמה, והיא מראה ריקולים פתוחים, תוקף טסט, סוג בעלות, שווי משוער ואם הרכב ירד מהכביש, ול${PAST_CAR} גם קילומטראז׳ ורשומות בעלות.`],
     ["האם רואים תאונות לפי מספר רישוי?", "לא. תאונות ותביעות ביטוח לא מופיעות במאגרים הפתוחים. את דוח העבר הביטוחי מזמין בעל הרכב, ואת מצב הרכב בודקים במכון בדיקה."]]);

  // brand pages: every brand with at least two model pages (or a page already published) and a known latin slug
  const by = new Map(); for (const m of models) (by.get(m.brand) || by.set(m.brand, []).get(m.brand)).push(m);
  const brandUrls = {};
  // the last five recalls of the ministry's list for this maker, and where to check one car
  const makerRecalls = label => {
    const [mk, name] = MAKERS.find(x => x[2] === label) || [], rows = byMaker.get(mk) || [], e = importerOf(label); if (!rows.length && !e) return [];
    const first = Math.min(...rows.map(r => Number(r.SHNAT_RECALL)).filter(Boolean)), n = rows.length, now = inYear(mk, YEAR), prev = inYear(mk, YEAR - 1);
    const count = (k, y) => k === 1 ? `אחד מהם ב-${y}` : `${k} מהם ב-${y}`;
    return [[`ריקולים של ${name || label}`, (n ? `<p>${n === 1 ? `ברשימת הריקולים של משרד התחבורה יש ריקול אחד לרכבי ${esc(name)}, מ-${first}.` : `ברשימת הריקולים של משרד התחבורה יש ${fmt(n)} ריקולים שונים לרכבי ${esc(name)} מאז ${first}${prev || now ? `, ${[prev && count(prev, YEAR - 1), now && count(now, YEAR)].filter(Boolean).join(now === 1 ? " ו" : " ו-")}` : ""}.`}${n > 5 ? " אלה החמישה האחרונים:" : ""}</p><ul class="g">${rows.slice(0, 5).map(r => recallItem(r, recallModels(r))).join("")}</ul>` : "") +
      `<p>${n ? "ריקול לדגם לא אומר שרכב מסוים כלול בו. לרכב שלכם:" : `ברשימת הריקולים לפי דגם של משרד התחבורה אין כרגע ריקולים של ${esc(name || label)}, ולכן בודקים את הרכב עצמו:`} <a href="${SITE}check/recall/">בדיקת ריקול לפי מספר רכב</a>${e ? `, ${n ? "או " : "ו"}${importerLink(e, `בדיקה באתר של ${e.name}`)}` : ""}.</p>`]];
  };
  for (const [label, ms] of by) {
    const path = brandPage(label, ms.length); if (!path) continue;
    // act: every car of the brand on the road. off: those of model year FIRST on that left it, as on the model pages; its share is of the cars of the same years (same)
    const whole = brandCars(label), byYear = {};
    if (!whole) for (const e of g.values()) if (makeOf(e.reg) === label) for (const [yr, t] of Object.entries(e.y)) { const s = byYear[yr] ||= {act: 0, off: 0, rec: 0}; s.act += t.act; s.off += t.off; s.rec += t.rc; }
    const fig = whole || brandFigures(byYear, NAT), {act, off, same, peak} = fig, recall = fig.rec / act * 1000;
    const st = stats.filter(s => s.m.brand === label).sort((a, b) => b.act - a.act);
    const rel = r => { const d = Math.round((r - 1) * 100); return Math.abs(d) < 5 ? "בקירוב כמו הממוצע" : `${Math.abs(d)}% ${d < 0 ? "פחות" : "יותר"} מהממוצע`; };
    const lb = brandKey(label);
    const stl = SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < new Date()) && s.mk.source.split("|").some(tk => !/[\\.\[\]()]/.test(tk) && brandKey(brandLabel(tk)) === lb));
    brandUrls[label] = path;
    page(path, `${label} בישראל: דגמים, ריקולים ונתונים | לוחית`, `${label} בישראל לפי נתוני משרד התחבורה: ${whole ? `${fmt(act)} רכבים פעילים, ` : ""}${heList([whole ? "הדגמים הנפוצים" : `הדגמים הנפוצים, עם ${fmt(act)} רכבים פעילים`, ...((byMaker.get((MAKERS.find(x => x[2] === label) || [])[0]) || []).length ? ["הריקולים האחרונים"] : []), ...(stl.length ? ["הסדרי פשרה פעילים"] : [])])}. בדיקת רכב לפי מספר רישוי.`,
      [["כל הדגמים", "model/"], [label]], `${label} בישראל`,
      `<p>${AS_OF ? AS_OF + " " : ""}יש בישראל כ-${fmt(act)} רכבים פעילים ${whole ? "של" : "מהדגמים הנפוצים של"} ${esc(label)}, לפי מאגרי משרד התחבורה. השנתון הנפוץ ביותר הוא ${peak[0]} (${fmt(peak[1])} רכבים).</p>${mbTiles([[fmt(act), "רכבים פעילים", whole ? "בכל הדגמים" : "בדגמים הנפוצים", "car"], [peak[0], "השנתון הנפוץ", `${fmt(peak[1])} רכבים`, "cal"], recall >= 0.5 ? [recall.toFixed(0), "עם ריקול פתוח", "מכל 1,000 רכבים פעילים", "alert"] : null, off ? [(off / (same + off) * 100).toFixed(1) + "%", "ירדו מהכביש סופית", `משנתון ${FIRST} ואילך`, "tow"] : null])}${form(`בדיקת ${label} לפי מספר רישוי`)}`,
      [[`הדגמים של ${label}`, mbMore(st.filter(s => s.rcPer >= 0.5).length * 2 >= st.length ? table(["דגם", "רכבים פעילים", "עם ריקול פתוח ל-1,000"], st.map(s => [mlink(s.m) + mbBar(s.act, st[0].act), fmt(s.act), s.rcPer >= 0.5 ? s.rcPer.toFixed(0) : "–"])) : table(["דגם", "רכבים פעילים"], st.map(s => [mlink(s.m) + mbBar(s.act, st[0].act), fmt(s.act)])), st.length, "הדגמים")],
       [`${label} במספרים`, ul([`${fmt(act)} רכבים פעילים.`, off ? `${fmt(off)} רכבים משנתון ${FIRST} ואילך ירדו מהכביש סופית.` : "", fig.rate === null ? "" : `שיעור הירידה מהכביש הוא ${rel(fig.rate)} בשנתונים המקבילים. ${offLate(fig, rel)}`.trim(), recall >= 0.5 ? recRate(recall.toFixed(0)) : ""].filter(Boolean))],
       ...makerRecalls(label),
       ...(stl.length ? [[`הסדרי פשרה שעשויים לחול על ${label}`, `<p class="muted">לפי הודעות היבואנים והעיתונות${STL_CHECKED ? `, נבדק לאחרונה ב-${STL_CHECKED}` : ""}. ${STL_WHO}</p>` + stlUnique(stl).map(s => `<div class="card"><b>${esc(s.t)}</b> <span class="muted">${s.st === "ok" ? "אושר" : "ממתין לאישור בית המשפט"}</span>${stlCars(s) ? `<p style="margin:6px 0 0">${esc(stlCars(s))}</p>` : ""}<p style="margin:6px 0 0">${esc(s.b)}</p><p class="muted" style="margin:6px 0 0">${oneLine(esc(s.cond))}</p></div>`).join("") + `<p><a href="${SITE}check/settlements/">כל הסדרי הפשרה</a></p>`]] : []),
       ["בדיקות לפי מספר רישוי", pills(TOPICS.map(([k, n]) => `<a href="${SITE}check/${k}/">${esc(n)}</a>`))]],
      [[`כמה רכבים של ${label} יש בישראל?`, `לפי מאגרי משרד התחבורה${asOf}${asOf && ","} כ-${fmt(act)} רכבים פעילים${whole ? "" : " בדגמים הנפוצים"}.`],
       [`מה הדגם הנפוץ של ${label}?`, `${withBrand(st[0].m)}, עם כ-${fmt(st[0].act)} רכבים פעילים.`]], [], artOf(st[0].m));
  }

  // 404: GitHub Pages serves 404.html for any missing path; absolute links because the path is unknown
  fs.writeFileSync("404.html", head("העמוד לא נמצא | לוחית", "העמוד שחיפשתם לא קיים. אפשר לבדוק רכב לפי מספר רישוי או לעבור לנתונים לפי דגם.", SITE, "website", "404").replace(/<meta name="robots"[^>]*>/, "").replace(/<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">') +
    `<div class="stg"><h1>העמוד לא נמצא</h1>${topicTile("")}<p>ייתכן שהקישור ישן או שנפלה בו טעות. אפשר להמשיך מכאן:</p></div>${form()}<h2>לאן עוד</h2>${pills([`<a href="${SITE}model/">נתונים לפי דגם</a>`, `<a href="${SITE}check/">כל הבדיקות לפי מספר רישוי</a>`, `<a href="${SITE}guide/buy-used-car/">מדריך לקונה</a>`, `<a href="${SITE}magazine/">מגזין</a>`])}${foot}`);
  return {out, brandUrls};
}
