// SEO lint for the static site: titles, descriptions, h1, canonical, alt, viewport, OG, JSON-LD, internal links, sitemap, robots.
// Usage: node .github/scripts/seo-check.mjs   (exit 1 on errors; warnings only print)
//   --page <file> --as <path>: one page not yet in the site (launch-piece.mjs, before it publishes): <file> is read as if it stood at <path>
//   (e.g. magazine/<slug>/index.html), next to every page of the site, and only that page's errors count. The checks that need the rest of
//   the site to link to it (sitemap, orphan, reachable from the home page) are left out for it: publishing adds those.
import fs0 from "node:fs";
import path from "node:path";
import {israelDay} from "./release-dates.mjs";
import {WHAT_IS} from "./page-words.mjs";
import {stlNotes, stlRead} from "./stl-words.mjs";
const argv = process.argv.slice(2), argOf = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const PAGE = argOf("--page"), AS = PAGE ? String(argOf("--as") || "").replace(/^\.\//, "") : null;
if (PAGE && !AS) { console.error("--page needs --as <path>"); process.exit(2); }
const fs = PAGE ? {...fs0, readFileSync: (f, ...r) => String(f).replace(/^\.\//, "") === AS ? fs0.readFileSync(PAGE, ...r) : fs0.readFileSync(f, ...r),
  existsSync: f => String(f).replace(/^\.\//, "") === AS || fs0.existsSync(f)} : fs0;
const SITE = "https://luchit.app/";
const errs = [], warns = [];
const E = (p, m) => errs.push(`${p}: ${m}`), W = (p, m) => warns.push(`${p}: ${m}`);
const walk = d => fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? (["node_modules", ".git", "android", "analytics", "worker", "lib", "email", "out", "embed"].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
const pages = walk(".").filter(f => f.endsWith(".html")).map(f => f.replace(/^\.\//, "")).filter(f => f !== "404.html")
  .concat(AS && !fs0.existsSync(AS) ? [AS] : [])
  .filter(f => !/<meta http-equiv="refresh"/.test(fs.readFileSync(f, "utf8").slice(0, 2000)));   // redirect stubs of merged model pages (pages.mjs): noindex, outside the sitemap   // 404.html is noindex and served for missing paths only
const urlOf = f => f === "index.html" ? SITE : f.endsWith("/index.html") ? SITE + f.slice(0, -10) : SITE + f;
const norm = u => { try { const x = new URL(u, SITE); if (x.host !== "luchit.app") return null; let p = x.pathname.replace(/\/+/g, "/").replace(/\/index\.html$/, "/"); return SITE + p.slice(1); } catch { return null; } };
const exists = u => { const p = u.slice(SITE.length); return p === "" || fs.existsSync(p) || fs.existsSync(p + "index.html") || fs.existsSync(p.replace(/\/$/, "")); };
const titles = new Map(), descs = new Map();
const attr = (tag, n) => (tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1];
const inbound = new Map(), noindex = new Set();
const stubs = new Set(walk(".").map(f => f.replace(/^\.\//, "")).filter(f => f.endsWith(".html") && /<meta http-equiv="refresh"/.test(fs.readFileSync(f, "utf8").slice(0, 2000))).map(urlOf));   // merged model pages
const ids = new Map(), anchors = [], today = israelDay();   // ids per page, links to a place inside a page; the day in Israel, as release-dates.mjs writes it: from midnight there to two in the morning it is a day ahead of UTC
const isStatic = f => f !== "index.html"; // index.html is the app shell: only headline checks
// magazine articles (stage 1 template, magazine-page.mjs): the only images allowed are the ones the image ledger lists with their licence
let LEDGER = new Set();
try { const lj = JSON.parse(fs.readFileSync("magazine/images-ledger.json", "utf8")); for (const x of Array.isArray(lj) ? lj : lj.images || []) if (x && x.url) { LEDGER.add(x.url); const n = norm(x.url); if (n) LEDGER.add(n); } }
catch (e) { if (fs.existsSync("magazine")) E("magazine/images-ledger.json", "missing or unreadable: " + e.message); }
// the buying guide (pages.mjs): its images come only from guide/images-ledger.json, each with width/height, and only the first one loads at once
let GLEDGER = new Set();
try { for (const x of JSON.parse(fs.readFileSync("guide/images-ledger.json", "utf8")).images || []) for (const k of [x && x.url, x && x.small]) if (k) { GLEDGER.add(k); const n = norm(k); if (n) GLEDGER.add(n); } }
catch (e) { if (fs.existsSync("guide/buy-used-car")) E("guide/images-ledger.json", "missing or unreadable: " + e.message); }
const isGuide = f => /^guide\/[^/]+\/index\.html$/.test(f);
const isArticle = f => /^magazine\/(?!about\/|stats\/)[^/]+\/index\.html$/.test(f);
const isStats = f => /^magazine\/stats\/[^/]+\/index\.html$/.test(f);   // the open statistics (open-stats.mjs): tables, not articles, so no picture of their own
for (const f of pages) {
  const h = fs.readFileSync(f, "utf8"), u = urlOf(f), body = h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");
  const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1];
  if (!title) E(f, "missing <title>"); else { if (title.length > 65) W(f, `title ${title.length} chars (Google cuts near 60)`); (titles.get(title) || titles.set(title, []).get(title)).push(f); }
  const d = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1];
  if (!d) E(f, "missing meta description"); else { if (d.length < 50) W(f, "short description"); if (d.length > 200) W(f, `description ${d.length} chars`); (descs.get(d) || descs.set(d, []).get(d)).push(f); }
  const can = (h.match(/<link rel="canonical" href="([^"]*)"/) || [])[1];
  if ((h.match(/<link rel="canonical"/g) || []).length > 1) E(f, "more than one canonical");
  if (/<meta name="robots" content="[^"]*noindex/i.test(h) && !/<meta http-equiv="refresh"/.test(h)) noindex.add(u);
  if (!can) E(f, "missing canonical"); else if (can !== u) E(f, `canonical ${can} != ${u}`);
  if (!/<meta name="viewport"/.test(h)) E(f, "missing viewport");
  if (!/<html lang="he"/.test(h)) E(f, "missing lang=he");
  for (const p of ["og:title", "og:description", "og:url", "og:image"]) if (!h.includes(`property="${p}"`)) E(f, `missing ${p}`);
  if (!h.includes('name="twitter:card"')) E(f, "missing twitter:card");
  const h1 = (body.match(/<h1[\s>]/g) || []).length;
  if (isStatic(f) && h1 !== 1) E(f, `${h1} <h1> tags`);
  if (isStatic(f)) { // heading order: no h3 before first h2, no skipped level
    let last = 1; for (const m of body.matchAll(/<h([1-6])[\s>]/g)) { const l = +m[1]; if (l > last + 1) W(f, `heading jump h${last}→h${l}`); last = l; }
  }
  for (const m of body.matchAll(/<img\b[^>]*>/g)) if (attr(m[0], "alt") === undefined) E(f, `img without alt: ${(attr(m[0], "src") || "").slice(0, 60)}`);
  // plates: only the made-up sample plates may appear (12-345-67 turned out to be a real car, 7.11.2026); the app page (product) only warns
  for (const m of body.matchAll(/(?<![\d-])(\d{2,3}-\d{2,3}-\d{2,3})(?![\d-])|[?&]plate=(\d{5,8})/g)) { const p = m[1] || m[2]; if (!["76-543-21", "7654321"].includes(p)) (isStatic(f) ? E : W)(f, `plate-like number ${p}: use the sample 76-543-21 / 7654321`); }
  if (isGuide(f)) { let i = 0; for (const m of ((body.match(/<main\b[\s\S]*?<\/main>/) || [body])[0]).matchAll(/<img\b[^>]*>/g)) { const src = attr(m[0], "src") || "", n = norm(src);
    if (!GLEDGER.has(src) && !GLEDGER.has(n)) E(f, `image not in guide/images-ledger.json: ${src.slice(0, 80)}`);
    else if (n && !fs.existsSync(decodeURIComponent(n.slice(SITE.length)))) E(f, `image file not in the repo: ${n.slice(SITE.length, SITE.length + 80)}`);
    if (!attr(m[0], "width") || !attr(m[0], "height")) E(f, `image without width/height (layout shift): ${src.slice(0, 60)}`);
    if (i++ && attr(m[0], "loading") !== "lazy") W(f, `image below the first one without loading="lazy": ${src.slice(0, 60)}`); } }
  // an open statistics page: its table is there as a file, it says how to quote it and where the figures come from
  if (isStats(f)) {
    const csv = (body.match(/<p class="dl"><a href="([^"]+)"/) || [])[1] || "", rel = csv.startsWith(SITE) ? csv.slice(SITE.length) : "";
    if (!rel || !fs.existsSync(rel)) E(f, `open statistics page without its CSV file: ${csv || "no link"}`);
    else if (fs.readFileSync(rel, "utf8").trim().split("\n").length < 10) E(f, `open statistics file with under ten rows: ${rel}`);
    if (!/<p class="cite">/.test(body) || !/<p class="src">מקור: /.test(body)) E(f, "open statistics page without its line to quote or its source line");
    if (!/"@type":"Dataset"/.test(h)) E(f, "open statistics page without Dataset data");
  }
  // magazine article: the byline links to the about page, one source line closes it, no per-article AI sentence or process note
  // ("נבדק ואושר"; the about page explains how articles are written, once), and no image outside magazine/images-ledger.json
  if (isArticle(f) && !noindex.has(u)) {   // an unpublished article's "הכתבה הוסרה" page is noindex and has no article parts
    const main = (body.match(/<main\b[\s\S]*?<\/main>/) || [body])[0];
    if (!/<p class="byline"><a href="https:\/\/luchit\.app\/magazine\/about\/"/.test(main)) E(f, "magazine article without its byline link to /magazine/about/");
    if (!/<p class="src">מקור: /.test(main)) E(f, "magazine article without its source line");
    if (/מודל שפה/.test(main)) E(f, 'magazine article still has a "מודל שפה" sentence: the source line replaces it');
    if (/נבדק(?:ה|ו)?\s+ואושר/.test(main)) E(f, 'process note "נבדק ואושר" on a magazine article');
    for (const m of main.matchAll(/<img\b[^>]*>/g)) { const src = attr(m[0], "src") || ""; if (!LEDGER.has(src) && !LEDGER.has(norm(src))) E(f, `image not in magazine/images-ledger.json: ${src.slice(0, 80)}`); }
    // Dudu 3.12.2026: "כל כתבה עולה עם תמונה מותאמת": the article's own image (magazine-page.mjs figureOf, from its ledger entry), and its file is in the repo
    const fig = main.match(/<figure class="mimg"><img\b[^>]*>/);
    if (!fig) E(f, "magazine article without its own image (every article goes up with one: an entry for its page in magazine/images-ledger.json)");
    else { const n = norm(attr(fig[0], "src") || ""); if (n && n.startsWith(SITE) && !fs.existsSync(decodeURIComponent(n.slice(SITE.length)))) E(f, `the article's image file is not in the repo: ${n.slice(SITE.length, SITE.length + 80)}`); }
  }
  // every page, the app shell too: no link to a merged page, and a link to a place inside a page needs that place (24.12.2026 audit: the footer
  // pointed at two merged pages from 29.11 to 13.12 and nothing noticed)
  ids.set(u, new Set([...body.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])));
  for (const m of body.matchAll(/<a\b[^>]*?href="([^"]*)"/g)) { const [to, frag] = m[1].split("#"), n = to ? norm(to) : u; if (!n) continue;
    if (stubs.has(n)) E(f, `link to a merged page ${m[1]}`); if (!isStatic(f) && to && !exists(n)) E(f, `broken internal link ${m[1]}`);
    if (frag && !to.includes("?")) anchors.push([f, n, frag, m[1]]); }
  // text slips of the generators, and an "as of" month that is more than two months old
  const text = body.replace(/<[^>]+>/g, "\u0001");
  for (const [re, msg] of [[/ריקול אחד[^.]{0,12}שמתאימים/, "singular needs שמתאים"], [/(?:^|[\s\u0001(])[ובכלמשה]{1,3}[A-Za-z]/, "a Hebrew prefix before a Latin name needs a hyphen (ל-BMW)"], [/\bundefined\b|\bNaN\b|\[object|\$\{/, "template leftover"]]) { const m = text.match(re); if (isStatic(f) && m) E(f, `${msg}: ${text.slice(Math.max(0, m.index - 20), m.index + 25).replace(/[\u0001\s]+/g, " ")}`); }
  // the ministry's recall list is not late: it holds a car once half a year has passed since the importer's letter (page-words.mjs REC_RULE; read wrongly until 24.12.2026)
  for (const m of text.matchAll(/מתעדכנ(?:ת|ים) באיחור|ריקולים (?:שנפתחו|שנשלחו עליהם מכתבים)[^.]{0,12} עד \d|(?<!נכתב ש)מספר גבוה[^.]{0,30}ריקול חדש/g)) E(f, `wrong explanation of the recall list "${m[0].replace(/\u0001/g, "")}": use REC_RULE / REC_COUNT of page-words.mjs`);
  for (const m of text.matchAll(/נכון ל-?(\d{1,2})\/(\d{4})/g)) if ((+today.slice(0, 4) - +m[2]) * 12 + +today.slice(5, 7) - +m[1] >= 2) W(f, `old "as of" month ${m[1]}/${m[2]}`);
  // articles and the guide: a large preview is allowed, and the share image is the page's own
  if ((isArticle(f) || isGuide(f)) && !/noindex/.test((h.match(/<meta name="robots"[^>]*>/) || [""])[0])) { const og = (h.match(/property="og:image" content="([^"]*)"/) || [])[1] || "", n = norm(og);
    if (!/<meta name="robots" content="[^"]*max-image-preview:large/.test(h)) E(f, "no max-image-preview:large (Discover shows only a small image)");
    if (og === SITE + "og.png") W(f, "og:image is the site's general card, not the page's own"); else if (n && !fs.existsSync(decodeURIComponent(n.slice(SITE.length)))) E(f, `og:image file missing ${og}`); }
  if (f === "index.html") { if (!/<link rel="icon"[^>]*href="\/?[\w.-]+\.(png|ico)"/.test(h)) E(f, "no PNG or ICO favicon file (Google reads the icon from the home page, and not SVG)"); if (!/"@type":"WebSite"[^}]*"alternateName"/.test(h)) W(f, "WebSite without alternateName (backup for the site name in Google)"); }
  // JSON-LD
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch (e) { E(f, "invalid JSON-LD: " + e.message); continue; }
    for (const n of Array.isArray(j) ? j : j["@graph"] || [j]) {
      if (!n["@type"]) E(f, "JSON-LD node without @type");
      if (n["@type"] === "FAQPage" && !((n.mainEntity || []).length && n.mainEntity.every(q => q.name && q.acceptedAnswer && q.acceptedAnswer.text))) E(f, "FAQPage malformed (or empty)");
      if (n["@type"] === "Article" && !(n.headline && n.datePublished)) E(f, "Article missing headline/datePublished");
      for (const k of ["datePublished", "dateModified"]) if (n[k] && String(n[k]).slice(0, 10) > today) E(f, `${k} in the future`);
      if (n.datePublished && n.dateModified && n.dateModified < n.datePublished) E(f, "dateModified before datePublished");
      if (n["@type"] === "BreadcrumbList" && !(n.itemListElement || []).every((x, i) => x.position === i + 1 && x.name)) E(f, "BreadcrumbList malformed");
    }
  }
  // internal links
  if (isStatic(f)) for (const m of body.matchAll(/<a\b[^>]*?href="([^"#]+)/g)) {
    const n = norm(m[1]); if (!n || n === u) continue;
    if (!exists(n)) E(f, `broken internal link ${m[1]}`);
    (inbound.get(n) || inbound.set(n, new Set()).get(n)).add(u);
  }
}
for (const [f, n, frag, raw] of anchors) if (ids.has(n) && !ids.get(n).has(decodeURIComponent(frag))) E(f, `link to a missing place ${raw}`);
for (const u of noindex) for (const from of inbound.get(u) || []) W("links", `${from} links to the noindex page ${u}`);
for (const [t, a] of titles) if (a.length > 1 && a.length < 50) W(a[0], `duplicate title in ${a.length} pages`); else if (a.length >= 50) E(a[0], `title shared by ${a.length} pages`);
for (const [t, a] of descs) if (a.length > 1) E(a[0], `description shared by ${a.length} pages`);
// sitemap
const sm = fs.readFileSync("sitemap.xml", "utf8"), locs = [...sm.matchAll(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?/g)];
const set = new Set(locs.map(x => x[1]));
for (const [l, lm] of locs.map(x => [x[1], x[2]])) { if (!exists(l)) E("sitemap.xml", `url without file ${l}`); if (lm && !/^\d{4}-\d\d-\d\d$/.test(lm)) E("sitemap.xml", `bad lastmod ${l}`); if (lm && lm > today) E("sitemap.xml", `lastmod in the future ${l}`); }
for (const f of pages) if (f !== AS && !set.has(urlOf(f)) && !/^(404|google)/.test(f) && !noindex.has(urlOf(f))) E(f, "page not in sitemap.xml");
for (const u of noindex) if (set.has(u)) E("sitemap.xml", `noindex page listed ${u}`);
if (set.size !== locs.length) E("sitemap.xml", "duplicate url");
// a model page that only one or two pages link to can wait for a crawl for weeks (found on 24.12.2026)
for (const f of pages) { const u = urlOf(f), k = (inbound.get(u) || []).size; if (/^model\/[^/]+\/index\.html$/.test(f) && k <= 3) W(f, `only ${k} page(s) link here`); }
// orphans
// a noindex page (an unpublished article's "הכתבה הוסרה" page, magazine-unpublish.mjs) keeps its URL but no link leads to it on purpose
for (const f of pages) { const u = urlOf(f); if (f !== AS && u !== SITE && !noindex.has(u) && !(inbound.get(u) || []).size) E(f, "orphan page (no inbound link)"); }
// reachable from the home page through internal links: a group of pages that link only to each other is cut off too
{ const out = new Map(); for (const [to, from] of inbound) for (const s of from) (out.get(s) || out.set(s, new Set()).get(s)).add(to);
  const home = new Set([...fs.readFileSync("index.html", "utf8").replace(/<script[\s\S]*?<\/script>/g, "").matchAll(/<a\b[^>]*?href="([^"#]+)/g)].map(m => norm(m[1])).filter(Boolean));   // the app shell's own links (its footer, header and menus)
  out.set(SITE, new Set([...(out.get(SITE) || []), ...home]));
  const seen = new Set([SITE]), q = [SITE]; while (q.length) for (const n of out.get(q.shift()) || []) if (!seen.has(n)) { seen.add(n); q.push(n); }
  for (const f of pages) { const u = urlOf(f); if (!noindex.has(u) && !/^(404|google)/.test(f) && (inbound.get(u) || []).size && !seen.has(u)) E(f, "not reachable from the home page"); } }
// robots
const rb = fs.readFileSync("robots.txt", "utf8");
if (!/Sitemap:\s*https:\/\/luchit\.app\/sitemap\.xml/.test(rb)) E("robots.txt", "no Sitemap line");
if (/^\s*Disallow:\s*\/\*?\s*(#.*)?$/im.test(rb)) E("robots.txt", "blocks the whole site");
for (const f of ["manifest.json", "og.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]) if (!fs.existsSync(f)) E(f, "referenced file missing");
// values a ministry renews on a known date (.github/dated-facts.json): the test price changed on 1.12.2026 and the pages kept the old one for 23 days
try {
  for (const f of JSON.parse(fs0.readFileSync(".github/dated-facts.json", "utf8")).facts) {
    if (!f.what || !f.where || !f.source || !/^\d{4}-\d\d-\d\d$/.test(f.checkBy || "") || !(f.checkBy > f.checked)) E(".github/dated-facts.json", `a row needs what, where, source, checked and a later checkBy: ${JSON.stringify(f).slice(0, 120)}`);
    else if (f.checkBy <= today) W(".github/dated-facts.json", `check again since ${f.checkBy}: ${f.what} (${f.where}), source ${f.source}`);
  }
} catch (e) { E(".github/dated-facts.json", "unreadable: " + e.message); }
// the weekly review writes the rules of the settlements without a person, and the cards on the pages tell the models from them (stl-words.mjs)
try { for (const n of stlNotes(stlRead().items)) W("settlements.json", n); } catch (e) { E("settlements.json", "the pages cannot be built from it: " + e.message); }
// what לוחית is, one sentence for the whole site (WHAT_IS): these pages say it to a reader, and no page, description or data block says it in other words
{ const flat = f => fs.readFileSync(f, "utf8").replace(/<\/?(a|b|bdi)\b[^>]*>/g, ""), HAND = ["llms.txt", "README.md", ".github/store-listing/full-description.txt"].filter(f => fs.existsSync(f));
  for (const f of ["index.html", "about/index.html", "terms/index.html", "magazine/about/index.html", "llms.txt"]) if (!flat(f).replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, "").includes(WHAT_IS)) E(f, "does not say what לוחית is (WHAT_IS in page-words.mjs)");
  for (const f of [...pages, ...HAND]) for (const m of flat(f).match(/(?<![א-ת])לוחית(?: \([^)<]*\))? היא (?:אתר|אפליקצי|שירות ל)[^.<"]*(?:\.app[^.<"]*)*/g) || []) if (m + "." !== WHAT_IS) E(f, `says what לוחית is in other words than WHAT_IS: ${m.slice(0, 90)}`); }
// the ministry publishes the km of the last test, the changes made to a car and its past owners only for private cars that went on the road from January 2017 on (PAST_CAR in
// page-words.mjs; on 27.12.2026 37% of the cars on the road were older). A page that says the check shows them says for which cars. A model whose cars are all newer needs no word
{ const SHOWS = /(?:ק״מ|קילומטראז׳)[^.<]{0,30}בטסט|היסטוריית ה?בעלויות|רשומות ה?בעלות|בעלים קודמים|מספר הידיים|כמה ידיים|כמה ק״מ נמדדו/, WHICH = /רכב(?:ים)? פרטי(?:ים)? שעל[הו] לכביש (?:מ-|מינואר )2017/;
  for (const f of [...pages.filter(p => !/^(magazine|brand|terms|check\/settlements)\//.test(p)), "llms.txt"]) {   // the terms name the sources, and a settlement its own terms
    const t = fs.readFileSync(f, "utf8").replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, "").replace(/<a [^>]*\/check\/[^>]*>[^<]*<\/a>/g, "").replace(/<\/?(b|bdi)\b[^>]*>/g, ""), from = /^model\/./.test(f) && Number((t.match(/בשנתו(?:ן|נים) (\d{4})/) || [])[1]);
    if (SHOWS.test(t) && !WHICH.test(t) && !(from >= 2017)) E(f, `says that km or past owners are shown, and not that it is only for private cars from 2017 on: "${t.match(SHOWS)[0]}"`);
  }
  // the two pages about these facts say it in their description too: that is the sentence a person reads in Google before the page. The store text is marketing's, so it only warns
  for (const f of ["check/owners/index.html", "check/test/index.html"]) if (!WHICH.test((fs.readFileSync(f, "utf8").match(/<meta name="description" content="([^"]*)"/) || [])[1] || "")) E(f, "its description promises past owners or km to every car, and they exist only for private cars from 2017 on");
  for (const f of [".github/store-listing/full-description.txt"].filter(f => fs.existsSync(f))) { const t = fs.readFileSync(f, "utf8"); if (SHOWS.test(t) && !WHICH.test(t)) W(f, `promises "${t.match(SHOWS)[0]}" to every car, and it exists only for private cars from 2017 on`); }
}
// the owner's name in every text file of the repository, the mails and the templates too. The spelling was corrected on 25.12.2026 («דודו סבאג»), and an older branch or a
// template would bring the old one back (written here in codes, so this file does not find itself)
const OLD_NAME = "\u05e1\u05d1\u05d2", texts = d => fs0.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? (["node_modules", ".git", "out"].includes(e.name) ? [] : texts(path.join(d, e.name))) : /\.(html|[mc]?js|json|md|txt|py|ya?ml|xml|kts?|java|csv)$/.test(e.name) ? [path.join(d, e.name)] : []);
for (const f of new Set([...texts("."), ...(AS ? [AS] : [])])) if (fs.readFileSync(f, "utf8").includes(OLD_NAME)) E(f, "the owner's name is written דודו סבאג, with an alef");
if (AS) { const mine = e => e.startsWith(AS + ":"); const keep = errs.filter(mine), keepW = warns.filter(mine); errs.length = 0; errs.push(...keep); warns.length = 0; warns.push(...keepW); }
console.log(`checked ${pages.length} pages, ${locs.length} sitemap urls${AS ? `; only ${AS} counts` : ""}`);
for (const w of warns.slice(0, 40)) console.log("WARN ", w);
if (warns.length > 40) console.log(`... ${warns.length - 40} more warnings`);
for (const e of errs.slice(0, 80)) console.log("ERROR", e);
if (errs.length > 80) console.log(`... ${errs.length - 80} more errors`);
console.log(`${errs.length} errors, ${warns.length} warnings`);
process.exit(errs.length ? 1 : 0);
