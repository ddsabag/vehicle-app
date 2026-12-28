// Search-intent pages (check/<topic>/), brand pages (brand/<slug>/) and 404.html, built by pages.mjs from the same data.
// Every page answers one search intent with its own explanation and data, and starts with a plate form that opens the
// check on the home page (?plate=). No claims beyond what the app itself shows.
import fs from "node:fs";
import {brandLabel, brandKey} from "./brands.mjs";
import {PF_INPUT, plateForm} from "./site-footer.mjs";

export const BRAND_SLUG = {"טויוטה": "toyota", "קיה": "kia", "מזדה": "mazda", "סקודה": "skoda", "יונדאי": "hyundai", "מיצובישי": "mitsubishi", "סיאט": "seat", "פורד": "ford", "הונדה": "honda", "ניסאן": "nissan", "סיטרואן": "citroen", "BYD": "byd", "סוזוקי": "suzuki", "פולקסווגן": "volkswagen", "סובארו": "subaru", "שברולט": "chevrolet", "JAECOO": "jaecoo", "פיג'ו": "peugeot", "טסלה": "tesla", "רנו": "renault", "גילי": "geely", "ג'ילי": "geely", "איסוזו": "isuzu", "דייהטסו": "daihatsu", "צ'רי": "chery", "דאצ'יה": "dacia", "אופל": "opel", "MG": "mg", "אאודי": "audi"};

// a brand page needs two model pages; one already published stays when the brand drops to one model page, so its links and sitemap entry hold
export const brandPage = (label, count) => BRAND_SLUG[label] && (count >= 2 || fs.existsSync(`brand/${BRAND_SLUG[label]}/index.html`)) ? `brand/${BRAND_SLUG[label]}/` : null;

// what a test costs at a licensing institute: set by order, renewed every 1 June and 1 December (Kovetz HaTakanot 12580 of 26.11.2026, gov.il/he/pages/2027-licensing-institute-rates)
const TEST_PRICE = {from: "מ-1 בדצמבר 2026", car: "131.38", ev: "110.69", again: "31.09", againEv: "27.94"};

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
const stlNames = src => { const r = []; for (const tk of String(src || "").replace(/\(\?<?[!=][^)]*\)|\(\?:\^\|\[\^[^\]]*\]\)/g, "").replace(/[()^$]/g, "").split("|")) {
  const n = tk in STL_NAME ? STL_NAME[tk] : /[א-ת\\.\[\]?*+{}]/.test(tk) ? "" : tk;   // a Hebrew spelling only repeats the Latin one beside it
  if (n && !r.includes(n)) r.push(n); } return r; };
const heList = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " ו" + (/^[A-Za-z0-9]/.test(a[a.length - 1]) ? "-" : "") + a[a.length - 1];
const yrsOf = y => !y ? "" : y[0] === y[1] ? String(y[0]) : `${y[0]} עד ${y[1]}`;
// the first line of a settlement's card, "דגמים ושנתונים: טוסון (2015 עד 2020)": the models and model years the entry is about; the years alone when it names no model
const srcOf = r => r && r.source !== undefined ? r.source : r;
export const stlCars = s => {
  const parts = [], sub = s.m && s.m.length ? s.m : [{md: s.md, y: s.y}];
  const text = STL_CARS[s.id] && (s.id !== "mazda-screen" || s.m && s.m.length) ? STL_CARS[s.id] : "";
  if (text) parts.push(text);
  else for (const a of sub) { const md = srcOf(a.md) || srcOf(s.md), but = md ? [] : stlNames(srcOf(a.not) || srcOf(s.not)), n = md ? heList(stlNames(md)) : but.length ? "כל הדגמים" : "", y = yrsOf(a.y || s.y);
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
  const {SITE, head, foot, esc, fmt, models, g, NAT, SETTLEMENTS, STL_CHECKED = "", REC_HZ = "", KM_MAX = 9999, urls, lastmod, MOD, slugOf, MB_CSS = "", mbTiles = () => "", mbMore = t => t} = x;
  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  const form = (label = "בדיקת רכב לפי מספר רישוי", from) => plateForm({label, ...(from ? {trust: ["בחינם", "בלי הרשמה", from]} : {})});   // from: the third trust line, where the page's list or number does not come from the ministry   // product's one plate component (design review 20.12, rec 2)
  const css = "form.pf{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin:14px 0}form.pf .row{display:flex;gap:8px;margin-top:8px}" + PF_INPUT + "form.pf button{border:0;cursor:pointer;font:inherit;font-weight:700}ul.g{padding-inline-start:20px;margin:8px 0}ul.g li{margin:6px 0}";
  const page = (path, title, desc, crumbs, h1, intro, sections, faq, ldExtra = []) => {
    const url = SITE + path;
    const ld = {"@context": "https://schema.org", "@graph": [
      {"@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: "לוחית", item: SITE}, ...crumbs.map(([n, u], i) => u ? {"@type": "ListItem", position: i + 2, name: n, item: SITE + u} : {"@type": "ListItem", position: i + 2, name: n})]},
      ...(faq.length ? [{"@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))}] : []), ...ldExtra]};
    const crumb = `<p class="muted"><a href="${SITE}">לוחית</a> › ${crumbs.map(([n, u]) => u ? `<a href="${SITE}${u}">${esc(n)}</a>` : esc(n)).join(" › ")}</p>`;
    const body = `${head(title, desc, url, "website", path.startsWith("brand/") ? "brand_page" : "check_page").replace("</style>", css + (path.startsWith("brand/") ? MB_CSS : "") + "</style>")}${crumb}<h1>${esc(h1)}</h1>${intro}${sections.map(([h, t]) => `<h2>${esc(h)}</h2>${t}`).join("\n")}${faq.length ? `<h2>שאלות נפוצות</h2>${faq.map(([q, a]) => `<div class="card"><b>${esc(q)}</b><p style="margin:6px 0 0">${esc(a)}</p></div>`).join("")}` : ""}${foot.replace("</body></html>", "" + `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` + "</body></html>")}`;
    fs.mkdirSync(path, {recursive: true}); fs.writeFileSync(path + "index.html", body);
    urls.push(url); lastmod[url] = MOD > "2026-10-15" ? MOD : "2026-10-15"; out.push(url);   // first published 2026-10-15
  };
  const ul = a => `<ul class="g">${a.map(i => `<li>${i}</li>`).join("")}</ul>`;
  const table = (heads, rows) => `<div class="wrap"><table><thead><tr>${heads.map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const mlink = m => `<a href="${SITE}model/${slugOf(m)}/">${esc(String(m.disp).toUpperCase().startsWith(String(m.label).toUpperCase() + " ") ? m.disp : m.label + " " + m.disp)}</a>`;

  // per-model figures used by several pages
  const stats = models.map(m => {
    const ys = Object.entries(m.y); let act = 0, off = 0, rc = 0, rcn = 0, exp = 0;
    for (const [yr, t] of ys) { act += t.act; off += t.off; rc += t.rc; rcn += t.rcn; const n = NAT[yr]; if (n && n.act + n.off) exp += (t.act + t.off) * n.off / (n.act + n.off); }
    return {m, act, off, rcPer: rcn ? rc / rcn * 1000 : 0, offRel: exp >= 30 ? off / exp : null};
  });
  // per-model figures for the data articles (magazine-data.mjs)
  fs.writeFileSync("model/stats.json", JSON.stringify({updated: MOD, models: stats.map(s => ({slug: slugOf(s.m), label: s.m.label, disp: s.m.disp, act: s.act, off: s.off, rcPer: Math.round(s.rcPer * 10) / 10, offRel: s.offRel === null ? null : Math.round(s.offRel * 100) / 100}))}));
  const vint = Object.keys(NAT).filter(y => Number(y) >= 2005 && Number(y) <= new Date().getFullYear()).sort().reverse();
  const kmVint = vint.filter(y => NAT[y].kmn && Number(y) <= KM_MAX);   // only years whose cars have already had their first regular test (KM_MAX in pages.mjs)

  const TOPICS = [
    ["recall", "ריקולים"], ["test", "טסט ותוקף רישיון"], ["owners", "היסטוריית בעלויות"], ["license-fee", "אגרת רישוי"],
    ["value", "שווי רכב"], ["settlements", "הסדרי פשרה"], ["off-road", "רכב שירד מהכביש"]];
  const others = cur => `<h2>עוד בדיקות לפי מספר רישוי</h2><p>${TOPICS.filter(([k]) => k !== cur).map(([k, n]) => `<a href="${SITE}check/${k}/">${esc(n)}</a>`).join(" · ")} · <a href="${SITE}guide/buy-used-car/">מדריך לקונה</a> · <a href="${SITE}check/">כל הבדיקות</a></p>`;
  const src = `<p class="muted">המידע מגיע ממאגרים פתוחים של משרד התחבורה ב-data.gov.il ומתעדכן לפי קצב העדכון שלהם. הוא אינו מחליף נסח רישום רשמי.</p>`;

  // 1. recalls
  {
    const top = stats.filter(s => s.act >= 3000 && s.rcPer > 0).sort((a, b) => b.rcPer - a.rcPer).slice(0, 12);
    page("check/recall/", "בדיקת ריקול לפי מספר רכב | לוחית", "בודקים אם יש לרכב ריקול פתוח לפי מספר הרישוי, בחינם, ממאגר הריקולים של משרד התחבורה. מה זה ריקול, מי מתקן ומה עושים כשיש ריקול פתוח.",
      [["ריקול לפי מספר רכב"]], "בדיקת ריקול לפי מספר רכב",
      `<p>ריקול הוא קריאה של היצרן או היבואן לתקן תקלה שהתגלתה בסדרת רכבים. בלוחית מקלידים את מספר הרישוי ורואים אם רשום לרכב ריקול שעדיין לא טופל, מה הבעיה ואיך פונים ליבואן.</p>${form("בדיקת ריקול לפי מספר רישוי")}`,
      [["מה רואים בבדיקה", ul(["ריקולים פתוחים שרשומים לרכב במאגר הריקולים של משרד התחבורה.", "תיאור התקלה והתיקון כפי שהיבואן מסר.", "קישור לבדיקת הריקולים באתר היבואן, כשיש לו בדיקה כזו.", "באפליקציה: התראה כשמשרד התחבורה רושם ריקול לרכב ששמרתם."])],
       ["מה עושים כשיש ריקול פתוח", `<p>ריקול הוא תיקון שהיבואן מבצע בדרך כלל ללא עלות, במרכז שירות מורשה. מתאמים תור מול היבואן ושומרים את אישור התיקון. לפי תקנות התעבורה, ריקול שלא בוצע תוך שישה חודשים מההודעה מונע חידוש רישיון והעברת בעלות, ולכן כשקונים רכב יד שנייה כדאי לבקש מהמוכר לבצע אותו לפני העסקה או להתחשב בכך במחיר.</p><p class="muted">מקור: <a href="https://www.gov.il/he/service/recall-vehicle" rel="noopener">בירור קריאה חוזרת בטיחותית באתר gov.il</a>, נבדק ב-24.12.2026.</p>`],
       ["הדגמים עם הכי הרבה רכבים עם ריקול פתוח", `<p>כמה מכל 1,000 רכבים פעילים מהדגם עדיין עם ריקול פתוח שלא תוקן, לדגמים עם לפחות 3,000 רכבים על הכביש.${REC_HZ ? ` הנתון נספר מרשימת הריקולים לפי מספר רכב, שכוללת ריקולים שנפתחו עד ${REC_HZ}.` : ""} מספר גבוה אינו אומר שהרכב מסוכן: לרוב הוא אומר שנפתח לדגם ריקול חדש והתיקונים במרכזי השירות עוד נמשכים.</p>${table(["דגם", "עם ריקול פתוח ל-1,000 רכבים", "רכבים פעילים"], top.map(s => [mlink(s.m), s.rcPer.toFixed(0), fmt(s.act)]))}`],
       ["מה הבדיקה לא מראה", (REC_HZ ? `<p>רשימת הריקולים לפי מספר רכב מתעדכנת באיחור, וכרגע היא כוללת ריקולים שנפתחו עד ${REC_HZ}. כשנפתח לדגם ריקול חדש יותר, לוחית מציגה הערה שייתכן שהרכב נכלל בו, ואת הרכב עצמו בודקים באתר היבואן.</p>` : "") + "<p>הבדיקה גם לא מראה ריקולים שהיבואן טרם דיווח עליהם למשרד התחבורה, ותיקונים שנעשו מחוץ לרשת השירות של היבואן. אם יש ספק, אפשר לפנות ליבואן עם מספר השלדה.</p>" + src],
       ["עוד בדיקות", others("recall").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך בודקים ריקול לפי מספר רכב?", "מקלידים את מספר הרישוי בלוחית ורואים את הריקולים הפתוחים שרשומים לרכב במאגר של משרד התחבורה. הבדיקה חינמית."],
       ["מי משלם על תיקון ריקול?", "ריקול הוא תיקון שהיבואן מבצע בדרך כלל ללא עלות, במרכז שירות מורשה שלו."],
       ["האם אפשר לקנות רכב עם ריקול פתוח?", "כן, אבל כדאי לבקש מהמוכר לבצע את הריקול לפני העסקה או להתחשב בכך במחיר. ריקול שלא בוצע תוך שישה חודשים מההודעה מונע חידוש רישיון והעברת בעלות."]]);
  }
  // 2. test and licence validity
  page("check/test/", "מתי הטסט? בדיקת תוקף רישיון רכב לפי מספר | לוחית", "בודקים עד מתי רישיון הרכב בתוקף, מתי היה הטסט האחרון ומה הקילומטראז׳ שנרשם בו, לפי מספר הרישוי. בחינם, ממאגרי משרד התחבורה.",
    [["תוקף טסט לפי מספר רכב"]], "מתי הטסט? תוקף רישיון רכב לפי מספר",
    `<p>במאגר הרכבים של משרד התחבורה רשומים לכל רכב תאריך הטסט האחרון ועד מתי רישיון הרכב בתוקף. בלוחית מקלידים מספר רישוי ורואים את שניהם, יחד עם הקילומטראז׳ שנמדד בטסט.</p>${form("בדיקת טסט לפי מספר רישוי")}`,
    [["מה רואים בבדיקה", ul(["<b>טסט בתוקף עד:</b> התאריך שבו פג רישיון הרכב. כשהוא קרוב או עבר, לוחית מסמנת זאת בראש התוצאה.", "<b>טסט אחרון:</b> מתי הרכב עבר את המבחן השנתי האחרון.", "<b>ק״מ בטסט האחרון:</b> הקילומטראז׳ שנרשם במבחן, וממנו הערכה של נסועה שנתית.", "באפליקציה: תזכורת לפני שהטסט מגיע, וקובץ ליומן."])],
     ["מתי רכב צריך לעבור טסט", ul(["<b>רכב פרטי חדש:</b> הטסט הראשון אחרי שלוש שנים, ומאז פעם בשנה.", "<b>רכב חדש של חברת ליסינג או השכרה:</b> הטסט הראשון אחרי שנתיים, ומאז פעם בשנה.", "<b>רכב בן 15 שנים ומעלה:</b> לפני הטסט צריך אישור ממוסך מורשה שמערכת הבלמים תקינה.", "<b>רכב מיושן, 19 שנים ומעלה משנת הייצור:</b> טסט ואגרה פעמיים בשנה, עם אישור ממוסך מורשה שהרכב תקין."]) + `<p>את הטסט אפשר לעשות עד 60 יום לפני שתוקף הרישיון נגמר, אחרי שמשלמים את אגרת הרישוי. גם רכב חדש שעדיין פטור מטסט משלם אגרה בכל שנה.</p><p class="muted">מקור: <a href="https://www.gov.il/he/pages/vehicles_licences?chapterIndex=13" rel="noopener">מדריך רישיון הרכב של משרד התחבורה</a>, נבדק ב-24.12.2026.</p>`],
     ["למה זה חשוב כשקונים רכב", "<p>טסט בתוקף הוא תנאי להעברת בעלות, ונהיגה ברכב שרישיונו פג אסורה ועלולה לפגוע בכיסוי הביטוחי. הקילומטראז׳ מהטסט עוזר לזהות פער מול מה שמופיע בלוח המחוונים.</p>"],
     ["הקילומטראז׳ הטיפוסי לפי שנתון", `<p>הממוצע בטסט האחרון של הרכבים הפרטיים מאותו שנתון. הטבלה מתחילה בשנתון ${kmVint[0]}: רכב פרטי חדש עובר טסט ראשון רק אחרי שלוש שנים, ולכן לשנתונים צעירים יותר רשום ק״מ בעיקר לרכבי חברות. אם הרכב שאתם בודקים רחוק מאוד מהמספר, שווה לשאול למה.</p>${table(["שנתון", "ק״מ טיפוסי בטסט האחרון"], kmVint.map(y => [y, fmt(Math.round(NAT[y].kmw / NAT[y].kmn / 1000) * 1000)]))}${src}`],
     ["עוד בדיקות", others("test").replace(/^<h2>[^<]*<\/h2>/, "")]],
    [["איך יודעים מתי הטסט של הרכב?", "מקלידים את מספר הרישוי בלוחית ורואים עד מתי רישיון הרכב בתוקף ומתי היה הטסט האחרון, לפי מאגר משרד התחבורה."],
     ["האם אפשר להעביר בעלות על רכב בלי טסט בתוקף?", "לא. אחד התנאים להעברת בעלות הוא רישיון רכב בתוקף, כלומר שהטסט בוצע ואגרת הרישוי שולמה. שני תנאים נוספים: אין על הרכב שעבוד או עיקול, ואין לו ריקול בטיחותי פתוח."],
     ["מאיפה מגיע הקילומטראז׳?", "מהמדידה שנרשמה בטסט האחרון במאגר משרד התחבורה. זה הנתון הרשמי האחרון, ולא בהכרח הקילומטראז׳ היום."],
     ["כמה עולה טסט לרכב?", `המחיר במכון הרישוי מפוקח בצו של המדינה ואינו נקבע בכל מכון לעצמו. ${TEST_PRICE.from}: ${TEST_PRICE.car} ₪ לרכב פרטי ו-${TEST_PRICE.ev} ₪ לרכב פרטי חשמלי. מבחן חוזר עולה ${TEST_PRICE.again} ₪, ולרכב חשמלי ${TEST_PRICE.againEv} ₪. המחירים מתעדכנים פעמיים בשנה, ב-1 ביוני וב-1 בדצמבר. בנפרד משלמים את אגרת הרישוי השנתית, ובלוחית אפשר לראות הערכה שלה לפי מספר הרישוי.`],
     ["מה צריך כדי לחדש את רישיון הרכב?", "בדרך כלל שלושה דברים: לשלם את אגרת הרישוי השנתית, להחזיק ביטוח חובה בתוקף ולעבור טסט במכון רישוי כשהרכב חייב בו."]]);
  // 3. ownership history
  page("check/owners/", "כמה ידיים היו לרכב? בדיקת בעלויות לפי מספר | לוחית", "בודקים כמה ידיים היו לרכב, מתי הוא עבר בעלות ואם היה בליסינג, בהשכרה או אצל סוחר, לפי מספר הרישוי. בחינם, ממאגרי משרד התחבורה.",
    [["היסטוריית בעלויות לפי מספר רכב"]], "כמה ידיים היו לרכב? היסטוריית בעלויות לפי מספר",
    `<p>משרד התחבורה מפרסם את רשומות הבעלות של רכבים שעלו לכביש מינואר 2017: מתי הרכב עבר יד ומה סוג הבעלים (פרטי, ליסינג, השכרה, חברה או סוחר). בלוחית מקלידים מספר רישוי ורואים את הרשימה לפי הסדר, עם ספירת ידיים. לרכב ישן יותר מפורסם רק סוג הבעלות הנוכחי.</p>${form("בדיקת ידיים לפי מספר רישוי")}`,
    [["מה רואים בבדיקה", ul(["כל רשומות הבעלות לפי תאריך, וסוג הבעלים בכל אחת.", "ספירת ידיים שאינה כוללת רשומות של סוחרים.", "סימון כשהרכב היה רכב השכרה או ליסינג.", "באפליקציה: הודעה אם רכב ששמרתם עבר בעלות."])],
     ["איך לקרוא את מספר הידיים", "<p>לא כל רשומה היא בעלים פרטי. רכב שעבר בין חברות ליסינג או אצל סוחר בדרך לקונה יקבל כמה רשומות בלי שמישהו נהג בו בפועל. לכן כדאי להסתכל על סוג הבעלים ולא רק על המספר. רכב שהיה רכב השכרה עבר בין נהגים רבים, ושווה לבדוק אותו יסודית במכון.</p>"],
     ["כמה רשומות בעלות יש לרכב ממוצע", `<p>ממוצע רשומות הבעלות לרכב, לפי שנתון, בכל הרכבים הפרטיים הפעילים. הטבלה מתחילה בשנתון 2017, כי רשומות הבעלות של משרד התחבורה מתחילות בינואר 2017.</p>${table(["שנתון", "רשומות בעלות לרכב"], vint.filter(y => NAT[y].own).map(y => [y, (NAT[y].ow / NAT[y].own).toFixed(1)]))}${src}`],
     ["עוד בדיקות", others("owners").replace(/^<h2>[^<]*<\/h2>/, "")]],
    [["איך בודקים כמה ידיים היו לרכב?", "מקלידים את מספר הרישוי בלוחית ורואים את רשומות הבעלות מהמאגר של משרד התחבורה, לפי הסדר ועם סוג הבעלים. הרשומות קיימות לרכבים שעלו לכביש מינואר 2017."],
     ["האם אפשר לבדוק כמה ידיים היו לרכב ישן?", "לרכב שעלה לכביש לפני 2017 המאגר הפתוח מראה רק את סוג הבעלות הנוכחי, בלי רשימת הבעלים הקודמים. ברכב כזה שואלים את המוכר ומבקשים ממנו מסמכים."],
     ["האם יד 3 אומרת שהיו שלושה נהגים?", "לא בהכרח. רשומות בעלות כוללות גם מעברים בין חברות ליסינג וסוחרים, ולכן מספר הבעלים הפרטיים יכול להיות קטן יותר."],
     ["אפשר לדעת מי היו הבעלים?", "לא. המאגר הפתוח מראה תאריכים וסוג בעלות בלבד, בלי שמות או פרטים מזהים."]]);
  // 4. licence fee, from the app's own fee table
  {
    const FEE = new Function(fs.readFileSync("index.html", "utf8").match(/const FEE_TABLE = \{[\s\S]*?\n\};/)[0] + "\nreturn FEE_TABLE;")();
    const feeSrc = (fs.readFileSync("index.html", "utf8").match(/const FEE_SOURCE = "([^"]+)"/) || [])[1];
    // the ministry sets the four columns by the car's age (up to 3 years, 4 to 6, 7 to 10, over 10; the fees procedure of 4/2026), so the years move
    // by one every 1 January; the amounts change on 1 April
    const colsOf = y => [`${y - 2} עד ${y}`, `${y - 5} עד ${y - 3}`, `${y - 9} עד ${y - 6}`, `${y - 10} ומטה`], FY = Number(today.slice(0, 4)), cols = colsOf(FY);
    // from October people already ask about the next year; from January the section tells what moved
    const ahead = today.slice(5) >= "10-01", NY = ahead ? FY + 1 : FY, nc = colsOf(NY), mv = [NY - 3, NY - 6, NY - 10], ex = [fmt(FEE[1][1] + 135), fmt(FEE[1][0] + 135)];
    const move = [`אגרת רישוי ${NY}: מה ${ahead ? "משתנה" : "השתנה"} ב-1 בינואר`, `<p>האגרה נקבעת לפי גיל הרכב: עד 3 שנים, 4 עד 6, 7 עד 10, ומעל 10. לכן ${ahead ? `ב-1 בינואר ${NY} שנות הייצור שבראש הטבלה זזות בשנה אחת` : `ב-1 בינואר ${NY} זזו שנות הייצור שבראש הטבלה בשנה אחת`}, והסכומים עצמם מתעדכנים ב-1 באפריל. ${ahead ? "העמודות יהיו" : "העמודות עכשיו הן"} ${nc[0]}, ${nc[1]}, ${nc[2]} ו-${nc[3]}.</p><p>רכבים משנות הייצור ${mv[0]}, ${mv[1]} ו-${mv[2]} ${ahead ? "עוברים" : "עברו"} לעמודה זולה יותר. למשל, רכב משנת ${mv[0]} בקבוצת מחיר 1 ${ahead ? "ישלם" : "משלם"} ${ex[0]} ₪ במקום ${ex[1]} ₪.</p>`];
    page("check/license-fee/", `בדיקת אגרת רישוי לפי מספר רכב: טבלת ${FY} | לוחית`, `אגרת רישוי לפי מספר רכב: מקלידים מספר רישוי ומקבלים הערכה של האגרה השנתית לפי קבוצת המחיר ושנת הייצור, עם טבלת ${FY} לרכב פרטי. בדקו עכשיו את הרכב שלכם בחינם.`,
      [["אגרת רישוי לפי מספר רכב"]], "אגרת רישוי לפי מספר רכב",
      `<p>אגרת הרישוי השנתית לרכב פרטי נקבעת לפי קבוצת המחיר של הדגם (1 עד 7) ולפי שנת הייצור. בלוחית מקלידים מספר רישוי ומקבלים הערכה של האגרה השנתית לרכב הזה, בכרטיס "רישוי וטסט".</p>${form("חישוב אגרה לפי מספר רישוי")}`,
      [[`טבלת אגרת רישוי ${FY} לרכב פרטי (₪)`, `<p>הסכומים בתוקף מ-1 באפריל 2026, וכוללים תוספת של 135 ₪ לתאגיד השידור שנגבית יחד עם האגרה. לא כולל הנחות.</p>${table(["קבוצת מחיר", ...cols], Object.entries(FEE).map(([gp, a]) => [gp, ...a.map(v => fmt(v + 135))]))}${feeSrc ? `<p class="muted">מקור: <a href="${feeSrc}" rel="noopener">דף האגרות של משרד התחבורה</a>. הסכומים מתעדכנים ב-1 באפריל.</p>` : ""}`],
       move,
       ["תשלום אגרת רישוי: איך משלמים ועד מתי", `<div class="card"><p style="margin:0">משלמים לפני שתוקף הרישיון פג. אפשר לשלם החל מ-60 יום לפני סוף התוקף, ולא צריך לחכות לטופס שמגיע בדואר.</p>${ul(["באזור האישי הממשלתי או באתר משרד התחבורה", "ב-Apple Pay או ב-Google Pay", "במוקד הטלפוני של משרד התחבורה, 4515*. התשלום הממוחשב פועל 24 שעות ביממה", "בעמדות שירות עצמי בסניפי שירות ממשלתיים", "בסניפי דואר ישראל", "בהעברה בנקאית דרך שירות התשלומים הממשלתי"])}<p style="margin:0">בכרטיס אשראי אפשר לחלק את התשלום לעד 12 תשלומים. הסכום הקובע הוא הסכום שבמערכת, ולא זה שבטופס שהגיע בדואר. הרישיון החדש נכנס לתוקף רק אחרי שהאגרה שולמה במלואה והרכב עבר טסט, ואת הטסט אפשר לעשות רק אחרי שהתשלום נקלט.</p><p class="muted" style="margin:8px 0 0">מקור: <a href="https://www.gov.il/he/service/car_licence_renewal" rel="noopener">חידוש רישיון רכב באתר gov.il</a>, נבדק ב-24.12.2026.</p></div>`],
       ["איך יודעים מה קבוצת המחיר", "<p>קבוצת המחיר רשומה במאגר הדגמים של משרד התחבורה לכל גרסה. היא נקבעת לפי מחיר הרכב כשהיה חדש, ולא לפי השווי שלו היום. לוחית מחשבת ממנה את האגרה, ומציגה אותה בכרטיס \"רישוי וטסט\" בסקירת הרכב.</p>"],
       ["עוד בדיקות", others("license-fee").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["כמה עולה אגרת רישוי לרכב פרטי?", "תלוי בקבוצת המחיר ובשנת הייצור. ב-" + FY + " הטווח הוא בערך מ-" + fmt(Math.min(...Object.values(FEE).flat()) + 135) + " עד " + fmt(Math.max(...Object.values(FEE).flat()) + 135) + " ₪ בשנה, לפי הטבלה בעמוד."],
       ["איך בודקים אגרת רישוי לפי מספר רכב?", "מקלידים את מספר הרישוי בלוחית ומקבלים הערכה של האגרה השנתית לרכב הזה, לפי קבוצת המחיר ושנת הייצור שלו."],
       ["האם האגרה יורדת כשהרכב מתיישן?", "כן. לרכב ישן יותר באותה קבוצת מחיר יש אגרה נמוכה יותר, כפי שרואים בעמודות הטבלה."],
       ["כמה עולה רישיון רכב לשנה?", "לרכב פרטי, האגרה השנתית ב-" + FY + " היא בערך " + fmt(Math.min(...Object.values(FEE).flat()) + 135) + " עד " + fmt(Math.max(...Object.values(FEE).flat()) + 135) + " ₪, לפי קבוצת המחיר ושנת הייצור. רכב חדש בקבוצת מחיר גבוהה משלם יותר."],
       ["כמה עולה לחדש רישיון רכב?", "חידוש הרישיון כולל את אגרת הרישוי השנתית שבטבלה, ואם הרכב חייב בטסט, גם את התשלום במכון הרישוי, שמחירו מפוקח בצו (לרכב פרטי " + TEST_PRICE.car + " ₪ ולרכב חשמלי " + TEST_PRICE.ev + " ₪, " + TEST_PRICE.from + "). בנוסף צריך ביטוח חובה בתוקף."]]);
  }
  // 5. value estimate
  page("check/value/", "מחירון רכב לפי מספר רישוי: כמה שווה הרכב (הערכה) | לוחית", "כמה שווה הרכב? מקלידים מספר רישוי ומקבלים בחינם שווי משוער לרכב עצמו, לפי מחיר המחירון כשהיה חדש, הגיל, הקילומטראז׳ והבעלות הקודמת.",
    [["מחירון רכב לפי מספר רישוי"]], "מחירון רכב לפי מספר רישוי: כמה שווה הרכב?",
    `<p>לוחית מחשבת שווי משוער לרכב יד שנייה לפי מה שידוע עליו במאגרים: מחיר המחירון של הגרסה כשהייתה חדשה, הגיל, הקילומטראז׳ מהטסט האחרון וסוג הבעלות הקודמת. זו הערכה, לא מחירון רשמי.</p>${form("הערכת שווי לפי מספר רישוי", "הערכה של לוחית")}`,
    [["איך ההערכה מחושבת", ul(["<b>נקודת המוצא:</b> מחיר המחירון של משרד התחבורה לגרסה המדויקת.", "<b>ירידת ערך לפי גיל:</b> עקומה ממוצעת שבה השנה הראשונה תלולה יותר. רכבים חשמליים ורכבי יוקרה מאבדים ערך מהר יותר.", "<b>היסטוריה:</b> רכב שהיה בליסינג או בהשכרה מקבל התאמה כלפי מטה.", "<b>קילומטראז׳:</b> לפי הק״מ בטסט האחרון ביחס לרכב ממוצע באותו גיל.", "ההערכה כוילה מול מחירי יד שנייה של מאות גרסאות רכב."])],
     ["למה זו הערכה בלבד", "<p>המאגרים לא יודעים על מצב מכני, תאונות, תוספות או ביקוש מקומי. השתמשו בשווי המשוער כנקודת התחלה למשא ומתן והשוו למודעות של אותו דגם ושנתון.</p>"],
     ["מחירון רכב לפי מספר רכב: מה ההבדל בין מחירון לשווי", "<p>מחירון רכב הוא בדרך כלל טבלה לפי דגם, שנתון ומספר ידיים, ולכן הוא נותן מחיר אחד לכל הרכבים שנכנסים לאותה שורה. כשמקלידים מספר רכב, ההערכה יורדת לרמת הרכב עצמו: הגרסה שרשומה במשרד התחבורה, הגיל (ברכב צעיר גם חודש העלייה לכביש), הקילומטראז׳ בטסט האחרון וסוג הבעלות הקודמת. לכן שני רכבים מאותו דגם ושנתון יכולים לקבל שווי משוער שונה.</p>"],
     ["ירידת ערך: איך הגיל משפיע על המחיר", "<p>ברוב הרכבים הירידה החדה ביותר בערך היא בשנים הראשונות אחרי העלייה לכביש, ואחר כך הקצב מתמתן. רכב שמגיע לגיל שבו האחריות של היצרן מסתיימת, או שעבר טסט עם קילומטראז׳ גבוה, עשוי לרדת במחיר מהר יותר. ברכב צעיר ההערכה בלוחית מחשבת את הגיל בחודשים, ולכן רכב שעלה לכביש בינואר ורכב שעלה בדצמבר של אותה שנה לא מקבלים אותו שווי. ככל שהרכב מתבגר החודש משפיע פחות, ומגיל שבע קובעת רק שנת הייצור.</p>"],
     ["מה עשוי להעלות או להוריד את המחיר", ul(["<b>מספר הידיים:</b> רכב עם פחות בעלים קודמים נמכר בדרך כלל ביותר.", "<b>סוג הבעלות:</b> רכב שהיה בליסינג או בהשכרה נסע לרוב יותר ומקבל התאמה כלפי מטה.", "<b>קילומטראז׳ ביחס לגיל:</b> מעט ק״מ לגיל מעלה את השווי, הרבה ק״מ מוריד אותו.", "<b>ריקול פתוח או טסט שפג:</b> לא תמיד משנים את המחיר, אבל כדאי לסגור אותם לפני העסקה או להתחשב בהם.", "<b>מה שהמאגרים לא רואים:</b> תאונות, מצב מכני, תוספות וצבע. אלה נבדקים רק בבדיקה במכון."])],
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
      `<p>הסדר פשרה בתובענה ייצוגית מחייב לפעמים את היבואן לתקן תקלה, להאריך אחריות או לתת זיכוי לבעלי דגמים מסוימים. רוב הבעלים לא יודעים שההסדר קיים. בלוחית מקלידים מספר רישוי ורואים אילו הסדרים עשויים לחול על הרכב.</p>${form("בדיקת הסדרי פשרה לפי מספר רישוי", "לפי הודעות היבואנים והעיתונות")}`,
      [[`ההסדרים: ${okN} מאושרים, ${waitN} ממתינים לאישור`, `<p class="muted">לפי הודעות היבואנים והעיתונות${STL_CHECKED ? `, נבדק לאחרונה ב-${STL_CHECKED}` : ""}. אם הסדר חל על רכב מסוים תלוי בשנתון, בגרסה ולפעמים במספר השלדה. תאריך סיום מופיע רק כשהוא ידוע: בהסדר שממתין לאישור הוא עוד לא נקבע, ובחלק מההסדרים הוא תלוי ברכב עצמו. הרשימה אינה מקיפה ואינה ייעוץ משפטי.</p>${rows.map(({b, s}) => `<div class="card"><b>${esc(b)}: ${esc(s.t)}</b> <span class="muted">${s.st === "ok" ? "אושר" : "ממתין לאישור בית המשפט"}${stlUntil(s) ? ` · עד ${stlUntil(s)}` : ""}</span>${stlCars(s) ? `<p style="margin:6px 0 0">${esc(stlCars(s))}</p>` : ""}<p style="margin:6px 0 0">${esc(s.b)}</p><p class="muted" style="margin:6px 0 0">${esc(s.cond)}${s.url ? ` <a href="${esc(s.url)}" rel="noopener nofollow">לפרטים</a>` : ""}</p></div>`).join("")}`],
       ["מה עושים אם הסדר עשוי לחול על הרכב", "<p>פונים ליבואן או למרכז שירות מורשה עם מספר הרישוי והשלדה, ושואלים אם הרכב נכלל בהסדר. שימו לב למועד הסיום: חלק מההסדרים מוגבלים בזמן, ומי שלא פנה בתקופה מאבד את ההטבה.</p>"],
       ["עוד בדיקות", others("settlements").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך יודעים אם יש הסדר פשרה לרכב שלי?", "מקלידים את מספר הרישוי בלוחית ורואים אילו הסדרים עשויים לחול לפי היצרן, הדגם והשנתון. אם הרכב שלכם נכלל בהסדר בודקים מול היבואן, לפי תנאי ההסדר."],
       ["האם צריך עורך דין כדי ליהנות מהסדר פשרה?", "בדרך כלל לא. ההטבה ניתנת דרך היבואן או מרכזי השירות שלו, לפי התנאים שאושרו בבית המשפט."]]);
  }
  // 7. cancelled / off-road
  {
    const hi = stats.filter(s => s.offRel !== null && s.act >= 3000).sort((a, b) => b.offRel - a.offRel).slice(0, 10);
    page("check/off-road/", "רכב שירד מהכביש: בדיקה לפי מספר רישוי | לוחית", "בודקים אם רכב ירד מהכביש (ביטול סופי) או אינו פעיל, לפי מספר הרישוי. מה זה אומר, ואילו דגמים יורדים מהכביש מהר מהממוצע.",
      [["רכב שירד מהכביש"]], "בדיקה אם רכב ירד מהכביש",
      `<p>רכב שבוטל סופית (ירד מהכביש) אינו יכול לנסוע. בדרך כלל זה סופי, ורק במקרים מסוימים משרד התחבורה מאפשר להחזיר אותו לכביש אחרי בדיקת כשירות. לוחית בודקת לפי מספר הרישוי גם את מאגרי הרכבים שבוטלו, ומסמנת רכב לא פעיל בראש התוצאה.</p>${form("בדיקה לפי מספר רישוי")}`,
      [["למה זה חשוב", "<p>מספרי רישוי של רכבים שבוטלו עדיין מופיעים במודעות ובמסמכים ישנים. לפני תשלום על רכב, ודאו שהוא פעיל ושיש לו טסט בתוקף. אם הבדיקה מראה שהרכב ירד מהכביש, אל תשלמו לפני שהעניין מתברר.</p>"],
       ["כמה רכבים יורדים מהכביש לפי שנתון", `<p>שיעור הרכבים הפרטיים מכל שנתון שכבר ירדו מהכביש.</p>${table(["שנתון", "ירדו מהכביש"], vint.filter(y => NAT[y].act + NAT[y].off).map(y => [y, (NAT[y].off / (NAT[y].act + NAT[y].off) * 100).toFixed(1) + "%"]))}`],
       ["דגמים שיורדים מהכביש יותר מהממוצע", `<p>ביחס לרכבים מאותם שנתונים, לדגמים עם לפחות 3,000 רכבים פעילים. דגם ותיק לא נראה כאן גרוע רק בגלל הגיל.</p>${table(["דגם", "ביחס לממוצע", "רכבים פעילים"], hi.map(s => [mlink(s.m), "פי " + s.offRel.toFixed(1), fmt(s.act)]))}${src}`],
       ["עוד בדיקות", others("off-road").replace(/^<h2>[^<]*<\/h2>/, "")]],
      [["איך יודעים אם רכב ירד מהכביש?", "מקלידים את מספר הרישוי בלוחית. אם הרכב בוטל סופית, זה מופיע בראש התוצאה עם תאריך הביטול כשהוא ידוע."],
       ["אפשר להחזיר לכביש רכב שבוטל סופית?", "בדרך כלל לא. ביטול סופי מוריד את הרכב מהמרשם. במקרים מסוימים, למשל כשהבעלים ביטל את הרישום בעצמו, משרד התחבורה מאפשר להחזיר את הרכב לכביש אחרי בדיקת כשירות במוסך מורשה ותשלום האגרה."]]);
  }
  // hub for the topics
  page("check/", "היסטוריית רכב לפי מספר רישוי: כל הבדיקות | לוחית", "מה אפשר לדעת על היסטוריית הרכב לפי מספר רישוי, בחינם: ריקולים, טסט וקילומטראז׳, ידיים ובעלות קודמת, אגרה, שווי משוער, הסדרי פשרה ורכב שירד מהכביש.",
    [["כל הבדיקות"]], "היסטוריית רכב: מה אפשר לבדוק לפי מספר רישוי",
    `<p>בדיקה אחת בלוחית מחזירה את הנתונים של משרד התחבורה על הרכב. ל<a href="${SITE}">בדיקת רכב לפי מספר רישוי</a> מקלידים את המספר בעמוד הראשי או בטופס כאן, ובהמשך מוסבר כל נושא בנפרד.</p>${form()}`,
    [["הבדיקות", ul(TOPICS.map(([k, n]) => `<a href="${SITE}check/${k}/">${esc(n)}</a>`).concat([`<a href="${SITE}guide/buy-used-car/">מדריך לקנייה בטוחה של רכב יד שנייה</a>`, `<a href="${SITE}model/">נתונים לפי דגם</a>`]))]], []);

  // brand pages: every brand with at least two model pages (or a page already published) and a known latin slug
  const by = new Map(); for (const m of models) (by.get(m.label) || by.set(m.label, []).get(m.label)).push(m);
  const brandUrls = {};
  for (const [label, ms] of by) {
    const path = brandPage(label, ms.length); if (!path) continue;
    const all = [...g.values()].filter(e => brandLabel(e.make) === label);
    let act = 0, off = 0, rc = 0, rcn = 0, exp = 0; const years = {};
    for (const e of all) for (const [yr, t] of Object.entries(e.y)) { act += t.act; off += t.off; rc += t.rc; rcn += t.rcn; years[yr] = (years[yr] || 0) + t.act; const n = NAT[yr]; if (n && n.act + n.off) exp += (t.act + t.off) * n.off / (n.act + n.off); }
    const st = stats.filter(s => s.m.label === label).sort((a, b) => b.act - a.act);
    const offRel = exp >= 30 ? off / exp : null;
    const rel = r => { const d = Math.round((r - 1) * 100); return Math.abs(d) < 5 ? "בקירוב כמו הממוצע" : `${Math.abs(d)}% ${d < 0 ? "פחות" : "יותר"} מהממוצע`; };
    const lb = brandKey(label);
    const stl = SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < new Date()) && s.mk.source.split("|").some(tk => !/[\\.\[\]()]/.test(tk) && brandKey(brandLabel(tk)) === lb));
    const peak = Object.entries(years).sort((a, b) => b[1] - a[1])[0];
    brandUrls[label] = path;
    page(path, `${label} בישראל: דגמים, ריקולים ונתונים | לוחית`, `${label} בישראל לפי נתוני משרד התחבורה: ${fmt(act)} רכבים פעילים, הדגמים הנפוצים, ריקולים לכל 1,000 רכבים${stl.length ? " והסדרי פשרה פעילים" : ""}. בדיקת רכב לפי מספר רישוי.`,
      [["כל הדגמים", "model/"], [label]], `${label} בישראל`,
      `<p>לפי מאגרי משרד התחבורה יש בישראל כ-${fmt(act)} רכבים פעילים של ${esc(label)}. השנתון הנפוץ ביותר הוא ${peak[0]} (${fmt(peak[1])} רכבים).</p>${mbTiles([[fmt(act), "רכבים פעילים", "בכל הדגמים"], [peak[0], "השנתון הנפוץ", `${fmt(peak[1])} רכבים`], rcn && rc / rcn * 1000 >= 0.5 ? [(rc / rcn * 1000).toFixed(0), "עם ריקול פתוח", "מכל 1,000 רכבים פעילים"] : null, act + off ? [(off / (act + off) * 100).toFixed(1) + "%", "ירדו מהכביש", "מכל מה שנרשם"] : null])}${form(`בדיקת ${label} לפי מספר רישוי`)}`,
      [[`הדגמים של ${label}`, mbMore(st.filter(s => s.rcPer >= 0.5).length * 2 >= st.length ? table(["דגם", "רכבים פעילים", "עם ריקול פתוח ל-1,000"], st.map(s => [mlink(s.m), fmt(s.act), s.rcPer >= 0.5 ? s.rcPer.toFixed(0) : "–"])) : table(["דגם", "רכבים פעילים"], st.map(s => [mlink(s.m), fmt(s.act)])), st.length, "הדגמים")],
       [`${label} במספרים`, ul([`${fmt(act)} רכבים פעילים ו-${fmt(off)} שירדו מהכביש.`, offRel === null ? "" : `שיעור הירידה מהכביש: ${rel(offRel)} בשנתונים המקבילים.`, rcn && rc / rcn * 1000 >= 0.5 ? `כ-${(rc / rcn * 1000).toFixed(0)} מכל 1,000 רכבים פעילים עם ריקול פתוח שעדיין לא תוקן${REC_HZ ? ` (לפי רשימת הריקולים לפי מספר רכב של משרד התחבורה, שכוללת ריקולים שנפתחו עד ${REC_HZ})` : ""}.` : ""].filter(Boolean))],
       ...(stl.length ? [[`הסדרי פשרה שעשויים לחול על ${label}`, stlUnique(stl).map(s => `<div class="card"><b>${esc(s.t)}</b> <span class="muted">${s.st === "ok" ? "אושר" : "ממתין לאישור בית המשפט"}</span>${stlCars(s) ? `<p style="margin:6px 0 0">${esc(stlCars(s))}</p>` : ""}<p style="margin:6px 0 0">${esc(s.b)}</p><p class="muted" style="margin:6px 0 0">${esc(s.cond)}</p></div>`).join("") + `<p><a href="${SITE}check/settlements/">כל הסדרי הפשרה</a></p>`]] : []),
       ["בדיקות לפי מספר רישוי", `<p>${TOPICS.map(([k, n]) => `<a href="${SITE}check/${k}/">${esc(n)}</a>`).join(" · ")}</p>`]],
      [[`כמה רכבים של ${label} יש בישראל?`, `לפי מאגרי משרד התחבורה כ-${fmt(act)} רכבים פעילים.`],
       [`מה הדגם הנפוץ של ${label}?`, `${st[0].m.label} ${st[0].m.disp}, עם כ-${fmt(st[0].act)} רכבים פעילים.`]]);
  }

  // 404: GitHub Pages serves 404.html for any missing path; absolute links because the path is unknown
  fs.writeFileSync("404.html", head("העמוד לא נמצא | לוחית", "העמוד שחיפשתם לא קיים. אפשר לבדוק רכב לפי מספר רישוי או לעבור לנתונים לפי דגם.", SITE, "website", "404").replace(/<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">').replace("</style>", css + "</style>") +
    `<h1>העמוד לא נמצא</h1><p>ייתכן שהקישור ישן או שנפלה בו טעות. אפשר להמשיך מכאן:</p>${form()}<h2>לאן עוד</h2><p><a href="${SITE}model/">נתונים לפי דגם</a> · <a href="${SITE}check/">כל הבדיקות לפי מספר רישוי</a> · <a href="${SITE}guide/buy-used-car/">מדריך לקונה</a> · <a href="${SITE}magazine/">מגזין</a></p>${foot}`);
  return {out, brandUrls};
}
