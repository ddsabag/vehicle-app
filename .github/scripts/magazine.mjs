// Builds the monthly market article (magazine/<YYYY-MM>/index.html), magazine/index.html, magazine/posts.json and sitemap entries
// from market.json. The prose comes from Claude (magazine-ai.mjs) when ANTHROPIC_API_KEY is set and the draft passes check(), otherwise from a
// fixed template; the title always comes from the data. The page itself (byline, share rows, source line, home, about page, feed.json) is
// the shared magazine template in magazine-page.mjs, and every run wraps the articles already out in it again (their text as published).
// run: node .github/scripts/magazine.mjs [YYYYMM]   (default: latest closed month in market.json)
//   node .github/scripts/magazine.mjs --rebuild-all: only the articles already out, the home, about page, feed and sitemap (no market data)
//   MAGAZINE_DRY=1: the comparison run (magazine.yml, part ai-test): writes out/magazine-ai/<slug>.json with the template and Claude's draft
//   side by side, and no site file. Its output holds token counts, so the workflow seals it before it leaves the run.
import fs from "node:fs";
import {SITE, esc, article, rebuildAll, subTop, subScript, plateCard} from "./magazine-page.mjs";
import {brandLabel} from "./brands.mjs";
import {prose, FORBIDDEN_WORDS, misplaced} from "./magazine-ai.mjs";
import {build as marketIntel, modelNames} from "./market-intel.mjs";
import {byNewest} from "./posts-order.mjs";
import {styleCheck, pretty, pre, GLUED, percents, opening} from "./magazine-style.mjs";
// --rebuild-all: every article already out in the current template again (its text as published), plus the home, about page, feed and
// sitemap; reads no market data and writes no new article
if (process.argv.includes("--rebuild-all")) { console.log("magazine: rebuilt", rebuildAll(), "articles"); process.exit(0); }
const M = JSON.parse(fs.readFileSync("market.json", "utf8"));
const fmt = n => Math.round(n).toLocaleString("en-US");
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const keys = Object.keys(M.months).sort();
const ym = process.argv[2] || keys[keys.length - 1];
const year = Number(ym.slice(0, 4)), mon = Number(ym.slice(4)), prevYm = String(year - 1) + ym.slice(4);
const monthName = MONTHS[mon - 1], label = `${monthName} ${year}`, slug = `${year}-${String(mon).padStart(2, "0")}`;
const now = new Date();
// publish only a closed month, and hold one that looks partial (exit 3): under 60% of the average of the three months before it, and also under 60% of the same month a year
// earlier. The second half is for December: three of the four in the data have 33% to 60% of the months before them, so by the first half alone December's article would
// have been refused every such year (28.12.2026). A run by hand (ANY_MONTH=1, magazine.yml) writes a held month
if (!M.months[ym] || ym >= `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`) { console.error("month is not closed:", ym); process.exit(2); }
const before = keys.filter(k => k < ym).slice(-3).map(k => M.months[k]), low = n => M.months[ym] < 0.6 * n;
if (process.env.ANY_MONTH !== "1" && before.length && low(before.reduce((a, b) => a + b, 0) / before.length) && (!M.months[prevYm] || low(M.months[prevYm]))) { console.error("month looks partial:", ym); process.exit(3); }

const total = M.months[ym], prev = M.months[prevYm] || 0, chg = prev ? (total - prev) / prev * 100 : null;
const rank = (obj, n) => Object.entries(obj).map(([k, v]) => [k, v[ym] || 0]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, n);
const models = rank(M.models, 5).map(([k, n]) => ({name: ((mk, md) => [/^[A-Za-z]/.test(mk) && md.toUpperCase().startsWith(mk.toUpperCase()) ? "" : mk, md].filter(Boolean).join(" "))(brandLabel(k.split("|")[0]), pretty(k.split("|").slice(1).join(" "))), key: k, n}));
const makers = rank(M.makers, 5).map(([k, n]) => ({name: pretty(brandLabel(k)), n}));
const bodies = rank(M.bodies, 3).map(([k, n]) => ({name: k, n, pct: Math.round(n / total * 100)}));
const sumYtd = y => Object.entries(M.months).filter(([k]) => k.startsWith(String(y)) && Number(k.slice(4)) <= mon).reduce((a, [, v]) => a + v, 0);
const ytd = sumYtd(year), ytdPrev = mon > 1 ? sumYtd(year - 1) : 0, ytdChg = ytdPrev ? (ytd - ytdPrev) / ytdPrev * 100 : null;   // in January the year so far is the month itself: no paragraph on it
const pct = x => Math.round(Math.abs(x));
const dir = (c, up = "עלייה", down = "ירידה") => c === null ? "" : pct(c) < 2 ? "שינוי קטן" : c > 0 ? up : down;
const move = c => pct(c) === 0 ? "כמעט ללא שינוי" : `${c > 0 ? "עלייה" : "ירידה"}${pct(c) === 1 ? " קלה" : ""} של כ-${pct(c)}%`;   // never "of about 0%"

// supply swings per model from the market-intelligence agent (same files, no extra data). Only when its window ends at this article's month,
// and always from the fixed template: the numbers come straight from market.json, the wording is the agent's hedged wording.
let swings = null;
try {
  const st = JSON.parse(fs.readFileSync("modelstats.json", "utf8")), r = marketIntel(M, st, modelNames());
  if (r.window[r.window.length - 1] === ym) swings = r;
} catch (e) { console.error("market intel skipped:", e.message); }
// what changed since last month, so the lead can open with the month's real story (docs/magazine-writing-rules.md, section 6)
const prevMonthKey = keys[keys.indexOf(ym) - 1] || null;
const leaderIn = (obj, k) => k ? (Object.entries(obj).map(([n, v]) => [n, v[k] || 0]).sort((a, b) => b[1] - a[1])[0] || [null])[0] : null;
const lastModelLeader = leaderIn(M.models, prevMonthKey), lastMakerLeader = leaderIn(M.makers, prevMonthKey);
const best = Math.max(...keys.filter(k => k < ym).map(k => M.months[k]), 0), sameMonthBest = Math.max(...keys.filter(k => k < ym && k.slice(4) === ym.slice(4)).map(k => M.months[k]), 0);
// facts handed to the writer; every number allowed in the prose comes from here
const facts = {
  month: label, total, same_month_last_year: prev, change_percent_vs_last_year: chg === null ? null : pct(chg), change_direction: dir(chg),
  top_models: models.map(m => ({model: m.name, deliveries: m.n})), top_makers: makers.map(m => ({maker: m.name, deliveries: m.n})),
  top_body_types: bodies.map(b => ({type: b.name, deliveries: b.n, share_percent: b.pct})),
  what_changed: {model_leader_is_new: !!lastModelLeader && lastModelLeader !== models[0].key, maker_leader_is_new: !!lastMakerLeader && brandLabel(lastMakerLeader) !== makers[0].name,
    highest_month_in_the_data: best > 0 && total > best, [`highest_${"month"}_of_its_name_in_the_data`]: sameMonthBest > 0 && total > sameMonthBest},
  year_to_date: ytd, year_to_date_last_year: ytdPrev, ytd_change_percent: ytdChg === null ? null : pct(ytdChg), ytd_direction: dir(ytdChg)
};
const allowed = new Set([...JSON.stringify(facts).matchAll(/\d[\d.]*\d|\d/g)].map(m => m[0]));
for (let i = 0; i <= 12; i++) allowed.add(String(i));
for (let y = 2020; y <= 2030; y++) allowed.add(String(y));
const FORBIDDEN = new RegExp(FORBIDDEN_WORDS.join("|"));   // בגלל, הסיבה, כתוצאה, עקב, צפוי, תחזית, צפויה, נראה כי, ככל הנראה

const template = () => ({
  // the headline says the finding, not the report's name
  title: prev ? `${label}: המסירות ${dir(chg) === "שינוי קטן" ? "כמעט ללא שינוי" : (chg > 0 ? "עלו" : "ירדו") + ` ב-${pct(chg)}%`}, ${models[0].name} בראש` : `מה נמכר ב${label}: ${models[0].name} בראש`,
  lead: `ב${monthName} ${year} נמסרו בישראל ${fmt(total)} רכבים פרטיים חדשים${prev ? `, ${move(chg)} לעומת ${monthName} אשתקד (${fmt(prev)})` : ""}. ${makers[0].name} הובילה בין היצרנים, ובין הדגמים הוביל ${models[0].name}.`,
  bodies_p: `לפי סוג המרכב, ${bodies.map(b => `${b.name} היו ${b.pct}% מהמסירות (${fmt(b.n)} רכבים)`).join(", ")}.`,
  ytd_p: ytdPrev ? `מתחילת ${year} ועד סוף ${monthName} נמסרו ${fmt(ytd)} רכבים, לעומת ${fmt(ytdPrev)} בתקופה המקבילה אשתקד (${move(ytdChg)}).` : "",
  tldr: [
    `ב${monthName} ${year} נמסרו ${fmt(total)} רכבים פרטיים חדשים${prev && pct(chg) > 1 ? `, ${move(chg)} לעומת ${monthName} אשתקד` : ""}.`,
    `${models[0].name} הדגם המוביל עם ${fmt(models[0].n)} רכבים, ${pre("ו", makers[0].name)} היצרנית המובילה עם ${fmt(makers[0].n)}.`,
    `${bodies[0].name} הם סוג המרכב הנפוץ ביותר, עם ${bodies[0].pct}% מהמסירות.`
  ],
  faq: [
    {q: `כמה רכבים חדשים נמסרו בישראל ב${monthName} ${year}?`, a: `נמסרו ${fmt(total)} רכבים פרטיים חדשים${prev ? `, לעומת ${fmt(prev)} ב${monthName} אשתקד` : ""}.`},
    {q: `איזה דגם נמכר הכי הרבה ב${monthName} ${year}?`, a: `${models[0].name}, עם ${fmt(models[0].n)} רכבים.`},
    {q: `איזו יצרנית הובילה ב${monthName} ${year}?`, a: `${makers[0].name}, עם ${fmt(makers[0].n)} רכבים.`},
    {q: `איזה סוג מרכב הכי נפוץ?`, a: `${bodies[0].name}, עם ${bodies[0].pct}% מהמסירות (${fmt(bodies[0].n)} רכבים).`}
  ]
});

// every number in the prose must exist in the facts, each delivery count stands by its own name, and no causal or forecast wording
export function check(a) {
  for (const f of ["title", "lead", "bodies_p", "ytd_p"]) if (typeof a[f] !== "string" || (!a[f] && f !== "ytd_p")) return "missing " + f;
  if (!Array.isArray(a.tldr) || a.tldr.length !== 3 || a.tldr.some(x => typeof x !== "string" || !x.trim() || x.length > 220)) return "bad tldr";
  if (!Array.isArray(a.faq) || a.faq.length < 3 || a.faq.length > 4 || a.faq.some(x => !x || typeof x.q !== "string" || typeof x.a !== "string" || !x.q.trim() || !x.a.trim() || x.q.length > 160 || x.a.length > 400)) return "bad faq";
  const text = [a.title, a.lead, a.bodies_p, a.ytd_p, ...a.tldr, ...a.faq.flatMap(x => [x.q, x.a])].join(" ");
  const fw = text.match(FORBIDDEN); if (fw) return "forbidden wording " + fw[0];
  const gl = text.match(GLUED); if (gl) return "no hyphen between a Hebrew letter and a Latin name: " + gl[0];
  for (const m of text.matchAll(/\d[\d,.]*\d|\d/g)) { const n = m[0].replace(/,/g, ""); if (!allowed.has(n)) return "unknown number " + m[0]; }
  for (const t of [a.lead, a.bodies_p, a.ytd_p, ...a.tldr, ...a.faq.flatMap(x => [x.q, x.a])]) { const w = misplaced(facts, t); if (w) return "count " + w; }
  if (a.title.length > 120) return "title too long";
  const st = styleCheck([{name: "tldr", text: a.tldr.join("\n")}, {name: "lead", text: a.lead}, {name: "bodies_p", text: a.bodies_p}, {name: "ytd_p", text: a.ytd_p}], {maxNumbers: 5}); if (st) return st;
  return null;
}


let slugs = {}; try { slugs = JSON.parse(fs.readFileSync("model/slugs.json", "utf8")); } catch {}
const bars = (list, label2) => { const mx = list[0].n; return list.map((x, i) => { const s = label2 && slugFor(x.key); const nm = s ? `<a href="${SITE}model/${s}/">${esc(x.name)}</a>` : esc(x.name); return `<div class="rk"><i>${i + 1}</i><div>${nm}<span class="bar" style="width:${Math.max(4, Math.round(x.n / mx * 100))}%"></span></div><span>${fmt(x.n)}</span></div>`; }).join(""); };

const prPlain = t => percents(esc(t));   // a trailing % flips in right-to-left text
// link model names that have a model page (model/slugs.json), once per article. The registry spells models differently from the catalogue
// ("MODEL 3" vs "MODEL3", "RAV 4" vs "RAV4", "JAECOO 5 HEV" vs "JAECOO5"), so matching ignores case, spaces and hyphens, and a variant name
// links to its base model when the first words of the variant spell the catalogue name. Works on escaped text that holds no tags yet, so it
// cannot break markup; Hebrew prefix letters (ב, ל, ו, ...) stay outside the link, and longer names win over shorter ones.
const linked = new Set();
const wordsOf = t => String(t).trim().split(/[\s\-]+/).filter(Boolean);
const joinKey = ws => ws.join("").toLowerCase();
const slugEntries = Object.entries(slugs).map(([k, sl]) => { const [mk, md = ""] = k.split("|"); return {mk: joinKey(wordsOf(mk)), md: joinKey(wordsOf(md)), sl}; });
function slugFor(key) {
  const [mk, md] = String(key).split("|"); if (!md) return null;
  const mkk = joinKey(wordsOf(mk)), ws = wordsOf(md); let best = null;
  for (const e of slugEntries) {
    if (e.mk !== mkk || !e.md) continue;
    for (let k = ws.length; k >= 1; k--) if (joinKey(ws.slice(0, k)) === e.md) { if (!best || k > best.k) best = {k, sl: e.sl}; break; }
  }
  return best && best.sl;
}
const normName = t => String(t).replace(/[\s\-]+/g, "").toLowerCase();
const LINKABLE = models.map(m => ({name: esc(m.name), sl: slugFor(m.key)})).filter(x => x.sl).sort((x, y) => y.name.length - x.name.length);
const SLUG_OF = Object.fromEntries(LINKABLE.map(x => [normName(x.name), x.sl]));
const MODEL_RE = LINKABLE.length ? new RegExp(`(?<![\\p{L}\\p{N}])([ובכלמשה]{0,2})(${LINKABLE.map(x => wordsOf(x.name).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\-]*")).join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;
const pr = t => {
  const out = prPlain(t);
  if (!MODEL_RE) return out;
  return out.replace(MODEL_RE, (m, letters, name) => {
    const sl = SLUG_OF[normName(name)];
    if (!sl || linked.has(sl)) return m;
    linked.add(sl);
    return `${letters}<a href="${SITE}model/${sl}/">${name}</a>`;
  });
};
const plain = prPlain;
const dispName = raw => { const [mk0, md] = String(raw).split("|"), mk = brandLabel(mk0); return [/^[A-Za-z]/.test(mk) && md.toUpperCase().startsWith(mk.toUpperCase()) ? "" : mk, pretty(md)].filter(Boolean).join(" "); };
const pick = kind => Object.values(swings ? swings.tags : {}).flat().filter(t => t.k === kind).sort((a, b) => kind === "supply_down" ? a.r - b.r : kind === "fleet_wave" ? b.v - a.v : b.r - a.r).slice(0, kind === "fleet_wave" ? 2 : 3);
const swingsHtml = (() => {
  const groups = [["supply_up", "היצע חדש גבוה מהרגיל"], ["supply_down", "היצע חדש נמוך מהרגיל"], ["fleet_wave", "רכבי ליסינג והשכרה לקראת השוק"]].map(([k, h]) => [h, pick(k)]).filter(([, l]) => l.length);
  if (!groups.length) return "";
  // one framing paragraph with the single hedge; each model then gets its figures only (the agent's own hedge after every model is dropped here)
  const fig = x => String(x).split(/(?<=\.)\s+/).filter(t => !t.includes("ייתכן")).join(" ").trim().replace(/(?<![\d,.])\d{4,}(?![\d,.])/g, n => (+n < 1990 || +n > 2100) ? (+n).toLocaleString("en-US") : n);
  return `<h2>תנודות בהיצע של דגמים</h2><p>השוואה של המסירות ב-${swings.window.length} החודשים האחרונים לאותם חודשים אשתקד, מול השוק כולו. ייתכן שהיצע גבוה מהרגיל ילחץ על מחירי היד השנייה של הדגם, ושהיצע נמוך יתמוך בהם.</p>` + groups.map(([h, l]) => `<div class="card"><b>${esc(h)}</b>${l.map(t => `<p>${pr(dispName(t.m))}: ${plain(fig(t.x))}</p>`).join("")}</div>`).join("");
})();
// Claude writes the body only: the title always comes from the data (it names the leader), and numbers get thousands separators (never years)
const DRY = process.env.MAGAZINE_DRY === "1";
const ai = await prose({facts, title: template().title, check, keep: DRY}), art = ai.draft ? {...ai.draft} : template(), usedAi = !!ai.draft;
if (usedAi) {
  art.title = template().title;
  const thou = t => t.replace(/(?<![\d,.])\d{4,}(?![\d,.])/g, m => +m === year || +m === year - 1 ? m : fmt(+m));
  for (const f of ["lead", "bodies_p", "ytd_p"]) art[f] = thou(art[f]);
  art.tldr = art.tldr.map(thou); art.faq = art.faq.map(x => ({q: thou(x.q), a: thou(x.a)}));
}
const writer = usedAi ? "claude" : "template";
if (DRY) {
  const t = template(), fields = a => ({lead: a.lead, bodies_p: a.bodies_p, ytd_p: a.ytd_p, tldr: a.tldr, faq: a.faq});
  fs.mkdirSync("out/magazine-ai", {recursive: true});
  fs.writeFileSync(`out/magazine-ai/${slug}.json`, JSON.stringify({slug, month: label, title: t.title, facts, template: fields(t), claude: usedAi ? fields(art) : null,
    why: ai.why, attempts: ai.attempts, usage: ai.usage}, null, 1));
  console.log(`magazine ${slug} (comparison only, no site file): ${writer}${ai.why ? ` (${ai.why})` : ""}, ${ai.attempts.length} answer(s)`);
  process.exit(0);
}
// for the workflow's notices: who wrote the text, and what the Claude call means for the router (ai:key, ai:mag, or close both)
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `writer=${writer}\nai=${ai.alert}\n`);
fs.mkdirSync(`magazine/${slug}`, {recursive: true});
const url = `${SITE}magazine/${slug}/`, desc = opening(art.lead, 200), published = now.toISOString().slice(0, 10);
const ldPlain = percents;   // the same words as the visible FAQ (prPlain, without the HTML escaping)
const faqLd = {"@context": "https://schema.org", "@type": "FAQPage", mainEntity: art.faq.map(x => ({"@type": "Question", name: ldPlain(x.q), acceptedAnswer: {"@type": "Answer", text: ldPlain(x.a)}}))};
const faqHtml = `<h2>שאלות ותשובות</h2><div class="faq">${art.faq.map(x => `<h3>${plain(x.q)}</h3><p>${plain(x.a)}</p>`).join("")}</div>`;
const hero = `<div class="hero"><small>רכבים פרטיים חדשים שנמסרו</small><strong>${fmt(total)}</strong>${prev && pct(chg) > 1 ? `<em>${chg > 0 ? "▲" : "▼"} ${pct(chg)}% לעומת ${monthName} אשתקד (${fmt(prev)})</em>` : ""}</div>`;
// what a line of the list counts (byModel in market-intel.mjs)
const COUNTED = "הגרסאות של כל דגם נספרות יחד: בנזין, היברידי ופלאג-אין. גרסה חשמלית שרשומה בשם משלה נספרת כדגם נפרד.";
// the article template (magazine-page.mjs): byline, share rows, "בקצרה", the models it names and one source line; who wrote the text is
// explained once on the about page, never on the article
const body = `
<p>${pr(art.lead)}</p>
<h2>הדגמים המובילים</h2><div class="card">${bars(models, true)}</div><p class="muted">${COUNTED}</p>
<h2>היצרנים המובילים</h2><div class="card">${bars(makers.map(m => ({...m, key: ""})), false)}</div>
<h2>סוגי מרכב</h2><p>${pr(art.bodies_p)}</p>${art.ytd_p ? `<h2>מתחילת השנה</h2><p>${pr(art.ytd_p)}</p>` : ""}
${swingsHtml}
${faqHtml}
${subScript}
`;
const page = article({slug, title: art.title, desc, published, hero, tldr: art.tldr.map(plain), top: subTop, body, faqLd, end: plateCard,
  source: "מאגרי משרד התחבורה ב-data.gov.il, מסירות של רכבים פרטיים חדשים."});
fs.writeFileSync(`magazine/${slug}/index.html`, page);

// posts list, then every article, the home, the about page, the feed and the sitemap (rebuildAll)
let posts = []; try { posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")); } catch {}
posts = posts.filter(p => p.slug !== slug); posts.push({slug, title: art.title, tag: "שוק הרכב", date: published, published: now.toISOString(), month: label, lead: art.lead, models: [...new Set([...page.slice(page.indexOf("<main"), page.indexOf("</main>")).matchAll(/\/model\/([a-z0-9-]+)\//g)].map(x => x[1]))].sort()});   // the article's own links: with the footer's twenty, sixteen pages said that November's article speaks of their model (28.12.2026)
posts.sort(byNewest);   // newest first, the order shared with magazine-data.mjs (posts[0] = latest)
fs.writeFileSync("magazine/posts.json", JSON.stringify(posts, null, 1));
rebuildAll({sitemap: [[url, published]]});
console.log(`magazine ${slug}: ${writer}${ai.why ? ` (${ai.why})` : ""}, ${posts.length} posts`);
