// Alert router: one engine for every Telegram alert (levels critical/day/summary/silent, quiet hours, 24 h dedupe, the morning message).
// Each call site keeps its own unchanged send as `legacy`; a missing, broken, slow or unrouted router means exactly that legacy runs once.
// The repo variable ALERT_ROUTE (comma list of levels, or "all") switches levels on; unset = shadow (legacy sends, the router only records).
// State lives on the public branch "alert-state" (state.json + heartbeat.json) and holds no message text: keys, levels, times, counts, links,
// the title of an article that went up (label `titled`), and on each log entry the key's fixed headline from LABELS (he, sc), which the /live
// dashboard lists as its flashes.
// What reaches Telegram and when (where() below). Dudu 25.12.2026: "תעבור על כל ההתראות של הבוטים בטלגרם ותבדוק מה שם הכרחי, מה לא"; until then one
// fault came in three or four messages (found, ended, the ledger, the morning ring).
//   ring     at once, with a sound. critical at any hour: the site or the car check does not work. A "day" key whose label says `ring`: it
//            waits for his own hand (his rule of 22.12.2026); at night it goes out quietly and rings with the morning message. While it is still
//            open it rings again a day later, and from then on every third day (critical: every day).
//   now      at once, quietly: what he asked to get when it happens (label `now`), and the end of a problem that was told at once.
//   morning  one quiet message a day (other files call it the morning ledger), sent by the daily job (morning() below): every problem (sect fail) since the last one and how it ended
//            (his rule of 26.10: "לקבל התראה על כל בעיה גם אם היא טופלה, כדי לוודא שאכן טופלה"), and what is new (label `news`). It rings only for what
//            waits for him from the night and for a fault that is open for more than a day. Nothing new, no message.
//   thread   not on Telegram: an owner thread's own work. The morning triage passes it on (triage-prep.mjs, `items` and `notes`).
// What waits for the morning is written to the state with `sent` empty, and the message that tells it fills it: a message that failed loses
// nothing. When the daily job has not run for 30 hours nothing is held: the morning kind goes out at once, the thread kind as its bot's own send.
// Node 20, no imports except node: builtins (failure-alert and alert-daily check out only this file).
//   Node:   let router = null; try { router = await import("./alert.mjs"); } catch {}   then  router.alert(level, key, text, link, { today, legacy })
//   shell:  out=$(timeout 45 node .github/scripts/alert.mjs send <level> <key> --today loud --text "$t" 2>/dev/null || true)
//           case "$out" in *ALERT_DONE*) echo "${out##*$'\n'}" ;; *) <the original send line> ;; esac
//   node alert.mjs send <level> <key> --today loud|silent|none (--text "<t>" | --file <path>) [--plain] [--link URL]... [--title "<t>"] [--fresh]
//   node alert.mjs wf "<run name>" [--of "<workflow name>"] [--html] --today loud|silent --text "<t>" --link URL [--repeat] [--outcome self]
//   node alert.mjs told "<workflow name>" <ISO time>   failure-alert.yml on a red run: did its own script tell the failure since then (SELF_TOLD)?
//   node alert.mjs where <level> <key> | where wf "<run name>" [--of "<workflow name>"]   prints ring, now, morning or thread
//   node alert.mjs recovered "<run name>" --link URL   failure-alert.yml on a green run: closes an open wf:<run name>
//   node alert.mjs --stdin          JSON {level,key,text,link,today,plain,fresh} (analytics/alert.py)
//   node alert.mjs daily            alert-daily.yml: claim, Telegram self-test, uptime and Monday checks, the morning message, heartbeat, prune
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
export const OVERDUE_MS = 24 * 36e5;             // the morning message rings for a fault that has been open this long
export const RERING_MS  = 68 * 36e5;             // ... and for the same one again only on the third morning after (68 h: the job's hour moves);
                                                 // the same for the later reminders of a "day" item that rings by itself (again() below)
export const GATE_DAILY_MS = 30 * 36e5;          // hb.dailyAt must be this fresh to leave anything for the morning message or the triage
export const DEADLINE_MS = 40000;
export const EMAIL_TO = "luchit.app.service@gmail.com";   // NOTIFY_TO in worker/api/wrangler.toml
export const EMAIL_FROM = { name: "לוחית התראות", email: "updates@luchit.app" };   // already a verified Brevo sender (worker/api/worker.js:49)
export const STATE = { branch: "alert-state", file: "state.json", heartbeat: "heartbeat.json" };

// failure-alert.yml level per workflow name (the `wf` command); any other name: "day" (a safe default, never silent)
// "Ministry watch" (was "Data health", silent, + "Data status", day) is day: its status job refreshes the app's status.json, and the name cannot tell the jobs apart.
// Phase 3 merges: Infra watch is part of "Site smoke test", Magazine data articles and Newsletter of "Magazine", IndexNow a job of "Web deploy (build)".
export const WF_LEVELS = {
  // a deploy that failed leaves the site as it was, and whoever released is watching; a site that is really down is told by luchit-uptime and by
  // UptimeRobot within minutes (critical, at any hour, until 25.12.2026)
  "Web deploy (build)": "day", "Workers deploy": "day",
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
  "App guardian (real app)": "day", "UI guardian (browser)": "day",   // red = blocking findings on the real app / site (owner: product)
  "Diff review": "summary",   // Claude Opus reads a change before release (owner: product, QA built it): suggestions only, so red is its own crash
  "Exploratory walk": "summary",   // Claude Sonnet uses the page on main once a week (owner: product, QA built it): report only, so red is its own crash
  "Visual review": "summary",   // Claude's look at the guardians' screenshots (owner: product): report only, so red is its own crash, never a finding
  "Alert router check": "summary", "ASO check": "summary",   // checks of a push to main: whoever released it fixes it; the morning message and the triage
  "Live watch": "summary",   // the /live dashboard's own watch (owner: measurement); its findings alert by themselves (live:*)
  "Kit draft": "summary", "Kit visual QA": "summary",   // Claude API packages A5 and B (owner: marketing): drafts and reports only, so red is their own crash
  "Competitor check": "summary",   // monthly, paid call: a crash is in the morning message; the strategy thread checks by hand that month
  "Copy audit": "summary",   // weekly, paid call (product): a crash is in the morning message; the product thread checks the wording by hand that week
  "Release notes draft": "summary",   // on a pull request that brings a new version, paid call (product): a crash is in the morning message; the notes are written by hand as before
};
// a slot run's name ends with its cron line ("Weekly analytics report (20 6 * * 0)", the backup clock's slot check, 3.11.2026): without it
export const noSlot = name => String(name ?? "").replace(/ \((?:[\d*,\/-]+ ){4}[\d*,\/-]+\)$/, "");
// a workflow whose own script tells its failure (under these router keys) and still ends red: failure-alert.yml asks `told` first, so one failure
// is not two messages, while a run that died before its script could tell has no such key and is told as any crash
export const SELF_TOLD = { "Production": ["prod:fail:promote", "prod:fail:access"] };
// a run name "Magazine (data)" takes its workflow's level
export const wfLevel = name => (n => WF_LEVELS[n] ?? WF_LEVELS[n.replace(/ \([^)]*\)$/, "")] ?? "day")(noSlot(name));

// fixed Hebrew text for the morning message and the Sunday block. Lookup: first two key segments, then the first one.
// {id} = the rest of the key after the family, as fmt writes it; {ids} = that rest split on "+" and mapped through ids. sect: wait|fail|fyi|none
//   most of these lines are all he reads about it, in the morning message: plain words, no names of files, keys or parts of the system
//   fail = a problem: always in the morning message, with how it ended, until it closes;  wait = a to-do;  fyi, none = news and notes
// ring: a "day" item of this family rings at once, because it waits for Dudu's own hand. true = always, a list = only when what follows the
//   family, or one of its parts ("cert+domain"), starts with one of these
// now: true = goes out at once, quietly, whatever its level: he asked to get it when it happens
// news: a line under "מה חדש" in the morning message (true = the headline itself, text = these words instead, for a headline that says less or more)
// titled: its news line also names what went up, from the caller's --title. Only for a title the site itself shows: the state branch is public
// done: a to-do of his whose end is told like a problem's, in these words, so whoever renewed or pasted something hears that it is in place
// none of these, and no problem = the owner thread's own (where() says it in one place)
const SERVICES = { "luchit-og": "תצוגות הקישור", "luchit-api": "שירות ההרשמה והטפסים", "luchit-mail": "המייל הנכנס", "luchit-uptime": "שומר הזמינות", "luchit-live": "הדשבורד",
  "luchit-reviews": "המענה לביקורות", "cloudflare-read": "כמה שירותים (Cloudflare לא ענה)" };   // the names workers-deploy.mjs uses in its messages (WHE)
const versionDay = v => v.replace(/^([\d.]+)-d(\d+)$/, (m, a, n) => `${a}, ${n === "1" ? "יום" : n + " ימים"} אחרי השחרור`), month = v => v.replace(/^(20\d\d)-(\d\d)$/, "$2.$1");
const AUTO_ZONES = { a: "לוח ההחלטות", b: "שיווק ותוכן", c: "ניסויי ניסוח", d: "הערות באפליקציה", seo: "SEO" };
export const LABELS = {
  "wf":                  { he: 'הבוט "{id}" נכשל', sect: "fail", ring: ["Production", "Alert daily"] },
  "smoke":               { he: "בדיקת האתר החי מצאה בעיה: {ids}", sect: "fail",
                           ids: { home: "דף הבית", lookup: "בדיקת רכב", magazine: "דף המגזין", applinks: "קישורי האפליקציה",
                                  privacy: "מדיניות הפרטיות", access: "הצהרת הנגישות", model: "דף דגם", sitemap: "מפת האתר", og: "תצוגה מקדימה של קישור השוואה", go: "קישורי הקמפיין (/go/)", carlink: "תצוגה מקדימה של קישור לרכב", forms: "טופסי האתר",
                                  cert: "אישור האבטחה (SSL)", domain: "הדומיין luchit.app", certcheck: "בדיקת אישור האבטחה נכשלה" } },   // mixed smoke keys carry expiry ids
  "expiry":              { he: "צריך לחדש בקרוב: {ids}", sect: "wait", ring: true, done: "החידוש נקלט: {ids}", ids: { cert: "אישור האבטחה (SSL)", domain: "הדומיין luchit.app", certcheck: "בדיקת אישור האבטחה נכשלה" } },
  "infra":               { he: "בעיה בשירותי האתר או במכסה: {ids}", sect: "fail",
                           ids: { site: "האתר", api: "שירות ההרשמה (/api)", sitemap: "מפת האתר", "quota-cf": "מכסת Cloudflare מעל 80%", "quota-brevo": "מכסת Brevo מעל 80%",
                                  mail: "שירות המיילים של ההרשמה", store: "דף האפליקציה ב-Google Play", "quota-kv": "מכסת האחסון ב-Cloudflare",
                                  ssl: "ההצפנה שמאחורי Cloudflare", edge: "הגדרות ב-Cloudflare שהשתנו", read: "בדיקה שלא הצליחה לקרוא את הנתון שלה" } },   // ssl, edge, read: infra-watch.mjs, 24.12.2026
  "infra-branches":      { he: "ענפים ישנים במאגר הקוד", sect: "fyi" },
  "infra-repo":          { he: "מאגר הקוד מתקרב לגודל ש-GitHub מבקש לא לעבור", sect: "fyi" },   // infra-watch.mjs, on Sundays only: the ops thread plans the cleanup
  "guard:core":          { he: "משרד התחבורה שינה עמודה שבדיקת הרכב קוראת", sect: "fail", ring: true },   // the check itself reads it: users are hurt now
  "guard:break":         { he: "משרד התחבורה שינה מבנה של מאגר, בניית אנדרואיד עצורה", sect: "fail" },   // the data thread checks it; until then the last build stays
  "guard:warn":          { he: "שינוי לא שובר במבנה מאגר של משרד התחבורה", sect: "fyi" },
  "ministry":            { he: "מאגר של משרד התחבורה לא תקין: {ids}", sect: "fail",
                           ids: { active: "רכב פרטי ומסחרי", tech: "היסטוריית מפרט ורישוי", recalls: "ריקולים לפי רכב", modelRecalls: "ריקולים לפי דגם", wltp: "מפרט טכני", owners: "היסטוריית בעלויות" } },   // ids: SETS[].title from datasets.mjs (waiting.mjs)
  // ministry-pulse.mjs: the service, not one dataset. Told at once and quietly, with its end: car checks fail and nobody here can fix it
  "ministry:pulse":      { he: "משרד התחבורה לא ענה, ובדיקות הרכב נכשלו", sect: "fail", now: true },
  "checker:data-health": { he: "בדיקת בריאות הנתונים קרסה", sect: "fail" },
  "review":              { he: "ביקורת 1–2 כוכבים בגוגל פליי, לענות", sect: "wait", ring: true },
  "review3":             { he: "ביקורת 3 כוכבים בגוגל פליי, כדאי לענות", sect: "wait", now: true },
  "vitals":              { he: "שיעור {ids} בגוגל פליי מעל סף גוגל", sect: "fail", ids: { crash: "הקריסות", anr: "התקיעות (ANR)" } },
  "reviews:error":       { he: "הבדיקה של גוגל פליי לא הצליחה לרוץ", sect: "fail" },
  "seo:error":           { he: "הסיכום השבועי מ-Search Console לא רץ", sect: "fail" },
  "seo:index":           { he: "גוגל הוציא דפים מהאינדקס", sect: "fail" },   // index-guard.mjs via seo-data.mjs (SEO data snapshot)
  "seo":                 { he: "דוח SEO יומי", sect: "none" },
  "mention":             { he: "אזכור חדש של לוחית ברשת", sect: "fyi", news: true },
  "comp":                { he: "בדיקת המתחרים החודשית מצאה שינוי אצל אפליקציה או שירות דומים", sect: "fyi" },
  "comp:needs":          { he: "מה משתמשים מבקשים מאפליקציות דומות החודש", sect: "fyi" },   // competitor-check.mjs, key comp:needs:<YYYY-MM>   // competitor-check.mjs, key comp:<YYYY-MM>
  "copy":                { he: "בדיקת הנוסח השבועית מצאה נקודות בנוסח של האפליקציה והאתר", sect: "fyi" },   // copy-audit.mjs, key copy:<YYYY-MM-DD> (owner: product)
  "notes":               { he: "טיוטה להערות השחרור של {id} מחכה לשרשור המוצר", sect: "fyi" },   // notes-draft.mjs, key notes:<version> (owner: product)
  "seo-auto:blocked":    { he: "שינוי SEO מחכה לאישור שלך ({id})", sect: "wait", ring: true },
  "seo-auto:notice":     { he: "שינוי SEO יעלה לאתר בעוד 24 שעות ({id})", sect: "none", now: true },   // the 24 hours in which he can stop it
  "seo-auto":            { he: "שינוי SEO ({id})", sect: "none" },
  "catalog":             { he: "שמות דגמים חדשים בקטלוג לבדיקה", sect: "wait" },   // for the data thread; catalog-rules.mjs closes it once what it flagged is handled
  "catalog:info":        { he: "דגמים חדשים במאגר, הבוחר כבר מציג אותם", sect: "fyi" },   // catalog.yml's 🔵 line: a note for the data thread, not a to-do
  "recalls":             { he: "בדיקת הריקולים היומית מצאה משהו לבדוק", sect: "fail" },   // recall-health.mjs (Model catalogue)
  "recalls:info":        { he: "עדכון ברשימת הריקולים של משרד התחבורה", sect: "fyi" },   // its information lines (🔵): a note for the data thread, not a problem
  "mag:fail":            { he: "כתבת מגזין לא פורסמה, הבדיקות נכשלו: {id}", sect: "wait" },
  "mag:img":             { he: "כתבת מגזין מחכה לתמונה שלה: {id}", sect: "wait" },   // magazine.yml / magazine-launch.yml: held only for its image (Dudu 3.12.2026)
  "mag:launch":          { he: "אות חדש בלוח ההשקות של המגזין: {id}", sect: "fyi" },   // launch-detect.mjs via magazine-launch.yml: a hint only, nothing is written
  "mag:off":             { he: "כתבת מגזין הוסרה: {id}", sect: "fyi", news: "כתבת מגזין הוסרה מהאתר" },   // magazine-unpublish.yml, by hand
  "mag":                 { he: "כתבת מגזין פורסמה: {id}", sect: "none" },
  // the publish notice carries the article and its unpublish link (magazine plan approved 23.11.2026): both are links of its morning line
  "mag:pub":             { he: "כתבת מגזין פורסמה: {id}", sect: "none", news: "כתבה חדשה במגזין", titled: true },
  "nl:draft":            { he: "ניוזלטר המגזין מחכה לשליחה ב-Brevo: {id}", sect: "wait", ring: true, fmt: month },   // newsletter.mjs: only he presses Send
  "nl:sent":             { he: "ניוזלטר המגזין נשלח לרשימה: {id}", sect: "fyi", fmt: month, news: "ניוזלטר המגזין נשלח לרשימה" },
  // web_watch.py: the site works either way, only slower or plainer, and the ops thread takes it from the triage (they rang until 25.12.2026)
  "webwatch:rollback":   { he: "האתר היה איטי והוחזר אוטומטית לגרסה הפשוטה שלו", sect: "fail" },
  "webwatch:rollback-failed": { he: "האתר איטי, והחזרה האוטומטית לגרסה הפשוטה נכשלה", sect: "fail" },
  // secrets-check.mjs (Alert daily), 24.12.2026; the end is told: whoever pasted it hears that it is in place
  "secrets:missing":     { he: "מפתח שהבוטים צריכים חסר בהגדרות של GitHub", sect: "wait", ring: true, done: "המפתח שהיה חסר לבוטים נמצא שוב במקומו ב-GitHub" },
  "meta:uptime":         { he: "שומר הזמינות של האתר לא מדווח", sect: "fail" },   // UptimeRobot opens the home page too since 24.12.2026
  "meta:clock":          { he: "שעון הגיבוי של הבוטים לא מצליח להפעיל בוטים", sect: "fail" },
  "meta:telegram":       { he: "מערך ההתראות בטלגרם לא עבד", sect: "fail", ring: true },
  "weekly:missing":      { he: "הסיכום השבועי לא נשלח", sect: "fail" },
  "workers:refused":     { he: "העדכון של {ids} נעצר לפני שעלה", sect: "fail", ids: SERVICES },   // a thread fixes it, nothing waits for Dudu (was "wait" until 22.12.2026)
  "workers:rollback":    { he: "העדכון של {ids} נכשל בבדיקה", sect: "fail", ids: SERVICES },
  "workers:failed":      { he: "העדכון של {ids} נכשל", sect: "fail", ids: SERVICES },
  "workers:forced":      { he: "הקוד של {ids} הוחלף בקוד מהמאגר", sect: "fyi", ids: SERVICES },
  "ship:done":           { he: "גרסה {id} ב-Alpha, מחכה ל'פרסם' כדי להגיע לכולם", sect: "wait", news: true },   // play-alpha.mjs summary (Ship tail); the product thread asks for the word on its own card
  "ship:notes":          { he: "העלאת גרסה {id} ל-Alpha מחכה להערות שחרור", sect: "wait" },
  "ship:fail":           { he: "העלאה ל-Alpha נכשלה: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין גישה ל-Google Play", github: "הבנייה לא נקראה מ-GitHub" } },
  "ship:dry":            { he: "בדיקה יבשה של העלאת {id} ל-Alpha", sect: "fyi" },
  "listing:done":        { he: "דף החנות ב-Google Play עודכן ונשלח לסקירה", sect: "fyi", news: true },   // play-listing.mjs (Store listing)
  "listing:dry":         { he: "בדיקה יבשה של עדכון דף החנות", sect: "fyi" },
  "listing:fail":        { he: "עדכון דף החנות ב-Google Play נכשל: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין הרשאה לדף החנות", files: "קובץ לא עומד בכללי Play", play: "Google Play לא קיבל את השינוי" } },
  "watch:new":           { he: "קריסה חדשה בגרסה שעלתה לאחרונה", sect: "fail" },   // release-watch.mjs (Release watch): product reads it; one that stops a rollout is prod:halt, which rings
  "watch:error":         { he: "המעקב אחרי השחרור לא קרא מ-Google Play", sect: "fail" },
  "safety:done":         { he: "טופס אבטחת הנתונים (Data safety) ב-Google Play עודכן", sect: "fyi", news: true },   // play-data-safety.mjs (Store listing)
  "safety:fail":         { he: "עדכון טופס אבטחת הנתונים (Data safety) ב-Google Play נכשל: {ids}", sect: "fail", ring: ["access"], ids: { access: "אין הרשאה", files: "הקובץ לא תקין", play: "Google Play לא קיבל אותו" } },
  "prod:sent":           { he: "גרסה נשלחה ל-Production", sect: "fyi", news: "גרסה חדשה נשלחה ל-Production" },   // play-production.mjs (Production, Release watch)
  "prod:live":           { he: "Google אישרה את הגרסה, והיא עלתה ב-Production", sect: "fyi", now: true },   // the answer to his own "פרסם"
  "prod:full":           { he: "הגרסה הגיעה ל-100% מהמשתמשים ב-Production", sect: "fyi", news: true },
  "prod:halt":           { he: "ההפצה ב-Production נעצרה בגלל קריסה חדשה", sect: "fail", ring: true },
  "prod:stop":           { he: "הפרסום ל-Production לא נשלח", sect: "fyi", now: true },   // he said "פרסם", so he hears at once why it did not go out
  // level day: something to press or to fix in Play Console. summary: Google is only slow, or in a state the bot does not know (product looks)
  "prod:wait":           { he: "ההפצה ב-Production מחכה לך או ל-Google", sect: "wait", ring: true, news: "הגרסה ב-Production עדיין מחכה ל-Google" },
  "prod:fail":           { he: "הפרסום ל-Production נכשל: {ids}", sect: "fail", ring: ["access", "promote"], ids: { access: "אין הרשאה ל-Production", promote: "השליחה לא הצליחה", auto: "הבדיקה של ההפצה לא הצליחה" } },
  "stl:update":          { he: "הסדרי הפשרה באפליקציה עודכנו", sect: "none" },   // settlements.mjs (Settlements)
  "stl:stuck":           { he: "הבדיקה השבועית של הסדרי הפשרה לא מטפלת ברשימה", sect: "wait" },
  "stl:review":          { he: "הסקירה השבועית של הסדרי הפשרה השאירה פריטים לבדיקה", sect: "wait" },   // settlements-review.mjs (Settlements): the data thread's, through the triage
  "truth":               { he: "בדיקת הנתונים היומית מצאה פער מול משרד התחבורה: {ids}", sect: "fail",   // site-data-truth.mjs (Data truth); ids = its GROUPS
                           ids: { page: "איתור הרכב", identity: "פרטי הרכב", status: "סטטוס הרכב", test: "טסט", road: "עלייה לכביש", owners: "בעלויות", km: "ק״מ",
                                  recalls: "ריקולים", settlements: "הסדרי פשרה", tow: "גרירה", specs: "מפרט", mods: "שינויים ברכב", fee: "אגרת רישוי",
                                  price: "מחיר מחירון", value: "שווי", tag: "תג נכה", insight: "תובנות", counts: "ספירת רכבים", message: "מידע חלקי", buyer: "סיכום לקונה", stats: "נתוני הדגם",
                                  dates: "תאריכים", service: "טיפולים", usage: "שווי שימוש", share: "שיתוף" } },
  "truth:fail":          { he: "בדיקת הנתונים היומית לא הצליחה לקרוא מספיק רכבים", sect: "fail" },
  "truth:inv-fail":      { he: "הבדיקה השבועית של מאגרי משרד התחבורה לא הצליחה לקרוא אותם", sect: "fail" },   // data-invariants.mjs: its own key, so a clean daily run does not close it
  "truth:done":          { he: "✅ בוצע · פער בבדיקת הנתונים היומית כבר לא חוזר", sect: "fyi" },   // site-data-truth.mjs: a clean run closes the open truth items
  "truth:quiet":         { he: "בדיקה בבדיקת הנתונים היומית הפסיקה לרוץ", sect: "fyi" },   // site-data-truth.mjs: a field missing from three audits; closes when it runs again
  // deep-audit.mjs (Data truth, monthly); ids = its AREAS. For the data thread, which turns each real finding into a daily rule; a month with
  // nothing the rules missed closes it. Its own family, so a clean daily run does not close it
  "truth:deep":          { he: "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה: {ids}", sect: "fyi",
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
  "social:unsure":       { he: "לא ברור אם סטורי עלה לאינסטגרם", sect: "wait", news: "לא ברור אם סטורי עלה לאינסטגרם, שרשור השיווק בודק" },
  "social:held":         { he: "פוסט מתוזמן מחכה לגרסה חדשה בגוגל פליי", sect: "fyi" },
  "social:done":         { he: "עלה תוכן חדש בפייסבוק או באינסטגרם", sect: "none", news: "עלה תוכן חדש ברשתות" },
  "social:partial":      { he: "פוסט עלה, אבל בלי סימון ה-AI או בלי תמונת השער: {id}", sect: "fyi" },   // social-publish.mjs: Meta refused it; the marketing thread adds it by hand
  "social:remind":       { he: "תזכורת: לתזמן את תוכן השבוע בטיקטוק", sect: "wait", ring: true },
  "social:check":        { he: "החיבור לפייסבוק ולאינסטגרם נבדק", sect: "none" },
  "kitqa":               { he: "הבדיקה הוויזואלית מצאה בערכה השבועית בעיה בכלל ברזל (לוחית רישוי או תג Google Play)", sect: "fail" },   // kit-qa.mjs (marketing, M33)
  "exp":                 { he: "ניסוי הסתיים, והוריאנט המנצח נשמר: {ids}", sect: "fyi", news: true },   // analytics/experiments.py (Experimenter)
  // autopilot (strategy/autopilot-rules.md, Dudu 25.10): key auto:<what>:<zone>. done = news; revert = level "day", loud (the one loud message of
  // safety limit 5); mode = the kill switch ("עצור אוטומציה" / "הפעל אוטומציה"), news
  "auto:done":           { he: "✅ בוצע · שינוי אוטומטי ב{ids}", sect: "fyi", news: "שינוי אוטומטי ב{ids}", ids: AUTO_ZONES },
  "auto:revert":         { he: "שינוי אוטומטי ב{ids} בוטל, כי מדד הבקרה ירד", sect: "fail", ring: true, ids: AUTO_ZONES },
  "auto:mode":           { he: "מצב האוטומציה השתנה: {ids}", sect: "fyi", news: true, ids: { observe: "הכל במצב צפייה בלבד", restore: "המצבים הקודמים חזרו" } },
  "pipe":                { he: "בדיקת נתוני השימוש מצאה בעיה: {ids}", sect: "fail",   // pipe-canary.mjs (Web watch); ids = its checks
                           ids: { web: "אירועים מהאתר", app: "אירועים מהאפליקציה", errors: "קפיצה בשגיאות קוד", ga: "אין נתונים ב-GA4" } },
  "relguard":            { he: "מדד של הגרסה החדשה חרג מהסף: {id}", sect: "fail", fmt: versionDay },   // release-guard.mjs (Release guard); id = version-dN
  "relguard:ok":         { he: "מדדי הגרסה החדשה תקינים: {id}", sect: "none", fmt: versionDay },
  "relguard:thin":       { he: "אין מספיק נתונים לבדיקת הגרסה החדשה: {id}", sect: "none", fmt: versionDay },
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
  "ai:spend":            { he: "הבוטים השתמשו ב-80% מקרדיט ה-Claude API של המחזור", sect: "fyi", news: true },
  "ai:spend95":          { he: "הבוטים השתמשו ב-95% מקרדיט ה-Claude API של המחזור", sect: "fyi", news: true },   // data's credit plan, Dudu 20.11.2026 "כן, שחרר"
  // diff review (Dudu 1.11, credit package A): a review of a branch found a high point; product reads the report and decides, nothing waits on it
  "code":                { he: "בדיקת הקוד לפני שחרור מצאה נקודות לבדוק: {id}", sect: "fyi" },
  // exploratory walk (Dudu 1.11, credit package B): the week's walk noted something high; the QA thread checks it before anything changes
  "walk":                { he: "הסיור השבועי באפליקציה מצא דברים לבדוק ({id})", sect: "fyi" },
  // ceo-notify.yml (ops, Dudu 1.11.2026 22:38 UTC via the CEO thread): the CEO page has a new monthly report or weekly review; key ceo:<kind>:<date>.
  // He asked for the message itself, not for a sound: it can be read any time that day (it rang until 25.12.2026)
  "ceo:report":          { he: "הדוח החודשי של המנכ\"ל מוכן", sect: "fyi", now: true },
  "ceo:weekly":          { he: "הסקירה השבועית של המנכ\"ל מוכנה", sect: "fyi", now: true },
  // km-history.mjs (data, 24.11.2026): the private odometer archive, a step of vanished.yml
  "km:token":            { he: "ארכיון הק\"מ: אין גישה למאגר הפרטי (הטוקן חסר או פג)", sect: "wait", ring: true, done: "ארכיון הק\"מ: הגישה למאגר הפרטי חזרה" },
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
  "seo-auto:blocked", "seo-auto:wait", "seo-auto:notice", "seo-auto:done", "catalog", "catalog:info", "recalls", "recalls:info", "mag:pub", "mag:fail", "mag:img", "mag:launch", "mag:off", "nl:draft", "nl:sent",
  "webwatch:rollback", "webwatch:rollback-failed", "meta:uptime", "meta:clock", "secrets:missing", "weekly:missing", "workers:refused", "workers:rollback", "workers:failed", "workers:forced",
  "ship:done", "ship:notes", "ship:fail", "ship:dry", "listing:done", "listing:dry", "listing:fail",
  "watch:new", "watch:error", "safety:done", "safety:fail", "prod:sent", "prod:live", "prod:full", "prod:halt", "prod:stop", "prod:wait", "prod:fail",
  "stl:update", "stl:stuck", "stl:review", "truth", "truth:fail", "truth:done", "truth:inv", "truth:inv-fail", "truth:quiet", "truth:deep", "truth:deep-fail", "live:stuck", "live:error", "pipe",
  "social:fail", "social:missed", "social:unsure", "social:held", "social:done", "social:partial", "social:remind", "social:check", "kitqa", "exp", "auto:done", "auto:revert", "auto:mode",
  "relguard", "relguard:ok", "relguard:thin", "zonea", "ai", "ai:key", "ai:spend", "ai:spend95", "code", "walk", "ceo:report", "ceo:weekly", "km:token", "km:fail", "km:done", "vanished:state", "vanished:copy",
];

const TODAY = ["loud", "silent", "none"];
const ACTIONS = ["loud", "night", "remind", "remind-night", "quiet", "deduped", "queued", "logged", "legacy", "failed", "ring", "fixed"];
const NIGHT = "\n\n🌙 נשלח בשקט כי עכשיו לילה. צלצול תזכורת יגיע בבוקר.";
const TELL_MS = 72 * 36e5, LEDGER_MS = 864e5, LEDGER_CAP = 12;   // an end is told for a problem seen in the last 72 h; the first morning message looks 24 h back; lines a part
// the tag line's area of a key (tg-text.mjs AREAS), by its first segment
const AREA = { wf: "בוטים", meta: "בוטים", auto: "בוטים", smoke: "אתר", infra: "אתר", expiry: "אתר", workers: "אתר", webwatch: "אתר",
  guard: "נתונים", ministry: "נתונים", checker: "נתונים", truth: "נתונים", km: "נתונים", stl: "נתונים", catalog: "נתונים", recalls: "נתונים",
  seo: "SEO", "seo-auto": "SEO", mag: "SEO", nl: "שיווק", mention: "שיווק", comp: "שיווק", copy: "אפליקציה", notes: "חנות Google Play", social: "שיווק", kitqa: "שיווק", review: "ביקורות", review3: "ביקורות", reviews: "ביקורות",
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
  if (!f) return { he: "התראה: " + key, sect: "fyi" };
  const L = LABELS[f], id0 = String(key).split(":").slice(f.split(":").length).join(":"), id = f === "wf" ? botHe(id0) : L.fmt ? L.fmt(id0) : id0;
  const say = t => (id ? t : t.replace(/: \{ids?\}$/, "")).replace("{ids}", id.split("+").map(x => (L.ids && L.ids[x]) || x).join(", ")).replace("{id}", id);
  return { he: say(L.he), sect: L.sect, ...(L.now ? { now: true } : {}), ...(L.news ? { news: say(L.news === true ? L.he : L.news) } : {}), ...(L.done ? { done: L.done === true ? "טופל: " + say(L.he) : say(L.done) } : {}) };
}
const ends = key => { const L = label(key); return L.sect === "fail" || !!L.done; };   // is its end told?
// does a "day" item of this key ring at once? A key without a label does: better a ring too many than a new alert nobody hears
export function rings(key) {
  const f = family(key), r = f && LABELS[f].ring;
  if (!f) return true;
  const id = String(key).split(":").slice(f.split(":").length).join(":");
  return Array.isArray(r) ? id.split("+").some(x => r.some(p => x.startsWith(p))) : r === true;
}
// where an item of this key and level goes: the rules at the top of the file, in one place
export function where(key, lv) {
  if (lv === "critical" || (lv === "day" && rings(key))) return "ring";
  const L = label(key);
  return L.now ? "now" : L.sect === "fail" || L.news ? "morning" : "thread";
}
// what only he can do: a to-do that rings, or a problem whose cure is a key, a token or a permission of his (waiting.mjs, "מחכה לך" on Sunday)
export const his = (key, lv) => where(key, lv) === "ring" && (label(key).sect === "wait" || /^ai:key$|:(access|token|notoken)(-|$)/.test(key));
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
// how long after the last ring the same open thing rings again: a day, and for a "day" item that already rang twice the third day after
const again = (it, lv) => (lv !== "critical" && t0(it.sent) - t0(it.first) > 12 * 36e5 ? RERING_MS : REMIND_MS);
// would-action against a state; day = the local hour is daytime, over = it is already over (outcome "self"), so it never rings
//   ring: loud, remind, night, remind-night or deduped;  now and morning: quiet or deduped (hold: nothing is sent, the morning message tells it);
//   thread: queued or logged.  job = a morning message went out (or had nothing to say) in the last 30 hours. Without it nothing waits: the
//   morning kind is sent at once, a "day" problem even rings, since nobody else would tell it, and a thread's note is legacy (its bot's own send)
export function decide(s, lv, key, fresh, now, day, over = false) {
  const it = s.items[key], hb = s.hb || {}, ep = over || newEpisode(it, lv, fresh, now), job = now - (t0(hb.toldAt) || t0(hb.dailyAt)) <= GATE_DAILY_MS;
  let w = where(key, lv);
  if (w === "ring" && over) w = "morning";
  if (w === "thread") return { a: !job ? "legacy" : lv === "silent" ? "logged" : "queued", ep };
  if (w === "morning" && job) return { a: ep ? "quiet" : "deduped", ep, hold: true };
  if (w === "now" || (w === "morning" && (over || lv !== "day" || label(key).sect !== "fail"))) return { a: ep || !it.sent ? "quiet" : "deduped", ep };
  let remind = false;
  // the same open thing he already heard; a "day" one also when nobody saw it for up to three days (one post fails on Sunday, the next on Tuesday)
  const heard = !!it?.sent && (!ep || (lv === "day" && !fresh && goesOn(it, now) && rank(lv) <= rank(it.lv)));
  if (heard) { if (now - t0(it.sent) >= again(it, lv)) remind = true; else return { a: "deduped", ep, keep: true }; }
  if (lv === "critical" && !remind) return { a: "loud", ep, email: true };
  if (day) return { a: remind ? "remind" : "loud", ep, remind };
  if (!job) return { a: "legacy", ep };
  return { a: remind ? "remind-night" : "night", ep, remind, night: true };
}
// o: {key, level, now, fresh, links, title, src, today, outcome, hold}; count = this occurrence (n++, last); set = {sent, pend}; a/sh = log entry
function apply(s, o, { count = true, a = null, sh = 0, set = null } = {}) {
  const now = iso(o.now);
  if (count) {
    const old = s.items[o.key], ep = newEpisode(old, o.level, o.fresh, o.now);
    const on = goesOn(old, o.now);
    const it = ep ? { lv: o.level, u: [], first: (on && old.first) || now, last: now, n: (on && old.n) || 0, sent: (on && o.hold && old.sent) || null, pend: (old?.open !== false && old?.pend) || null, open: true,
      ...(on && old.rang ? { rang: old.rang } : {}) } : { ...old };   // a closed one's night pointer is over; a held one that goes on was already told, and keeps when it last rang
    it.n = (it.n || 0) + 1; it.last = now; it.open = true;
    if (rank(o.level) > rank(it.lv)) it.lv = o.level;
    if (o.src) it.src = o.src;
    if (o.links.length) it.u = o.links;
    if (o.title) it.t = o.title;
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

// ---- routed path; returns {delivered, action} or {legacy: true, delivered?, action, after?} ----
async function route(o, text, opts, dl, st) {
  if (!IO.env.GITHUB_TOKEN) return { legacy: true, action: "legacy" };
  const g = await readState(dl);
  if (!g) return { legacy: true, action: "legacy" };
  const d = decide(g, o.level, o.key, o.fresh, o.now, isDaytime(new Date(o.now)), !!o.outcome);
  o.hold = !!(d.hold || d.keep);
  if (d.a === "legacy") return { legacy: true, action: "legacy", after: r => record(o, "legacy", r, 0) };
  if (d.hold || d.a === "logged" || d.a === "queued" || d.a === "deduped") {   // the write is the action: a failed write -> legacy
    const w = await cas(STATE.file, s => apply(s, o, { a: d.a }), { dl });
    return w ? { delivered: true, action: d.hold && d.a === "quiet" ? "held" : d.a } : { legacy: true, action: "legacy" };
  }
  let counted = false;
  if (d.night) {   // the morning-ring pointer is written first; a failed write -> legacy (loud, as today)
    if (!await cas(STATE.file, s => apply(s, o, { a: d.a, set: { pend: iso(o.now) } }), { dl })) return { legacy: true, action: "legacy" };
    counted = true;
  }
  const it = g.items[o.key];
  const body = (d.remind ? `🔁 תזכורת: זה עדיין קורה (מאז ${ilTime(new Date(t0(it.first) || o.now))}, ${(it.n || 0) + 1} פעמים)\n\n` : "") + text + (d.night ? NIGHT : "");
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

// alert(level, key, text, link, {today, legacy, plain, fresh, levels, outcome, title}) -> {delivered, action}. Never throws on its own (legacy's
// exceptions propagate). outcome "self": it is already over (failure-alert's self-repair, a post that went out): recorded closed, never a ring.
// action "held" = written down for the morning message (the state's log calls it "quiet").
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
    outcome: opts.outcome === "self" ? "self" : null, title: LABELS[family(key)]?.titled ? String(opts.title || "").replace(/\s+/g, " ").trim().slice(0, 90) : "" };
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

// the end of something that was told at once, in one quiet plain message; wf = the run name when a green run of that workflow closed it (`recovered`)
function outcomeText(rows, wf, link) {
  const at = it => ilTime(new Date(t0(it.sent) || t0(it.first))), head = `✅ בוצע · ${areaOf(rows[0][0])}`, none = "👌 לא צריך לעשות כלום.";
  if (wf) return [head, `הבוט "${botHe(wf)}" רץ שוב בהצלחה`, `ההתראה עליו נשלחה ב-${at(rows[0][1])}, וההרצה הזו עברה.`, none,
    ...cleanLinks(link).slice(0, 1).map(u => "🔗 " + u)].join("\n");
  const L = rows.map(([k]) => label(k));
  if (rows.length === 1) return [head, L[0].done || `חזר לתקין: ${L[0].he}`, `הבדיקה הבאה עברה. ההתראה על זה נשלחה ב-${at(rows[0][1])}.`, none].join("\n");
  return [head, `${L.some(x => x.done) ? "טופלו" : "חזרו לתקינות"} (${rows.length}):`, ...rows.map(([, it], i) => `• ${L[i].done || L[i].he} (התראה מ-${at(it)})`), none].join("\n");
}
// close the open items that match, outcome "fixed": one read, at most one write, 8 s, never throws. The end of a problem is in the next morning
// message. One that was told at once (it rang, or `now`) or rang in a morning message, and was seen in the last 72 h, has its end told at once too,
// in ONE quiet message after the write. tell "morning": only in the morning message;  tell false: nowhere, the caller says it in its own words.
// A to-do closes untold, whoever did it knows; only one whose label has `done` ends like a problem.
async function closeItems(match, { wf = "", link = "", tell = true } = {}) {
  const env = IO.env, can = tell === true && !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  if (isDry(env) || !env.GITHUB_TOKEN) return 0;
  const c = new AbortController(), timer = setTimeout(() => c.abort(), ms(8000)), now = IO.now();
  const once = (k, it) => can && ends(k) && !!it.sent && (where(k, it.lv) !== "morning" || !!it.rang) && now - t0(it.last) <= TELL_MS;
  let closed = [];
  try {
    const s = await readState(c.signal);
    if (!s || !Object.entries(s.items).some(([k, it]) => it.open && match(k))) return 0;
    const w = await cas(STATE.file, x => {
      closed = Object.entries(x.items).filter(([k, it]) => it.open && match(k)).map(([k, it]) => [k, { ...it }]);   // as they were: the message says when each was told
      for (const [k, it] of closed) Object.assign(x.items[k], { open: false, out: "fixed", outAt: iso(now), pend: null, ...(ends(k) && (!tell || once(k, it)) ? { sent: iso(now) } : {}) });
      x.log = [...x.log, ...closed.filter(([k]) => tell && ends(k)).map(([k, it]) => logEntry(iso(now), k, it.lv, "fixed", "none", 0))].slice(-600);
      return closed.length ? x : null;
    }, { dl: c.signal });
    if (!w?.wrote) return 0;
  } catch { return 0; } finally { clearTimeout(timer); }
  const rows = closed.filter(([k, it]) => once(k, it));
  if (rows.length) {   // its own 15 s: a send in flight is never cut
    const c2 = new AbortController(), t2 = setTimeout(() => c2.abort(), ms(15000));
    let ok = false;
    try { ok = await tg(outcomeText(rows, wf, link), { silent: true, plain: true }, c2.signal); } catch { /* below */ } finally { clearTimeout(t2); }
    if (!ok) await cas(STATE.file, x => { for (const [k] of rows) if (x.items[k]?.outAt === iso(now)) x.items[k].sent = null; return x; });   // so the morning message tells it
  }
  return closed.length;
}
// close every open item under the prefixes. tell false: a caller that sends its own "done" message for the same event
export async function resolve(prefixes, opts = {}) {
  const pre = (Array.isArray(prefixes) ? prefixes : [prefixes]).filter(p => typeof p === "string" && p);
  return pre.length ? closeItems(k => pre.some(p => k.startsWith(p)), { tell: opts.tell !== false }) : 0;
}
// a by-hand close (alert-daily.yml, input "close"): exact keys only, never a prefix, so one typo cannot close a family; closed with the
// outcome "fixed", and the next morning message lists the problems among them; the run log names the keys, which carry no text or numbers
export function closeKeys(list) {
  const keys = [...new Set(String(list || "").split(",").map(k => k.trim()).filter(Boolean))];
  return keys.length && keys.length <= 10 && keys.every(validKey) ? keys : null;
}
export async function closeByHand(keys) {
  return closeItems(k => keys.includes(k), { tell: "morning" });
}
// the key under which a workflow's own script told its failure at or after `since` (ISO time, the run's start), or "": none, or the state was not read
export async function toldItself(name, since) {
  const keys = SELF_TOLD[noSlot(name)], t = t0(since), s = keys && Number.isFinite(t) ? await readState() : null;
  return (s && Object.keys(s.items).find(k => keys.includes(k) && t0(s.items[k].last) >= t)) || "";
}
// failure-alert.yml on a green run of a watched workflow: its open failure, exactly "wf:<run name>", is closed
export async function recovered(name, link = "") {
  name = noSlot(name);
  const key = "wf:" + name;
  return validKey(key) ? closeItems(k => k === key, { wf: name, link }) : 0;
}

// ---- the morning message ----
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// a news line's link is named by where it leads; a run's own page on GitHub is the threads', so it is left out
const LINK_HE = [[/^https:\/\/(www\.)?instagram\.com\//, "באינסטגרם"], [/^https:\/\/(www\.|m\.)?facebook\.com\//, "בפייסבוק"], [/^https:\/\/play\.google\.com\//, "ב-Google Play"],
  [/\/workflows\/magazine-unpublish\.yml/, "להסרה"], [/^https:\/\/luchit\.app\/magazine\//, "לכתבה"], [/^https:\/\/github\.com\//, ""], [/^/, "לעמוד"]];
const changed = it => Math.max(t0(it.last) || 0, t0(it.outAt) || 0);   // the last time something happened to it
// a "day" problem that waited for the morning message and is still open after more than a day: it rings then, and again on the third morning after
// while it goes on (not one that was never seen again since it rang)
export const overdue = (s, now) => Object.entries(s.items || {}).filter(([k, it]) => it.open !== false && it.lv === "day" && !it.pend && !rings(k)
  && label(k).sect === "fail" && now - t0(it.first) > OVERDUE_MS && now - t0(it.last) <= TELL_MS && !(t0(it.last) <= t0(it.rang)) && !(now - t0(it.rang) < RERING_MS))
  .sort((a, b) => t0(a[1].first) - t0(b[1].first));
// {text, ring, night, old, told, faults, news}, or null when there is nothing new to say. From the fixed headlines and the links only.
//   night  what went out quietly at night and still waits for him;  old  overdue(): these two make it ring
//   problems: found since the last message (`sent` empty), ended since it was last told, and, beside those, the ones still open;  news: `sent` empty
// The first message ever (no hb.toldAt) looks one day back: what came before was told in the old way.
export function morning(s, now) {
  const from = t0(s.hb?.toldAt) ? 0 : now - LEDGER_MS, rows = Object.entries(s.items || {}), last = t0(s.hb?.toldAt) || now - LEDGER_MS;
  const night = rows.filter(([, it]) => it.pend && it.open !== false).sort((a, b) => t0(a[1].pend) - t0(b[1].pend)), old = overdue(s, now);
  const top = new Set([...night, ...old].map(([k]) => k)), rest = rows.filter(([k, it]) => !top.has(k) && changed(it) >= from).sort((a, b) => changed(b[1]) - changed(a[1]));
  const open = rest.filter(([k, it]) => label(k).sect === "fail" && it.open !== false);
  const began = open.filter(([, it]) => !it.sent), still = open.filter(([, it]) => it.sent && now - t0(it.last) <= TELL_MS);
  const ended = rest.filter(([k, it]) => ends(k) && it.open === false && it.outAt && !(t0(it.sent) >= t0(it.outAt))), fresh = rest.filter(([k, it]) => label(k).news && !it.sent && !(label(k).sect === "wait" && it.open === false)).reverse();   // not a to-do that is already done
  if (!(night.length || old.length || began.length || ended.length || fresh.length)) return null;
  const he = k => esc(label(k).he), when = v => ilTime(new Date(t0(v)));
  const seen = k => (Array.isArray(s.log) ? s.log : []).filter(e => e.k === k && !["fixed", "ring"].includes(e.a) && t0(e.t) >= last).length, times = k => (n => (n > 1 ? ` (${n} פעמים)` : ""))(seen(k));
  const cut = l => [...l.slice(0, LEDGER_CAP), ...(l.length > LEDGER_CAP ? [`ועוד ${l.length - LEDGER_CAP}`] : [])], part = (h, l, ...end) => [`<b>${h}</b>`, ...cut(l), ...end].join("\n");
  const news = new Map();   // the same words once, with every link
  for (const [k, it] of fresh) { const t = label(k).news + (it.t ? ": " + it.t : ""), x = news.get(t) || news.set(t, { n: 0, u: [] }).get(t); x.n++; x.u.push(...(it.u || []).map(u => [LINK_HE.find(([re]) => re.test(u))[1], u]).filter(([h]) => h)); }
  const faults = [...began.map(([k]) => `⏳ ${he(k)}${times(k)} · אצל השרשור האחראי`), ...still.map(([k, it]) => `⏳ ${he(k)} · עדיין פתוח, מאז ${when(it.first)}`),
    ...ended.map(([k, it]) => (label(k).done ? `✅ ${esc(label(k).done)}` : `✅ ${he(k)}${times(k)} · ${it.out === "self" ? "תוקן לבד" : "נפתר"}`))], ring = night.length + old.length > 0;
  const text = [`<b>${ring ? "🟠 לטיפול היום" : "🔵 לידיעה"} · סיכום הבוקר</b>`,
    night.length && part(`🔔 הגיע בלילה ועדיין פתוח (${night.length})`, night.map(([k, it]) => `• ${he(k)} (${hhmm(new Date(t0(it.pend)))})`), "👉 מה לעשות: בהודעה השקטה מהלילה כתוב מה צריך."),
    old.length && part(`⏳ פתוח כבר יותר מיממה (${old.length})`, old.map(([k, it]) => `• ${he(k)} (מאז ${when(it.first)})`), "👉 מה לעשות: לשאול בצ'אט הפרויקט מה מעכב. השרשור האחראי כבר קיבל את זה."),
    faults.length && part(`🔧 תקלות ואיך הסתיימו (${faults.length})`, faults),
    news.size && part("🆕 מה חדש", [...news].map(([t, x]) => `• ${esc(t)}${x.n > 1 ? ` (${x.n})` : ""}${x.u.map(([h, u]) => ` · <a href="${esc(u)}">${h}</a>`).join("")}`)),
    !ring && `👌 לא צריך לעשות כלום${began.length + still.length ? ", מה שעוד פתוח אצל השרשור האחראי" : ""}.`].filter(Boolean).join("\n\n");
  return { text, ring, night, old, told: [...old, ...began, ...ended, ...fresh], faults: faults.length, news: fresh.length };
}
// send it and mark what it told; {ok, mark}: mark = the change to the state, when its own write failed (the daily job's last write takes it)
async function tellMorning(s0, now, dry) {
  const readAt = IO.now(), s = dry ? s0 : (await readState()) || s0, m = morning(s, now);
  const what = m && `${m.ring ? "ringing" : "quiet"}: ${m.night.length} from the night, ${m.old.length} open for more than a day, ${m.faults} more, ${m.news} news`;
  if (dry) { IO.out(m ? "would send the morning message, " + what : "nothing new for the morning message"); return { ok: true }; }
  if (m && !await tg(m.text, { silent: !m.ring })) {
    if (m.ring) await mail("☀️ לוחית: סיכום הבוקר", m.text, []);
    IO.out("the morning message was not sent");
    return { ok: false };
  }
  const mark = x => {
    const ring = k => { x.log = [...x.log, logEntry(iso(now), k, x.items[k].lv, "ring", "none", 0)].slice(-600); };
    if (!t0(x.hb.toldAt)) for (const it of Object.values(x.items)) if (changed(it) < now - LEDGER_MS) it.sent = iso(Math.max(changed(it), t0(it.sent) || 0));
    x.hb.toldAt = iso(now);
    for (const [k, it] of m?.night || []) if (x.items[k]?.pend === it.pend) { x.items[k].pend = null; ring(k); }
    for (const [k, it] of m?.old || []) if (x.items[k]?.first === it.first) { x.items[k].rang = iso(now); ring(k); }
    // an item that closed while the message was on its way keeps an end later than `sent`, so tomorrow tells it; one that started again is another `first`
    for (const [k, it] of m?.told || []) if (x.items[k]?.first === it.first) x.items[k].sent = iso(Math.max(readAt, t0(it.outAt) || 0));
    return x;
  };
  const w = await cas(STATE.file, mark);
  IO.out(m ? "morning message sent, " + what : "nothing new for the morning message");
  return { ok: true, mark: w ? null : mark };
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
// step 3 of the daily job, also run by every Alert daily run that exits before doing the day (see daily())
async function uptimeCheck(s, now, dry) {
  const up = String(IO.env.ALERT_UPTIME_URL || "").replace(/\/+$/, "");
  if (!up) return false;
  let tick = NaN, clock = null;
  try { const r = await req(up + "/health", {}, 10000); if (r.ok) { const h = J(r.text); tick = t0(h?.tick); clock = h?.clock || null; } } catch { /* stale */ }
  const seen = now - tick <= 30 * 6e4;
  IO.out("uptime worker: " + (seen ? "ok" : "stale"));
  if (seen && !dry && await resolve(["meta:uptime"])) IO.out("uptime alert closed");
  // the backup clock (audit 6.12 W1-03): the Worker marks it not ok after three hourly passes in a row with errors other than a refused
  // token (a refused token it tells itself, so err "refused" is left to it). A problem: in the morning message, and the triage routes it to ops;
  // closed when the clock is ok again
  if (seen && clock?.on) {
    IO.out("backup clock: " + (clock.ok ? "ok" : `not ok (${clock.err || "?"}${clock.last ? ": " + clock.last : ""})`));
    if (clock.ok && !dry && await resolve(["meta:clock"])) IO.out("clock alert closed");
    if (!clock.ok && clock.err === "errors") {
      const text = "🔵 לידיעה · בוטים\nשעון הגיבוי לא מצליח להפעיל חלק מהבוטים כבר כמה שעות. בינתיים הם רצים רק כש-GitHub מפעיל אותם, באיחור.\n👌 לא צריך לעשות כלום: בדיקת הבוקר מעבירה את זה לשרשור \"תפעול, בוטים ומייל\".";
      if (dry) IO.out("would alert meta:clock"); else await alert("summary", "meta:clock", text, "", { plain: true });
    }
  }
  if (!seen && s.hb.uptimeSeenAt) {
    const text = `🟠 לטיפול היום · בוטים\nשומר הזמינות של האתר לא דיווח מאז ${ilTime(new Date(tick > 0 ? tick : t0(s.hb.uptimeSeenAt)))}\nבינתיים UptimeRobot בודק את דף הבית כל 5 דקות, ושולח מייל אם הוא נופל. הבוטים רצים בינתיים רק כש-GitHub מפעיל אותם, באיחור של שעות.\n👌 לא צריך לעשות כלום: השרשור "תפעול, בוטים ומייל" מקבל את זה בבדיקת הבוקר.`;
    if (dry) IO.out("would alert meta:uptime"); else await alert("day", "meta:uptime", text, "", { today: "loud", plain: true, legacy: () => tg(text, { plain: true }) });
  }
  return seen;
}
// a newsletter draft waits for him to press Send in Brevo (newsletter.mjs, nl:draft:<slug>; its campaign is "magazine-<slug>"), and no bot is there
// when he does: once Brevo no longer holds it as a draft (sent, or deleted) the item closes, so Sunday's list never says it still waits
async function draftCheck(s, dry) {
  const keys = Object.keys(s.items).filter(k => k.startsWith("nl:draft:") && s.items[k].open !== false), key = IO.env.BREVO_API_KEY;
  if (!keys.length || !key) return;
  const r = await req("https://api.brevo.com/v3/emailCampaigns?limit=50&sort=desc", { headers: { "api-key": key, accept: "application/json" } }, 10000).catch(() => null);
  const list = r?.ok ? J(r.text)?.campaigns : null;
  if (!Array.isArray(list)) { IO.out("newsletter draft: Brevo did not answer"); return; }
  const over = keys.filter(k => list.find(c => c?.name === "magazine-" + k.slice("nl:draft:".length))?.status !== "draft");
  IO.out("newsletter draft: " + (over.length ? "sent or deleted" : "still waits"));
  if (over.length && !dry) await resolve(over, { tell: false });
}
async function daily() {
  const env = IO.env, now = IO.now(), dry = isDry(env), today = ilDate(new Date(now));
  if (!env.GITHUB_TOKEN) { IO.out("daily: no GITHUB_TOKEN"); return 1; }
  const s0 = await readState();
  if (!s0) { IO.out("daily: state not readable"); return 1; }
  const gate = dailyGate(now, s0.hb, env.GITHUB_EVENT_NAME === "schedule");
  // a run that does not do the day still checks the uptime Worker (step 3): the day's first run is mostly the Worker's own clock
  // dispatch, so a Worker that died after it was found only by GitHub's own run on a later day (audit 6.12 W1-04: median about
  // 19 h, worst 71 h). Repeats are deduped by the router, and the finding waits for the next morning message.
  if (gate === "early") { await uptimeCheck(s0, now, dry); IO.out("daily: before 08:00 local, nothing to do"); return 0; }
  if (gate === "late") { await uptimeCheck(s0, now, dry); IO.out("daily: after 22:00 local and not done today: GitHub started this run too late, the next one is tomorrow"); return 0; }
  if (gate === "done" && !dry) {
    await uptimeCheck(s0, now, dry);
    // the day was claimed but its message did not go out (Telegram was down): once more, when the run that claimed it is surely over; claimed too
    const told = t0(s0.hb.toldAt);
    if (told && ilDate(new Date(told)) !== today && now - t0(s0.hb.dailyAt) > 10 * 6e4 && isDaytime(new Date(now))) {
      const c = await cas(STATE.file, x => (x.hb.dailyAt === s0.hb.dailyAt ? (x.hb.dailyAt = iso(now), x) : null));
      if (c?.wrote) return (await tellMorning(c.s, now, false)).ok ? 0 : 1;
    }
    IO.out("daily: already done today");
    return 0;
  }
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
  const direct = text => () => tg(text, { plain: true });   // meta alerts: a direct loud send is their legacy, so they work in shadow too
  // 3 uptime Worker check
  const upSeen = await uptimeCheck(s, now, dry);
  // 4 Monday: the Sunday summary must have gone out (armed once hb.summaryAt exists)
  if (parts(new Date(now)).weekday === "Mon" && s.hb.summaryAt) {
    const sa = new Date(t0(s.hb.summaryAt)), sunday = ilDate(new Date(now - 864e5));
    if (`${ilDate(sa)} ${parts(sa).hour}` < `${sunday} 08`) {
      const text = "🟠 לטיפול היום · מדידה\nהדוח השבועי של יום ראשון לא נשלח\n👌 לא צריך לעשות כלום: השרשור \"דשבורד LIVE\" מקבל את זה בבדיקת הבוקר ושולח אותו.";
      const link = `https://github.com/${repo()}/actions/workflows/weekly-analytics.yml`;
      if (dry) IO.out("would alert weekly:missing"); else await alert("day", "weekly:missing", text, link, { today: "loud", plain: true, legacy: direct(text) });
    }
  }
  await draftCheck(s, dry);
  // 5 the morning message, last, so it holds what steps 3 and 4 just found or closed
  const told = await tellMorning(s, now, dry);
  if (dry) { IO.out("dry run: nothing sent or written"); return 0; }
  // 6 heartbeat (read by luchit-uptime), then the self-test marks and the prune
  const hb = await cas(STATE.heartbeat, () => ({ t: iso(now) }));
  IO.out("heartbeat " + (hb ? "written" : "not written"));
  const fin = await cas(STATE.file, x => {
    if (tgOk) x.hb.tgOkAt = iso(now); else x.hb.tgFailAt = iso(now);
    if (upSeen) x.hb.uptimeSeenAt = iso(now);
    if (told.mark) told.mark(x);
    return prune(x, now);
  });
  IO.out("state " + (fin ? "pruned" : "not written"));
  return tgOk && told.ok ? 0 : 1;   // 7 a red run brings GitHub's own email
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
async function cliAlert(level, key, text, link, { today, plain, fresh, outcome, title }) {
  if (!LEVELS.includes(level) || !TODAY.includes(today) || typeof key !== "string" || typeof text !== "string") throw new Usage("bad arguments");
  let legacy = false, done = false;
  const r = await alert(level, key, text, link, { today, plain, fresh, outcome, title, cli: true, legacy: async () => { legacy = true; return false; },
    onDone: a => { done = true; IO.out(`ALERT_DONE ${a} 1`); } });   // printed as soon as the message is out, before the state write
  if (!done) IO.out(legacy ? "ALERT_LEGACY" : `ALERT_DONE ${r.action} ${r.delivered ? 1 : 0}`);
  return 0;
}
export async function cli(argv, stdin = () => fs.readFileSync(0, "utf8")) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "send") {
      const [level, key, ...more] = rest, f = flags(more, { today: "v", text: "v", file: "v", plain: "bool", link: "v", title: "v", fresh: "bool" });
      if (("text" in f) === ("file" in f)) throw new Usage("--text or --file");
      let text = f.text;
      if (f.file) try { text = fs.readFileSync(f.file, "utf8"); } catch { throw new Usage("file not readable"); }
      return await cliAlert(level, key, text, f.link, { today: f.today, plain: !!f.plain, fresh: !!f.fresh, title: f.title });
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
    if (cmd === "where") {
      const [a, b, ...more] = rest, wf = a === "wf", f = wf ? flags(more, { of: "v" }) : null;
      if (!b || (!wf && (more.length || !LEVELS.includes(a) || !validKey(b)))) throw new Usage("bad arguments");
      IO.out(wf ? where("wf:" + noSlot(b), wfLevel(f.of || b)) : where(b, a));
      return 0;
    }
    if (cmd === "recovered") {
      const [name, ...more] = rest, f = flags(more, { link: "v" });
      if (typeof name !== "string" || !name) throw new Usage("bad arguments");
      IO.out(await recovered(name, f.link) ? "recovered: closed" : "recovered: nothing open");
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
    IO.err("usage: alert.mjs send|wf|told|where|recovered|close|--stdin|daily|mark-summary|selftest (" + e.message + ")");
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
      if (u.startsWith("https://api.brevo.com/v3/emailCampaigns")) return o.campaigns ? res(200, { campaigns: o.campaigns }) : res(500);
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
  const gates = (now, job = true) => ({ dailyAt: iso(now - (job ? 1 : 31) * H), toldAt: iso(now - (job ? 1 : 31) * H), summaryAt: iso(now - 24 * H) });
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

    // decision table: what an alert does, by kind of key x level x day or night x episode x whether the daily job ran in the last 30 hours
    const SC = { none: null, same: { sent: -1, last: -1 }, remind: { sent: -23, last: -1 }, idle: { sent: -27, last: -27 }, closed: { sent: -1, last: -1, open: false },
      fresh: { sent: -1, last: -1 }, rise: { sent: -1, last: -1, lower: true }, untold: { sent: null, last: -1 } };
    const KINDS = { ring: "guard:core:a1b2c3d4", fault: "truth:specs", news: "mention:x", now: "ceo:weekly:2026-12-20", thread: "catalog" };
    for (const [kind, k] of Object.entries(KINDS)) for (const lv of LEVELS) for (const day of [true, false]) for (const sc of Object.keys(SC)) for (const job of [true, false]) {
      if (sc === "rise" && lv === "silent") continue;
      const now = day ? DAY : NIGHT_T, spec = SC[sc], tag = `${kind}/${lv}/${day ? "day" : "night"}/${sc}/${job ? "job" : "no job"}`;
      const items = spec ? { [k]: { lv: spec.lower ? LEVELS[rank(lv) - 1] : lv, first: iso(now - 30 * H), last: iso(now + spec.last * H), n: 2,
        sent: spec.sent && iso(now + spec.sent * H), pend: null, open: spec.open ?? true, u: [] } } : {};
      const x = await run({ level: lv, key: k, now, fresh: sc === "fresh", state: { v: 1, items, hb: gates(now, job), log: [] }, env: { BREVO_API_KEY: "b" } });
      // goes: still the same open problem. One that was not seen for 27 hours is told anew, but a "day" one that he heard is only a reminder
      const ep = ["none", "idle", "closed", "fresh", "rise"].includes(sc), tell = (ep && !(sc === "idle" && lv === "day")) || sc === "untold", goes = !["none", "closed"].includes(sc);
      const w = lv === "critical" || (kind === "ring" && lv === "day") ? "ring" : kind === "ring" ? "fault" : kind;   // guard:core is a fault too: below "day" it waits
      const want = w === "thread" ? (job ? { a: lv === "silent" ? "logged" : "queued" } : { a: "legacy", legacy: 1 })
        : w === "now" || (!job && (w === "news" || (w === "fault" && lv !== "day"))) ? (ep || tell ? { a: "quiet", tg: "silent" } : { a: "deduped" })
        : w !== "ring" && job ? { a: ep ? "held" : "deduped" }
        : sc === "same" ? { a: "deduped" }   // from here: what rings, and a "day" problem that no morning message would tell
        : lv === "critical" && tell ? { a: "loud", tg: "loud", mail: 1 }
        : day ? { a: tell ? "loud" : "remind", tg: "loud" }
        : !job ? { a: "legacy", legacy: 1 } : { a: tell ? "night" : "remind-night", tg: "silent", pend: true };
      ok(x.r.action === want.a, `${tag}: action ${x.r.action}, want ${want.a}`);
      ok(x.legacy === (want.legacy || 0), `${tag}: legacy ${x.legacy}`);
      ok(x.m.tg.length === (want.tg ? 1 : 0) && (!want.tg || x.m.tg[0].disable_notification === (want.tg === "silent")), `${tag}: telegram ${JSON.stringify(x.m.tg.map(t => t.disable_notification))}`);
      ok(x.m.mails.length === (want.mail || 0), `${tag}: mails ${x.m.mails.length}`);
      if (x.m.tg.length && !day) ok(x.m.tg[0].disable_notification || (lv === "critical" && tell), `${tag}: loud at night`);
      if (want.tg) ok(x.m.tg[0].text.startsWith("🔁") === /remind/.test(want.a) && x.m.tg[0].text.endsWith(NIGHT) === !!want.pend, `${tag}: text shape`);
      if (want.pend) ok(!!x.st.items[k].pend && !!x.st.items[k].sent, `${tag}: pointer and sent`);
      if (want.tg && !want.pend) ok(x.st.items[k].sent === iso(now) && !x.st.items[k].pend, `${tag}: state after send`);
      // held: `sent` stays empty until the morning message tells it; the same open problem told before keeps when
      if (want.a === "held") ok(x.st.items[k].sent === (goes ? items[k].sent : null) && x.st.log.at(-1).a === "quiet" && !x.st.items[k].pend, `${tag}: state of a held one ${JSON.stringify(x.st.items[k])}`);
      ok(x.st.items[k].n === (goes ? 3 : 1) && x.st.items[k].first === iso(goes ? now - 30 * H : now) && x.st.log.length === 1 && schema(x.st) === "", `${tag}: count, start, one log entry, schema`);
      ok(x.out.length === 1, `${tag}: one log line`);
    }
    {   // "the daily job ran" is the last morning message, sent or with nothing to say: a job that runs but cannot send holds nothing back
      const st = hb => ({ v: 1, items: {}, hb, log: [] }), fresh2 = iso(DAY - H), old = iso(DAY - 31 * H);
      ok(decide(st({ dailyAt: fresh2, toldAt: old }), "day", "truth:specs", false, DAY, true).a === "loud" && decide(st({ dailyAt: old, toldAt: fresh2 }), "day", "truth:specs", false, DAY, true).hold === true
        && decide(st({ dailyAt: fresh2 }), "summary", "truth:specs", false, DAY, true).hold === true && decide(st({}), "summary", "truth:specs", false, DAY, true).a === "quiet", "held only when a morning message will tell it");
      const over = decide(st(gates(DAY)), "day", "wf:Production", false, DAY, true, true);
      ok(over.a === "quiet" && over.hold === true && decide(st(gates(DAY, false)), "day", "wf:Production", false, DAY, true, true).a === "quiet", "what is already over never rings");
    }
    {   // how often the same open thing rings: at once, a day later, then every third day; critical every day; the same when nobody saw it for two days
      const play = async (lv, k, hours) => { const m = net({ state: { v: 1, items: {}, hb: gates(DAY), log: [] } }), a = []; for (const h of hours) a.push((await run({ level: lv, key: k, now: DAY + h * H, m, state: undefined })).r.action); return a.join(); };
      ok(await play("day", "expiry:domain", [0, 1, 24, 48, 72, 96, 120, 144, 168]) === "loud,deduped,remind,deduped,deduped,remind,deduped,deduped,remind", "a day later, then every third day: " + await play("day", "expiry:domain", [0, 1, 24, 48, 72, 96, 120, 144, 168]));
      ok(await play("critical", "smoke:home", [0, 24, 48, 72]) === "loud,remind,remind,remind", "critical: every day");
      ok(await play("day", "social:fail:token-instagram", [0, 48, 96, 120]) === "loud,remind,deduped,remind", "seen every two days: " + await play("day", "social:fail:token-instagram", [0, 48, 96, 120]));
      ok(await play("day", "social:fail:token-instagram", [0, 80]) === "loud,loud", "not seen for more than three days: it started again");
    }
    // where each key goes at the level its bot sends it (Dudu 25.12.2026). Critical rings whatever the key; an unknown key rings too
    const PLACES = {
      ring: ["critical smoke:home+lookup", "critical infra:site", "critical workers:rollback:luchit-og", "day expiry:domain", "day review:" + h12("x"), "day guard:core:a1b2c3d4", "day seo-auto:blocked:a1b2c3d",
        "day social:fail:token-instagram", "day social:fail:notoken-facebook", "day ai:key", "day km:token", "day nl:draft:2026-11", "day prod:halt:200", "day prod:wait:200:a1b2c3d4", "day prod:fail:promote",
        "day prod:fail:access", "day ship:fail:access", "day listing:fail:access", "day auto:revert:c", "day wf:Production", "day wf:Alert daily", "day meta:telegram", "day nope:x"],
      now: ["summary review3:x", "summary seo-auto:notice:a1b2c3d", "day prod:live:200", "day prod:stop:notes", "day ceo:report:2026-12-01", "day ceo:weekly:2026-12-20", "summary ministry:pulse"],
      morning: ["day wf:App guardian (real app)", "day wf:Web deploy (build)", "summary wf:Alert router check", "silent wf:Reviews monitor", "day wf:Something New", "day smoke:forms", "day truth:specs", "day pipe:errors",
        "summary zonea:fail:spell", "day guard:break:a1b2c3d4", "day vitals:crash", "day watch:new", "day webwatch:rollback", "day meta:uptime", "day weekly:missing", "day workers:refused:luchit-api", "day social:missed:2026-12-10-k10-post",
        "day social:fail:2026-10-22-dealer", "day ship:fail:1.33", "day listing:fail:files", "day prod:fail:auto", "day ship:done:1.41.0", "summary prod:sent:200", "summary prod:wait:200:a1b2c3d4", "summary mag:pub:x",
        "summary mag:off:x", "summary nl:sent:2026-11", "summary social:done:2026-12-10-k10-post", "day social:unsure:x", "summary mention:x", "summary exp:x", "summary auto:done:b", "summary ai:spend"],
      thread: ["day catalog", "summary catalog:info", "summary recalls:info", "day mag:fail:2026-10", "day mag:img:x", "summary mag:launch:x", "summary comp:2026-12", "summary copy:2026-12-20", "summary walk:x", "summary code:x", "day ship:notes:1.33",
        "summary stl:update", "day stl:stuck", "day stl:review", "summary truth:deep:owners", "summary truth:quiet", "summary guard:warn:x", "summary infra-branches:2026-10", "summary seo:daily", "summary relguard:ok:1.41-d2",
        "summary workers:forced:x", "summary km:done", "summary social:check:x"],
    };
    for (const [w, list] of Object.entries(PLACES)) for (const x of list) { const i = x.indexOf(" "), lv = x.slice(0, i), k = x.slice(i + 1); ok(where(k, lv) === w && validKey(k), `where: ${x} -> ${where(k, lv)}, want ${w}`); }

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
    for (const [name, o] of [["shadow", { env: { ALERT_ROUTE: "" } }], ["gate not met", { level: "summary", key: "catalog", state: { v: 1, items: {}, hb: {}, log: [] } }], ["unrouted dry", { env: { DRY: "1" } }]]) {
      let thrown = null;
      try { await run({ level: "day", state: base(), throws: true, ...o }); } catch (e) { thrown = e; }
      ok(thrown && thrown.message === "legacy boom", "legacy that throws propagates: " + name);
    }

    // a quiet send that failed: `sent` stays empty, so the next occurrence is sent
    {
      const z = await run({ level: "summary", key: "ministry:pulse", state: base(), tg: [{ status: 500 }, { status: 500 }], ret: false });
      ok(z.r.action === "failed" && z.legacy === 1 && z.st.items["ministry:pulse"].sent === null, "a quiet send that failed, and its legacy too: sent unset");
      const z2 = await run({ level: "summary", key: "ministry:pulse", now: DAY + H, m: z.m });
      ok(z2.r.action === "quiet" && z.m.tg.length === 3, "so the next occurrence is sent quietly");
    }

    // resolve: closes the open prefix items with their outcome; the end of a problem that was told at once is told at once too, in one quiet plain message
    const item = (t, o = {}) => ({ lv: "day", first: iso(t), last: iso(t), n: 1, sent: iso(t), pend: null, open: true, u: [], ...o });
    const on = (st, now = DAY, o = {}) => { const m = net({ state: st, ...o }); IO.fetch = m.fetch; IO.env = { ...ENV }; IO.now = () => now; return m; };
    {
      const st = base();
      st.items["smoke:home"] = item(DAY, { lv: "critical" }); st.items["smoke-x:y"] = item(DAY); st.items["expiry:cert"] = item(DAY, { open: false });
      const m = on(st, DAY + H);
      ok(await resolve(["smoke:", "expiry:"]) === 1 && m.state().items["smoke:home"].open === false && m.state().items["smoke-x:y"].open === true, "resolve closes the open prefix items");
      ok(m.state().items["smoke:home"].out === "fixed" && m.state().items["smoke:home"].outAt === iso(DAY + H), "resolve records the outcome");
      ok(m.tg.length === 1 && m.tg[0].disable_notification === true && !("parse_mode" in m.tg[0]) && m.tg[0].text === "✅ בוצע · אתר\nחזר לתקין: בדיקת האתר החי מצאה בעיה: דף הבית\n" +
        `הבדיקה הבאה עברה. ההתראה על זה נשלחה ב-${ilTime(new Date(DAY))}.\n👌 לא צריך לעשות כלום.`, "resolve tells the end of what rang, quietly: " + m.tg[0]?.text);
      ok(m.state().log.at(-1).a === "fixed" && m.state().log.at(-1).k === "smoke:home" && morning(m.state(), DAY + 20 * H) === null && schema(m.state()) === "", "resolve logs the outcome, and the morning message does not tell it again; schema");
      const p = m.puts; ok(await resolve("smoke:") === 0 && m.puts === p && m.tg.length === 1, "resolve with nothing open writes and tells nothing");
      IO.env = { ...ENV, DRY: "1" }; ok(await resolve("smoke-x:") === 0 && m.puts === p, "resolve is a no-op in DRY");
      IO.env = { ...ENV, GITHUB_TOKEN: "" }; ok(await resolve("smoke-x:") === 0, "resolve without a token");
    }
    {   // who hears of an end at once, and who in the next morning message
      const st = base(), rows = m => m.state().items;
      st.items["smoke:home"] = item(DAY - 2 * H, { lv: "critical" }); st.items["infra:site"] = item(DAY - H, { lv: "critical" });   // they rang
      st.items["truth:km"] = item(DAY - 5 * H, { rang: iso(DAY - 5 * H) });   // it rang in the morning, open for more than a day
      st.items["expiry:cert"] = item(DAY - H);   // a renewal of his: a to-do whose end is told
      st.items["ship:notes:1.60"] = item(DAY - H); st.items["review:0a1b2c3d4e5f"] = item(DAY - H);   // other to-dos: closed, told to nobody
      st.items["pipe:web"] = item(DAY - H);   // told in the morning message
      st.items["infra:api"] = item(DAY - H, { sent: null });   // not told yet
      st.items["guard:core:a1b2c3d4"] = item(DAY - 96 * H);   // it rang four days ago
      const m = on(st);
      ok(await resolve(["smoke:", "infra:", "truth:", "expiry:", "pipe:", "guard:", "ship:", "review:"]) === 9 && Object.values(rows(m)).every(it => !it.open && it.out === "fixed" && it.outAt === iso(DAY)), "resolve closes all nine, each with its outcome");
      ok(m.tg.length === 1 && m.tg[0].text.startsWith(`✅ בוצע · אתר\nטופלו (4):\n• בדיקת האתר החי מצאה בעיה: דף הבית (התראה מ-${ilTime(new Date(DAY - 2 * H))})\n• `)
        && /האתר \(התראה/.test(m.tg[0].text) && /ק״מ \(התראה/.test(m.tg[0].text) && /\n• החידוש נקלט: אישור האבטחה \(SSL\) \(התראה/.test(m.tg[0].text), "four that rang, one message: " + m.tg[0]?.text);
      const t = morning(m.state(), DAY + 20 * H);
      ok(t.told.map(([k]) => k).sort().join() === "guard:core:a1b2c3d4,infra:api,pipe:web" && (t.text.match(/✅/g) || []).length === 3 && !t.ring, "the other three problems end in the next morning message:\n" + t.text);
      ok(m.state().log.filter(e => e.a === "fixed").length === 7 && schema(m.state()) === "", "one outcome entry for each end that is told");
      const m1 = on({ ...base(), items: { "km:token": item(DAY - 2 * H) } });
      ok(await resolve(["km:token", "km:fail"]) === 1 && m1.tg.length === 1 && m1.tg[0].text === `✅ בוצע · נתונים\nארכיון הק"מ: הגישה למאגר הפרטי חזרה\nהבדיקה הבאה עברה. ההתראה על זה נשלחה ב-${ilTime(new Date(DAY - 2 * H))}.\n👌 לא צריך לעשות כלום.`,
        "whoever pasted a token hears that it is in place: " + m1.tg[0]?.text);
      const mb = on({ ...base(), items: { "expiry:domain": item(DAY - 2 * H), "truth:km": item(DAY - 3 * H) } });
      ok(await closeByHand(["expiry:domain", "truth:km"]) === 2 && mb.tg.length === 0 && morning(mb.state(), DAY + 20 * H).text.includes("<b>🔧 תקלות ואיך הסתיימו (2)</b>\n✅")
        && morning(mb.state(), DAY + 20 * H).text.includes("✅ החידוש נקלט: הדומיין luchit.app\n"), "closed by hand: its end is in the morning message, in its own words");
      const m2 = on(st);
      ok(await resolve(["smoke:", "pipe:"], { tell: false }) === 2 && m2.tg.length === 0 && rows(m2)["smoke:home"].out === "fixed" && !m2.state().log.length
        && !morning(m2.state(), DAY + 20 * H).told.some(([k]) => /^(smoke|pipe):/.test(k)), "tell false: closed with the outcome, told nowhere: the caller says it");
      const m3 = on(st, DAY, { tg: [{ status: 500 }, { status: 500 }] });
      ok(await resolve(["smoke:"]) === 1 && rows(m3)["smoke:home"].sent === null && morning(m3.state(), DAY + 20 * H).told.some(([k]) => k === "smoke:home"), "an end whose message failed is in the next morning message");
    }
    // the by-hand close: exact keys, no prefix match, nothing sent (the morning message tells the problems among them), dry and bad keys write nothing
    {
      const st = base(); for (const k of ["catalog", "stl:review", "stl:review-x", "smoke:home", "truth:km"]) st.items[k] = item(DAY - H, k === "smoke:home" ? { lv: "critical" } : {});
      const m = on(st);
      ok(JSON.stringify(closeKeys(" catalog, stl:review,catalog ")) === '["catalog","stl:review"]', "closeKeys trims and dedupes");
      ok(closeKeys("") === null && closeKeys("a@b") === null && closeKeys("x:12345678") === null && closeKeys(Array(11).fill(0).map((_, i) => "k" + "abcdefghijk"[i]).join(",")) === null, "closeKeys refuses empty, unsafe and too many");
      out = [];
      ok(await cli(["close", "catalog,stl:review,truth:km"]) === 0 && out.at(-1) === "close: 3 of 3 closed (catalog, stl:review, truth:km)", "close prints the outcome: " + out.at(-1));
      const s1 = m.state();
      ok(!s1.items["catalog"].open && s1.items["catalog"].out === "fixed" && !s1.items["stl:review"].open && s1.items["stl:review-x"].open && s1.items["smoke:home"].open, "exact keys only, no prefix match");
      ok(m.tg.length === 0 && morning(s1, DAY + 20 * H).told.map(([k]) => k).join() === "truth:km", "nothing sent, and the problem among them is in the next morning message");
      const p = m.puts; IO.env = { ...ENV, DRY: "1" };
      ok(await cli(["close", "smoke:home"]) === 0 && m.puts === p && out.at(-1) === "dry: would close smoke:home", "dry writes nothing");
      IO.env = { ...ENV };
      ok(await cli(["close", "a@b"]) === 2 && await cli(["close"]) === 2 && await cli(["close", "a", "b"]) === 2 && m.puts === p, "bad keys are a usage error");
      ok(await cli(["close", "smoke:home"]) === 0 && m.tg.length === 0, "even one that rang: whoever closes it by hand says so");
    }
    // a closed item's night pointer is not carried into its next episode (else it would be rung the next morning)
    {
      const st = base(); st.items["mention:x"] = item(DAY - 9 * H, { lv: "summary", pend: iso(DAY - 9 * H), open: false, out: "self", outAt: iso(DAY - 9 * H) });
      const x = await run({ level: "summary", key: "mention:x", state: st, now: DAY });
      ok(x.r.action === "held" && x.st.items["mention:x"].open === true && x.st.items["mention:x"].pend === null && schema(x.st) === "", "new episode after a closed item: no night pointer " + x.r.action);
    }

    // the morning message: its text, what is in it and what is not
    {
      const now = Date.parse("2026-10-20T05:20:00Z"), st = base(), H5 = now - 5 * H;
      st.hb.toldAt = iso(now - 24 * H);
      st.items["wf:Data guard"] = item(H5, { sent: null, open: false, out: "self", outAt: iso(H5) });   // found and repaired by itself
      st.items["truth:specs"] = item(now - 40 * H, { last: iso(now - 20 * H), sent: iso(now - 24 * H), open: false, out: "fixed", outAt: iso(now - 2 * H) });   // told yesterday, ended since
      st.items["pipe:errors"] = item(now - 3 * H, { sent: null, n: 3 });   // new and open
      st.items["watch:error"] = item(now - 30 * H, { lv: "summary" });   // open, told before: beside the others only
      st.items["mag:pub:recalls-2026-12"] = item(H5 - 6e4, { lv: "summary", sent: null, u: ["https://luchit.app/magazine/recalls/", "https://github.com/o/r/actions/workflows/magazine-unpublish.yml"] });
      st.items["social:done:a"] = item(H5, { lv: "summary", sent: null, open: false, out: "self", outAt: iso(H5), u: ["https://www.instagram.com/p/a/"] });
      st.items["social:done:b"] = item(H5 + 6e4, { lv: "summary", sent: null, open: false, out: "self", outAt: iso(H5), u: ["https://www.facebook.com/b?x=1&y=2", "https://github.com/o/r/actions/runs/1"] });
      st.items["catalog"] = item(H5, { sent: null }); st.items["seo:daily"] = item(H5, { lv: "summary", sent: null });   // a thread's: not his
      st.items["ship:done:1.40"] = item(H5, { sent: null, open: false, out: "fixed", outAt: iso(now - H) });   // a version that already went out: nothing waits
      st.items["prod:live:200"] = item(H5);   // told at once
      st.log = [0, 1, 2].map(i => ({ t: iso(now - (3 - i) * H), k: "pipe:errors", lv: "day", a: i ? "deduped" : "quiet", td: "loud", sh: 0, he: "x", sc: "fail" })).concat({ t: iso(now - 30 * H), k: "pipe:errors", lv: "day", a: "quiet", td: "loud", sh: 0, he: "x", sc: "fail" });
      let t = morning(st, now);
      ok(t && t.ring === false && t.text === ["<b>🔵 לידיעה · סיכום הבוקר</b>",
        "<b>🔧 תקלות ואיך הסתיימו (4)</b>\n⏳ בדיקת נתוני השימוש מצאה בעיה: קפיצה בשגיאות קוד (3 פעמים) · אצל השרשור האחראי\n" +
        `⏳ המעקב אחרי השחרור לא קרא מ-Google Play · עדיין פתוח, מאז ${ilTime(new Date(now - 30 * H))}\n✅ בדיקת הנתונים היומית מצאה פער מול משרד התחבורה: מפרט · נפתר\n✅ הבוט &quot;שומר הנתונים&quot; נכשל · תוקן לבד`,
        '<b>🆕 מה חדש</b>\n• כתבה חדשה במגזין · <a href="https://luchit.app/magazine/recalls/">לכתבה</a> · <a href="https://github.com/o/r/actions/workflows/magazine-unpublish.yml">להסרה</a>\n' +
        '• עלה תוכן חדש ברשתות (2) · <a href="https://www.instagram.com/p/a/">באינסטגרם</a> · <a href="https://www.facebook.com/b?x=1&amp;y=2">בפייסבוק</a>',
        "👌 לא צריך לעשות כלום, מה שעוד פתוח אצל השרשור האחראי."].join("\n\n"), "morning message text:\n" + t?.text);
      ok(!/\d{2}-\d{3}-\d{2}/.test(t.text) && t.told.length === 6 && t.faults === 4 && t.news === 3, "morning: what it told " + t.told.map(([k]) => k));
      ok(morning(base(), now) === null && morning({ ...base(), items: { "watch:error": st.items["watch:error"], catalog: st.items.catalog, "prod:live:200": st.items["prod:live:200"] } }, now) === null,
        "morning: a problem already told that is still open, a thread's note and what was told at once are no reason for a message");
      ok(morning({ ...base(), items: { "truth:specs": st.items["truth:specs"] } }, now).text.endsWith("\n\n👌 לא צריך לעשות כלום."), "morning: all closed, nothing to do");
      const art = (slug, t) => ({ ["mag:pub:" + slug]: item(H5, { lv: "summary", sent: null, t, u: [`https://luchit.app/magazine/${slug}/`] }) });
      ok(morning({ ...base(), items: { ...art("a", 'טסט "ראשון" & שני'), ...art("b", "כתבה ב") } }, now).text.includes("<b>🆕 מה חדש</b>\n• כתבה חדשה במגזין: כתבה ב · <a href=\"https://luchit.app/magazine/b/\">לכתבה</a>\n"
        + "• כתבה חדשה במגזין: טסט &quot;ראשון&quot; &amp; שני · <a href=\"https://luchit.app/magazine/a/\">לכתבה</a>\n"), "morning: every article by its name, with its own links");
      const many = base(); many.hb.toldAt = iso(now - 24 * H); for (let i = 0; i < 14; i++) many.items["wf:Bot " + i] = item(now - (i + 1) * 6e4, { sent: null });
      const tm = morning(many, now).text.split("\n");
      ok(tm[2].includes("(14)") && tm[3].includes("Bot 0") && tm.filter(l => l.startsWith("⏳")).length === 12 && tm.includes("ועוד 2"), "morning: at most 12 lines a part, newest first, then the rest counted");
      // the ringing parts: what waits for him from the night, and a problem open for more than a day; a problem is in one part only
      st.items["ship:fail:access"] = item(now - 6 * H, { pend: iso(now - 6 * H) }); st.items["review:0a1b2c3d4e5f"] = item(now - 7 * H, { pend: iso(now - 7 * H), open: false, out: "fixed", outAt: iso(now - H) });
      st.items["truth:km"] = item(now - 30 * H, { last: iso(now - 4 * H) });
      t = morning(st, now);
      ok(t.ring === true && t.text.startsWith(["<b>🟠 לטיפול היום · סיכום הבוקר</b>", `<b>🔔 הגיע בלילה ועדיין פתוח (1)</b>\n• העלאה ל-Alpha נכשלה: אין גישה ל-Google Play (${hhmm(new Date(now - 6 * H))})\n👉 מה לעשות: בהודעה השקטה מהלילה כתוב מה צריך.`,
        `<b>⏳ פתוח כבר יותר מיממה (1)</b>\n• בדיקת הנתונים היומית מצאה פער מול משרד התחבורה: ק״מ (מאז ${ilTime(new Date(now - 30 * H))})\n👉 מה לעשות: לשאול בצ'אט הפרויקט מה מעכב. השרשור האחראי כבר קיבל את זה.`,
        "<b>🔧 תקלות ואיך הסתיימו (4)</b>\n"].join("\n\n")) && !t.text.includes("👌") && !t.text.includes("ביקורת"), "morning: it rings, the ringing parts first:\n" + t.text);
      // the first message ever looks one day back: what came before was told in the old way
      const st1 = base(); delete st1.hb.toldAt; st1.items["pipe:web"] = item(now - 3 * H, { sent: null }); st1.items["mention:old"] = item(now - 50 * H, { lv: "summary", sent: null });
      ok(morning(st1, now).told.map(([k]) => k).join() === "pipe:web", "morning: the first one takes only the last day");
      const m = on(st1, now); IO.env = { ...ENV, GITHUB_EVENT_NAME: "schedule" }; st1.hb.daily = "2026-10-19";
      ok(await cli(["daily"]) === 0 && m.tg.length === 1 && m.state().hb.toldAt === iso(now) && m.state().items["mention:old"].sent && m.state().items["pipe:web"].sent && morning(m.state(), now + 3 * H) === null && schema(m.state()) === "",
        "morning: the older news is marked, so the second message does not bring it back");
    }
    {   // a week: a bot that fails every day is one line the next morning, rings once open for more than a day, then on every third morning, and its end is told at once
      const D0 = Date.parse("2026-11-03T00:00:00Z"), at = (d, h) => D0 + d * 24 * H + h * H, m = net({ state: { v: 1, items: {}, hb: { daily: "2026-11-02", dailyAt: iso(at(-1, 6.3)), toldAt: iso(at(-1, 6.3)) }, log: [] } }), K = "wf:Data truth";
      const go = async (argv, now) => { const n0 = m.tg.length; IO.fetch = m.fetch; IO.env = { ...ENV, GITHUB_EVENT_NAME: "schedule" }; IO.now = () => now; out.length = 0; await cli(argv); return { last: out.at(-1), tg: m.tg.slice(n0) }; };
      const day1 = d => go(["daily"], at(d, 6.3)), fail = (d, ...x) => go(["wf", "Data truth", "--today", "loud", "--text", "x", ...x], at(d, 9));
      const kind = r => (r.tg.length ? r.tg.map(x => (x.disable_notification ? "quiet" : "ring")).join() : "-"), seq = [];
      seq.push(kind(await day1(0)));   // clean
      ok((await fail(0)).last === "ALERT_DONE held 1" && m.tg.length === 0, "week: the first failure sends nothing at once");
      let r = await day1(1); seq.push(kind(r));
      ok(r.tg[0]?.text.includes("⏳ הבוט &quot;" + esc(botHe("Data truth")) + "&quot; נכשל · אצל השרשור האחראי"), "week: the next morning tells it quietly " + r.tg[0]?.text);
      ok((await fail(1)).last === "ALERT_DONE held 1" && m.state().items[K].first === iso(at(0, 9)) && m.state().items[K].n === 2 && m.state().items[K].sent === iso(at(1, 6.3)), "week: the next day's failure keeps the start and that it was told");
      r = await day1(2); seq.push(kind(r));
      ok(r.tg[0]?.text.includes("⏳ פתוח כבר יותר מיממה (1)") && r.tg[0].text.includes(`(מאז ${ilTime(new Date(at(0, 9)))})`), "week: open for more than a day " + r.tg[0]?.text);
      ok((await fail(2, "--repeat")).last === "ALERT_DONE deduped 1", "week: a repeat inside the episode");
      seq.push(kind(await day1(3))); await fail(3); seq.push(kind(await day1(4))); await fail(4); seq.push(kind(await day1(5)));
      r = await go(["recovered", "Data truth"], at(5, 9));
      ok(r.last === "recovered: closed" && r.tg.length === 1 && r.tg[0].disable_notification === true && r.tg[0].text.startsWith("✅ בוצע · בוטים\nהבוט \""), "week: a green run closes it, and since it rang its end is told at once");
      seq.push(kind(await day1(6)));
      ok((await fail(6)).last === "ALERT_DONE held 1" && m.state().items[K].first === iso(at(6, 9)) && m.state().items[K].n === 1 && !m.state().items[K].rang, "week: after the close, a new start");
      ok(seq.join(" ") === "- quiet ring - - ring -" && m.state().log.filter(e => e.a === "ring").length === 2 && schema(m.state()) === "", "week: the seven mornings: " + seq.join(" "));
    }
    {   // what counts as open for more than a day
      const now = Date.parse("2026-10-20T05:20:00Z"), st = base(), it = (h, o) => item(now - h * H, o);
      st.items["truth:specs"] = it(30); st.items["workers:refused:luchit-api"] = it(26); st.items["mag:fail:2026-10"] = it(26);   // two problems; a thread's to-do
      st.items["truth:km"] = it(23); st.items["truth:fee"] = it(80);   // less than a day; not seen for three days
      st.items["truth:deep"] = it(30); st.items["wf:SEO check"] = it(30, { lv: "summary" }); st.items["prod:wait:1:a"] = it(30);   // news; a quiet level; a key that rings by itself
      st.items["pipe:web"] = it(30, { open: false, out: "fixed", outAt: iso(now - H) });   // closed
      st.items["pipe:app"] = it(90, { last: iso(now - 25 * H), rang: iso(now - 24 * H) }); st.items["pipe:ga"] = it(90, { last: iso(now - 2 * H), rang: iso(now - 24 * H) });   // rang: not seen since; seen since, but only yesterday
      ok(overdue(st, now).map(([k]) => k).join() === "truth:specs,workers:refused:luchit-api", "overdue: open problems of the quiet kind, oldest first: " + overdue(st, now).map(([k]) => k));
      ok(overdue({ items: { "pipe:ga": { ...st.items["pipe:ga"], rang: iso(now - 72 * H) } } }, now).length === 1, "overdue: again on the third morning after");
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
    ok(label("mag:pub:x-2026-12").news === "כתבה חדשה במגזין" && label("ship:done:1.41.0").news === label("ship:done:1.41.0").he && label("auto:done:b").news === "שינוי אוטומטי בשיווק ותוכן" && label("catalog").news === undefined
      && label("ceo:weekly:x").now === true && Object.values(LABELS).every(L => !(L.now && L.ring === true)), "the news line of a key; a key is told in one way");
    ok(label("catalog").sect === "wait" && label("catalog:info").sect === "fyi" && areaOf("catalog:info") === "נתונים", "the catalogue's news line is not a to-do");
    ok(label("zonea:fail:2026-10-25").he === "יותר מדי בדיקות רכב נכשלו" && label("zonea:fail+slow:2026-10-25").he === "יותר מדי בדיקות רכב נכשלו או היו איטיות"
      && label("zonea:slow:2026-10-25").sect === "fail" && !/\d/.test(label("zonea:x:2026-10-25").he), "zone A labels: by kind, no raw date");
    ok(label("ai:themes").he === "בוט שנעזר ב-Claude לא הצליח לפנות אליו והמשיך בלעדיו: הסיכום השבועי של הביקורות" && label("ai:themes").sect === "fail"
      && label("ai:key").he.startsWith("מפתח ה-Claude API") && label("ai:key").sect === "fail" && validKey("ai:key") && validKey("ai:recalls"),
      "Claude API labels: one per bot, the key's own");
    ok(label("truth:deep:owners+km").he === "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה: בעלויות, ק״מ" && label("truth:deep:km").sect === "fyi"
      && label("truth:deep").he === "הביקורת החודשית העמוקה מצאה ממצאים שהבדיקה היומית לא תפסה" && label("truth:deep-fail").sect === "fail" && label("ai:audit").he.endsWith("הביקורת החודשית העמוקה"),
      "the monthly deep audit: a note for the data thread by area; too few cars is a failure");
    const used = scanKeys(ROOT), missing = used.filter(k => !FAMILIES_IN_USE.some(f => f === k || f.startsWith(k + ":") || k.startsWith(f + ":")));
    ok(missing.length === 0, "call-site keys missing from FAMILIES_IN_USE: " + missing.join(", "));
    // every workflow that runs on main by itself is watched by failure-alert, each watched name has a deliberate level, and the parser sees the events
    const silentWf = unwatched(ROOT), noLevel = watchList(ROOT).filter(n => !(n in WF_LEVELS));
    ok(silentWf.length === 0, "workflows that run on main but failure-alert does not watch: " + silentWf.join(", "));
    ok(noLevel.length === 0 && watchList(ROOT).length >= 30, "failure-alert names without a WF_LEVELS level: " + noLevel.join(", "));
    ok(unheard(ROOT).length === 0, "failure-alert names whose crash nobody hears: " + unheard(ROOT).join(", "));
    {
      const tmp = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "wf-")), w = `${tmp}/.github/workflows`;
      fs.mkdirSync(w, { recursive: true });
      const put = (f, t) => fs.writeFileSync(`${w}/${f}`, t);
      put("failure-alert.yml", 'name: Failure alert\non:\n  workflow_run:\n    branches: [main]\n    workflows:\n      - "Watched"\n      - "Renamed"\n      - "Aside"\n      - "Aside, told"\n      - "Aside, wrong name"\n      - "By hand"\n    types: [completed]\n');
      put("a.yml", "name: Watched\non:\n  schedule:\n    - cron: \"1 1 * * *\"\njobs: {}\n");
      put("b.yml", "name: Nightly\non:\n  schedule:\n    - cron: \"1 1 * * *\"\n  workflow_dispatch:\njobs: {}\n");
      put("c.yml", "name: Next only\non:\n  push:\n    branches: [next]\n  pull_request:\njobs: {}\n");
      put("d.yml", "name: Main push\non:\n  push:\n    branches:\n      - next\n      - main\n    paths: [\"x\"]\njobs: {}\n");
      put("e.yml", "name: Any push\non:\n  push:\n    paths: [\"x\"]\njobs: {}\n");
      put("f.yml", "name: Manual\non:\n  workflow_dispatch:\njobs: {}\n");
      put("g.yml", "name: Maintenance\non:\n  push:\n    branches: [maintenance]\njobs: {}\n");
      put("h.yml", "name: Inspect datasets\non:\n  workflow_dispatch:\n    inputs:\n      script:\n        type: string\njobs: {}\n");
      const aside = (name, tell) => `name: ${name}\non:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [next]\n  workflow_dispatch:\njobs:\n  a:\n    steps:\n      - run: x\n      - name: Tell\n        if: \${{ failure() }}\n        run: node alert.mjs wf "${tell}"\n`;
      put("i.yml", aside("Aside", "").replace("failure()", "success()"));
      put("j.yml", aside("Aside, told", "Aside, told"));
      put("k.yml", aside("Aside, wrong name", "Aside"));
      put("l.yml", "name: By hand\non:\n  workflow_dispatch:\njobs: {}\n");
      const deaf = unheard(tmp).join();
      ok(deaf === "Renamed,Aside,Aside, wrong name", "watched in words only: no such workflow, or a bot off main that does not tell its own crash: " + deaf);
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
    let c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x", "--link", "https://github.com/o/r/actions/runs/1"]);
    ok(c.code === 0 && c.last === "ALERT_DONE loud 1" && c.out.length === 2 && c.out[0] === "alert guard:core:a1b2c3d4 day -> loud", "cli send: DONE last " + c.out);
    c = await runCli(["send", "summary", "mag:pub:2026-10-x", "--today", "silent", "--text", "x", "--title", "  כותרת\n הכתבה "]);
    ok(c.last === "ALERT_DONE held 1" && c.m.state().items["mag:pub:2026-10-x"].t === "כותרת הכתבה", "cli send --title: kept for an article");
    c = await runCli(["send", "day", "truth:specs", "--today", "loud", "--text", "x", "--title", "טקסט"]);
    ok(c.last === "ALERT_DONE held 1" && !("t" in c.m.state().items["truth:specs"]), "cli send --title: never kept for anything else, the branch is public");
    c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x"], { put: ["hang-hard"] });
    ok(c.code === 0 && c.out.includes("ALERT_DONE loud 1") && c.last === "ALERT_DONE loud 1", "cli: DONE printed before the state write");
    c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x"], { tg: [{ status: 500 }, { status: 500 }] });
    ok(c.code === 0 && c.last === "ALERT_LEGACY" && c.m.state().log.at(-1).a === "failed", "cli: Telegram failed -> ALERT_LEGACY");
    c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"]);
    ok(c.code === 0 && c.last === "ALERT_DONE held 1" && c.out[0] === "alert guard:break:a1b2c3d4 day -> held" && c.m.tg.length === 0, "cli: held for the morning message " + c.out);
    c = await runCli(["send", "day", "guard:break:a1b2c3d4", "--today", "loud", "--text", "x"], { put: [403] });
    ok(c.code === 0 && c.last === "ALERT_LEGACY" && c.m.tg.length === 0, "cli: a held one that was not written down -> ALERT_LEGACY");
    ok(["expiry:domain", "review:0a1b2c3d4e5f", "seo-auto:blocked:a1b2c3d", "nl:draft:x", "prod:wait:130", "social:remind:x", "km:token", "ai:key", "ship:fail:access", "listing:fail:access", "safety:fail:access", "prod:fail:access",
      "social:fail:token-instagram", "social:fail:notoken-facebook"].every(k => his(k, "day")) && !["prod:halt:130", "prod:fail:promote", "wf:Production", "wf:Alert daily", "guard:core:a", "auto:revert:b", "catalog", "ship:done:1.60", "stl:review", "truth:km", "no-label"].some(k => his(k, "day"))
      && !his("prod:wait:130", "summary") && !his("smoke:home", "critical"), "what waits for his own hand");
    for (const [argv, want] of [[["day", "expiry:domain"], "ring"], [["critical", "catalog"], "ring"], [["day", "ceo:weekly:2026-12-20"], "now"], [["summary", "mag:pub:x"], "morning"], [["day", "catalog"], "thread"],
      [["wf", "Production"], "ring"], [["wf", "Magazine (data)", "--of", "Magazine"], "morning"], [["wf", "Competitor check (23 4 1 * *)"], "morning"]]) {
      c = await runCli(["where", ...argv]);
      ok(c.code === 0 && c.out.join() === want && !c.m.calls.length, `cli where ${argv.join(" ")}: ${c.out}`);
    }
    c = await runCli(["send", "summary", "catalog:" + h12("x"), "--today", "loud", "--plain", "--text", "x"]);
    ok(c.code === 0 && c.last === "ALERT_DONE queued 1", "cli: queued");
    c = await runCli(["send", "day", "plate:76-543-21", "--today", "loud", "--text", "x"]);
    ok(c.code === 0 && c.last === "ALERT_LEGACY", "cli: invalid key -> ALERT_LEGACY");
    for (const argv of [["send", "day"], ["send", "bogus", "k:x", "--today", "loud", "--text", "x"], ["send", "day", "k:x", "--today", "maybe", "--text", "x"],
      ["send", "day", "k:x", "--today", "loud"], ["send", "day", "k:x", "--today", "loud", "--text", "x", "--file", "f"], ["frob"], ["wf"], ["send", "day", "k:x", "--bogus"], ["where"], ["where", "day"], ["where", "day", "a@b"], ["where", "loud", "k:x"], ["where", "wf"],
      ["--stdin"]]) {
      c = await runCli(argv);
      ok(c.code === 2 && !c.out.some(l => l.startsWith("ALERT_")), "cli usage error exit 2, no marker: " + argv.join(" "));
    }
    c = await runCli(["--stdin"], { stdin: JSON.stringify({ level: "day", key: "expiry:domain", text: "x", link: "", today: "loud", plain: true, fresh: false }) });
    ok(c.last === "ALERT_DONE loud 1" && c.m.tg[0].parse_mode === undefined, "cli --stdin, plain");
    c = await runCli(["wf", "Ownership data mirror", "--today", "loud", "--text", "x", "--link", "https://github.com/o/r/actions/runs/1"]);
    ok(c.out[0] === "alert wf:Ownership data mirror silent -> held" && c.last === "ALERT_DONE held 1" && !c.m.tg.length, "wf: Ownership data mirror -> silent, for the morning message " + c.out[0]);
    c = await runCli(["wf", "Ministry watch", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Ministry watch day -> held", "wf: Ministry watch -> day, a problem for its thread " + c.out[0]);
    c = await runCli(["wf", "Production", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Production day -> loud" && c.last === "ALERT_DONE loud 1", "wf: Production rings (his own release) " + c.out[0]);
    c = await runCli(["wf", "Web deploy (build)", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Web deploy (build) day -> held", "wf: a deploy that failed leaves the old site up " + c.out[0]);
    c = await runCli(["wf", "Something New", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Something New day -> held", "wf: unknown name -> day");
    c = await runCli(["wf", "Something New", "--today", "loud", "--text", "x"], { state: { ...base(), hb: gates(DAY, false) } });
    ok(c.last === "ALERT_DONE loud 1" && c.m.tg[0].disable_notification === false && c.m.tg[0].text === "x", "wf: without a daily job it rings, in the bot's own words");
    c = await runCli(["wf", "Competitor check (23 4 1 * *)", "--today", "loud", "--text", "x"]);
    ok(c.out[0] === "alert wf:Competitor check summary -> held", "wf: a slot run's cron line is left out of the key and the level " + c.out[0]);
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
    {   // recovered: a green run closes exactly its own open failure; the end of one that rang is told at once, of another in the morning message
      const st = base(), f = { n: 2, u: ["https://github.com/o/r/actions/runs/1"] };
      st.items["wf:Production"] = item(DAY - 3 * H, f); st.items["wf:Production (rollout)"] = item(DAY - 3 * H, f); st.items["wf:Site smoke test"] = item(DAY - 3 * H, f);
      const m = net({ state: st });
      c = await runCli(["recovered", "Production", "--link", "https://github.com/o/r/actions/runs/2"], { m });
      const s1 = m.state();
      ok(c.code === 0 && c.last === "recovered: closed" && !s1.items["wf:Production"].open && s1.items["wf:Production"].out === "fixed" && s1.items["wf:Production (rollout)"].open, "recovered closes exactly its run name");
      ok(m.tg.length === 1 && m.tg[0].disable_notification === true && m.tg[0].text.startsWith(`✅ בוצע · בוטים\nהבוט "${botHe("Production")}" רץ שוב בהצלחה\nההתראה עליו נשלחה ב-`)
        && m.tg[0].text.endsWith("\n🔗 https://github.com/o/r/actions/runs/2"), "recovered tells it quietly: " + m.tg[0]?.text);
      const p = m.puts;
      c = await runCli(["recovered", "Production", "--link", "https://github.com/o/r/actions/runs/3"], { m });
      ok(c.last === "recovered: nothing open" && m.puts === p && m.tg.length === 1, "recovered again: nothing open, nothing sent");
      c = await runCli(["recovered", "Site smoke test"], { m, env: { DRY: "1" } });
      ok(c.last === "recovered: nothing open" && m.puts === p, "recovered in DRY does nothing");
      c = await runCli(["recovered", "Site smoke test"], { m });
      ok(c.last === "recovered: closed" && m.tg.length === 1 && morning(m.state(), DAY + 20 * H).text.includes("✅ הבוט &quot;" + esc(botHe("Site smoke test")) + "&quot; נכשל · נפתר"), "recovered: a quiet one ends in the morning message");
      c = await runCli(["recovered"], { m });
      ok(c.code === 2 && !c.out.length, "recovered without a name: usage error");
    }
    {   // self-repair: a problem that is already over is recorded closed and told in the morning message; a later failure is a new episode
      const m = net({ state: base() });
      c = await runCli(["wf", "Data guard", "--html", "--today", "silent", "--text", "<b>✅ בוצע · בוטים</b>\nx", "--link", "https://github.com/o/r/actions/runs/1", "--outcome", "self"], { m });
      const it = m.state().items["wf:Data guard"];
      ok(c.last === "ALERT_DONE held 1" && m.tg.length === 0 && it.open === false && it.out === "self" && it.n === 1 && it.sent === null && schema(m.state()) === "", "outcome self: recorded as closed, nothing sent");
      ok(morning(m.state(), DAY + 20 * H).text.includes("נכשל · תוקן לבד\n") && morning(m.state(), DAY + 20 * H).ring === false, "outcome self: in the morning message");
      c = await runCli(["wf", "Data guard", "--html", "--today", "loud", "--text", "x"], { m, now: DAY + H });
      const i2 = m.state().items["wf:Data guard"];
      ok(c.last === "ALERT_DONE held 1" && i2.open && i2.n === 1 && i2.first === iso(DAY + H) && !("out" in i2), "a failure after a self-repair is a new episode");
      ok(morning(m.state(), DAY + 20 * H).text.includes("⏳ הבוט") && morning(m.state(), DAY + 20 * H).text.includes("נכשל (2 פעמים) · אצל השרשור האחראי"), "one line for both: " + morning(m.state(), DAY + 20 * H).text);
      c = await runCli(["wf", "Production", "--html", "--today", "silent", "--text", "x", "--outcome", "self"], { m });
      ok(c.last === "ALERT_DONE held 1" && m.tg.length === 0, "outcome self: even a key that rings, since it is over");
      c = await runCli(["wf", "Magazine (data)", "--of", "Magazine", "--today", "loud", "--text", "x"]);
      ok(c.out[0] === "alert wf:Magazine (data) day -> held", "wf --of: the workflow's level " + c.out[0]);
      c = await runCli(["wf", "SEO check (x)", "--today", "loud", "--text", "x"]);
      ok(c.out[0] === "alert wf:SEO check (x) summary -> held", "a run name without --of falls back to its workflow's level " + c.out[0]);
      c = await runCli(["wf", "Data guard", "--today", "loud", "--text", "x", "--outcome", "fixed"]);
      ok(c.code === 2 && !c.out.some(l => l.startsWith("ALERT_")), "wf --outcome other than self: usage error");
    }
    {
      const t1 = Date.now();
      c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x"], { env: { ALERT_ROUTE: "" }, get: [{ wait: 7000 }], put: [{ wait: 7000 }] });
      const el = Date.now() - t1;
      ok(c.last === "ALERT_LEGACY" && c.m.gets === 1 && c.m.puts === 1 && el < ms(13000) && el >= ms(9500), `cli shadow record: one GET, one PUT, 10 s budget (${el} ms scaled)`);
      c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x"], { env: { ALERT_ROUTE: "" } });
      ok(c.out[0] === "alert guard:core:a1b2c3d4 day -> shadow:loud" && c.last === "ALERT_LEGACY" && c.m.state().log.at(-1).sh === 1 && c.m.tg.length === 0, "cli shadow: records, then ALERT_LEGACY");
      // the shell's own send may have failed, so the shadow record must not make the first routed occurrence a dedupe
      ok(c.m.state().items["guard:core:a1b2c3d4"].sent === null, "cli shadow leaves sent unset");
      c = await runCli(["send", "day", "guard:core:a1b2c3d4", "--today", "loud", "--text", "x"], { m: c.m, now: DAY + H });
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
      const T0 = Date.parse("2026-10-20T05:20:00Z"), T13 = Date.parse("2026-10-20T13:00:00Z"), SCHED = { GITHUB_EVENT_NAME: "schedule" }, UP = { ...SCHED, ALERT_UPTIME_URL: "https://luchit-uptime.test/" };
      const hb = (o = {}) => ({ daily: "2026-10-19", dailyAt: iso(T0 - 24 * H), toldAt: iso(T0 - 24 * H), ...o }), done = hb({ daily: "2026-10-20", dailyAt: iso(T0), toldAt: iso(T0), uptimeSeenAt: iso(T0) });
      const st = { ...base(), hb: hb() };
      st.items["ship:fail:access"] = item(T0 - 4 * H, { pend: iso(T0 - 4 * H) });   // rang quietly in the night, and still waits
      st.items["old:x"] = { ...item(T0 - 22 * 864e5), open: false };
      st.items["review:0a1b2c3d4e5f"] = item(T0 - 5 * H, { pend: iso(T0 - 5 * H), open: false, out: "fixed", outAt: iso(T0 - 5 * H + 12e4) });   // closed two minutes later: nothing to ring for
      st.items["truth:specs"] = item(T0 - 30 * H, { last: iso(T0 - 3 * H) });   // open for more than a day
      const m = net({ state: st });
      let d = await runCli(["daily"], { m, env: SCHED, now: T0 });
      const s1 = m.state();
      ok(d.code === 0 && m.tg.length === 1 && m.tg[0].disable_notification === false && m.tg[0].parse_mode === "HTML" && m.tg[0].text.includes("הגיע בלילה ועדיין פתוח (1)</b>\n• העלאה ל-Alpha נכשלה: אין גישה ל-Google Play (04:20)")
        && m.tg[0].text.includes("⏳ פתוח כבר יותר מיממה (1)") && !m.tg[0].text.includes("ביקורת") && d.out.includes("morning message sent, ringing: 1 from the night, 1 open for more than a day, 0 more, 0 news"), "daily: one ringing morning message, without what closed in the night " + d.out);
      ok(s1.items["ship:fail:access"].pend === null && s1.items["truth:specs"].rang === iso(T0) && s1.log.filter(e => e.a === "ring").length === 2 && !s1.items["old:x"] && s1.hb.daily === "2026-10-20" && s1.hb.tgOkAt
        && s1.hb.toldAt === iso(T0) && schema(s1) === "", "daily: the pointer cleared, the ring written down, pruned, claimed");
      ok(!!m.files["heartbeat.json"] && J(m.files["heartbeat.json"].text).t, "daily: heartbeat written");
      d = await runCli(["daily"], { m, env: SCHED, now: T0 + H });
      ok(d.code === 0 && m.tg.length === 1 && d.last === "daily: already done today", "daily: second run the same day does nothing");
      const m3 = net({ state: st });
      d = await runCli(["daily"], { m: m3, env: { DRY: "1" }, now: T0 });
      ok(d.out.includes("would send the morning message, ringing: 1 from the night, 1 open for more than a day, 0 more, 0 news") && m3.puts === 0 && m3.tg.length === 0 && m3.mails.length === 0, "daily: dry run sends and writes nothing " + d.out);
      // nothing new: no message, and the day still counts as told
      const mq = net({ state: { ...base(), hb: hb() } });
      d = await runCli(["daily"], { m: mq, env: SCHED, now: T0 });
      ok(d.code === 0 && mq.tg.length === 0 && d.out.includes("nothing new for the morning message") && mq.state().hb.toldAt === iso(T0), "daily: nothing new, no message " + d.out);
      // Telegram is down: a red run, the ringing one also by email, nothing is marked as told; a later run of the day sends it, once
      const down = [{ status: 500 }, { status: 500 }], ma = net({ state: st, tg: down });
      d = await runCli(["daily"], { m: ma, env: { ...SCHED, BREVO_API_KEY: "b" }, now: T0 });
      ok(d.code === 1 && ma.mails.length === 1 && ma.mails[0].subject.includes("סיכום הבוקר") && !ma.mails[0].textContent.includes("<b>") && ma.state().items["ship:fail:access"].pend && !ma.state().items["truth:specs"].rang && ma.state().hb.toldAt === iso(T0 - 24 * H)
        && ma.state().hb.daily === "2026-10-20", "daily: the message failed: email, red, nothing marked " + d.out);
      d = await runCli(["daily"], { m: ma, env: SCHED, now: T0 + 5 * 6e4 });
      ok(d.code === 0 && ma.tg.length === 2, "daily: not again within ten minutes: the first run may still be sending");
      d = await runCli(["daily"], { m: ma, env: SCHED, now: T0 + H });
      ok(d.code === 0 && ma.tg.length === 3 && ma.tg[2].disable_notification === false && ma.state().hb.toldAt === iso(T0 + H) && !ma.state().items["ship:fail:access"].pend, "daily: the next run of the day sends it " + d.out);
      d = await runCli(["daily"], { m: ma, env: SCHED, now: T0 + 2 * H });
      ok(ma.tg.length === 3 && d.last === "daily: already done today", "daily: and once");
      // the write after the message fails: the daily job's last write takes the marks with it
      const mw = net({ state: st, put: [null, 409, 409, 409, 409] });
      d = await runCli(["daily"], { m: mw, env: SCHED, now: T0 });
      ok(d.code === 0 && mw.tg.length === 1 && mw.state().hb.toldAt === iso(T0) && mw.state().items["ship:fail:access"].pend === null && mw.state().log.filter(e => e.a === "ring").length === 2, "daily: marks written with the last write " + d.out);
      // audit 6.12 W1-04: a run after the day is done (or an early or late one) still checks the uptime Worker
      const sd = { ...base(), hb: done }, md = net({ state: sd });
      d = await runCli(["daily"], { m: md, env: UP, now: T13 });
      ok(d.code === 0 && d.out.includes("uptime worker: stale") && d.out.includes("alert meta:uptime day -> held") && md.tg.length === 0 && md.state().items["meta:uptime"]?.open === true && md.state().hb.daily === "2026-10-20"
        && d.last === "daily: already done today", "daily: a run after the day is done writes down a stale uptime Worker and does not redo the day " + d.out);
      d = await runCli(["daily"], { m: md, env: UP, now: T13 + 2 * H });
      ok(d.out.includes("alert meta:uptime day -> deduped") && md.tg.length === 0, "daily: the stale Worker is one episode " + d.out);
      d = await runCli(["daily"], { m: md, env: SCHED, now: T0 + 24 * H });
      ok(md.tg.length === 1 && md.tg[0].disable_notification === true && md.tg[0].text.includes("⏳ שומר הזמינות של האתר לא מדווח"), "daily: and in the next morning message " + d.out);
      const mo = net({ state: sd, health: { tick: iso(T13 - 5 * 6e4) } });
      d = await runCli(["daily"], { m: mo, env: UP, now: T13 });
      ok(d.out.includes("uptime worker: ok") && mo.tg.length === 0 && mo.puts === 0 && d.last === "daily: already done today", "daily: a done run with a live Worker sends and writes nothing " + d.out);
      // the uptime Worker reports again: its open alert is closed, and the same run's morning message tells the end
      const m4 = net({ state: { ...base(), hb: hb({ uptimeSeenAt: iso(T0 - 30 * H) }), items: { "meta:uptime": item(T0 - 20 * H, { sent: null }) } }, health: { tick: iso(T0 - 5 * 6e4) } });
      d = await runCli(["daily"], { m: m4, env: UP, now: T0 });
      ok(d.out.includes("uptime alert closed") && m4.state().items["meta:uptime"].out === "fixed" && m4.tg.length === 1 && m4.tg[0].text.includes("✅ שומר הזמינות של האתר לא מדווח · נפתר"), "daily: the uptime Worker is back " + d.out);
      const mn = net({ state: sd });
      d = await runCli(["daily"], { m: mn, env: UP, now: Date.parse("2026-10-21T01:00:00Z") });
      ok(/before 08:00/.test(d.last) && d.out.includes("alert meta:uptime day -> held") && mn.tg.length === 0, "daily: an early night run finds a stale Worker and sends nothing " + d.out);
      const mx = net({ state: sd });
      d = await runCli(["daily"], { m: mx, env: { ...UP, DRY: "1" }, now: T13 });
      ok(d.out.includes("would alert meta:uptime") && mx.tg.length === 0 && mx.puts === 0, "daily dry: a done run would alert and writes nothing " + d.out);
      // audit 6.12 W1-03: the Worker marks the backup clock not ok after repeated errors; any Alert daily run writes it down once
      const hc = { tick: iso(T13 - 5 * 6e4), clock: { on: true, ok: false, err: "errors", last: "live-watch.yml 422" } };
      const mc = net({ state: sd, health: hc });
      d = await runCli(["daily"], { m: mc, env: UP, now: T13 });
      ok(d.out.includes("backup clock: not ok (errors: live-watch.yml 422)") && d.out.includes("alert meta:clock summary -> held") && mc.tg.length === 0
        && mc.state().items["meta:clock"]?.open === true && d.last === "daily: already done today", "daily: a clock with errors waits for the morning message " + d.out);
      hc.tick = iso(T13 + 2 * H - 5 * 6e4);
      d = await runCli(["daily"], { m: mc, env: UP, now: T13 + 2 * H });
      ok(mc.tg.length === 0 && d.out.includes("alert meta:clock summary -> deduped"), "daily: the same clock episode is one problem " + d.out);
      hc.tick = iso(T13 - 5 * 6e4);
      const mr = net({ state: sd, health: { ...hc, clock: { on: true, ok: false, err: "refused", last: null } } });
      d = await runCli(["daily"], { m: mr, env: UP, now: T13 });
      ok(!d.out.includes("alert meta:clock") && mr.tg.length === 0, "daily: a refused token is left to the Worker's own alert " + d.out);
      const mk = net({ state: { ...sd, items: { "meta:clock": item(T13 - 5 * H, { lv: "summary" }) } }, health: { tick: iso(T13 - 5 * 6e4), clock: { on: true, ok: true, err: null, last: null } } });
      d = await runCli(["daily"], { m: mk, env: UP, now: T13 });
      ok(d.out.includes("clock alert closed") && mk.state().items["meta:clock"].open === false && mk.tg.length === 0, "daily: the clock ok again closes its alert " + d.out);
      // a newsletter draft: open while Brevo holds it as a draft or does not answer, closed untold once it was sent or deleted
      const nd = () => ({ ...base(), hb: hb(), items: { "nl:draft:2026-09": item(T0 - 20 * H, { u: ["https://app.brevo.com/"] }) } }), camps = st => [{ name: "magazine-2026-09", status: st }, { name: "magazine-2026-08", status: "sent" }];
      for (const [camp, open, said] of [[camps("draft"), true, "still waits"], [camps("sent"), false, "sent or deleted"], [[], false, "sent or deleted"], [null, true, "Brevo did not answer"]]) {
        const mb = net({ state: nd(), campaigns: camp });
        d = await runCli(["daily"], { m: mb, env: { ...SCHED, BREVO_API_KEY: "b" }, now: T0 });
        ok(d.code === 0 && mb.state().items["nl:draft:2026-09"].open === open && d.out.includes("newsletter draft: " + said) && !mb.tg.length && !mb.mails.length, "daily: a newsletter draft, " + said + " " + d.out);
      }
      const mz = net({ state: nd(), campaigns: camps("sent") });
      d = await runCli(["daily"], { m: mz, env: { ...SCHED, BREVO_API_KEY: "b", DRY: "1" }, now: T0 });
      ok(d.out.includes("newsletter draft: sent or deleted") && mz.puts === 0, "daily dry: the draft is looked at and stays open");
      const mf = net({ state: sd, health: { tick: iso(T13 - 5 * 6e4), clock: { on: false, ok: true } } });
      d = await runCli(["daily"], { m: mf, env: UP, now: T13 });
      ok(!d.out.includes("backup clock") && mf.tg.length === 0, "daily: a clock that is off (no token or CLOCK=off) is not checked " + d.out);
      d = await runCli(["daily"], { m, env: SCHED, now: Date.parse("2026-10-21T04:20:00Z") });
      ok(d.code === 0 && /before 08:00/.test(d.last), "daily: early scheduled line skips");
      const m2 = net({ state: { ...base(), hb: { summaryAt: iso(Date.parse("2026-10-11T05:30:00Z")), uptimeSeenAt: iso(DAY - 24 * H) } }, tgSelf: 401 });
      d = await runCli(["daily"], { m: m2, env: { BREVO_API_KEY: "b", ALERT_UPTIME_URL: "https://luchit-uptime.test/" }, now: Date.parse("2026-10-19T06:30:00Z") });
      ok(d.code === 1 && m2.mails.some(x => x.subject.includes("טלגרם")) && d.out.includes("email path: on"), "daily: Telegram self-test failure -> email + red");
      ok(d.out.includes("alert meta:uptime day -> held") && d.out.includes("alert weekly:missing day -> held") && m2.tg.length === 1 && m2.tg[0].text.includes("⏳ הסיכום השבועי לא נשלח"), "daily: uptime stale and Monday checks, in the same run's morning message " + d.out);
      ok(m2.state().hb.tgFailAt && !m2.state().hb.tgOkAt, "daily: tgFailAt");
      d = await runCli(["mark-summary"], { m: m3 });
      ok(d.code === 0 && m3.state().hb.summaryAt === iso(DAY), "mark-summary");
      // the Sunday summary went out late: mark-summary closes Monday's alert, and the next morning message tells it
      const m5 = net({ state: { ...base(), items: { "weekly:missing": item(DAY - 2 * H) } } });
      d = await runCli(["mark-summary"], { m: m5 });
      ok(d.out.includes("missing-summary alert closed") && m5.state().items["weekly:missing"].out === "fixed" && m5.tg.length === 0 && morning(m5.state(), DAY + 20 * H).text.includes("✅ הסיכום השבועי לא נשלח · נפתר"), "mark-summary closes the missing-summary alert " + d.out);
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
  const HB = { daily: v => /^\d{4}-\d\d-\d\d$/.test(v), dailyAt: isoN, toldAt: isoN, summaryAt: isoN, tgOkAt: isoN, tgFailAt: isoN, uptimeSeenAt: isoN };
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
// the workflow files: name, text, has(event), and onMain(event) = the event is listed and has no branch filter, or its filter names main
function workflowsOf(root) {
  const dir = `${root}/.github/workflows`;
  return fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).map(f => {
    const src = fs.readFileSync(`${dir}/${f}`, "utf8"), name = ((/^name:[ \t]*(.+?)[ \t]*$/m.exec(src) || [])[1] || "").replace(/^["']|["']$/g, "");
    const on = (/^on:[ \t]*\n([\s\S]*?)^\S/m.exec(src) || [])[1] || "";
    const block = key => (new RegExp(`^  ${key}:[^\\n]*\\n((?:(?:    [^\\n]*)?\\n)*)`, "m").exec(on) || [])[1];
    const has = key => new RegExp(`^  ${key}:`, "m").test(on);
    const onMain = key => {
      if (!has(key)) return false;
      const b = block(key) || "", br = /branches:[ \t]*\[([^\]]*)\]/.exec(b) || /branches:[ \t]*\n((?:[ \t]+- .*\n)+)/.exec(b);
      return !br || /(^|[\s,"'\[-])main([\s,"'\]]|$)/m.test(br[1]);
    };
    return { f, src, name, has, onMain };
  });
}
const OWN_START = ["schedule", "push", "workflow_run"];   // starts by itself on a branch; a run of a pull request is never on main
function unwatched(root) {
  const watched = new Set(watchList(root));
  return workflowsOf(root).filter(w => w.name && w.name !== "Failure alert" && !watched.has(w.name)
    && (OWN_START.some(w.onMain) || (w.onMain("workflow_dispatch") && !BY_HAND.has(w.name)))).map(w => `${w.name} (${w.f})`);
}
// the other way round: a name on the list that is watched in words only. No workflow has it (GitHub says nothing about such a name), or the workflow
// starts by itself only where Failure alert does not look (a pull request, a push to another branch) and has no step that tells its own crash
// (Diff review and Release notes draft until 25.12.2026, SEO auto-publish until 27.12.2026)
function unheard(root) {
  const all = workflowsOf(root);
  return watchList(root).filter(n => {
    const w = all.find(x => x.name === n);
    if (!w) return true;
    const tells = w.src.split(/^ {6}- /m).some(step => /^ *if:.*failure\(\)/m.test(step) && step.includes(`alert.mjs wf "${n}"`));
    return [...OWN_START, "pull_request"].some(w.has) && !OWN_START.some(w.onMain) && !tells;
  });
}

if (process.argv[1] && process.argv[1].endsWith("alert.mjs")) process.exit(await cli(process.argv.slice(2)));
