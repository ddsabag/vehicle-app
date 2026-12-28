// Open statistics (magazine/stats/): a hub and five tables from the Ministry of Transport's open registers, each with its CSV, its method and a line to quote it by.
// They answer the questions people and assistants ask about cars in Israel in one sentence that says the figure, the source and the day.
// Data: files of the repo only, never a new fetch, and the same count as the pages beside them:
//   the names file of pages.mjs (MODEL_NAMES): the cars of every model page by model year, folded the way the pages fold them (model-versions.mjs)
//   modelstats.json: yr, all makers together by model year; br, the figures of the makers' pages
//   market.json: new private cars by maker and by model, a model counted once under all its names (market-intel.mjs)
// Rules: sums only, no plate and no row of one car. A cell of a model under 100 cars of a year is left empty: the monthly count drops a name with under ten cars of a year,
// so a small cell can be short. The total of a model is whole. Makers stand by the number of their cars, never by a figure that ranks them (they and their importers are
// no villains), and the text says what a figure does not tell.
// Draft: .github/open-stats.json {"enabled": false}. The pages then say noindex, stay out of sitemap.xml, and nothing links to them. With true pages.mjs keeps them in the
// sitemap and the magazine's home links the hub. OPEN_STATS=on|off overrides the file for one run (tests).
// The monthly magazine run (magazine.yml) builds them right after pages.mjs; a failure there is a warning and last month's pages stay.
// run: MODEL_NAMES=/tmp/names.json node .github/scripts/pages.mjs && node .github/scripts/open-stats.mjs /tmp/names.json      [--selftest: the sums against the pages, nothing is written]
import fs from "node:fs";
import {SITE, esc, article, head, foot, ldTag, crumbLd, shareRow, PUBLISHER, AUTHOR, ABOUT_URL, sitemapSet, sitemapRemove} from "./magazine-page.mjs";
import {brandLabel, makeOf} from "./brands.mjs";
import {pretty} from "./magazine-style.mjs";
import {FIRST} from "./model-versions.mjs";
import {REC_COUNT, REC_LATE, dmy, wholeText} from "./page-words.mjs";

const args = process.argv.slice(2), TEST = args.includes("--selftest"), NAMES_FILE = args.find(a => !a.startsWith("--")) || process.env.MODEL_NAMES;
if (!NAMES_FILE) { console.error("open-stats: the names file of pages.mjs is missing (MODEL_NAMES=/tmp/names.json node .github/scripts/pages.mjs)"); process.exit(1); }
const read = f => JSON.parse(fs.readFileSync(f, "utf8"));
const NAMES = read(NAMES_FILE), MS = read("modelstats.json"), MK = read("market.json");
const CFG = (() => { try { return read(".github/open-stats.json"); } catch { return {}; } })();
const ENABLED = process.env.OPEN_STATS === "on" ? true : process.env.OPEN_STATS === "off" ? false : CFG.enabled === true;
if (!MS.yr || !MS.br) { console.error("open-stats: modelstats.json has no yr or br (modelstats.mjs of 1/2027 writes both)"); process.exit(1); }

const HUB = SITE + "magazine/stats/", MIN = 100, BIG = 10000, MSD = String(MS.updated).slice(0, 10), MKD = String(MK.updated).slice(0, 10), today = new Date().toISOString().slice(0, 10);
const fmt = n => Math.round(n).toLocaleString("en-US"), pct = (a, b) => a / b * 100, whole = n => String(Math.round(n));
const pcTxt = n => Math.round(n) === 1 ? "אחוז אחד" : `${whole(n)} אחוזים`;
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const mName = k => MONTHS[Number(String(k).slice(4)) - 1], ym = k => `${mName(k)} ${String(k).slice(0, 4)}`;

// ---- parts of a page
const CSS = `<style>.rk div span:not(.bar){color:inherit;font:inherit}.dtw table.dt td:not(:first-child),.dtw table.dt th:not(:first-child){white-space:nowrap}.dtw table.dt.w thead th{white-space:normal;vertical-align:bottom}table.dt th[scope=row]{color:var(--fg);font-size:.875rem;text-align:right}.cite{margin:0 0 14px;padding:12px 16px;border-radius:12px;background:var(--soft,var(--card));overflow-wrap:anywhere}p.dl a{display:inline-flex;align-items:center;box-sizing:border-box;min-height:48px;padding:6px 24px;border-radius:999px;background:var(--accent);color:var(--accent-fg,#fff);font-weight:500;text-decoration:none}ul.st{list-style:none;margin:0 0 16px;padding:0}ul.st li{margin:0;border-bottom:1px solid var(--line)}ul.st a{display:block;padding:14px 0;text-decoration:none}ul.st b{display:block;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}ul.st small{display:block;margin-top:2px;color:var(--muted);font-size:.875rem}</style>`;
const table = (cols, rows, wrap) => `<div class="dtw"><table class="dt${wrap ? " w" : ""}"><thead><tr>${cols.map(c => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => i ? `<td>${c === null ? "-" : c}</td>` : `<th scope="row">${c}</th>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const bars = rows => { const mx = Math.max(...rows.map(r => r.n)); return `<div class="card">${rows.map((r, i) => `<div class="rk"><i>${i + 1}</i><div>${r.html}<span class="bar" style="width:${Math.max(4, Math.round(r.n / mx * 100))}%"></span></div><span>${r.txt || fmt(r.n)}</span></div>`).join("")}</div>`; };
const cell = v => v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const csvOf = (cols, rows) => "\ufeff" + [cols, ...rows].map(r => r.map(cell).join(",")).join("\n") + "\n";
const REG = {   // the registers: their names on data.gov.il and their ids
  active: ["רכב פרטי ומסחרי", "053cea08-09bc-40ec-8f7a-156f0677aff3"], off1: ["רכבים שירדו מהכביש", "851ecab1-0622-4dbe-a6c7-f950cf82abf9"], off2: ["רכבים שירדו מהכביש, עד 2016", "4e6b9724-4c1e-43f0-909a-154d4cc4e046"],
  off3: ["רכבים שירדו מהכביש, עד 2009", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"], rec: ["ריקולים שלא בוצעו, לפי רכב", "36bf1404-0be4-49d2-82dc-2f1ead4a8b93"], deliv: ["מסירות של רכבים חדשים", "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7"]};
const regUrl = id => `https://data.gov.il/api/3/action/datastore_search?resource_id=${id}`;
const cite = (title, d, url) => `לוחית, לפי נתוני משרד התחבורה מ-${dmy(d)}: ${title}. ${url}`;
const citeP = (title, d, url) => `<p class="cite">${esc(cite(title, d, ""))}<bdi dir="ltr">${url}</bdi></p>`;
// the day a page was first published: a draft (noindex) has none, so the day it is switched on becomes its day
const first = file => { try { const h = fs.readFileSync(file, "utf8"); if (h.includes(NOINDEX)) return null; return [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1])).find(x => x["@type"] === "Article").datePublished; } catch { return null; } };
const later = (a, b) => a > b ? a : b;   // the day a page was changed is never before the day it was published
const NOINDEX = `<meta name="robots" content="noindex">`;
const robots = h => ENABLED ? h : h.replace(/<meta name="robots"[^>]*>/, "").replace("</head>", NOINDEX + "</head>");
const written = {};
// p: {slug, title, desc, hero [label, figure, more], tldr [three], body, how [paragraphs], regs, src, date, temporal, vars, csv {cols, rows}, dek}
function page(p) {
  const url = `${HUB}${p.slug}/`, file = `magazine/stats/${p.slug}/index.html`, csvUrl = `${HUB}${p.slug}.csv`, published = first(file) || today;
  const body = `${p.body}
<h2>הורדה וציטוט</h2><p>הטבלה המלאה בקובץ CSV, שנפתח גם באקסל. השימוש חינם, עם קרדיט ללוחית וקישור לעמוד הזה.</p><p class="dl"><a href="${csvUrl}" download="luchit-${p.slug}-${p.date}.csv">הורדת הטבלה</a></p>
<p>כך מצטטים:</p>${citeP(p.title, p.date, url)}
<h2>איך נספר</h2>${p.how.map(t => `<p>${t}</p>`).join("")}<p class="muted">המאגרים ב-data.gov.il: ${p.regs.map(k => `${esc(REG[k][0])} (<bdi dir="ltr">${REG[k][1]}</bdi>)`).join(", ")}.</p>
<p><a href="${HUB}">כל הטבלאות הפתוחות</a></p>`;
  const ds = {"@context": "https://schema.org", "@type": "Dataset", name: p.title, description: p.desc, url, inLanguage: "he", license: HUB + "#use", isAccessibleForFree: true, creator: PUBLISHER, publisher: PUBLISHER,
    datePublished: published, dateModified: later(published, p.date), spatialCoverage: {"@type": "Place", name: "ישראל"}, temporalCoverage: p.temporal, variableMeasured: p.vars, citation: cite(p.title, p.date, url),
    isBasedOn: p.regs.map(k => ({"@type": "Dataset", name: REG[k][0], description: `מאגר פתוח של משרד התחבורה ב-data.gov.il: ${REG[k][0]}, המזהה ${REG[k][1]}.`, url: regUrl(REG[k][1]), license: "https://data.gov.il/he/terms-of-use", creator: {"@type": "GovernmentOrganization", name: "משרד התחבורה והבטיחות בדרכים"}})),
    distribution: [{"@type": "DataDownload", encodingFormat: "text/csv", contentUrl: csvUrl}]};
  const html = article({slug: `stats/${p.slug}`, section: "stats", title: p.title, desc: p.desc, published, modified: later(published, p.date), hero: `<div class="hero"><small>${p.hero[0]}</small><strong>${p.hero[1]}</strong><em>${p.hero[2]}</em></div>`, tldr: p.tldr, body, source: `${p.src}, נכון ל-<bdi>${dmy(p.date)}</bdi>.`})
    .replace(/<script type="application\/ld\+json">\{"@context":"https:\/\/schema\.org","@type":"BreadcrumbList"[\s\S]*?<\/script>/, () => ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], ["נתונים פתוחים", HUB], [p.title]])))
    .replace("</head>", () => ldTag(ds) + CSS + "</head>")
    .replace(`<a href="${SITE}magazine/">מגזין</a></p>`, `<a href="${SITE}magazine/">מגזין</a> › <a href="${HUB}">נתונים פתוחים</a></p>`)
    .replace(`href="${SITE}magazine/#stats"`, `href="${HUB}"`)
    .replaceAll("שיתוף הכתבה", "שיתוף העמוד")
    .replace(/<h2>הרכבים מהכתבה<\/h2><ul class="mdl">[\s\S]*?<\/ul>\n?/, "");   // the table links every model itself
  written[file] = robots(html); written[`magazine/stats/${p.slug}.csv`] = csvOf(p.csv.cols, p.csv.rows);
  return {...p, url, csvUrl};
}

// ---- the names: Hebrew where the model page has a Hebrew name, as in the site's footer
const sum = (y, i) => Object.values(y).reduce((s, a) => s + a[i], 0);
const MODELS = NAMES.pages.map(m => ({slug: m.slug, label: m.label, name: m.he ? (m.he.startsWith("מאזדה") ? m.he.replace("מאזדה", m.label) : `${m.label} ${m.he}`) : pretty(m.name), page: pretty(m.name), y: m.y, act: sum(m.y, 0), off: sum(m.y, 1)})).sort((a, b) => b.act - a.act);
const YRS = Object.entries(MS.yr).filter(([y]) => Number(y) >= FIRST).map(([y, a]) => ({y: Number(y), act: a[0], off: a[1], rec: a[2]})).sort((a, b) => a.y - b.y);
const ALL = Object.values(MS.yr).reduce((s, a) => ({act: s.act + a[0], rec: s.rec + a[2]}), {act: 0, rec: 0}), SINCE = YRS.reduce((s, r) => s + r.act, 0), OLD = pct(ALL.act - SINCE, ALL.act);
const link = m => m.slug ? `<a href="${SITE}model/${m.slug}/">${wholeText(esc(m.name))}</a>` : wholeText(esc(m.name));   // CX-5 never breaks at its hyphen
const MAKERS = Object.entries(MS.br).map(([l, b]) => ({name: brandLabel(l), ...b})).sort((a, b) => b.act - a.act), BIGS = MAKERS.filter(m => m.act >= BIG);

// ---- 1. the cars on the road, by model and model year
function population() {
  const yNow = YRS.filter(r => r.act >= 1000).pop().y, Y0 = yNow - 11, years = Array.from({length: 12}, (_, i) => Y0 + i), SHOW = 50, top = MODELS[0];
  const cars = MODELS.reduce((s, m) => s + m.act, 0), at = (m, y) => (m.y[y] || [0])[0], old = m => Object.entries(m.y).filter(([y]) => Number(y) < Y0).reduce((s, [, a]) => s + a[0], 0), c = n => n >= MIN ? fmt(n) : null;
  const peak = YRS.slice().sort((a, b) => b.act - a.act)[0], title = "כמה רכבים מכל דגם יש על הכביש בישראל", v = n => n >= MIN ? n : null;
  return page({slug: "model-population", title, date: MSD, temporal: `${FIRST}/${yNow}`, regs: ["active"], src: "מאגר הרכב הפרטי והמסחרי של משרד התחבורה ב-data.gov.il", vars: ["רכבים על הכביש לפי דגם ושנת ייצור"],
    dek: `בראש ${top.name} עם ${fmt(top.act)} רכבים.`,
    desc: `${top.name} בראש הדגמים על הכביש בישראל עם ${fmt(top.act)} רכבים, נכון ל-${dmy(MSD)}. ${MODELS.length} דגמים לפי שנת ייצור, מנתוני משרד התחבורה, להורדה ולציטוט.`,
    hero: ["רכבים פרטיים ומסחריים על הכביש בישראל", fmt(ALL.act), `נכון ל-${dmy(MSD)}`],
    tldr: [`הדגם הנפוץ בישראל הוא ${esc(top.name)}, עם ${fmt(top.act)} רכבים על הכביש ב-${dmy(MSD)} לפי נתוני משרד התחבורה. במקום השני ${esc(MODELS[1].name)} עם ${fmt(MODELS[1].act)}.`,
      `${MODELS.length} הדגמים שבטבלה הם ${pcTxt(pct(cars, ALL.act))} מהרכבים הפרטיים והמסחריים על הכביש.`, `שנת הייצור הנפוצה על הכביש היא ${peak.y}, עם ${fmt(peak.act)} רכבים.`],
    body: `<h2>20 הדגמים הנפוצים</h2>${bars(MODELS.slice(0, 20).map(m => ({n: m.act, html: link(m)})))}<p class="muted">כל הגרסאות של דגם נספרות יחד, גם כשהמשרד רושם אותן בשמות נפרדים.</p>
<h2>לפי שנת ייצור</h2><p>${SHOW} הדגמים הנפוצים. כל ${MODELS.length} הדגמים נמצאים בקובץ להורדה. מקף מסמן פחות מ-${MIN} רכבים.</p>${table(["דגם", "כל השנים", `${FIRST} עד ${Y0 - 1}`, ...years.map(String)], MODELS.slice(0, SHOW).map(m => [link(m), fmt(m.act), c(old(m)), ...years.map(y => c(at(m, y)))]))}`,
    how: [`כל רכב פרטי, וכל רכב מסחרי עד 3.5 טון, שפעיל במאגר נספר פעם אחת. הטבלה סופרת משנת ייצור ${FIRST} ואילך. רכבים ישנים יותר הם ${OLD.toFixed(1)} אחוז מהרכבים על הכביש.`,
      "רכבי ליסינג, השכרה וחברות נספרים יחד עם רכבים של אנשים פרטיים. מוניות, אוטובוסים, משאיות ואופנועים רשומים במאגרים אחרים ולא נספרים כאן."],
    csv: {cols: ["דגם", "יצרן", "כל השנים", `${FIRST}-${Y0 - 1}`, ...years.map(String), "עמוד הדגם"], rows: MODELS.map(m => [m.name, m.label, m.act, v(old(m)), ...years.map(y => v(at(m, y))), `${SITE}model/${m.slug}/`])}});
}

// ---- 2. the cars that left the road, by model year, and by maker against the average of the same years
function offRoad() {
  const last = YRS[YRS.length - 1].y - 2, rows = YRS.filter(r => r.y <= last).map(r => ({...r, n: r.act + r.off, s: pct(r.off, r.act + r.off)})), at = y => rows.find(r => r.y === y);
  const half = rows.filter(r => r.s >= 50).pop(), a = at(half.y + 5), b = at(half.y + 10), yNow = Number(MSD.slice(0, 4)), title = "כמה רכבים ירדו מהכביש בישראל, לפי שנת ייצור";
  const x = n => n === null || n === undefined ? null : n.toFixed(2), list = BIGS.filter(m => m.rate !== null).sort((a, b) => b.same - a.same);
  return page({slug: "off-road-by-year", title, date: MSD, temporal: `${FIRST}/${last}`, regs: ["active", "off1", "off2", "off3"], src: "מאגר הרכב הפרטי והמסחרי ומאגרי הרכבים שירדו מהכביש של משרד התחבורה ב-data.gov.il", vars: ["רכבים על הכביש", "רכבים שירדו מהכביש", "אחוז הרכבים שירדו"],
    dek: `מרכבי ${half.y} ירדו ${pcTxt(half.s)}.`,
    desc: `מרכבי ${half.y} ירדו מהכביש ${pcTxt(half.s)}, ומרכבי ${a.y} ירדו ${pcTxt(a.s)}. טבלה לפי שנת ייצור ולפי יצרן, מנתוני משרד התחבורה מ-${dmy(MSD)}, להורדה ולציטוט.`,
    hero: [`מרכבי ${half.y} ירדו מהכביש`, `${whole(half.s)}%`, `${fmt(half.off)} מתוך ${fmt(half.n)} רכבים`],
    tldr: [`יותר מחצי מהרכבים של שנת הייצור ${half.y} כבר ירדו מהכביש, לפי נתוני משרד התחבורה מ-${dmy(MSD)}.`, `מרכבי ${a.y} ירדו ${pcTxt(a.s)}, ומרכבי ${b.y} ירדו ${pcTxt(b.s)}.`, "כדי להשוות יצרנים צריך להשוות רכבים מאותן שנים. יצרן שמכר הרבה לפני 20 שנה איבד יותר רכבים גם אם הם מחזיקים היטב."],
    body: `<h2>לפי שנת ייצור</h2><p>בכל שנת ייצור: כמה רכבים עוד על הכביש, וכמה בוטלו סופית.</p>${table(["שנת ייצור", "על הכביש", "ירדו מהכביש", "ירדו"], rows.slice().reverse().map(r => [String(r.y), fmt(r.act), fmt(r.off), `${r.s < 9.95 ? r.s.toFixed(1) : whole(r.s)}%`]))}
<h2>לפי יצרן, מול רכבים מאותן שנים</h2><p>1.00 הוא הממוצע של כל הרכבים מאותן שנות ייצור. 1.20 אומר שירדו חמישית יותר, ו-0.80 שירדו חמישית פחות. היצרנים מסודרים לפי מספר הרכבים.</p>${table(["יצרן", "על הכביש", "מול הממוצע", "בשנים החדשות"], list.map(m => [esc(m.name), fmt(m.same), x(m.rate), m.late ? x(m.late.rate) : null]), true)}<p class="muted">«בשנים החדשות»: שנות הייצור האחרונות שבהן 80 אחוזים מהרכבים של היצרן. בטבלה יצרנים עם ${fmt(BIG)} רכבים על הכביש ומעלה.</p>`,
    how: [`נספרים רכבים פרטיים, ומסחריים עד 3.5 טון, משנת ייצור ${FIRST} ואילך. «ירדו מהכביש» הם רכבים שהרישום שלהם בוטל סופית. המאגר לא אומר למה: גריטה, תאונה או הוצאה מישראל. רכב שהרישיון שלו רק לא חודש לא נספר.`,
      "מוניות, משאיות, אוטובוסים ואופנועים לא נספרים. מונית שנמכרת לאדם פרטי מקבלת מספר חדש, והמספר הישן נרשם כמבוטל אף שהרכב נוסע.", "היחס מושפע גם מהשימוש ברכב, למשל ליסינג והשכרה, ולכן הוא לא מדד לאמינות."],
    csv: {cols: ["לפי", "שנת ייצור או יצרן", "על הכביש", "ירדו מהכביש", "אחוז שירדו", "מול הממוצע של אותן שנים", "מול הממוצע בשנים החדשות"], rows: [...rows.map(r => ["שנת ייצור", r.y, r.act, r.off, r.s.toFixed(1), null, null]), ...list.map(m => ["יצרן", m.name, m.same, m.off, null, x(m.rate), m.late ? x(m.late.rate) : null])]}});
}

// ---- 3. cars on the road with an open recall, by maker
function recalls() {
  const per = m => m.rec / m.act * 1000, one = Math.round(ALL.act / ALL.rec), rest = {act: ALL.act - BIGS.reduce((s, m) => s + m.act, 0), rec: ALL.rec - BIGS.reduce((s, m) => s + m.rec, 0)}, low = BIGS.filter(m => per(m) < 1).length, title = "כמה רכבים נוסעים עם ריקול פתוח, לפי יצרן";
  return page({slug: "open-recalls-by-maker", title, date: MSD, temporal: MSD, regs: ["active", "rec"], src: "מאגר הרכב הפרטי והמסחרי ורשימת הריקולים לפי רכב של משרד התחבורה ב-data.gov.il", vars: ["רכבים על הכביש", "רכבים עם ריקול פתוח", "רכבים עם ריקול פתוח לכל 1,000"],
    dek: `אחד מכל ${one} רכבים.`,
    desc: `ל-${fmt(ALL.rec)} רכבים על הכביש בישראל היה ריקול פתוח ב-${dmy(MSD)}, אחד מכל ${one}. טבלה לפי יצרן, מנתוני משרד התחבורה, להורדה ולציטוט.`,
    hero: ["רכבים על הכביש עם ריקול פתוח", fmt(ALL.rec), `אחד מכל ${one}, נכון ל-${dmy(MSD)}`],
    tldr: [`לאחד מכל ${one} רכבים פרטיים ומסחריים על הכביש היה ריקול פתוח ב-${dmy(MSD)}, לפי נתוני משרד התחבורה.`, REC_COUNT, `ב-${low} מתוך ${BIGS.length} היצרנים הגדולים יש פחות מרכב אחד כזה לכל 1,000.`],
    body: `<h2>לפי יצרן</h2><p>היצרנים מסודרים לפי מספר הרכבים שלהם על הכביש. בטבלה יצרנים עם ${fmt(BIG)} רכבים ומעלה.</p>${table(["יצרן", "על הכביש", "עם ריקול פתוח", "לכל 1,000"], [...BIGS.map(m => [esc(m.name), fmt(m.act), fmt(m.rec), per(m).toFixed(1)]), ["כל האחרים", fmt(rest.act), fmt(rest.rec), per(rest).toFixed(1)]], true)}
<p>מספר גבוה אומר שהיצרן קרא בשנים האחרונות לתיקון ושחלק מהרכבים עוד לא הגיעו אליו. הוא לא אומר שהרכבים פחות בטוחים מאחרים.</p><p>${REC_LATE} ריקול של רכב מסוים בודקים לפי מספר הרישוי.</p>`,
    how: ["נספר כל רכב פרטי, וכל רכב מסחרי עד 3.5 טון, שפעיל במאגר ומופיע גם ברשימת הריקולים לפי רכב. רכב עם שני ריקולים נספר פעם אחת.", "ריקול שנפתח בחצי השנה האחרונה עוד לא נמצא ברשימה, ולכן המספר לא כולל אותו. תיקון שנעשה ועוד לא דווח נשאר בה."],
    csv: {cols: ["יצרן", "על הכביש", "עם ריקול פתוח", "לכל 1,000"], rows: [...MAKERS.map(m => [m.name, m.act, m.rec, per(m).toFixed(1)]), ["כל הרכבים", ALL.act, ALL.rec, per(ALL).toFixed(1)]]}});
}

// ---- the closed months of market.json. The newest counts only when it looks whole: 60% of the three before it or of the same month a year earlier (magazine.mjs)
const MONTHSK = (() => { const cur = MKD.slice(0, 4) + MKD.slice(5, 7), ks = Object.keys(MK.months).filter(k => k < cur).sort(), l = ks[ks.length - 1], avg = ks.slice(-4, -1).reduce((s, k) => s + MK.months[k], 0) / 3, yr = MK.months[String(Number(l) - 100)];
  if (MK.months[l] < .6 * avg && !(yr && MK.months[l] >= .6 * yr)) ks.pop(); return ks; })();
const over = (o, ks) => ks.reduce((s, k) => s + (o[k] || 0), 0);

// ---- 4. new private cars by maker, twelve closed months
function share() {
  const win = MONTHSK.slice(-12), prev = MONTHSK.slice(-24, -12), tot = over(MK.months, win), ptot = over(MK.months, prev), by = new Map();
  for (const [k, o] of Object.entries(MK.makers)) { const n = brandLabel(makeOf(k)), e = by.get(n) || {name: n, n: 0, p: 0}; e.n += over(o, win); e.p += over(o, prev); by.set(n, e); }
  const all = [...by.values()].filter(e => e.n).sort((a, b) => b.n - a.n), shown = all.filter(e => e.n >= MIN), rest = {n: tot - over2(shown, "n"), p: ptot - over2(shown, "p")}, s = (n, t) => pct(n, t).toFixed(1), t3 = over2(shown.slice(0, 3), "n");
  const from = ym(win[0]), to = ym(win[11]), title = "נתח השוק של יצרני הרכב בישראל, 12 חודשים", iso = k => `${k.slice(0, 4)}-${k.slice(4)}`;
  return page({slug: "new-car-market-share", title, date: MKD, temporal: `${iso(win[0])}/${iso(win[11])}`, regs: ["deliv"], src: "מאגר המסירות של רכבים חדשים של משרד התחבורה ב-data.gov.il", vars: ["רכבים פרטיים חדשים שנמסרו", "נתח שוק"],
    dek: `בראש ${shown[0].name} עם ${s(shown[0].n, tot)} אחוזים.`,
    desc: `${shown[0].name} בראש עם ${s(shown[0].n, tot)} אחוזים מ-${fmt(tot)} הרכבים הפרטיים שנמסרו בישראל מ${from} עד ${to}. טבלה לפי יצרן, מנתוני משרד התחבורה, להורדה.`,
    hero: ["רכבים פרטיים חדשים שנמסרו ב-12 חודשים", fmt(tot), `מ${from} עד ${to}`],
    tldr: [`${esc(shown[0].name)} בראש עם ${s(shown[0].n, tot)} אחוזים מהרכבים הפרטיים החדשים שנמסרו מ${from} עד ${to}, לפי נתוני משרד התחבורה.`, `שלושת היצרנים הגדולים יחד: ${s(t3, tot)} אחוזים מהשוק.`, `ב-12 החודשים שלפני כן נמסרו ${fmt(ptot)} רכבים, ועכשיו ${fmt(tot)}.`],
    body: `<h2>20 היצרנים הגדולים</h2>${bars(shown.slice(0, 20).map(e => ({n: e.n, html: esc(e.name), txt: s(e.n, tot) + "%"})))}
<h2>כל היצרנים</h2><p>הנתח ב-12 החודשים האחרונים, ולצידו הנתח בשנה שלפניהם.</p>${table(["יצרן", "רכבים", "נתח", "שנה קודם"], [...shown.map(e => [esc(e.name), fmt(e.n), s(e.n, tot) + "%", e.p >= MIN ? s(e.p, ptot) + "%" : null]), ...(rest.n > 0 ? [["כל האחרים", fmt(rest.n), s(rest.n, tot) + "%", s(rest.p, ptot) + "%"]] : [])])}<p class="muted">מקף: פחות מ-${MIN} רכבים.</p>`,
    how: ["נספרים רכבים פרטיים חדשים לפי החודש שבו נמסרו, כולל רכבים לליסינג, להשכרה ולחברות. שמות שונים של אותו יצרן נספרים יחד.", "לא נספרים רכבים מסחריים, אופנועים, יבוא אישי, והזמנות שעוד לא נמסרו."],
    csv: {cols: ["יצרן", "רכבים", "נתח באחוזים", "נתח באחוזים, שנה קודם"], rows: [...shown.map(e => [e.name, e.n, s(e.n, tot), e.p >= MIN ? s(e.p, ptot) : null]), ["כל השוק", tot, "100.0", "100.0"]]}});
}
const over2 = (l, k) => l.reduce((s, e) => s + e[k], 0);

// ---- 5. new private cars by model, this year (last year until three months of the new one are closed)
function newByModel() {
  const l = MONTHSK[MONTHSK.length - 1], y = Number(l.slice(4)) >= 3 ? l.slice(0, 4) : String(Number(l.slice(0, 4)) - 1), win = MONTHSK.filter(k => k.startsWith(y)), prev = win.map(k => String(Number(k) - 100)), tot = over(MK.months, win), full = win.length === 12;
  const slugOf = new Map(NAMES.pages.flatMap(p => p.names.map(n => [brandLabel(makeOf(p.label)) + "|" + n.toUpperCase().replace(/\s+/g, " "), p])));
  const rows = Object.entries(MK.models).map(([k, o]) => { const i = k.indexOf("|"), label = brandLabel(makeOf(k.slice(0, i))), nm = k.slice(i + 1), p = slugOf.get(label + "|" + nm.toUpperCase().replace(/\s+/g, " ")), up = nm.toUpperCase(), L = label.toUpperCase();
    const page = p && MODELS.find(m => m.slug === p.slug); return {name: page ? page.name : pretty(up.startsWith(L) ? nm : `${label} ${nm}`), slug: page ? page.slug : null, label, n: over(o, win), p: over(o, prev)}; }).filter(r => r.n >= MIN).sort((a, b) => b.n - a.n);
  const span = full ? `ב-${y}` : `ב-${y}, מינואר עד ${mName(win[win.length - 1])}`, shown = rows.slice(0, 50), title = `הרכבים החדשים שנמסרו בישראל ב-${y}, לפי דגם`, iso = k => `${k.slice(0, 4)}-${k.slice(4)}`;
  return page({slug: "new-cars-by-model", title, date: MKD, temporal: `${iso(win[0])}/${iso(win[win.length - 1])}`, regs: ["deliv"], src: "מאגר המסירות של רכבים חדשים של משרד התחבורה ב-data.gov.il", vars: ["רכבים פרטיים חדשים שנמסרו, לפי דגם"],
    dek: `בראש ${shown[0].name} עם ${fmt(shown[0].n)} רכבים.`,
    desc: `${shown[0].name} בראש הרכבים החדשים בישראל ${span}, עם ${fmt(shown[0].n)} רכבים. 50 הדגמים הנמסרים ביותר, מנתוני משרד התחבורה, להורדה ולציטוט.`,
    hero: [`רכבים פרטיים חדשים שנמסרו ${span}`, fmt(tot), `נכון ל-${dmy(MKD)}`],
    tldr: [`הדגם שנמסר הכי הרבה ${span}${full ? "" : ","} הוא ${esc(shown[0].name)}, עם ${fmt(shown[0].n)} רכבים לפי נתוני משרד התחבורה.`, `במקום השני ${esc(shown[1].name)} עם ${fmt(shown[1].n)} רכבים, ובמקום השלישי ${esc(shown[2].name)} עם ${fmt(shown[2].n)}.`, `עשרת הדגמים הראשונים הם ${pcTxt(pct(over2(shown.slice(0, 10), "n"), tot))} מכל הרכבים הפרטיים החדשים.`],
    body: `<h2>עשרת הדגמים הראשונים</h2>${bars(shown.slice(0, 10).map(r => ({n: r.n, html: link(r)})))}
<h2>50 הדגמים הראשונים</h2><p>${full ? `כל שנת ${y}, ולצידה ${Number(y) - 1}.` : `מינואר עד ${mName(win[win.length - 1])}, ולצידם אותם חודשים ב-${Number(y) - 1}.`} מקף מסמן פחות מ-${MIN} רכבים.</p>${table(["דגם", y, String(Number(y) - 1)], shown.map(r => [link(r), fmt(r.n), r.p >= MIN ? fmt(r.p) : null]))}`,
    how: ["נספרים רכבים פרטיים חדשים לפי החודש שבו נמסרו, כולל רכבים לליסינג, להשכרה ולחברות. כל הגרסאות של דגם נספרות יחד, וגרסה חשמלית שרשומה בשם משלה נספרת בנפרד.", "לא נספרים רכבים מסחריים, אופנועים, יבוא אישי, והזמנות שעוד לא נמסרו."],
    csv: {cols: ["דגם", "יצרן", y, String(Number(y) - 1)], rows: rows.map(r => [r.name, r.label, r.n, r.p >= MIN ? r.p : null])}});
}

// ---- the hub
function hub(ps) {
  const title = "נתונים פתוחים על הרכבים בישראל", desc = `${ps.length === 5 ? "חמש" : ps.length} טבלאות מנתוני משרד התחבורה: הדגמים הנפוצים, רכבים שירדו מהכביש, ריקולים פתוחים, נתח השוק והרכבים החדשים. להורדה ולציטוט, חינם.`;
  const file = "magazine/stats/index.html", date = ps.map(p => p.date).sort().pop(), published = first(file) || today;
  const cat = {"@context": "https://schema.org", "@type": "DataCatalog", name: title, description: desc, url: HUB, inLanguage: "he", publisher: PUBLISHER, creator: AUTHOR, license: HUB + "#use", dateModified: later(published, date), dataset: ps.map(p => ({"@type": "Dataset", name: p.title, description: p.desc, url: p.url, license: HUB + "#use", creator: PUBLISHER, distribution: [{"@type": "DataDownload", encodingFormat: "text/csv", contentUrl: p.csvUrl}]}))};
  const art = {"@context": "https://schema.org", "@type": "Article", headline: title, datePublished: published, dateModified: later(published, date), inLanguage: "he", author: AUTHOR, publisher: PUBLISHER, mainEntityOfPage: HUB, image: [SITE + "og.png"]};
  written[file] = robots(`${head(title + " | לוחית", desc, HUB, "article").replace("</head>", () => ldTag(cat) + ldTag(art) + ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], ["נתונים פתוחים"]])) + CSS + "</head>")}<div class="stg"><p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}magazine/">מגזין</a></p>
<h1>${esc(title)}</h1>
<p class="byline"><a href="${ABOUT_URL}" rel="author">מערכת לוחית</a> · <span class="upd">הנתונים מ-<time datetime="${date}">${dmy(date)}</time></span></p></div>
<p>${ps.length === 5 ? "חמש" : ps.length} טבלאות מהמאגרים הפתוחים של משרד התחבורה, שמתעדכנות פעם בחודש. בכל עמוד: המספר, איך הוא נספר, וקובץ להורדה.</p>
<ul class="st">${ps.map(p => `<li><a href="${p.url}"><b>${esc(p.title)}</b><small>${esc(p.dek)}</small></a></li>`).join("")}</ul>
<h2 id="use">שימוש וציטוט</h2><p>אפשר לצטט, להעתיק ולפרסם את הטבלאות בחינם, עם קרדיט ללוחית וקישור לעמוד של הטבלה.</p><p>כך מצטטים:</p>${citeP(ps[0].title, ps[0].date, ps[0].url)}
<p>הטבלאות הן סיכומים בלבד. אין בהן מספרי רישוי ואין שורה של רכב אחד.</p>
${shareRow({slug: "stats", title, dek: desc, url: HUB}, true).replaceAll("שיתוף הכתבה", "שיתוף העמוד")}
<p class="src">מקור: המאגרים הפתוחים של משרד התחבורה ב-data.gov.il, נכון ל-<bdi>${dmy(date)}</bdi>.</p>
<p><a href="${SITE}magazine/">לכל הכתבות במגזין</a></p>${foot}`);
  return date;
}

const ps = [population(), offRoad(), recalls(), newByModel(), share()], hubDate = hub(ps);
// the tables against the pages that say the same figures: a table that differs from its page is not written
const bad = [], st = new Map(read("model/stats.json").models.map(m => [m.slug, m]));
for (const m of MODELS) { const s = st.get(m.slug); if (!s || s.act !== m.act || s.off !== m.off) bad.push(`${m.slug}: ${m.act}/${m.off} here, ${s ? `${s.act}/${s.off}` : "nothing"} on its page`); }
if (MODELS.reduce((s, m) => s + m.act, 0) > SINCE) bad.push("the models hold more cars than all the model years");
if (MAKERS.reduce((s, m) => s + m.act, 0) > ALL.act || MAKERS.reduce((s, m) => s + m.rec, 0) > ALL.rec) bad.push("the makers hold more cars than all of them together");
for (const [f, h] of Object.entries(written)) if (/undefined|NaN|\bnull\b|Infinity/.test(h.replace(/<script(?! type="application\/ld)[\s\S]*?<\/script>/g, ""))) bad.push(`${f}: an empty value`);
if (bad.length) { console.error("open-stats: nothing written\n  " + bad.slice(0, 10).join("\n  ")); process.exit(1); }
if (TEST) { console.log(`open-stats selftest ok: ${MODELS.length} models as on their pages, ${ps.length} tables`); process.exit(0); }
for (const [f, h] of Object.entries(written)) { fs.mkdirSync(f.slice(0, f.lastIndexOf("/")), {recursive: true}); fs.writeFileSync(f, h); }
if (ENABLED) sitemapSet([[HUB, hubDate], ...ps.map(p => [p.url, p.date])]); else sitemapRemove([HUB, ...ps.map(p => p.url)]);
console.log(`open-stats: ${ps.length} tables and the hub, ${ENABLED ? "published" : "draft (noindex, not in the sitemap)"}`);
