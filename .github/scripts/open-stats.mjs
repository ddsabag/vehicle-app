// Open statistics pages for the magazine (magazine/stats/): a hub and four stat pages with public, reproducible numbers from the Ministry
// of Transport open datasets on data.gov.il, each with a chart, its table, the method, a CSV of the same table, how to cite it, and
// Dataset + Article JSON-LD. The pages are the shared magazine template (magazine-page.mjs, article()).
// Data: only files already in the repo, never a new fetch. modelstats.json (modelstats.mjs: per maker code, model and model year: active
// cars, cars off the road, open-recall rate), model/slugs.json and model/stats.json (pages.mjs: the model pages' slugs and names) and
// market.json (market.mjs: deliveries of new private cars per maker and month).
// Privacy (data.gov.il licence, 23.11.2026): aggregates only, no plate and no per-car row; any cell built from fewer than 100 cars is hidden
// (MIN below), as the recall rate on the model pages already is. Dealers and importers are never named or ranked as a fault: makers are
// listed by fleet size, never by a "worst" figure.
// Draft mode: .github/open-stats.json {"enabled": false} (the default). While false the pages carry <meta name="robots" content="noindex">,
// stay out of sitemap.xml and are not linked from the magazine home (seo-check skips noindex pages for the sitemap and orphan checks).
// Set it to true to publish: the pages lose noindex, this script adds them to sitemap.xml, pages.mjs keeps them there on its monthly
// rewrite, and magazine-page.mjs home() links the hub. OPEN_STATS=on|off overrides the file for one run (tests only).
// Refresh (no schedule of its own): the monthly Magazine run (magazine.yml, "Check and publish", monthly part) runs this script right after
// pages.mjs, so the numbers follow the modelstats.json and market.json of that month, and the commit there already takes magazine/ and
// sitemap.xml. A failure there is a warning only: the pages keep last month's numbers.
// run: node .github/scripts/open-stats.mjs
import fs from "node:fs";
import {SITE, esc, article, head, foot, ldTag, crumbLd, shareRow, PUBLISHER, AUTHOR, ABOUT_URL, sitemapSet, sitemapRemove} from "./magazine-page.mjs";
import {brandLabel} from "./brands.mjs";

const MIN = 100;   // the smallest number of cars a published cell may be built from
let CFG = {}; try { CFG = JSON.parse(fs.readFileSync(".github/open-stats.json", "utf8")); } catch {}
const ENABLED = process.env.OPEN_STATS === "on" ? true : process.env.OPEN_STATS === "off" ? false : CFG.enabled === true;
const HUB = SITE + "magazine/stats/", LICENCE = "https://data.gov.il/he/terms-of-use";
const fmt = n => Math.round(n).toLocaleString("en-US");
const f1 = n => (Math.round(n * 10) / 10).toFixed(1);
const dmy = d => String(d).slice(0, 10).split("-").reverse().join(".");
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const ymLabel = k => `${MONTHS[Number(String(k).slice(4)) - 1]} ${String(k).slice(0, 4)}`;
const today = new Date().toISOString().slice(0, 10);

// ---- the model pages' own name folding, read from pages.mjs's source text so the two never drift apart (importing pages.mjs would build the site)
const pagesSrc = fs.readFileSync(".github/scripts/pages.mjs", "utf8");
const take = re => { const m = pagesSrc.match(re); if (!m) throw new Error("pages.mjs: not found " + re); return m[0]; };
const {makerName, normModel} = new Function([/const COUNTRY = .*\n/, /const CFRAG = .*\n/, /const cleanMake = .*\n/, /const COUNTRY_CUT = .*\n/,
  /export const makerName = .*\n/, /const NOISE = .*\n/, /const normModel = .*\n/].map(take).join("").replace("export const", "const") + "return {makerName, normModel};")();
// one name per brand: the app's labels (brands.mjs), plus the spellings the registry keeps apart for one brand
const ALIAS = {"אודי": "אאודי", "דאציה": "דאצ'יה", "ג'יפ אוונג'ר": "ג'יפ", "מרוטי סוזוקי": "סוזוקי", "פולקסווגן פורט": "פולקסווגן", "ג'י.אם.סי": "GMC", ".ג'י.אמ": "GMC"};
const brand = n => { const b = brandLabel(String(n).trim()).replace(/_.*$/, "").trim(); return ALIAS[b] || b; };

// ---- the data
const MS = JSON.parse(fs.readFileSync("modelstats.json", "utf8")), MK = JSON.parse(fs.readFileSync("market.json", "utf8"));
const SLUGS = JSON.parse(fs.readFileSync("model/slugs.json", "utf8"));
const STATS = new Map(JSON.parse(fs.readFileSync("model/stats.json", "utf8")).models.map(m => [m.slug, m]));
const C = Object.fromEntries(MS.cols.map((c, i) => [c, i]));
for (const c of ["active", "offRoad", "recallsPer1000"]) if (C[c] === undefined) throw new Error("modelstats.json: no column " + c);
const MS_DATE = String(MS.updated).slice(0, 10), MK_DATE = String(MK.updated).slice(0, 10);
const modelOk = sl => { try { return !/<meta http-equiv="refresh"/.test(fs.readFileSync(`model/${sl}/index.html`, "utf8").slice(0, 2000)); } catch { return false; } };
const hidden = {};   // what the under-100 rule hid, per page, for the run log
const hide = (k, n = 1) => { hidden[k] = (hidden[k] || 0) + n; };

// cohorts: one row per maker code, model and model year (modelstats.json already leaves out a cohort with under 100 active cars AND under
// 100 cars off the road, and a model with under 500 active cars in all)
const cohorts = [];
for (const [key, v] of Object.entries(MS.m)) {
  const raw = key.split("|").slice(1).join("|"), make = makerName(v.name);
  for (const [y, a] of Object.entries(v.y)) cohorts.push({key, make, brand: brand(make), model: normModel(raw), raw, y: Number(y), act: a[C.active] || 0, off: a[C.offRoad] || 0, rc: a[C.recallsPer1000] || 0});
}

// ---- page parts
const CHART_CSS = `<style>.chart{margin:8px 0 6px;padding:12px 14px;background:var(--card);border:1px solid var(--line);border-radius:14px}.chart .br{display:grid;grid-template-columns:minmax(84px,34%) 1fr auto;gap:8px;align-items:center;padding:3px 0;font-size:.88rem}.chart .bl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.chart .bt{display:block;height:12px;background:var(--line);border-radius:4px;overflow:hidden}.chart .bt i{display:block;height:100%;background:var(--accent);border-radius:4px}.chart .bv{font-variant-numeric:tabular-nums;color:var(--muted);min-width:3.2em;text-align:end}.chart figcaption{color:var(--muted);font-size:.82rem;margin-top:8px}details.tv{margin:0 0 16px}details.tv summary{cursor:pointer;font-weight:700;color:var(--accent);padding:6px 0}.cite{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px;font-size:.92rem;user-select:all}.dl{display:inline-block;margin:4px 0 12px;padding:8px 14px;border:1px solid var(--accent);border-radius:10px;font-weight:700;text-decoration:none}.upd0{color:var(--muted);font-size:.9rem;margin:-4px 0 12px}.hl{display:block;padding:12px 0;border-bottom:1px solid var(--line);text-decoration:none;color:var(--fg)}.hl b{display:block;color:var(--accent)}.hl small{color:var(--muted)}</style>`;
// a bar chart: one hue, the value beside each bar, the exact value on hover (title); its table is the accessible view
const chart = (rows, {label, caption, fmtV = fmt}) => {
  const max = Math.max(...rows.map(r => r.v), 0) || 1;
  return `<figure class="chart" role="img" aria-label="${esc(label)}">${rows.map(r => `<div class="br" title="${esc(r.name)}: ${esc(fmtV(r.v))}"><span class="bl">${esc(r.name)}</span><span class="bt"><i style="width:${(r.v / max * 100).toFixed(1)}%"></i></span><span class="bv">${esc(fmtV(r.v))}</span></div>`).join("")}<figcaption>${caption}</figcaption></figure>`;
};
const table = (cols, rows, {open = false, summary = "הטבלה המלאה"} = {}) => `<details class="tv"${open ? " open" : ""}><summary>${esc(summary)}</summary><div class="dtw"><table class="dt"><thead><tr>${cols.map(c => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => i ? `<td>${c === null ? "–" : esc(c)}</td>` : `<th scope="row">${c}</th>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;
const csvCell = v => v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
const csv = (cols, rows) => "﻿" + [cols, ...rows].map(r => r.map(csvCell).join(",")).join("\n") + "\n";
const SRC = {
  active: ["רכב פרטי ומסחרי", "053cea08-09bc-40ec-8f7a-156f0677aff3"],
  cancel1: ["רכבים שירדו מהכביש (1)", "851ecab1-0622-4dbe-a6c7-f950cf82abf9"], cancel2: ["רכבים שירדו מהכביש (2)", "4e6b9724-4c1e-43f0-909a-154d4cc4e046"], cancel3: ["רכבים שירדו מהכביש (3)", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"],
  recalls: ["ריקולים לפי רכב", "36bf1404-0be4-49d2-82dc-2f1ead4a8b93"],
  deliv: ["מסירות רכבים חדשים", "602ac32d-19c0-4b41-88e0-e3ce8a7e80b7"], counts: ["ספירת רכבים לפי דגם", "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6"],
};
const srcUrl = id => `https://data.gov.il/api/3/action/datastore_search?resource_id=${id}`;
const srcLd = keys => keys.map(k => ({"@type": "Dataset", name: SRC[k][0], url: srcUrl(SRC[k][1]), creator: {"@type": "GovernmentOrganization", name: "משרד התחבורה והבטיחות בדרכים"}}));
const srcList = keys => keys.map(k => `<li>${esc(SRC[k][0])} (<bdi>${SRC[k][1]}</bdi>)</li>`).join("");
const citeOf = (title, url) => `${title}. לוחית, על בסיס נתוני משרד התחבורה. ${url}`;
const firstPublished = file => { try { const j = [...fs.readFileSync(file, "utf8").matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1])).find(x => x["@type"] === "Article"); return j && j.datePublished; } catch { return null; } };
const noindex = h => ENABLED ? h : h.replace("</head>", `<meta name="robots" content="noindex"></head>`);

// one stat page: p {slug, title, desc, dek, hero, tldr, chart, table, method (html), fields, keys (sources), date, csv {cols, rows}, variables, temporal}
function statPage(p) {
  const url = `${HUB}${p.slug}/`, file = `magazine/stats/${p.slug}/index.html`, csvUrl = `${HUB}${p.slug}.csv`;
  const published = firstPublished(file) || today;
  const top = `<p class="upd0">הנתונים עודכנו ב-<time datetime="${p.date}">${dmy(p.date)}</time></p>`;
  const body = `${p.chart}${p.table}
<h2>הורדת הנתונים</h2><p>אותה טבלה בקובץ CSV (UTF-8), לשימוש חופשי עם ציון המקור.</p><a class="dl" href="${csvUrl}" download>הורדת קובץ CSV</a>
<h2>שיטה</h2>${p.method}<h3>המאגרים והשדות</h3><ul>${srcList(p.keys)}</ul><p>השדות: ${p.fields}. הנתונים נכונים ל-<time datetime="${p.date}">${dmy(p.date)}</time>.</p><h3>מה הנתונים לא אומרים</h3><ul>${p.limits.map(x => `<li>${x}</li>`).join("")}</ul><p>תא שנבנה מפחות מ-${MIN} רכבים מוסתר (מסומן "–" בטבלה ונשאר ריק בקובץ). העמוד מציג סיכומים בלבד, בלי מספר רישוי ובלי שורה לרכב בודד.</p>
<h2>איך לצטט</h2><p class="cite">${esc(citeOf(p.title, url))}</p>
<p><a href="${HUB}">לכל הנתונים הפתוחים</a></p>`;
  let html = article({slug: `stats/${p.slug}`, section: "stats", title: p.title, desc: p.desc, published, modified: p.date, hero: p.hero, tldr: p.tldr, top, body,
    source: `מאגרי משרד התחבורה ב-data.gov.il (${[...new Set(p.keys.map(k => SRC[k][0].replace(/ \(\d\)$/, "")))].join(", ")}), נכון ל-<bdi>${dmy(p.date)}</bdi>.`});
  // the hub in the breadcrumb and the section tag; the Dataset next to the Article
  const ds = {"@context": "https://schema.org", "@type": "Dataset", name: p.title, description: p.desc, url, inLanguage: "he", license: LICENCE, isAccessibleForFree: true,
    creator: PUBLISHER, publisher: PUBLISHER, dateModified: p.date, datePublished: published, spatialCoverage: {"@type": "Place", name: "ישראל"}, ...(p.temporal ? {temporalCoverage: p.temporal} : {}),
    isBasedOn: srcLd(p.keys), variableMeasured: p.variables, citation: citeOf(p.title, url),
    distribution: [{"@type": "DataDownload", encodingFormat: "text/csv", contentUrl: csvUrl}]};
  html = html.replace(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema\.org","@type":"BreadcrumbList"[\s\S]*?)<\/script>/, () => ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], ["נתונים פתוחים", HUB], [p.title]])))
    .replace("</head>", ldTag(ds) + CHART_CSS + "</head>")
    .replace(`<a href="${SITE}magazine/">מגזין</a></p>`, `<a href="${SITE}magazine/">מגזין</a> › <a href="${HUB}">נתונים פתוחים</a></p>`)
    .replace(`href="${SITE}magazine/#stats"`, `href="${HUB}"`);
  fs.mkdirSync(`magazine/stats/${p.slug}`, {recursive: true});
  fs.writeFileSync(file, noindex(html));
  fs.writeFileSync(`magazine/stats/${p.slug}.csv`, csv(p.csv.cols, p.csv.rows));
  return {slug: p.slug, url, title: p.title, dek: p.dek, hero: p.heroStat, date: p.date, csvUrl};
}

// ---- (a) model population: active cars per model and model year
function population() {
  const g = new Map();
  for (const c of cohorts) {
    const k = c.make + "|" + c.model, e = g.get(k) || {k, make: c.make, model: c.model, y: {}, big: {}, raw: c.raw};
    if (c.act < MIN) { hide("population: model-year cells (one maker code) under 100 active cars"); }
    else e.y[c.y] = (e.y[c.y] || 0) + c.act;
    e.big[c.raw] = (e.big[c.raw] || 0) + c.act;
    g.set(k, e);
  }
  const yNow = Number(MS_DATE.slice(0, 4)), Y0 = yNow - 11, years = Array.from({length: 12}, (_, i) => Y0 + i);
  const rows = [...g.values()].map(e => {
    const slug = SLUGS[e.k], st = slug && STATS.get(slug);
    const disp = String(Object.entries(e.big).sort((a, b) => b[1] - a[1])[0][0]).toUpperCase().replace(/\s+/g, " ");
    const b = brand(e.make), name = st ? (/^[A-Za-z]/.test(st.label) && String(st.disp).toUpperCase().startsWith(String(st.label).toUpperCase()) ? st.disp : `${st.label} ${st.disp}`) : (disp.startsWith(b.toUpperCase() + " ") ? disp : `${b} ${disp}`);
    const older = Object.entries(e.y).filter(([y]) => Number(y) < Y0).reduce((s, [, n]) => s + n, 0);
    const total = Object.values(e.y).reduce((s, n) => s + n, 0);
    return {name, brand: b, slug: slug && modelOk(slug) ? slug : null, total, older, by: years.map(y => e.y[y] || 0)};
  }).filter(r => r.total >= MIN).sort((a, b) => b.total - a.total);
  const all = rows.reduce((s, r) => s + r.total, 0), N = rows.length, SHOW = 50;
  const yrTot = years.map((y, i) => [y, rows.reduce((s, r) => s + r.by[i], 0)]).sort((a, b) => b[1] - a[1])[0];
  const cols = ["דגם", "יצרן", "סך הכול", `${Y0 - 1} ומטה`, ...years.map(String)];
  const cell = n => n >= MIN ? fmt(n) : null;
  const link = r => r.slug ? `<a href="${SITE}model/${r.slug}/">${esc(r.name)}</a>` : esc(r.name);
  const title = "כמה רכבים מכל דגם על הכביש בישראל, לפי שנתון";
  return statPage({slug: "model-population", title, date: MS_DATE, temporal: `${Y0}/${yNow}`,
    desc: `מספר הרכבים הפעילים בישראל מכל דגם לפי שנת ייצור, מנתוני משרד התחבורה: ${N} דגמים, ${fmt(all)} רכבים. טבלה מלאה להורדה ושיטת החישוב.`,
    dek: `${fmt(all)} רכבים פעילים ב-${N} דגמים, לפי שנת ייצור.`,
    hero: `<div class="hero"><small>רכבים פעילים בטבלה</small><strong>${fmt(all)}</strong><em>ב-${N} דגמים, נכון ל-${dmy(MS_DATE)}</em></div>`, heroStat: {n: fmt(all), l: "רכבים פעילים בטבלה"},
    tldr: [`${esc(rows[0].name)} הוא הדגם עם הכי הרבה רכבים פעילים: ${fmt(rows[0].total)}.`, `מבין שנות הייצור ${Y0} עד ${yNow}, בשנתון ${yrTot[0]} הכי הרבה רכבים פעילים בטבלה (${fmt(yrTot[1])}).`, `הטבלה כוללת ${N} דגמים עם לפחות 500 רכבים פעילים. הקובץ להורדה כולל את כולם.`],
    chart: chart(rows.slice(0, 20).map(r => ({name: r.name, v: r.total})), {label: `20 הדגמים עם הכי הרבה רכבים פעילים. בראש: ${rows[0].name}, ${fmt(rows[0].total)} רכבים.`, caption: "20 הדגמים עם הכי הרבה רכבים פעילים, בכל שנות הייצור."}),
    table: table(cols, rows.slice(0, SHOW).map(r => [link(r), r.brand, fmt(r.total), cell(r.older), ...r.by.map(cell)]), {summary: `הטבלה לפי שנתון (${SHOW} הדגמים הגדולים; כל ${N} הדגמים בקובץ)`}),
    method: `<p>כל רכב במאגר הרכבים הפעילים של משרד התחבורה נספר פעם אחת, לפי קוד היצרן, הכינוי המסחרי ושנת הייצור. כמו בדפי הדגמים באתר, כינויים שמבדילים רק בסוג מרכב או בהנעה (למשל HSD או SDN) מאוחדים לדגם אחד, ודגם שמיוצר בכמה מפעלים נספר יחד כשלשם היצרן אותו בסיס. "סך הכול" הוא סכום התאים המוצגים.</p><p>נכללים רק דגמים עם לפחות 500 רכבים פעילים בכל השנתונים. שנתון של קוד יצרן עם פחות מ-${MIN} רכבים פעילים אינו מוצג ואינו נספר בסך הכול.</p>`,
    fields: "tozeret_cd (קוד יצרן), tozeret_nm (שם יצרן), kinuy_mishari (כינוי מסחרי), shnat_yitzur (שנת ייצור)", keys: ["active"],
    limits: ["כמה כל רכב נוסע, באיזה מצב הוא ואיפה הוא נמצא.", "מי הבעלים: הספירה כוללת רכבים פרטיים, רכבי ליסינג, השכרה וחברה יחד.", "דגמים קטנים (פחות מ-500 רכבים פעילים) אינם בטבלה, ולכן הסך הכול נמוך מעט מכל הרכבים על הכביש.", "שנת ייצור אינה תמיד שנת העלייה לכביש."],
    variables: ["רכבים פעילים לפי דגם ושנת ייצור"],
    csv: {cols: ["model", "maker", "total_active", `model_year_${Y0 - 1}_or_older`, ...years.map(y => "model_year_" + y)], rows: rows.map(r => [r.name, r.brand, r.total, r.older >= MIN ? r.older : null, ...r.by.map(n => n >= MIN ? n : null)])}});
}

// ---- (b) leaving the road: the share of the cars of a model year already off the road, nationally and per maker
function offRoad() {
  const yNow = Number(MS_DATE.slice(0, 4)), Y0 = 2000, Y1 = yNow - 2;
  const nat = {};
  for (const c of cohorts) { const t = nat[c.y] || (nat[c.y] = {act: 0, off: 0}); t.act += c.act; t.off += c.off; }
  const years = Object.keys(nat).map(Number).filter(y => y >= Y0 && y <= Y1).sort();
  const natRows = years.map(y => ({y, n: nat[y].act + nat[y].off, off: nat[y].off})).filter(r => { if (r.n < MIN) { hide("off-road: national model-year cells"); return false; } return true; });
  const BANDS = [[2001, 2005], [2006, 2010], [2011, 2015], [2016, 2020]];
  const mk = new Map();
  for (const c of cohorts) { const bi = BANDS.findIndex(([a, b]) => c.y >= a && c.y <= b); if (bi < 0) continue; const e = mk.get(c.brand) || {brand: c.brand, b: BANDS.map(() => ({n: 0, off: 0}))}; e.b[bi].n += c.act + c.off; e.b[bi].off += c.off; mk.set(c.brand, e); }
  const size = e => e.b.reduce((s, x) => s + x.n, 0);
  const big = [...mk.values()].filter(e => size(e) >= 10000).sort((a, b) => size(b) - size(a));
  const rest = {brand: "יצרנים אחרים", b: BANDS.map((_, i) => [...mk.values()].filter(e => size(e) < 10000).reduce((s, e) => ({n: s.n + e.b[i].n, off: s.off + e.b[i].off}), {n: 0, off: 0}))};
  const mRows = [...big, rest];
  for (const e of mRows) for (const x of e.b) if (x.n > 0 && x.n < MIN) hide("off-road: maker x model-year-band cells");
  const share = x => x.n >= MIN ? x.off / x.n * 100 : null;
  const at = y => natRows.find(r => r.y === y);
  const pick = [2010, 2015, 2020].filter(at);
  const title = "כמה רכבים כבר ירדו מהכביש, לפי שנתון ויצרן";
  const bandName = ([a, b]) => `${a}–${b}`;
  return statPage({slug: "off-road-by-year", title, date: MS_DATE, temporal: `${Y0}/${Y1}`,
    desc: "איזה חלק מהרכבים של כל שנת ייצור כבר ירד מהכביש בישראל, בכל היצרנים ולפי יצרן, מנתוני משרד התחבורה. טבלה להורדה ושיטת החישוב.",
    dek: pick.length ? `מרכבי שנתון ${pick[0]}, ${f1(share(at(pick[0])))} אחוזים כבר ירדו מהכביש.` : "החלק מכל שנתון שכבר ירד מהכביש.",
    hero: pick.length ? `<div class="hero"><small>מרכבי שנתון ${pick[0]} כבר ירדו מהכביש</small><strong>${f1(share(at(pick[0])))}%</strong><em>מתוך ${fmt(at(pick[0]).n)} רכבים שנספרו</em></div>` : "",
    heroStat: pick.length ? {n: f1(share(at(pick[0]))) + "%", l: `מרכבי שנתון ${pick[0]} ירדו מהכביש`} : null,
    tldr: [...pick.map(y => `מרכבי שנתון ${y} שנספרו, ${f1(share(at(y)))} אחוזים כבר ירדו מהכביש.`), "ככל שהשנתון ותיק יותר, חלק גדול יותר ממנו ירד מהכביש. השוואה בין יצרנים נכונה רק בתוך אותה קבוצת שנתונים."],
    chart: chart(natRows.map(r => ({name: String(r.y), v: r.off / r.n * 100})), {label: `החלק מכל שנתון שכבר ירד מהכביש, ${natRows[0].y} עד ${natRows[natRows.length - 1].y}.`, caption: "באחוזים, בכל היצרנים: רכבים שירדו מהכביש מתוך כל הרכבים של השנתון שנספרו.", fmtV: v => f1(v) + "%"}),
    table: table(["שנתון", "רכבים שנספרו", "ירדו מהכביש", "אחוז שירד"], natRows.map(r => [String(r.y), fmt(r.n), fmt(r.off), f1(r.off / r.n * 100)]), {summary: "הטבלה לפי שנתון, בכל היצרנים"})
      + `<h2>לפי יצרן וקבוצת שנתונים</h2><p>היצרנים מסודרים לפי מספר הרכבים שנספרו, לא לפי האחוז. יצרנים עם פחות מ-10,000 רכבים בכל הקבוצות מאוחדים לשורה אחת.</p>`
      + table(["יצרן", ...BANDS.map(b => `${bandName(b)} (%)`)], mRows.map(e => [esc(e.brand), ...e.b.map(x => share(x) === null ? null : f1(share(x)))]), {open: true, summary: "אחוז הרכבים שירדו מהכביש, לפי יצרן"}),
    method: `<p>לכל שנת ייצור: מספר הרכבים שירדו מהכביש (ביטול רישום סופי) מחולק בסכום הרכבים הפעילים והרכבים שירדו מהכביש מאותה שנת ייצור. הספירה נעשית לפי קוד היצרן, הכינוי המסחרי ושנת הייצור, ומסוכמת לכל היצרנים או לכל יצרן.</p><p>נכללים רק דגמים שיש מהם היום לפחות 500 רכבים פעילים, ושנתון של קוד יצרן נכלל רק כשיש בו לפחות ${MIN} רכבים פעילים או ${MIN} רכבים שירדו מהכביש. השנתונים האחרונים (${Y1 + 1} ואילך) אינם בטבלה, כי כמעט אף רכב מהם עוד לא ירד מהכביש.</p>`,
    fields: "tozeret_cd, tozeret_nm, kinuy_mishari, shnat_yitzur (בשני סוגי המאגרים)", keys: ["active", "cancel1", "cancel2", "cancel3"],
    limits: ["למה רכב ירד מהכביש (גריטה, תאונה, ייצוא או סיבה אחרת) ומתי.", "דגם שכמעט כל הרכבים שלו כבר ירדו מהכביש אינו נכלל, ולכן בשנתונים הוותיקים האחוז האמיתי גבוה מהמוצג.", "האחוז של יצרן תלוי בתמהיל הדגמים ובשימוש ברכבים (למשל ליסינג והשכרה), ולכן אינו מדד לאיכות או לאמינות.", "האם רכב מסוים ירד מהכביש: את זה בודקים לפי מספר רישוי."],
    variables: ["רכבים שנספרו לפי שנת ייצור", "רכבים שירדו מהכביש", "אחוז הרכבים שירדו מהכביש"],
    csv: {cols: ["maker", "model_years", "cars_counted", "cars_off_road", "share_off_road_pct"],
      rows: [...natRows.map(r => ["כל היצרנים", String(r.y), r.n, r.off, f1(r.off / r.n * 100)]), ...mRows.flatMap(e => e.b.map((x, i) => [e.brand, bandName(BANDS[i]), x.n >= MIN ? x.n : null, x.n >= MIN ? x.off : null, share(x) === null ? null : f1(share(x))]))]}});
}

// ---- (c) open recalls per 1,000 active cars, per maker
function recalls() {
  const mk = new Map(); let natAct = 0, natRc = 0;
  for (const c of cohorts) {
    if (c.act < MIN) { if (c.act > 0) hide("recalls: model-year cells (one maker code) under 100 active cars, left out"); continue; }
    const e = mk.get(c.brand) || {brand: c.brand, act: 0, rc: 0}; e.act += c.act; e.rc += c.rc * c.act / 1000; mk.set(c.brand, e); natAct += c.act; natRc += c.rc * c.act / 1000;
  }
  const BIG = 1000, big = [...mk.values()].filter(e => e.act >= BIG).sort((a, b) => b.act - a.act);
  const small = [...mk.values()].filter(e => e.act < BIG), rest = {brand: "יצרנים אחרים", act: small.reduce((s, e) => s + e.act, 0), rc: small.reduce((s, e) => s + e.rc, 0)};
  const rows = [...big, ...(rest.act >= MIN ? [rest] : [])];
  if (rest.act > 0 && rest.act < MIN) hide("recalls: the other-makers row");
  const per = e => e.rc / e.act * 1000, zero = big.filter(e => per(e) < 0.05).length;
  const title = "ריקולים פתוחים לכל 1,000 רכבים פעילים, לפי יצרן";
  return statPage({slug: "open-recalls-by-maker", title, date: MS_DATE,
    desc: `כמה מכל 1,000 רכבים פעילים בישראל עדיין עם ריקול פתוח, לפי יצרן, מנתוני משרד התחבורה: ${f1(natRc / natAct * 1000)} בממוצע. טבלה להורדה ושיטת החישוב.`,
    dek: `${f1(natRc / natAct * 1000)} מכל 1,000 רכבים פעילים עדיין עם ריקול פתוח.`,
    hero: `<div class="hero"><small>רכבים עם ריקול פתוח לכל 1,000 רכבים פעילים</small><strong>${f1(natRc / natAct * 1000)}</strong><em>בכל היצרנים, נכון ל-${dmy(MS_DATE)}</em></div>`, heroStat: {n: f1(natRc / natAct * 1000), l: "ריקולים פתוחים לכל 1,000 רכבים"},
    tldr: [`בכל היצרנים יחד, ${f1(natRc / natAct * 1000)} מכל 1,000 רכבים פעילים עדיין עם ריקול פתוח (כ-${fmt(natRc)} רכבים).`, `ל-${zero} מתוך ${big.length} היצרנים עם לפחות ${fmt(BIG)} רכבים פעילים אין כמעט רכבים עם ריקול פתוח ברשימה.`, "מספר גבוה אומר לרוב שנפתח ריקול חדש והתיקונים עוד נמשכים. ריקול מתוקן בדרך כלל ללא עלות אצל היבואן."],
    chart: chart(big.slice(0, 20).map(e => ({name: e.brand, v: per(e)})), {label: "ריקולים פתוחים לכל 1,000 רכבים פעילים, ל-20 היצרנים עם הכי הרבה רכבים פעילים.", caption: "20 היצרנים עם הכי הרבה רכבים פעילים, מסודרים לפי גודל הצי. הערך: רכבים עם ריקול פתוח לכל 1,000 רכבים פעילים.", fmtV: f1}),
    table: table(["יצרן", "רכבים פעילים", "רכבים עם ריקול פתוח (בקירוב)", "לכל 1,000"], rows.map(e => [esc(e.brand), fmt(e.act), fmt(e.rc), f1(per(e))]), {summary: "הטבלה לכל היצרנים"}),
    method: `<p>לכל קוד יצרן, דגם ושנת ייצור עם לפחות ${MIN} רכבים פעילים: מספר הרכבים הפעילים שמופיעים ברשימת הריקולים לפי רכב, כלומר עם לפחות ריקול אחד שעוד לא סומן כמתוקן, לכל 1,000 רכבים פעילים. השיעור של כל שנתון מוכפל במספר הרכבים בו, והתוצאות מסוכמות לפי יצרן. השיעור לכל שנתון שמור בעיגול לעשירית, ולכן מספר הרכבים עם ריקול פתוח הוא בקירוב (עד עשירית לכל 1,000).</p><p>היצרנים מסודרים לפי מספר הרכבים הפעילים. יצרנים עם פחות מ-${fmt(BIG)} רכבים פעילים מאוחדים לשורה אחת. הספירה כוללת רק דגמים עם לפחות 500 רכבים פעילים.</p>`,
    fields: "MISPAR_RECHEV ברשימת הריקולים, רק כדי לספור את הרכבים מכל דגם ושנתון שמופיעים בה; tozeret_cd, tozeret_nm, kinuy_mishari, shnat_yitzur במאגר הרכבים הפעילים", keys: ["active", "recalls"],
    limits: ["אם הדגם אמין או בטוח: ריקול נפתח גם כאמצעי זהירות, ומספר גבוה משקף בדרך כלל קמפיין תיקון שעדיין נמשך.", "מתי נפתח הריקול ומה הוא מתקן: את זה מפרטת רשימת הריקולים לפי דגם.", "ריקול חדש מאוד עוד לא תמיד מופיע ברשימה, ותיקון שנעשה לאחרונה עוד לא תמיד נרשם.", "אם לרכב מסוים יש ריקול פתוח: את זה בודקים לפי מספר רישוי."],
    variables: ["רכבים פעילים", "רכבים עם ריקול פתוח", "רכבים עם ריקול פתוח לכל 1,000 רכבים פעילים"],
    csv: {cols: ["maker", "active_cars", "cars_with_open_recall_approx", "per_1000_active"], rows: [...rows.map(e => [e.brand, e.act, Math.round(e.rc), f1(per(e))]), ["כל היצרנים", natAct, Math.round(natRc), f1(natRc / natAct * 1000)]]}});
}

// ---- (d) market share of new private cars per maker, the last 12 closed months
function marketShare() {
  const cur = MK_DATE.slice(0, 4) + MK_DATE.slice(5, 7), keys = Object.keys(MK.months).filter(k => k < cur).sort();
  // the latest month counts only when it looks whole (magazine.mjs's rule: at least 60% of the average of the three months before it)
  const last3 = keys.slice(-4, -1).map(k => MK.months[k]);
  if (last3.length && MK.months[keys[keys.length - 1]] < 0.6 * last3.reduce((a, b) => a + b, 0) / last3.length) keys.pop();
  const win = keys.slice(-12), prev = keys.slice(-24, -12);
  if (win.length < 12) throw new Error("market.json: fewer than 12 closed months");
  const sum = (o, ks) => ks.reduce((s, k) => s + (o[k] || 0), 0);
  const by = new Map();
  for (const [name, o] of Object.entries(MK.makers)) { const b = brand(name), e = by.get(b) || {brand: b, n: 0, p: 0}; e.n += sum(o, win); e.p += sum(o, prev); by.set(b, e); }
  const tot = sum(MK.months, win), ptot = prev.length === 12 ? sum(MK.months, prev) : 0;
  const all = [...by.values()].filter(e => e.n > 0 || e.p > 0);
  const shown = all.filter(e => e.n >= MIN).sort((a, b) => b.n - a.n), other = all.filter(e => e.n < MIN);
  hide("market share: makers with under 100 new cars in the 12 months, folded into the other-makers row", other.filter(e => e.n > 0).length);
  const rest = {brand: "יצרנים אחרים", n: other.reduce((s, e) => s + e.n, 0), p: other.reduce((s, e) => s + e.p, 0)};
  const rows = [...shown, ...(rest.n >= MIN ? [rest] : [])];
  const sh = (n, t) => n / t * 100, pCell = e => ptot && e.p >= MIN ? f1(sh(e.p, ptot)) : null;
  for (const e of rows) if (ptot && e.p > 0 && e.p < MIN) hide("market share: previous-12-months cells");
  const from = ymLabel(win[0]), to = ymLabel(win[win.length - 1]), top3 = shown.slice(0, 3).reduce((s, e) => s + e.n, 0), over1 = shown.filter(e => sh(e.n, tot) >= 1).length;
  const title = "נתח השוק של רכבים פרטיים חדשים לפי יצרן, 12 חודשים";
  return statPage({slug: "new-car-market-share", title, date: MK_DATE, temporal: `${win[0].slice(0, 4)}-${win[0].slice(4)}/${win[11].slice(0, 4)}-${win[11].slice(4)}`,
    desc: `כמה רכבים פרטיים חדשים נמסרו בישראל מכל יצרן מ${from} עד ${to}, ונתח השוק של כל אחד, מנתוני משרד התחבורה. טבלה להורדה ושיטת החישוב.`,
    dek: `${fmt(tot)} רכבים פרטיים חדשים נמסרו מ${from} עד ${to}.`,
    hero: `<div class="hero"><small>רכבים פרטיים חדשים שנמסרו ב-12 חודשים</small><strong>${fmt(tot)}</strong><em>מ${from} עד ${to}</em></div>`, heroStat: {n: fmt(tot), l: "רכבים פרטיים חדשים ב-12 חודשים"},
    tldr: [`מ${from} עד ${to} נמסרו ${fmt(tot)} רכבים פרטיים חדשים.`, `${esc(shown[0].brand)} עם נתח השוק הגדול ביותר: ${f1(sh(shown[0].n, tot))} אחוזים. שלושת היצרנים הגדולים יחד: ${f1(sh(top3, tot))} אחוזים.`, `ל-${over1} יצרנים נתח של אחוז אחד או יותר.`],
    chart: chart(shown.slice(0, 20).map(e => ({name: e.brand, v: sh(e.n, tot)})), {label: `נתח השוק של 20 היצרנים הגדולים, ${from} עד ${to}. בראש: ${shown[0].brand}, ${f1(sh(shown[0].n, tot))} אחוזים.`, caption: `באחוזים מכל הרכבים הפרטיים החדשים שנמסרו מ${from} עד ${to}.`, fmtV: v => f1(v) + "%"}),
    table: table(["יצרן", "רכבים שנמסרו", "נתח שוק (%)", "נתח ב-12 החודשים הקודמים (%)"], rows.map(e => [esc(e.brand), fmt(e.n), f1(sh(e.n, tot)), pCell(e)]), {summary: "הטבלה לכל היצרנים"}),
    method: `<p>לכל חודש סגור: סכום הרכבים הפרטיים החדשים שנמסרו (השדה car_num, רק סוג דגם P, רכב פרטי) לפי יצרן. נתח השוק הוא סכום 12 החודשים של היצרן מחולק בסך כל המסירות באותם חודשים. העמודה האחרונה היא אותו חישוב ל-12 החודשים שלפניהם.</p><p>שם היצרן נלקח ממאגר ספירת הרכבים לפי קוד היצרן, ושמות שונים של אותו מותג (למשל "מרצדס" ו"מרצדס בנץ") מאוחדים. חודש נחשב סגור רק כשהוא לא נראה חלקי (לפחות 60 אחוזים מממוצע שלושת החודשים שלפניו). יצרנים עם פחות מ-${MIN} מסירות בתקופה מאוחדים לשורה אחת.</p>`,
    fields: "sgira_month (חודש), sug_degem (סוג דגם), tozeret_cd (קוד יצרן), car_num (מספר רכבים); tozar (שם היצרן) במאגר ספירת הרכבים", keys: ["deliv", "counts"],
    limits: ["כמה עלה כל רכב ומה מחיר העסקה.", "מי קנה: המסירות כוללות גם ציי ליסינג, השכרה וחברות.", "מכירות שנחתמו ועוד לא נמסרו, ויבוא אישי שאינו במאגר המסירות.", "רכבים מסחריים ואופנועים אינם בספירה."],
    variables: ["רכבים פרטיים חדשים שנמסרו", "נתח שוק"],
    csv: {cols: ["maker", "new_private_cars", "share_pct", "share_previous_12_months_pct"], rows: [...rows.map(e => [e.brand, e.n, f1(sh(e.n, tot)), pCell(e)]), ["כל היצרנים", tot, "100.0", ptot ? "100.0" : null]]}});
}

// ---- the hub
function hub(pages) {
  const title = "נתונים פתוחים על רכב בישראל", desc = "טבלאות פתוחות מנתוני משרד התחבורה: כמה רכבים מכל דגם על הכביש, כמה ירדו מהכביש, ריקולים פתוחים לפי יצרן ונתח השוק של רכבים חדשים. להורדה, עם שיטה.";
  const date = pages.map(p => p.date).sort().pop(), published = firstPublished("magazine/stats/index.html") || today;
  const ld = {"@context": "https://schema.org", "@type": "DataCatalog", name: title, description: desc, url: HUB, inLanguage: "he", publisher: PUBLISHER, creator: AUTHOR, license: LICENCE, dateModified: date,
    dataset: pages.map(p => ({"@type": "Dataset", name: p.title, url: p.url, distribution: [{"@type": "DataDownload", encodingFormat: "text/csv", contentUrl: p.csvUrl}]}))};
  const art = {"@context": "https://schema.org", "@type": "Article", headline: title, datePublished: published, dateModified: date, inLanguage: "he", author: AUTHOR, publisher: PUBLISHER, mainEntityOfPage: HUB, image: [SITE + "og.png"]};
  const html = `${head(title + " | לוחית", desc, HUB, "article").replace("</head>", ldTag(ld) + ldTag(art) + ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], ["נתונים פתוחים"]])) + CHART_CSS + "</head>")}<p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}magazine/">מגזין</a></p>
<h1>${esc(title)}</h1>
<p class="byline"><a href="${ABOUT_URL}" rel="author">מערכת לוחית</a> · <time datetime="${published}">${dmy(published)}</time></p>
${shareRow({slug: "stats", title, dek: desc, url: HUB})}
<p class="upd0">הנתונים עודכנו ב-<time datetime="${date}">${dmy(date)}</time></p>
<div class="card tldr"><b>בקצרה</b><ul><li>${pages.length} טבלאות מהמאגרים הפתוחים של משרד התחבורה, כל אחת עם תרשים, שיטת חישוב וקובץ CSV להורדה.</li><li>סיכומים בלבד: אין מספרי רישוי ואין שורה לרכב בודד, ותא שנבנה מפחות מ-${MIN} רכבים מוסתר.</li><li>מתעדכן פעם בחודש, עם רענון הנתונים.</li></ul></div>
<h2>הטבלאות</h2><div class="card">${pages.map(p => `<a class="hl" href="${p.url}"><b>${esc(p.title)}</b>${p.hero ? `<span>${esc(p.hero.n)} · ${esc(p.hero.l)}</span><br>` : ""}<small>${esc(p.dek)} עודכן ב-${dmy(p.date)}.</small></a>`).join("")}</div>
<h2>שימוש בנתונים</h2><p>מותר להעתיק, לפרסם ולעבד את הטבלאות, גם לשימוש מסחרי, עם ציון המקור: "לוחית, על בסיס נתוני משרד התחבורה" וקישור לעמוד הטבלה. הנתונים המקוריים מתפרסמים ב-data.gov.il לפי <a href="${LICENCE}" rel="noopener">תנאי השימוש של האתר</a>. לוחית אינה קשורה למשרד התחבורה, והטבלאות אינן פרסום רשמי שלו.</p>
<h2>איך לצטט</h2><p class="cite">${esc(citeOf("שם הטבלה", "קישור לעמוד הטבלה"))}</p><p class="muted">למשל: ${esc(citeOf(pages[0].title, pages[0].url))}</p>
<p class="src">מקור: מאגרי משרד התחבורה ב-data.gov.il (רכב פרטי ומסחרי, רכבים שירדו מהכביש, ריקולים לפי רכב, מסירות רכבים חדשים, ספירת רכבים לפי דגם), נכון ל-<bdi>${dmy(date)}</bdi>.</p>
${shareRow({slug: "stats", title, dek: desc, url: HUB}, true)}
<p><a href="${SITE}magazine/">לכל הכתבות במגזין</a></p>${foot}`;
  fs.mkdirSync("magazine/stats", {recursive: true});
  fs.writeFileSync("magazine/stats/index.html", noindex(html));
  return date;
}

const pages = [population(), offRoad(), recalls(), marketShare()];
const hubDate = hub(pages);
const urls = [HUB, ...pages.map(p => p.url)];
if (ENABLED) sitemapSet([[HUB, hubDate], ...pages.map(p => [p.url, p.date])]); else sitemapRemove(urls);
console.log(`open-stats: ${pages.length} pages and the hub, ${ENABLED ? "published (indexable, in the sitemap)" : "draft (noindex, not in the sitemap)"}`);
for (const [k, n] of Object.entries(hidden)) console.log(`  hidden (under ${MIN} cars): ${k}: ${n}`);
