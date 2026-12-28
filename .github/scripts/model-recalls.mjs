// The "recalls published for the model" section of the static model pages (pages.mjs): the Ministry of Transport's recall list rows that
// the app's own matcher ties to the model's commercial names, limited to recalls whose build years overlap the vintages on the page.
// Matcher: .github/scripts/app-matcher.mjs when the repo has it (the full matcher with every helper it calls, from next d51617b5 on), else the
// four functions of the older index.html (as recall-probe.mjs read them). Rows come from the catalog-data branch (r/<maker code>.json, rebuilt
// daily by catalog.yml): "rows" (the maker's own brands) always, "x" (sister brands, recalls only the per-car list has) only with the full
// matcher, as the app does. The workflows put that branch's r/ folder and meta.json in CAT_DIR (default cat-data). When the files or the
// matcher are missing, recallBuilder says why and pages.mjs builds the pages without the section, so a page run never fails for it.
// Text only, no links (links are under the 21-day rule, see analytics/seo-changes.json).
//   node .github/scripts/model-recalls.mjs selftest      offline
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {REC_RULE, whole} from "./page-words.mjs";

const num = v => Number(String(v).replace(/,/g, ""));
const norm = s => String(s || "").toUpperCase().replace(/[^A-Z0-9\u0590-\u05FF]/g, "");
const recallYear = x => { const m = String(x || "").match(/(19|20)\d{2}/); return m ? +m[0] : null; };

export async function loadMatcher(dir = ".github/scripts", html = "index.html") {
  try {
    if (fs.existsSync(`${dir}/app-matcher.mjs`)) {
      const a = (await import(pathToFileURL(path.resolve(dir, "app-matcher.mjs")).href)).appMatcher(html);
      return {kind: "app-matcher.mjs", extra: true, match: (rows, v, models, w = null) => a.matchModelRecalls(rows, v, models, w), brandModels: a.brandModels};
    }
    const src = fs.readFileSync(html, "utf8"), part = k => {
      const i = src.indexOf(k); if (i < 0) throw new Error("not in index.html: " + k);
      if (k.startsWith("const")) return src.slice(i, src.indexOf("\n", i));
      let d = 0, j = src.indexOf("{", i);
      for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; }
      return src.slice(i, j + 1);
    };
    const o = new Function(["const num =", "const norm =", "function recallYear", "function matchModelRecalls"].map(part).join("\n") + "\nreturn {matchModelRecalls};")();
    o.matchModelRecalls([], {kinuy_mishari: "X", degem_nm: "", shnat_yitzur: ""}, null);   // throws now, not mid-run, if it needs a helper it was not given
    return {kind: "index.html", extra: false, match: (rows, v, models) => o.matchModelRecalls(rows, v, models), brandModels: null};
  } catch (e) { return {error: e.message || String(e)}; }
}

const ROOT = () => process.env.CAT_DIR || "cat-data";
export const haveRecalls = (root = ROOT()) => { try { return fs.readdirSync(`${root}/r`).some(f => f.endsWith(".json")); } catch { return false; } };
// the catalogue's maker index (meta.json: maker code -> {n: registry name, m: model names, y: their years}), or null
export const catMeta = (root = ROOT()) => { try { const j = JSON.parse(fs.readFileSync(`${root}/meta.json`, "utf8")); return j && j.makers ? j : null; } catch { return null; } };
// one maker's recall rows, the same array every time (the full matcher caches its parse of a list by the array)
export function makerFiles(root = ROOT(), extra = false) {
  const memo = new Map();
  return cd => {
    if (!memo.has(cd)) { let rows = null; try { const j = JSON.parse(fs.readFileSync(`${root}/r/${cd}.json`, "utf8")); rows = j.rows ? (extra && Array.isArray(j.x) ? j.rows.concat(j.x) : j.rows) : null; } catch {} memo.set(cd, rows); }
    return memo.get(cd);
  };
}

// the same campaign under two recall numbers has the same key: the year, the text (letters and digits only) and the build years
const campaign = (r, from, to) => [r.SHNAT_RECALL, clean(r.TEUR_TAKALA).replace(/[^\p{L}\p{N}]+/gu, ""), from, to].join("|");

// every recall published for each maker, newest first: Map of the list's own maker name (TOYOTA, FIAT PROFESSIONAL) -> rows with from / to.
// The register has several codes for one maker (one per production country) and every code's file repeats the same rows, so a number counts once.
// The extra rows are read too: a maker with no name in the catalogue's table of brands (MG) has its rows of the ministry's list only there
export function recallsByMaker(root = ROOT()) {
  const meta = catMeta(root), out = new Map(); if (!meta || !haveRecalls(root)) return out;
  const read = makerFiles(root, true), ids = new Set(), keys = new Set();
  for (const cd of Object.keys(meta.makers)) for (const r of read(cd) || []) {
    const mk = clean(r.TOZAR_TEUR), from = recallYear(r.BUILD_BEGIN_A), to = recallYear(r.BUILD_END_A), id = mk + "|" + r.RECALL_ID, k = mk + "|" + campaign(r, from, to);
    if (!mk || ids.has(id)) continue; ids.add(id);
    if (keys.has(k)) continue; keys.add(k);
    (out.get(mk) || out.set(mk, []).get(mk)).push({...r, from, to});
  }
  for (const a of out.values()) a.sort(newestFirst);
  return out;
}
const newestFirst = (a, b) => (num(b.SHNAT_RECALL) || 0) - (num(a.SHNAT_RECALL) || 0) || (num(b.RECALL_ID) || 0) - (num(a.RECALL_ID) || 0);

// cds: the maker codes of the model's rows; names: its commercial names as registered (COROLLA, COROLLA HSD SDN); lo/hi: the page's vintages;
// make: the registry maker name (טויוטה יפן); models: every model name of the brand, normalised (the matcher keeps a short name only when the
// brand has no model of exactly that name); M: loadMatcher(); read: cd -> rows
// cars: the model's real cars ({cd, v, w}, pages.mjs carsOf). With them (and the full matcher) a recall counts when it fits one of them: without the engine
// and the drive the list took recalls of another version (the Outlander PHEV's on the Outlander), and missed ones written by the model code
export function recallsFor({cds, names, lo, hi, make = "", models = null, cars = null}, M, read) {
  const seen = new Map(), ids = new Set();
  for (const cd of cds) {
    const rows = read(cd); if (!rows) continue;
    const own = M.extra && cars ? cars.filter(c => String(c.cd) === String(cd)) : [], hits = new Set();
    if (own.length) { for (const c of own) for (const r of M.match(rows, c.v, models, c.w)) if (r.fits !== false) hits.add(r); }
    else for (const n of names) for (const r of M.match(rows, {kinuy_mishari: n, degem_nm: "", shnat_yitzur: "", tozeret_nm: make}, models)) hits.add(r);
    for (const r of hits) {
      const from = recallYear(r.BUILD_BEGIN_A), to = recallYear(r.BUILD_END_A);
      if (from && to && (to < lo || from > hi)) continue;   // built outside the vintages on the page
      // the ministry often files one campaign under several recall numbers (one per variant): the same year, text and build years count once,
      // also when the two texts differ only in a full stop or a space
      const k = campaign(r, from, to);
      if (!seen.has(k) && !ids.has(r.RECALL_ID)) { seen.set(k, {...r, from, to}); ids.add(r.RECALL_ID); }
    }
  }
  return [...seen.values()].sort(newestFirst);
}

// what pages.mjs calls: {build({cds, names, lo, hi, make, label, name}) -> html, kind} or {why}. brandOf maps a registry maker name to the page's
// brand label, for the brand model names the older matcher needs; fallbackMakers ([{n, m}]) stand in for meta.json when it is missing
export async function recallBuilder({root = ROOT(), brandOf = n => n, fallbackMakers = [], matcher = null} = {}) {
  if (!haveRecalls(root)) return {why: `no recall files in ${root}/r (catalog-data)`};
  const M = matcher || await loadMatcher(); if (M.error) return {why: "the app's recall matcher did not load: " + M.error};
  const meta = catMeta(root), read = makerFiles(root, M.extra);
  let modelsOf;
  if (M.brandModels && meta) modelsOf = make => M.brandModels(meta, {tozeret_nm: make});
  else {
    const by = new Map();
    for (const x of meta ? Object.values(meta.makers) : fallbackMakers) { const l = brandOf(x.n), set = by.get(l) || by.set(l, new Set()).get(l); for (const n of x.m || []) set.add(norm(n)); }
    modelsOf = (make, label) => by.get(label) || null;
  }
  return {kind: M.kind, build: ({cds, names, lo, hi, make, label, name, cars}) => recallSection(recallsFor({cds, names, lo, hi, make, models: modelsOf(make, label), cars}, M, read), name)};
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const clean = s => String(s || "").replace(/\s+/g, " ").trim();
// the ministry's field holds 120 characters, so a long description arrives cut mid-word: end it at the last whole word with "…"
export const CAP = 119;
// a few descriptions were typed with the brackets the wrong way round ("שיחות חירום ) E-CALL( אשר"): turned back, only when every bracket has its pair
export const brackets = s => { const a = s.indexOf("("), b = s.indexOf(")"); return b >= 0 && a > b && s.split("(").length === s.split(")").length ? s.replace(/[()]/g, c => c === "(" ? ")" : "(").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")") : s; };
// spaces the way they are written: none before a full stop or a comma and one after it ("מרכזית,מרחק"), one on the outer side of a bracket and none inside ("התנגשות(FCM)המערכת",
// "(צד הנהג )"), one between a Hebrew word and a Latin one ("צינורGPF")
const spaced = s => s.replace(/\s+([.,])/g, "$1").replace(/(?<=[א-ת]{2})([.,:;])(?=[א-ת]{2})/g, "$1 ").replace(/([א-ת])\(/g, "$1 (").replace(/\)([א-ת])/g, ") $1").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")
  .replace(/(?<![א-ת"'׳״])(?![ובכלמשה]{1,3}[A-Za-z])([א-ת]{2,})(?=[A-Z]{2})/g, "$1 ").replace(/([A-Za-z]{2})(?=[א-ת]{2})/g, "$1 ");
// a letter the register could not read is the control character U+001A ("ML34-18504-" and two of them), and a browser draws it as a box: left out, with brackets that held nothing else
const lost = s => s.replace(/[ \x1a]*\x1a[ \x1a]*/g, " ").replace(/ ?\( ?\)/g, "").trim();
// three abbreviations lost their sign on the way to the list ("עי בדיקה", "עג המנוע"): 18 of 3,549 descriptions. The same words as the car page's (index.html recAbbr)
const WORDS = {"עי": "על ידי", "עג": "על גבי", "עפי": "על פי"};
// words that broke in two on the way (17 of 2,325 different descriptions, 28.12.2026), put together again: no word is changed. A letter that stands before a Latin name or a number gets
// its hyphen ("מערכת ה FCM", "עד ל -90%"). Between Hebrew words the letter belongs now to the one before it and now to the one after it, so those stand here one by one
const BROKEN = {"יחיד ת": "יחידת", "לגרו ם": "לגרום", "אש ר": "אשר", "חש ש": "חשש", "כ תקוע": "כתקוע", "להיווצ,ר": "להיווצר", "ב מסנן": "במסנן", "החלפ ת": "החלפת", "לפעול ה לא": "לפעולה לא", "ה היברידית": "ההיברידית",
  "מ פחית": "מפחית", "העלול ה לגרום": "העלולה לגרום", "שעלו לה לגרום": "שעלולה לגרום", "ל חדירת": "לחדירת", "מתחת ל 0- דלת": "מתחת ל-0 דלת"};
const BROKEN_RE = new RegExp(`(?<![א-ת])(${Object.keys(BROKEN).join("|")})(?![א-ת])`, "g");
export const words = s => s.replace(/(^|[\s(])(עי|עג|עפי)(?=[\s.,)]|$)/g, (m, a, w) => a + WORDS[w]).replace(BROKEN_RE, m => BROKEN[m])
  .replace(/(?<![א-ת"'׳״A-Za-z0-9])([ובכלמשה]) -?(?=[A-Z0-9])/g, "$1-").replace(/(?<![א-ת"'׳״])([ובכלמשה]{1,3})(?=[A-Za-z])/g, "$1-");
// a text that lost its end without filling the 120 signs, because it holds two spaces somewhere or stands at 118 ("מצלמה אחורית ומערכות בטי", 53 of 3,387), keeps its last word, which is
// mostly a whole one ("ולהוביל לקצר"), and gets the "…". So does a full one that ends with what may happen ("ובמקרה הגרוע ביותר לשריפה"): there the last word is the point (index.html REC_WHOLE)
const WHOLE = / ל(?:שריפה|תאונה|התלקחות|קצר|פציעה)$/;
export const cut = s => { const field = String(s ?? "").length, raw = clean(s).slice(0, CAP + 1); s = spaced(brackets(lost(raw))); if (field < CAP - 1 || /[.!?)]$/.test(s)) return words(s); if (raw.length < CAP || WHOLE.test(s)) return ended(words(s)); const sp = s.lastIndexOf(" "); return ended(words((sp > CAP * 0.6 ? s.slice(0, sp) : s).replace(/[\s.,;:(-]+$/, ""))); };
const ended = s => s.replace(/\s+[א-ת]$/, "") + "…";   // one letter of the next word says nothing ("83 ק…", "תוצאה ש…")
// where the cut falls inside what the driver is told to do ("מומלץ לא להחנות את הרכב בחניה…", twelve of 3,549), the line says that the words go on. The same rule as the car page's (index.html recSay)
const TOLD = /להימנע|מומלץ|ממליץ|מבקש |להטעין|להחנות|בתנאי…$|על הלקוח|עליך להגיע|^\s*ניתן…$/;
export const toldCut = t => t.endsWith("…") && TOLD.test(t.slice(t.lastIndexOf(". ") + 1));
const sys = r => { const t = clean(r.SUG_TAKALA); return t && t !== "אחר" ? t : ""; };
export const SHOW = 10;

// one recall as a list line; models: its model names in front of the build years, for a list that covers a whole maker
export const recallItem = (r, models = "") => {
  const s = sys(r), what = cut(r.TEUR_TAKALA) || "ללא תיאור", how = clean(r.OFEN_TIKUN).replace(/^טיפול$/, "");   // "טיפול: טיפול" says nothing: 78 lines on 57 of the 210 model pages (25.12.2026)
  const built = r.from && r.to ? (r.from === r.to ? `יוצרו ב-${r.from}` : `יוצרו ${r.from} עד ${r.to}`) : "";
  const meta = [models, built, how ? `טיפול: ${how}` : "", toldCut(what) ? "ההנחיה לנהג נקטעה במאגר, שואלים את היבואן" : ""].filter(Boolean).join(" · ");
  return `<li><b>${esc(clean(r.SHNAT_RECALL) || "–")}</b> · ${s ? esc(s) + ": " : ""}${esc(what)}${meta ? ` <span class="muted">(${esc(meta)})</span>` : ""}</li>`;
};
// the model names of one row (COROLLA,AVENSIS) as a reader sees them: the first four, then a count
// The names that the list spells wrong, as the makers write them (the app corrects the same ones before it looks for a match, RECALL_TYPOS in index.html). HIPOSHIT is "חיפושית"
const SLIPS = [[/^(\d{1,2}) CX$/, "CX-$1"], [/^HIPOSHIT$/, "BEETLE"], [/^X-TRAIK\b/, "X-TRAIL"], [/^ATLS$/, "ATLAS"], [/^COPRA\b/, "CUPRA"]];
export const recallModels = r => {
  const a = [...new Set(clean(r.DEGEM).replace(/^DB21, ?7$/, "JAECOO 7").split(",").map(x => SLIPS.reduce((t, [re, to]) => t.replace(re, to), x.trim())).filter(Boolean))];   // DB21 is the type of the 7
  return a.slice(0, 4).join(", ") + (a.length > 4 ? ` ועוד ${a.length - 4}` : "");
};

export function recallSection(rows, name) {
  if (!rows.length) return "";
  const yrs = rows.flatMap(r => [r.from, r.to]).filter(Boolean), lo = Math.min(...yrs), hi = Math.max(...yrs);
  const by = new Map(); for (const r of rows) { const s = sys(r); if (s) by.set(s, (by.get(s) || 0) + 1); }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).filter(([, n]) => n >= 2).slice(0, 2).map(([s]) => s);
  const n = rows.length, first = Math.min(...rows.map(r => Number(r.SHNAT_RECALL)).filter(Boolean));
  const intro = `${n === 1 ? "משרד התחבורה פרסם ריקול אחד" : `משרד התחבורה פרסם ${n} ריקולים`} ${n === 1 ? "שמתאים" : "שמתאימים"} לשם הדגם ${esc(name)}` +
    (yrs.length ? (lo === hi ? `, לרכבים שיוצרו ב-${lo}` : `, לרכבים שיוצרו בשנים ${lo} עד ${hi}`) : "") + (first ? ` (הראשון פורסם ב-${first})` : "") + "." +
    (top.length ? ` ${top.length === 1 ? `התחום שחוזר הכי הרבה: ${esc(top[0])}.` : `התחומים שחוזרים הכי הרבה: ${esc(top[0])} ו${esc(top[1])}.`}` : "");
  const li = rows.slice(0, SHOW).map(r => recallItem(r)).join("");
  return `<h2>ריקולים שפורסמו ל${/^[A-Za-z0-9]/.test(name) ? "-" : ""}${esc(name)}</h2><p>${intro}</p><ul class="g">${li}</ul>` +
    (n > SHOW ? `<p class="muted">${n - SHOW === 1 ? "ועוד ריקול אחד מוקדם יותר" : `ועוד ${n - SHOW} ריקולים מוקדמים יותר`}.</p>` : "") +
    `<p class="muted">לפי רשימת הריקולים של משרד התחבורה, לפי שם הדגם ושנות הייצור. ריקול לדגם לא אומר שרכב מסוים כלול בו: זה תלוי בתאריך הייצור ולפעמים במספר השלדה. בבדיקה לפי מספר רישוי רואים אם נשאר לרכב עצמו ריקול פתוח. ${REC_RULE} ריקול חדש יותר בודקים באתר היבואן, והתיקון בדרך כלל ללא עלות.</p>`;
}

if (process.argv[1] && process.argv[1].endsWith("model-recalls.mjs") && process.argv[2] === "selftest") {
  let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log("FAIL", m); } };
  const M = await loadMatcher(process.env.MATCHER_DIR || ".github/scripts", process.env.MATCHER_HTML || "index.html");
  if (M.error) { console.log("FAIL the matcher did not load: " + M.error); process.exit(1); }
  console.log("matcher: " + M.kind);
  const R = (id, degem, yr, b, e, sug = "מערכת הבלמים", teur = "החלפת צינור בלם", tikun = "החלפה") =>
    ({RECALL_ID: id, TOZAR_TEUR: "TOYOTA", DEGEM: degem, SHNAT_RECALL: yr, BUILD_BEGIN_A: b ? b + "-01-01" : "", BUILD_END_A: e ? e + "-12-31" : "", SUG_TAKALA: sug, TEUR_TAKALA: teur, OFEN_TIKUN: tikun});
  const data = {1: [R(1, "COROLLA", 2024, 2019, 2022), R(2, "COROLLA,C-HR", 2023, 2018, 2019, "מערכת הדלק", "משאבת דלק"), R(3, "COROLLA", 2010, 2001, 2004), R(4, "COROLLA CROSS", 2024, 2021, 2024), R(5, "YARIS", 2024, 2020, 2022)],
    2: [R(1, "COROLLA", 2024, 2019, 2022), R(6, "COROLLA", 2025, null, null, "אחר", "x".repeat(400))]};
  const read = cd => data[cd] || null;
  const brand = new Set(["COROLLA", "COROLLACROSS", "YARIS", "CHR"]);
  const rows = recallsFor({cds: [1, 2, 3], names: ["COROLLA"], lo: 2015, hi: 2026, make: "טויוטה יפן", models: brand}, M, read);
  const ids = rows.map(r => r.RECALL_ID);
  ok(ids.includes(1) && ids.includes(2) && ids.includes(6), "matches the model, a multi-model row and a row without build years: " + ids);
  ok(!ids.includes(3), "a recall built before the page's vintages is left out");
  ok(!ids.includes(4) && !ids.includes(5), "another model (COROLLA CROSS, YARIS) is left out");
  ok(ids.filter(i => i === 1).length === 1, "the same recall in two maker files counts once");
  const twinRows = [R(1, "COROLLA", 2024, 2019, 2022), R(7, "COROLLA HSD", 2024, 2019, 2022), R(8, "COROLLA", 2024, 2016, 2018)];
  const twin = recallsFor({cds: [1], names: ["COROLLA"], lo: 2015, hi: 2026, make: "טויוטה יפן", models: brand}, M, () => twinRows);
  ok(twin.length === 2, "one campaign under two numbers counts once, other build years stay: " + twin.map(r => r.RECALL_ID));
  ok(ids[0] === 6 && ids.at(-1) === 2, "newest first");
  {
    const dir = fs.mkdtempSync("/tmp/mk-"); fs.mkdirSync(dir + "/r");
    fs.writeFileSync(dir + "/meta.json", JSON.stringify({makers: {1: {n: "טויוטה יפן"}, 2: {n: "טויוטה טורקיה"}}}));
    for (const cd of [1, 2]) fs.writeFileSync(`${dir}/r/${cd}.json`, JSON.stringify({rows: twinRows, x: [{...R(50, "MG3", 2025, 2024, 2025), TOZAR_TEUR: "MG"}, {...R(51, "MG3", 2025, 2024, 2025), TOZAR_TEUR: ""}]}));
    const mk = recallsByMaker(dir).get("TOYOTA") || [];
    ok(mk.length === 2, "a maker's list: the same rows under two codes, and one campaign under two numbers, count once: " + mk.map(r => r.RECALL_ID));
    ok((recallsByMaker(dir).get("MG") || []).map(r => r.RECALL_ID).join() === "50" && recallsByMaker(dir).size === 2, "a maker whose rows are only among the extra ones is in the list, and a row with no maker's name is not");
    ok(recallsByMaker("/nonexistent-cat-data").size === 0, "no recall files: an empty list, never a throw");
    ok(cut("הבקרה עלולה להשחיר .") === "הבקרה עלולה להשחיר." && cut("סכנת התנגשות(FCM)המערכת") === "סכנת התנגשות (FCM) המערכת" && cut("א ".repeat(40) + "מילה , " + "ב".repeat(60)).endsWith("מילה…"), "spaces in a description, and a cut one still ends with …");
    ok(cut("עלול לגרום לשריפה  ולהוביל ".padEnd(116, "אבגד ") + "בטי") === "עלול לגרום לשריפה ולהוביל ".padEnd(115, "אבגד ") + "בטי…" && !cut("תקלה בבלמים").endsWith("…") && cut("תקלה בבלמים. ".repeat(9).trim().padEnd(119, "ם") + ".").endsWith("."), "a description that lost its end and holds two spaces is told to be cut");
    ok(brackets("שיחות חירום ) E-CALL( אשר") === "שיחות חירום (E-CALL) אשר" && brackets("א (ב) ג") === "א (ב) ג" && brackets("1) א (ב) ג") === "1) א (ב) ג", "brackets typed the wrong way round");
    ok(recallModels({DEGEM: "3 CX, COROLLA,COROLLA,A,B,C"}) === "CX-3, COROLLA, A, B ועוד 1", "model names: " + recallModels({DEGEM: "3 CX, COROLLA,COROLLA,A,B,C"}));
    fs.rmSync(dir, {recursive: true, force: true});
  }
  if (M.extra) { const vw = (id, degem) => ({...R(id, degem, 2026, 2013, 2024), TOZAR_TEUR: "VOLKSWAGEN"}), list = [vw(30, "TOURAN,GOLF VARIANT,GOLF SPORTVAN,CADDY"), vw(31, "GOLF"), vw(32, "PASSAT VARIANT")];
    const of = (name, code) => M.match(list, {kinuy_mishari: name, degem_nm: code, shnat_yitzur: 2015, tozeret_nm: "פולקסווגן גרמנ"}, new Set(["GOLF", "PASSAT", "TOURAN", "CADDY"]), null).filter(r => r.fits !== false).map(r => r.RECALL_ID).sort().join();
    ok(of("GOLF", "AU-5G12HZ") === "31" && of("GOLF GTI", "AU5G1CZB") === "31" && of("GOLF", "CD11BZ") === "31" && of("GOLF", "AUVF14XZ") === "30,31" && of("GOLF", "") === "30,31" && of("PASSAT", "3C22XZ") === "32",
      "a recall of the Golf Variant is not a hatchback's, by the type code: " + [of("GOLF", "AU-5G12HZ"), of("GOLF", "AUVF14XZ"), of("GOLF", ""), of("PASSAT", "3C22XZ")].join(" | ")); }
  const html = recallSection(rows, "טויוטה קורולה (COROLLA)");
  ok(html.includes("<h2>ריקולים שפורסמו לטויוטה קורולה (COROLLA)</h2>") && html.includes("3 ריקולים") && html.includes("2018 עד 2022"), "heading and summary");
  ok(!html.includes("<a ") && !/href=/.test(html), "no links (21-day rule)");
  ok(html.includes("…") && !html.includes("x".repeat(200)), "long descriptions are cut");
  { const T = "תקלה במצבר. מומלץ לא להחנות את הרכב בחניה סגורה", line = t => recallItem({SHNAT_RECALL: 2026, TEUR_TAKALA: (t + " ").padEnd(130, "אבגד הוזח ").slice(0, 120)}), says = /ההנחיה לנהג נקטעה במאגר/;
    ok(says.test(line(T)) && !says.test(line("מומלץ לבדוק. נזילה איטית של נוזל קירור במנוע")) && !says.test(recallItem({SHNAT_RECALL: 2026, TEUR_TAKALA: T})), "an instruction that the list cut short is told to go on, and only that");
    ok(recallModels({DEGEM: "PASSAT,GOLF,HIPOSHIT"}) === "PASSAT, GOLF, BEETLE", "the Beetle by its name");
    ok(["X-TRAIK T33", "ATLS", "COPRA BORN", "DB21,7", "DB21,7,8", "ATLS CROSS"].map(d => recallModels({DEGEM: d})).join(" | ") === "X-TRAIL T33 | ATLAS | CUPRA BORN | JAECOO 7 | DB21, 7, 8 | ATLS CROSS", "names the list spells wrong, and only those"); }
  const capped = recallSection([{...R(9, "COROLLA", 2020, 2019, 2019, "בלמים", ("קיים חשש שלחץ נוזל הבלם לא יפוקח כפי שתוכנן על ידי מחשב בקרת ההחלקה עקב ליקוי בתוכנה. המשתמש ברכב עלול לחוות דוושת בלם " + "קשה").slice(0, CAP + 1)), from: 2019, to: 2019}], "x");
  ok(capped.includes("דוושת בלם…") && !capped.includes("ק…"), "a description cut by the ministry ends at a whole word");
  ok(recallSection([{...R(9, "COROLLA", 2020, 2019, 2019, "בלמים", "קצר."), from: 2019, to: 2019}], "x").includes("קצר. <span"), "short text unchanged");
  ok(!html.includes("אחר:"), "the system 'אחר' is not shown");
  { const li = how => recallItem({...R(9, "COROLLA", 2020, 2019, 2019, "בלמים", "קצר.", how), from: 2019, to: 2019});
    ok(!li("טיפול").includes("טיפול") && li("טיפול").includes("יוצרו ב-2019)") && li("עדכון תוכנה").includes("טיפול: עדכון תוכנה)"), "a repair that is only called a repair is not named"); }
  ok(recallSection([], "x") === "", "no recalls: no section");
  // names and sums stay on one line (whole in page-words.mjs), and nothing but the tags is new. [ ] stands for the tags
  { const W = '<span style="white-space:nowrap">', at = h => { const page = `<title>S-CROSS</title><main id="m">${h}</main><p>C-HR</p>`, out = whole(page); return out.split(W).join("").replace(/<\/span>/g, "") === page.replace(/<\/span>/g, "").split(W).join("") ? out.slice(page.indexOf("<main") + 13, out.lastIndexOf("</main>")).split(W).join("[").replace(/<\/span>/g, "]") : "the words changed"; };
    for (const [h, want] of [["סוזוקי S-CROSS, CX-30 וטייפ-R", "סוזוקי [S-CROSS], [CX-30] [וטייפ-R]"], ["ל-150 ₪ ליום, 1,189 עד 5,324 ₪.", "[ל-150 ₪] ליום, 1,189 עד [5,324 ₪]."], ["ת״צ 7110-06-23, מ-2017, ב-data.gov.il.", "ת״צ [7110-06-23], מ-2017, [ב-data.gov.il]."],
      [`${W}76-543-21</span> ו-X3`, "[76-543-21] [ו-X3]"], ['<a href="/x-3/" title="S-CROSS > 5 ₪">C-HR</a>', '<a href="/x-3/" title="S-CROSS > 5 ₪">[C-HR]</a>'], ['<script>if(a<b)c="S-CROSS 5 ₪"</script><svg><text>C-HR</text></svg><!-- C-HR -->', '<script>if(a<b)c="S-CROSS 5 ₪"</script><svg><text>C-HR</text></svg><!-- C-HR -->']])
      ok(at(h) === want, `a name and a sum on one line: ${h} => ${at(h)}`); }
  const many = Array.from({length: 14}, (_, k) => ({...R(100 + k, "COROLLA", 2010 + k, 2015, 2020), from: 2015, to: 2020}));
  ok(recallSection(many, "x").includes("ועוד 4 ריקולים"), "more than 10: the rest is counted");
  ok(recallSection([{...R(9, "COROLLA", 2020, 2019, 2019), from: 2019, to: 2019}], "x").includes("ריקול אחד") , "one recall wording");
  ok(recallSection([{...R(9, "A<b>", 2020, 2019, 2019, "מערכת <x>", "<script>"), from: 2019, to: 2019}], "x").includes("&lt;script&gt;"), "escaped");
  ok(words("בדיקה עי מוסך, עג המנוע (עפי היצרן) עיצוב") === "בדיקה על ידי מוסך, על גבי המנוע (על פי היצרן) עיצוב", "three abbreviations written out, and no other word touched");
  ok([["תקלה במערכת ה FCM", "תקלה במערכת ה-FCM"], ["ABS ו ESC", "ABS ו-ESC"], ["עד ל -90% ולהימנע", "עד ל-90% ולהימנע"], ["בטמפ' מתחת ל 0- דלת הנהג", "בטמפ' מתחת ל-0 דלת הנהג"], ["מערכת ה 48V", "מערכת ה-48V"], ["תקלה בתוכנת יחיד ת BCMC העלול ה לגרום להשבתת", "תקלה בתוכנת יחידת BCMC העלולה לגרום להשבתת"],
    ["המערכת ה היברידית", "המערכת ההיברידית"], ["קיים חש ש כי", "קיים חשש כי"], ["ו/או חיכוך, בעת האצה", "ו/או חיכוך, בעת האצה"], ["תקלה בהABS", "תקלה בה-ABS"]].every(([a, b]) => cut(a) === b), "a word that broke in two, and a letter that stands alone before a Latin name");
  ok(cut("משאבת בלם מרכזית,מרחק הבלימה. צינורGPF חסר אומים ( אחד או יותר ).ב.מ.וו") === "משאבת בלם מרכזית, מרחק הבלימה. צינור GPF חסר אומים (אחד או יותר).ב.מ.וו" && cut("במהירות העולה על ".padEnd(117, "אבגד ") + " ק").endsWith("ד…"), "spaces after a comma, inside brackets and between two scripts, and no lone letter before the …");
  // the builder: no recall files means no section and a reason, never a throw
  const none = await recallBuilder({root: "/nonexistent-cat-data", matcher: M});
  ok(!none.build && /no recall files/.test(none.why), "no catalog-data: a reason, no builder");
  const tmp = fs.mkdtempSync("/tmp/mr-"); fs.mkdirSync(tmp + "/r");
  fs.writeFileSync(tmp + "/r/1.json", JSON.stringify({u: "x", rows: data[1], x: [R(20, "COROLLA", 2024, 2019, 2022, "בלמים", "שורה של מותג אחות")]}));
  const b1 = await recallBuilder({root: tmp, fallbackMakers: [{n: "טויוטה", m: ["COROLLA", "COROLLA CROSS", "YARIS", "C-HR"]}], brandOf: () => "טויוטה", matcher: M});
  const page = b1.build({cds: [1], names: ["COROLLA"], lo: 2015, hi: 2026, make: "טויוטה יפן", label: "טויוטה", name: "קורולה"});
  ok(page.includes("<h2>ריקולים שפורסמו לקורולה</h2>"), "builder makes the section from the files");
  ok(M.extra ? page.includes("שורה של מותג אחות") : !page.includes("שורה של מותג אחות"), "the x rows are read with the full matcher only");
  fs.rmSync(tmp, {recursive: true, force: true});
  console.log(bad ? `${bad} failed` : "selftest ok");
  process.exit(bad ? 1 : 0);
}
