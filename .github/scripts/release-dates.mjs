// The day a branch that waited really goes up. Its pages, articles and ledger carry the days on which they were written (the release of 25.12.2026 was held), and then:
//   the sitemap tells Google that a page changed on a day on which Google still read the old one, so there is no reason to come and read it again;
//   an article says it was corrected on a day on which its readers still saw the mistake;
//   the 21 days without a change of titles and links are counted from a release that was not;
//   the terms and the privacy page, and the settings that repeat them, say that they were updated on a day on which visitors still read the old ones.
//   the notes that the weekly review reads (analytics/review-context.md) name the day from which a number is counted in another way: until it is known they say "{release day}".
// The last step before the merge, after the pages were built, in the branch that goes up and against the version that is live:
//   node .github/scripts/release-dates.mjs [live version, origin/main] [the day, YYYY-MM-DD, today]        (--selftest: no files, no git)
// What differs from the live version gets the day, and the rest keeps the date it has there. Only dates are written. A second run on the same day changes nothing.
// With --check first, nothing is written: it says what still carries another day (exit 1 for the terms and the privacy page, a warning for the rest). seo-check.yml
// asks it on main right after a merge, against the main before it; with --same, on every pull request, only that the settings repeat the dates of the two pages.
import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {core} from "./page-dates.mjs";
const SITE = "https://luchit.app/", same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
export const inWords = d => `${+d.slice(8)} ב${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const inDots = d => `${+d.slice(8)}.${+d.slice(5, 7)}.${d.slice(0, 4)}`;
export const israelDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit"}).format(now);

/* analytics/seo-changes.json: a row that is not on the live version, or is there with other words, was not on air before this day */
export function ledgerDates(now, live, day, only) {   // only: count the rows that carry another day
  let n = 0;
  for (const [k, v] of Object.entries(now)) {
    if (!v || typeof v !== "object" || same(v, live[k])) continue;
    for (const row of Array.isArray(v) ? v : [v]) if (row && row.date && !(Array.isArray(v) && (live[k] || []).some(o => same(o, row))) && !(only && row.date === day)) { row.date = day; n++; }
  }
  return n;
}
/* magazine/posts.json: an article that is live and was corrected on the branch. Returns the articles that got the day */
export function postDates(now, live, day) {
  const was = new Map(live.map(p => [p.slug, p.updated || ""]));
  return now.filter(p => p.updated && was.has(p.slug) && was.get(p.slug) !== p.updated).map(p => { p.updated = day; return p.slug; });
}
/* and its text says «תיקון, 26.12.2026: ...»: a line that the live article does not hold was read by nobody before this day */
export const noteDates = (page, live, day) => page.replace(/(<p class="muted">תיקון, )\d{1,2}\.\d{1,2}\.\d{4}(: [^<]*)/g, (all, a, b) => live.includes(all) ? all : a + inDots(day) + b);
/* sitemap.xml: changed(url) is true for a page that is not the live one; live: Map url -> its lastmod there. A page without a date keeps none */
export function mapDates(xml, live, changed, day) {
  const n = {day: 0, kept: 0};
  const out = xml.replace(/<loc>([^<]+)<\/loc><lastmod>[^<]*<\/lastmod>/g, (all, u) => { const d = !live.has(u) || changed(u) ? (n.day++, day) : (n.kept++, live.get(u)); return `<loc>${u}</loc>` + (d ? `<lastmod>${d}</lastmod>` : ""); });
  return [out, n];
}

/* privacy.html and terms/: "עודכן ב-" and "מה השתנה ב-" say the day their words changed, and the settings (index.html) repeat it. now, live: path => text or null.
   wrong: what says another day; parts: where the settings and a page say two days (whatever the day is); files: the texts as they should be */
const LONG = "\\d{1,2} ב[א-ת]+ \\d{4}", UPD = new RegExp(`(עודכן ב-)(${LONG})`), WHAT = /(מה השתנה ב-)(\d{1,2}\.\d{1,2}\.\d{4})/;
const LEGAL = [["privacy.html", new RegExp(`(מדיניות פרטיות(?:</b>)?<small>עודכנה ב-)(${LONG})`)], ["terms/index.html", new RegExp(`(תנאי שימוש(?:</b>)?<small>עודכנו ב-)(${LONG})`)]];
const wordsOf = h => (h.match(/<main\b[\s\S]*<\/main>/) || [h])[0].replace(UPD, "$1").replace(WHAT, "$1").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
export function legalDates(now, live, day) {
  const wrong = [], parts = [], files = {}; let home = now("index.html") || "";
  for (const [f, row] of LEGAL) {
    const page = now(f) || "", old = live(f), said = (page.match(UPD) || [])[2], repeats = (home.match(row) || [])[2]; let to = page;
    if (!said || said !== repeats) parts.push(`the settings say ${repeats || "no day"} and ${f} says ${said || "no day"}`);
    if (old !== null && wordsOf(old) !== wordsOf(page)) for (const [re, is] of [[UPD, inWords(day)], [WHAT, inDots(day)]]) { const m = page.match(re);
      if (!m) wrong.push(`${f} changed, and has no line ${re === UPD ? "עודכן ב-" : "מה השתנה ב-"}`); else if (m[2] !== is) { wrong.push(`${f}: ${m[0]}`); to = to.replace(re, `$1${is}`); } }
    // a second day in "what changed" that the live page does not know: nothing went up on it
    for (const d of old === null ? [] : [...(page.match(/מה השתנה ב-[^<]*/) || [""])[0].matchAll(/\d{1,2}\.\d{1,2}\.\d{4}/g)].slice(1).map(m => m[0])) if (!old.includes(d)) wrong.push(`${f}: "מה השתנה" also names ${d}, a day on which nothing went up; write its words under the one day`);
    if (to !== page) files[f] = to;
    const d = (to.match(UPD) || [])[2]; if (d && repeats && d !== repeats) files["index.html"] = home = home.replace(row, `$1${d}`);
  }
  return {wrong, parts, files};
}

/* analytics/review-context.md: a line about something that waits says WAITS where its day will stand */
const NOTES = "analytics/review-context.md", WAITS = "{release day}";
export const notesDay = (text, day) => text.replaceAll(WAITS, inDots(day));

const fileOf = u => { const p = u.slice(SITE.length); return p === "" || p.endsWith("/") ? p + "index.html" : p; };
function main(ref, day, check) {
  if (!/^20\d\d-\d\d-\d\d$/.test(day)) throw new Error("the day is YYYY-MM-DD: " + day);
  const show = f => { try { return execFileSync("git", ["show", `${ref}:${f}`], {encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"]}); } catch { return null; } };
  const read = f => fs.readFileSync(f, "utf8"), liveMap = show("sitemap.xml"); if (!liveMap) throw new Error("no such version: " + ref);
  const legal = legalDates(f => { try { return read(f); } catch { return null; } }, show, day);
  if (check) {
    const rows = ledgerDates(JSON.parse(read("analytics/seo-changes.json")), JSON.parse(show("analytics/seo-changes.json") || "{}"), day, true), old = new Map([...liveMap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => [m[1], 1]));
    const late = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]*)<\/lastmod>/g)].filter(([, u, d]) => { if (d === day) return false; const f = fileOf(u), was = old.has(u) ? show(f) : null; return was === null || core(was) !== core(read(f)); });
    for (const x of [...legal.wrong, ...legal.parts]) console.log(`::error::${x} (the day is ${day})`);
    if (rows || late.length) console.log(`::warning::${late.length} pages of the sitemap changed and ${rows} rows of the ledger are new, and they carry a day that is not ${day}${late.length ? `, e.g. ${late[0][1]} ${late[0][2]}` : ""}`);
    if (read(NOTES).includes(WAITS)) console.log(`::warning::${NOTES} still says ${WAITS}`);
    if (legal.wrong.length || legal.parts.length) { console.log("run release-dates.mjs in the branch, on the day it goes up"); process.exit(1); }
    return console.log(`${day}, against ${ref}: the terms, the privacy page and the settings say the right day`);
  }
  for (const [f, s] of Object.entries(legal.files)) fs.writeFileSync(f, s);
  const left = legalDates(read, show, day).wrong; for (const x of left) console.log("::error::" + x); if (left.length) process.exitCode = 1;   // what this command cannot write by itself
  const notes = read(NOTES), dayed = notesDay(notes, day); if (dayed !== notes) fs.writeFileSync(NOTES, dayed);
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
  for (const f of fixed.map(s => `magazine/${s}/index.html`)) { const page = read(f), to = noteDates(page, show(f) || "", day); if (to !== page) fs.writeFileSync(f, to); }
  if (fixed.length || about) execFileSync("node", [".github/scripts/magazine.mjs", "--rebuild-all"], {stdio: "ignore"});   // the bylines, the about page and the feed
  const [xml, n] = mapDates(read("sitemap.xml"), new Map([...liveMap.matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]*)<\/lastmod>)?/g)].map(m => [m[1], m[2] || ""])),
    u => { const old = show(fileOf(u)); return old === null || core(old) !== core(read(fileOf(u))); }, day);
  fs.writeFileSync("sitemap.xml", xml);
  console.log(`${day}, against ${ref}: ${n.day} pages in the sitemap changed and got the day, ${n.kept} kept the live date; ${rows} rows of the ledger; ${fixed.length} corrected articles; ${[guide && "the guide", about && "the magazine's about page", dayed !== notes && "the notes of the weekly review", ...Object.keys(legal.files)].filter(Boolean).join(", ") || "no page with a date of its own"}`);
}

function selftest() {
  const fail = m => { console.log("selftest FAILED " + m); process.exit(1); };
  const led = {_about: "text", "u/a": {date: "2026-12-25", what: "new"}, "u/b": {date: "2026-10-15", what: "old"}, _body: [{date: "2026-10-19", what: "x"}, {date: "2026-12-24", what: "y"}]};
  if (ledgerDates(led, {"u/a": {date: "2026-10-01", what: "before"}, "u/b": {date: "2026-10-15", what: "old"}, _body: [{date: "2026-10-19", what: "x"}]}, "2027-01-08") !== 2) fail("ledger rows");
  if (led["u/a"].date !== "2027-01-08" || led["u/b"].date !== "2026-10-15" || led._body[0].date !== "2026-10-19" || led._body[1].date !== "2027-01-08") fail("ledger " + JSON.stringify(led));
  const posts = [{slug: "a", updated: "2026-12-24"}, {slug: "b", updated: "2026-11-01"}, {slug: "c"}, {slug: "new", updated: "2026-12-24"}];
  if (postDates(posts, [{slug: "a"}, {slug: "b", updated: "2026-11-01"}, {slug: "c"}], "2027-01-08").join() !== "a" || posts[0].updated !== "2027-01-08" || posts[1].updated !== "2026-11-01" || posts[2].updated || posts[3].updated !== "2026-12-24") fail("articles " + JSON.stringify(posts));
  const P1 = '<p class="muted">תיקון, 1.11.2026: ישן.</p>', P2 = d => `<p class="muted">תיקון, ${d}: חדש.</p>`, art = noteDates(`${P1}<p>ב-26.12.2026</p>${P2("26.12.2026")}`, P1, "2027-01-08");
  if (art !== `${P1}<p>ב-26.12.2026</p>${P2("8.1.2027")}` || noteDates(art, P1, "2027-01-08") !== art) fail("the line of a correction " + art);
  const map = '<url><loc>h/a</loc><lastmod>2026-12-24</lastmod></url><url><loc>h/b</loc><lastmod>2026-12-25</lastmod></url><url><loc>h/c</loc></url><url><loc>h/new</loc><lastmod>2026-12-25</lastmod></url>';
  const [out, n] = mapDates(map, new Map([["h/a", "2026-12-06"], ["h/b", "2026-12-06"], ["h/c", ""]]), u => u === "h/a", "2027-01-08");
  if (out !== '<url><loc>h/a</loc><lastmod>2027-01-08</lastmod></url><url><loc>h/b</loc><lastmod>2026-12-06</lastmod></url><url><loc>h/c</loc></url><url><loc>h/new</loc><lastmod>2027-01-08</lastmod></url>' || n.day !== 2 || n.kept !== 1) fail("sitemap " + out);
  if (notesDay(`- From ${WAITS} a (from ${WAITS}, b)\n- On 24.12 c\n`, "2027-01-08") !== "- From 8.1.2027 a (from 8.1.2027, b)\n- On 24.12 c\n" || notesDay("- On 24.12 c\n", "2027-01-08") !== "- On 24.12 c\n") fail("the notes of the weekly review");
  if (inWords("2027-01-08") !== "8 בינואר 2027") fail("the date in words: " + inWords("2027-01-08"));
  if (israelDay(new Date("2026-12-30T22:30:00Z")) !== "2026-12-31") fail("the day in Israel, after midnight there");
  // the terms and the privacy page
  const page = (t, d, w) => `<h1>x</h1><main id="m"><p>עודכן ב-${d}</p><p>מה השתנה ב-${w}: דבר</p><p>${t}</p></main>`, rows = (a, b) => `<b>מדיניות פרטיות</b><small>עודכנה ב-${a}</small> <b>תנאי שימוש</b><small>עודכנו ב-${b}</small>`;
  const O = "24 בדצמבר 2026", B = "25 בדצמבר 2026", N = "8 בינואר 2027", at = o => f => f in o ? o[f] : null;
  const was = {"privacy.html": page("ישן", O, "24.12.2026"), "terms/index.html": page("אותו דבר", O, "24.12.2026"), "index.html": rows(O, O)}, is = {...was, "privacy.html": page("חדש", B, "25.12.2026"), "index.html": rows(B, O)};
  const g = legalDates(at(is), at(was), "2027-01-08"), done = {...is, ...g.files}, again = legalDates(at(done), at(was), "2027-01-08");
  if (g.wrong.length !== 2 || g.parts.length || done["privacy.html"] !== page("חדש", N, "8.1.2027") || done["index.html"] !== rows(N, O) || done["terms/index.html"] !== was["terms/index.html"]) fail("the privacy page " + JSON.stringify(g));
  if (again.wrong.length || again.parts.length || Object.keys(again.files).length) fail("a second run " + JSON.stringify(again));
  if (legalDates(at({...is, "index.html": rows(O, O)}), at(was), "2026-12-25").parts.length !== 1) fail("the settings and the page say two days");
  if (legalDates(at({...is, "privacy.html": is["privacy.html"].replace("מה השתנה", "שונה")}), at(was), "2026-12-25").wrong.length !== 1) fail("a page that lost its line");
  const two = d => ({...is, "privacy.html": is["privacy.html"].replace(": דבר", `: דבר. ב-${d}: עוד דבר`)});
  if (legalDates(at(two("23.12.2026")), at(was), "2026-12-25").wrong.length !== 1) fail("a second day on which nothing went up");
  if (legalDates(at(two("24.12.2026")), at(was), "2026-12-25").wrong.length) fail("a second day that the live page tells of");
  console.log("selftest ok");
}
if (process.argv[1] && process.argv[1].endsWith("release-dates.mjs")) {
  const [ref, day] = process.argv.slice(2).filter(a => !a.startsWith("--")), has = k => process.argv.includes("--" + k);
  if (has("selftest")) selftest();
  else if (has("same")) { const {parts} = legalDates(f => fs.readFileSync(f, "utf8"), () => null, ""); for (const x of parts) console.log("::error::" + x); if (parts.length) process.exit(1); console.log("the settings repeat the dates of the terms and the privacy page"); }
  else main(ref || "origin/main", day || israelDay(), has("check"));
}
