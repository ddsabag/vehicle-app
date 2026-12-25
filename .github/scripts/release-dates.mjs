// The day a branch that waited really goes up. Its pages, articles and ledger carry the days on which they were written (the release of 25.12.2026 was held), and then:
//   the sitemap tells Google that a page changed on a day on which Google still read the old one, so there is no reason to come and read it again;
//   an article says it was corrected on a day on which its readers still saw the mistake;
//   the 21 days without a change of titles and links are counted from a release that was not.
// The last step before the merge, after the pages were built, in the branch that goes up and against the version that is live:
//   node .github/scripts/release-dates.mjs [live version, origin/main] [the day, YYYY-MM-DD, today]        (--selftest: no files, no git)
// What differs from the live version gets the day, and the rest keeps the date it has there. Only dates are written. A second run on the same day changes nothing.
import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {core} from "./page-dates.mjs";
const SITE = "https://luchit.app/", same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
export const inWords = d => `${+d.slice(8)} ב${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;

/* analytics/seo-changes.json: a row that is not on the live version, or is there with other words, was not on air before this day */
export function ledgerDates(now, live, day) {
  let n = 0;
  for (const [k, v] of Object.entries(now)) {
    if (!v || typeof v !== "object" || same(v, live[k])) continue;
    for (const row of Array.isArray(v) ? v : [v]) if (row && row.date && !(Array.isArray(v) && (live[k] || []).some(o => same(o, row)))) { row.date = day; n++; }
  }
  return n;
}
/* magazine/posts.json: an article that is live and was corrected on the branch. Returns the articles that got the day */
export function postDates(now, live, day) {
  const was = new Map(live.map(p => [p.slug, p.updated || ""]));
  return now.filter(p => p.updated && was.has(p.slug) && was.get(p.slug) !== p.updated).map(p => { p.updated = day; return p.slug; });
}
/* sitemap.xml: changed(url) is true for a page that is not the live one; live: Map url -> its lastmod there. A page without a date keeps none */
export function mapDates(xml, live, changed, day) {
  const n = {day: 0, kept: 0};
  const out = xml.replace(/<loc>([^<]+)<\/loc><lastmod>[^<]*<\/lastmod>/g, (all, u) => { const d = !live.has(u) || changed(u) ? (n.day++, day) : (n.kept++, live.get(u)); return `<loc>${u}</loc>` + (d ? `<lastmod>${d}</lastmod>` : ""); });
  return [out, n];
}

function main(ref, day) {
  if (!/^20\d\d-\d\d-\d\d$/.test(day)) throw new Error("the day is YYYY-MM-DD: " + day);
  const show = f => { try { return execFileSync("git", ["show", `${ref}:${f}`], {encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"]}); } catch { return null; } };
  const read = f => fs.readFileSync(f, "utf8"), liveMap = show("sitemap.xml"); if (!liveMap) throw new Error("no such version: " + ref);
  const L = "analytics/seo-changes.json", ledger = JSON.parse(read(L)), rows = ledgerDates(ledger, JSON.parse(show(L) || "{}"), day);
  if (rows) fs.writeFileSync(L, JSON.stringify(ledger, null, 2) + "\n");
  // the two pages whose "updated" line is written in a script: the guide and the magazine's about page
  const dated = (f, re, write) => { const s = read(f), a = re.exec(s), b = re.exec(show(f) || ""); if (!a || !b || a[0] === b[0]) return null; const to = write(a); if (to !== a[0]) fs.writeFileSync(f, s.replace(a[0], to)); return a; };
  const about = dated(".github/scripts/magazine-page.mjs", /const ABOUT_UPDATED = "([\d-]+)"/, () => `const ABOUT_UPDATED = "${day}"`);
  const guide = dated(".github/scripts/pages.mjs", /const UPDATED = "([\d-]+)", UPDATED_HE = "([^"]+)"/, () => `const UPDATED = "${day}", UPDATED_HE = "${inWords(day)}"`), G = "guide/buy-used-car/index.html";
  if (guide) { const s = read(G), out = s.replace(`<time datetime="${guide[1]}">${guide[2]}</time>`, `<time datetime="${day}">${inWords(day)}</time>`).replace(`"dateModified":"${guide[1]}"`, `"dateModified":"${day}"`);
    if (guide[1] !== day && out === s) throw new Error("the guide's date is not on its page"); fs.writeFileSync(G, out); }
  const P = "magazine/posts.json", posts = JSON.parse(read(P)), fixed = postDates(posts, JSON.parse(show(P) || "[]"), day);
  if (fixed.length) fs.writeFileSync(P, JSON.stringify(posts, null, 1) + "\n");
  if (fixed.length || about) execFileSync("node", [".github/scripts/magazine.mjs", "--rebuild-all"], {stdio: "ignore"});   // the bylines, the about page and the feed
  const fileOf = u => { const p = u.slice(SITE.length); return p === "" || p.endsWith("/") ? p + "index.html" : p; };
  const [xml, n] = mapDates(read("sitemap.xml"), new Map([...liveMap.matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?/g)].map(m => [m[1], m[2] || ""])),
    u => { const old = show(fileOf(u)); return old === null || core(old) !== core(read(fileOf(u))); }, day);
  fs.writeFileSync("sitemap.xml", xml);
  console.log(`${day}, against ${ref}: ${n.day} pages in the sitemap changed and got the day, ${n.kept} kept the live date; ${rows} rows of the ledger; ${fixed.length} corrected articles; ${[guide && "the guide", about && "the magazine's about page"].filter(Boolean).join(", ") || "no page with a date of its own"}`);
}

function selftest() {
  const fail = m => { console.log("selftest FAILED " + m); process.exit(1); };
  const led = {_about: "text", "u/a": {date: "2026-12-25", what: "new"}, "u/b": {date: "2026-10-15", what: "old"}, _body: [{date: "2026-10-19", what: "x"}, {date: "2026-12-24", what: "y"}]};
  if (ledgerDates(led, {"u/a": {date: "2026-10-01", what: "before"}, "u/b": {date: "2026-10-15", what: "old"}, _body: [{date: "2026-10-19", what: "x"}]}, "2027-01-08") !== 2) fail("ledger rows");
  if (led["u/a"].date !== "2027-01-08" || led["u/b"].date !== "2026-10-15" || led._body[0].date !== "2026-10-19" || led._body[1].date !== "2027-01-08") fail("ledger " + JSON.stringify(led));
  const posts = [{slug: "a", updated: "2026-12-24"}, {slug: "b", updated: "2026-11-01"}, {slug: "c"}, {slug: "new", updated: "2026-12-24"}];
  if (postDates(posts, [{slug: "a"}, {slug: "b", updated: "2026-11-01"}, {slug: "c"}], "2027-01-08").join() !== "a" || posts[0].updated !== "2027-01-08" || posts[1].updated !== "2026-11-01" || posts[2].updated || posts[3].updated !== "2026-12-24") fail("articles " + JSON.stringify(posts));
  const map = '<url><loc>h/a</loc><lastmod>2026-12-24</lastmod></url><url><loc>h/b</loc><lastmod>2026-12-25</lastmod></url><url><loc>h/c</loc></url><url><loc>h/new</loc><lastmod>2026-12-25</lastmod></url>';
  const [out, n] = mapDates(map, new Map([["h/a", "2026-12-06"], ["h/b", "2026-12-06"], ["h/c", ""]]), u => u === "h/a", "2027-01-08");
  if (out !== '<url><loc>h/a</loc><lastmod>2027-01-08</lastmod></url><url><loc>h/b</loc><lastmod>2026-12-06</lastmod></url><url><loc>h/c</loc></url><url><loc>h/new</loc><lastmod>2027-01-08</lastmod></url>' || n.day !== 2 || n.kept !== 1) fail("sitemap " + out);
  if (inWords("2027-01-08") !== "8 בינואר 2027") fail("the date in words: " + inWords("2027-01-08"));
  console.log("selftest ok");
}
if (process.argv[1] && process.argv[1].endsWith("release-dates.mjs")) { if (process.argv.includes("--selftest")) selftest(); else main(process.argv[2] || "origin/main", process.argv[3] || new Date().toISOString().slice(0, 10)); }
