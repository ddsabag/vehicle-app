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
  console.log(bad ? `${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
} else if (process.argv[1] && process.argv[1].endsWith("launch-detect.mjs")) process.exit(await main(process.argv.slice(2)));
