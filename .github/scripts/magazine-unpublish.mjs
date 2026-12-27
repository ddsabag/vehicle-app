// Takes one article off the magazine (magazine-unpublish.yml, by hand: the link in every launch piece's publish notice; magazine plan,
// "פרסום אוטונומי"): it leaves magazine/posts.json (so the home, magazine/feed.json and the next rebuilds no longer show it), its URL stays as
// a short "הכתבה הוסרה" page with noindex (a link already shared still opens, and search engines drop it), it leaves sitemap.xml, its
// launches.json row (if any) is held with the reason "unpublished", and magazine/removed.json keeps a line about it. Nothing is deleted.
// The model pages that name the article are built again after it (pages.mjs, a step of the workflow).
// No Cloudflare Worker is touched. A correction is not an unpublish: set "updated" (YYYY-MM-DD) on the post in posts.json and rebuild
// (magazine.mjs --rebuild-all): the byline then shows "עודכן ב-<date>" and the Article's dateModified follows.
// run: node .github/scripts/magazine-unpublish.mjs <slug>
import fs from "node:fs";
import {SITE, esc, head, foot, rebuildAll, sitemapRemove} from "./magazine-page.mjs";
import {load, save} from "./launch-detect.mjs";

export function removedPage(slug) {
  const url = `${SITE}magazine/${slug}/`;
  return `${head("הכתבה הוסרה | לוחית", "הכתבה הזו הוסרה ממגזין לוחית. כל הכתבות של המגזין נמצאות בעמוד המגזין.", url, "website").replace(/<meta name="robots"[^>]*>/, "").replace("<head>", '<head><meta name="robots" content="noindex">')}<p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}magazine/">מגזין</a></p>
<h1>הכתבה הוסרה</h1><p>הכתבה שהייתה בכתובת הזו הוסרה מהמגזין.</p><p><a href="${SITE}magazine/">לכל הכתבות במגזין</a></p>${foot}`;
}

export function unpublish(slug, now = new Date()) {
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(String(slug || ""))) throw new Error("bad slug");
  const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")), post = posts.find(p => p.slug === slug);
  if (!post) throw new Error("not a published article: " + slug);
  fs.writeFileSync("magazine/posts.json", JSON.stringify(posts.filter(p => p.slug !== slug), null, 1));
  let removed = []; try { removed = JSON.parse(fs.readFileSync("magazine/removed.json", "utf8")); } catch {}
  removed.push({slug, title: post.title, published: post.published || post.date, removed: now.toISOString()});
  fs.writeFileSync("magazine/removed.json", JSON.stringify(removed, null, 1) + "\n");
  fs.writeFileSync(`magazine/${slug}/index.html`, removedPage(slug));
  sitemapRemove([`${SITE}magazine/${slug}/`]);
  const cal = load(), row = cal.launches.find(r => r.slug === slug);
  if (row) { Object.assign(row, {status: "held", reason: `unpublished ${now.toISOString().slice(0, 10)}`, updated: now.toISOString()}); save(cal); }
  rebuildAll();
  return post;
}

if (process.argv[1] && process.argv[1].endsWith("magazine-unpublish.mjs")) {
  try { const p = unpublish(process.argv[2]); console.log(`unpublished ${p.slug}: ${p.title}`); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `title=${p.title}\n`); }
  catch (e) { console.error(e.message); process.exit(2); }
}
