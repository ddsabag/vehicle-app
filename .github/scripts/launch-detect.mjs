// The launch calendar of the magazine's "השקה בנתונים" section (magazine plan, stage 2, 23.11.2026): magazine/launches.json, and the
// daily detection that adds "signal" rows to it. A signal only says that something may be launching; a row becomes a piece only once it has
// an official release (source_url, from the maker or the importer, on a domain in official_domains) and an expected date.
// Sources of signals:
//   (a) ministry: maker + model names that are new in models.json (the ministry's model catalogue, which models.yml already pulls). Only
//       names whose first model year is this year or last year are compared, against the baseline magazine/launch-seen.json; the first run
//       (no baseline) only seeds it and adds no row. New names of one brand and one model family are one signal, and a new name of a family
//       the brand already sold is no signal at all: the catalogue renames its models all the time (family() below; CEO audit 24.12.2026, F-B-3).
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
// or the row was unpublished; reason says why) | known (not a launch: another name of a model already on sale, or of another row; kept, never
// looked up or built).
// run:
//   node launch-detect.mjs                 detection (a) and (b), then plan every row; writes launches.json and launch-seen.json when changed
//   node launch-detect.mjs --due           prints the slugs due now (one per line), changes nothing
//   node launch-detect.mjs --t7            prints the slugs whose launch day is within 7 days (their data part can be built ahead)
//   node launch-detect.mjs --selftest      offline
import fs from "node:fs";
import {brandLabel} from "./brands.mjs";

export const CAL = "magazine/launches.json", SEEN = "magazine/launch-seen.json";
export const STATUSES = ["signal", "planned", "drafted", "published", "held", "known"];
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
  if (["published", "held", "known"].includes(r.status)) return r;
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

// ---- a launch, or a new name of a model already on sale? On 24.12.2026 one update of the catalogue brought 44 "new" names, BMW X5 and the
// trim name A3 30 SB among them (CEO audit F-B-3). A name is a launch only when its family is new to the brand. The family is the name without
// the maker's own word, the body, the trim and the engine: "GLC53 4M COUPE" and "GLC 300" are GLC, "CX-6E TAKUMI" is CX 6, "X5 XDRIVE40" is X 5.
const MAKER_WORDS = new Set("BMW LEXUS BYD MAZDA RENAULT MERCEDES BENZ AMG MAYBACH KIA HYUNDAI TOYOTA DS ORA VOLVO AUDI KAIYI GEELY CHERY MG XPENG DACIA DENZA LEPAS ROX NEW ALL".split(" "));
const BODY_WORD = /(?:COUPE|CABRIOLET|CABRIO|SPORTBACK|SPYDER|SPIDER|AVANT|TOURING|SEDAN|WAGON)$/;
const SISTER = {"קופרה": "סיאט"};   // a brand that carries on the other's models
// the brand of a maker as the ministry writes it, with the country it was cut at: "קיה ד." and "קיה ארהב\"" are קיה when the catalogue has קיה
export function brandOf(maker, makers = []) {
  const m = String(maker || "").trim(), base = makers.filter(x => m === x || m.startsWith(x + " ")).sort((a, b) => a.length - b.length)[0];
  return brandLabel(base || m);
}
// letters and digits apart, as tokens() of new-models.mjs (not imported: that file runs its own self-test on import), without engine sizes ("2.0")
const words = s => String(s || "").toUpperCase().replace(/\b\d\.\d[A-Z]*\b/g, " ").replace(/([A-Z])(\d)/g, "$1 $2").split(/[^A-Z0-9\u05d0-\u05ea]+/).filter(Boolean);
export function family(name, brand = "") {
  let t = words(name); if (!t.length) return "";
  if (/^(BMW|מרצדס)/.test(brand) && /^\d/.test(t[0])) return "";           // "740XDRIVE", "580E 4MATIC": an engine, not a model
  if (/^[A-Z]{1,2}$/.test(t[0]) && t.length === 1) return "";              // "YC": a code, not a name
  t[0] = t[0].replace(/^(?:AMG|MAYBACH)(?=[A-Z]{2})/, "");                   // "AMGCLE534MATIC"
  while (t.length > 1 && MAKER_WORDS.has(t[0])) t = t.slice(1);
  const bare = t[0].replace(BODY_WORD, ""); if (bare.length > 1) t[0] = bare;   // "GLECOUPE"
  const num = /^(\d{1,2})[A-Z]?$/.exec(t[1] || "");
  return num && !/^מרצדס/.test(brand) ? `${t[0]} ${num[1]}` : t[0];         // at Mercedes the number is the engine: GLC 53 is a GLC
}
// one letter dropped, added, changed or swapped ("SIEENA", "GEL 450", "ESCALASE"): the catalogue is typed by hand
export function near(a, b) {
  if (a === b) return true;
  if (/\d/.test(a + b) || Math.min(a.length, b.length) < 3 || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) { const d = [...a].map((c, i) => c === b[i] ? -1 : i).filter(i => i >= 0); return d.length === 1 && a.length > 4 || d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]; }
  const [s, l] = a.length < b.length ? [a, b] : [b, a]; return s.length > 3 && [...l].some((_, i) => l.slice(0, i) + l.slice(i + 1) === s);
}
// what each brand already sold: every name of the catalogue but the ones in question (fresh: maker|model)
export function catalogue(models, fresh = new Set()) {
  const rows = models.rows || [], makers = [...new Set(rows.map(x => x[0]))], fams = new Map(), pairs = new Map();
  for (const x of rows) {
    if (fresh.has(`${x[0]}|${x[1]}`)) continue;
    const b = brandOf(x[0], makers), f = family(x[1], b), w = words(x[1]);
    if (f) (fams.get(b) || fams.set(b, new Set()).get(b)).add(f);
    if (/^[A-Z]+$/.test(w[0] || "") && /^[A-Z]{3,}$/.test(w[1] || "")) (pairs.get(b) || pairs.set(b, new Set()).get(b)).add(w[0] + w[1]);   // "RANGE ROVER", to catch "RANGROVER"
  }
  return {makers, fams, pairs};
}
// why a name is not a launch, or "" when it may be one
export function knownAs(maker, model, c) {
  const b = brandOf(maker, c.makers), f = family(model, b); if (!f) return "an engine or a code, not a model name";
  for (const x of [b, SISTER[b]].filter(Boolean)) {
    const hit = [...(c.fams.get(x) || [])].find(k => near(k, f)) || (f.length > 6 ? [...(c.pairs.get(x) || [])].find(k => near(k, f)) : "");
    if (hit) return `another name of a model already on sale (${x} ${hit})`;
  }
  return "";
}
const kind1 = (r, k) => (r.signals || []).find(s => s.kind === k);
// rows added before this rule: the ones that are no launch become "known", and two rows of one family become one (the first stays)
export function tidy(cal, models, now = new Date()) {
  const open = cal.launches.filter(r => r.status === "signal" && !r.source_url && kind1(r, "ministry"));
  // every name that came as a signal stays out of the comparison, whatever its row became: else a second name of a new car would make the car itself "known"
  const fresh = new Set(cal.launches.filter(r => kind1(r, "ministry")).flatMap(r => [r.model, ...(kind1(r, "ministry").names || [])].map(n => `${r.maker}|${n}`))), c = catalogue(models, fresh), first = new Map(), out = [];
  const key = r => { const b = brandOf(r.maker, c.makers); return `${b}|${family(r.model, b)}`; };
  for (const r of cal.launches) if (!open.includes(r) && r.status !== "known") first.set(key(r), r);
  for (const r of open) {
    const why = knownAs(r.maker, r.model, c) || (first.has(key(r)) ? `the same model as ${first.get(key(r)).slug}` : "");
    if (why) { r.status = "known"; r.reason = why; r.updated = now.toISOString(); out.push(r.slug); } else first.set(key(r), r);
  }
  return out;
}

// ---- (a) new maker + model names in the ministry's catalogue (models.json rows: [maker, model, first year, last year, ...])
export function ministry(cal, seen, models, now = new Date()) {
  const y = now.getUTCFullYear(), recent = (models.rows || []).filter(x => +x[2] >= y - 1).map(x => `${x[0]}|${x[1]}`);
  const base = new Set(seen.pairs || []), added = [], renamed = [];
  if (!seen.pairs) return {seen: {updated: models.updated || "", pairs: [...new Set(recent)].sort()}, added, renamed, seeded: true};
  const fresh = [...new Set(recent)].filter(k => !base.has(k)), groups = new Map(), c = catalogue(models, new Set(fresh));
  for (const k of fresh) {
    const [mk, md] = k.split("|"); if (knownAs(mk, md, c)) { renamed.push(k); continue; }
    const b = brandOf(mk, c.makers), g = `${b}|${family(md, b)}`; (groups.get(g) || groups.set(g, []).get(g)).push([mk, md]);
  }
  for (const [g, list] of groups) {
    const [maker, model] = list.sort((a, b) => a[1].length - b[1].length)[0], names = [...new Set(list.map(x => x[1]))];
    const sig = {kind: "ministry", at: now.toISOString(), ref: `models.json ${models.updated || ""}`.trim(), names: names.slice(0, 8)};
    const r = find(cal, maker, model) || cal.launches.find(x => x.status !== "known" && `${brandOf(x.maker, c.makers)}|${family(x.model, brandOf(x.maker, c.makers))}` === g);
    if (r) { if (!r.signals.some(s => s.kind === "ministry")) { r.signals.push(sig); r.updated = now.toISOString(); } continue; }
    cal.launches.push(row({maker, model, signal: sig, now})); added.push(`${maker}|${model}`);
  }
  return {seen: {updated: models.updated || seen.updated || "", pairs: [...new Set([...base, ...recent])].sort()}, added, renamed, seeded: false};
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
// does a text or an address name the model: the whole name ("cx-6e"), or its family standing on its own ("omoda-4" for OMODA 4 SHS, "q9" for
// Q9 TDI QUATTRO, but not "cx-60" for CX-6e and not the "4" of RENAULT 4 alone)
export function names(model, brand = "") {
  const alone = w => new RegExp(`(^|[^a-z0-9])${w.join("[-_\\s]*")}([^a-z0-9]|$)`, "i"), key = norm(model), w = words(family(model, brand)), f = w.join("");
  const res = [alone(words(model)), ...(/[A-Z]/.test(f) && (/\d/.test(f) || f.length > 3) ? [alone(w)] : [])];
  return s => key.length > 4 && norm(s).includes(key) || res.some(re => re.test(s));   // a short name ("B30") only on its own: "b300" is another car
}
const pathOf = u => { const p = new URL(u).pathname; try { return decodeURIComponent(p); } catch { return p; } };
export function pickOfficial(urls, model, brand = "") {
  if (norm(model).length < 2) return null;
  const is = names(model, brand), hits = urls.filter(u => !u.index && is(pathOf(u.loc)));
  const press = hits.filter(u => PRESS_PATH.test(new URL(u.loc).pathname)).sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)));
  if (press.length) return {...press[0], kind: "release"};
  const pages = hits.sort((a, b) => a.loc.length - b.loc.length);
  return pages.length ? {...pages[0], kind: "model_page"} : null;
}
// the official sites of a row's maker: launches.json official_domains, by the ministry's spelling or by the brand ("קיה" serves "קיה ד." too)
export function domainsOf(cal, r) {
  const o = cal.official_domains || {}, own = o[r.maker] || Object.entries(o).filter(([k]) => String(r.maker || "").startsWith(k + " ") || brandLabel(k) === brandLabel(r.maker)).flatMap(([, v]) => v);
  return [...new Set([...own, ...(r.official_domains || [])])];
}
export async function findOfficial(cal, r, fetcher, now = new Date()) {
  const doms = domainsOf(cal, r);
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
  const pick = pickOfficial(urls.filter(u => { try { return ok.has(new URL(u.loc).hostname.replace(/^www\./, "")); } catch { return false; } }), r.model, brandLabel(r.maker));
  if (!pick) return {found: null, why: `no page naming ${r.model} in the sitemaps of ${tried.map(t => new URL(t).hostname).join(", ")}`};
  let text = ""; try { text = String(await fetcher(pick.loc)).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "); } catch {}
  if (!names(r.model, brandLabel(r.maker))(text)) return {found: null, why: `${pick.loc} does not name ${r.model} in its text`};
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
    // found late, or without a date: no longer a launch of today, and with a source nobody would look at the row again, so a person decides
    else { r.status = "held"; r.reason = `official ${found.kind === "release" ? "release" : "model page"} found, but no launch date: ${found.url}. The SEO thread decides whether to write about it.`; return r; }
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
  const models = JSON.parse(fs.readFileSync("models.json", "utf8")), off = tidy(cal, models, now);
  if (off.length) console.log(`tidy: ${off.length} row(s) are not launches: ${off.join(", ")}`);
  const m = ministry(cal, seen, models, now);
  if (m.renamed.length) console.log(`ministry: ${m.renamed.length} new name(s) of models already on sale, no signal: ${m.renamed.join(", ")}`);
  console.log(m.seeded ? `ministry: baseline seeded with ${m.seen.pairs.length} names, no signal on the first run` : `ministry: ${m.added.length} new signal(s)${m.added.length ? ": " + m.added.join(", ") : ""}`);
  if (JSON.stringify(m.seen) !== JSON.stringify(seen)) fs.writeFileSync(SEEN, JSON.stringify({_about: "Baseline of launch-detect.mjs: maker|model names of the ministry's catalogue (models.json) with a first model year of this year or last year, already seen. A name not in it is a new launch signal.", ...m.seen}, null, 1) + "\n");
  const items = [];
  for (const f of cal.feeds) {
    try { for (const it of rssItems(await fetchText(f.url)).slice(0, 60)) items.push({feed: f.name || new URL(f.url).host, ...it}); }
    catch (e) { console.log(`feed ${f.name || f.url}: skipped (${String(e.message || e).slice(0, 60)})`); }
  }
  if (cal.feeds.length) { const h = headlines(cal, items, await makerNames(cal), now); console.log(`headlines: ${items.length} titles read, ${h.length} new signal(s)${h.length ? ": " + h.join(", ") : ""}`); }
  // (d) the official source for rows that have none: at most 5 rows a run, the ones that waited longest first (until 24.12.2026 the same five
  // were tried every day); a row is looked up again after 20 hours, and an address read for one row is not read again for the next
  const pages = new Map(), read = u => { if (!pages.has(u)) pages.set(u, fetchText(u, 20000)); return pages.get(u); };
  const look = cal.launches.filter(r => !r.source_url && ["signal", "held"].includes(r.status) && !(process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" && r.official_tried && now - Date.parse(r.official_tried) < 20 * 36e5))
    .sort((a, b) => String(a.official_tried || "").localeCompare(String(b.official_tried || "")) || String(b.first_seen).localeCompare(String(a.first_seen))).slice(0, 5);
  for (const r of look) {
    const {found, why} = await findOfficial(cal, r, read, now).catch(e => ({found: null, why: String(e.message || e).slice(0, 80)}));
    r.official_tried = now.toISOString();
    if (found) { applyOfficial(r, found, now); console.log(`official: ${r.slug}: ${found.kind} ${found.url}`); }
    else { console.log(`official: ${r.slug}: not found (${why})`); if (r.status === "signal") r.reason = why; }
  }
  for (const r of cal.launches) plan(r, now);
  const count = Object.fromEntries(STATUSES.map(s => [s, cal.launches.filter(r => r.status === s).length]));
  console.log(`calendar: ${Object.entries(count).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(", ")}`);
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
  { const mk = ["קיה", "קיה ד.", "מרצדס בנץ", "ב מ וו", "לנדרובר", "לנדרובר סלובקי", "מזדה", "סיאט"];
    ok(brandOf("קיה ד.", mk) === brandOf("קיה", mk) && brandOf("לנדרובר סלובקי", mk) === brandOf("לנדרובר", mk) && brandOf("ב מ וו", mk) === "BMW", "brand: the country the register cut is dropped, and the app's display name is used");
    const mb = brandOf("מרצדס בנץ", mk), bm = brandOf("ב מ וו", mk);
    ok(family("GLC53 4M COUPE", mb) === "GLC" && family("GLECOUPE AMG53E", mb) === "GLE" && family("AMGCLE534MATIC", mb) === "CLE" && family("580E 4MATIC", mb) === "" && family("X5 XDRIVE40", bm) === "X 5" && family("BMW X5", bm) === "X 5" && family("740XDRIVE", bm) === "",
      "family: maker, body, trim and engine words are dropped");
    ok(family("MAZDA CX-6E", "מאזדה") === "CX 6" && family("CX-60", "מאזדה") === "CX 60" && family("LEPAS L4", "צ׳רי") === "L 4" && family("RENAULT 4", "רנו") === "4" && family("YC", "טויוטה") === "" && family("ID.7", "פולקסווגן") === "ID 7", "family: the number stays where it is the model");
    ok(near("SIEENA", "SIENNA") && near("GEL", "GLE") && near("ESCALASE", "ESCALADE") && !near("X 3", "X 5") && !near("ATTO", "AUTO"), "near: one slip of the hand, never a number");
    const models = {updated: "2026-12-24", rows: [["מרצדס בנץ", "GLC 300", 2016, 2025], ["לנדרובר", "RANGE ROVER SPORT", 2013, 2025], ["סיאט", "LEON", 2006, 2024], ["קיה", "EV6", 2021, 2026], ["מרצדס בנץ אוסט", "GLC 53 4MATIC", 2026, 2026],
      ["לנדרובר סלובקי", "RANGROVER SPORT", 2026, 2026], ["קופרה", "LEON 2.0 VZ", 2026, 2026], ["קיה", "PV5", 2026, 2026], ["קיה ד.", "PV5 CARGO", 2026, 2026], ["קיה", "EV6 GT", 2026, 2026]]};
    const cal = {launches: []}, r = ministry(cal, {pairs: []}, models, now);
    ok(cal.launches.length === 1 && cal.launches[0].model === "PV5" && cal.launches[0].signals[0].names.length === 2 && r.renamed.length === 4, "ministry: only the family that is new to the brand is a signal, once for all its names");
    const old = {launches: ["GLC 53 4MATIC|מרצדס בנץ אוסט", "PV5|קיה", "PV5 CARGO|קיה ד."].map(x => row({maker: x.split("|")[1], model: x.split("|")[0], now, signal: {kind: "ministry", at: now.toISOString(), names: [x.split("|")[0]]}}))};
    const t = tidy(old, models, now); ok(t.length === 2 && old.launches.map(x => x.status).join() === "known,signal,known" && /GLC/.test(old.launches[0].reason) && /same model as/.test(old.launches[2].reason) && tidy(old, models, now).length === 0,
      "tidy: rows of a known family and second rows of one model are set aside, once"); }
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
    const u = (...a) => a.map(x => ({loc: "https://x.co.il" + x, lastmod: "", index: false}));
    ok(pickOfficial(u("/models/omoda-9", "/models/omoda-4/"), "OMODA 4 SHS").loc.endsWith("omoda-4/") && pickOfficial(u("/b300", "/cars/b30"), "B30").loc.endsWith("/b30") && pickOfficial(u("/q9"), "Q9 TDI QUATTRO") && !pickOfficial(u("/model/4", "/renault-5"), "RENAULT 4") && !pickOfficial(u("/cx-60"), "CX-6e"),
      "pick: the model's family is enough when it stands on its own, a longer number or a bare digit is not");
    ok(pickOfficial(sitemapUrls(`<urlset><url><loc>https://x.co.il/news/cx-6e-launch</loc><lastmod>2026-11-28</lastmod></url><url><loc>https://x.co.il/model/cx-6e</loc></url></urlset>`), "CX-6e").kind === "release",
      "pick: a press page first");
    const cal = {official_domains: {"מזדה": ["mazda.co.il"]}, launches: []};
    const sig = row({maker: "מזדה", model: "CX-6e", now, signal: {kind: "ministry", at: now.toISOString()}}); cal.launches.push(sig);
    const f = await findOfficial(cal, sig, fetcher, now); ok(f.found && f.found.kind === "model_page" && f.found.url.endsWith("mazda-cx-6e"), "find: through the sitemap index, text checked");
    applyOfficial(sig, f.found, now); ok(sig.source_url.endsWith("mazda-cx-6e") && sig.expected === ilDay(now) && sig.status === "planned" && sig.unplanned, "a ministry-listed model with its official page: planned for today, unplanned");
    const late = row({maker: "מזדה", model: "CX-6e", now: new Date("2026-11-01T08:00:00Z"), signal: {kind: "ministry", at: "2026-11-01T08:00:00.000Z"}}); applyOfficial(late, f.found, now); ok(late.status === "held" && !late.expected && /no launch date/.test(late.reason), "a page found weeks after the car appeared: held for a person, not left as a signal");
    ok(domainsOf({official_domains: {"קיה": ["kia-israel.co.il"]}}, {maker: "קיה ד."}).join() === "kia-israel.co.il" && domainsOf({official_domains: {"קיה": ["x"]}}, {maker: "רנו"}).length === 0, "domains: one entry serves every spelling of the brand");
    const held = row({maker: "מזדה", model: "CX-6e", status: "held", now}); applyOfficial(held, f.found, now); ok(held.status === "held" && held.source_url && /hand check/.test(held.reason), "a held row gets the source and stays held");
    const none = await findOfficial({official_domains: {}}, row({maker: "קיה", model: "EV2", now}), fetcher, now); ok(!none.found && /no official domain/.test(none.why), "no official domain: not found, and says why");
    const homeOnly = {"https://www.mazda.co.il/": '<a href="/model/1004/mazda-cx-6e">CX-6e</a><a href="https://other.example/cx-6e">x</a>', "https://www.mazda.co.il/model/1004/mazda-cx-6e": pages["https://www.mazda.co.il/model/1004/mazda-cx-6e"]};
    const h = await findOfficial(cal, row({maker: "מזדה", model: "CX-6e", now}), async u => { if (u in homeOnly) return homeOnly[u]; throw new Error("404"); }, now);
    ok(h.found && h.found.url === "https://www.mazda.co.il/model/1004/mazda-cx-6e", "find: from the home page's links when the sitemap has no such page, and only on an official domain");
    const wrong = await findOfficial(cal, row({maker: "מזדה", model: "CX-6e", now}), async u => u.endsWith("cx-6e") ? "<p>שגיאה</p>" : fetcher(u), now); ok(!wrong.found, "a page whose text does not name the model is not taken"); }
  console.log(bad ? `${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
} else if (process.argv[1] && process.argv[1].endsWith("launch-detect.mjs")) process.exit(await main(process.argv.slice(2)));
