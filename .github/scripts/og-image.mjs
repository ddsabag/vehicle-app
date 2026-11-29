// The magazine's share cards (Dudu OK'd 22.11.2026): one PNG per article, drawn from the article's own data, in the site's style: the title,
// two or three of its key numbers as data cards, the section tag and the source line. No photo, no stock and no AI image.
//   magazine/<slug>/og.png       1200x630, og:image, twitter:image and the Article's JSON-LD image (magazine-page.mjs, p.og)
//   magazine/<slug>/og-4x5.png   1080x1350, for marketing (magazine/feed.json img_1080x1350)
// The numbers come from the published page itself (its hero card, its fact cards, the first rows of its ranking), so a card never says
// more than the article. Drawn with Playwright's Chromium and the site's own Assistant font (lib/fonts); nothing new to install here
// (the workflows install playwright with --no-save, as the guardians do).
//   forPost(post, html)  writes both files, returns {img_1200x630, img_1080x1350} (absolute URLs)
//   node og-image.mjs --all     every article in magazine/posts.json: the cards, img_* on each post, then the magazine rebuilt (rebuildAll)
//   node og-image.mjs <slug>    one article
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createRequire} from "node:module";
import {execSync} from "node:child_process";
import {SITE, esc, sectionOf, statOf, rebuildAll} from "./magazine-page.mjs";

const FONTS = path.resolve("lib/fonts");
function playwright() {
  const req = createRequire(import.meta.url);
  try { return req("playwright"); } catch {}
  const g = execSync("npm root -g", {encoding: "utf8"}).trim();   // a machine where it is installed globally
  return createRequire(g + "/")("playwright");
}
const strip = s => String(s || "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

// the card's numbers, from the page: the hero card, then the fact cards (launch pieces), then the ranking's first rows
export function numbersOf(html) {
  const out = [], seen = new Set(), add = (n, l) => { n = strip(n); l = strip(l); if (n && l && !seen.has(n) && out.length < 3) { seen.add(n); out.push({n, l}); } };
  const st = statOf(html); if (st) add(st.n, st.l);
  for (const m of String(html).matchAll(/<div class="fact"><small>([\s\S]*?)<\/small><strong>([\s\S]*?)<\/strong><\/div>/g)) add(m[2], m[1]);
  const RANK = {1: "במקום הראשון", 2: "במקום השני", 3: "במקום השלישי"};
  for (const m of String(html).matchAll(/<div class="rk"><i>(\d+)<\/i><div>(?:<a [^>]*>)?([^<]+)(?:<\/a>)?<span class="bar"[^>]*><\/span><\/div><span>([^<]+)<\/span><\/div>/g)) add(m[3], `${m[2]}, ${RANK[m[1]] || "מקום " + m[1]}`);
  return out;
}
export const sourceOf = html => { const s = strip((String(html).match(/<p class="src">([\s\S]*?)<\/p>/) || [])[1]).replace(/^מקור:\s*/, ""); return s.length > 120 ? s.slice(0, 117).replace(/\s+\S*$/, "") + "…" : s; };

export function cardHtml({title, tag, nums, source}, w, h) {
  const tall = h > w, ff = n => `url("file://${FONTS}/assistant-${n}-normal.woff2") format("woff2")`;
  const tsz = tall ? (title.length > 60 ? 70 : 80) : (title.length > 55 ? 52 : title.length > 42 ? 60 : 68);
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:A;font-weight:400;src:${ff("hebrew-400")}}@font-face{font-family:A;font-weight:400;src:${ff("latin-400")};unicode-range:U+0000-00FF}
@font-face{font-family:A;font-weight:800;src:${ff("hebrew-700")}}@font-face{font-family:A;font-weight:800;src:${ff("latin-700")};unicode-range:U+0000-00FF}
*{box-sizing:border-box;margin:0}html,body{width:${w}px;height:${h}px}
body{font-family:A,"DejaVu Sans",sans-serif;background:#f4f6fa;color:#151a24;padding:${tall ? 72 : 48}px ${tall ? 72 : 60}px;display:flex;flex-direction:column;gap:${tall ? 40 : 22}px;position:relative;overflow:hidden}
body::before{content:"";position:absolute;inset:0 0 auto 0;height:${tall ? 14 : 10}px;background:#2a56c6}
.top{display:flex;align-items:center;justify-content:space-between}
.logo{display:flex;align-items:center;gap:14px;font-weight:800;font-size:${tall ? 48 : 36}px}.logo i{display:block;width:${tall ? 62 : 48}px;height:${tall ? 40 : 31}px;border-radius:7px;background:#f5c400;border:3px solid #111}
.tag{background:#e3eafa;color:#2a56c6;border-radius:99px;padding:${tall ? "10px 28px" : "6px 20px"};font-size:${tall ? 34 : 26}px;font-weight:800}
h1{font-size:${tsz}px;line-height:1.16;font-weight:800;text-wrap:balance;display:-webkit-box;-webkit-line-clamp:${tall ? 5 : 3};-webkit-box-orient:vertical;overflow:hidden}
.nums{display:grid;grid-template-columns:repeat(${tall ? 1 : Math.max(1, nums.length)},minmax(0,1fr));gap:${tall ? 24 : 18}px;${tall ? "" : "margin-top:auto"}}
.dc{position:relative;background:linear-gradient(135deg,#eef2fb,#dfe8fb);border-radius:${tall ? 26 : 18}px;padding:${tall ? "30px 34px" : "18px 22px"};display:flex;flex-direction:column;gap:4px;overflow:hidden}
.dc::before{content:"";position:absolute;top:0;inset-inline-start:${tall ? 34 : 22}px;width:${tall ? 64 : 46}px;height:${tall ? 8 : 6}px;border-radius:0 0 4px 4px;background:#f5c400}
.dc b{font-size:${tall ? 76 : 46}px;line-height:1.1;font-weight:800;color:#2a56c6;unicode-bidi:plaintext;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dc small{font-size:${tall ? 32 : 22}px;color:#4a5363;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.src{font-size:${tall ? 28 : 19}px;color:#5d6676;display:flex;justify-content:space-between;gap:24px;${tall ? "margin-top:auto" : ""}}.src span:last-child{direction:ltr;font-weight:800;color:#151a24;white-space:nowrap}
</style></head><body><div class="top"><div class="logo"><i></i>מגזין לוחית</div><span class="tag">${esc(tag)}</span></div>
<h1>${esc(title)}</h1>
${nums.length ? `<div class="nums">${nums.map(x => `<div class="dc"><b>${esc(x.n)}</b><small>${esc(x.l)}</small></div>`).join("")}</div>` : ""}
<div class="src"><span>${esc(source ? "מקור: " + source : "")}</span><span>luchit.app</span></div></body></html>`;
}

let browser = null;
async function shot(html, w, h, file) {
  if (!browser) browser = await playwright().chromium.launch();
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "og-")), "card.html"); fs.writeFileSync(tmp, html);
  const page = await browser.newPage({viewport: {width: w, height: h}, deviceScaleFactor: 1});
  await page.goto("file://" + tmp); await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path: file, type: "png"}); await page.close();
}
export async function close() { if (browser) { await browser.close(); browser = null; } }

export async function forPost(post, html) {
  const d = {title: post.title, tag: sectionOf(post).name, nums: numbersOf(html), source: sourceOf(html)};
  const dir = `magazine/${post.slug}`; fs.mkdirSync(dir, {recursive: true});
  await shot(cardHtml({...d, nums: d.nums.slice(0, 3)}, 1200, 630), 1200, 630, `${dir}/og.png`);
  await shot(cardHtml(d, 1080, 1350), 1080, 1350, `${dir}/og-4x5.png`);
  return {img_1200x630: `${SITE}magazine/${post.slug}/og.png`, img_1080x1350: `${SITE}magazine/${post.slug}/og-4x5.png`};
}

if (process.argv[1] && process.argv[1].endsWith("og-image.mjs")) {
  const arg = process.argv[2], posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8"));
  const list = arg === "--all" ? posts : posts.filter(p => p.slug === arg);
  if (!list.length) { console.error("usage: og-image.mjs --all | <slug> (a published article)"); process.exit(2); }
  try {
    for (const p of list) { Object.assign(p, await forPost(p, fs.readFileSync(`magazine/${p.slug}/index.html`, "utf8"))); console.log("cards:", p.slug); }
  } finally { await close(); }
  fs.writeFileSync("magazine/posts.json", JSON.stringify(posts, null, 1));
  console.log("magazine: rebuilt", rebuildAll(), "articles");
}
