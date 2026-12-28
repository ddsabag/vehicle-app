// Data articles for the magazine beyond the monthly market summary: "recalls" and "offroad", built from model/stats.json
// (written by pages.mjs from modelstats.json and the ministry datasets). Every number in the text comes from that file, no AI prose,
// no causal wording. One article per type per modelstats refresh (slug = type-YYYY-MM of the refresh), so it never repeats.
// Off-road is quarterly (magazine plan, 23.11.2026): it is written only from the January, April, July and October refreshes.
// The page is the shared magazine template (magazine-page.mjs); after a publish every article, the home, the feed and the sitemap are rebuilt.
// run: node .github/scripts/magazine-data.mjs recalls|offroad|newmodels [2026Q2]   (newmodels: a closed calendar quarter, default the latest; PREVIEW=1 writes out/<slug>.html only)
import fs from "node:fs";
import {SITE, esc, article, rebuildAll} from "./magazine-page.mjs";
import {byNewest} from "./posts-order.mjs";
import {pretty, pre, percents, opening} from "./magazine-style.mjs";
import {REC_COUNT, REC_LATE, OFF_LIST} from "./page-words.mjs";
import {offTop} from "./model-versions.mjs";
import {cut, toldCut} from "./model-recalls.mjs";
const TYPE = process.argv[2];
if (!["recalls", "offroad", "newmodels"].includes(TYPE)) { console.error("type must be recalls, offroad or newmodels"); process.exit(1); }
const S = JSON.parse(fs.readFileSync("model/stats.json", "utf8"));
if (!S.updated) { console.error("no update date"); process.exit(2); }
const {newModels, called, tokens} = TYPE === "newmodels" ? await import("./new-models.mjs") : {};
const NM = TYPE === "newmodels" ? await newModels(process.argv.find(a => /^\d{4}Q[1-4]$/.test(a))) : null;
if (NM && !NM.closed) { console.error("quarter not closed yet in the data:", NM.Y, "Q" + NM.Q); process.exit(2); }
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const [Y, Mo] = S.updated.split("-").map(Number), label = NM ? NM.label : `${MONTHS[Mo - 1]} ${Y}`, slug = NM ? NM.slug : `${TYPE}-${Y}-${String(Mo).padStart(2, "0")}`;
if (TYPE === "offroad" && !NM && !process.env.PREVIEW && ![1, 4, 7, 10].includes(Mo)) { console.error(`offroad is quarterly (January, April, July, October refreshes): skipped for the ${S.updated} refresh`); process.exit(2); }
let posts = []; try { posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")); } catch {}
if (!process.env.PREVIEW && posts.some(p => p.slug === slug)) { console.error("already published:", slug); process.exit(2); }
const fmt = n => Math.round(n).toLocaleString("en-US");
const nameOf = m => pretty(m.name);   // the name of its model page (withBrand in pages.mjs)
const big = S.models.filter(m => m.act >= 3000);
const published = new Date().toISOString().slice(0, 10);

// ---- content per type
let title, lead, tag, rows, unit, tldr, faq, sections, intro, listTitle, listHtml, listNote = "", recallTo = 0;
// ---- the recalls newly in the ministry's register: CAT_DIR/r/<maker code>.json (catalog-data branch, as the model pages read them). The
// register gives no opening date, so "new" is by RECALL_ID: above the highest id of the last recalls article (posts.json recall_to); the
// first time, the newest of this year. One entry per campaign wording (the same recall under two importers is one entry), at most 12 in full.
const MAKER_HE = {"ALFA ROMEO": "אלפא רומיאו", AUDI: "אאודי", BMW: "ב.מ.וו", BYD: "BYD", CADILLAC: "קדילק", CHEVROLET: "שברולט", CHERY: "צ'רי", CITROEN: "סיטרואן", CUPRA: "קופרה", DACIA: "דאצ'יה", DODGE: "דודג'", FIAT: "פיאט",
  "FIAT PROFESSIONAL": "פיאט", FORD: "פורד", GEELY: "ג'ילי", HONDA: "הונדה", HYUNDAI: "יונדאי", IVECO: "איווקו", JAGUAR: "יגואר", JEEP: "ג'יפ", KIA: "קיה", "LAND ROVER": "לנד רובר", LEXUS: "לקסוס", MAZDA: "מאזדה",
  "MERCEDES BENZ": "מרצדס", MG: "MG", MINI: "מיני", MITSUBISHI: "מיצובישי", NISSAN: "ניסאן", OPEL: "אופל", PEUGEOT: "פיג'ו", PORSCHE: "פורשה", RAM: "ראם", RENAULT: "רנו", SEAT: "סיאט", SKODA: "סקודה", SUBARU: "סובארו",
  SUZUKI: "סוזוקי", TESLA: "טסלה", TOYOTA: "טויוטה", VOLKSWAGEN: "פולקסווגן", VOLVO: "וולוו"};
// a recall in the words of the model pages (model-recalls.mjs): the register cuts a description at 120 characters, and a cut one ends at a whole word with "…"
const tidy = t => { const x = cut(t); return x.endsWith("…") ? x : x.replace(/[.\s]+$/, "").replace(/(.)$/, "$1."); };
// who repairs: one importer, or two and how many more. The same recall is filed by every importer who brought the car, once by eight of them
const importersOf = a => !a.length ? "" : a.length === 1 ? ` היבואנית: ${a[0]}.` : ` היבואניות: ${a.slice(0, 2).join(", ")}${a.length > 2 ? ` ועוד ${a.length - 2 === 1 ? "אחת" : a.length - 2}` : ""}.`;
const NUM_M = ["", "אחד", "שניים", "שלושה", "ארבעה", "חמישה", "שישה", "שבעה", "שמונה", "תשעה", "עשרה"];
function newRecalls() {
  const dir = process.env.CAT_DIR || "cat-data", out = {list: [], total: 0, max: 0, first: true};
  let all = []; try { for (const f of fs.readdirSync(`${dir}/r`)) if (f.endsWith(".json")) all.push(...(JSON.parse(fs.readFileSync(`${dir}/r/${f}`, "utf8")).rows || [])); } catch { return out; }
  if (!all.length) return out;
  out.max = all.reduce((m, r) => Math.max(m, +r.RECALL_ID || 0), 0);
  const last = posts.reduce((m, p) => Math.max(m, +p.recall_to || 0), 0); out.first = !last;
  const by = new Map();
  for (const r of all) {
    const id = +r.RECALL_ID || 0; if (last ? id <= last : +r.SHNAT_RECALL !== Y) continue;
    if (r.SUG_RECALL !== "תקלה סידרתית בטיחותית" || !tidy(r.TEUR_TAKALA)) continue;
    const k = [r.TOZAR_TEUR, tidy(r.TEUR_TAKALA), r.BUILD_BEGIN_A, r.BUILD_END_A].join("|"), e = by.get(k) || {id, maker: MAKER_HE[r.TOZAR_TEUR] || pretty(r.TOZAR_TEUR), models: new Set(), importers: new Map(), r};
    e.id = Math.max(e.id, id); String(r.DEGEM || "").split(",").map(x => x.trim()).filter(Boolean).forEach(x => e.models.add(pretty(x)));
    const imp = String(r.YEVUAN_TEUR || "").replace(/\s*בע"?מ\s*$/, "").replace(/[.\s]+$/, "").trim(); if (imp) e.importers.set(imp, (e.importers.get(imp) || 0) + 1); by.set(k, e);
  }
  const list = [...by.values()].sort((a, b) => b.id - a.id), take = out.first ? list.slice(0, 12) : list;
  out.total = take.length;
  out.list = take.slice(0, 12).map(e => { const a = String(e.r.BUILD_BEGIN_A || "").slice(0, 4), b = String(e.r.BUILD_END_A || "").slice(0, 4);
    return {maker: e.maker, models: [...e.models].slice(0, 6).join(", ") + (e.models.size > 6 ? " ועוד" : ""), years: a && b ? (a === b ? `שנת ייצור ${a}` : `שנות ייצור ${a} עד ${b}`) : "", defect: tidy(e.r.TEUR_TAKALA),
      fix: String(e.r.OFEN_TIKUN || "").trim() || "לפי הנחיית היבואנית", importers: [...e.importers].sort((x, y) => y[1] - x[1]).map(x => x[0]), system: String(e.r.SUG_TAKALA || "").replace("אליקטרוניקה", "אלקטרוניקה").replace("שילדה", "שלדה").trim()}; });
  return out;
}
if (TYPE === "recalls") {
  // docs/magazine-writing-rules.md, section 7: the piece opens with the recalls newly in the ministry's register (which cars, what the defect
  // is, what the repair is, who the importer is), in the register's own words; the list by open-recall rate comes last, its caveat before it
  rows = big.filter(m => m.rcPer > 0).sort((a, b) => b.rcPer - a.rcPer).slice(0, 10);
  const none = big.filter(m => m.rcPer === 0).length, tot = big.length;
  const NEW = newRecalls();
  tag = "ריקולים"; unit = "רכבים עם ריקול פתוח לכל 1,000";
  const recallCheck = `<a href="${SITE}check/recall/">בדיקת ריקול לפי מספר רכב</a>`;
  if (NEW.list.length) {
    const makers = [...new Set(NEW.list.map(r => r.maker))], shown = makers.slice(0, 3), more = makers.length - shown.length;
    const sysTop = Object.entries(NEW.list.reduce((o, r) => (o[r.system] = (o[r.system] || 0) + 1, o), {})).filter(x => ["בלמים", "כריות אוויר", "חגורות בטיחות", "היגוי ומתלים"].includes(x[0])).sort((a, b) => b[1] - a[1])[0];
    const few = n => n === 2 ? "שני" : NUM_M[n] || n, cnt = n => n === 1 ? "ריקול חדש אחד" : `${few(n)} ריקולים חדשים`, others = n => n === 1 ? "יצרן אחד" : `${few(n)} יצרנים`, one = NEW.total === 1, andList = a => a.length > 1 ? a.slice(0, -1).join(", ") + " " + pre("ו", a[a.length - 1]) : a[0];
    title = `ריקולים חדשים ב${label}: ${more > 0 ? shown.join(", ") + ` ועוד ${others(more)}` : andList(shown)}`;
    if (title.length > 52) title = `ריקולים חדשים ב${label}: ${shown[0]} ועוד ${others(makers.length - 1)}`;
    lead = `${NEW.first ? one ? "זה הריקול האחרון שנוסף" : `אלה ${NEW.total} הריקולים האחרונים שנוספו` : `${cnt(NEW.total)} ${one ? "נוסף" : "נוספו"} מאז הכתבה הקודמת`} לרשימת הריקולים של משרד התחבורה. ${one ? "הוא נוגע" : "הם נוגעים"} לרכבים של ${more > 0 ? shown.join(", ") + " ויצרנים נוספים" : andList(shown)}.${sysTop && sysTop[1] > 1 ? ` ${NUM_M[sysTop[1]] || sysTop[1]} מהם נוגעים ל${sysTop[0]}.` : ""} בכל ריקול התיקון נעשה במרכזי השירות של היבואנית, ללא תשלום.`;
    tldr = [`ברשימת הריקולים של משרד התחבורה ${NEW.total === 1 ? "ריקול חדש אחד" : `${NEW.total} ריקולים חדשים`}, ברכבים של ${more > 0 ? shown.join(", ") + " ועוד" : andList(shown)}.`, "התיקון נעשה במרכז שירות מורשה של היבואנית, ללא תשלום.", "כדי לדעת אם ריקול נוגע לרכב מסוים, בודקים לפי מספר הרישוי."];
    intro = "";
    const item = r => `<h3>${esc(r.maker)} ${esc(r.models)}${r.years ? `, ${esc(r.years)}` : ""}</h3><p>${esc(r.defect)}</p><p class="muted">התיקון: ${esc(r.fix)}.${esc(importersOf(r.importers))}${r.system && r.system !== "אחר" ? ` מערכת: ${esc(r.system)}.` : ""}${toldCut(r.defect) ? " ההנחיה לנהג נקטעה במאגר, שואלים את היבואנית." : ""}</p>`;
    listTitle = "הריקולים החדשים";
    listHtml = `<h2>הריקולים החדשים</h2><p>תיאור הליקוי מובא כלשון רשימת הריקולים של משרד התחבורה, שמקצרת תיאורים ארוכים.</p>${NEW.list.map(item).join("")}${NEW.total > NEW.list.length ? `<p>ברשימה ${NEW.total - NEW.list.length === 1 ? "ריקול חדש אחד נוסף" : `${NEW.total - NEW.list.length} ריקולים חדשים נוספים`}. ${recallCheck}.</p>` : ""}`
      + `<h2>מה עושים כשיש ריקול</h2><p>מתאמים תור במרכז שירות מורשה של היבואנית ושומרים את אישור התיקון. ${REC_LATE} ${recallCheck}.</p>`
      + `<h2>רכבים שעוד ממתינים לתיקון</h2><p>הרשימה הבאה סופרת, לכל דגם, כמה מכל 1,000 רכבים פעילים רשומים עם ריקול שעוד לא תוקן. מספר גבוה אומר שברכבים רבים מהדגם התיקון עדיין לא נעשה, או נעשה ולא דווח. הוא אינו מדד לאמינות. ברשימה ${tot} דגמים עם לפחות 3,000 רכבים על הכביש, וב-${none} מהם לא רשומים רכבים עם ריקול פתוח. ${REC_COUNT} לכן הריקולים החדשים שבכתבה הזאת עוד לא נספרו.</p>`;
    sections = [];
    faq = [[`אילו ריקולים חדשים נרשמו ב${label}?`, `ברשימת הריקולים של משרד התחבורה ${one ? "נוסף ריקול אחד" : "נוספו ריקולים"} לרכבים של ${makers.length > 6 ? makers.slice(0, 6).join(", ") + " ויצרנים נוספים" : andList(makers)}. הפירוט המלא בכתבה.`], ["כמה עולה תיקון של ריקול?", "התיקון נעשה במרכז שירות מורשה של היבואנית, ללא תשלום."], ["איך בודקים אם לרכב יש ריקול?", "מקלידים את מספר הרישוי בלוחית ורואים את הריקולים הפתוחים מהמאגר של משרד התחבורה."]];
  } else {
    title = `ריקולים פתוחים: ${nameOf(rows[0])} בראש הרשימה ב${label}`;
    lead = `לפי מאגרי משרד התחבורה, ${pre("ב", nameOf(rows[0]))} ${rows[0].rcPer.toFixed(0)} מכל 1,000 רכבים פעילים עדיין עם ריקול פתוח, השיעור הגבוה ברשימה. הרשימה כוללת ${tot} דגמים עם לפחות 3,000 רכבים על הכביש, וב-${none} מהם לא רשומים רכבים עם ריקול פתוח.`;
    tldr = [`${rows[0].rcPer.toFixed(0)} מכל 1,000 רכבי ${nameOf(rows[0])} פעילים רשומים עם ריקול שעוד לא תוקן.`, `ב-${none} מתוך ${tot} הדגמים הנפוצים לא רשומים רכבים עם ריקול פתוח.`, "התיקון נעשה במרכז שירות מורשה של היבואנית, ללא תשלום."];
    intro = `הרשימה סופרת, לכל דגם, כמה מכל 1,000 רכבים פעילים רשומים עם ריקול שעוד לא תוקן. ${REC_COUNT} מספר גבוה אומר שברכבים רבים מהדגם התיקון עדיין לא נעשה, או נעשה ולא דווח. הוא אינו מדד לאמינות.`;
    sections = [["מה עושים כשיש ריקול", `<p>מתאמים תור במרכז שירות מורשה של היבואנית ושומרים את אישור התיקון. ${REC_LATE} ${recallCheck}.</p>`]];
    faq = [[`באיזה דגם הכי הרבה רכבים עם ריקול פתוח?`, `לפי מאגרי משרד התחבורה ב${label}, ${nameOf(rows[0])}, עם ${rows[0].rcPer.toFixed(0)} מכל 1,000 רכבים פעילים (דגמים עם לפחות 3,000 רכבים).`], ["כמה עולה תיקון של ריקול?", "התיקון נעשה במרכז שירות מורשה של היבואנית, ללא תשלום."], ["איך בודקים אם לרכב יש ריקול?", "מקלידים את מספר הרישוי בלוחית ורואים את הריקולים הפתוחים מהמאגר של משרד התחבורה."]];
  }
  recallTo = NEW.max;
} else if (TYPE === "newmodels") {
  const fresh = NM.models.filter(m => !m.versionOf), vers = NM.models.filter(m => m.versionOf);
  if (!fresh.length && !vers.length) { console.error("no new models in the quarter"); process.exit(2); }
  const qtxt = NM.label.replace(/^הרבעון /, ""), nm = m => pretty(called(m.brand, m.name)), same = m => tokens(m.versionOf).join() === tokens(m.name).join();
  // a number and its unit stay on one line of a narrow table (\u00a0), and two names in Latin letters that follow each other keep their order in a Hebrew sentence (\u200f)
  const price = t => t.lo === Infinity ? "טרם פורסם במחירון" : t.lo === t.hi ? `${fmt(t.lo)}\u00a0ש"ח` : `${fmt(t.lo)} עד ${fmt(t.hi)}\u00a0ש"ח`, names = l => l.map(nm).join(",\u200f ");
  // the register's power of a plug-in is the petrol engine's alone in one car and of both motors in another (the SPORTAGE PHEV: 180 in 2022, 288 in 2026), and it does not say which
  const eng = t => [String(t.drive || "").replace("פלאג-אין היברידי", "פלאג-אין"), t.hp ? `${t.hp}\u00a0כ"ס` : ""].filter(Boolean).join(", ") || "-";
  // up to ten in words, and a count of none is left out ("ו-0 גרסאות חדשות")
  const NUM_F = ["", "אחת", "שתי", "שלוש", "ארבע", "חמש", "שש", "שבע", "שמונה", "תשע", "עשר"], fem = n => NUM_F[n] || String(n), masc = n => n === 2 ? "שני" : NUM_M[n] || String(n);
  const nTr = n => n === 1 ? "ברמת גימור אחת" : `${pre("ב", fem(n))} רמות גימור`;
  const said = (f, v, tail = ["", "", ""]) => { const l = [f ? (f === 1 ? "דגם חדש אחד" : `${masc(f)} דגמים חדשים`) : "", v ? (v === 1 ? `גרסה חדשה אחת${tail[0]}` : `${fem(v)} גרסאות חדשות${tail[1]}`) : ""].filter(Boolean); return (f + v === 1 ? (f ? "נכנס" : "נכנסה") : f + v ? "נכנסו" : "לא נכנס") + " לשוק" + tail[2] + " " + (l.length > 1 ? `${l[0]} ${pre("ו", l[1])}` : l[0] || "אף דגם חדש"); };
  // the month of the first delivery, not of a car whose first one came more than three quarters before the quarter (one car in 2022, and the rest now) or of a name known from years before
  const quarters = m => Number(m.slice(0, 4)) * 4 + Math.ceil(Number(m.slice(4)) / 3), since = m => m.back || quarters(NM.months[0]) - quarters(m.first) > 3 ? "" : ` מסירה ראשונה: ${MONTHS[Number(m.first.slice(4)) - 1]} ${m.first.slice(0, 4)}.`;
  const kind = m => !m.versionOf ? "" : !same(m) ? ` גרסה חדשה של ${esc(pretty(called(m.brand, m.versionOf)))}.` : m.back ? " דגם בשם הזה נמכר בישראל גם בשנים קודמות." : " גרסה נוספת של דגם שכבר נמכר.";
  const card = m => `<h3>${esc(nm(m))}</h3><p class="muted">מסירות ברבעון: ${fmt(m.units)}.${since(m)}${kind(m)}${m.importers.length ? ` ${m.importers.length > 1 ? "יבואנים" : "יבואן"}: ${esc(m.importers.join(", "))}.` : ""}${m.trims.length ? ` נמסר ${nTr(m.trims.length)}.` : ""}</p>` + (m.trims.length ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:start;padding:4px 6px">רמת גימור</th><th style="text-align:start;padding:4px 6px">מנוע</th><th style="text-align:start;padding:4px 6px">מחיר מחירון</th></tr></thead><tbody>${m.trims.map(t => `<tr><td style="padding:4px 6px;border-top:1px solid var(--line,#ddd)">${esc(t.name)}</td><td style="padding:4px 6px;border-top:1px solid var(--line,#ddd)">${esc(eng(t))}</td><td style="padding:4px 6px;border-top:1px solid var(--line,#ddd)"><bdi>${esc(price(t))}</bdi></td></tr>`).join("")}</tbody></table></div>` : `<p>רמות הגימור של הדגם עדיין לא רשומות בקטלוג של משרד התחבורה.</p>`);
  rows = []; tag = "דגמים חדשים"; unit = "";
  title = `דגמים חדשים שנמסרו ברבעון ${qtxt}`;
  const star = fresh[0] || vers[0];
  const countTxt = where => said(fresh.length, vers.length, [" של דגם מוכר", " של דגמים מוכרים", where]);
  lead = `${nm(star)} ${fresh[0] ? "הוא הדגם החדש" : "היא הגרסה החדשה"} עם הכי הרבה מסירות ברבעון ${qtxt}: ${fmt(star.units)} רכבים${star.importers.length ? `, ביבוא ${star.importers[0]}` : ""}. בסך הכול ${countTxt(" בישראל")}.`;
  const cur = fresh.length + vers.length, pv = NM.prev;
  const cmpTxt = pv ? `${pv.label.replace(/^הרבעון/, "ברבעון")} ${said(pv.fresh, pv.vers)}. ברבעון הזה ${said(fresh.length, vers.length)}.` : "";
  tldr = [`ברבעון ${qtxt} ${countTxt("")}.`, cur > 1 ? `הבולט ביניהם: ${nm(star)}.` : `${nm(star)}: ${fmt(star.units)} רכבים ברבעון.`, "המחירים בכתבה הם מחירי מחירון, כפי שהיבואנים הצהירו עליהם, ולא מחירי עסקה."];
  // the rule of detect in new-models.mjs, in a reader's words
  intro = `ברשימה דגמים שברבעון הזה נמסרו מהם לפחות 25 רכבים, בפעם הראשונה מאז 2022. דגם ותיק שנמסר במספרים קטנים לא נכלל. לכל דגם מוצגות רמות הגימור שנמסרו, המנוע ומחיר המחירון, לפי מאגרי משרד התחבורה.`;
  listTitle = ""; listHtml = (fresh.length ? `<h2>דגמים חדשים</h2>${fresh.map(card).join("")}` : "") + (vers.length ? `<h2>גרסאות חדשות של דגמים מוכרים</h2>${vers.map(card).join("")}` : "");
  sections = [...(pv ? [["בהשוואה לרבעון הקודם", `<p>${cmpTxt}</p>`]] : []), ["איך לקרוא את הרשימה", "<p>שמות רמות הגימור נלקחים מקטלוג הדגמים של משרד התחבורה כפי שהם רשומים שם, ולכן לפעמים הם קצרים או שונים מהשם השיווקי. כשיש כמה קודי קטלוג לאותה רמה, מוצג טווח המחירים.</p>" + (NM.models.some(m => m.trims.some(t => /פלאג-אין/.test(t.drive || "") && t.hp)) ? "<p>ברכבי פלאג-אין ההספק הרשום הוא לפעמים של מנוע הבנזין לבדו, ולפעמים של מנוע הבנזין והמנוע החשמלי יחד.</p>" : "") + (NM.models.some(m => m.left) ? "<p>יבואן שהביא פחות מעשירית מהרכבים של דגם ברבעון לא מוצג, וגם לא רמות הגימור שלו.</p>" : "")], ["לפני קנייה", `<p>את המחיר בפועל בודקים מול היבואנית או הסוכנות, ואת הרכב עצמו לפי מספר הרישוי. <a href="${SITE}">בדיקת רכב לפי מספר רישוי</a>.</p>`]];
  faq = [[`אילו דגמים חדשים נכנסו לשוק ברבעון ${qtxt}?`, (fresh.length ? names(fresh) : "אף דגם חדש לגמרי עם לפחות 25 מסירות") + (vers.length ? `. בנוסף גרסאות חדשות של דגמים מוכרים: ${names(vers)}.` : ".")], ["מה זה מחיר מחירון?", "המחיר שהיבואנית הצהירה עליו למשרד התחבורה. מחיר העסקה בפועל יכול להיות שונה."]];
} else {
  rows = offTop(S.models);
  const low = big.filter(m => m.offRel !== null && m.late && m.late.rate < 1).sort((a, b) => a.offRel - b.offRel)[0];
  // where the newer model years read otherwise than all of them together, a line under the list says it (offRate in model-versions.mjs)
  const two = rows.filter(m => Math.abs(m.late.rate - m.offRel) >= .25);
  const said = two.map(m => `${pre("ב", nameOf(m))} פי ${m.late.rate.toFixed(1)} ברכבים משנתון ${m.late.from} ואילך`), last = said.pop();
  listNote = last ? `כשסופרים רק את השנתונים החדשים יותר, היחס שונה ${["", "בדגם אחד", "בשני דגמים", "בשלושה דגמים", "בארבעה דגמים"][two.length] || `ב-${two.length} דגמים`}: ${said.length ? said.join(", ") + ", ו" : ""}${last}.` : "";
  tag = "נתוני צי"; unit = "יחס לממוצע השנתון";
  // the page title (with " | לוחית") at most 60 characters, where Google cuts it: the headline gets 52. The full form when it fits, else
  // shorter forms that keep the model and the month
  const nm0 = nameOf(rows[0]), MAX = 60 - " | לוחית".length;
  title = [`ירדו מהכביש: ${nm0} מעל הממוצע ב${label}`, `ירדו מהכביש ב${label}: ${nm0} מעל הממוצע`, `ירדו מהכביש ב${label}: ${nm0}`].find(t => t.length <= MAX)
    || `ירדו מהכביש ב${label}: ${nm0}`.slice(0, MAX - 1).replace(/\s+\S*$/, "") + "…";
  // docs/magazine-writing-rules.md, section 8: no article when the list is the one already published; the caveat stands before the list
  const lastOff = posts.filter(p => /^offroad-/.test(p.slug)).sort(byNewest)[0];
  if (!process.env.PREVIEW && lastOff && JSON.stringify(lastOff.models || []) === JSON.stringify(rows.map(m => m.slug).sort())) { console.error("offroad: the same ten models as the last article, nothing new to publish"); process.exit(2); }
  lead = `${pre("ב", nameOf(rows[0]))} שיעור הרכבים שירדו מהכביש גבוה פי ${rows[0].offRel.toFixed(1)} מהממוצע ברכבים מאותם שנתונים, היחס הגבוה ברשימה, לפי מאגרי משרד התחבורה ב${label}. בקצה השני ${nameOf(low)}, פי ${low.offRel.toFixed(1)} מהממוצע.`;
  tldr = [`${nameOf(rows[0])} בראש הרשימה: פי ${rows[0].offRel.toFixed(1)} מהממוצע של רכבים מאותם שנתונים.`, "ההשוואה היא שנתון מול שנתון, כך שגיל הרכבים לא משפיע על היחס.", OFF_LIST];
  intro = "רכב שירד מהכביש הוא רכב שרישומו בוטל סופית. היחס משווה כמה רכבים מהדגם ירדו מהכביש לכמה היו יורדים אילו הדגם התנהג כמו הממוצע של הרכבים הפרטיים והמסחריים מאותם שנתונים. מוניות לא נספרות. יחס של 1.0 פירושו כמו הממוצע. הנתון אינו מדד לאמינות: הוא לא מסביר למה הרכבים ירדו, ומשקף גם החלטות של בעלים, של חברות ביטוח ושל משווקים.";
  sections = [["לפני קנייה", `<p>הנתון הוא על הדגם, ולא על רכב מסוים. לפני קנייה כדאי לבדוק את הרכב עצמו לפי מספר הרישוי ולוודא שהוא פעיל. <a href="${SITE}check/off-road/">בדיקה אם רכב ירד מהכביש</a>.</p>`]];
  faq = [[`איזה דגם יורד מהכביש הכי הרבה?`, `לפי מאגרי משרד התחבורה ב${label}, ${nameOf(rows[0])}, פי ${rows[0].offRel.toFixed(1)} מהממוצע ברכבים מאותם שנתונים (דגמים עם לפחות 3,000 רכבים פעילים).`], [`מה זה רכב שירד מהכביש?`, "רכב שרישומו בוטל ואינו יכול לנסוע. בדרך כלל זה סופי, ורק במקרים מסוימים משרד התחבורה מאפשר להחזיר אותו לכביש אחרי בדיקת כשירות."], [`איך בודקים אם רכב ירד מהכביש?`, "מקלידים את מספר הרישוי בלוחית, והתוצאה מסמנת רכב לא פעיל בראש הדף."]];
}
const fmtVal = m => TYPE === "recalls" ? m.rcPer.toFixed(0) : "פי " + m.offRel.toFixed(1);
const val = m => TYPE === "recalls" ? m.rcPer : Number(m.offRel.toFixed(1)), max = rows.length ? val(rows[0]) : 1;   // the bar is as long as the figure beside it says

// ---- the page: the shared magazine template (magazine-page.mjs)
const url = `${SITE}magazine/${slug}/`, desc = opening(lead, 200);
const prPlain = t => percents(esc(t)), ldPlain = percents;   // ldPlain: the visible FAQ words, without the HTML escaping
const faqLd = {"@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({"@type": "Question", name: ldPlain(q), acceptedAnswer: {"@type": "Answer", text: ldPlain(a)}}))};
const bars = rows.map((m, i) => `<div class="rk"><i>${i + 1}</i><div><a href="${SITE}model/${m.slug}/">${esc(nameOf(m))}</a><span class="bar" style="width:${Math.max(4, Math.round(val(m) / max * 100))}%"></span></div><span>${fmtVal(m)}</span></div>`).join("");
const body = `
<p>${prPlain(lead)}</p>${intro ? `<p>${prPlain(intro)}</p>` : ""}
${TYPE === "newmodels" ? listHtml : `${listHtml || ""}<h2>עשרת הדגמים הראשונים (${esc(unit)})</h2><div class="card">${bars}</div>${listNote ? `<p>${prPlain(listNote)}</p>` : ""}`}
${sections.map(([h, t]) => `<h2>${esc(h)}</h2>${t}`).join("")}
<h2>שאלות ותשובות</h2><div class="faq">${faq.map(([q, a]) => `<h3>${prPlain(q)}</h3><p>${prPlain(a)}</p>`).join("")}</div>
`;
const asOf = NM ? `ל<bdi>${esc(MONTHS[NM.latest % 100 - 1] + " " + Math.floor(NM.latest / 100))}</bdi>` : `ל-<bdi>${esc(S.updated.split("-").reverse().join("."))}</bdi>`;
const page = article({slug, title, desc, published, tldr: tldr.map(prPlain), body, faqLd, source: `מאגרי משרד התחבורה ב-data.gov.il, נכון ${asOf}.`});
if (process.env.PREVIEW) { fs.mkdirSync("out", {recursive: true}); fs.writeFileSync(`out/${slug}.html`, page); console.log("preview written: out/" + slug + ".html", page.length, "bytes"); process.exit(0); }
fs.mkdirSync(`magazine/${slug}`, {recursive: true}); fs.writeFileSync(`magazine/${slug}/index.html`, page);

// posts list, then every article, the home, the about page, the feed and the sitemap (same as magazine.mjs)
posts.push({slug, title, tag, date: published, published: new Date().toISOString(), month: label, lead, models: rows.map(m => m.slug).sort(), ...(recallTo ? {recall_to: recallTo} : {})});
posts.sort(byNewest);   // the order shared with magazine.mjs (posts[0] = latest)
fs.writeFileSync("magazine/posts.json", JSON.stringify(posts, null, 1));
rebuildAll({sitemap: [[url, published]]});
console.log("published", slug);
