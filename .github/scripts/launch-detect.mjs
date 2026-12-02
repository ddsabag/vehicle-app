// The launch calendar of the magazine's "השקה בנתונים" section (magazine plan, stage 2, 23.11.2026): magazine/launches.json, and the
// daily detection that adds "signal" rows to it. A signal only says that something may be launching; a row becomes a piece only once it has
// an official release (source_url, from the maker or the importer, on a domain in official_domains) and an expected date.
// Sources of signals:
//   (a) ministry: maker + model names that are new in models.json (the ministry's model catalogue, which models.yml already pulls). Only
//       names whose first model year is this year or last year are compared, against the baseline magazine/launch-seen.json; the first run
//       (no baseline) only seeds it and adds no row. New names of one maker that share their first word are one signal.
//   (b) headlines (optional): the public RSS feeds listed in launches.json "feeds" ([{name, url}]). Only an item's title and link are read,
//       a row is added only when a title names a known maker next to a launch word, and the row keeps the link and the feed's name, never
//       the item's text. Nothing later reads that title: the piece is written only from the official release.
//   (d) the official source, found by itself (Dudu 2.12.2026: "אני רוצה אוטומציה בדבר הזה", no link asked of him): for a row with no
//       source_url, findOfficial() reads the sitemaps of the maker's official domains (launches.json official_domains) and takes a page whose
//       address names the model and whose text names it too: a press or news page first (newest), else the importer's own model page
//       (source_kind "model_page": its prices and figures are the importer's own words). Same gates after it: the piece still fetches the
//       page from an official domain, and every fact comes from it. A maker with no official domain stays a signal (reason says so).
//   (c) importer press releases (later, by e-mail to a magazine address, only with Dudu's OK to subscribe): the hook is addRelease() below,
//       and from a shell `node launch-detect.mjs --release <url> --maker <name> --model <name> [--importer <name>] [--date YYYY-MM-DD]`.
//       It fills source_url and the date of a row (or adds one) and plans it.
// Planning (plan()): a row with an expected date known at least 48 hours ahead is "planned" for 07:00 Israel time on that day (planned =
// that time in UTC); a row learned later is "unplanned": it goes out the same afternoon when the release came by noon Israel time, otherwise
// the next morning (due()). planned is null for an unplanned row, as magazine/feed.json expects.
// Statuses: signal (a hint only) | planned (date and release known) | drafted (built, waiting for its time) | published | held (a gate failed,
// or the row was unpublished; reason says why).
// run:
//   node launch-detect.mjs                 detection (a) and (b), then plan every row; writes launches.json and launch-seen.json when changed
//   node launch-detect.mjs --due           prints the slugs due now (one per line), changes nothing
//   node launch-detect.mjs --t7            prints the slugs whose launch day is within 7 days (their data part can be built ahead)
//   node launch-detect.mjs --selftest      offline
import fs from "node:fs";

export const CAL = "magazine/launches.json", SEEN = "magazine/launch-seen.json";
export const STATUSES = ["signal", "planned", "drafted", "published", "held"];
const LAUNCH_WORDS = /השקה|מושק|הושק|נחת[הו]? בישראל|נוחת[ת]? בישראל|מגיע[הו]? לישראל|הגיע[הו]? לישראל|יוצא[ת]? לשוק|בישראל במחיר|מחיר בישראל|\blaunch|\bunveil/i;

// ---- time: 07:00 in Israel on a day, as an ISO time in UTC (the offset is read from Intl, so summer time is right)
export function ilOffsetHours(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23", day: "2-digit"}).formatToParts(d).map(x => [x.type, x.value]));
  let h = +p.hour - d.getUTCHours(); if (+p.day !== d.getUTCDate()) h += 24 * (+p.day > d.getUTCDate() || +p.day === 1 ? 1 : -1);
  return ((h % 24) + 24) % 24;
}
export function il7(day) { const noon = new Date(day + "T12:00:00Z"); return new Date(Date.parse(day + "T07:00:00Z") - ilOffsetHours(noon) * 36e5).toISOString(); }
export const ilDay = d => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Jerusalem"}).format(d);   // YYYY-MM-DD
export const ilHour = d => +new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23"}).format(d);

// ---- the calendar file
export function load(file = CAL) {
  try { const j = JSON.parse(fs.readFileSync(file, "utf8")); j.launches ||= []; j.feeds ||= []; j.official_domains ||= {}; return j; }
  catch { return {launches: [], feeds: [], official_domains: {}}; }
}
export function save(cal, file = CAL) { fs.writeFileSync(file, JSON.stringify(cal, null, 1) + "\n"); }
export const slugOf = (maker, model) => String(`${maker} ${model}`).toLowerCase().normalize("NFKD")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "launch-" + Math.abs([...String(maker + model)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36);
const same = (a, b) => String(a || "").replace(/[\s\-]/g, "").toUpperCase() === String(b || "").replace(/[\s\-]/g, "").toUpperCase();
export const find = (cal, maker, model) => cal.launches.find(r => same(r.maker, maker) && same(r.model, model));

// a row: the plan's fields, and nothing from any article's text
export function row({maker, model, importer = "", expected = null, source_url = "", status = "signal", signal, now = new Date(), ...rest}) {
  return {slug: rest.slug || slugOf(rest.maker_en || maker, model), maker, model, importer, expected, planned: null, unplanned: false, source_url,
    status, reason: "", signals: signal ? [signal] : [], first_seen: now.toISOString(), updated: now.toISOString(), ...rest};
}

// planned for 07:00 Israel on the expected day when that was known at least 48 h ahead, else unplanned (planned stays null)
export function plan(r, now = new Date()) {
  if (["published", "held"].includes(r.status)) return r;
  if (r.expected && !r.planned && !r.unplanned) {
    const t = il7(r.expected);
    if (Date.parse(t) - now.getTime() >= 48 * 36e5) r.planned = t; else r.unplanned = true;
  }
  if (r.status === "signal" && r.source_url && r.expected) r.status = "planned";
  return r;
}
// the rows a launch run builds now: planned ones whose time has come (that day only: a missed day goes to Dudu through the held path, not
// out late on its own), and unplanned ones with a release: the same afternoon when it came by noon Israel time, otherwise the next morning
export function due(cal, now = new Date()) {
  const today = ilDay(now), h = ilHour(now);
  return cal.launches.filter(r => {
    if (!["planned", "drafted"].includes(r.status) || !r.source_url) return false;
    if (r.planned) return ilDay(new Date(r.planned)) === today && Date.parse(r.planned) <= now.getTime();
    if (!r.unplanned) return false;
    const got = new Date(r.release_at || r.updated), gotDay = ilDay(got);
    if (gotDay < today) return h >= 7;
    return gotDay === today && ilHour(got) < 12 && h >= 12;
  }).map(r => r.slug);
}
export function t7(cal, now = new Date()) {
  const today = ilDay(now), in7 = ilDay(new Date(now.getTime() + 7 * 864e5));
  return cal.launches.filter(r => ["signal", "planned", "drafted"].includes(r.status) && r.expected && r.expected >= today && r.expected <= in7).map(r => r.slug);
}

// ---- (a) new maker + model names in the ministry's catalogue (models.json rows: [maker, model, first year, last year, ...])
export function ministry(cal, seen, models, now = new Date()) {
  const y = now.getUTCFullYear(), recent = (models.rows || []).filter(x => +x[2] >= y - 1).map(x => `${x[0]}|${x[1]}`);
  const base = new Set(seen.pairs || []), added = [];
  if (!seen.pairs) return {seen: {updated: models.updated || "", pairs: [...new Set(recent)].sort()}, added, seeded: true};
  const fresh = [...new Set(recent)].filter(k => !base.has(k)), groups = new Map();
  for (const k of fresh) { const [mk, md] = k.split("|"), g = `${mk}|${String(md).trim().split(/\s+/)[0]}`; (groups.get(g) || groups.set(g, []).get(g)).push(md); }
  for (const [g, names] of groups) {
    const [maker] = g.split("|"), model = names.sort((a, b) => a.length - b.length)[0];
    const sig = {kind: "ministry", at: now.toISOString(), ref: `models.json ${models.updated || ""}`.trim(), names: names.slice(0, 8)};
    const r = find(cal, maker, model);
    if (r) { if (!r.signals.some(s => s.kind === "ministry")) { r.signals.push(sig); r.updated = now.toISOString(); } continue; }
    cal.launches.push(row({maker, model, signal: sig, now})); added.push(g);
  }
  return {seen: {updated: models.updated || seen.updated || "", pairs: [...new Set([...base, ...recent])].sort()}, added, seeded: false};
}

// ---- (b) headlines: the title and link of each RSS item only; a row when a title names a known maker and a launch word
export function rssItems(xml) {
  const out = [], un = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
  for (const m of String(xml).matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)) {
    const t = un((m[0].match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]);
    const l = un((m[0].match(/<link[^>]*>([\s\S]*?)<\/link>/) || [])[1]) || ((m[0].match(/<link[^>]*href="([^"]+)"/) || [])[1] || "");
    if (t && /^https?:\/\//.test(l)) out.push({title: t, link: l});
  }
  return out;
}
export function headlines(cal, feedItems, makers, now = new Date()) {
  const added = [];
  for (const {feed, title, link} of feedItems) {
    if (!LAUNCH_WORDS.test(title)) continue;
    const mk = makers.find(m => m.names.some(n => n.length >= 2 && new RegExp(`(^|[^\\p{L}])[ובלהמש]?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "iu").test(title)));
    if (!mk) continue;
    // the model: the Latin token(s) after the maker's name in the title, when there are any ("מאזדה CX-6e"), else the title is only a hint
    const lat = (title.match(/[A-Za-z][A-Za-z0-9\-]*(?:\s+[A-Za-z0-9][A-Za-z0-9\-]*){0,2}/g) || []).filter(t => !mk.names.some(n => same(n, t)))[0] || "";
    const sig = {kind: "headline", at: now.toISOString(), feed, link: String(link).slice(0, 300)};
    const r = lat ? find(cal, mk.he, lat) : cal.launches.find(x => same(x.maker, mk.he) && x.status === "signal" && x.signals.some(s => s.kind === "headline" && s.link === sig.link));
    if (r) { if (!r.signals.some(s => s.link === sig.link)) { r.signals.push(sig); r.updated = now.toISOString(); } continue; }
    cal.launches.push(row({maker: mk.he, model: lat || "(לא ידוע)", signal: sig, now})); added.push(`${mk.he} ${lat}`.trim());
  }
  return added;
}

// ---- (c) the hook for an importer's or maker's release (the e-mail intake, later): fills the row's source and date, and plans it
export function addRelease(cal, {maker, model, importer = "", url, date = null, now = new Date()}) {
  if (!/^https:\/\//.test(String(url || ""))) throw new Error("the release needs an https link");
  let r = find(cal, maker, model);
  if (!r) { r = row({maker, model, importer, now, signal: {kind: "release", at: now.toISOString(), link: url}}); cal.launches.push(r); }
  else r.signals.push({kind: "release", at: now.toISOString(), link: url});
  Object.assign(r, {source_url: url, release_at: now.toISOString(), updated: now.toISOString(), ...(importer ? {importer} : {}), ...(date ? {expected: date} : {})});
  return plan(r, now);
}

// ---- (d) the official source, from the official domains' sitemaps; fetcher(url) -> text (throws on an error)
const PRESS_PATH = /news|press|newsroom|media|article|blog|hodaa|hodaot|updates?|%d7%97%d7%93%d7%a9%d7%95%d7%aa|%d7%94%d7%95%d7%93%d7%a2/i;
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]/g, "");
export function sitemapUrls(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<(url|sitemap)\b[\s\S]*?<\/\1>/g)) {
    const loc = ((m[0].match(/<loc>\s*([^<\s]+)\s*<\/loc>/) || [])[1] || "").replace(/&amp;/g, "&"), last = (m[0].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/) || [])[1] || "";
    if (/^https:\/\//.test(loc)) out.push({loc, lastmod: last, index: m[1] === "sitemap"});
  }
  return out;
}
export function pageLinks(html, base) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    try { const u = new URL(m[1].replace(/&amp;/g, "&"), base); if (u.protocol === "https:") out.push({loc: u.href, lastmod: "", index: false}); } catch {}
  }
  return out;
}
export function pickOfficial(urls, model) {
  const key = norm(model); if (key.length < 2) return null;
  const hits = urls.filter(u => !u.index && norm(decodeURIComponent(new URL(u.loc).pathname)).includes(key));
  const press = hits.filter(u => PRESS_PATH.test(new URL(u.loc).pathname)).sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)));
  if (press.length) return {...press[0], kind: "release"};
  const pages = hits.sort((a, b) => a.loc.length - b.loc.length);
  return pages.length ? {...pages[0], kind: "model_page"} : null;
}
export async function findOfficial(cal, r, fetcher, now = new Date()) {
  const doms = [...((cal.official_domains || {})[r.maker] || []), ...(r.official_domains || [])];
  if (!doms.length) return {found: null, why: `no official domain known for ${r.maker} (launches.json official_domains)`};
  const urls = [], tried = [];
  for (const d of doms.slice(0, 6)) {
    for (const base of [`https://www.${d.replace(/^www\./, "")}`, `https://${d.replace(/^www\./, "")}`]) {
      let list; try { list = sitemapUrls(await fetcher(base + "/sitemap.xml")); } catch { continue; }
      tried.push(base);
      for (const s of list.filter(x => x.index).slice(0, 8)) { try { urls.push(...sitemapUrls(await fetcher(s.loc)).filter(x => !x.index)); } catch {} }
      urls.push(...list.filter(x => !x.index)); break;
    }
  }
  // the links of each domain's home page too (a model page is often only in the menu, not in the sitemap), and a candidate already on the row
  for (const d of doms.slice(0, 3)) {
    for (const base of [`https://www.${d.replace(/^www\./, "")}/`, `https://${d.replace(/^www\./, "")}/`]) {
      let html; try { html = await fetcher(base); } catch { continue; }
      tried.push(base); urls.push(...pageLinks(html, base)); break;
    }
  }
  if (r.source_candidate) urls.push({loc: r.source_candidate, lastmod: "", index: false});
  if (!tried.length) return {found: null, why: `no sitemap or home page could be read on ${doms.slice(0, 6).join(", ")}`};
  const ok = new Set(doms.map(d => d.replace(/^www\./, "")));
  const pick = pickOfficial(urls.filter(u => { try { return ok.has(new URL(u.loc).hostname.replace(/^www\./, "")); } catch { return false; } }), r.model);
  if (!pick) return {found: null, why: `no page naming ${r.model} in the sitemaps of ${tried.map(t => new URL(t).hostname).join(", ")}`};
  let text = ""; try { text = String(await fetcher(pick.loc)).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "); } catch {}
  if (!norm(text).includes(norm(r.model))) return {found: null, why: `${pick.loc} does not name ${r.model} in its text`};
  return {found: {url: pick.loc, kind: pick.kind, lastmod: pick.lastmod}, why: ""};
}
// fills a row from findOfficial(): its source, and a date when the page gives one (a press page's lastmod within 14 days) or when the
// ministry already lists the model (registered cars: it is on the market, so today). A held row only gets the source: it stays held for a
// person (the first piece is checked by hand, magazine plan 23.11).
export function applyOfficial(r, found, now = new Date()) {
  r.source_url = found.url; r.source_kind = found.kind; r.release_at = now.toISOString(); r.updated = now.toISOString();
  r.signals.push({kind: "official", at: now.toISOString(), link: found.url, source_kind: found.kind});
  if (r.status === "held") { r.reason = `official ${found.kind === "release" ? "release" : "model page"} found by itself: ${found.url}. Held for the hand check of this piece.`; return r; }
  if (!r.expected) {
    const lm = Date.parse(found.lastmod || ""), min = r.signals.find(s => s.kind === "ministry");
    if (found.kind === "release" && lm && now - lm <= 14 * 864e5 && lm <= now) r.expected = ilDay(new Date(lm));
    else if (min && now - Date.parse(min.at) <= 14 * 864e5) r.expected = ilDay(now);
  }
  r.reason = ""; return plan(r, now);
}

async function fetchText(url, ms = 20000) {
  const r = await fetch(url, {signal: AbortSignal.timeout(ms), headers: {"user-agent": "luchit-magazine/1 (+https://luchit.app/magazine/about/)"}});
  if (!r.ok) throw new Error("HTTP " + r.status); return await r.text();
}
// the makers a headline may name: the catalogue's Hebrew name, the app's display name, and the spellings in launches.json maker_aliases
async function makerNames(cal) {
  const {brandLabel} = await import("./brands.mjs").catch(() => ({brandLabel: x => x}));
  const he = [...new Set(JSON.parse(fs.readFileSync("models.json", "utf8")).rows.map(x => x[0]))];
  return he.map(h => ({he: h, names: [...new Set([h, brandLabel(h), ...((cal.maker_aliases || {})[h] || [])])]}));
}

async function main(argv) {
  const now = new Date(), cal = load();
  if (argv.includes("--due")) { for (const s of due(cal, now)) console.log(s); return 0; }
  if (argv.includes("--t7")) { for (const s of t7(cal, now)) console.log(s); return 0; }
  const before = JSON.stringify(cal);
  if (argv.includes("--release")) {
    const a = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
    const r = addRelease(cal, {maker: a("--maker"), model: a("--model"), importer: a("--importer") || "", url: a("--release"), date: a("--date") || null, now});
    save(cal); console.log(`release added to ${r.slug}: status ${r.status}${r.planned ? ", planned " + r.planned : r.unplanned ? ", unplanned" : ""}`); return 0;
  }
  let seen = {}; try { seen = JSON.parse(fs.readFileSync(SEEN, "utf8")); } catch {}
  const m = ministry(cal, seen, JSON.parse(fs.readFileSync("models.json", "utf8")), now);
  console.log(m.seeded ? `ministry: baseline seeded with ${m.seen.pairs.length} names, no signal on the first run` : `ministry: ${m.added.length} new signal(s)${m.added.length ? ": " + m.added.join(", ") : ""}`);
  if (JSON.stringify(m.seen) !== JSON.stringify(seen)) fs.writeFileSync(SEEN, JSON.stringify({_about: "Baseline of launch-detect.mjs: maker|model names of the ministry's catalogue (models.json) with a first model year of this year or last year, already seen. A name not in it is a new launch signal.", ...m.seen}, null, 1) + "\n");
  const items = [];
  for (const f of cal.feeds) {
    try { for (const it of rssItems(await fetchText(f.url)).slice(0, 60)) items.push({feed: f.name || new URL(f.url).host, ...it}); }
    catch (e) { console.log(`feed ${f.name || f.url}: skipped (${String(e.message || e).slice(0, 60)})`); }
  }
  if (cal.feeds.length) { const h = headlines(cal, items, await makerNames(cal), now); console.log(`headlines: ${items.length} titles read, ${h.length} new signal(s)${h.length ? ": " + h.join(", ") : ""}`); }
  // (d) the official source for rows that have none: at most 5 rows a run, newest first; a row is looked up again after 20 hours
  const look = cal.launches.filter(r => !r.source_url && ["signal", "held"].includes(r.status) && !(process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" && r.official_tried && now - Date.parse(r.official_tried) < 20 * 36e5))
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, 5);
  for (const r of look) {
    const {found, why} = await findOfficial(cal, r, u => fetchText(u, 20000), now).catch(e => ({found: null, why: String(e.message || e).slice(0, 80)}));
    r.official_tried = now.toISOString();
    if (found) { applyOfficial(r, found, now); console.log(`official: ${r.slug}: ${found.kind} ${found.url}`); }
    else { console.log(`official: ${r.slug}: not found (${why})`); if (r.status === "signal") r.reason = why; }
  }
  for (const r of cal.launches) plan(r, now);
  if (JSON.stringify(cal) !== before) { save(cal); console.log("launches.json updated"); } else console.log("launches.json unchanged");
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `added=${m.added.length}\n`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith("launch-detect.mjs") && process.argv.includes("--selftest")) {
  let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
  ok(il7("2026-12-08") === "2026-12-08T05:00:00.000Z" && il7("2026-07-08") === "2026-07-08T04:00:00.000Z", "07:00 Israel: 05:00 UTC in winter, 04:00 UTC in summer");
  const now = new Date("2026-11-29T08:00:00Z");
  { const r = plan(row({maker: "מזדה", model: "X", expected: "2026-12-08", source_url: "https://x.example/r", now}), now);
    ok(r.planned === "2026-12-08T05:00:00.000Z" && !r.unplanned && r.status === "planned", "known 9 days ahead: planned for 07:00 Israel, status planned"); }
  { const r = plan(row({maker: "מזדה", model: "Y", expected: "2026-11-30", now}), now);
    ok(r.planned === null && r.unplanned && r.status === "signal", "known under 48 h ahead: unplanned, and without a release it stays a signal"); }
  { const cal = {launches: [plan(row({maker: "a", model: "b", expected: "2026-12-08", source_url: "https://x/r", now}), now)]};
    ok(due(cal, new Date("2026-12-08T04:59:00Z")).length === 0 && due(cal, new Date("2026-12-08T05:10:00Z"))[0] === cal.launches[0].slug && due(cal, new Date("2026-12-09T05:10:00Z")).length === 0,
      "due at its time on its day only"); }
  { const cal = {launches: []}; const r = addRelease(cal, {maker: "מזדה", model: "Z", url: "https://www.mazda.co.il/x", date: "2026-11-29", now: new Date("2026-11-29T07:00:00Z")});
    ok(r.unplanned && r.status === "planned" && due(cal, new Date("2026-11-29T10:30:00Z"))[0] === r.slug && due(cal, new Date("2026-11-29T08:30:00Z")).length === 0,
      "a release by noon on the day: out the same afternoon, not before noon");
    let threw = false; try { addRelease(cal, {maker: "a", model: "b", url: "http://x"}); } catch { threw = true; } ok(threw, "a release needs an https link"); }
  { const cal = {launches: []}, models = {updated: "2026-11-05", rows: [["מזדה", "CX-90", 2026, 2026], ["מזדה", "MAZDA2", 2010, 2025]]};
    const a = ministry(cal, {}, models, now); ok(a.seeded && a.added.length === 0 && a.seen.pairs.length === 1, "first run: baseline only, no signal");
    const b = ministry(cal, a.seen, {updated: "2026-12-05", rows: [...models.rows, ["מזדה", "CX-6E", 2026, 2026], ["מזדה", "CX-6E TAKUMI", 2026, 2026], ["קיה", "OLD", 2019, 2026]]}, now);
    ok(b.added.length === 1 && cal.launches.length === 1 && cal.launches[0].model === "CX-6E" && cal.launches[0].signals[0].names.length === 2 && cal.launches[0].status === "signal",
      "new names of one maker sharing a first word: one signal row; an old model year is ignored");
    const c = ministry(cal, b.seen, {updated: "2026-12-05", rows: [...models.rows, ["מזדה", "CX-6E", 2026, 2026]]}, now); ok(c.added.length === 0, "seen names add nothing again"); }
  { const xml = `<rss><channel><item><title><![CDATA[מאזדה CX-6e נחתה בישראל: המחיר]]></title><link>https://news.example/a</link><description>long text</description></item><item><title>סיכום שבועי</title><link>https://news.example/b</link></item></channel></rss>`;
    const it = rssItems(xml); ok(it.length === 2 && it[0].title.startsWith("מאזדה") && !("description" in it[0]), "rss: title and link only");
    const cal = {launches: []}, h = headlines(cal, it.map(x => ({feed: "news", ...x})), [{he: "מזדה", names: ["מזדה", "מאזדה", "MAZDA"]}], now);
    ok(h.length === 1 && cal.launches[0].model === "CX-6e" && cal.launches[0].signals[0].link === "https://news.example/a" && !JSON.stringify(cal).includes("נחתה"),
      "a launch headline naming a maker: one signal row with the link, and the title's text is not stored"); }
  { const sm = `<sitemapindex><sitemap><loc>https://www.mazda.co.il/sm-models.xml</loc></sitemap><sitemap><loc>https://www.mazda.co.il/sm-news.xml</loc></sitemap></sitemapindex>`;
    const models = `<urlset><url><loc>https://www.mazda.co.il/model/1004/mazda-cx-6e</loc><lastmod>2026-11-10</lastmod></url><url><loc>https://www.mazda.co.il/model/900/mazda-cx-60</loc></url></urlset>`;
    const news = `<urlset><url><loc>https://www.mazda.co.il/news/cx-30-update</loc><lastmod>2026-11-20</lastmod></url></urlset>`;
    const pages = {"https://www.mazda.co.il/sitemap.xml": sm, "https://www.mazda.co.il/sm-models.xml": models, "https://www.mazda.co.il/sm-news.xml": news,
      "https://www.mazda.co.il/model/1004/mazda-cx-6e": "<html><script>x</script><h1>Mazda CX-6e</h1><p>מחיר</p></html>"};
    const fetcher = async u => { if (u in pages) return pages[u]; throw new Error("HTTP 404"); };
    ok(sitemapUrls(sm).every(x => x.index) && sitemapUrls(models).length === 2, "sitemap: index and url entries");
    ok(pickOfficial(sitemapUrls(models), "CX-6e").loc.endsWith("mazda-cx-6e") && pickOfficial(sitemapUrls(models), "CX-6e").kind === "model_page" && !pickOfficial(sitemapUrls(news), "CX-6e"),
      "pick: the page naming the model (cx-6e, not cx-60), a model page when there is no press page");
    ok(pickOfficial(sitemapUrls(`<urlset><url><loc>https://x.co.il/news/cx-6e-launch</loc><lastmod>2026-11-28</lastmod></url><url><loc>https://x.co.il/model/cx-6e</loc></url></urlset>`), "CX-6e").kind === "release",
      "pick: a press page first");
    const cal = {official_domains: {"מזדה": ["mazda.co.il"]}, launches: []};
    const sig = row({maker: "מזדה", model: "CX-6e", now, signal: {kind: "ministry", at: now.toISOString()}}); cal.launches.push(sig);
    const f = await findOfficial(cal, sig, fetcher, now); ok(f.found && f.found.kind === "model_page" && f.found.url.endsWith("mazda-cx-6e"), "find: through the sitemap index, text checked");
    applyOfficial(sig, f.found, now); ok(sig.source_url.endsWith("mazda-cx-6e") && sig.expected === ilDay(now) && sig.status === "planned" && sig.unplanned, "a ministry-listed model with its official page: planned for today, unplanned");
    const held = row({maker: "מזדה", model: "CX-6e", status: "held", now}); applyOfficial(held, f.found, now); ok(held.status === "held" && held.source_url && /hand check/.test(held.reason), "a held row gets the source and stays held");
    const none = await findOfficial({official_domains: {}}, row({maker: "קיה", model: "EV2", now}), fetcher, now); ok(!none.found && /no official domain/.test(none.why), "no official domain: not found, and says why");
    const homeOnly = {"https://www.mazda.co.il/": '<a href="/model/1004/mazda-cx-6e">CX-6e</a><a href="https://other.example/cx-6e">x</a>', "https://www.mazda.co.il/model/1004/mazda-cx-6e": pages["https://www.mazda.co.il/model/1004/mazda-cx-6e"]};
    const h = await findOfficial(cal, row({maker: "מזדה", model: "CX-6e", now}), async u => { if (u in homeOnly) return homeOnly[u]; throw new Error("404"); }, now);
    ok(h.found && h.found.url === "https://www.mazda.co.il/model/1004/mazda-cx-6e", "find: from the home page's links when the sitemap has no such page, and only on an official domain");
    const wrong = await findOfficial(cal, row({maker: "מזדה", model: "CX-6e", now}), async u => u.endsWith("cx-6e") ? "<p>שגיאה</p>" : fetcher(u), now); ok(!wrong.found, "a page whose text does not name the model is not taken"); }
  console.log(bad ? `${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
} else if (process.argv[1] && process.argv[1].endsWith("launch-detect.mjs")) process.exit(await main(process.argv.slice(2)));
