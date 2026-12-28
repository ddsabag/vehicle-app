// Sitemap dates. Google uses lastmod only when it is consistently true, so a page's date moves only when the page's own content moves:
// its title, description, structured data (without its dates) or the text and links of <main>. The state is the repo itself: the pages and
// sitemap.xml as they are on disk before the build. The "latest issue" box of the model pages is left out: it changes with every article.
import fs from "node:fs";
const SITE = "https://luchit.app/";
const fileOf = u => { const p = u.slice(SITE.length); return p === "" || p.endsWith("/") ? p + "index.html" : p; };
export const core = h => [
  (h.match(/<title>[^<]*/) || [""])[0], (h.match(/<meta name="description"[^>]*>/) || [""])[0],
  ...[...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => m[1].replace(/"date(Modified|Published)":"[^"]*",?/g, "")),
  (h.match(/<main\b[\s\S]*<\/main>/) || [h])[0].replace(/<div class="card"><b>המגזין החודשי של לוחית<\/b>[\s\S]*?<\/div>/, "").replace(/<(script|style|svg|form|button)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<a\b[^>]*?href="([^"]*)"[^>]*>/g, " $1 ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")].join("\n")
  .replace(/(נכון ל-?|עודכנו ב-?|לאחרונה ב-?)[\d./]+/g, "$1");   // an "as of" date alone is not a change of the page
const read = u => { try { return core(fs.readFileSync(fileOf(u), "utf8")); } catch { return null; } };
export function datesBefore() {
  const old = new Map();
  try { for (const [, u, d] of fs.readFileSync("sitemap.xml", "utf8").matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?/g)) old.set(u, {d, c: read(u)}); } catch {}
  return old;
}
// a page without a date keeps none; a new page, or one whose content changed, gets today's date
export function datesAfter(old, urls, today = new Date().toISOString().slice(0, 10)) {
  return Object.fromEntries(urls.map(u => { const o = old.get(u), c = read(u); return [u, o && !o.d ? "" : o && o.c !== null && o.c === c ? o.d : today]; }));
}
