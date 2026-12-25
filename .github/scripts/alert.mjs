// Alert router: one engine for every Telegram alert (levels critical/day/summary/silent, quiet hours, 24 h dedupe, Sunday queue).
// Each call site keeps its own unchanged send as `legacy`; a missing, broken, slow or unrouted router means exactly that legacy runs once.
// The repo variable ALERT_ROUTE (comma list of levels, or "all") switches levels on; unset = shadow (legacy sends, the router only records).
// State lives on the public branch "alert-state" (state.json + heartbeat.json) and holds no message text: keys, levels, times, counts, links,
// and on each log entry the key's fixed headline from LABELS (he, sc), which the /live dashboard lists as its flashes.
// Every problem reaches Telegram, and so does how it ended (Dudu 26.10: "לקבל התראה על כל בעיה גם אם היא טופלה, כדי לוודא שאכן טופלה"):
// a key whose label is a problem (sect fail) at level silent/summary is sent quietly once per episode instead of only being logged or queued;
// resolve() and `recovered` close items with an outcome and tell the problems among them in one quiet message (and a to-do whose label
// marks its end as news, like the catalogue's, as "טופל"); a self-repair is recorded
// as a problem that is already over (outcome "self"); the daily job sends the morning ledger, every problem of the last 24 h and what
// happened to it.
// What rings (Dudu 22.12.2026, "כן, כל התוכנית": a ring is for a site that is down, for something that waits for his hand and for a fault open
// for more than a day): critical always, at any hour; a "day" key only when its label says `ring` (rings() below). Every other "day" item goes
// out quietly at any hour, with its end; a fault among them (sect fail) joins the one morning ring once it has been open for more than a day
// (overdue() below). A to-do of a thread (sect wait without ring) never rings: the morning triage keeps asking its owner.
// Node 20, no imports except node: builtins (failure-alert and alert-daily check out only this file).
//   Node:   let router = null; try { router = await import("./alert.mjs"); } catch {}   then  router.alert(level, key, text, link, { today, legacy })
//   shell:  out=$(timeout 45 node .github/scripts/alert.mjs send <level> <key> --today loud --text "$t" 2>/dev/null || true)
//           case "$out" in *ALERT_DONE*) echo "${out##*$'\n'}" ;; *) <the original send line> ;; esac
//   node alert.mjs send <level> <key> --today loud|silent|none (--text "<t>" | --file <path>) [--plain] [--link URL]... [--fresh]
//   node alert.mjs wf "<run name>" [--of "<workflow name>"] [--html] --today loud|silent --text "<t>" --link URL [--repeat] [--outcome self]
//   node alert.mjs told "<workflow name>" <ISO time>   failure-alert.yml on a red run: did its own script tell the failure since then (SELF_TOLD)?
//   node alert.mjs recovered "<run name>" --link URL   failure-alert.yml on a green run: closes an open wf:<run name>, tells it quietly
//   node alert.mjs --stdin          JSON {level,key,text,link,today,plain,fresh} (analytics/alert.py)
//   node alert.mjs daily            alert-daily.yml: claim, Telegram self-test, morning ring, uptime and Monday checks, heartbeat, prune
//   node alert.mjs mark-summary     weekly "mark" job: hb.summaryAt = now
//   node alert.mjs selftest         offline (mocked fetch, injectable clock)
// CLI output contract: the LAST stdout line is "ALERT_DONE <action> <0|1>" (handled, the caller must not send) or "ALERT_LEGACY" (the caller
// sends exactly as today). Exit 0, except usage errors (exit 2, no marker, so the shell fallback runs anyway).
import fs from "node:fs";
import { createHash } from "node:crypto";

// ---- constants (the only place these rules live) ----
export const LEVELS = ["silent", "summary", "day", "critical"];            // rank = index
export const QUIET  = { tz: "Asia/Jerusalem", dayStart: 8, dayEnd: 22 };   // daytime = local hour in [8, 22)
export const REMIND_MS = 24 * 36e5 - 90 * 6e4;   // "one reminder per 24 h", with 90 min tolerance for GitHub cron drift (observed 25-39 min)
export const IDLE_MS   = 26 * 36e5;              // an open key not seen for 26 h is closed; the next occurrence is a new episode
export const OVERDUE_MS = 24 * 36e5;             // a fault told quietly joins the morning ring once it has been open this long
export const GATE_NIGHT_MS   = 30 * 36e5;        // hb.dailyAt must be this fresh to delay a night "day" item
export const GATE_SUMMARY_MS = 8 * 864e5;        // hb.summaryAt must be this fresh to keep summary/silent out of Telegram
export const DEADLINE_MS = 40000;
export const EMAIL_TO = "luchit.app.service@gmail.com";   // NOTIFY_TO in worker/api/wrangler.toml
export const EMAIL_FROM = { name: "לוחית התראות", email: "updates@luchit.app" };   // already a verified Brevo sender (worker/api/worker.js:49)
export const STATE = { branch: "alert-state", file: "state.json", heartbeat: "heartbeat.json" };

// failure-alert.yml level per workflow name (the `wf` command); any other name: "day" (a safe default, never silent)
// "Ministry watch" (was "Data health", silent, + "Data status", day) is day: its status job refreshes the app's status.json, and the name cannot tell the jobs apart.
// Phase 3 merges: Infra watch is part of "Site smoke test", Magazine data articles and Newsletter of "Magazine", IndexNow a job of "Web deploy (build)".
export const WF_LEVELS = {
  "Web deploy (build)": "critical",
  "Workers deploy": "critical",   // a crash mid-deploy can leave the site on an unchecked Worker version
  "Android build": "day", "Data guard": "day", "Fuel price": "day", "Market data": "day",
  "Ministry watch": "day", "Ministry pulse": "summary", "Model names": "day", "Model statistics": "day", "Magazine": "day", "Site smoke test": "day",
  "Site smoke test (after deploy)": "day", "Weekly analytics report": "day", "Alert daily": "day",
  "SEO check": "summary", "SEO auto-publish": "summary", "Web watch": "summary",
  "Model catalogue": "summary",
  "SEO daily digest": "summary", "SEO data snapshot": "summary", "Campaign data snapshot": "summary", "Release guard": "summary", "Experimenter": "summary",
  "Reviews monitor": "silent", "Ownership data mirror": "silent",
  "Back-on-road detector": "silent", "Vanished cars": "silent",
  "Ship tail": "day", "Store listing": "day", "Release watch": "day", "Production": "day",
  "Settlements": "day", "Data truth": "day", "Social publish": "day",
  "Magazine launch": "day",   // launch pieces (magazine-launch.yml): a crash is told today; a held piece has its own mag:fail message
  "Model pages rebuild": "day",   // by hand, and by itself on 1 January (pages-rebuild.yml): the pages are waited for, so a failure is told today
  "Magazine unpublish": "day",   // by hand only: a failed one leaves an article up that someone asked to take off
  "CEO notify": "day",   // started by the ops thread: a failed one means the message about the CEO's page did not go out
  "App guardian (real app)": "day", "UI guardian (browser)": "day",   // red = blocking findings on the real app / site (owner: product); at night: quiet, then the morning ring
  "Diff review": "summary",   // Claude Opus reads a change before release (owner: product, QA built it): suggestions only, so red is its own crash
  "Exploratory walk": "summary",   // Claude Sonnet uses the page on main once a week (owner: product, QA built it): report only, so red is its own crash
  "Visual review": "summary",   // Claude's look at the guardians' screenshots (owner: product): report only, so red is its own crash, never a finding
  "Alert router check": "summary", "ASO check": "summary",   // checks of a push to main: whoever released it fixes it; quiet, then the ledger and the morning triage
  "Live watch": "summary",   // the /live dashboard's own watch (owner: measurement); its findings alert by themselves (live:*)
  "Kit draft": "summary", "Kit visual QA": "summary",   // Claude API packages A5 and B (owner: marketing): drafts and reports only, so red is their own crash
  "Competitor check": "summary",   // monthly, paid call: a crash is told quietly; the strategy thread checks by hand that month
  "Copy audit": "summary",   // weekly, paid call (product): a crash is told quietly; the product thread checks the wording by hand that week
  "Release notes draft": "summary",   // on a pull request that brings a new version, paid call (product): a crash is told quietly; the notes are written by hand as before
};
// a slot run's name ends with its cron line ("Weekly analytics report (20 6 * * 0)", the backup clock's slot check, 3.11.2026): without it
export const noSlot = name => String(name ?? "").replace(/ \((?:[\d*,\/-]+ ){4}[\d*,\/-]+\)$/, "");
// a workflow whose own script tells its failure (under these router keys) and still ends red: failure-alert.yml asks `told` first, so one failure
// is not two messages, while a run that died before its script could tell has no such key and is told as any crash
export const SELF_TOLD = { "Production": ["prod:fail:promote", "prod:fail:access"] };
// a run name "Magazine (data)" takes its workflow's level
export const wfLevel = name => (n => WF_LEVELS[n] ?? WF_LEVELS[n.replace(/ \([^)]*\)$/, "")] ?? "day")(noSlot(name));

// fixed Hebrew text for the morning ring and the Sunday block. Lookup: first two key segments, then the first one.
// {id} = the rest of the key after the family; {ids} = that rest split on "+" and mapped through ids. sect: wait|fail|fyi|none
// ring: a "day" item of this family rings at once, because it waits for Dudu's own hand or hurts users until someone fixes it. true = always,
// a list = only when what follows the family starts with one of these. No ring = the owner thread handles it: quiet, and a fault (sect fail)
// joins the morning ring once it is open for more than a day (the end of the header says why)
const AUTO_ZONES = { a: "לוח ההחלטות", b: "שיווק ותוכן", c: "ניסויי ניסוח", d: "הערות באפליקציה", seo: "SEO" };
export const LABELS = {
  "wf":                  { he: 'הבוט "{id}" נכשל', sect: "fail", ring: ["Production", "Alert daily"] },
  "smoke":               { he: "בדיקת האתר החי מצאה בעיה: {ids}", sect: "fail",
                           ids: { home: "דף הבית", lookup: "בדיקת רכב", magazine: "דף המגזין", applinks: "קישורי האפליקציה",
                                  privacy: "מדיניות הפרטיות", access: "הצהרת הנגישות", model: "דף דגם", sitemap: "מפת האתר", og: "תצוגה מקדימה של קישור השוואה", go: "קישורי הקמפיין (/go/)", carlink: "תצוגה מקדימה של קישור לרכב", forms: "טופסי האתר",
                                  cert: "אישור האבטחה (SSL)", domain: "הדומיין luchit.app", certcheck: "בדיקת אישור האבטחה נכשלה" } },   // mixed smoke keys carry expiry ids
  "expiry":              { he: "צריך לחדש בקרוב: {ids}", sect: "wait", ring: true, ids: { cert: "אישור האבטחה (SSL)", domain: "הדומיין luchit.app", certcheck: "בדיקת אישור האבטחה נכשלה" } },
  "infra":               { he: "שירותי האתר או המכסה: {ids}", sect: "fail",
                           ids: { site: "האתר", api: "שירות ההרשמה (/api)", sitemap: "מפת האתר", "quota-cf": "מכסת Cloudflare מעל 80%", "quota-brevo": "מכסת Brevo מעל 80%",
                                  mail: "שירות המיילים של ההרשמה", store: "דף האפליקציה ב-Google Play", "quota-kv": "מכסת האחסון ב-Cloudflare",
                                  ssl: "ההצפנה שמאחורי Cloudflare", edge: "הגדרות ב-Cloudflare שהשתנו", read: "בדיקה שלא הצליחה לקרוא את הנתון שלה" } },   // ssl, edge, read: infra-watch.mjs, 24.12.2026
  "infra-branches":      { he: "ענפים ישנים במאגר הקוד", sect: "fyi" },
  "infra-repo":          { he: "מאגר הקוד מתקרב לגודל ש-GitHub מבקש לא לעבור", sect: "fail" },   // infra-watch.mjs, level summary: quiet, on Sundays only, and the morning triage sees it
  "guard:core":          { he: "משרד התחבורה שינה עמודה שבדיקת הרכב קוראת", sect: "wait", ring: true },
  "guard:break":         { he: "משרד התחבורה שינה מבנה של מאגר, בניית אנדרואיד עצורה", sect: "wait", ring: true },
  "guard:warn":          { he: "שינוי לא שובר במבנה מאגר של משרד התחבורה", sect: "fyi" },
  "ministry":            { he: "מאגר של משרד התחבורה לא תקין: {ids}", sect: "fail",
                           ids: { active: "רכב פרטי ומסחרי", tech: "היסטוריית מפרט ורישוי", recalls: "ריקולים לפי רכב", modelRecalls: "ריקולים לפי דגם", wltp: "מפרט טכני", owners: "היסטוריית בעלויות" } },   // ids: SETS[].title from datasets.mjs (waiting.mjs)
  "ministry:pulse":      { he: "משרד התחבורה לא ענה, ובדיקות הרכב נכשלו", sect: "fail" },   // ministry-pulse.mjs: the service, not one dataset
  "checker:data-health": { he: "בדיקת בריאות הנתונים קרסה", sect: "fail" },
  "review":              { he: "ביקורת 1–2 כוכבים בגוגל פליי, לענות", sect: "wait", ring: true },
  "review3":             { he: "ביקורת 3 כוכבים בגוגל פליי, כדאי לענות", sect: "wait", ring: true },
  "vitals":              { he: "שיעור {ids} בגוגל פליי מעל סף גוגל", sect: "fail", ids: { crash: "הקריסות", anr: "ה-ANR" } },
  "reviews:error":       { he: "הבדיקה של גוגל פליי לא הצליחה לרוץ", sect: "fail" },
  "seo:error":           { he: "הסיכום השבועי מ-Search Console לא רץ", sect: "fail" },
  "seo:index":           { he: "גוגל הוציא דפים מהאינדקס", sect: "fail" },   // index-guard.mjs via seo-data.mjs (SEO data snapshot)
  "seo":                 { he: "דוח SEO יומי", sect: "none" },
  "mention":             { he: "אזכור חדש של לוחית ברשת", sect: "fyi" },
  "comp":                { he: "בדיקת המתחרים החודשית מצאה שינוי אצל אפליקציה או שירות דומים", sect: "fyi" },
  "comp:needs":          { he: "מה משתמשים מבקשים מאפליקציות דומות החודש", sect: "fyi" },   // competitor-check.mjs, key comp:needs:<YYYY-MM>   // competitor-check.mjs, key comp:<YYYY-MM>
  "copy":                { he: "בדיקת הנוסח השבועית מצאה נקודות בנוסח של האפליקציה והאתר", sect: "fyi" },   // copy-audit.mjs, key copy:<YYYY-MM-DD> (owner: product)
  "notes":               { he: "טיוטה להערות השחרור של {id} מחכה לשרשור המוצר", sect: "fyi" },   // notes-draft.mjs, key notes:<version> (owner: product)
  "seo-auto:blocked":    { he: "שינוי SEO מחכה לאישור שלך ({id})", sect: "wait", ring: true },
  "seo-auto:notice":     { he: "שינוי SEO יעלה לאתר בעוד 24 שעות ({id})", sect: "none" },
  "seo-auto":            { he: "שינוי SEO ({id})", sect: "none" },
  "catalog":             { he: "שמות דגמים חדשים בקטלוג לבדיקה", sect: "wait", done: true },   // catalog-rules.mjs closes it once what it flagged is handled: told
  "catalog:info":        { he: "דגמים חדשים במאגר, הבוחר כבר מציג אותם", sect: "fyi" },   // catalog.yml's 🔵 line: news, not a to-do (Sunday "לידיעה")
  "recalls":             { he: "בדיקת הריקולים היומית מצאה משהו לבדוק", sect: "fail" },   // recall-health.mjs (Model catalogue)
  "recalls:info":        { he: "עדכון ברשימת הריקולים של משרד התחבורה", sect: "fyi" },   // its information lines (🔵): not a problem, so not in the ledger
  "mag:fail":            { he: "כתבת מגזין לא פורסמה, הבדיקות נכשלו: {id}", sect: "wait" },
  "mag:img":             { he: "כתבת מגזין מחכה לתמונה שלה: {id}", sect: "wait" },   // magazine.yml / magazine-launch.yml: held only for its image (Dudu 3.12.2026)
  "mag:launch":          { he: "אות חדש בלוח ההשקות של המגזין: {id}", sect: "fyi" },   // launch-detect.mjs via magazine-launch.yml: a hint only, nothing is written
  "mag:off":             { he: "כתבת מגזין הוסרה: {id}", sect: "fyi" },   // magazine-unpublish.yml, by hand
  "mag":                 { he: "כתבת מגזין פורסמה: {id}", sect: "none" },
  // the publish notice carries the article and its unpublish link (magazine plan approved 23.11.2026): a notice, but told quietly once per
  // article, never only queued; before 6.12 it was queued and never shown anywhere (weekend audit W1-01)
  "mag:pub":             { he: "כתבת מגזין פורסמה: {id}", sect: "none", tell: true },
  "webwatch:rollback":   { he: "האתר הוחזר לגרסה הפשוטה שלו בגלל מהירות, צריך להחליט מתי להחזיר", sect: "wait", ring: true },
  "webwatch:rollback-failed": { he: "החזרה האוטומטית של האתר נכשלה", sect: "fail", ring: true },
  "secrets:missing":     { he: "מפתח שהבוטים צריכים חסר בהגדרות של GitHub", sect: "wait", ring: true, done: true },   // secrets-check.mjs (Alert daily), 24.12.2026; the end is told: whoever pasted it hears that it is in place
  "meta:uptime":         { he: "בדיקת הזמינות ב-Cloudflare לא מדווחת", sect: "fail", ring: true },
  "meta:clock":          { he: "שעון הגיבוי של הבוטים לא מצליח להפעיל בוטים", sect: "fail" },
  "meta:telegram":       { he: "מערך ההתראות בטלגרם לא עבד", sect: "fail", ring: true },
  "weekly:missing":      { he: "הסיכום השבועי לא נשלח", sect: "fail" },
  "workers:refused":     { he: "פריסת Worker נעצרה ומחכה לתיקון: {id}", sect: "fail" },   // a thread fixes it, nothing waits for Dudu (was "wait" until 22.12.2026)
  "workers:rollback":    { he: "פריסת Worker נכשלה בבדיקה: {id}", sect: "fail" },
  "workers:failed":      { he: "פריסת Worker נכשלה: {id}", sect: "fail" },
  "workers:forced":      { he: "קוד שלא היה ב-main הוחלף בפריסה: {id}", sect: "fyi" },
  "ship:done":           { he: "גרסה {id} ב-Alpha, מחכה ל'פרסם' כדי להגיע לכולם", sect: "wait", ring: true },   // play-alpha.mjs summary (Ship tail)
  "ship:notes":          { he: "העלאת גרסה {id} ל-Alpha מחכה להערות שחרור", sect: "wait" },
  "ship:fail":           { he: "העלאה ל-Alpha נכשלה: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין גישה ל-Google Play", github: "הבנייה לא נקראה מ-GitHub" } },
  "ship:dry":            { he: "בדיקה יבשה של העלאת {id} ל-Alpha", sect: "fyi" },
  "listing:done":        { he: "דף החנות ב-Google Play עודכן ונשלח לסקירה", sect: "fyi" },   // play-listing.mjs (Store listing)
  "listing:dry":         { he: "בדיקה יבשה של עדכון דף החנות", sect: "fyi" },
  "listing:fail":        { he: "עדכון דף החנות ב-Google Play נכשל: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין הרשאה לדף החנות", files: "קובץ לא עומד בכללי Play", play: "Google Play לא קיבל את השינוי" } },
  "watch:new":           { he: "קריסה חדשה בגרסה שעלתה לאחרונה", sect: "fail", ring: true },   // release-watch.mjs (Release watch)
  "watch:error":         { he: "המעקב אחרי השחרור לא קרא מ-Google Play", sect: "fail" },
  "safety:done":         { he: "ה-Data safety ב-Google Play עודכן", sect: "fyi" },   // play-data-safety.mjs (Store listing)
  "safety:fail":         { he: "עדכון ה-Data safety ב-Google Play נכשל: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין הרשאה", files: "הקובץ לא תקין", play: "Google Play לא קיבל אותו" } },
  "prod:sent":           { he: "גרסה נשלחה ל-Production", sect: "fyi" },   // play-production.mjs (Production, Release watch)
  "prod:live":           { he: "Google אישרה את הגרסה, והיא עלתה ב-Production", sect: "fyi" },
  "prod:full":           { he: "הגרסה הגיעה ל-100% מהמשתמשים ב-Production", sect: "fyi" },
  "prod:halt":           { he: "ההפצה ב-Production נעצרה בגלל קריסה חדשה", sect: "fail", ring: true },
  "prod:stop":           { he: "הפרסום ל-Production לא נשלח", sect: "fyi" },
  "prod:wait":           { he: "ההפצה ב-Production מחכה לך או ל-Google", sect: "fyi", ring: true },
  "prod:fail":           { he: "הפרסום ל-Production נכשל: {ids}", sect: "fail", ring: ["access", "promote"], ids: { access: "אין הרשאה ל-Production", promote: "השליחה לא הצליחה", auto: "הבדיקה של ההפצה לא הצליחה" } },
  "stl:update":          { he: "הסדרי הפשרה באפליקציה עודכנו", sect: "none" },   // settlements.mjs (Settlements)
  "stl:stuck":           { he: "הבדיקה השבועית של הסדרי הפשרה לא מטפלת ברשימה", sect: "wait" },
  "stl:review":          { he: "הסקירה השבועית של הסדרי הפשרה השאירה פריטים לבדיקה", sect: "wait", tell: true },   // told quietly once at summary level, not only queued (data's word 7.12.2026); settlements-review.mjs (Settlements)
  "truth":               { he: "בדיקת הנתונים היומית מצאה פער מול משרד התחבורה: {ids}", sect: "fail",   // site-data-truth.mjs (Data truth); ids = its GROUPS
                           ids: { page: "איתור הרכב", identity: "פרטי הרכב", status: "סטטוס הרכב", test: "טסט", road: "עלייה לכביש", owners: "בעלויות", km: "ק״מ",
                                  recalls: "ריקולים", settlements: "הסדרי פשרה", tow: "גרירה", specs: "מפרט", mods: "שינויים ברכב", fee: "אגרת רישוי",
                                  price: "מחיר מחירון", value: "שווי", tag: "תג נכה", insight: "תובנות", counts: "ספירת רכבים", message: "מידע חלקי", buyer: "סיכום לקונה", stats: "נתוני הדגם",
                                  dates: "תאריכים", service: "טיפולים", usage: "שווי שימוש", share: "שיתוף" } },
  "truth:fail":          { he: "בדיקת הנתונים היומית לא הצליחה לקרוא מספיק רכבים", sect: "fail" },
  "truth:inv-fail":      { he: "הבדיקה השבועית של מאגרי משרד התחבורה לא הצליחה לקרוא אותם", sect: "fail" },   // data-invariants.mjs: its own key, so a clean daily run does not close it
  "truth:done":          { he: "✅ בוצע · פער בבדיקת הנתונים היומית כבר לא חוזר", sect: "fyi" },   // site-data-truth.mjs: a clean run closes the open truth items
  "truth:quiet":         { he: "בדיקה בבדיקת הנתונים היומית הפסיקה לרוץ", sect: "fyi", done: true },   // site-data-truth.mjs: a field missing from three audits; closes when it runs again
  // deep-audit.mjs (Data truth, monthly); ids = its AREAS. News for the data thread, which turns each real finding into a daily rule: Dudu
  // does nothing, and a month with nothing the rules missed closes it (told, done). Its own family, so a clean daily run does not close it
  "truth:deep":          { he: "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה: {ids}", sect: "fyi", done: true,
                           ids: { identity: "פרטי הרכב", status: "סטטוס הרכב", test: "טסט", road: "עלייה לכביש", owners: "בעלויות", km: "ק״מ", recalls: "ריקולים",
                                  settlements: "הסדרי פשרה", tow: "גרירה", specs: "מפרט", mods: "שינויים ברכב", fee: "אגרת רישוי", price: "מחיר מחירון", value: "שווי",
                                  insight: "תובנות", message: "הודעות", other: "אחר" } },
  "truth:deep-fail":     { he: "הביקורת החודשית העמוקה לא רצה: מעט מדי רכבים", sect: "fail" },   // too few read, or too many dropped for plate-like text
  "truth:inv":           { he: "הבדיקה השבועית של מאגרי משרד התחבורה מצאה חריגה: {ids}", sect: "fail",   // data-invariants.mjs (Data truth, weekly); ids = its CHECKS
                           ids: { fresh: "תאריכי הטסט לא מתעדכנים", tests: "מעט טסטים חדשים", renewal: "טסטים בלי חידוש רישיון", dates: "תאריכי רישיון לא תקינים",
                                  reuse: "מספרים במאגר הפעיל ובמאגר שירד מהכביש", owners: "סוג הבעלות הנוכחי", km: "ק״מ בטסט", hook: "וו גרירה מול נתוני הדגם",
                                  price: "מחירון", wltp: "נתוני דגם", recalls: "רשימת הריקולים לפי רכב", pubcancel: "רכב ציבורי שבוטל לצמיתות",
                                  lend: "מאגרים שמשלימים תאריכים זה לזה", instr: "רכבים בלי הוראת רישום", first: "מועד הטסט הראשון",
                                  words: "מילה או קוד חדשים", filled: "עמודה שהתרוקנה" } },
  "live:stuck":          { he: "הדשבורד /live לא ענה בזמן", sect: "fail" },   // live-watch.mjs (Live watch)
  "live:error":          { he: "הדשבורד /live החזיר שגיאות", sect: "fail" },
  "social:fail":         { he: "פרסום אוטומטי בפייסבוק או באינסטגרם נכשל", sect: "fail", ring: ["token", "notoken"] },   // social-publish.mjs (Social publish)
  "social:missed":       { he: "פוסט מתוזמן לא יצא בזמן ולא פורסם", sect: "fail" },
  "social:unsure":       { he: "לא ברור אם סטורי עלה לאינסטגרם", sect: "fyi", ring: true },
  "social:held":         { he: "פוסט מתוזמן מחכה לגרסה חדשה בגוגל פליי", sect: "fyi" },
  "social:done":         { he: "עלה תוכן חדש בפייסבוק או באינסטגרם", sect: "none" },
  "social:remind":       { he: "תזכורת: לתזמן את תוכן השבוע בטיקטוק", sect: "wait", ring: true },
  "social:check":        { he: "החיבור לפייסבוק ולאינסטגרם נבדק", sect: "none" },
  "kitqa":               { he: "הבדיקה הוויזואלית מצאה בערכה השבועית בעיה בכלל ברזל (לוחית רישוי או תג Google Play)", sect: "fail" },   // kit-qa.mjs (marketing, M33)
  "exp":                 { he: "ניסוי הסתיים, והוריאנט המנצח נשמר: {ids}", sect: "fyi" },   // analytics/experiments.py (Experimenter)
  // autopilot (strategy/autopilot-rules.md, Dudu 25.10): key auto:<what>:<zone>. done = level "summary", today "silent" ("✅ בוצע · <area>");
  // revert = level "day", loud (the one loud message of safety limit 5); mode = the kill switch ("עצור אוטומציה" / "הפעל אוטומציה"), silent
  "auto:done":           { he: "✅ בוצע · שינוי אוטומטי ב{ids}", sect: "fyi", ids: AUTO_ZONES },
  "auto:revert":         { he: "שינוי אוטומטי ב{ids} בוטל, כי מדד הבקרה ירד", sect: "fail", ring: true, ids: AUTO_ZONES },
  "auto:mode":           { he: "מצב האוטומציה השתנה: {ids}", sect: "fyi", ids: { observe: "הכל במצב צפייה בלבד", restore: "המצבים הקודמים חזרו" } },
  "pipe":                { he: "בדיקת צנרת האנליטיקה מצאה בעיה: {ids}", sect: "fail",   // pipe-canary.mjs (Web watch); ids = its checks
                           ids: { web: "אירועים מהאתר", app: "אירועים מהאפליקציה", errors: "קפיצה בשגיאות קוד", ga: "אין נתונים ב-GA4" } },
  "relguard":            { he: "גרסה חדשה מחוץ לסף אחרי השחרור: {id}", sect: "fail" },   // release-guard.mjs (Release guard); id = version-dN
  "relguard:ok":         { he: "גרסה חדשה בטווח אחרי השחרור: {id}", sect: "none" },
  "relguard:thin":       { he: "אין מספיק נתונים לבדיקת גרסה אחרי השחרור: {id}", sect: "none" },
  "zonea":               { he: "בדיקות רכב מחוץ לסף (כשלים או איטיות)", sect: "fail" },   // release-guard.mjs zone A daily, key zonea:<kind>:spell (one per spell); the
  "zonea:fail":          { he: "יותר מדי בדיקות רכב נכשלו", sect: "fail" },              // headline also names the end ("חזר לתקין: ..."), so it carries
  "zonea:slow":          { he: "יותר מדי בדיקות רכב היו איטיות", sect: "fail" },         // no "yesterday" and no raw date
  "zonea:fail+slow":     { he: "יותר מדי בדיקות רכב נכשלו או היו איטיות", sect: "fail" },
  // bots that use the Claude API (Dudu 28.10, monthly API credit): key ai:<bot>, level summary, when a bot could not reach the API and went on
  // without it; that bot's next good call closes its own key (resolve(["ai:<bot>"]), never the bare "ai", which would close the others').
  // ai:key, level day: the key or the credit is the cause (401, 403, credit balance too low), so Dudu has to act; any bot's good call closes it
  // stl was the settlements news reader's id before 29.11 (now stlnews: closing "ai:stl" by prefix also closed ai:stlrev); kept so a line still open shows its name
  "ai":                  { he: "בוט שנעזר ב-Claude לא הצליח לפנות אליו והמשיך בלעדיו: {ids}", sect: "fail",
                           ids: { themes: "הסיכום השבועי של הביקורות", triage: "ההכנה לבדיקת הבוקר", advisor: "מבחן היועץ הטכני", recalls: "הסברי הריקולים", shots: "עין שנייה על צילומי המסך",
                                  names: "התאמת שמות הדגמים", mag: "כתבות המגזין", comp: "בדיקת המתחרים החודשית", copy: "בדיקת הנוסח השבועית", notes: "טיוטת הערות השחרור",
                                  anomalies: "סקירת החריגות בדוח השבועי", stlnews: "קריאת החדשות על הסדרי הפשרה", stl: "קריאת החדשות על הסדרי הפשרה", stlrev: "הסקירה השבועית של הסדרי הפשרה",
                                  audit: "הביקורת החודשית העמוקה", cause: "שורת הסיבה בהתראת כשל", mail: "טיוטות התשובה למיילים",
                                  noise: "הסקירה השבועית של ההתראות", "ceo-read": "הקריאה השנייה של המדדים השבועיים",
                                  guard: "העין השנייה על שומר הגרסאות", kitdraft: "טיוטת ערכת התוכן השבועית", kitqa: "הבדיקה הוויזואלית של ערכת התוכן",
                                  diff: "בדיקת הקוד לפני שחרור", walk: "הסיור השבועי באפליקציה" } },
  "ai:key":              { he: "מפתח ה-Claude API לא עובד או שהקרדיט נגמר, והבוטים ממשיכים בלעדיו", sect: "fail", ring: true },
  // ai-usage.mjs (ops 1.11): the bots' spend crossed 80% of this credit cycle (the grant to 20.11.2026, then monthly from the 20th; ai-usage.mjs GRANTS); news, not a fault
  "ai:spend":            { he: "הבוטים השתמשו ב-80% מקרדיט ה-Claude API של המחזור", sect: "fyi" },
  "ai:spend95":          { he: "הבוטים השתמשו ב-95% מקרדיט ה-Claude API של המחזור", sect: "fyi" },   // data's credit plan, Dudu 20.11.2026 "כן, שחרר"
  // diff review (Dudu 1.11, credit package A): a review of a branch found a high point; product reads the report and decides, nothing waits on it
  "code":                { he: "בדיקת הקוד לפני שחרור מצאה נקודות לבדוק: {id}", sect: "fyi" },
  // exploratory walk (Dudu 1.11, credit package B): the week's walk noted something high; the QA thread checks it before anything changes
  "walk":                { he: "הסיור השבועי באפליקציה מצא דברים לבדוק ({id})", sect: "fyi" },
  // ceo-notify.yml (ops, Dudu 1.11.2026 22:38 UTC via the CEO thread): the CEO page has a new monthly report or weekly review; key ceo:<kind>:<date>
  "ceo:report":          { he: "הדוח החודשי של המנכ\"ל מוכן", sect: "fyi", ring: true },
  "ceo:weekly":          { he: "הסקירה השבועית של המנכ\"ל מוכנה", sect: "fyi", ring: true },
  // km-history.mjs (data, 24.11.2026): the private odometer archive, a step of vanished.yml
  "km:token":            { he: "ארכיון הק\"מ: אין גישה למאגר הפרטי (הטוקן חסר או פג)", sect: "wait", ring: true },
  "km:fail":             { he: "ארכיון הק\"מ לא נשמר בריצה הזאת", sect: "fail" },
  "km:done":             { he: "✅ בוצע · ארכיון הק\"מ התחיל", sect: "fyi" },
  // vanished.mjs (data, 24.12.2026): GitHub dropped the bot's cache and the list came back from the private copy; the copy itself was not written
  "vanished:state":      { he: "✅ בוצע · רשימת הרכבים שנעלמו שוחזרה", sect: "fyi" },
  "vanished:copy":       { he: "העותק של רשימת הרכבים שנעלמו לא נשמר", sect: "fail" },
};
// key stems of every call site (spec 10.1, GitHub side); the selftest checks each has a real label and that the call sites use no other
export const FAMILIES_IN_USE = [
  "wf", "smoke", "expiry", "infra", "infra-branches", "infra-repo", "guard:core", "guard:break", "guard:warn", "ministry", "checker:data-health",
  "review", "review3", "vitals", "reviews:error", "seo:daily", "seo:nodata", "seo:error", "seo:index", "mention", "comp", "comp:needs", "copy", "notes",
  "seo-auto:blocked", "seo-auto:wait", "seo-auto:notice", "seo-auto:done", "catalog", "catalog:info", "recalls", "recalls:info", "mag:pub", "mag:fail", "mag:img", "mag:launch", "mag:off",
  "webwatch:rollback", "webwatch:rollback-failed", "meta:uptime", "meta:clock", "secrets:missing", "weekly:missing", "workers:refused", "workers:rollback", "workers:failed", "workers:forced",
  "ship:done", "ship:notes", "ship:fail", "ship:dry", "listing:done", "listing:dry", "listing:fail",
  "watch:new", "watch:error", "safety:done", "safety:fail", "prod:sent", "prod:live", "prod:full", "prod:halt", "prod:stop", "prod:wait", "prod:fail",
  "stl:update", "stl:stuck", "stl:review", "truth", "truth:fail", "truth:done", "truth:inv", "truth:inv-fail", "truth:quiet", "truth:deep", "truth:deep-fail", "live:stuck", "live:error", "pipe",
  "social:fail", "social:missed", "social:unsure", "social:held", "social:done", "social:remind", "social:check", "kitqa", "exp", "auto:done", "auto:revert", "auto:mode",
  "relguard", "relguard:ok", "relguard:thin", "zonea", "ai", "ai:key", "ai:spend", "ai:spend95", "code", "walk", "ceo:report", "ceo:weekly", "km:token", "km:fail", "km:done", "vanished:state", "vanished:copy",
];

const TODAY = ["loud", "silent", "none"];
const ACTIONS = ["loud", "night", "remind", "remind-night", "quiet", "deduped", "queued", "logged", "legacy", "failed", "ring", "fixed"];
const NIGHT = "\n\n🌙 נשלח בשקט כי עכשיו לילה. צלצול תזכורת יגיע בבוקר.";
const QUIET_NOTE = "\n\n🔕 נשלח בשקט כי לא צריך אותך כרגע. בבוקר יגיע סיכום של כל תקלות היממה ומה קרה עם כל אחת.";
// the to-do line of a "day" item that does not ring: a thread's to-do, and a fault that its owner thread fixes
const SOFT_WAIT = "👌 לא צריך לעשות כלום: השרשור האחראי מקבל את זה בבדיקת הבוקר.", SOFT_FAIL = SOFT_WAIT + " אם זה עדיין פתוח אחרי יממה, יגיע צלצול בבוקר.";
const TELL_MS = 72 * 36e5, LEDGER_MS = 864e5, LEDGER_CAP = 12;   // an outcome is told for a problem seen in the last 72 h; the ledger covers 24 h
// the tag line's area of a key (tg-text.mjs AREAS), by its first segment
const AREA = { wf: "בוטים", meta: "בוטים", auto: "בוטים", smoke: "אתר", infra: "אתר", expiry: "אתר", workers: "אתר", webwatch: "אתר",
  guard: "נתונים", ministry: "נתונים", checker: "נתונים", truth: "נתונים", km: "נתונים", stl: "נתונים", catalog: "נתונים", recalls: "נתונים",
  seo: "SEO", "seo-auto": "SEO", mag: "SEO", mention: "שיווק", comp: "שיווק", copy: "אפליקציה", notes: "חנות Google Play", social: "שיווק", kitqa: "שיווק", review: "ביקורות", review3: "ביקורות", reviews: "ביקורות",
  vitals: "אפליקציה", watch: "אפליקציה", ship: "חנות Google Play", listing: "חנות Google Play", safety: "חנות Google Play", prod: "חנות Google Play",
  live: "מדידה", pipe: "מדידה", relguard: "מדידה", zonea: "מדידה", weekly: "מדידה", exp: "מדידה" };
const areaOf = key => AREA[String(key).split(":")[0]] || "בוטים";
const EMPTY = '{"v":1,"items":{},"hb":{},"log":[]}';

// injectable I/O: the selftest swaps these (mocked fetch, fixed clock, scaled timers, captured stdout)
const IO = { env: process.env, fetch: (u, o) => fetch(u, o), now: () => Date.now(), scale: 1, out: s => process.stdout.write(s + "\n"), err: s => process.stderr.write(s + "\n") };
const ms = x => Math.max(1, Math.round(x * IO.scale));
const sleep = (x, dl) => new Promise(r => {   // ends early when dl aborts
  if (dl?.aborted) return r();
  const done = () => { clearTimeout(t); dl?.removeEventListener("abort", done); r(); }, t = setTimeout(done, ms(x));
  dl?.addEventListener("abort", done);
});
const iso = t => new Date(t).toISOString();
const t0 = s => (typeof s === "string" ? Date.parse(s) : NaN);
const rank = l => LEVELS.indexOf(l);
const J = s => { try { return JSON.parse(s); } catch { return null; } };
export const h12 = s => createHash("sha1").update(String(s)).digest("hex").slice(0, 12);
const strip = t => String(t).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const cap = t => (t.length > 4000 ? t.slice(0, 3993) + "…(קוצר)" : t);
const isDry = env => env.DRY_RUN === "1" || env.DRY === "1";

// ---- time (Intl only, no fixed offsets) ----
export function isDaytime(d = new Date()) {
  const h = +new Intl.DateTimeFormat("en-GB", { timeZone: QUIET.tz, hour: "2-digit", hourCycle: "h23" }).format(d);
  return h >= QUIET.dayStart && h < QUIET.dayEnd;
}
const parts = d => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: QUIET.tz, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(d).map(p => [p.type, p.value]));
export function ilTime(d = new Date()) { const p = parts(d); return `${p.day}.${p.month} ${p.hour}:${p.minute}`; }   // "DD.MM HH:MM"
const ilDate = d => { const p = parts(d); return `${p.year}-${p.month}-${p.day}`; };
const hhmm = d => { const p = parts(d); return `${p.hour}:${p.minute}`; };

// ---- keys, links, labels ----
// public logs and the public branch carry keys, so a key never holds names, numbers or text
export function validKey(k) {
  if (typeof k !== "string" || k.length > 120 || k.includes("@")) return false;
  if (!/^[a-z][a-z0-9-]*(:[A-Za-z0-9 ()._+\-]{1,80}){0,3}$/.test(k)) return false;
  return k.split(":").every(s => (/^[0-9a-f]{7,16}$/i.test(s) && /[a-f]/i.test(s)) ||   // a hash or short sha (at least one letter: an all-digit run is a number)
    !/\d{5,}/.test(s.replace(ISO_DATE, "-").replace(/(\d)[ ()._+\-]+(?=\d)/g, "$1")));    // no 5+ digit run, separators ignored (76-543-21, 050 123 4567, 12.500)
}
const ISO_DATE = /(?<!\d)20\d\d-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?(?!\d)/g;   // 2026-10 and 2026-10-18 in keys like mag:pub:2026-10-18-x
const decoded = u => { try { return decodeURIComponent(u); } catch { return "@"; } };   // undecodable counts as unsafe
const cleanLinks = l => (Array.isArray(l) ? l : [l]).filter(u => typeof u === "string" && u.startsWith("https://") && u.length <= 300 &&
  !/@|%40/i.test(u + decoded(u)) && !/\s/.test(u)).slice(0, 3);
const family = key => { const s = String(key).split(":"), two = s.slice(0, 2).join(":"); return s.length > 1 && LABELS[two] ? two : LABELS[s[0]] ? s[0] : null; };
// Hebrew bot names for the "wf" family (bot-names.json, shared with tg-text.mjs); a sparse checkout without the file keeps the English name
let BOT_HE = {};
try { BOT_HE = JSON.parse(fs.readFileSync(new URL("./bot-names.json", import.meta.url), "utf8")); } catch {}
const PART_HE = { data: "נתונים", monthly: "חודשי", newsletter: "ניוזלטר" };
const botHe = n => BOT_HE[n] || n.replace(/^(.*) \(([^)]+)\)$/, (m, a, b) => (BOT_HE[a] ? `${BOT_HE[a]} (${PART_HE[b] || b})` : m));
export function label(key) {
  const f = family(key);
  if (!f && /^magazine-/.test(key)) return { he: "ניוזלטר המגזין נשלח או מחכה ב-Brevo", sect: "fyi" };   // newsletter.mjs keys its campaign name
  if (!f) return { he: "התראה: " + key, sect: "fyi" };
  const L = LABELS[f], id0 = String(key).split(":").slice(f.split(":").length).join(":"), id = f === "wf" ? botHe(id0) : id0;
  return { he: (id ? L.he : L.he.replace(/: \{ids\}$/, "")).replace("{ids}", id.split("+").map(x => (L.ids && L.ids[x]) || x).join(", ")).replace("{id}", id), sect: L.sect, ...(L.done ? { done: true } : {}), ...(L.tell ? { tell: true } : {}) };
}
// does a "day" item of this key ring at once? A key without a label does: better a ring too many than a new alert nobody hears
export function rings(key) {
  const f = family(key), r = f && LABELS[f].ring;
  if (!f) return true;
  const id = String(key).split(":").slice(f.split(":").length).join(":");
  return Array.isArray(r) ? r.some(p => id.startsWith(p)) : r === true;
}
// one log entry; he/sc = the key's fixed headline and section (never the caller's text), so /live can list what reached Telegram
const logEntry = (t, k, lv, a, td, sh) => { const L = label(k); return { t, k, lv, a, td, sh, he: L.he, sc: L.sect }; };
export function routed(level, env = process.env) {
  const r = String(env.ALERT_ROUTE || "").split(",").map(s => s.trim().toLowerCase());
  return LEVELS.includes(level) && (r.includes("all") || r.includes(level));
}
const srcName = env => { const s = String(env.GITHUB_WORKFLOW || "").replace(/[^\w ()._+\-]/g, "").slice(0, 80); return /\d{5,}/.test(s) ? "" : s; };

// ---- network: every request has its own timeout and reads its body inside it; dl = the call's deadline signal ----
async function req(url, o, t, dl) {
  const c = new AbortController(), stop = () => c.abort(), timer = setTimeout(stop, ms(t));
  dl?.addEventListener("abort", stop);
  try {
    if (dl?.aborted) throw new Error("deadline");
    const r = await IO.fetch(url, { ...o, signal: c.signal });
    return { ok: r.ok, status: r.status, text: await r.text() };
  } finally { clearTimeout(timer); dl?.removeEventListener("abort", stop); }
}
const repo = () => IO.env.GITHUB_REPOSITORY || "ddsabag/vehicle-app";
const gh = (method, path, body, dl, t = 8000) => req(`https://api.github.com/repos/${repo()}${path}`, { method, headers: {
  authorization: "Bearer " + IO.env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "luchit-alert",
  ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }, t, dl);

// Telegram: 10 s per try, 2 tries 1 s apart (a 429 retry_after up to 10 s is honoured); a 400 on HTML entities is retried once as plain text.
// The deadline is checked before each try only, so a send in flight is never cut (cutting it could deliver and still look failed);
// once it has fired, the retry wait is skipped.
async function tg(text, { silent = false, plain = false } = {}, dl) {
  const env = IO.env;
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  let t = cap(String(text)), html = !plain;
  for (let i = 0; i < 2; i++) {
    if (dl?.aborted) return false;
    let wait = 1000;
    try {
      const r = await req(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: t, disable_web_page_preview: true, disable_notification: silent, ...(html ? { parse_mode: "HTML" } : {}) }) }, 10000);
      if (r.ok) return true;
      if (r.status === 400 && html && /can't parse entities/i.test(r.text)) { html = false; t = cap(strip(text)); i--; continue; }
      if (r.status === 429) wait = Math.min(+(J(r.text)?.parameters?.retry_after) || 1, 10) * 1000;
      else if (r.status < 500) return false;   // 401/403/400: a retry cannot help
    } catch { /* timeout or network: retry */ }
    if (!i) await sleep(wait, dl);
  }
  return false;
}
// Brevo email to Dudu's own inbox; only when BREVO_API_KEY is in the environment
async function mail(subject, text, links, dl) {
  const key = IO.env.BREVO_API_KEY;
  if (!key || dl?.aborted) return false;
  try {
    const r = await req("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: EMAIL_FROM, to: [{ email: EMAIL_TO }], subject, textContent: strip(text) + "\n" + cleanLinks(links).join("\n") }) }, 10000);
    return r.ok;
  } catch { return false; }
}

// ---- state I/O (own CAS helper; flash.mjs is not used) ----
const okState = s => s && typeof s === "object" && !Array.isArray(s) && s.items && typeof s.items === "object" && !Array.isArray(s.items);
const norm = s => ({ v: 1, items: s.items, hb: s.hb && typeof s.hb === "object" ? s.hb : {},   // entries from before he/sc get them on read
  log: Array.isArray(s.log) ? s.log.map(e => e && typeof e === "object" && !("he" in e) && validKey(e.k) ? logEntry(e.t, e.k, e.lv, e.a, e.td, e.sh) : e) : [] });
// {data, sha} | {missing: true} | null (read error, bad JSON, wrong shape)
async function getFile(file, dl) {
  const r = await gh("GET", `/contents/${file}?ref=${STATE.branch}`, null, dl);
  if (r.status === 404) return { missing: true };
  if (!r.ok) return null;
  const j = J(r.text), data = j && typeof j.content === "string" ? J(Buffer.from(j.content, "base64").toString("utf8")) : null;
  if (file === STATE.file ? !okState(data) : !data) return null;
  return { data: file === STATE.file ? norm(data) : data, sha: j.sha };
}
// orphan branch holding only an empty state.json; a 422 because another run created it first is fine
async function ensureBranch(dl) {
  const ref = await gh("GET", `/git/ref/heads/${STATE.branch}`, null, dl);
  if (ref.status !== 404) return;
  const tree = await gh("POST", "/git/trees", { tree: [{ path: STATE.file, mode: "100644", type: "blob", content: EMPTY }] }, dl);
  if (!tree.ok) return;
  const commit = await gh("POST", "/git/commits", { message: "alert state", tree: J(tree.text)?.sha, parents: [] }, dl);
  if (!commit.ok) return;
  await gh("POST", "/git/refs", { ref: "refs/heads/" + STATE.branch, sha: J(commit.text)?.sha }, dl);
}
// GET (sha) -> pure change(copy) -> PUT with the sha; 409/422 re-read and re-apply, up to `tries`. change returns null for "nothing to write".
// Returns {s, wrote} or null. Never throws.
async function cas(file, change, { tries = 4, dl } = {}) {
  if (!IO.env.GITHUB_TOKEN) return null;
  let made = false;
  try {
    for (let i = 0; i < tries; i++) {
      if (dl?.aborted) return null;
      if (i) await sleep(300 + Math.random() * 1200);
      let g = await getFile(file, dl);
      if (g?.missing && !made) { made = true; await ensureBranch(dl); g = await getFile(file, dl); }
      if (!g) return null;
      const cur = g.missing ? (file === STATE.file ? J(EMPTY) : {}) : g.data, next = change(structuredClone(cur));
      if (next === null) return { s: cur, wrote: false };
      const w = await gh("PUT", `/contents/${file}`, { message: "alert " + file, branch: STATE.branch,
        content: Buffer.from(JSON.stringify(next)).toString("base64"), ...(g.sha ? { sha: g.sha } : {}) }, dl);
      if (w.ok) return { s: next, wrote: true };
      if (w.status !== 409 && w.status !== 422) return null;
    }
  } catch { /* timeout, abort, network */ }
  return null;
}
// state as read (404 = empty), or null when it cannot be read; used by waiting.mjs
export async function readState(dl) {
  if (!IO.env.GITHUB_TOKEN) return null;
  try { const g = await getFile(STATE.file, dl); return !g ? null : g.missing ? J(EMPTY) : g.data; } catch { return null; }
}

// ---- pure decision and state change ----
const newEpisode = (it, lv, fresh, now) => !it || !it.open || !!fresh || !(now - t0(it.last) <= IDLE_MS) || rank(lv) > rank(it.lv);
// the same open problem: nobody closed it, and it was seen in the last 72 h. A new episode of it is told again, but it keeps its start and its count
const goesOn = (it, now) => !!it && it.open !== false && now - t0(it.last) <= TELL_MS;
// would-action against a state: logged|queued|quiet|deduped|loud|remind|night|remind-night, or legacy when a backstop gate is not met
export function decide(s, lv, key, fresh, now, day) {
  const it = s.items[key], hb = s.hb || {}, ep = newEpisode(it, lv, fresh, now);
  if (lv === "silent" || lv === "summary") {
    // a problem is never only logged or queued: one quiet message per episode, no reminders (the morning ledger shows how it ended)
    // a notice marked "tell" (the magazine's publish notice) is sent quietly once per episode too
    if (label(key).sect === "fail" || label(key).tell) return { a: ep || !it.sent ? "quiet" : "deduped", ep };
    return { a: !(now - t0(hb.summaryAt) <= GATE_SUMMARY_MS) ? "legacy" : lv === "silent" ? "logged" : "queued", ep };
  }
  // what the threads handle by themselves: one quiet message per episode at any hour, no reminder of its own; the morning ring takes a fault once
  // it is open for more than a day. That ring is the daily job's, so when the job has not run lately the item rings as if its label said so
  if (lv === "day" && !rings(key) && now - t0(hb.dailyAt) <= GATE_NIGHT_MS) return { a: ep || !it.sent ? "quiet" : "deduped", ep, soft: true };
  let remind = false;
  if (!ep && it.sent) { if (now - t0(it.sent) >= REMIND_MS) remind = true; else return { a: "deduped", ep }; }
  if (lv === "critical" && !remind) return { a: "loud", ep, email: true };
  if (day) return { a: remind ? "remind" : "loud", ep, remind };
  if (!(now - t0(hb.dailyAt) <= GATE_NIGHT_MS)) return { a: "legacy", ep };
  return { a: remind ? "remind-night" : "night", ep, remind, night: true };
}
// o: {key, level, now, fresh, links, src, today, outcome}; count = this occurrence (n++, last); set = {sent, pend}; a/sh = log entry
function apply(s, o, { count = true, a = null, sh = 0, set = null } = {}) {
  const now = iso(o.now);
  if (count) {
    const old = s.items[o.key], ep = newEpisode(old, o.level, o.fresh, o.now);
    const on = goesOn(old, o.now);
    const it = ep ? { lv: o.level, u: [], first: (on && old.first) || now, last: now, n: (on && old.n) || 0, sent: null, pend: (old?.open !== false && old?.pend) || null, open: true } : { ...old };   // a closed one's night pointer is over
    it.n = (it.n || 0) + 1; it.last = now; it.open = true;
    if (rank(o.level) > rank(it.lv)) it.lv = o.level;
    if (o.src) it.src = o.src;
    if (o.links.length) it.u = o.links;
    if (o.outcome) Object.assign(it, { open: false, out: o.outcome, outAt: now });   // a problem that is already over (a self-repair)
    s.items[o.key] = it;
  }
  if (set && s.items[o.key]) Object.assign(s.items[o.key], set);
  if (a) s.log = [...s.log, logEntry(now, o.key, o.level, a, o.today, sh)].slice(-600);
  return s;
}
// best-effort record after (or, from the CLI, before) a legacy send: one GET and one PUT, no retry, 10 s. Returns the logged action.
async function record(o, a, delivered, sh, counted = false) {
  if (!IO.env.GITHUB_TOKEN) return a || "";
  const c = new AbortController(), timer = setTimeout(() => c.abort(), ms(10000));
  let would = a || "";
  try {
    await cas(STATE.file, s => {
      would = a || (o.outcome ? "quiet" : decide(s, o.level, o.key, o.fresh, o.now, isDaytime(new Date(o.now))).a);
      return apply(s, o, { count: !counted, a: would, sh, set: delivered && o.today !== "none" ? { sent: iso(o.now) } : null });
    }, { tries: 1, dl: c.signal });
  } finally { clearTimeout(timer); }
  return would;
}

// the text of a "day" item that does not ring: for information, and its to-do (written for Dudu when it still rang) says that a thread has it.
// A sender that already says there is nothing to do keeps its own words, and so does a piece of news
export function softText(text, key) {
  const t = String(text).replace(/🟠 לטיפול היום|🔴 דחוף/, "🔵 לידיעה"), todo = { fail: SOFT_FAIL, wait: SOFT_WAIT }[label(key).sect];
  if (!todo || /👌|👉 מה לעשות: כלום/.test(t)) return t;
  let n = 0;
  const out = t.replace(/\n?👉[^\n]*/g, m => (n++ ? "" : (m[0] === "\n" ? "\n" : "") + todo));
  return n ? out : out + "\n" + todo;
}
// ---- routed path; returns {delivered, action} or {legacy: true, delivered?, action, after?} ----
async function route(o, text, opts, dl, st) {
  if (!IO.env.GITHUB_TOKEN) return { legacy: true, action: "legacy" };
  const g = await readState(dl);
  if (!g) return { legacy: true, action: "legacy" };
  const d = o.outcome ? { a: "quiet", ep: true } : decide(g, o.level, o.key, o.fresh, o.now, isDaytime(new Date(o.now)));
  if (d.a === "legacy") return { legacy: true, action: "legacy", after: r => record(o, "legacy", r, 0) };
  if (d.a === "logged" || d.a === "queued" || d.a === "deduped") {   // the write is the action: a failed write -> legacy
    const w = await cas(STATE.file, s => apply(s, o, { a: d.a }), { dl });
    return w ? { delivered: true, action: d.a } : { legacy: true, action: "legacy" };
  }
  let counted = false;
  if (d.night) {   // the morning-ring pointer is written first; a failed write -> legacy (loud, as today)
    if (!await cas(STATE.file, s => apply(s, o, { a: d.a, set: { pend: iso(o.now) } }), { dl })) return { legacy: true, action: "legacy" };
    counted = true;
  }
  const it = g.items[o.key];
  const body = (d.remind ? `🔁 תזכורת: זה עדיין קורה (מאז ${ilTime(new Date(t0(it.first) || o.now))}, ${(it.n || 0) + 1} פעמים)\n\n` : "") + (d.soft ? softText(text, o.key) : text) +
    (d.night ? NIGHT : d.a === "quiet" && !o.outcome && !d.soft ? QUIET_NOTE : "");
  const sent = tg(body, { silent: !!d.night || d.a === "quiet", plain: o.plain }, dl).then(ok => { if (ok && !st.ok) { st.ok = true; st.action = d.a; opts.onSent?.(d.a); } return ok; });
  st.inflight = sent;
  const subject = "🔴 לוחית: " + label(o.key).he;
  const [ok, mailed] = await Promise.all([sent, d.email ? mail(subject, text, o.links, dl) : false]);
  if (ok) {   // send first, then write; a failed write is only logged (the next occurrence may duplicate, nothing is lost)
    const w = await cas(STATE.file, s => apply(s, o, { count: !counted, a: counted ? null : d.a, set: { sent: iso(o.now), ...(d.night ? {} : { pend: null }) } }), { dl });
    return { delivered: true, action: d.a + (w ? "" : " unsaved") };
  }
  // Telegram failed after retries: Brevo email (critical already sent one in parallel), then legacy as a last try
  const em = d.email ? mailed : await mail(subject, text, o.links, dl);
  return { legacy: true, delivered: em, action: "failed", after: r => record(o, "failed", r, 0, counted) };
}

// alert(level, key, text, link, {today, legacy, plain, fresh, levels, outcome}) -> {delivered, action}. Never throws on its own (legacy's exceptions
// propagate). outcome "self": the problem is already over (failure-alert's self-repair): one quiet message, recorded closed.
// Logs exactly one line "alert <key> <level> -> <action>": never text, links or numbers.
export async function alert(level, key, text, link = "", opts = {}) {
  const env = IO.env, legacy = opts.legacy, all = Array.isArray(opts.levels) && opts.levels.length ? opts.levels : [level];
  let said = false;
  const say = a => { if (said) return; said = true; IO.out(validKey(key) ? `alert ${key} ${LEVELS.includes(level) ? level : "invalid-level"} -> ${a}` : `alert <invalid-key> -> ${a}`); };
  opts = { ...opts, onSent: a => { say(a); opts.onDone?.(a); } };
  const runLegacy = async () => (typeof legacy === "function" ? await legacy() : false);
  if (isDry(env) || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || !validKey(key) || !LEVELS.includes(level) || !all.every(l => LEVELS.includes(l))) {
    say("legacy");
    return { delivered: await runLegacy(), action: "legacy" };
  }
  const o = { level, key, now: IO.now(), fresh: !!opts.fresh, links: cleanLinks(link), src: srcName(env), today: TODAY.includes(opts.today) ? opts.today : "loud", plain: !!opts.plain,
    outcome: opts.outcome === "self" ? "self" : null };
  if (!all.every(l => routed(l, env))) {   // SHADOW: today's send, plus a record of what the router would have done
    // the CLI records before the caller's send and never learns its result, so it leaves `sent` unset (worst case one duplicate at switch-on)
    if (opts.cli) { const w = await record(o, null, false, 1); say("shadow:" + (w || "unrecorded")); return { delivered: await runLegacy(), action: "legacy" }; }
    const r = await runLegacy();
    const w = await record(o, null, r, 1);
    say("shadow:" + (w || "unrecorded"));
    return { delivered: r, action: "shadow:" + (w || "unrecorded") };
  }
  // routed: the whole call races DEADLINE_MS; before any send that means legacy, after a send that send's result
  const ac = new AbortController(), st = { ok: false, action: null, inflight: null };
  const timer = setTimeout(() => ac.abort(), ms(DEADLINE_MS));
  let res;
  try {
    const p = route(o, text, opts, ac.signal, st).catch(() => (st.ok ? { delivered: true, action: st.action } : { legacy: true, action: "legacy" }));
    const late = new Promise(r => ac.signal.addEventListener("abort", () => r(null), { once: true }));
    res = await Promise.race([p, late]);
    if (res === null) {
      if (!st.ok && st.inflight) await Promise.race([st.inflight.catch(() => false), sleep(10000)]);   // a fetch that ignores its signal still ends here
      res = st.ok ? { delivered: true, action: st.action } : { legacy: true, action: "legacy" };
    }
  } finally { clearTimeout(timer); }
  if (!res.legacy) { say(res.action); return { delivered: true, action: res.action }; }
  say(res.action);
  const r = await runLegacy();
  if (res.after) await res.after(r);
  return { delivered: res.delivered || r, action: res.action };
}

// how a closed problem ended, in one quiet plain message: wf = the run name when a green run of that workflow closed it (`recovered`)
function outcomeText(rows, wf, link) {
  const at = it => ilTime(new Date(t0(it.sent) || t0(it.first))), head = `✅ בוצע · ${areaOf(rows[0][0])}`, none = "👌 לא צריך לעשות כלום.";
  if (wf) return [head, `הבוט "${botHe(wf)}" רץ שוב בהצלחה`, `ההתראה עליו נשלחה ב-${at(rows[0][1])}, וההרצה הזו עברה.`, none,
    ...cleanLinks(link).slice(0, 1).map(u => "🔗 " + u)].join("\n");
  const todo = ([k]) => label(k).sect !== "fail";   // a to-do whose end is news (label done) was handled, not repaired
  if (rows.length === 1) return [head, ...(todo(rows[0]) ? [`טופל: ${label(rows[0][0]).he}`, `הבדיקה הבאה אישרה שזה טופל. ההתראה על זה נשלחה ב-${at(rows[0][1])}.`]
    : [`חזר לתקין: ${label(rows[0][0]).he}`, `הבדיקה הבאה עברה. ההתראה על זה נשלחה ב-${at(rows[0][1])}.`]), none].join("\n");
  return [head, rows.some(todo) ? `טופלו (${rows.length}):` : `חזרו לתקינות (${rows.length}):`, ...rows.map(([k, it]) => `• ${label(k).he} (התראה מ-${at(it)})`), none].join("\n");
}
// close the open items that match, outcome "fixed": one read, at most one write, 8 s, never throws. The problems among them (sect fail) seen
// in the last 72 h that were announced (any of them when a green run closed its own failure) are told in ONE quiet message after the write,
// and so is a to-do whose label says its end is news (done: its alert promised Dudu an update), unless the caller tells it its own way
// (tell false: the items are still closed with their outcome, for the morning ledger). Other to-dos (a version waiting for "פרסם", a
// renewal) close untold: whoever acts on them already knows.
async function closeItems(match, { wf = "", link = "", tell = true } = {}) {
  const env = IO.env;
  if (isDry(env) || !env.GITHUB_TOKEN) return 0;
  const c = new AbortController(), timer = setTimeout(() => c.abort(), ms(8000)), now = IO.now();
  const told = (k, it) => tell && (label(k).sect === "fail" || label(k).done === true) && (it.sent || wf) && now - t0(it.last) <= TELL_MS;
  let closed = [];
  try {
    const s = await readState(c.signal);
    if (!s || !Object.entries(s.items).some(([k, it]) => it.open && match(k))) return 0;
    const w = await cas(STATE.file, x => {
      closed = [];
      for (const [k, it] of Object.entries(x.items)) if (it.open && match(k)) { Object.assign(it, { open: false, out: "fixed", outAt: iso(now), pend: null }); closed.push([k, { ...it }]); }
      x.log = [...x.log, ...closed.filter(([k, it]) => told(k, it)).map(([k, it]) => logEntry(iso(now), k, it.lv, "fixed", "none", 0))].slice(-600);
      return closed.length ? x : null;
    }, { dl: c.signal });
    if (!w?.wrote) return 0;
  } catch { return 0; } finally { clearTimeout(timer); }
  const rows = closed.filter(([k, it]) => told(k, it));
  if (rows.length && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {   // its own 15 s: a send in flight is never cut
    const c2 = new AbortController(), t2 = setTimeout(() => c2.abort(), ms(15000));
    try { await tg(outcomeText(rows, wf, link), { silent: true, plain: true }, c2.signal); } catch { /* the ledger still shows it */ } finally { clearTimeout(t2); }
  }
  return closed.length;
}
// close every open item under the prefixes; the announced problems among them are told once ("חזר לתקין", a to-do marked done "טופל"), unless opts.tell is false
// (a caller that sends its own "done" message for the same event)
export async function resolve(prefixes, opts = {}) {
  const pre = (Array.isArray(prefixes) ? prefixes : [prefixes]).filter(p => typeof p === "string" && p);
  return pre.length ? closeItems(k => pre.some(p => k.startsWith(p)), { tell: opts.tell !== false }) : 0;
}
// a by-hand close (alert-daily.yml, input "close"): exact keys only, never a prefix, so one typo cannot close a family; closed with the
// outcome "fixed" and told to no one (the owner thread already said it is done); the run log names the keys, which carry no text or numbers
export function closeKeys(list) {
  const keys = [...new Set(String(list || "").split(",").map(k => k.trim()).filter(Boolean))];
  return keys.length && keys.length <= 10 && keys.every(validKey) ? keys : null;
}
export async function closeByHand(keys) {
  return closeItems(k => keys.includes(k), { tell: false });
}
// the key under which a workflow's own script told its failure at or after `since` (ISO time, the run's start), or "": none, or the state was not read
export async function toldItself(name, since) {
  const keys = SELF_TOLD[noSlot(name)], t = t0(since), s = keys && Number.isFinite(t) ? await readState() : null;
  return (s && Object.keys(s.items).find(k => keys.includes(k) && t0(s.items[k].last) >= t)) || "";
}
// failure-alert.yml on a green run of a watched workflow: its open failure, exactly "wf:<run name>", is closed and told
export async function recovered(name, link = "") {
  name = noSlot(name);
  const key = "wf:" + name;
  return validKey(key) ? closeItems(k => k === key, { wf: name, link }) : 0;
}
// the morning ledger: every problem (sect fail) seen or closed in the last 24 h and what happened to it; "" when there was none
export function ledgerText(s, now) {
  const at = v => ilTime(new Date(t0(v)));
  const rows = Object.entries(s.items || {}).filter(([k, it]) => label(k).sect === "fail" && (now - t0(it.last) <= LEDGER_MS || now - t0(it.outAt) <= LEDGER_MS));
  if (!rows.length) return "";
  const open = rows.filter(([, it]) => !it.out).sort((a, b) => t0(b[1].last) - t0(a[1].last));
  const done = rows.filter(([, it]) => it.out).sort((a, b) => t0(b[1].outAt) - t0(a[1].outAt));
  const line = ([k, it]) => (it.out ? `✅ ${label(k).he} · ${it.out === "self" ? "תוקן לבד בהרצה חוזרת" : "נבדק שוב ועבר"} · ${at(it.outAt)}`
    : `🟠 ${label(k).he} · עוד לא אושר שטופל · ${it.n > 1 ? `${it.n} פעמים, ` : ""}אחרון ${at(it.last)}`);
  const all = [...open, ...done];
  return ["🔵 לידיעה · בוטים", `📋 תקלות ב-24 השעות האחרונות ומה קרה איתן (${all.length})`, ...all.slice(0, LEDGER_CAP).map(line),
    ...(all.length > LEDGER_CAP ? [`ועוד ${all.length - LEDGER_CAP}`] : []),
    open.length ? "👉 מה לעשות: כלום כרגע. מה שעוד לא אושר עובר לשרשור האחראי בבדיקת הבוקר, ואם יצטרכו אותך תגיע הודעה נפרדת." : "👌 לא צריך לעשות כלום."].join("\n");
}

// ---- daily job (alert-daily.yml) ----
// scheduled runs act only at local 08:00-13:59 and once per local day; manual runs skip the hour check
// A scheduled run acts from 08:00 local until 22:00 if the day is not done yet. Until 2.11.2026 it stopped at 14:00, but GitHub started
// the 06:05 run at 17:34 local that day, so no morning ring, ledger or heartbeat went out at all; a late ring beats none. After 22:00 it
// waits for tomorrow (no ring at night).
export function dailyGate(now, hb, scheduled) {
  const d = new Date(now), h = +parts(d).hour;
  if (scheduled && h < 8) return "early";
  if (hb && hb.daily === ilDate(d)) return "done";
  return scheduled && h >= 22 ? "late" : "act";
}
export function prune(s, now) {
  for (const [k, it] of Object.entries(s.items)) if (!(now - t0(it.last) <= 21 * 864e5)) delete s.items[k];
  s.log = s.log.filter(e => now - t0(e.t) <= 35 * 864e5).slice(-600);
  return s;
}
// told quietly and still open after more than a day: a "day" fault whose label does not ring. Once a morning while it goes on: after a ring it
// comes back only if it was seen again since
export const overdue = (s, now) => Object.entries(s.items || {}).filter(([k, it]) => it.open !== false && it.lv === "day" && !it.pend && !rings(k)
  && label(k).sect === "fail" && now - t0(it.first) > OVERDUE_MS && now - t0(it.last) <= TELL_MS && !(t0(it.last) <= t0(it.rang)))
  .sort((a, b) => t0(a[1].first) - t0(b[1].first));
const ringText = (items, old = []) => ["🟠 לטיפול היום · בוטים",
  ...(items.length ? [`☀️ מה קרה בלילה (${items.length})`, ...items.map(([k, it]) => `• ${label(k).he} (${hhmm(new Date(t0(it.pend)))})`),
    "👉 מה לעשות: לעבור על ההודעות השקטות מהלילה. בכל אחת כתוב אם צריך לעשות משהו."] : []),
  ...(items.length && old.length ? [""] : []),
  ...(old.length ? [`⏳ פתוח כבר יותר מיממה (${old.length})`, ...old.slice(0, LEDGER_CAP).map(([k, it]) => `• ${label(k).he} (מאז ${ilTime(new Date(t0(it.first)))})`),
    ...(old.length > LEDGER_CAP ? [`ועוד ${old.length - LEDGER_CAP}`] : []),
    "👉 מה לעשות: השרשור האחראי כבר קיבל את זה ועוד לא סגר. אפשר לשאול אותו מה מעכב."] : [])].join("\n");
// step 4 of the daily job, also run by every Alert daily run that exits before doing the day (see daily())
async function uptimeCheck(s, now, dry) {
  const up = String(IO.env.ALERT_UPTIME_URL || "").replace(/\/+$/, "");
  if (!up) return false;
  let tick = NaN, clock = null;
  try { const r = await req(up + "/health", {}, 10000); if (r.ok) { const h = J(r.text); tick = t0(h?.tick); clock = h?.clock || null; } } catch { /* stale */ }
  const seen = now - tick <= 30 * 6e4;
  IO.out("uptime worker: " + (seen ? "ok" : "stale"));
  if (seen && !dry && await resolve(["meta:uptime"])) IO.out("uptime alert closed");
  // the backup clock (audit 6.12 W1-03): the Worker marks it not ok after three hourly passes in a row with errors other than a refused
  // token (a refused token it tells itself, so err "refused" is left to it). A problem: one quiet line per episode, and the morning triage
  // routes it to ops; closed when the clock is ok again
  if (seen && clock?.on) {
    IO.out("backup clock: " + (clock.ok ? "ok" : `not ok (${clock.err || "?"}${clock.last ? ": " + clock.last : ""})`));
    if (clock.ok && !dry && await resolve(["meta:clock"])) IO.out("clock alert closed");
    if (!clock.ok && clock.err === "errors") {
      const text = "🔵 לידיעה · בוטים\nשעון הגיבוי לא מצליח להפעיל חלק מהבוטים כבר כמה שעות. בינתיים הם רצים רק כש-GitHub מפעיל אותם, באיחור.\n👌 לא צריך לעשות כלום: בדיקת הבוקר מעבירה את זה לשרשור \"תפעול, בוטים ומייל\".";
      if (dry) IO.out("would alert meta:clock"); else await alert("summary", "meta:clock", text, "", { plain: true });
    }
  }
  if (!seen && s.hb.uptimeSeenAt) {
    const text = `🟠 לטיפול היום · בוטים\nשומר הזמינות של האתר לא דיווח מאז ${ilTime(new Date(tick > 0 ? tick : t0(s.hb.uptimeSeenAt)))}\nבינתיים אף אחד לא יתריע אם האתר ייפול, והבוטים רצים רק כש-GitHub מפעיל אותם, באיחור של שעות.\n👉 מה לעשות: לכתוב בשרשור "תפעול, בוטים ומייל".`;
    if (dry) IO.out("would alert meta:uptime"); else await alert("day", "meta:uptime", text, "", { today: "loud", plain: true, legacy: () => tg(text, { plain: true }) });
  }
  return seen;
}
async function daily() {
  const env = IO.env, now = IO.now(), dry = isDry(env), today = ilDate(new Date(now));
  if (!env.GITHUB_TOKEN) { IO.out("daily: no GITHUB_TOKEN"); return 1; }
  const s0 = await readState();
  if (!s0) { IO.out("daily: state not readable"); return 1; }
  const gate = dailyGate(now, s0.hb, env.GITHUB_EVENT_NAME === "schedule");
  // a run that does not do the day still checks the uptime Worker (step 4): the day's first run is mostly the Worker's own clock
  // dispatch, so a Worker that died after it was found only by GitHub's own run on a later day (audit 6.12 W1-04: median about
  // 19 h, worst 71 h). Repeats are deduped by the router, and at night a day alert waits for the morning ring.
  if (gate === "early") { await uptimeCheck(s0, now, dry); IO.out("daily: before 08:00 local, nothing to do"); return 0; }
  if (gate === "late") { await uptimeCheck(s0, now, dry); IO.out("daily: after 22:00 local and not done today: GitHub started this run too late, the next one is tomorrow"); return 0; }
  if (gate === "done" && !dry) { await uptimeCheck(s0, now, dry); IO.out("daily: already done today"); return 0; }
  let s = s0;
  if (!dry) {   // 1 claim
    const c = await cas(STATE.file, x => (x.hb.daily === today ? null : (x.hb.daily = today, x.hb.dailyAt = iso(now), x)));
    if (!c) { IO.out("daily: claim failed"); return 1; }
    if (!c.wrote) { await uptimeCheck(s0, now, dry); IO.out("daily: already done today"); return 0; }
    s = c.s;
  }
  // 2 Telegram self-test (getMe + getChat send nothing)
  IO.out("email path: " + (env.BREVO_API_KEY ? "on" : "off"));
  let tgOk = false;
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) try {
    const base = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/`;
    const [a, b] = await Promise.all([req(base + "getMe", {}, 10000), req(base + "getChat?chat_id=" + encodeURIComponent(env.TELEGRAM_CHAT_ID), {}, 10000)]);
    tgOk = a.ok && b.ok && J(a.text)?.ok === true && J(b.text)?.ok === true;
  } catch { tgOk = false; }
  IO.out("telegram self-test: " + (tgOk ? "ok" : "failed"));
  const runUrl = env.GITHUB_RUN_ID ? `https://github.com/${repo()}/actions/runs/${env.GITHUB_RUN_ID}` : "";
  if (!tgOk && !dry) await mail("🚨 לוחית: מערך ההתראות בטלגרם לא עובד",
    "בדיקת הטלגרם היומית נכשלה (getMe/getChat). עד שזה יתוקן, התראות קריטיות מגיעות במייל, וריצות שנכשלות שולחות את המייל של GitHub.", [runUrl]);
  // 3 morning ring, one message: what waits for Dudu since the night, and the faults told quietly that are open for more than a day (overdue).
  // The first part is what was sent quietly in the night and is still open (an item closed since, fixed or a self-repair, is in the ledger;
  // 27.10 the ring listed 1.38.3 "waiting for פרסם" two minutes after it went to Production)
  const pend = Object.entries(s.items).filter(([, it]) => it.pend && it.open !== false).sort((a, b) => t0(a[1].pend) - t0(b[1].pend));
  const old = overdue(s, now);
  let ringOk = true;
  if (dry) IO.out(`would ring ${pend.length}` + (old.length ? `, and ${old.length} open for more than a day` : ""));
  else if (pend.length || old.length) {
    const text = ringText(pend, old);
    if (await tg(text, { plain: true })) {
      const seen = Object.fromEntries(pend.map(([k, it]) => [k, it.pend]));
      await cas(STATE.file, x => {
        for (const [k, p] of Object.entries(seen)) if (x.items[k] && x.items[k].pend === p) {
          x.items[k].pend = null;
          x.log = [...x.log, logEntry(iso(now), k, x.items[k].lv, "ring", "none", 0)].slice(-600);
        }
        for (const [k] of old) if (x.items[k]) {
          x.items[k].rang = iso(now);
          x.log = [...x.log, logEntry(iso(now), k, x.items[k].lv, "ring", "none", 0)].slice(-600);
        }
        return x;
      });
      IO.out("morning ring sent");
    } else { ringOk = false; await mail("☀️ לוחית: מה קרה בלילה", text, []); IO.out("morning ring failed"); }
  }
  const direct = text => () => tg(text, { plain: true });   // meta alerts: a direct loud send is their legacy, so they work in shadow too
  // 4 uptime Worker check
  const upSeen = await uptimeCheck(s, now, dry);
  // 5 Monday: the Sunday summary must have gone out (armed once hb.summaryAt exists)
  if (parts(new Date(now)).weekday === "Mon" && s.hb.summaryAt) {
    const sa = new Date(t0(s.hb.summaryAt)), sunday = ilDate(new Date(now - 864e5));
    if (`${ilDate(sa)} ${parts(sa).hour}` < `${sunday} 08`) {
      const text = "🟠 לטיפול היום · מדידה\nהדוח השבועי של יום ראשון לא נשלח\n👉 מה לעשות: לכתוב בשרשור \"דשבורד LIVE\" כדי שישלחו אותו ידנית.";
      const link = `https://github.com/${repo()}/actions/workflows/weekly-analytics.yml`;
      if (dry) IO.out("would alert weekly:missing"); else await alert("day", "weekly:missing", text, link, { today: "loud", plain: true, legacy: direct(text) });
    }
  }
  // 5b the morning ledger, quiet and only when there was a problem: every problem of the last 24 h and how it ended, read again after step 4 closed one
  const led = ledgerText(dry ? s : (await readState()) || s, now);
  if (dry) IO.out(led ? "would send the ledger" : "no problems for the ledger");
  else if (led) IO.out(await tg(led, { silent: true, plain: true }) ? "ledger sent" : "ledger not sent");
  if (dry) { IO.out("dry run: nothing sent or written"); return 0; }
  // 6 heartbeat (read by luchit-uptime), then the self-test marks and the prune
  const hb = await cas(STATE.heartbeat, () => ({ t: iso(now) }));
  IO.out("heartbeat " + (hb ? "written" : "not written"));
  const fin = await cas(STATE.file, x => {
    if (tgOk) x.hb.tgOkAt = iso(now); else x.hb.tgFailAt = iso(now);
    if (upSeen) x.hb.uptimeSeenAt = iso(now);
    return prune(x, now);
  });
  IO.out("state " + (fin ? "pruned" : "not written"));
  return tgOk && ringOk ? 0 : 1;   // 7 a red run brings GitHub's own email
}
async function markSummary() {
  if (isDry(IO.env)) { IO.out("dry run: summary not marked"); return 0; }
  const now = IO.now(), w = await cas(STATE.file, x => { x.hb.summaryAt = iso(now); return x; });
  IO.out(w ? "summary marked" : "summary not marked");
  if (w && await resolve(["weekly:missing"])) IO.out("missing-summary alert closed");   // the Monday alert, when the summary went out late
  return w ? 0 : 1;
}

// ---- CLI ----
class Usage extends Error {}
function flags(args, spec) {
  const f = { link: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i], name = a.slice(2);
    if (!a.startsWith("--") || !(name in spec)) throw new Usage("unknown argument");
    if (spec[name] === "bool") f[name] = true;
    else { if (i + 1 >= args.length) throw new Usage("missing value"); const v = args[++i]; if (name === "link") f.link.push(v); else f[name] = v; }
  }
  return f;
}
// one alert from the command line; legacy = print ALERT_LEGACY (the shell then runs its own original send)
async function cliAlert(level, key, text, link, { today, plain, fresh, outcome }) {
  if (!LEVELS.includes(level) || !TODAY.includes(today) || typeof key !== "string" || typeof text !== "string") throw new Usage("bad arguments");
  let legacy = false, done = false;
  const r = await alert(level, key, text, link, { today, plain, fresh, outcome, cli: true, legacy: async () => { legacy = true; return false; },
    onDone: a => { done = true; IO.out(`ALERT_DONE ${a} 1`); } });   // printed as soon as the message is out, before the state write
  if (!done) IO.out(legacy ? "ALERT_LEGACY" : `ALERT_DONE ${r.action} ${r.delivered ? 1 : 0}`);
  return 0;
}
export async function cli(argv, stdin = () => fs.readFileSync(0, "utf8")) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "send") {
      const [level, key, ...more] = rest, f = flags(more, { today: "v", text: "v", file: "v", plain: "bool", link: "v", fresh: "bool" });
      if (("text" in f) === ("file" in f)) throw new Usage("--text or --file");
      let text = f.text;
      if (f.file) try { text = fs.readFileSync(f.file, "utf8"); } catch { throw new Usage("file not readable"); }
      return await cliAlert(level, key, text, f.link, { today: f.today, plain: !!f.plain, fresh: !!f.fresh });
    }
    if (cmd === "wf") {
      const [name, ...more] = rest, f = flags(more, { today: "v", text: "v", link: "v", repeat: "bool", of: "v", html: "bool", outcome: "v" });
      if (typeof name !== "string" || !name || !["loud", "silent"].includes(f.today) || typeof f.text !== "string" || ("outcome" in f && f.outcome !== "self")) throw new Usage("bad arguments");
      return await cliAlert(wfLevel(f.of || name), "wf:" + noSlot(name), f.text, f.link, { today: f.today, plain: !f.html, fresh: !f.repeat, outcome: f.outcome });
    }
    if (cmd === "told") {
      const [name, since, ...more] = rest;
      if (!name || !Number.isFinite(t0(since)) || more.length) throw new Usage("bad arguments");
      IO.out("told: " + (await toldItself(name, since) || "no"));
      return 0;
    }
    if (cmd === "recovered") {
      const [name, ...more] = rest, f = flags(more, { link: "v" });
      if (typeof name !== "string" || !name) throw new Usage("bad arguments");
      IO.out(await recovered(name, f.link) ? "recovered: closed and told" : "recovered: nothing open");
      return 0;
    }
    if (cmd === "--stdin") {
      const j = J(stdin());
      if (!j || typeof j !== "object") throw new Usage("bad JSON");
      return await cliAlert(j.level, j.key, j.text, j.link || "", { today: j.today, plain: !!j.plain, fresh: !!j.fresh });
    }
    if (cmd === "close") {
      const keys = rest.length === 1 ? closeKeys(rest[0]) : null;
      if (!keys) throw new Usage("bad keys: one comma-separated list of up to 10 router keys");
      if (isDry(IO.env)) { IO.out("dry: would close " + keys.join(", ")); return 0; }
      IO.out(`close: ${await closeByHand(keys)} of ${keys.length} closed (${keys.join(", ")})`);
      return 0;
    }
    if (cmd === "daily") return await daily();
    if (cmd === "mark-summary") return await markSummary();
    if (cmd === "selftest") return await selftest();
    throw new Usage("unknown command");
  } catch (e) {
    if (!(e instanceof Usage)) throw e;
    IO.err("usage: alert.mjs send|wf|told|recovered|close|--stdin|daily|mark-summary|selftest (" + e.message + ")");
    return 2;
  }
}

// ---- selftest (offline: mocked fetch, fixed clock, timers scaled down 100x) ----
async function selftest() {
  const path = await import("node:path"), url = await import("node:url"), cp = await import("node:child_process");
  const SELF = url.fileURLToPath(import.meta.url), ROOT = path.resolve(path.dirname(SELF), "../..");
  const keep = { ...IO };
  let n = 0, bad = 0;
  const ok = (c, m) => { n++; if (!c) { bad++; process.stdout.write("FAIL " + m + "\n"); } };
  const B64 = s => Buffer.from(s).toString("base64");
  const res = (status, body = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  // fake GitHub contents/git API, Telegram and Brevo; o.get / o.put / o.tg / o.brevo inject failures
  function net(o = {}) {
    const m = { files: {}, branch: o.branch !== false, calls: [], tg: [], mails: [], puts: 0, gets: 0, seq: 0, tree: null };
    if (o.state) m.files["state.json"] = { sha: "s0", text: JSON.stringify(o.state) };
    const hang = (init, honour) => new Promise((ok2, no) => {
      const t = setTimeout(() => ok2(res(500)), ms(60000));
      if (honour) init.signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("aborted")); });
    });
    const delay = (init, t) => new Promise((ok2, no) => { const h = setTimeout(ok2, ms(t)); init.signal?.addEventListener("abort", () => { clearTimeout(h); no(new Error("aborted")); }); });
    const step = (v, init) => (v === "hang" ? hang(init, true) : v === "hang-hard" ? hang(init, false) : v === "bad" ? res(200, { sha: "x", content: B64("{not json") }) : res(v));
    m.fetch = async (u, init = {}) => {
      const method = init.method || "GET";
      m.calls.push(method + " " + u.replace(/^https:\/\/[^/]+/, ""));
      if (u.startsWith("https://api.telegram.org/")) {
        if (/getMe|getChat/.test(u)) return res(o.tgSelf ?? 200, { ok: (o.tgSelf ?? 200) === 200 });
        const b = JSON.parse(init.body), v = (o.tg || []).shift();
        m.tg.push(b);
        if (v === "hang-hard") return hang(init, false);
        if (v?.wait) await delay(init, v.wait);
        if (v?.status) return res(v.status, v.body || { ok: false });
        return res(200, { ok: true });
      }
      if (u.startsWith("https://api.brevo.com/")) { m.mails.push(JSON.parse(init.body)); return res(o.brevo ?? 201, {}); }
      if (u.startsWith("https://luchit-uptime.test/")) return o.health ? res(200, o.health) : res(503);
      const p = u.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+/, "");
      const file = (/^\/contents\/([^?]+)/.exec(p) || [])[1];
      if (file && method === "GET") {
        m.gets++;
        const v = (o.get || []).shift();
        if (v?.wait) await delay(init, v.wait); else if (v) return step(v, init);
        const f = m.files[file];
        return m.branch && f ? res(200, { sha: f.sha, content: B64(f.text) }) : res(404, { message: "Not Found" });
      }
      if (file && method === "PUT") {
        m.puts++;
        const v = (o.put || []).shift();
        if (v?.wait) await delay(init, v.wait); else if (v) return step(v, init);
        const b = JSON.parse(init.body), f = m.files[file];
        if (!m.branch) return res(404);
        if (f ? b.sha !== f.sha : b.sha) return res(409);
        m.files[file] = { sha: "s" + ++m.seq, text: Buffer.from(b.content, "base64").toString("utf8") };
        return res(200, { content: { sha: m.files[file].sha } });
      }
      if (p.startsWith("/git/ref/heads/")) return m.branch ? res(200, { object: { sha: "c" } }) : res(404);
      if (p === "/git/trees") { m.tree = JSON.parse(init.body).tree[0].content; return res(201, { sha: "t1" }); }
      if (p === "/git/commits") return res(201, { sha: "c1" });
      if (p === "/git/refs") { if (m.branch) return res(422); m.branch = true; m.files["state.json"] = { sha: "s" + ++m.seq, text: m.tree }; return res(201, {}); }
      return res(400);
    };
    m.state = () => J(m.files["state.json"]?.text || "null");
    return m;
  }
  const ENV = { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "c", GITHUB_TOKEN: "g", GITHUB_REPOSITORY: "o/r", GITHUB_WORKFLOW: "Data guard", ALERT_ROUTE: "all" };
  const DAY = Date.parse("2026-10-20T09:00:00Z"), NIGHT_T = Date.parse("2026-10-20T21:00:00Z"), H = 36e5;
  const gates = (now, night = true, summary = true) => ({ dailyAt: iso(now - (night ? 1 : 31) * H), summaryAt: iso(now - (summary ? 24 : 9 * 24) * H) });
  let out = [];
  async function run(o) {   // one alert() call against a fresh mock; returns what happened
    const m = o.m || net({ state: o.state, get: o.get, put: o.put, tg: o.tg, brevo: o.brevo, branch: o.branch });
    IO.fetch = m.fetch; IO.env = { ...ENV, ...(o.env || {}) }; IO.now = () => o.now ?? DAY; out = [];
    let legacy = 0;
    const r = await alert(o.level, o.key ?? "guard:core:a1b2c3d4", o.text ?? "<b>טקסט</b> בדיקה", o.link ?? "", { today: o.today ?? "loud",
      levels: o.levels, fresh: o.fresh, plain: o.plain, legacy: async () => { legacy++; if (o.throws) throw new Error("legacy boom"); return o.ret ?? true; } });
    return { r, legacy, m, out: out.slice(), st: m.state() };
  }
  IO.scale = 0.01; IO.out = s => out.push(s); IO.err = () => {};
  try {
    // DST pins
    for (const [u, want] of [["2026-10-24T18:59Z", true], ["2026-10-24T19:00Z", false], ["2026-10-24T23:30Z", false], ["2026-10-25T05:59Z", false],
      ["2026-10-25T06:00Z", true], ["2027-03-26T04:59Z", false], ["2027-03-26T05:00Z", true]]) ok(isDaytime(new Date(u)) === want, "isDaytime " + u);
    ok(ilTime(new Date("2026-10-25T06:00Z")) === "25.10 08:00" && ilTime(new Date("2026-10-24T18:59Z")) === "24.10 21:59", "ilTime");
    // daily gate: crons 05:05 / 06:05 UTC, delays 0/25/39 min, around both DST switches: exactly one acting run a day, never before 08:00
    for (const day of ["2026-10-24", "2026-10-25", "2027-03-26"]) for (const d1 of [0, 25, 39]) for (const d2 of [0, 25, 39]) {
      const hb = { daily: "x" }; let acts = 0;
      for (const t of [Date.parse(`${day}T05:05:00Z`) + d1 * 6e4, Date.parse(`${day}T06:05:00Z`) + d2 * 6e4]) if (dailyGate(t, hb, true) === "act") {
        acts++; ok(+parts(new Date(t)).hour >= 8, "daily acts before 08:00 " + day); hb.daily = ilDate(new Date(t));
      }
      ok(acts === 1, `daily gate ${day} +${d1}/+${d2}: ${acts} acting runs`);
    }
    ok(dailyGate(Date.parse("2026-10-24T04:00Z"), {}, false) === "act", "manual run skips the hour check");
    // 2.11.2026: the 06:05 cron started at 15:34 UTC (17:34 local) and the morning never went out; now it acts until 22:00 local, once
    ok(dailyGate(Date.parse("2026-11-02T15:34Z"), { daily: "2026-11-01" }, true) === "act", "a run GitHub started late in the afternoon still acts");
    ok(dailyGate(Date.parse("2026-11-02T15:34Z"), { daily: "2026-11-02" }, true) === "done", "a late run after a done day does nothing");
    ok(dailyGate(Date.parse("2026-11-02T20:30Z"), { daily: "2026-11-01" }, true) === "late", "after 22:00 local: no ring at night");
    ok(dailyGate(Date.parse("2026-11-02T05:56Z"), { daily: "2026-11-01" }, true) === "early", "07:56 local is still early");

    // decision table: level x day/night x episode x gates; reminders are never loud at night
    const SC = { none: null, same: { sent: -1, last: -1 }, remind: { sent: -23, last: -1 }, idle: { sent: -27, last: -27 },
      closed: { sent: -1, last: -1, open: false }, fresh: { sent: -1, last: -1 }, rise: { sent: -1, last: -1, lower: true } };
    for (const lv of LEVELS) for (const day of [true, false]) for (const sc of Object.keys(SC)) for (const gN of [true, false]) for (const gS of [true, false]) {
      if (sc === "rise" && lv === "silent") continue;
      const now = day ? DAY : NIGHT_T, k = "guard:core:a1b2c3d4", spec = SC[sc];
      const items = spec ? { [k]: { lv: spec.lower ? LEVELS[rank(lv) - 1] : lv, first: iso(now - 30 * H), last: iso(now + spec.last * H), n: 2,
        sent: iso(now + spec.sent * H), pend: null, open: spec.open ?? true, u: [] } } : {};
      const x = await run({ level: lv, now, fresh: sc === "fresh", state: { v: 1, items, hb: gates(now, gN, gS), log: [] }, env: { BREVO_API_KEY: "b" } });
      const first = ["none", "idle", "closed", "fresh", "rise"].includes(sc), goes = !["none", "closed"].includes(sc);   // goes: still the same open problem
      let want;
      if (lv === "silent" || lv === "summary") want = gS ? { a: lv === "silent" ? "logged" : "queued" } : { a: "legacy", legacy: 1 };
      else if (sc === "same") want = { a: "deduped" };
      else if (lv === "critical" && first) want = { a: "loud", tg: "loud", mail: 1 };
      else if (day) want = { a: first ? "loud" : "remind", tg: "loud" };
      else if (!gN) want = { a: "legacy", legacy: 1 };
      else want = { a: first ? "night" : "remind-night", tg: "silent", pend: true };
      const tag = `${lv}/${day ? "day" : "night"}/${sc}/N${+gN}S${+gS}`;
      ok(x.r.action === want.a, `${tag}: action ${x.r.action}, want ${want.a}`);
      ok(x.legacy === (want.legacy || 0), `${tag}: legacy ${x.legacy}`);
      ok(x.m.tg.length === (want.tg ? 1 : 0) && (!want.tg || x.m.tg[0].disable_notification === (want.tg === "silent")), `${tag}: telegram ${JSON.stringify(x.m.tg.map(t => t.disable_notification))}`);
      ok(x.m.mails.length === (want.mail || 0), `${tag}: mails ${x.m.mails.length}`);
      if (x.m.tg.length && !day) ok(x.m.tg[0].disable_notification || (lv === "critical" && first), `${tag}: loud at night`);
      if (want.tg) ok(x.m.tg[0].text.startsWith("🔁") === /remind/.test(want.a) && x.m.tg[0].text.endsWith(NIGHT) === (want.tg === "silent"), `${tag}: text shape`);
      if (want.pend) ok(!!x.st.items[k].pend && !!x.st.items[k].sent, `${tag}: pointer and sent`);
      if (want.a === "loud" || want.a === "remind") ok(x.st.items[k].sent === iso(now) && x.st.items[k].n === (goes ? 3 : 1) && x.st.items[k].first === iso(goes ? now - 30 * H : now), `${tag}: state after send`);
      ok(x.out.length === 1, `${tag}: one log line`);
    }

    // the ring rule (Dudu 22.12.2026): a "day" item whose label does not ring goes out quietly, by day and by night, once per episode, with its
    // to-do line changed; without a recent daily job (whose morning ring takes the old ones) it rings as any other "day" item
    const FAULT = "<b>🟠 לטיפול היום · נתונים</b>\n<b>כותרת</b>\nמשהו קרה.\n👉 מה לעשות: לכתוב לי בשרשור.\n<blockquote expandable>פרטים</blockquote>";
    for (const now of [DAY, NIGHT_T]) for (const sc of Object.keys(SC)) for (const gN of [true, false]) {
      const day = now === DAY, k = "truth:specs", spec = SC[sc], tag = `soft ${day ? "day" : "night"}/${sc}/N${+gN}`;
      const items = spec ? { [k]: { lv: spec.lower ? "summary" : "day", first: iso(now - 30 * H), last: iso(now + spec.last * H), n: 2, sent: iso(now + spec.sent * H), pend: null, open: spec.open ?? true, u: [] } } : {};
      const x = await run({ level: "day", key: k, text: FAULT, now, fresh: sc === "fresh", state: { v: 1, items, hb: gates(now, gN), log: [] } });
      const first = ["none", "idle", "closed", "fresh", "rise"].includes(sc), goes = !["none", "closed"].includes(sc);
      if (gN) {
        ok(x.r.action === (first ? "quiet" : "deduped") && x.legacy === 0 && x.m.tg.length === (first ? 1 : 0), `${tag}: action ${x.r.action}`);
        if (first) ok(x.m.tg[0].disable_notification === true && x.m.tg[0].text === `<b>🔵 לידיעה · נתונים</b>\n<b>כותרת</b>\nמשהו קרה.\n${SOFT_FAIL}\n<blockquote expandable>פרטים</blockquote>`, `${tag}: text ${x.m.tg[0].text}`);
        ok(x.st.items[k].n === (goes ? 3 : 1) && x.st.items[k].first === iso(goes ? now - 30 * H : now) && !x.st.items[k].pend && schema(x.st) === "", `${tag}: state`);
      } else ok(x.r.action === (sc === "same" ? "deduped" : !day ? "legacy" : first ? "loud" : "remind") && x.legacy === (day || sc === "same" ? 0 : 1), `${tag}: without a daily job: ${x.r.action}`);
    }
    // what rings: Dudu's own hand, or users hurt until someone fixes it; an unknown key rings
    for (const k of ["ship:done:1.41.0", "expiry:domain", "review:" + h12("x"), "guard:break:a1b2c3d4", "social:fail:token-instagram", "social:fail:notoken-facebook", "social:remind:2026-10-22-tiktok", "ai:key", "km:token",
      "ceo:weekly:2026-12-20", "watch:new", "webwatch:rollback", "meta:uptime", "prod:wait:200:a1b2c3d4", "prod:fail:promote", "prod:fail:access", "ship:fail:access", "auto:revert:c", "wf:Production", "wf:Alert daily",
      "magazine-2026-11", "nope:x"]) ok(rings(k), "rings: " + k);
    for (const k of ["wf:App guardian (real app)", "wf:Alert router check", "wf:Something New", "truth:specs", "truth:deep", "catalog", "pipe:errors", "mag:fail:2026-10", "mag:img:x", "workers:refused:luchit-api", "social:missed:2026-12-10-k10-post",
      "social:fail:link-2026-10-22-dealer", "social:fail:2026-10-22-dealer", "ship:fail:1.33", "ship:notes:1.33", "listing:fail:files", "prod:fail:auto", "prod:live:200", "comp:2026-12", "ai:spend", "ministry:pulse", "weekly:missing"])
      ok(!rings(k), "does not ring: " + k);
    ok(softText("🟠 לטיפול היום · אתר\nx\n👉 מה לעשות: לכתוב.", "workers:failed:x") === "🔵 לידיעה · אתר\nx\n" + SOFT_FAIL, "softText: a plain message");
    ok(softText("🟠 לטיפול היום · SEO\nx\n👉 מה לעשות: לכתוב לי בשרשור SEO.", "mag:fail:x") === "🔵 לידיעה · SEO\nx\n" + SOFT_WAIT && SOFT_FAIL.startsWith(SOFT_WAIT), "softText: a thread's to-do promises no ring");
    ok(softText("🟠 לטיפול היום · אתר\nx", "workers:failed:x") === "🔵 לידיעה · אתר\nx\n" + SOFT_FAIL, "softText: a fault without a to-do line gets one");
    for (const t of ["🔵 לידיעה · נתונים\nx\n👉 מה לעשות: כלום. כשהמשרד יחזור לענות תגיע הודעה.", "🔵 לידיעה · נתונים\nx\n👌 לא צריך לעשות כלום."])
      ok(softText(t.replace("🔵 לידיעה", "🟠 לטיפול היום"), "ministry:pulse") === t, "softText: a sender that already says nothing to do keeps its words");
    ok(softText("🟠 לטיפול היום · x\n👉 מה לעשות: להחליט.", "comp:2026-12") === "🔵 לידיעה · x\n👉 מה לעשות: להחליט.", "softText: news keeps its own ending");

    // partial-rollout matrix: unrouted = legacy exactly once, its value passed through; routed and delivered = legacy never called
    const RT = { "": [], critical: ["critical"], "critical,silent": ["critical", "silent"], "critical,silent,day": ["critical", "silent", "day"], all: LEVELS, bogus: [] };
    for (const [route, on] of Object.entries(RT)) for (const lv of LEVELS) {
      const sentinel = { s: route + lv };
      const x = await run({ level: lv, ret: sentinel, env: { ALERT_ROUTE: route }, state: { v: 1, items: {}, hb: gates(DAY), log: [] } });
      if (on.includes(lv)) ok(x.legacy === 0 && x.r.delivered === true && x.st.log.at(-1).sh === 0, `route "${route}" ${lv}: routed`);
      else ok(x.legacy === 1 && x.r.delivered === sentinel && x.m.tg.length === 0 && x.st.log.at(-1).sh === 1, `route "${route}" ${lv}: shadow`);
    }
    {
      const x = await run({ level: "critical", key: "smoke:home+magazine", levels: ["critical", "day"], env: { ALERT_ROUTE: "critical" }, state: { v: 1, items: {}, hb: gates(DAY), log: [] } });
      ok(x.legacy === 1 && x.m.tg.length === 0, "combined {critical, day} with only critical routed: one legacy");
    }

    // failure matrix
    const base = () => ({ v: 1, items: {}, hb: gates(DAY), log: [] });
    const fm = async (name, o, want) => { const x = await run({ level: "day", state: base(), ...o }); ok(want(x), name + ": " + JSON.stringify({ a: x.r.action, legacy: x.legacy, tg: x.m.tg.length, mails: x.m.mails.length })); return x; };
    await fm("no GITHUB_TOKEN", { env: { GITHUB_TOKEN: "" } }, x => x.legacy === 1 && x.m.tg.length === 0);
    for (const g of [403, 500, "hang", "bad"]) await fm("GET " + g, { get: [g] }, x => x.legacy === 1 && x.m.tg.length === 0);
    await fm("PUT 409 x5 after a send", { put: [409, 409, 409, 409, 409] }, x => x.legacy === 0 && x.m.tg.length === 1 && x.r.delivered === true && /unsaved/.test(x.r.action));
    await fm("PUT 409 x5 on a queue", { level: "summary", put: [409, 409, 409, 409, 409] }, x => x.legacy === 1 && x.m.puts === 4);
    for (const lv of ["summary", "silent"]) await fm("PUT 403 on " + lv, { level: lv, put: [403] }, x => x.legacy === 1 && x.m.tg.length === 0);
    {
      const now = DAY, st = base(); st.items["guard:core:a1b2c3d4"] = { lv: "day", first: iso(now - 2 * H), last: iso(now - H), n: 1, sent: iso(now - H), pend: null, open: true, u: [] };
      await fm("PUT 403 on a dedupe", { state: st, put: [403] }, x => x.legacy === 1 && x.m.tg.length === 0);
    }
    await fm("PUT 409 then ok", { put: [409] }, x => x.legacy === 0 && x.r.action === "loud" && x.st.items["guard:core:a1b2c3d4"].sent);
    await fm("Telegram 500 x2, no Brevo key", { tg: [{ status: 500 }, { status: 500 }] }, x => x.legacy === 1 && x.m.tg.length === 2 && x.m.mails.length === 0 && x.r.action === "failed");
    await fm("Telegram 500 x2, Brevo key", { tg: [{ status: 500 }, { status: 500 }], env: { BREVO_API_KEY: "b" } },
      x => x.legacy === 1 && x.m.mails.length === 1 && x.r.delivered === true && x.st.log.at(-1).a === "failed");
    await fm("Telegram 401", { tg: [{ status: 401 }] }, x => x.legacy === 1 && x.m.tg.length === 1);
    {
      const t1 = Date.now();
      await fm("429 retry_after", { tg: [{ status: 429, body: { ok: false, parameters: { retry_after: 7 } } }] },
        x => x.legacy === 0 && x.m.tg.length === 2 && x.r.action === "loud" && Date.now() - t1 >= ms(7000));
    }
    await fm("400 on entities", { tg: [{ status: 400, body: { ok: false, description: "Bad Request: can't parse entities: unsupported start tag" } }] },
      x => x.legacy === 0 && x.m.tg.length === 2 && !("parse_mode" in x.m.tg[1]) && !x.m.tg[1].text.includes("<b>") && "parse_mode" in x.m.tg[0]);
    {
      const t1 = Date.now();
      await fm("fetch hangs 60 s before any send (deadline)", { get: ["hang-hard"] }, x => x.legacy === 1 && x.m.tg.length === 0 && Date.now() - t1 < ms(59000));
      const t2 = Date.now();
      await fm("fetch hangs 60 s after the send (deadline)", { put: ["hang-hard"] }, x => x.legacy === 0 && x.m.tg.length === 1 && x.r.delivered === true && Date.now() - t2 < ms(59000));
      await fm("Telegram send hangs past the deadline", { tg: ["hang-hard"] }, x => x.legacy === 1);
      const w = { wait: 6000 };   // night: read, pointer GET+PUT (18 s), an 8 s try answered 429 retry_after 10, then an 8 s try that succeeds at 44 s
      await fm("a send in flight at the deadline is awaited, not duplicated", { now: NIGHT_T, get: [w, w], put: [w],
        tg: [{ wait: 8000, status: 429, body: { ok: false, parameters: { retry_after: 10 } } }, { wait: 8000 }] },
        x => x.legacy === 0 && x.m.tg.length === 2 && x.r.delivered === true && x.r.action === "night");
      // night: read, pointer GET+409, GET+409, GET+PUT (38 s), then a try answered 429 retry_after 10 at 47.6 s: no retry wait past the deadline
      const rnd0 = Math.random, sc = IO.scale, v = { wait: 7500 };
      Math.random = () => 0; IO.scale = 0.05;
      try {
        const t3 = Date.now();
        await fm("deadline during a 429 retry wait: legacy without the wait", { now: NIGHT_T, get: [v, v, v, v], put: [409, 409, v],
          tg: [{ wait: 9500, status: 429, body: { ok: false, parameters: { retry_after: 10 } } }] },
          x => x.legacy === 1 && x.m.tg.length === 1 && x.r.action === "legacy" && Date.now() - t3 < ms(50000) && Date.now() - t3 >= ms(47000));
      } finally { Math.random = rnd0; IO.scale = sc; }
    }
    for (const d of [{ DRY: "1" }, { DRY_RUN: "1" }]) await fm("dry " + Object.keys(d)[0], { env: d }, x => x.legacy === 1 && x.m.calls.length === 0);
    await fm("no Telegram token", { env: { TELEGRAM_BOT_TOKEN: "" } }, x => x.legacy === 1 && x.m.calls.length === 0);
    await fm("invalid key", { key: "plate:76-543-21" }, x => x.legacy === 1 && x.m.calls.length === 0 && x.out[0] === "alert <invalid-key> -> legacy");
    await fm("missing branch is created as an orphan", { branch: false }, x => x.legacy === 0 && x.m.calls.includes("POST /repos/o/r/git/refs") && x.st.items["guard:core:a1b2c3d4"].sent);
    for (const [name, o] of [["shadow", { env: { ALERT_ROUTE: "" } }], ["gate not met", { level: "summary", state: { v: 1, items: {}, hb: {}, log: [] } }], ["unrouted dry", { env: { DRY: "1" } }]]) {
      let thrown = null;
      try { await run({ level: "day", state: base(), throws: true, ...o }); } catch (e) { thrown = e; }
      ok(thrown && thrown.message === "legacy boom", "legacy that throws propagates: " + name);
    }

    // every problem is seen (Dudu 26.10): a problem key (sect fail) at silent/summary is sent quietly once per episode, by day and by night,
    // whatever the gates; a notice or a decision at those levels keeps its old path
    for (const lv of ["silent", "summary"]) for (const now of [DAY, NIGHT_T]) for (const gS of [true, false]) {
      const tag = `quiet ${lv}/${now === DAY ? "day" : "night"}/S${+gS}`, k = "smoke:home";
      const x = await run({ level: lv, key: k, now, state: { v: 1, items: {}, hb: gates(now, true, gS), log: [] } });
      ok(x.r.action === "quiet" && x.legacy === 0, `${tag}: action ${x.r.action}`);
      ok(x.m.tg.length === 1 && x.m.tg[0].disable_notification === true && x.m.tg[0].text.endsWith(QUIET_NOTE), `${tag}: one silent message with the note`);
      ok(x.st.items[k].sent === iso(now) && !x.st.items[k].pend && x.st.log.at(-1).a === "quiet" && schema(x.st) === "", `${tag}: state`);
      const y = await run({ level: lv, key: k, now: now + 23.5 * H, m: x.m });
      ok(y.r.action === "deduped" && x.m.tg.length === 1, `${tag}: the same episode a day later is not sent again`);
    }
    {
      const x = await run({ level: "summary", key: "mention:" + h12("x"), state: base() }), y = await run({ level: "silent", key: "guard:core:a1b2c3d4", state: base() });
      ok(x.r.action === "queued" && x.m.tg.length === 0 && y.r.action === "logged" && y.m.tg.length === 0, "a notice at summary is still queued, a decision at silent still logged");
      // audit 6.12 W1-01: the magazine's publish notice (article + unpublish link) is told quietly once per article, by day and by night
      for (const now of [DAY, NIGHT_T]) {
        const p1 = await run({ level: "summary", key: "mag:pub:offroad-2026-11", now, state: base() });
        ok(p1.r.action === "quiet" && p1.m.tg.length === 1 && p1.m.tg[0].disable_notification === true && p1.st.items["mag:pub:offroad-2026-11"].sent === iso(now)
          && label("mag:pub:offroad-2026-11").he === "כתבת מגזין פורסמה: offroad-2026-11" && label("mag:pub:x").sect === "none", "mag:pub: one quiet message " + p1.r.action);
        const p2 = await run({ level: "summary", key: "mag:pub:offroad-2026-11", now: now + H, m: p1.m });
        ok(p2.r.action === "deduped" && p1.m.tg.length === 1, "mag:pub: the same article is not told twice");
        const p3 = await run({ level: "summary", key: "mag:pub:recalls-2026-12", now: now + 2 * H, m: p1.m });
        ok(p3.r.action === "quiet" && p1.m.tg.length === 2, "mag:pub: another article is told");
      }
      const z = await run({ level: "summary", key: "smoke:home", state: base(), tg: [{ status: 500 }, { status: 500 }], ret: false });
      ok(z.r.action === "failed" && z.legacy === 1 && z.st.items["smoke:home"].sent === null, "a quiet send that failed, and its legacy too: sent unset");
      const z2 = await run({ level: "summary", key: "smoke:home", now: DAY + H, m: z.m });
      ok(z2.r.action === "quiet" && z.m.tg.length === 3, "so the next occurrence is sent quietly");
    }

    // resolve: closes the open prefix items with their outcome; the announced problems among them are told in one quiet plain message
    {
      const st = base();
      st.items["smoke:home"] = { lv: "critical", first: iso(DAY), last: iso(DAY), n: 1, sent: iso(DAY), pend: null, open: true, u: [] };
      st.items["smoke-x:y"] = { ...st.items["smoke:home"] }; st.items["expiry:cert"] = { ...st.items["smoke:home"], open: false };
      const m = net({ state: st }); IO.fetch = m.fetch; IO.env = { ...ENV }; IO.now = () => DAY + H;
      ok(await resolve(["smoke:", "expiry:"]) === 1 && m.state().items["smoke:home"].open === false && m.state().items["smoke-x:y"].open === true, "resolve closes the open prefix items");
      ok(m.state().items["smoke:home"].out === "fixed" && m.state().items["smoke:home"].outAt === iso(DAY + H), "resolve records the outcome");
      ok(m.tg.length === 1 && m.tg[0].disable_notification === true && !("parse_mode" in m.tg[0]) && m.tg[0].text === "✅ בוצע · אתר\nחזר לתקין: בדיקת האתר החי מצאה בעיה: דף הבית\n" +
        `הבדיקה הבאה עברה. ההתראה על זה נשלחה ב-${ilTime(new Date(DAY))}.\n👌 לא צריך לעשות כלום.`, "resolve tells the announced problem quietly: " + m.tg[0]?.text);
      ok(m.state().log.at(-1).a === "fixed" && m.state().log.at(-1).k === "smoke:home" && schema(m.state()) === "", "resolve logs the outcome; schema");
      const p = m.puts; ok(await resolve("smoke:") === 0 && m.puts === p && m.tg.length === 1, "resolve with nothing open writes and tells nothing");
      IO.env = { ...ENV, DRY: "1" }; ok(await resolve("smoke-x:") === 0 && m.puts === p, "resolve is a no-op in DRY");
      IO.env = { ...ENV, GITHUB_TOKEN: "" }; ok(await resolve("smoke-x:") === 0, "resolve without a token");
    }
    {
      const st = base(), at = t => ({ lv: "day", first: iso(t), last: iso(t), n: 1, sent: iso(t), pend: null, open: true, u: [] });
      st.items["smoke:home"] = at(DAY - 2 * H); st.items["smoke:lookup"] = at(DAY - H);
      st.items["expiry:cert"] = at(DAY - H);   // a renewal (sect wait): closed, never told
      st.items["infra:site"] = { ...at(DAY - H), sent: null };   // never announced: closed, not told
      st.items["infra:api"] = at(DAY - 96 * H);   // older than 72 h: closed, not told
      const m = net({ state: st }); IO.fetch = m.fetch; IO.env = { ...ENV }; IO.now = () => DAY;
      ok(await resolve(["smoke:", "expiry:", "infra:"]) === 5, "resolve closes all five");
      const s1 = m.state();
      ok(Object.values(s1.items).every(it => !it.open && it.out === "fixed"), "every closed item carries its outcome");
      ok(m.tg.length === 1 && m.tg[0].text.startsWith(`✅ בוצע · אתר\nחזרו לתקינות (2):\n• בדיקת האתר החי מצאה בעיה: דף הבית (התראה מ-${ilTime(new Date(DAY - 2 * H))})\n• `)
        && !/SSL|שירותי האתר/.test(m.tg[0].text), "two announced problems, one message: " + m.tg[0]?.text);
      ok(s1.log.filter(e => e.a === "fixed").length === 2 && schema(s1) === "", "one outcome entry per told problem");
      const m2 = net({ state: st }); IO.fetch = m2.fetch;
      ok(await resolve(["smoke:"], { tell: false }) === 2 && m2.tg.length === 0 && m2.state().items["smoke:home"].out === "fixed" && !m2.state().log.length,
        "tell false: closed with the outcome, nothing sent or logged");
    }
    // the by-hand close: exact keys, no prefix match, nothing told or logged, dry and bad keys write nothing
    {
      const st = base(), at = t => ({ lv: "day", first: iso(t), last: iso(t), n: 1, sent: iso(t), pend: null, open: true, u: [] });
      st.items["catalog"] = at(DAY - H); st.items["stl:review"] = at(DAY - H); st.items["stl:review-x"] = at(DAY - H); st.items["smoke:home"] = at(DAY - H);
      const m = net({ state: st }); IO.fetch = m.fetch; IO.env = { ...ENV }; IO.now = () => DAY;
      ok(JSON.stringify(closeKeys(" catalog, stl:review,catalog ")) === '["catalog","stl:review"]', "closeKeys trims and dedupes");
      ok(closeKeys("") === null && closeKeys("a@b") === null && closeKeys("x:12345678") === null && closeKeys(Array(11).fill(0).map((_, i) => "k" + "abcdefghijk"[i]).join(",")) === null, "closeKeys refuses empty, unsafe and too many");
      const out = []; IO.out = l => out.push(l);
      ok(await cli(["close", "catalog,stl:review"]) === 0 && out.at(-1) === "close: 2 of 2 closed (catalog, stl:review)", "close prints the outcome: " + out.at(-1));
      const s1 = m.state();
      ok(!s1.items["catalog"].open && s1.items["catalog"].out === "fixed" && !s1.items["stl:review"].open && s1.items["stl:review-x"].open && s1.items["smoke:home"].open, "exact keys only, no prefix match");
      ok(m.tg.length === 0 && !s1.log.length, "nothing told or logged");
      const p = m.puts; IO.env = { ...ENV, DRY: "1" };
      ok(await cli(["close", "smoke:home"]) === 0 && m.puts === p && out.at(-1) === "dry: would close smoke:home", "dry writes nothing");
      IO.env = { ...ENV }; IO.err = () => {};
      ok(await cli(["close", "a@b"]) === 2 && await cli(["close"]) === 2 && await cli(["close", "a", "b"]) === 2 && m.puts === p, "bad keys are a usage error");
      Object.assign(IO, { out: keep.out, err: keep.err });
    }
    // a to-do whose label marks its end as news (catalog: its alert promised Dudu an update) is told in its own words; other to-dos are not
    {
      const st = base(), at = t => ({ lv: "day", first: iso(t), last: iso(t), n: 1, sent: iso(t), pend: null, open: true, u: [] });
      st.items["catalog"] = { ...at(DAY - 20 * H), pend: iso(DAY - 20 * H) }; st.items["ship:done:1.40"] = at(DAY - H);
      const m = net({ state: st }); IO.fetch = m.fetch; IO.env = { ...ENV }; IO.now = () => DAY;
      ok(await resolve(["catalog", "ship:done:"]) === 2 && m.tg.length === 1 && m.tg[0].disable_notification === true && m.tg[0].text === "✅ בוצע · נתונים\nטופל: שמות דגמים חדשים בקטלוג לבדיקה\n" +
        `הבדיקה הבאה אישרה שזה טופל. ההתראה על זה נשלחה ב-${ilTime(new Date(DAY - 20 * H))}.\n👌 לא צריך לעשות כלום.`, "the catalogue's to-do is told quietly as handled, the version is not: " + m.tg[0]?.text);
      ok(m.state().log.filter(e => e.a === "fixed").map(e => e.k).join() === "catalog" && Object.values(m.state().items).every(it => it.out === "fixed" && it.pend === null) && schema(m.state()) === "",
        "both closed with the outcome and without a night pointer, one outcome entry (the told to-do); schema");
      st.items["smoke:home"] = at(DAY - H); st.items["catalog"] = at(DAY - 2 * H); delete st.items["ship:done:1.40"];
      const m2 = net({ state: st }); IO.fetch = m2.fetch;
      ok(await resolve(["smoke:", "catalog"]) === 2 && m2.tg.length === 1 && m2.tg[0].text.startsWith("✅ בוצע · ") && m2.tg[0].text.includes("\nטופלו (2):\n• ")
        && m2.tg[0].text.includes("• שמות דגמים חדשים בקטלוג לבדיקה (התראה מ-"), "a problem and a to-do together: one message, \"טופלו\": " + m2.tg[0]?.text);
      ok(label("catalog").done === true && label("expiry:cert").done === undefined && label("smoke:home").done === undefined, "only a label marked done carries it");
    }
    // a closed item's night pointer is not carried into its next episode (else a daytime queued line would be rung the next morning)
    {
      const st = base(); st.items["mention:x"] = { lv: "summary", first: iso(DAY - 9 * H), last: iso(DAY - 9 * H), n: 1, sent: iso(DAY - 9 * H), pend: iso(DAY - 9 * H),
        open: false, out: "self", outAt: iso(DAY - 9 * H), u: [] };
      const x = await run({ level: "summary", key: "mention:x", state: st, now: DAY });
      ok(x.r.action === "queued" && x.st.items["mention:x"].open === true && x.st.items["mention:x"].pend === null && schema(x.st) === "", "new episode after a closed item: no night pointer " + x.r.action);
    }

    // privacy: 500 random calls; state = whitelist schema, no @, no 5+ digit runs, no 12+ character piece of any text; stdout = log lines only
    {
      const m = net({ state: { v: 1, items: {}, hb: gates(DAY), log: [] } }), texts = [];
      let seed = 7; const rnd = k => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
      const pick = a => a[rnd(a.length)];
      const bits = ["dudu.sabag@example.co.il", "76-543-21", "123-45-678", "050-1234567", "+972-52-765-4321", "4815162342", "₪12,500", "שלום", "הרכב",
        "<b>חשוב</b>", "a&amp;b", "Toyota Corolla 2019", "ת.ז. 012345678", "https://evil.example/x?u=1", "קילומטראז' 154,321"];
      const keys = () => pick(["wf:Data guard", "smoke:home+lookup", "infra:site", "guard:core:" + h12(rnd(1e6)).slice(0, 8), "review:" + h12(rnd(1e6)),
        "catalog:" + h12(rnd(9)), "mag:fail:2026-10", "seo:daily", "seo-auto:blocked:" + h12(rnd(50)).slice(0, 7), "mention:" + h12(rnd(5)), "meta:uptime"]);
      const caught = [];
      IO.out = s => caught.push(s);
      for (let i = 0; i < 500; i++) {
        const text = Array.from({ length: 2 + rnd(6) }, () => pick(bits) + " " + rnd(99999)).join(" ") + " #" + i;
        texts.push(text);
        IO.fetch = m.fetch; IO.env = { ...ENV, ALERT_ROUTE: pick(["", "critical", "all", "critical,silent,day", "all"]), BREVO_API_KEY: "b" };
        IO.now = () => DAY + rnd(72) * H;
        await alert(pick(LEVELS), keys(), text, pick(["", "https://github.com/o/r/actions/runs/123456", ["https://a.example/1", "mailto:x@y.z", "http://plain"], "https://x@y.example",
          ["https://luchit.app/?e=dudu%40gmail.com", "https://a.example/%2540x", "https://a.example/%E0%A4%A"]]),
          { today: pick(TODAY), fresh: !rnd(5), legacy: async () => !!rnd(4) });
      }
      IO.out = s => out.push(s);
      const st = m.state(), sch = schema(st);
      ok(sch === "", "privacy: whitelist schema " + sch);
      const pub = JSON.stringify({ ...st, items: Object.fromEntries(Object.entries(st.items).map(([k, it], i) => ["k" + i, { ...it, u: [] }])), log: st.log.map(e => ({ ...e, k: "k", he: "h" })) });   // he holds the key's id
      ok(st.log.every(e => e.he === label(e.k).he && e.sc === label(e.k).sect), "privacy: a log headline is the key's fixed label, never the text");
      ok(!JSON.stringify(st).includes("@"), "privacy: no @ in state");
      ok(Object.values(st.items).every(it => it.u.every(u => !/@/.test(decodeURIComponent(decodeURIComponent(u))))), "privacy: no encoded @ in kept links");
      ok(cleanLinks(["https://a.example/?e=d%40g.com", "https://a.example/?e=d%2540g.com", "https://a.example/%E0%A4%A", "https://a.example/ok"]).join() === "https://a.example/ok", "cleanLinks drops %40 and undecodable links");
      ok(!/\d{5,}/.test(pub), "privacy: no 5+ digit run in state");
      const grams = new Set(), all12 = s => { for (let i = 0; i + 12 <= s.length; i++) grams.add(s.slice(i, i + 12)); };
      all12(JSON.stringify(st)); all12(caught.join("\n"));
      ok(!texts.some(t => { for (let i = 0; i + 12 <= t.length; i++) if (grams.has(t.slice(i, i + 12))) return true; return false; }), "privacy: no text piece in state or stdout");
      ok(caught.length === 500 && caught.every(l => /^alert (<invalid-key>|[a-z][\w:+ ().-]* (silent|summary|day|critical)) -> [a-z:-]+( unsaved)?$/.test(l)), "privacy: stdout holds log lines only");
      ok(Object.keys(st.items).length > 5 && st.log.length > 100 && st.log.some(e => e.sh === 1) && st.log.some(e => e.sh === 0), "privacy: the fuzz exercised state");
    }

    // a log entry written before he/sc gets them when the state is read, so /live lists it with its headline
    {
      const m = net({ state: { v: 1, items: {}, hb: {}, log: [{ t: iso(DAY), k: "ship:done:1.35", lv: "day", a: "loud", td: "loud", sh: 1 }] } });
      IO.fetch = m.fetch; IO.env = ENV;
      const e = (await readState())?.log?.[0];
      ok(e && e.he === "גרסה 1.35 ב-Alpha, מחכה ל'פרסם' כדי להגיע לכולם" && e.sc === "wait" && schema({ v: 1, items: {}, hb: {}, log: [e] }) === "", "an old log entry gets its headline on read");
    }

    // keys and labels
    for (const k of ["plate:76-543-21", "plate:123-45-678", "plate:7654321", "x:12345", "user:dudu@example.com", "phone:050-1234567", "Bad:x",
      "x:" + "a".repeat(81), "a:b:c:d:e", "x:" + "ab ".repeat(39) + ":" + "c".repeat(40), "", "x:<b>", "num:+972-50-123-4567",
      "x:050-123-4567", "x:052-765-4321", "x:050 123 4567", "x:12.345.67", "x:76 543 21", "x:76_543_21", "x:123.45.678", "x:12.500", "x:1 234 567",
      "x:2026-10-1234567", "x:(050)1234567"]) ok(!validKey(k), "validKey rejects " + k);
    for (const k of ["wf:Web deploy (build)", "seo-auto:blocked:a1b2c3d", "catalog:" + h12("x"), "mag:fail:2026-10", "guard:core:1a2b3c4d", "smoke:home+lookup",
      "infra:quota-cf+site", "checker:data-health", "mag:pub:2026-10-18-new-cars", "infra-branches:2026-10", "x:v1.2.3"]) ok(validKey(k), "validKey accepts " + k);
    for (const f of FAMILIES_IN_USE) ok(family(f) !== null, "label for family " + f);
    for (const [f, ids] of [["smoke", "home lookup magazine applinks privacy model sitemap cert domain certcheck"], ["expiry", "cert domain certcheck"],
      ["infra", "site api mail store sitemap quota-cf quota-kv quota-brevo ssl edge read"], ["vitals", "crash anr"], ["listing:fail", "access files play"], ["prod:fail", "access promote auto"], ["safety:fail", "access files play"],
      ["truth", "page identity status test road owners km recalls settlements tow specs mods fee price value tag insight counts message buyer stats"],
      ["truth:inv", "fresh tests renewal dates reuse owners km hook price wltp recalls pubcancel lend instr first words filled"], ["pipe", "web app errors ga"],
      ["truth:deep", "identity status test road owners km recalls settlements tow specs mods fee price value insight message other"],
      ["ai", "themes triage advisor recalls shots names mag comp anomalies stlnews stl stlrev audit cause mail noise ceo-read guard kitdraft kitqa diff walk"]]) {   // every id a call site can put in the key (spec 10.1) has Hebrew
      const he = label(f + ":" + ids.split(" ").join("+")).he.split(/[\s,:]+/);
      ok(!ids.split(" ").some(i => he.includes(i)), `label ${f}: no raw id left`);
    }
    ok(label("smoke:home+lookup").he === "בדיקת האתר החי מצאה בעיה: דף הבית, בדיקת רכב" && label("wf:Data guard").he === 'הבוט "שומר הנתונים" נכשל' && label("wf:Magazine (data)").he === 'הבוט "המגזין (נתונים)" נכשל'
      && label("seo:daily").sect === "none" && label("nope:x").he === "התראה: nope:x" && label("mag:fail:2026-10").sect === "wait", "label rendering");
    ok(label("ministry:pulse").he === "משרד התחבורה לא ענה, ובדיקות הרכב נכשלו" && label("ministry:recalls").he === "מאגר של משרד התחבורה לא תקין: ריקולים לפי רכב" && !rings("ministry:pulse"), "the ministry's service and its datasets");
    ok(label("catalog").sect === "wait" && label("catalog:info").sect === "fyi" && label("catalog:info").done === undefined && areaOf("catalog:info") === "נתונים",
      "the catalogue's news line is not a to-do");
    ok(label("zonea:fail:2026-10-25").he === "יותר מדי בדיקות רכב נכשלו" && label("zonea:fail+slow:2026-10-25").he === "יותר מדי בדיקות רכב נכשלו או היו איטיות"
      && label("zonea:slow:2026-10-25").sect === "fail" && !/\d/.test(label("zonea:x:2026-10-25").he), "zone A labels: by kind, no raw date");
    ok(label("ai:themes").he === "בוט שנעזר ב-Claude לא הצליח לפנות אליו והמשיך בלעדיו: הסיכום השבועי של הביקורות" && label("ai:themes").sect === "fail"
      && label("ai:key").he.startsWith("מפתח ה-Claude API") && label("ai:key").sect === "fail" && validKey("ai:key") && validKey("ai:recalls"),
      "Claude API labels: one per bot, the key's own");
    ok(label("truth:deep:owners+km").he === "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה: בעלויות, ק״מ" && label("truth:deep:km").sect === "fyi"
      && label("truth:deep:km").done === true && label("truth:deep").he === "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה" && label("truth:deep-fail").sect === "fail" && label("ai:audit").he.endsWith("הביקורת החודשית העמוקה"),
      "the monthly deep audit: news by area, told when a clean month closes it; too few cars is a failure");
    const used = scanKeys(ROOT), missing = used.filter(k => !FAMILIES_IN_USE.some(f => f === k || f.startsWith(k + ":") || k.startsWith(f + ":")));
    ok(missing.length === 0, "call-site keys missing from FAMILIES_IN_USE: " + missing.join(", "));
    // every workflow that runs on main by itself is watched by failure-alert, each watched name has a deliberate level, and the parser sees the events
    const silentWf = unwatched(ROOT), noLevel = watchList(ROOT).filter(n => !(n in WF_LEVELS));
    ok(silentWf.length === 0, "workflows that run on main but failure-alert does not watch: " + silentWf.join(", "));
    ok(noLevel.length === 0 && watchList(ROOT).length >= 30, "failure-alert names without a WF_LEVELS level: " + noLevel.join(", "));
    {
      const tmp = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "wf-")), w = `${tmp}/.github/workflows`;
      fs.mkdirSync(w, { recursive: true });
      const put = (f, t) => fs.writeFileSync(`${w}/${f}`, t);
      put("failure-alert.yml", 'name: Failure alert\non:\n  workflow_run:\n    branches: [main]\n    workflows:\n      - "Watched"\n    types: [completed]\n');
      put("a.yml", "name: Watched\non:\n  schedule:\n    - cron: \"1 1 * * *\"\njobs: {}\n");
      put("b.yml", "name: Nightly\non:\n  schedule:\n    - cron: \"1 1 * * *\"\n  workflow_dispatch:\njobs: {}\n");
      put("c.yml", "name: Next only\non:\n  push:\n    branches: [next]\n  pull_request:\njobs: {}\n");
      put("d.yml", "name: Main push\non:\n  push:\n    branches:\n      - next\n      - main\n    paths: [\"x\"]\njobs: {}\n");
      put("e.yml", "name: Any push\non:\n  push:\n    paths: [\"x\"]\njobs: {}\n");
      put("f.yml", "name: Manual\non:\n  workflow_dispatch:\njobs: {}\n");
      put("g.yml", "name: Maintenance\non:\n  push:\n    branches: [maintenance]\njobs: {}\n");
      put("h.yml", "name: Inspect datasets\non:\n  workflow_dispatch:\n    inputs:\n      script:\n        type: string\njobs: {}\n");
      const u = unwatched(tmp).map(x => x.replace(/ \(.*$/, "")).sort().join();
      fs.rmSync(tmp, { recursive: true, force: true });
      ok(u === "Any push,Main push,Manual,Nightly", "unwatched: schedules, pushes that reach main and starts by hand, nothing else: " + u);
    }
    out.length = 0;

    // CLI: marker contract, wf lookup, --repeat, shadow record budget
    const runCli = async (argv, o = {}) => {
      const m = o.m || net({ state: o.state ?? base(), get: o.get, put: o.put, tg: o.tg });
      IO.fetch = m.fetch; IO.env = { ...ENV, ...(o.env || {}) }; IO.now = () => o.now ?? DAY; out = [];
      const code = await cli(argv, () => o.stdin ?? "");
      return { code, out: out.slice(), last: out.at(-1), m };
    };
    let c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x", "--link", "https://github.com/o/r/actions/runs/1"]);
    ok(c.code === 0 && c.last === "ALERT_DONE loud 1" && c.out.length === 2 && c.out[0] === "alert guard:break:a1b2c3d4 day -> loud", "cli send: DONE last " + c.out);
    c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { put: ["hang-hard"] });
    ok(c.code === 0 && c.out.includes("ALERT_DONE loud 1") && c.last === "ALERT_DONE loud 1", "cli: DONE printed before the state write");
    c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { tg: [{ status: 500 }, { status: 500 }] });
    ok(c.code === 0 && c.last === "ALERT_LEGACY" && c.m.state().log.at(-1).a === "failed", "cli: Telegram failed -> ALERT_LEGACY");
    c = await runCli(["send", "summary", "catalog:" + h12("x"), "--today", "loud", "--plain", "--text", "x"]);
    ok(c.code === 0 && c.last === "ALERT_DONE queued 1", "cli: queued");
    c = await runCli(["send", "day", "plate:76-543-21", "--today", "loud", "--text", "x"]);
    ok(c.code === 0 && c.last === "ALERT_LEGACY", "cli: invalid key -> ALERT_LEGACY");
    for (const argv of [["send", "day"], ["send", "bogus", "k:x", "--today", "loud", "--text", "x"], ["send", "day", "k:x", "--today", "maybe", "--text", "x"],
      ["send", "day", "k:x", "--today", "loud"], ["send", "day", "k:x", "--today", "loud", "--text", "x", "--file", "f"], ["frob"], ["wf"], ["send", "day", "k:x", "--bogus"],
      ["--stdin"]]) {
      c = await runCli(argv);
      ok(c.code === 2 && !c.out.some(l => l.startsWith("ALERT_")), "cli usage error exit 2, no marker: " + argv.join(" "));
    }
    c = await runCli(["--stdin"], { stdin: JSON.stringify({ level: "day", key: "webwatch:rollback", text: "x", link: "", today: "loud", plain: true, fresh: false }) });
    ok(c.last === "ALERT_DONE loud 1" && c.m.tg[0].parse_mode === undefined, "cli --stdin, plain");
    c = await runCli(["wf", "Ownership data mirror", "--today", "loud", "--text", "x", "--link", "https://github.com/o/r/actions/runs/1"]);
    ok(c.out[0] === "alert wf:Ownership data mirror silent -> quiet" && c.last === "ALERT_DONE quiet 1" && c.m.tg[0].disable_notification === true, "wf: Ownership data mirror -> silent, sent quietly " + c.out[0]);
    c = await runCli(["wf", "Ministry watch", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Ministry watch day -> quiet" && c.m.tg[0].text.endsWith(SOFT_FAIL), "wf: Ministry watch -> day, a fault for its thread " + c.out[0]);
    c = await runCli(["wf", "Production", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Production day -> loud" && c.last === "ALERT_DONE loud 1", "wf: Production rings (his own release) " + c.out[0]);
    c = await runCli(["wf", "Web deploy (build)", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Web deploy (build) critical -> loud", "wf: Web deploy -> critical");
    c = await runCli(["wf", "Something New", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Something New day -> quiet" && c.last === "ALERT_DONE quiet 1", "wf: unknown name -> day");
    c = await runCli(["wf", "Competitor check (23 4 1 * *)", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Competitor check summary -> quiet", "wf: a slot run's cron line is left out of the key and the level " + c.out[0]);
    ok(wfLevel("Magazine (data) (30 5 * * 4)") === "day" && wfLevel("Exploratory walk (7 3 * * 1)") === "summary" && noSlot("Fix (#23)") === "Fix (#23)", "wfLevel without the cron line");
    {
      const m = net({ state: base() });
      await runCli(["wf", "Production", "--today", "loud", "--text", "x"], { m });
      c = await runCli(["wf", "Production", "--today", "silent", "--text", "x", "--repeat"], { m, now: DAY + H });
      ok(c.last === "ALERT_DONE deduped 1" && m.tg.length === 1, "wf --repeat inside 22.5 h -> deduped");
      c = await runCli(["wf", "Production", "--today", "silent", "--text", "x", "--repeat"], { m, now: DAY + 23 * H });
      ok(c.last === "ALERT_DONE remind 1" && m.tg.length === 2 && m.tg[1].text.startsWith("🔁"), "wf --repeat after 22.5 h -> reminder");
      c = await runCli(["wf", "Production", "--today", "loud", "--text", "x"], { m, now: DAY + 24 * H });
      ok(c.last === "ALERT_DONE loud 1" && m.tg.length === 3, "wf without --repeat -> a fresh episode, loud");
    }
    {   // told: a workflow whose own script told the failure since the run started (Production's promote) is not told again
      const st = base(), started = iso(DAY - 10 * 6e4);
      st.items["prod:fail:promote"] = { lv: "day", first: iso(DAY - 5 * 6e4), last: iso(DAY - 5 * 6e4), n: 1, sent: iso(DAY - 5 * 6e4), pend: null, open: true, u: [] };
      const ask = async (name, since, o = {}) => (await runCli(["told", name, since], { state: st, ...o })).last;
      ok(await ask("Production", started) === "told: prod:fail:promote", "told: its own script's key was seen since the run started");
      ok(await ask("Production", iso(DAY - 60e3)) === "told: no", "told: an older failure of the same key is not this run's");
      ok(await ask("Data guard", started) === "told: no" && await ask("Release watch", started) === "told: no", "told: only the workflows of SELF_TOLD");
      ok(await ask("Production", started, { get: ["bad"] }) === "told: no", "told: the state was not read, so the failure is told");
      c = await runCli(["told", "Production", "yesterday"]);
      ok(c.code === 2 && !c.out.length && (await runCli(["told", "Production"])).code === 2, "told: usage errors");
      for (const [n, ks] of Object.entries(SELF_TOLD)) ok(WF_LEVELS[n] && ks.length && ks.every(k => validKey(k) && label(k).sect === "fail" && rings(k)), "told: a known workflow and the keys of real failures: " + n);
    }
    {   // recovered: a green run closes exactly its own open failure and tells it once
      const st = base(), f = t => ({ lv: "day", first: iso(t), last: iso(t), n: 2, sent: iso(t), pend: null, open: true, u: ["https://github.com/o/r/actions/runs/1"] });
      st.items["wf:Site smoke test"] = f(DAY - 3 * H); st.items["wf:Site smoke test (after deploy)"] = f(DAY - 3 * H);
      const m = net({ state: st });
      c = await runCli(["recovered", "Site smoke test", "--link", "https://github.com/o/r/actions/runs/2"], { m });
      const s1 = m.state();
      ok(c.code === 0 && c.last === "recovered: closed and told" && !s1.items["wf:Site smoke test"].open && s1.items["wf:Site smoke test"].out === "fixed"
        && s1.items["wf:Site smoke test (after deploy)"].open, "recovered closes exactly its run name");
      ok(m.tg.length === 1 && m.tg[0].disable_notification === true && m.tg[0].text.startsWith(`✅ בוצע · בוטים\nהבוט "${botHe("Site smoke test")}" רץ שוב בהצלחה\nההתראה עליו נשלחה ב-`)
        && m.tg[0].text.endsWith("\n🔗 https://github.com/o/r/actions/runs/2"), "recovered tells it quietly: " + m.tg[0]?.text);
      const p = m.puts;
      c = await runCli(["recovered", "Site smoke test", "--link", "https://github.com/o/r/actions/runs/3"], { m });
      ok(c.last === "recovered: nothing open" && m.puts === p && m.tg.length === 1, "recovered again: nothing open, nothing sent");
      c = await runCli(["recovered", "Site smoke test (after deploy)"], { m, env: { DRY: "1" } });
      ok(c.last === "recovered: nothing open" && m.puts === p, "recovered in DRY does nothing");
      c = await runCli(["recovered"], { m });
      ok(c.code === 2 && !c.out.length, "recovered without a name: usage error");
    }
    {   // self-repair: a problem that is already over, one quiet message, recorded closed; a later failure is a new, loud episode
      const m = net({ state: base() });
      c = await runCli(["wf", "Data guard", "--html", "--today", "silent", "--text", "<b>✅ בוצע · בוטים</b>\nx", "--link", "https://github.com/o/r/actions/runs/1", "--outcome", "self"], { m });
      const it = m.state().items["wf:Data guard"];
      ok(c.last === "ALERT_DONE quiet 1" && m.tg.length === 1 && m.tg[0].disable_notification === true && m.tg[0].parse_mode === "HTML" && !m.tg[0].text.includes("🔕"),
        "outcome self: one quiet HTML message, without the quiet note");
      ok(it.open === false && it.out === "self" && it.n === 1 && !!it.sent && schema(m.state()) === "", "outcome self: recorded as closed");
      c = await runCli(["wf", "Data guard", "--html", "--today", "loud", "--text", "x"], { m, now: DAY + H });
      ok(c.last === "ALERT_DONE quiet 1" && m.tg.length === 2 && m.tg[1].text === "x\n" + SOFT_FAIL && m.state().items["wf:Data guard"].open && m.state().items["wf:Data guard"].n === 1
        && m.state().items["wf:Data guard"].first === iso(DAY + H) && !("out" in m.state().items["wf:Data guard"]), "a failure after a self-repair is a new episode");
      c = await runCli(["wf", "Magazine (data)", "--of", "Magazine", "--today", "loud", "--text", "x"]);
      ok(c.out[0] === "alert wf:Magazine (data) day -> quiet", "wf --of: the workflow's level " + c.out[0]);
      c = await runCli(["wf", "SEO check (x)", "--today", "loud", "--text", "x"]);
      ok(c.out[0] === "alert wf:SEO check (x) summary -> quiet" && c.last === "ALERT_DONE quiet 1", "a run name without --of falls back to its workflow's level " + c.out[0]);
      c = await runCli(["wf", "UI guardian (browser)", "--today", "loud", "--text", "x"]);
      ok(c.out[0] === "alert wf:UI guardian (browser) day -> quiet", "UI guardian: day");
      c = await runCli(["wf", "Data guard", "--today", "loud", "--text", "x", "--outcome", "fixed"]);
      ok(c.code === 2 && !c.out.some(l => l.startsWith("ALERT_")), "wf --outcome other than self: usage error");
    }
    {   // the morning ledger: every problem of the last 24 h and what happened to it
      const now = Date.parse("2026-10-20T05:20:00Z"), st = base();
      const it = (last, o = {}) => ({ lv: "day", first: iso(last), last: iso(last), n: 1, sent: iso(last), pend: null, open: true, u: [], ...o });
      st.items["wf:Data guard"] = it(now - 6 * H, { open: false, out: "self", outAt: iso(now - 6 * H) });
      st.items["truth:specs"] = it(now - 20 * H, { open: false, out: "fixed", outAt: iso(now - 2 * H) });
      st.items["smoke:home"] = it(now - H, { n: 3 });
      st.items["smoke:lookup"] = it(now - 30 * H);   // older than 24 h: not listed, but still open, so it is in the morning ring
      st.items["ship:done:1.38"] = it(now - H);   // a decision, not a problem
      const t = ledgerText(st, now);
      ok(t === ["🔵 לידיעה · בוטים", "📋 תקלות ב-24 השעות האחרונות ומה קרה איתן (3)",
        `🟠 בדיקת האתר החי מצאה בעיה: דף הבית · עוד לא אושר שטופל · 3 פעמים, אחרון ${ilTime(new Date(now - H))}`,
        `✅ בדיקת הנתונים היומית מצאה פער מול משרד התחבורה: מפרט · נבדק שוב ועבר · ${ilTime(new Date(now - 2 * H))}`,
        `✅ הבוט "${botHe("Data guard")}" נכשל · תוקן לבד בהרצה חוזרת · ${ilTime(new Date(now - 6 * H))}`,
        "👉 מה לעשות: כלום כרגע. מה שעוד לא אושר עובר לשרשור האחראי בבדיקת הבוקר, ואם יצטרכו אותך תגיע הודעה נפרדת."].join("\n"), "ledger text:\n" + t);
      ok(ledgerText(base(), now) === "" && ledgerText({ ...base(), items: { "smoke:lookup": st.items["smoke:lookup"] } }, now) === "", "ledger: nothing in 24 h, no message");
      ok(ledgerText({ ...base(), items: { "truth:specs": st.items["truth:specs"] } }, now).endsWith("\n👌 לא צריך לעשות כלום."), "ledger: everything closed, nothing to do");
      const many = base(); for (let i = 0; i < 14; i++) many.items["wf:Bot " + i] = it(now - (i + 1) * 6e4);
      const tm = ledgerText(many, now).split("\n");
      ok(tm.length === 16 && tm[14] === "ועוד 2" && tm[2].includes('"Bot 0"'), "ledger: at most 12 lines, newest first, then the rest counted");
      st.hb = { daily: "2026-10-19", dailyAt: iso(now - 24 * H) };
      const m = net({ state: st });
      let d = await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now });
      ok(d.code === 0 && d.out.includes("ledger sent") && m.tg.length === 2 && m.tg[1].disable_notification === true && m.tg[1].text === t, "daily sends the ledger quietly " + d.out);
      ok(m.tg[0].disable_notification === false && m.tg[0].text === ["🟠 לטיפול היום · בוטים", "⏳ פתוח כבר יותר מיממה (1)", `• בדיקת האתר החי מצאה בעיה: בדיקת רכב (מאז ${ilTime(new Date(now - 30 * H))})`,
        "👉 מה לעשות: השרשור האחראי כבר קיבל את זה ועוד לא סגר. אפשר לשאול אותו מה מעכב."].join("\n"), "daily rings for a fault open for more than a day:\n" + m.tg[0].text);
      const m3 = net({ state: st });
      d = await runCli(["daily"], { m: m3, env: { DRY: "1" }, now });
      ok(d.out.includes("would ring 0, and 1 open for more than a day") && d.out.includes("would send the ledger") && m3.tg.length === 0 && m3.puts === 0, "daily dry: would send the ledger");
      // the uptime Worker reports again: its open alert is closed and told, and the ledger read after it shows it closed
      const s2 = base(); s2.hb = { daily: "2026-10-19", dailyAt: iso(now - 24 * H), uptimeSeenAt: iso(now - 30 * H) };
      s2.items["meta:uptime"] = it(now - 20 * H);
      const m4 = net({ state: s2, health: { tick: iso(now - 5 * 6e4) } });
      d = await runCli(["daily"], { m: m4, env: { GITHUB_EVENT_NAME: "schedule", ALERT_UPTIME_URL: "https://luchit-uptime.test/" }, now });
      ok(d.out.includes("uptime alert closed") && m4.state().items["meta:uptime"].out === "fixed" && m4.tg.length === 2
        && m4.tg[0].text.startsWith("✅ בוצע · בוטים\nחזר לתקין: בדיקת הזמינות ב-Cloudflare לא מדווחת") && m4.tg[1].text.includes("✅ בדיקת הזמינות ב-Cloudflare לא מדווחת · נבדק שוב ועבר"),
        "daily: the uptime Worker is back, its alert is closed, told and in the ledger " + d.out);
      // the Sunday summary went out late: mark-summary closes Monday's alert
      const s3 = base(); s3.items["weekly:missing"] = it(DAY - 2 * H);
      const m5 = net({ state: s3 });
      d = await runCli(["mark-summary"], { m: m5 });
      ok(d.out.includes("missing-summary alert closed") && m5.state().items["weekly:missing"].out === "fixed" && m5.tg.length === 1, "mark-summary closes the missing-summary alert " + d.out);
    }
    {   // a week of the ring rule: a bot that fails every day rings once a morning from the day it is open for more than a day, until it passes
      const D0 = Date.parse("2026-10-20T00:00:00Z"), at = (d, h) => D0 + d * 24 * H + h * H, m = net({ state: { v: 1, items: {}, hb: { daily: "2026-10-19", dailyAt: iso(at(-1, 5.3)), summaryAt: iso(at(-2, 6)) }, log: [] } });
      const morning = async d => { const n0 = m.tg.length; await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now: at(d, 5.3) }); return m.tg.slice(n0).filter(x => !x.disable_notification).map(x => x.text); };
      const fail = (d, h, ...x) => runCli(["wf", "Data truth", "--today", "loud", "--text", "x", ...x], { m, now: at(d, h) });
      ok((await morning(0)).length === 0, "ring rule: a clean morning");
      ok((await fail(0, 9)).last === "ALERT_DONE quiet 1" && m.tg.at(-1).disable_notification === true, "ring rule: the first failure is quiet");
      ok((await morning(1)).length === 0, "ring rule: 20 hours later, not yet");
      ok((await fail(1, 9)).last === "ALERT_DONE quiet 1" && m.state().items["wf:Data truth"].first === iso(at(0, 9)) && m.state().items["wf:Data truth"].n === 2, "ring rule: the next day's failure is quiet and keeps the start");
      let r = await morning(2);
      ok(r.length === 1 && r[0].includes("⏳ פתוח כבר יותר מיממה (1)") && r[0].includes(`(מאז ${ilTime(new Date(at(0, 9)))})`), "ring rule: open for more than a day, one ring " + r);
      ok((await fail(2, 9, "--repeat")).last === "ALERT_DONE deduped 1", "ring rule: a repeat inside the episode is not sent");
      r = await morning(3);
      ok(r.length === 1, "ring rule: seen again since, so it rings again the next morning");
      ok((await morning(4)).length === 0, "ring rule: not seen since the last ring, no ring");
      ok(m.state().items["wf:Data truth"].open === true && schema(m.state()) === "" && m.state().log.filter(e => e.a === "ring").length === 2, "ring rule: state");
      await runCli(["recovered", "Data truth"], { m, now: at(4, 9) });
      ok(m.state().items["wf:Data truth"].open === false && m.tg.at(-1).text.startsWith("✅ בוצע"), "ring rule: a green run closes it and tells the end");
      ok((await fail(5, 9)).last === "ALERT_DONE quiet 1" && m.state().items["wf:Data truth"].first === iso(at(5, 9)) && m.state().items["wf:Data truth"].n === 1, "ring rule: after the close, a new start");
      ok((await morning(6)).length === 0, "ring rule: a new fault, no ring in its first day");
    }
    {   // what is in the morning ring's second part, and that both parts share one message
      const now = Date.parse("2026-10-20T05:20:00Z"), st = base(), it = (h, o = {}) => ({ lv: "day", first: iso(now - h * H), last: iso(now - h * H), n: 1, sent: iso(now - h * H), pend: null, open: true, u: [], ...o });
      st.items["truth:specs"] = it(30); st.items["workers:refused:luchit-api"] = it(26); st.items["mag:fail:2026-10"] = it(26);   // two faults; a thread's to-do
      st.items["truth:km"] = it(23); st.items["truth:fee"] = it(80);   // less than a day; not seen for three days
      st.items["truth:deep"] = it(30); st.items["wf:SEO check"] = it(30, { lv: "summary" }); st.items["prod:wait:1:a"] = it(30);   // news; a quiet level; a key that rings by itself
      st.items["pipe:web"] = it(30, { open: false, out: "fixed", outAt: iso(now - H) }); st.items["pipe:app"] = it(30, { rang: iso(now - 24 * H) });   // closed; rang and not seen since
      ok(overdue(st, now).map(([k]) => k).join() === "truth:specs,workers:refused:luchit-api", "overdue: open faults of the quiet kind, oldest first: " + overdue(st, now).map(([k]) => k));
      st.items["ship:done:1.40"] = it(6, { pend: iso(now - 6 * H) }); st.hb = { daily: "2026-10-19", dailyAt: iso(now - 24 * H) };
      const m = net({ state: st });
      await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now });
      const loud = m.tg.filter(x => !x.disable_notification);
      ok(loud.length === 1 && /^🟠 לטיפול היום · בוטים\n☀️ מה קרה בלילה \(1\)\n• גרסה 1\.40 [^]*\n\n⏳ פתוח כבר יותר מיממה \(2\)\n• /.test(loud[0].text), "one ring for the night and for the old ones:\n" + loud.map(x => x.text));
      ok(m.state().items["truth:specs"].rang === iso(now) && m.state().items["ship:done:1.40"].pend === null && overdue(m.state(), now + 24 * H).map(([k]) => k).join() === "truth:km" && schema(m.state()) === "", "the ring is recorded on each of them, and the next morning holds only what is newly old");
    }
    {
      const t1 = Date.now();
      c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { env: { ALERT_ROUTE: "" }, get: [{ wait: 7000 }], put: [{ wait: 7000 }] });
      const el = Date.now() - t1;
      ok(c.last === "ALERT_LEGACY" && c.m.gets === 1 && c.m.puts === 1 && el < ms(13000) && el >= ms(9500), `cli shadow record: one GET, one PUT, 10 s budget (${el} ms scaled)`);
      c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { env: { ALERT_ROUTE: "" } });
      ok(c.out[0] === "alert guard:break:a1b2c3d4 day -> shadow:loud" && c.last === "ALERT_LEGACY" && c.m.state().log.at(-1).sh === 1 && c.m.tg.length === 0, "cli shadow: records, then ALERT_LEGACY");
      // the shell's own send may have failed, so the shadow record must not make the first routed occurrence a dedupe
      ok(c.m.state().items["guard:break:a1b2c3d4"].sent === null, "cli shadow leaves sent unset");
      c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { m: c.m, now: DAY + H });
      ok(c.last === "ALERT_DONE loud 1" && c.m.tg.length === 1, "cli: routed after a cli shadow is sent, not deduped " + c.last);
    }
    {   // the real process: marker is the last line and exit 0 without a token; usage error exit 2
      const env = { PATH: process.env.PATH, HOME: process.env.HOME || "/tmp" };
      const p1 = cp.spawnSync(process.execPath, [SELF, "send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { env, encoding: "utf8", timeout: 20000 });
      ok(p1.status === 0 && p1.stdout.trim().split("\n").at(-1) === "ALERT_LEGACY", "process: no token -> ALERT_LEGACY, exit 0");
      const p2 = cp.spawnSync(process.execPath, [SELF, "send"], { env, encoding: "utf8", timeout: 20000 });
      ok(p2.status === 2 && !p2.stdout.includes("ALERT_"), "process: usage error exit 2");
      const p3 = cp.spawnSync(process.execPath, [SELF, "--stdin"], { env, input: JSON.stringify({ level: "critical", key: "x:y", text: "x", today: "loud" }), encoding: "utf8", timeout: 20000 });
      ok(p3.status === 0 && p3.stdout.trim().split("\n").at(-1) === "ALERT_LEGACY", "process: --stdin");
    }

    // daily and mark-summary
    {
      const st = base(); st.hb = { daily: "2026-10-19", dailyAt: iso(DAY - 24 * H) };
      st.items["mag:fail:2026-10"] = { lv: "day", first: iso(DAY - 8 * H), last: iso(DAY - 8 * H), n: 1, sent: iso(DAY - 8 * H), pend: iso(DAY - 8 * H), open: true, u: [] };
      st.items["old:x"] = { lv: "day", first: iso(DAY - 30 * 864e5), last: iso(DAY - 22 * 864e5), n: 1, sent: null, pend: null, open: false, u: [] };
      // sent in the night, closed two minutes later (as 1.38.3 on 27.10): not rung
      st.items["ship:done:1.40"] = { lv: "day", first: iso(DAY - 7 * H), last: iso(DAY - 7 * H), n: 1, sent: iso(DAY - 7 * H), pend: iso(DAY - 7 * H), open: false, out: "fixed",
        outAt: iso(DAY - 7 * H + 12e4), u: [] };
      const m = net({ state: st });
      let d = await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now: Date.parse("2026-10-20T05:20:00Z") });
      const s1 = m.state();
      ok(d.code === 0 && m.tg.length === 1 && m.tg[0].disable_notification === false && m.tg[0].text.includes("כתבת מגזין לא פורסמה, הבדיקות נכשלו: 2026-10 (04:00)")
        && m.tg[0].text.includes("מה קרה בלילה (1)") && !m.tg[0].text.includes("1.40"), "daily: one loud morning ring, without what closed in the night " + d.out);
      ok(s1.items["mag:fail:2026-10"].pend === null && s1.log.some(e => e.a === "ring") && !s1.items["old:x"] && s1.hb.daily === "2026-10-20" && s1.hb.tgOkAt, "daily: pend cleared, pruned, claimed");
      ok(!!m.files["heartbeat.json"] && J(m.files["heartbeat.json"].text).t, "daily: heartbeat written");
      d = await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now: Date.parse("2026-10-20T06:20:00Z") });
      ok(d.code === 0 && m.tg.length === 1 && d.last === "daily: already done today", "daily: second run the same day does nothing");
      // audit 6.12 W1-04: a run after the day is done (or an early or late one) still checks the uptime Worker
      const UP = { GITHUB_EVENT_NAME: "schedule", ALERT_UPTIME_URL: "https://luchit-uptime.test/" };
      const sd = { ...base(), hb: { daily: "2026-10-20", dailyAt: iso(Date.parse("2026-10-20T05:20:00Z")), uptimeSeenAt: iso(Date.parse("2026-10-20T05:20:00Z")) } };
      const md = net({ state: sd });
      d = await runCli(["daily"], { m: md, env: UP, now: Date.parse("2026-10-20T13:00:00Z") });
      ok(d.code === 0 && d.out.includes("uptime worker: stale") && d.out.includes("alert meta:uptime day -> loud") && md.tg.length === 1
        && md.tg[0].text.includes("שומר הזמינות של האתר לא דיווח מאז") && md.state().items["meta:uptime"]?.open === true && md.state().hb.daily === "2026-10-20"
        && d.last === "daily: already done today", "daily: a run after the day is done alerts a stale uptime Worker and does not redo the day " + d.out);
      d = await runCli(["daily"], { m: md, env: UP, now: Date.parse("2026-10-20T15:00:00Z") });
      ok(d.out.includes("uptime worker: stale") && md.tg.length === 1, "daily: the stale Worker is not paged twice the same day " + d.out);
      const mo = net({ state: sd, health: { tick: iso(Date.parse("2026-10-20T12:55:00Z")) } });
      d = await runCli(["daily"], { m: mo, env: UP, now: Date.parse("2026-10-20T13:00:00Z") });
      ok(d.out.includes("uptime worker: ok") && mo.tg.length === 0 && mo.puts === 0 && d.last === "daily: already done today", "daily: a done run with a live Worker sends and writes nothing " + d.out);
      const mn = net({ state: { ...sd, hb: { ...sd.hb, daily: "2026-10-20" } } });
      d = await runCli(["daily"], { m: mn, env: UP, now: Date.parse("2026-10-21T01:00:00Z") });
      ok(/before 08:00/.test(d.last) && d.out.includes("alert meta:uptime day -> night") && mn.tg.every(x => x.disable_notification === true) && mn.state().items["meta:uptime"]?.pend,
        "daily: an early night run finds a stale Worker, tells it quietly and keeps it for the morning ring " + JSON.stringify(mn.tg.map(x => x.disable_notification)) + " " + d.out);
      const mx = net({ state: sd });
      d = await runCli(["daily"], { m: mx, env: { ...UP, DRY: "1" }, now: Date.parse("2026-10-20T13:00:00Z") });
      ok(d.out.includes("would alert meta:uptime") && mx.tg.length === 0 && mx.puts === 0, "daily dry: a done run would alert and writes nothing " + d.out);
      // audit 6.12 W1-03: the Worker marks the backup clock not ok after repeated errors; any Alert daily run raises it once, quietly
      const T13 = Date.parse("2026-10-20T13:00:00Z"), hc = { tick: iso(T13 - 5 * 6e4), clock: { on: true, ok: false, err: "errors", last: "live-watch.yml 422" } };
      const mc = net({ state: sd, health: hc });
      d = await runCli(["daily"], { m: mc, env: UP, now: T13 });
      ok(d.out.includes("backup clock: not ok (errors: live-watch.yml 422)") && d.out.includes("alert meta:clock summary -> quiet") && mc.tg.length === 1
        && mc.tg[0].disable_notification === true && mc.state().items["meta:clock"]?.open === true && d.last === "daily: already done today", "daily: a clock with errors is told once, quietly " + d.out);
      hc.tick = iso(T13 + 2 * H - 5 * 6e4);
      d = await runCli(["daily"], { m: mc, env: UP, now: T13 + 2 * H });
      ok(mc.tg.length === 1 && d.out.includes("alert meta:clock summary -> deduped"), "daily: the same clock episode is not told twice " + d.out);
      hc.tick = iso(T13 - 5 * 6e4);
      const mr = net({ state: sd, health: { ...hc, clock: { on: true, ok: false, err: "refused", last: null } } });
      d = await runCli(["daily"], { m: mr, env: UP, now: T13 });
      ok(!d.out.includes("alert meta:clock") && mr.tg.length === 0, "daily: a refused token is left to the Worker's own alert " + d.out);
      const sk = { ...sd, items: { "meta:clock": { lv: "summary", first: iso(T13 - 5 * H), last: iso(T13 - 5 * H), n: 1, sent: iso(T13 - 5 * H), pend: null, open: true, u: [] } } };
      const mk = net({ state: sk, health: { tick: iso(T13 - 5 * 6e4), clock: { on: true, ok: true, err: null, last: null } } });
      d = await runCli(["daily"], { m: mk, env: UP, now: T13 });
      ok(d.out.includes("clock alert closed") && mk.state().items["meta:clock"].open === false, "daily: the clock ok again closes its alert " + d.out);
      const mf = net({ state: sd, health: { tick: iso(T13 - 5 * 6e4), clock: { on: false, ok: true } } });
      d = await runCli(["daily"], { m: mf, env: UP, now: T13 });
      ok(!d.out.includes("backup clock") && mf.tg.length === 0, "daily: a clock that is off (no token or CLOCK=off) is not checked " + d.out);
      d = await runCli(["daily"], { m, env: { GITHUB_EVENT_NAME: "schedule" }, now: Date.parse("2026-10-21T04:20:00Z") });
      ok(d.code === 0 && /before 08:00/.test(d.last), "daily: early scheduled line skips");
      const m2 = net({ state: { ...base(), hb: { summaryAt: iso(Date.parse("2026-10-11T05:30:00Z")), uptimeSeenAt: iso(DAY - 24 * H) } }, tgSelf: 401 });
      d = await runCli(["daily"], { m: m2, env: { BREVO_API_KEY: "b", ALERT_UPTIME_URL: "https://luchit-uptime.test/" }, now: Date.parse("2026-10-19T06:30:00Z") });
      ok(d.code === 1 && m2.mails.some(x => x.subject.includes("טלגרם")) && d.out.includes("email path: on"), "daily: Telegram self-test failure -> email + red");
      ok(d.out.includes("alert meta:uptime day -> loud") && d.out.includes("alert weekly:missing day -> quiet"), "daily: uptime stale and Monday checks " + d.out);
      ok(m2.state().hb.tgFailAt && !m2.state().hb.tgOkAt, "daily: tgFailAt");
      const m3 = net({ state: st });
      d = await runCli(["daily"], { m: m3, env: { DRY: "1" }, now: Date.parse("2026-10-20T05:20:00Z") });
      ok(d.out.includes("would ring 1") && m3.puts === 0 && m3.tg.length === 0 && m3.mails.length === 0, "daily: dry run sends and writes nothing");
      d = await runCli(["mark-summary"], { m: m3 });
      ok(d.code === 0 && m3.state().hb.summaryAt === iso(DAY), "mark-summary");
    }
  } finally { Object.assign(IO, keep); }
  process.stdout.write(bad ? `selftest: ${bad} of ${n} checks FAILED\n` : `selftest ok (${n} checks)\n`);
  return bad ? 1 : 0;
}
// whitelist schema of state.json ("" when it matches)
function schema(s) {
  const isoRe = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, isoN = v => v === null || (typeof v === "string" && isoRe.test(v));
  if (!s || JSON.stringify(Object.keys(s).sort()) !== '["hb","items","log","v"]' || s.v !== 1) return "top level";
  const IT = { lv: v => LEVELS.includes(v), src: v => typeof v === "string" && v.length <= 80, u: v => Array.isArray(v) && v.length <= 3 && cleanLinks(v).length === v.length,
    first: isoN, last: isoN, n: v => Number.isInteger(v) && v > 0, sent: isoN, pend: isoN, rang: isoN, open: v => typeof v === "boolean",
    out: v => v === "fixed" || v === "self", outAt: isoN };
  for (const [k, it] of Object.entries(s.items)) {
    if (!validKey(k)) return "item key";
    for (const [f, v] of Object.entries(it)) if (!IT[f] || !IT[f](v)) return "item field " + f;
  }
  const HB = { daily: v => /^\d{4}-\d\d-\d\d$/.test(v), dailyAt: isoN, summaryAt: isoN, tgOkAt: isoN, tgFailAt: isoN, uptimeSeenAt: isoN };
  for (const [f, v] of Object.entries(s.hb)) if (!HB[f] || !HB[f](v)) return "hb field " + f;
  const LG = { t: isoN, k: validKey, lv: v => LEVELS.includes(v), a: v => ACTIONS.includes(v), td: v => TODAY.includes(v), sh: v => v === 0 || v === 1,
    he: v => typeof v === "string" && v.length > 0 && v.length <= 240, sc: v => ["wait", "fail", "fyi", "none"].includes(v) };
  for (const e of s.log) { if (Object.keys(e).length !== 8) return "log entry"; for (const [f, v] of Object.entries(e)) if (!LG[f] || !LG[f](v)) return "log field " + f; }
  return "";
}
// alert keys used at the converted call sites (files that load the router), as static stems
function scanKeys(root) {
  const found = new Set(), K = "([a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)*)";
  const RES = [new RegExp(`alert\\.mjs\\s+send\\s+\\S+\\s+["']?${K}`, "g"), new RegExp(`\\blevel:\\s*[^,}]+,\\s*key:\\s*["'\`]${K}`, "g"),
    new RegExp(`router\\??\\.alert\\(\\s*[^,]+,\\s*["'\`]${K}`, "g"), new RegExp(`router\\??\\.resolve\\(\\s*\\[?\\s*["'\`]${K}`, "g"),
    new RegExp(`\\btg\\s+".*"\\s+(?:true|false)\\s+\\w+\\s+"${K}`, "g")];
  for (const dir of [".github/workflows", ".github/scripts", "analytics"]) {
    let names = [];
    try { names = fs.readdirSync(`${root}/${dir}`); } catch { continue; }
    for (const f of names) {
      if (!/\.(m?js|cjs|py|ya?ml|sh)$/.test(f) || /^(alert\.mjs|alert\.py|waiting\.mjs|alert-fallback\.test\.sh|alert-check\.yml)$/.test(f)) continue;
      const src = fs.readFileSync(`${root}/${dir}/${f}`, "utf8");
      if (!/alert\.mjs|import alert as router/.test(src)) continue;
      if (/alert\.mjs\s+wf\b/.test(src)) found.add("wf");
      for (const re of RES) for (const m of src.matchAll(re)) found.add(m[1].replace(/:$/, ""));
    }
  }
  return [...found];
}

// failure-alert.yml's watch list, and the workflows on main that are not in it: those that start by themselves (a schedule, a push to main, a
// workflow_run on main) and, since 22.12.2026, those started by hand (Production, CEO notify and Magazine unpublish crashed with no word to
// anyone). With GitHub's own failure emails switched off (QA 26.10), such a workflow would fail silently. Failure alert cannot watch itself
// (the morning triage reads its runs), and the two of BY_HAND are read by whoever starts them.
const BY_HAND = new Set(["Inspect datasets", "Telegram test"]);
function watchList(root) {
  const fa = fs.readFileSync(`${root}/.github/workflows/failure-alert.yml`, "utf8"), list = fa.slice(fa.indexOf("workflows:"), fa.indexOf("types:"));
  return [...list.matchAll(/^\s+- "([^"]+)"/gm)].map(m => m[1]);
}
function unwatched(root) {
  const dir = `${root}/.github/workflows`, watched = new Set(watchList(root)), out = [];
  for (const f of fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f))) {
    const src = fs.readFileSync(`${dir}/${f}`, "utf8"), name = ((/^name:[ \t]*(.+?)[ \t]*$/m.exec(src) || [])[1] || "").replace(/^["']|["']$/g, "");
    const on = (/^on:[ \t]*\n([\s\S]*?)^\S/m.exec(src) || [])[1] || "";
    const block = key => (new RegExp(`^  ${key}:[^\\n]*\\n((?:(?:    [^\\n]*)?\\n)*)`, "m").exec(on) || [])[1];
    const onMain = key => {   // the event is listed and has no branch filter, or its filter names main
      if (!new RegExp(`^  ${key}:`, "m").test(on)) return false;
      const b = block(key) || "", br = /branches:[ \t]*\[([^\]]*)\]/.exec(b) || /branches:[ \t]*\n((?:[ \t]+- .*\n)+)/.exec(b);
      return !br || /(^|[\s,"'\[-])main([\s,"'\]]|$)/m.test(br[1]);
    };
    if (name && name !== "Failure alert" && (onMain("schedule") || onMain("push") || onMain("workflow_run") || (onMain("workflow_dispatch") && !BY_HAND.has(name))) && !watched.has(name)) out.push(`${name} (${f})`);
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith("alert.mjs")) process.exit(await cli(process.argv.slice(2)));
