// Class-action settlements (הסדרי פשרה): the checks behind settlements.json, the list the app reads from the site (and from its bundled copy).
// The list is kept current without app releases: this script checks every change, a weekly run collects news, and Claude's weekly review
// (a scheduled task) reads the run's inbox, verifies each candidate against the importer or the court, and edits settlements.json.
//   node settlements.mjs check [file]    1. the file itself: every entry well formed and compiled by the app's own stlCompile (index.html); exit 1 if not
//                                        2. coverage against the model catalogue (models.json): a rule that matches no model, a rule that now also takes
//                                           a longer model code (CX5 in CX50), model names a rule took on since the last weekly run, entries past `until`
//   node settlements.mjs watch           the weekly run: check, then the free news sources, into out/state.json (inbox + what was seen) and out/inbox.md;
//                                        PREV_STATE = last week's state.json, NEXT_FILE = settlements.json on next (its `checked` date counts too)
//   node settlements.mjs tell <old> <new>   one Telegram line (alert router, day) naming what a push to main added, changed or removed
//   node settlements.mjs selftest        offline
// Entry fields (index.html stlCompile has the matching): id, mk, md, not, y, m [{md, not, y}], color, fuel, nofuel, txt, cc, ccAny, age (the
// benefit lasts this many years from delivery or from going on the road: the app counts the months from the car's month on the road), made (the
// maker's name with its country as the register writes it, e.g. קיה סלובקיה), nocat (a model the private-car catalogue does not hold, e.g. a pickup:
// no coverage warning), t, b, cond, st (ok | wait = waits for court approval), until, est (until is our own estimate: no source states a last date,
// or it runs from a letter or from each car's age; the card then never shows it as a date, and the weekly review checks the entry before it ends),
// by {d, t} (a part of the deal that closes before `until`, e.g. the refund of what was already paid: its last day by our own count, and the words
// that stand before "עד <the day>"; the card shows it for the 60 days before d, installed apps leave it out),
// url, low (from the press only: the card adds "ההתאמה לרכב הזה פחות ודאית", so cond does not say it). t is the suit's claim, never a finding against the importer: it starts "בטענה ל..." or "בטענה ש..."
// (CLAIM below; the 22.11 deep audit, A1), and ", ללא הודאה" is added only where the court decision says so. The file's `checked` is the date of the last weekly review, even one that changed nothing.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {msg} from "./tg-text.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = process.env.OUT || "out";
const num = x => { const n = parseFloat(x); return isNaN(n) ? 0 : n; };
export const normS = t => String(t || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
const DATE = /^\d{4}-\d\d-\d\d$/;
const realDate = s => { const d = DATE.test(s || "") ? new Date(s + "T00:00:00Z") : NaN; return !isNaN(d) && d.toISOString().slice(0, 10) === s; };   // a month 13 is no date, and no crash
const today = () => process.env.TODAY || new Date().toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);

export function appCompile(html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")){
  const m = html.match(/\/\* stl-compile \*\/([\s\S]*?)\/\* \/stl-compile \*\//);
  if (!m) throw new Error("index.html has no stl-compile block");
  return new Function("num", m[1] + "\nreturn stlCompile;")(num);
}

// ---- 1. the file ----
const KEYS = new Set(["id", "mk", "md", "not", "y", "m", "color", "fuel", "nofuel", "txt", "cc", "ccAny", "age", "made", "nocat", "t", "b", "cond", "st", "until", "est", "by", "url", "low"]);
const PAT = ["mk", "md", "not", "color", "fuel", "nofuel", "txt", "made"];
const yOk = y => Array.isArray(y) && y.length === 2 && y.every(Number.isInteger) && y[0] >= 1990 && y[0] <= y[1] && y[1] <= 2040;
// mk and md are tested on normS names (capitals, digits and Hebrew letters only): a lower-case letter, a space or a dash outside the pattern syntax never matches
const deadChars = p => /[a-z \-]/.test(String(p).replace(/\\[a-zA-Z]|\(\?<?[=!]|\[[^\]]*\]/g, ""));
// a title words the suit's claim ("בטענה לקילוף צבע", "בטענה שהריפוד הוצג כעור מלא"): the app, the car's alert and the site show it as the deal's name
export const CLAIM = /^בטענה (ל|ש|כי )/;
export function validate(j, stlCompile){
  const bad = [], add = (id, why) => bad.push(`${id}: ${why}`);
  if (!j || typeof j !== "object") return ["the file is not a JSON object"];
  if (!realDate(j.updated)) add("file", "updated is not a YYYY-MM-DD date");
  if (j.checked !== undefined && !realDate(j.checked)) add("file", "checked is not a YYYY-MM-DD date");
  if (!Array.isArray(j.items) || !j.items.length) return [...bad, "file: items is empty"];
  const ids = new Set();
  for (const [i, e] of j.items.entries()) {
    const id = e && typeof e.id === "string" ? e.id : `#${i}`;
    if (!e || typeof e !== "object") { add(id, "not an object"); continue; }
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id || "")) add(id, "id must be lower-case words joined by -");
    if (ids.has(e.id)) add(id, "id used twice"); ids.add(e.id);
    for (const k of Object.keys(e)) if (!KEYS.has(k)) add(id, `unknown field ${k}`);
    for (const k of PAT) if (e[k] !== undefined) {
      if (typeof e[k] !== "string" || !e[k]) { add(id, `${k} must be a non-empty pattern`); continue; }
      try { new RegExp(e[k]); } catch (x) { add(id, `${k} is not a valid pattern (${x.message})`); continue; }
      if ((k === "mk" || k === "md" || k === "not") && deadChars(e[k])) add(id, `${k} has a lower-case letter, space or dash, which normalised names never have`);
    }
    // the page builds these patterns on the phone: before iOS 16.4 Safari has no (?<= and (?<!, and the entry would be left out there (24.12.2026)
    if (/\(\?<[=!]/.test([e.mk, e.md, e.not, e.color, e.fuel, e.nofuel, e.txt, e.made, ...(Array.isArray(e.m) ? e.m.flatMap(a => [a && a.md, a && a.not]) : [])].join(" "))) add(id, "a pattern looks behind, (?<= or (?<!, which older iPhones cannot read: write (?:^|[^X]) before it");
    if (!e.mk) add(id, "mk (maker) is missing");
    if (e.y !== undefined && !yOk(e.y)) add(id, "y must be [from, to] years");
    if (e.m !== undefined) {
      if (!Array.isArray(e.m) || !e.m.length) add(id, "m must be a non-empty list");
      else e.m.forEach((a, k) => {
        if (!a || typeof a !== "object" || (!a.md && !a.not)) return add(id, `m[${k}] needs md or not`);
        for (const f of Object.keys(a)) if (!["md", "not", "y"].includes(f)) add(id, `m[${k}] unknown field ${f}`);
        for (const f of ["md", "not"]) if (a[f] !== undefined) { try { new RegExp(a[f]); if (deadChars(a[f])) add(id, `m[${k}].${f} has a lower-case letter, space or dash`); } catch (x) { add(id, `m[${k}].${f} is not a valid pattern`); } }
        if (a.y !== undefined && !yOk(a.y)) add(id, `m[${k}].y must be [from, to] years`);
      });
    }
    if (e.cc !== undefined && !(Array.isArray(e.cc) && e.cc.length === 2 && e.cc.every(x => typeof x === "number" && x >= 0) && e.cc[0] <= e.cc[1])) add(id, "cc must be [min, max] engine sizes");
    if (e.age !== undefined && !(Number.isInteger(e.age) && e.age >= 1 && e.age <= 40)) add(id, "age must be whole years, 1 to 40");
    for (const k of ["ccAny", "low", "nocat", "est"]) if (e[k] !== undefined && typeof e[k] !== "boolean") add(id, `${k} must be true or false`);
    for (const k of ["t", "b", "cond"]) {
      if (typeof e[k] !== "string" || e[k].trim().length < 3) add(id, `${k} (text) is missing`);
      else if (/[<>]/.test(e[k])) add(id, `${k} has < or >`);
      else if (/זכא/.test(e[k])) add(id, `${k} says זכאי or זכאות: the app says ייתכן`);
    }
    if (typeof e.t === "string" && e.t.length > 90) add(id, "t is longer than 90 characters");
    if (typeof e.t === "string" && e.t.trim().length >= 3 && !CLAIM.test(e.t)) add(id, "t must word the suit's claim, starting בטענה ל... or בטענה ש...");
    if (e.low && /פחות ודאית/.test(e.cond || "")) add(id, "cond says the match is less certain, which low already adds");
    if (!["ok", "wait"].includes(e.st)) add(id, "st must be ok or wait");
    if (!realDate(e.until)) add(id, "until is not a YYYY-MM-DD date");
    if (e.by !== undefined) {
      if (!e.by || typeof e.by !== "object" || !["d,t", "d,t,to"].includes(Object.keys(e.by).sort().join())) add(id, "by must hold d and t, and nothing else but to");
      else {
        if (!realDate(e.by.d) || !(e.by.d < e.until)) add(id, "by.d must be a YYYY-MM-DD date before until");
        if (e.by.to !== undefined && (!realDate(e.by.to) || !(e.by.d < e.by.to && e.by.to < e.until))) add(id, "by.to must be a YYYY-MM-DD date between by.d and until");
        if (typeof e.by.t !== "string" || e.by.t.trim().length < 3 || /[<>]|זכא|[.,:;]\s*$/.test(e.by.t)) add(id, "by.t must be words that go on with \"עד <the day>\": no full stop at the end, no < or >, no זכאי");
      }
      if (e.st !== "ok") add(id, "by is for an approved deal only");
    }
    if (typeof e.url !== "string" || !/^https:\/\/[^\s"<>]+$/.test(e.url)) add(id, "url must be an https link");
    if (stlCompile && !stlCompile(e)) add(id, "the app's stlCompile rejects it");
  }
  return bad;
}

// ---- 2. coverage against the catalogue (models.json rows: [maker, model, from year, to year, ...]) ----
const tokens = p => String(p || "").replace(/\(\?:\^\|\[\^[^\]]*\]\)/g, "").split("|").map(t => t.replace(/\(\?<?[=!][^)]*\)|\\[a-zA-Z]|[\^$()[\]?*+.]/g, "")).filter(t => t.length >= 2);
export function coverage(items, rows, stlCompile, prevSnap = {}, on = today()){
  const r = {none: [], longer: [], fresh: {}, retire: [], soon: [], snap: {}, gaps: [], wide: [], timed: []};
  for (const e of items) {
    if (e.until < on) { r.retire.push(e.id); continue; }
    // a benefit counted from the car's own delivery with no `age` is shown to every car of its years until `until`, long after its time (24.12.2026:
    // three entries, about 130,000 cars). A deal that still waits for the court, or whose refund is open to older cars too, is on KNOWN_TIMED
    if (!e.age && e.st === "ok" && PER_CAR.test(`${e.b} ${e.cond}`) && !KNOWN_TIMED.has(e.id)) r.timed.push(e.id);
    if (days(on, e.until) <= 14) r.soon.push(e.id);
    if (e.nocat) continue;
    const s = stlCompile(e); if (!s) continue;
    const alts = e.m && e.m.length ? e.m : [{}], over = (y, a, b) => !y || a <= y[1] && b >= y[0], aged = e.age ? [+on.slice(0, 4) - e.age, 2100] : null;
    const names = new Set();
    for (const [mk0, md0, y0, y1] of rows) {
      const mk = normS(mk0), md = normS(md0);
      if (!s.mk.test(mk) || s.md && !s.md.test(md) || e.not && new RegExp(e.not).test(md) || !over(e.y, y0, y1) || !over(aged, y0, y1)) continue;   // made is not tested: the catalogue's maker names drop the country
      if (!alts.some(a => (!a.md || new RegExp(a.md).test(md)) && (!a.not || !new RegExp(a.not).test(md)) && over(a.y, y0, y1))) continue;
      names.add(md0);
    }
    const list = [...names].sort();
    r.snap[e.id] = list;
    // year gaps: a model alternative and production year the rule covers but no catalogue name of that maker reaches (6.12.2026: hy-paint
    // asked for ACCENT 2011-2018 while the register names those cars I25; the years with no name are where a register name is missing)
    const yr = (a, b) => [Math.max(a[0], b ? b[0] : 0), Math.min(a[1], b ? b[1] : 9999)];
    for (const a of alts) {
      const span = yr(a.y || e.y || [0, -1], a.y && e.y ? e.y : aged || null), hole = [];
      if (!(span[1] >= span[0]) || span[1] - span[0] > 40) continue;
      for (let y = span[0]; y <= span[1]; y++) {
        if (aged && y < aged[0]) continue;
        const hit = rows.some(([mk0, md0, y0, y1]) => { const mk = normS(mk0), md = normS(md0);
          return y >= y0 && y <= y1 && s.mk.test(mk) && (!s.md || s.md.test(md)) && (!e.not || !new RegExp(e.not).test(md)) && (!a.md || new RegExp(a.md).test(md)) && (!a.not || !new RegExp(a.not).test(md)); });
        if (!hit) hole.push(y);
      }
      const g = `${e.id}${a.md ? " " + a.md : ""}: no catalogue name for ${hole.length > 2 ? hole[0] + "-" + hole[hole.length - 1] + ` (${hole.length} years)` : hole.join(", ")}`;
      if (hole.length && !KNOWN_GAPS.has(g)) r.gaps.push(g);
    }
    // a rule with no model pattern takes every model of the maker in its years: say how many, so a too-wide entry is seen
    if (!e.md && !(e.m || []).some(a => a.md) && list.length > 40 && !KNOWN_WIDE.has(e.id)) r.wide.push(`${e.id}: no model pattern, takes ${list.length} catalogue model names`);
    if (!list.length) { r.none.push(e.id); continue; }
    const toks = [...tokens(e.md), ...alts.flatMap(a => tokens(a.md))];
    // a code that ends in a digit and is followed by another digit of the same word: CX5 in CX-50, מאזדה3 in "מאזדה 323" (not X5 in "X5 3.0D")
    for (const n of list) {
      let t = "", w = []; String(n).toUpperCase().split(/\s+/).forEach((word, i) => { const c = normS(word); t += c; w.push(...Array(c.length).fill(i)); });
      if (toks.some(tk => { const at = t.indexOf(tk), end = at + tk.length; return at >= 0 && /\d$/.test(tk) && /\d/.test(t[end] || "") && w[end] === w[end - 1]; })) r.longer.push(`${e.id}: ${n}`);
    }
    if (prevSnap[e.id]) { const was = new Set(prevSnap[e.id]), add = list.filter(n => !was.has(n)); if (add.length) r.fresh[e.id] = add; }
  }
  return r;
}

// year gaps checked by hand and found to be real absences in the register, not a missing name (15.12.2026, catalog-data meta.json): no Q5
// before 2009, no Levorg after 2018, no 135I after 2010, no Baleno after 2020. A gap that grows (another year) is reported again.
export const KNOWN_GAPS = new Set(["aud-q5oil: no catalogue name for 2008", "sub-cvt2 LEVORG|לבורג: no catalogue name for 2019, 2020",
  "bmw-pump 135: no catalogue name for 2011", "suz-baleno: no catalogue name for 2021"]);

// entries the deal itself defines by a part, not by model (an engine family, the evaporator's maker, a gearbox on the importer's chassis list):
// checked by hand against the importer's notice on 15.12.2026, so their width is the deal's and not a missing model pattern
export const KNOWN_WIDE = new Set(["vag-pump", "vag-evap-goodwill", "vag-dq200"]);
// "6 שנים מהמסירה", "60 חודשים מהרישום", "עד 8 שנים או 175,000 ק״מ": the car's own age decides, not one date for all
export const PER_CAR = /\d+ (?:שנים|חודשים) (?:מהמסיר|מהעלי|מהייצור|מהרישום|מההוצאה|ממסיר|מעלי|מיום ה|ממועד ה(?:מסיר|עלי|ייצור|רישום|הוצאה))|עד (?:גיל )?\d+ שנים/;
// checked by hand (24.12.2026): kia-sport-dash counts from manufacture and its years (y) say it; mazda-mirror and bmw-pump also give a refund for an
// earlier repair, open to older cars; hy-paint names the car's age in 9.2021 for the share it pays. 27.12.2026, from the notices: honda-belt takes every
// car until 26.4.2027 and only then the younger ones; bmw-oilchain is a refund for a repair already paid; vag-flywheel waits for the court
export const KNOWN_TIMED = new Set(["kia-sport-dash", "mazda-mirror", "bmw-pump", "hy-paint", "honda-belt", "bmw-oilchain"]);

// the catalogue's own rows, one per register maker (with its country) and model name, with that name's years for that maker: models.json joins
// the makers and spans every year a name was ever seen (ACCENT 1996-2023), which hides a gap such as the I25 years
export const metaRows = meta => Object.values((meta && meta.makers) || {}).flatMap(mk => (mk.m || []).map((md, i) => [mk.n, md, ...(((mk.y || [])[i]) || [0, -1])]));
export async function catalogRows(){
  try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/catalog-data/meta.json", {signal: AbortSignal.timeout(15000)});
    const rows = r.ok ? metaRows(await r.json()) : []; return rows.length > 1000 ? rows : null; } catch { return null; }
}

// ---- 3. the news sources (free, answer from a GitHub runner: checked 19.10.2026) ----
const q = s => encodeURIComponent(s);
export const SOURCES = [
  {s: "TheCar", u: "https://www.thecar.co.il/feed/"},
  {s: "TheCar תקלות סדרתיות", u: "https://www.thecar.co.il/category/%d7%aa%d7%a7%d7%9c%d7%95%d7%aa-%d7%a1%d7%93%d7%a8%d7%aa%d7%99%d7%95%d7%aa/feed/"},
  {s: "Google News", u: `https://news.google.com/rss/search?q=${q('"הסדר פשרה" רכב')}&hl=he&gl=IL&ceid=IL:he`},
  {s: "Google News", u: `https://news.google.com/rss/search?q=${q("ייצוגית יבואן רכב")}&hl=he&gl=IL&ceid=IL:he`},
  {s: "Google News", u: `https://news.google.com/rss/search?q=${q('"הסכם פשרה" רכב')}&hl=he&gl=IL&ceid=IL:he`},
  {s: "ייצוגית", u: "https://www.yitzugit.co.il/wp-json/wp/v2/posts?per_page=100&_fields=date,link,title", json: true},
];
const SETTLE = /הסדר(?:י)? ?פשרה|הסכם(?:י)? ?פשרה|הסדר הסתלקות|ייצוגית|תובענה|פסק[ -]דין|יפצו|יפצה|פיצוי|החזר כספי|הארכת אחריות/;
// short names only as a word of their own (one prefix letter allowed): צ'רי is not in צפריר, קיה not in טורקיה
const CAR = new RegExp(["רכב", "יבואן", "מכונית", "מוסך", "ריקול", "מוטורס", "כלמוביל", "סמלת", "מכשירי תנועה", "לובינסקי", "קרסו", "יוניון", "צ['׳]?מפיון", "יפנאוטו",
  "טויוטה", "לקסוס", "יונדאי", "מאזדה", "מזדה", "סובארו", "סוזוקי", "הונדה", "ניסאן", "פיג['׳]?ו", "סיטרואן", "שברולט", "פורד", "ב\\.?מ\\.?וו", "מרצדס", "פולקסווגן",
  "סקודה", "אאודי", "קופרה", "וולוו", "מיצובישי", "טסלה", "אומודה", "דאצ['׳]?יה", "פיאט", "פורשה", "לנד רובר", "ג['׳]?יגואר", "\\bBMW\\b", "\\bBYD\\b", "\\bMG\\b",
  "(?<![א-ת])[בוהלמש]?(?:קיה|רנו|אופל|סיאט|צ['׳]רי|ג['׳]יפ|ג['׳]ילי)(?![א-ת])"].join("|"), "i");
const NOT_CAR = /ביטוח רכב|פוליס/;   // motor insurance settlements are not about the car
const ent = s => String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&#0?34;|&quot;/g, '"').replace(/&#8211;|&#8212;/g, "-").replace(/&#124;/g, "|").replace(/&#0?39;|&#8217;|&#8216;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/\s+/g, " ").trim();
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? ent(m[1]) : ""; };
export function parseFeed(src, text){
  if (src.json) {
    let a = []; try { a = JSON.parse(text); } catch { return []; }
    return (Array.isArray(a) ? a : []).map(p => ({s: src.s, t: ent(p.title && p.title.rendered || ""), u: p.link, p: String(p.date || "").slice(0, 10), x: ""}));
  }
  return [...text.matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const t = tag(it, "title"), pub = tag(it, "pubDate"), d = pub ? new Date(pub) : null, so = it.match(/<source url="[^"]*">([^<]+)<\/source>/);
    return {s: so ? `${src.s}: ${ent(so[1])}` : src.s, t: so ? t.replace(/\s+-\s+[^-]+$/, "") : t, u: tag(it, "link"), p: d && !isNaN(d) ? d.toISOString().slice(0, 10) : "", x: tag(it, "description").slice(0, 400)};
  });
}
export const relevant = it => { const s = `${it.t} ${it.x}`; return SETTLE.test(s) && CAR.test(s) && !NOT_CAR.test(it.t); };
const keyOf = it => normS(it.t).slice(0, 60);
async function fetchText(u){
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(u, {headers: {"user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36", "accept-language": "he-IL,he;q=0.9"}, signal: AbortSignal.timeout(30000)});
      if (r.ok) return await r.text();
    } catch {}
  }
  return null;
}

// ---- the weekly run ----
async function watch(){
  const stlCompile = appCompile(), on = today();
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, "settlements.json"), "utf8"));
  const prev = process.env.PREV_STATE && fs.existsSync(process.env.PREV_STATE) ? JSON.parse(fs.readFileSync(process.env.PREV_STATE, "utf8")) : {seen: {}, inbox: [], snap: {}, issues: {}};
  let nextChecked = "";
  try { if (process.env.NEXT_FILE && fs.existsSync(process.env.NEXT_FILE)) nextChecked = JSON.parse(fs.readFileSync(process.env.NEXT_FILE, "utf8")).checked || ""; } catch {}
  const checked = [j.checked || j.updated || "", nextChecked].sort().pop();
  const bad = validate(j, stlCompile);
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, "models.json"), "utf8")).rows;
  const cov = coverage(j.items, rows, stlCompile, prev.snap || {}, on);
  // the year-gap check needs each name's years per register maker: the catalogue's meta.json (when it does not answer, no gap issues this week)
  const cat = await catalogRows(), gaps = cat ? coverage(j.items, cat, stlCompile, {}, on).gaps : [];
  // news: new items only (seen by title, so the same story from two feeds counts once), kept 120 days; the inbox keeps 60 days
  // the very first run only takes the last 30 days into the inbox: older stories were covered by the research of 10.2026
  const seen = {...(prev.seen || {})}, fresh = [], down = [], first = !prev.ran;
  for (const [i, src] of SOURCES.entries()) {
    const text = await fetchText(src.u);
    if (text == null) { down.push(`${src.s} (${i + 1})`); continue; }
    for (const it of parseFeed(src, text)) {
      if (!it.t || !it.u || !relevant(it)) continue;
      const k = keyOf(it); if (seen[k]) continue;
      seen[k] = on; if (!(first && it.p && days(it.p, on) > 30)) fresh.push({...it, k, d: on});
    }
  }
  for (const [k, d] of Object.entries(seen)) if (days(d, on) > 120) delete seen[k];
  const inbox = [...(prev.inbox || []), ...fresh].filter(it => days(it.d, on) <= 60);
  // an issue is dated from the first run that saw it: the review fixes it within a week, so one older than 15 days means the review is not happening
  const issues = {}, now = [...bad.map(b => "invalid " + b), ...cov.none.map(id => "none " + id), ...cov.longer.map(x => "longer " + x), ...Object.entries(cov.fresh).map(([id, n]) => `fresh ${id}: ${n.join(", ")}`), ...cov.retire.map(id => "retire " + id), ...gaps.map(g => "gap " + g), ...down.map(s => "source down: " + s)];
  for (const i of now) issues[i] = (prev.issues || {})[i] || on;
  const open = inbox.filter(it => it.d > checked);
  const stuck = [...open.filter(it => days(it.d, on) > 15).map(it => "news " + it.t), ...Object.entries(issues).filter(([, d]) => days(d, on) > 15).map(([i]) => i)];
  // the snapshot moves on only once the review saw it (checked after the last run), so a name a rule took on stays listed until then
  const snap = checked >= (prev.ran || "") ? cov.snap : {...cov.snap, ...prev.snap};
  const state = {v: 1, ran: on, checked, seen, inbox, snap, issues};
  fs.mkdirSync(OUT, {recursive: true});
  fs.writeFileSync(`${OUT}/state.json`, JSON.stringify(state));
  const md = [`# הסדרי פשרה: ריצה שבועית ${on}`, "", `נבדק לאחרונה (checked): ${checked || "אף פעם"}. ${j.items.length} הסדרים בקובץ.`, "",
    "## כתבות חדשות לבדיקה (מאז הבדיקה האחרונה)", ...(open.length ? open.map(it => `- ${it.d} · ${it.s} · ${it.t} · ${it.u}`) : ["- אין"]), "",
    "## בעיות בקובץ ובהתאמות", ...(now.length ? now.map(i => `- ${i} (מאז ${issues[i]})`) : ["- אין"]), "",
    ...(cov.soon.length ? ["## מסתיימים בשבועיים הקרובים", ...cov.soon.map(id => "- " + id), ""] : []),
    ...(down.length ? ["## מקורות שלא ענו", ...down.map(s => "- " + s), ""] : [])];
  fs.writeFileSync(`${OUT}/inbox.md`, md.join("\n") + "\n");
  console.log(md.join("\n"));
  if (stuck.length) await tell1("day", `stl:stuck:${on}`, msg({kind: "today", area: "data", title: "פריטים בהסדרי הפשרה מחכים יותר משבועיים",
    text: `הבדיקה השבועית של הסדרי הפשרה לא טיפלה בהם:\n${stuck.slice(0, 6).map(x => "• " + esc(issueHe(x).slice(0, 140))).join("\n")}${stuck.length > 6 ? `\nועוד ${stuck.length - 6}.` : ""}`,
    what: "כלום. זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\", ועדכון יגיע כשזה מטופל."}), process.env.RUN_URL || "");
  return bad.length ? 1 : 0;
}

// ---- Telegram ----
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// an issue key of state.json ("none honda-oil", "news <title>") in words for the message; the keys themselves stay as they are (state is matched on them)
const ISSUE_HE = {news: "כתבה חדשה לבדיקה", invalid: "רשומה לא תקינה בקובץ", none: "כלל שלא מתאים לאף דגם", longer: "כלל שתופס גם קוד דגם ארוך יותר", fresh: "דגמים חדשים שנכנסו לכלל", retire: "הסדר שהסתיים וצריך להסיר", gap: "שנתונים שהכלל מכסה בלי אף שם דגם במאגר (אולי שם אחר במאגר)", "source down:": "מקור חדשות שלא ענה"};
export const issueHe = x => { const m = String(x).match(/^(source down:|\w+)\s+(.*)$/s); return m && ISSUE_HE[m[1]] ? `${ISSUE_HE[m[1]]}: ${m[2]}` : String(x); };
async function telegram(text, silent = false){
  const e = process.env;
  if (!e.TELEGRAM_BOT_TOKEN || !e.TELEGRAM_CHAT_ID) { console.log("no Telegram credentials"); return false; }
  try {
    const r = await fetch(`https://api.telegram.org/bot${e.TELEGRAM_BOT_TOKEN}/sendMessage`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({chat_id: e.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, ...(silent ? {disable_notification: true} : {})}), signal: AbortSignal.timeout(20000)});
    console.log("telegram " + r.status); return r.ok;
  } catch (x) { console.log("telegram failed " + x.message); return false; }
}
// HTML text (tg-text.mjs); quiet = an update for information only: the router's "summary" level, sent without a ring
async function tell1(level, key, text, link, quiet = false){
  if (!process.env.TELEGRAM_BOT_TOKEN) { console.log("no Telegram credentials:\n" + text); return; }
  let router = null; try { router = await import("./alert.mjs"); } catch {}
  if (router) await router.alert(level, key, text, link || "", {today: quiet ? "silent" : "loud", legacy: () => telegram(text, quiet)});
  else await telegram(text, quiet);
}
const maker = e => [...new Set(String(e.mk).split("|").map(t => t.replace(/\(\?<?[=!][^)]*\)|[\\^$()[\]?*+.]/g, "")).filter(t => /^[א-ת]{2,}$/.test(t)))].slice(0, 2).join(", ") || String(e.mk).split("|")[0];
export function describe(oldJ, newJ){
  const o = new Map((oldJ && oldJ.items || []).map(e => [e.id, e])), n = new Map((newJ.items || []).map(e => [e.id, e]));
  const line = e => `${e.t} (${maker(e)}${e.st === "wait" ? ", מחכה לאישור בית המשפט" : ""})`;
  const site = e => { try { return " · הקישור: " + esc(new URL(e.url).host.replace(/^www\./, "")); } catch { return ""; } };   // where the card's button leads
  const added = [...n.values()].filter(e => !o.has(e.id)), gone = [...o.values()].filter(e => !n.has(e.id));
  const changed = [...n.values()].filter(e => o.has(e.id) && JSON.stringify(o.get(e.id)) !== JSON.stringify(e));
  if (!added.length && !gone.length && !changed.length) return "";
  // entries whose title wording alone changed (29.11: every title reworded as the suit's claim) take one line, not one each, and those where
  // only a date did that nobody sees (our estimate, or a deal that waits for the court) take one too, and alone they are no news (24.12.2026)
  const same = (a, b, skip) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => skip.includes(k) || JSON.stringify(a[k]) === JSON.stringify(b[k]));
  const worded = changed.filter(e => same(o.get(e.id), e, ["t"])), dated = changed.filter(e => (e.est || e.st === "wait") && same(o.get(e.id), e, ["est", "until"])), folded = [...(worded.length > 1 ? worded : []), ...dated];
  if (!added.length && !gone.length && dated.length === changed.length) return "";
  return msg({kind: "done", area: "data", title: "הסדרי הפשרה עודכנו באפליקציה ובאתר", text: [
    ...added.map(e => "נוסף: " + esc(line(e)) + site(e)), ...changed.filter(e => !folded.includes(e)).map(e => "עודכן: " + esc(line(e)) + (o.get(e.id).st === "wait" && e.st === "ok" ? " · אושר בבית המשפט" : "") + (o.get(e.id).url !== e.url ? site(e) : "")),
    ...(worded.length > 1 ? [`עודכן נוסח הכותרת ב-${worded.length} הסדרים`] : []), ...(dated.length ? [`עודכן מועד משוער, שלא מוצג, ב${dated.length === 1 ? "הסדר אחד" : `-${dated.length} הסדרים`}`] : []), ...gone.map(e => "הוסר: " + esc(line(e))),
    `סך הכול ${n.size} הסדרים.`].join("\n"), what: ""});
}

// ---- selftest (offline) ----
function selftest(){
  let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL " + m); } };
  const stlCompile = appCompile();
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, "settlements.json"), "utf8"));
  ok(validate(j, stlCompile).length === 0, "settlements.json valid: " + validate(j, stlCompile).join("; "));
  const base = {id: "x-a", mk: "יונדאי", md: "I30", t: "בטענה לכותרת", b: "הטבה כלשהי", cond: "תנאים כלשהם", st: "ok", until: "2027-01-31", url: "https://a.example/"};
  const v = e => validate({updated: "2026-10-19", items: [{...base, ...e}]}, stlCompile);
  ok(v({}).length === 0, "a plain entry passes");
  ok(v({md: "i30"}).length === 1, "lower-case model pattern is caught");
  ok(v({md: "CX-5"}).length === 1, "dash in a model pattern is caught");
  ok(v({md: "CX5(?!0)"}).length === 0, "lookahead is fine");
  ok(v({mk: "(?<![א-ת])איון"}).length === 1 && v({m: [{md: "(?<=I)30"}]}).length === 1, "a lookbehind is caught: iPhones before iOS 16.4 cannot read it");
  ok(v({mk: "(?:^|[^א-ת])איון"}).length === 0 && tokens("(?:^|[^I])X1|Z4").join() === "X1,Z4", "its substitute is fine, and the coverage check reads the code after it");
  ok(v({md: "I30("}).length >= 1, "broken pattern is caught");
  ok(v({until: "2027-02-30"}).length === 1 && v({until: "2027-13-01"}).length === 1, "impossible date is caught");
  ok(v({y: [2019, 2010]}).length === 1, "reversed years are caught");
  ok(v({url: "http://a.example/"}).length === 1, "http link is caught");
  ok(v({t: "בטענה ל<b>x</b>"}).length === 1, "markup in text is caught");
  ok(v({t: "שיווק מטעה של רכב"}).length === 1 && v({t: "כותרת"}).length === 1 && v({t: "נטען כי הרכב מטעה"}).length === 1, "a title that is not worded as the suit's claim is caught");
  ok(v({t: "בטענה שהריפוד הוצג כעור מלא"}).length === 0 && v({t: "בטענה כי הטווח נמוך"}).length === 0 && v({t: "בטענה לקילוף צבע, ללא הודאה"}).length === 0, "בטענה ש / כי / ל pass, with or without ללא הודאה");
  ok(j.items.every(e => CLAIM.test(e.t)), "every title in the file words the suit's claim");
  ok(v({cond: "תקף 12 חודשים ממועד הזכאות."}).length === 1 && v({b: "בעלי הרכב זכאים להחלפה."}).length === 1 && v({t: "בטענה שבעלי הרכב זכאים להחזר"}).length === 1, "זכאי, זכאים and זכאות are caught in any text");
  ok(v({colour: "לבן"}).length === 1, "unknown field is caught");
  ok(v({st: "approved"}).length === 1, "unknown status is caught");
  ok(v({est: true}).length === 0 && v({est: "yes"}).length === 1, "est is true or false");
  const by = {d: "2027-01-04", t: "את ההחזר מבקשים"};
  ok(v({by}).length === 0 && v({by, est: true}).length === 0 && stlCompile({...base, by}).by === by, "by: a part of the deal that closes earlier passes, and the app's rule keeps it");
  ok(["2027-01-31", "2027-02-01", "2026-13-01", "4.1.2027", undefined].every(d => v({by: {...by, d}}).length === 1), "by.d is a real day before until");
  ok([null, "2027-01-04", [], {}, {d: by.d}, {...by, est: true}].every(x => v({by: x}).length === 1), "by holds d and t, and nothing else");
  ok(v({by: {...by, to: "2027-01-16"}}).length === 0 && [by.d, "2027-01-03", "2027-01-31", "2026-13-01", "16.1.2027"].every(to => v({by: {...by, to}}).length === 1), "by.to is a real day between by.d and until");
  ok(["את ההחזר מבקשים.", "את ההחזר מבקשים, ", "הזכאים מבקשים", "<b>את ההחזר</b>", " ", 5].every(t => v({by: {...by, t}}).length === 1), "by.t goes on with the day");
  ok(v({by, st: "wait"}).length === 1, "a deal that waits for the court has no such day");
  ok(j.items.every(e => !(e.est && e.st === "wait")) && j.items.filter(e => e.est).length > 0, "est marks approved deals only: one that waits for the court has no last date at all");
  ok(v({m: [{y: [2010, 2012]}]}).length === 1, "m alternative without md/not is caught");
  ok(validate({updated: "2026-10-19", items: [base, base]}, stlCompile).length === 1, "duplicate id is caught");
  ok(v({made: "סלובקיה"}).length === 0 && v({made: "סלובקיה("}).length >= 1, "made is a pattern");
  ok(v({low: true, cond: "תנאים. ההתאמה לרכב הזה פחות ודאית."}).length === 1, "cond repeating what low adds is caught");
  // the matching, as settlementsFor in index.html runs it on the page's car (the until date aside)
  const fit = (s, mk, car) => { const y = num(car.shnat_yitzur), x = {mk: normS(mk), md: normS([car.kinuy_mishari, car.degem_nm].join(" "))}; return !!s && s.mk.test(x.mk) && (!s.md || s.md.test(x.md)) && (!s.y || y >= s.y[0] && y <= s.y[1]) && (!s.ok || s.ok(car, y, x)); };
  const sk = stlCompile({...base, mk: "קיה", md: "SPORTAGE", made: "סלובקיה"}), sp = {kinuy_mishari: "SPORTAGE", shnat_yitzur: 2017};
  ok(fit(sk, "קיה", {...sp, tozeret_nm: "קיה סלובקיה"}) && !fit(sk, "קיה", {...sp, tozeret_nm: "קיה ד. קוריאה"}) && fit(sk, "קיה", sp), "made: the factory's country decides, a car without the maker's name passes");
  // the file's own entries on the register's spellings (each runs while its entry is in the file)
  const live = id => { const e = j.items.find(x => x.id === id); return e ? stlCompile(e) : null; }, has = (id, mk, car) => fit(live(id), mk, car);
  if (live("honda-oil") && live("honda-oil-typer")) {
    for (const [k, y] of [["CIVIC 5D", 2019], ["CIVIC", 2023], ["CIVIC TYPE R", 2022]]) {
      const tr = {kinuy_mishari: k, ramat_gimur: "TYPE R", sug_delek_nm: "בנזין", nefach_manoa: 1996, shnat_yitzur: y};
      ok(has("honda-oil-typer", "הונדה", tr) && !has("honda-oil", "הונדה", tr), `a Civic Type R (${k}, ${y}) takes its own entry only`);
    }
    const civic = {kinuy_mishari: "CIVIC", ramat_gimur: "SPORT", sug_delek_nm: "בנזין", shnat_yitzur: 2019};
    ok(has("honda-oil", "הונדה", civic) && !has("honda-oil-typer", "הונדה", civic), "a Civic 1.5 takes honda-oil only");
  }
  if (live("audi-etron")) ok(has("audi-etron", "אאודי", {kinuy_mishari: "ETRON", shnat_yitzur: 2020}) && !has("audi-etron", "אאודי", {kinuy_mishari: "E-TRON GT", shnat_yitzur: 2021}) && !has("audi-etron", "אאודי", {kinuy_mishari: "20I VALVETRONIC", shnat_yitzur: 2020}), "e-tron: not the GT, not a 20I VALVETRONIC engine name");
  if (live("mazda-screen")) { for (const k of ["MAZDA 3", "MAZDA3", "MAZDA3-SPORT", "MAZDA3 SPORT", "MAZDA 3 SPORT"]) ok(!has("mazda-screen", "מזדה", {kinuy_mishari: k, shnat_yitzur: 2022}), `mazda-screen reads "${k}" as a Mazda 3, which is no longer in it`);
    ok(has("mazda-screen", "מזדה", {kinuy_mishari: "CX-3", shnat_yitzur: 2022}) && !has("mazda-screen", "מזדה", {kinuy_mishari: "CX-3", shnat_yitzur: 2018}), "mazda-screen: a CX-3 of 2022, not one past its six years"); }
  if (live("kia-sport-dash")) ok(has("kia-sport-dash", "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: 2021}) && !has("kia-sport-dash", "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: 2016}), "kia-sport-dash: six years from manufacture, so 2021 only");
  // age: months from the month on the road, as the register writes it; without that month whole years from the model year
  const nowM = new Date().getFullYear() * 12 + new Date().getMonth(), ym = back => `${Math.floor((nowM - back) / 12)}-${(nowM - back) % 12 + 1}`, yr = back => Math.floor((nowM - back) / 12), aged6 = stlCompile({...base, mk: "קיה", md: "SPORTAGE", age: 6});
  const onRoad = (back, y = yr(back)) => fit(aged6, "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: y, moed_aliya_lakvish: ym(back)});
  ok(onRoad(72) && !onRoad(73) && onRoad(1) && !onRoad(100), "age 6: through the 72nd month on the road, not the 73rd");
  ok(onRoad(70, yr(70) - 1) && !onRoad(75, yr(75) + 1), "age counts from the road, whatever the model year (a car sold a year later, a model year named early)");
  ok(fit(aged6, "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: yr(0) - 6}) && !fit(aged6, "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: yr(0) - 7}), "no month on the road: whole years from the model year");
  ok(fit(aged6, "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: yr(0) - 1, moed_aliya_lakvish: "1901-1"}) && fit(aged6, "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: yr(0) - 1, moed_aliya_lakvish: `${yr(0) - 1}-0`}), "a month that cannot be the car's own is left aside");
  if (live("kia-sport-lamp")) ok(has("kia-sport-lamp", "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: 2017, tozeret_nm: "קיה סלובקיה"}) && !has("kia-sport-lamp", "קיה", {kinuy_mishari: "SPORTAGE", shnat_yitzur: 2017, tozeret_nm: "קיה ד. קוריאה"}), "kia-sport-lamp: a Sportage built in Slovakia only");
  if (live("sub-cvt")) ok(!has("sub-cvt", "סובארו", {kinuy_mishari: "FORESTER", shnat_yitzur: 2012}), "sub-cvt: a 2012 Subaru is past the 10 years");
  const rows = [["מאזדה יפן", "CX-5", 2017, 2026], ["מאזדה יפן", "CX-50", 2023, 2026], ["מאזדה יפן", "CX-30", 2020, 2026], ["יונדאי קוריאה", "I30", 2010, 2020], ["ב.מ.וו גרמניה", "X5 3.0D", 2008, 2012], ["מאזדה יפן", "מאזדה 323", 1995, 2003]];
  const c = coverage([{...base, id: "mz", mk: "מאזדה", md: "CX5"}, {...base, id: "mz2", mk: "מאזדה", md: "CX5(?!0)"}, {...base, id: "none", md: "I40"}, {...base, id: "old", until: "2020-01-01"}, {...base, id: "pick", mk: "שברולט", md: "SILVERADO", nocat: true}, {...base, id: "bmw", mk: "במוו|BMW", md: "X5"}, {...base, id: "m3", mk: "מאזדה", md: "מאזדה3", y: [1995, 2003]}, {...base, id: "m3a", mk: "מאזדה", md: "מאזדה3", age: 6}], rows, stlCompile, {mz2: ["CX-5"], "x-a": []}, "2026-10-19");
  ok(c.longer.join() === "mz: CX-50,m3: מאזדה 323", "CX5 taking CX-50 and מאזדה3 taking 323 are flagged, X5 3.0D is not: " + c.longer);
  ok(c.none.includes("m3a") && !c.snap.m3a.length, "age limits the years a rule covers");
  ok(c.none.join() === "none,m3a", "a rule with no model is flagged: " + c.none);
  ok(c.retire.join() === "old", "an ended entry is listed for removal");
  ok(!c.none.includes("pick"), "nocat is not flagged");
  ok(JSON.stringify(c.snap.mz2) === '["CX-5"]' && !c.fresh.mz2, "no fresh names when nothing changed");
  const c2 = coverage([{...base, id: "mz2", mk: "מאזדה", md: "CX5(?!0)"}], [...rows, ["מאזדה יפן", "CX-5 HYBRID", 2025, 2026]], stlCompile, {mz2: ["CX-5"]}, "2026-10-19");
  ok(c2.fresh.mz2 && c2.fresh.mz2.join() === "CX-5 HYBRID", "a model name a rule took on is listed");
  // year gaps on the catalogue's per-maker rows (meta.json): the 6.12.2026 hy-paint case, ACCENT asked for 2011-2018 while 2016-2018 are named I25
  const mr = metaRows({makers: {"1": {n: "יונדאי קוריאה", m: ["ACCENT", "I25", "I30"], y: [[2011, 2015], [2016, 2018], [2012, 2020]]}, "2": {n: "יונדאי טורקיה", m: ["I20"]}}});
  ok(JSON.stringify(mr[1]) === '["יונדאי קוריאה","I25",2016,2018]' && mr[3][2] === 0 && mr[3][3] === -1, "metaRows: one row per maker and name, with that name's years: " + JSON.stringify(mr));
  const hy = {...base, id: "hy", mk: "יונדאי", y: [2011, 2018]}, g1 = coverage([{...hy, md: "ACCENT"}], mr, stlCompile, {}, "2026-12-15").gaps, g2 = coverage([{...hy, md: "ACCENT|I25"}], mr, stlCompile, {}, "2026-12-15").gaps;
  ok(g1.join() === "hy: no catalogue name for 2016-2018 (3 years)" && !g2.length, "a year the rule covers with no register name is a gap, the I25 name closes it: " + g1);
  ok(coverage([{...hy, md: "ACCENT|I25|I30", m: [{md: "ACCENT|I25"}, {md: "I30", y: [2010, 2012]}]}], mr, stlCompile, {}, "2026-12-15").gaps.join() === "hy I30: no catalogue name for 2011", "gaps per model alternative, within its own years and the entry's");
  ok(!coverage([{...hy, md: "I30", y: [2012, 2020], age: 10}], mr, stlCompile, {}, "2026-12-15").gaps.length, "years age cuts off are not gaps");
  ok(KNOWN_GAPS.has("aud-q5oil: no catalogue name for 2008") && !coverage([{...base, id: "aud-q5oil", mk: "אאודי", md: "Q5", y: [2008, 2009]}], [["אאודי גרמניה", "Q5", 2009, 2017]], stlCompile, {}, "2026-12-15").gaps.length
    && coverage([{...base, id: "aud-q5oil", mk: "אאודי", md: "Q5", y: [2007, 2009]}], [["אאודי גרמניה", "Q5", 2009, 2017]], stlCompile, {}, "2026-12-15").gaps.length === 1, "a gap checked by hand is quiet, a longer one is reported again");
  const wide = Array.from({length: 41}, (_, i) => ["סובארו יפן", "M" + i, 2015, 2016]);
  ok(coverage([{...base, id: "sb", mk: "סובארו", md: undefined, y: [2015, 2016]}], wide, stlCompile, {}, "2026-12-15").wide.join() === "sb: no model pattern, takes 41 catalogue model names"
    && !coverage([{...base, id: "sb", mk: "סובארו", md: "M\\d+", y: [2015, 2016]}], wide, stlCompile, {}, "2026-12-15").wide.length, "a rule with no model pattern that takes over 40 names is listed");
  const tm = coverage([{...base, id: "t1", cond: "עד 6 שנים מהמסירה או 160,000 ק״מ."}, {...base, id: "t2", cond: "עד 6 שנים מהמסירה.", age: 6}, {...base, id: "t3", b: "התיקון ל-60 חודשים מהרישום."}, {...base, id: "t4", cond: "עד 8 שנים מהמסירה.", st: "wait"}, {...base, id: "t5", cond: "הגשה בתוך 6 חודשים ממכתב היבואן, ותוקף של 18 חודשים מהמועד הקובע."}, {...base, id: "mazda-mirror", b: "תיקון ללא עלות עד 8 שנים."}], rows, stlCompile, {}, "2026-10-19");
  ok(tm.timed.join() === "t1,t3", "a time counted from the car's own delivery with no age is told: " + tm.timed);
  ok(!coverage(j.items, rows, stlCompile, {}, today()).timed.length, "no entry of the file counts from delivery without an age: " + coverage(j.items, rows, stlCompile, {}, today()).timed);
  ok(issueHe("gap hy: no catalogue name for 2016") === "שנתונים שהכלל מכסה בלי אף שם דגם במאגר (אולי שם אחר במאגר): hy: no catalogue name for 2016", "gap issue in words");
  const feed = `<rss><channel><title>x</title><item><title><![CDATA[יוניון מוטורס תפצה בעלי טויוטה בהסכם פשרה - ביזפורטל]]></title><link>https://news.google.com/rss/articles/abc</link><pubDate>Sun, 18 Oct 2026 08:00:00 GMT</pubDate><source url="https://www.bizportal.co.il">ביזפורטל</source></item><item><title>פשרה: הפניקס תשיב מיליונים למבוטחים בביטוח רכב</title><link>https://x.example/</link></item><item><title>מבחן דרכים: קיה EV3</title><link>https://y.example/</link></item></channel></rss>`;
  const its = parseFeed({s: "Google News"}, feed);
  ok(its.length === 3 && its[0].t === "יוניון מוטורס תפצה בעלי טויוטה בהסכם פשרה" && its[0].s === "Google News: ביזפורטל" && its[0].p === "2026-10-18", "feed parsed: " + JSON.stringify(its[0]));
  ok(its.filter(relevant).length === 1, "only the car settlement is relevant");
  const wp = parseFeed({s: "ייצוגית", json: true}, JSON.stringify([{date: "2026-10-18T10:00:00", link: "https://yitzugit.co.il/a/", title: {rendered: "הסכם פשרה &#124;1-2-3&#124; פלוני נגד קרסו מוטורס בע״מ"}}]));
  ok(wp.length === 1 && wp[0].t.includes("|1-2-3|") && relevant(wp[0]), "court notice parsed and relevant");
  ok(!relevant({t: "הסכם פשרה | 1-2-3 | צפריר פורטנוי נ' ויקטורי רשת סופרמרקטים בע״מ", x: ""}), "צפריר is not צ'רי");
  ok(!relevant({t: "הסכם פשרה בטורקיה על מחירי חשמל", x: ""}) && relevant({t: "הסדר פשרה לבעלי קיה נירו", x: ""}) && relevant({t: "ייצוגית נגד צ'רי", x: ""}), "short brand names as words");
  const d = describe({items: [{...base, st: "wait"}, {...base, id: "gone"}]}, {items: [{...base, st: "ok"}, {...base, id: "new", mk: "טויוטה|לקסוס"}]});
  ok(/נוסף: בטענה לכותרת \(טויוטה, לקסוס\) · הקישור: a\.example/.test(d) && (d.match(/הקישור/g) || []).length === 1 && / · הקישור: b\.example/.test(describe({items: [base]}, {items: [{...base, url: "https://www.b.example/x"}]})) && /עודכן: בטענה לכותרת \(יונדאי\) · אושר/.test(d) && /הוסר: /.test(d) && /סך הכול 2/.test(d), "describe: " + d);
  ok(describe({items: [base]}, {items: [base], checked: "2026-10-26"}) === "", "a review that changed nothing says nothing");
  const three = ["a", "b", "c"].map(x => ({...base, id: "w-" + x})), d3 = describe({items: three}, {items: three.map((e, i) => ({...e, t: e.t + " חדש", ...(i === 2 ? {st: "wait"} : {})}))});
  ok(/עודכן נוסח הכותרת ב-2 הסדרים/.test(d3) && (d3.match(/עודכן: /g) || []).length === 1 && /סך הכול 3/.test(d3), "describe: title-only rewording is one line, another change keeps its own: " + d3);
  const d1 = describe({items: [base]}, {items: [{...base, t: "בטענה לכותרת אחרת"}]});
  ok(/עודכן: בטענה לכותרת אחרת/.test(d1) && !/נוסח הכותרת/.test(d1), "describe: one reworded title keeps its own line");
  const de = describe({items: three}, {items: three.map((e, i) => ({...e, est: true, ...(i === 1 ? {until: "2027-09-30"} : {}), ...(i === 2 ? {cond: "תנאים אחרים"} : {})}))});
  ok(/עודכן מועד משוער, שלא מוצג, ב-2 הסדרים/.test(de) && (de.match(/עודכן: /g) || []).length === 1, "describe: entries where only the estimated date changed are one line: " + de);
  ok(describe({items: [{...base, st: "wait"}, base]}, {items: [{...base, st: "wait", until: "2027-09-30"}, base]}) === "" && describe({items: [{...base, est: true}]}, {items: [{...base, until: "2027-03-01"}]}) !== "", "describe: a date nobody sees is no news alone, a stated one is");
  ok(d.startsWith("<b>✅ בוצע · נתונים</b>") && d.includes("👌"), "describe in the Telegram standard");
  ok(issueHe("none honda-oil") === "כלל שלא מתאים לאף דגם: honda-oil" && issueHe("source down: TheCar (1)") === "מקור חדשות שלא ענה: TheCar (1)" && issueHe("news כותרת") === "כתבה חדשה לבדיקה: כותרת", "issue keys in words");
  console.log(fails ? `${fails} failed` : "settlements selftest ok");
  return fails ? 1 : 0;
}

// ---- CLI (not when imported) ----
const [cmd, a1, a2] = process.argv.slice(2), cliRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
let code = 0;
if (!cliRun) {}
else if (cmd === "check") {
  const file = a1 || path.join(ROOT, "settlements.json");
  const stlCompile = appCompile(), j = JSON.parse(fs.readFileSync(file, "utf8")), bad = validate(j, stlCompile);
  for (const b of bad) console.log(`::error::settlements.json: ${b}`);
  const cov = coverage(j.items, JSON.parse(fs.readFileSync(path.join(ROOT, "models.json"), "utf8")).rows, stlCompile);
  for (const id of cov.none) console.log(`::warning::settlements.json: ${id} matches no model in the catalogue (set nocat when the model is not a private car)`);
  for (const x of cov.longer) console.log(`::warning::settlements.json: ${x}: the rule also takes a longer model code`);
  const cat = await catalogRows();
  if (!cat) console.log("::notice::settlements.json: the catalogue (catalog-data meta.json) did not answer: no year-gap check this time");
  else for (const x of coverage(j.items, cat, stlCompile).gaps) console.log(`::warning::settlements.json: ${x} (a register name the rule does not know?)`);
  for (const x of cov.wide) console.log(`::notice::settlements.json: ${x}`);
  for (const id of cov.timed) console.log(`::warning::settlements.json: ${id}: the benefit is counted from the car's own delivery and the entry has no age: cars past it still see it`);
  for (const id of cov.retire) console.log(`::warning::settlements.json: ${id} ended (until passed): remove it`);
  console.log(`settlements.json: ${j.items.length} entries, ${bad.length ? bad.length + " problems" : "valid"}; ${Object.values(cov.snap).reduce((n, l) => n + l.length, 0)} catalogue model names matched`);
  code = bad.length ? 1 : 0;
} else if (cmd === "watch") code = await watch();
else if (cmd === "tell") {
  const rd = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {items: []}; } };
  const old = rd(a1), text = old.items && old.items.length ? describe(old, rd(a2)) : "";
  if (!old.items || !old.items.length) console.log("no earlier list (the file is new): nothing to tell");
  else if (text) await tell1("summary", `stl:update:${today()}`, text + "\nhttps://luchit.app", "https://luchit.app", true);
  else console.log("no entry changed: nothing to tell");
} else if (cmd === "selftest") code = selftest();
else { console.log("usage: settlements.mjs check [file] | watch | tell <old> <new> | selftest"); code = 2; }
if (cliRun) process.exitCode = code;
