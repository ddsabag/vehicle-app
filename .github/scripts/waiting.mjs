// Sunday block on top of the weekly brief (analytics/run.py): "מחכה לך" (the open items of the /live board and the router's items that need
// Dudu's hand), "אצל השרשורים" (the router's to-dos of the threads, open PRs, what the report-only bots found: findings.mjs), dead-man (workflows,
// what the bots write, stuck runs, data files, the router itself), this week's failures, FYI items and alert counts. Plain text (notify.py sends without parse_mode), at most 1,800 characters.
// Reads the router state (alert-state, through alert.mjs), the board (calendar.json on branch calendar), open PRs, workflow runs, the bots'
// output branches, the data files the app reads and luchit-uptime's /health. Every source is fetched in parallel with its own timeout; a
// failing source gives one line, the rest stays. The dead-man part runs every morning too, for the triage (deadmanNow, triage-prep.mjs).
//   node .github/scripts/waiting.mjs <out file>   writes the block to the file, never to stdout (the public job log gets no numbers)
//                                                 exit 0; 3 = written, but the state was not read while summary/silent are routed
//                                                 (run.py then does not mark the summary as sent, so nothing queued is skipped)
//   node .github/scripts/waiting.mjs --selftest   offline (mocked fetch, fixtures, fixed clock)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LEVELS, LABELS, label, routed, rings, ilTime, readState } from "./alert.mjs";
import { SETS } from "./datasets.mjs";
import { load as findingsList, tally } from "./findings.mjs";
import { lastFire } from "./slot-done.mjs";
import { botName } from "./tg-text.mjs";

const SELF = fileURLToPath(import.meta.url), WF_DIR = path.resolve(path.dirname(SELF), "../workflows");
const H = 36e5, D = 864e5;
export const T = { req: 10000, all: 40000 };   // per request; whole collect (run.py allows 120 s)
const CAP = { lines: 6, block: 1800, line: 300 };
const RAW = "https://raw.githubusercontent.com/ddsabag/vehicle-app/";
// the files the app reads, and when each counts as stale (from its writer on main, checked on Sunday at 08:xx Jerusalem time)
export const FILES = [
  // models/market/modelstats.yml run monthly (5th, 5th, 6th) and every run writes today's date: 31 days + a week to fix a failed month
  { url: "https://luchit.app/models.json", name: "models.json", f: "updated", days: 40 },
  { url: "https://luchit.app/market.json", name: "market.json", f: "updated", days: 40 },
  { url: "https://luchit.app/modelstats.json", name: "modelstats.json", f: "updated", days: 40 },
  // fuel.yml runs daily but fuel.mjs writes only on a change, and always on a new month: 31 days + 3 days before the run itself goes red
  // (no price for the month on the 3rd) + a day of deploy lag
  { url: "https://luchit.app/fuel.json", name: "fuel.json", f: "checked", days: 35 },
  // data-status.yml: daily 05:40 UTC, force-pushed every run with an ISO time: 2 x 24 h + 6 h, the workflow rule (one dropped run passes)
  { url: RAW + "data-status/status.json", name: "status.json (מצב המאגרים)", f: "checked", hours: 54 },
  // catalog.yml: daily 09:20 UTC, force-pushed every run with the UTC date; on Sunday morning the newest is Saturday's,
  // so more than 2 days back = two dropped runs
  { url: RAW + "catalog-data/meta.json", name: "meta.json (הקטלוג)", f: "u", days: 2 },
];
// what each bot leaves behind: the branch it writes and how many hours old its last commit may be. A bot that runs green and writes nothing
// looks healthy to every other check (ops review 22.12.2026). A daily bot has two days and 6 hours (one missed day passes; the visual review
// three days, it waits for a guardian), a weekly one nine days, a monthly one 34. The vanished-cars detector (Sunday and Wednesday) six days:
// its state is in a cache GitHub drops after 7 days without a run (data 22.12.2026). The diff review runs with a pull request, and the longest
// time without one that touches the app or a Worker was 14 days (autumn 2026): 21. `f`: a branch that other runs write too, so the bot's own
// date is the `at` of its file: the look at a pull request's screens must not hide a night that did not come. Not here: a bot that commits only
// when something changed (Copy audit), the files in FILES, and the back-on-road detector, whose history is in the private repository (zombie.yml)
export const OUT = [
  { b: "data-truth", wf: "Data truth", h: 54 }, { b: "seo-data", wf: "SEO data snapshot", h: 54 }, { b: "own-data", wf: "Ownership data mirror", h: 54 },
  { b: "app-guard-out", wf: "App guardian (real app)", h: 54 }, { b: "triage-out", wf: "Alert daily", h: 54 }, { b: "web-watch", wf: "Web watch", h: 54 },
  { b: "feedback-data", wf: "Reviews monitor", h: 54 }, { b: "visual-review-out", f: "ui/report.json", wf: "Visual review", h: 72, part: "מסכי האתר" },
  { b: "visual-review-out", f: "app/report.json", wf: "Visual review", h: 72, part: "מסכי האפליקציה" }, { b: "diff-review-out", wf: "Diff review", h: 21 * 24 },
  { b: "explore-out", wf: "Exploratory walk", h: 216 }, { b: "settlements-watch", wf: "Settlements", h: 216 }, { b: "seo-track", wf: "SEO daily digest", h: 216 },
  { b: "seo-weekly", wf: "SEO data snapshot", h: 216, part: "הטיוטה השבועית" }, { b: "camp-data", wf: "Campaign data snapshot", h: 216 },
  { b: "weekly-review", wf: "Weekly analytics report", h: 216, part: "סקירת החריגות" }, { b: "competitor-check", wf: "Competitor check", h: 34 * 24 },
  { b: "vanished-data", wf: "Vanished cars", h: 144 },
  { b: "findings", wf: "Alert daily", h: 96, part: "רשימת הממצאים" },   // written whenever a report is newer, and the look at the screens is nightly
];
const outId = o => (o.f ? o.b + "/" + o.f.split("/")[0] : o.b);
const STUCK_H = 12;   // a run that waits or runs this long is stuck: GitHub ends a job after 6 hours, and the longest queue here is under an hour
const LOST_H = 8 * 24;   // and an older one is lost: GitHub refuses to cancel it (409 to cancel and to force-cancel, 22.12.2026) and closes it by itself after 35 days, so it is told on one Sunday and not on five
const OFF_HE = { disabled_inactivity: "כבה אחרי 60 יום בלי פעילות במאגר", disabled_manually: "כובה ידנית", disabled_fork: "כבוי בפורק" };
const dm = t => ilTime(new Date(t)).slice(0, 5);                      // DD.MM, Jerusalem
const day = t => Math.floor(t / D);                                  // UTC day number (the files' dates are UTC dates)
const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const plural = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

// ---- dead-man rules (pure) ----
// Did a scheduled workflow run when it had to? For each of its cron lines, the last firing time that is more than a day old: GitHub starts
// these runs up to 20 hours late and the backup clock (luchit-uptime) starts a missing one within two, so a slot nobody filled within a day is
// lost. Any run since then counts, GitHub's or one started by hand (the clock's). Returns the newest lost slot and the last run (0 = none), or
// null. A slot from before the workflow existed (born) does not count; a line with no slot in 40 days is skipped.
export function wfLate(times, crons, now, born = 0) {
  const last = Math.max(0, ...times.map(x => Date.parse(x)).filter(Number.isFinite));
  const lost = crons.map(c => lastFire(c, now - D)).filter(t => t && t > born && last < t);
  return lost.length ? { slot: Math.max(...lost), last } : null;
}
// one data file: null when fresh, else the 🪦 line
export function fileStale(F, j, now) {
  const v = j && typeof j === "object" ? j[F.f] : null, t = typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) return `${F.name}: אין תאריך עדכון`;
  const old = F.hours ? now - t > F.hours * H : day(now) - day(t) > F.days;
  return old ? `${F.name} לא עודכן מאז ${F.hours ? ilTime(new Date(t)) : dm(t)}` : null;
}

// ---- sources (network; every request has its own timeout and the whole collect has a deadline) ----
const repo = env => env.GITHUB_REPOSITORY || "ddsabag/vehicle-app";
async function getJSON(url, dl, token) {
  const sig = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(T.req), dl]) : AbortSignal.timeout(T.req);
  const r = await fetch(url, { signal: sig, headers: { "user-agent": "luchit-waiting", accept: token === undefined ? "application/json" : "application/vnd.github+json",
    ...(token ? { authorization: "Bearer " + token } : {}) } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return await r.json();
}
// workflow files on disk: [{file, name, crons}] (dynamic, so renamed or merged workflows need no edit here). A commented cron line is off
export function wfFiles(dir = WF_DIR) {
  return fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).sort().map(file => {
    const s = fs.readFileSync(path.join(dir, file), "utf8");
    return { file, name: ((/^name:\s*(.+?)\s*$/m.exec(s) || [])[1] || file).replace(/^["']|["']$/g, ""), crons: [...s.matchAll(/^\s*- cron:\s*["']([^"']+)["']/gm)].map(m => m[1]) };
  });
}
async function workflows(env, now, dl, list, late) {
  const api = `https://api.github.com/repos/${repo(env)}/actions/workflows`, tok = env.GITHUB_TOKEN || "";
  const all = [];   // every page: GitHub keeps deleted files in this list too (97 on 24.12.2026), and past the first 100 a bot that GitHub switched off looked healthy
  for (let p = 1; p <= 10; p++) { const l = (await getJSON(`${api}?per_page=100&page=${p}`, dl, tok)).workflows || []; all.push(...l); if (l.length < 100) break; }
  const byPath = new Map(all.map(w => [w.path, w]));
  const off = [], lateL = [];
  let unchecked = 0;
  await Promise.all(list.map(async w => {
    const a = byPath.get(".github/workflows/" + w.file), name = a?.name || w.name;
    if (a && a.state !== "active") { off.push({ name, file: w.file, state: a.state }); return; }   // GitHub lists deleted files too: only files on disk count
    if (!w.crons.length) return;
    // the last run GitHub started; only when it is late by that one, the last run started by hand (the backup clock's)
    const last = async ev => {
      const r = await Promise.race([getJSON(`${api}/${encodeURIComponent(w.file)}/runs?branch=main&event=${ev}&per_page=1`, dl, tok), late]);
      if (!r) throw new Error("deadline");
      return (r.workflow_runs || []).map(x => x.created_at);
    };
    try {
      const born = Date.parse(a?.created_at) || 0, t = await last("schedule");
      const l = wfLate(t, w.crons, now, born) && wfLate([...t, ...await last("workflow_dispatch")], w.crons, now, born);
      if (l) lateL.push({ name, file: w.file, t: l.last });
    } catch { unchecked++; }
  }));
  return { off: off.sort((x, y) => x.name.localeCompare(y.name)), late: lateL.sort((x, y) => x.t - y.t), unchecked };
}
// runs that wait in a queue or run for more than STUCK_H hours, oldest first (22.12.2026: five of 7.12 were "queued" for 15 days and no bot saw it), up to LOST_H
async function stuckRuns(api, now, dl, tok) {
  const lists = await Promise.all(["queued", "pending", "waiting", "in_progress"].map(s => getJSON(`${api}/actions/runs?status=${s}&per_page=100`, dl, tok)));
  return lists.flatMap(r => r.workflow_runs || []).map(r => ({ id: r.id, name: r.name || "", t: Date.parse(r.run_started_at || r.created_at) }))
    .filter(r => now - r.t > STUCK_H * H && now - r.t < LOST_H * H).sort((x, y) => x.t - y.t);
}
// every source in parallel; a failed or late source is null (files and output branches: each its own). Never throws.
export async function collect(env = process.env, now = Date.now(), wfs = null) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), T.all), dl = ac.signal;
  const late = new Promise(r => dl.addEventListener("abort", () => r(null), { once: true }));
  const one = p => Promise.race([Promise.resolve().then(p).then(v => v ?? null, () => null), late]);
  const tok = env.GITHUB_TOKEN || "", api = `https://api.github.com/repos/${repo(env)}`, up = String(env.ALERT_UPTIME_URL || "").replace(/\/+$/, "");
  try {
    const [state, pulls, wf, files, outs, stuck, board, finds, health] = await Promise.all([
      one(() => readState(dl)),
      one(() => getJSON(api + "/pulls?state=open&per_page=50", dl, tok)),
      Promise.resolve().then(() => workflows(env, now, dl, wfs || wfFiles(), late)).catch(() => null),   // bounded by dl inside, keeps partial results
      Promise.all(FILES.map(F => one(() => getJSON(F.url + "?w=" + now, dl)).then(j => ({ F, j })))),
      Promise.all(OUT.map(o => one(async () => Date.parse(o.f ? (await getJSON(`${RAW}${o.b}/${o.f}?w=${now}`, dl)).at : (await getJSON(`${api}/branches/${o.b}`, dl, tok)).commit.commit.committer.date) || null).then(t => ({ o, t })))),
      one(() => stuckRuns(api, now, dl, tok)),
      one(() => getJSON(RAW + "calendar/calendar.json?w=" + now, dl)),
      one(async () => tally((await findingsList({ ...env, GITHUB_REPOSITORY: repo(env) })).list, new Date(now).toISOString())),
      up ? one(() => getJSON(up + "/health", dl)) : undefined,
    ]);
    return { state, pulls: Array.isArray(pulls) ? pulls : null, wf, files, outs, stuck, board: board && Array.isArray(board.open) ? board : null, finds, health };
  } finally { clearTimeout(timer); ac.abort(); }
}

// ---- layout (pure) ----
const heOf = k => {   // ministry ids are dataset keys: render their titles
  const s = k.split(":");
  const ids = s[0] === "ministry" && s[1] ? s[1].split("+").map(x => SETS.find(z => z.key === x)?.title) : [];
  return ids.length && ids.every(Boolean) ? LABELS.ministry.he.replace("{ids}", ids.join(", ")) : label(k).he;
};
// a waiting item that later events already settled (25.10: "1.36 and 1.37 went to Alpha, promoting is yours" stayed listed after both reached Production):
// an Alpha upload is settled by any later step towards Production (sent, live, 100%) or by a newer Alpha upload
const SETTLED_BY = { "ship:done:": ["prod:sent:", "prod:live:", "prod:full:", "ship:done:"] };
export function settled(k, it, items) {
  const pre = Object.keys(SETTLED_BY).find(p => k.startsWith(p)), t = Date.parse(it?.last);
  return !!pre && Object.entries(items).some(([k2, x]) => k2 !== k && SETTLED_BY[pre].some(p => k2.startsWith(p)) && Date.parse(x?.last) > t);
}
// state items of one section in [from, now], grouped by Hebrew label: count (log occurrences, else n), newest date, up to 2 links
function groups(s, sect, from) {
  const g = new Map();
  for (const [k, it] of Object.entries(s.items || {})) {
    const last = Date.parse(it?.last);
    if (label(k).sect !== sect || !(last >= from) || (sect === "wait" && it.open === false)) continue;   // a resolved decision is done
    if (sect === "wait" && settled(k, it, s.items)) continue;
    const he = heOf(k), x = g.get(he) || { he, keys: new Set(), last: 0, n: 0, its: [] };
    x.keys.add(k); x.last = Math.max(x.last, last); x.n += it.n || 1; x.its.push(it);
    g.set(he, x);
  }
  const log = Array.isArray(s.log) ? s.log : [];
  return [...g.values()].map(x => {
    const c = log.filter(e => x.keys.has(e.k) && e.a !== "ring" && e.a !== "fixed" && Date.parse(e.t) >= from).length;   // occurrences, not the outcome
    const u = [...new Set(x.its.sort((a, b) => Date.parse(b.last) - Date.parse(a.last)).flatMap(it => (Array.isArray(it.u) ? it.u : [])))].slice(0, 2);
    return { he: x.he, keys: x.keys, n: c || x.n, last: x.last, u, done: x.its.every(it => it.out === "fixed" || it.out === "self") };
  });
}
const withLinks = (t, u) => u.reduce((s, l) => (s.length + 3 + l.length <= CAP.line ? s + " · " + l : s), t);
const itemLine = x => withLinks(`• ${x.he}${x.n > 1 ? ` ×${x.n} · אחרון ${dm(x.last)}` : ` · ${dm(x.last)}`}`, x.u);
// 🔔: actual vs would-be messages from the log (td = what the site did, a = the router's action or, in shadow, its would-action)
const KIND = { loud: "loud", remind: "loud", ring: "loud", night: "night", "remind-night": "night", quiet: "silent", fixed: "silent", deduped: "none", queued: "none", logged: "none" };
const kind = (a, td) => KIND[a] || (td === "loud" || td === "silent" ? td : "none");   // legacy/failed: today's send ran
function bell(s, from, shadow) {
  const rung = new Set();   // the morning ring is one message with a row for each item, all with one time: counted once
  const log = (Array.isArray(s.log) ? s.log : []).filter(e => Date.parse(e.t) >= from && !(e.a === "ring" && (rung.has(e.t) || !rung.add(e.t))));
  const act = log.map(e => (e.sh ? kind("legacy", e.td) : kind(e.a, e.td))), would = log.map(e => kind(e.a, e.td));
  const c = (a, k) => a.filter(x => (k ? x === k : x !== "none")).length;
  if (shadow) return `🔔 השבוע בפועל: ${plural(c(act), "הודעה אחת", "הודעות")} (${c(act, "loud")} מצלצלות). ` +
    `עם הנתב: ${plural(c(would), "הודעה אחת", "הודעות")} (${c(would, "loud")} מצלצלות, ${c(would, "night")} בלילה).`;
  const q = c(act, "silent");
  return `🔔 התראות השבוע: ${plural(c(act, "loud"), "1 צלצלה", "צלצלו")} · ${plural(c(act, "night"), "1 נשלחה בשקט בלילה", "נשלחו בשקט בלילה")}` +
    (q ? ` · ${plural(q, "1 נשלחה בשקט", "נשלחו בשקט")}` : "") + ` · ${plural(c(act, "none"), "1 נרשמה בלי הודעה", "נרשמו בלי הודעה")}`;
}
// the open-PR line; a magazine/<slug> PR is left out only while the block lists its mag:fail:<slug> item
function prLine(pulls, env, mag) {
  const prs = pulls.filter(p => { const r = String(p?.head?.ref || ""); return !(r.startsWith("magazine/") && mag.has(r.slice(9))); });
  const dep = prs.filter(p => p?.user?.login === "dependabot[bot]"), other = prs.length - dep.length;
  if (!prs.length) return null;
  const old = Math.min(...dep.map(p => Date.parse(p.created_at)).filter(Number.isFinite));
  const parts = [...(dep.length ? [`${dep.length} של Dependabot${Number.isFinite(old) ? ` (הוותיקה מ-${dm(old)})` : ""}`] : []),
    ...(other ? [dep.length ? `${other} ${other === 1 ? "אחרת" : "אחרות"}` : String(other)] : [])];
  return `• בקשות מיזוג פתוחות: ${parts.join(", ")} · https://github.com/${repo(env)}/pulls`;
}
// what the report-only bots found and the product thread answers once a week (findings.mjs); null when the list is empty
const aged = n => plural(n, "אחד מהם יותר משבועיים", "מהם יותר משבועיים");
function findsLine(f) {
  if (!f || !(f.open || f.fix)) return null;
  const parts = [...(f.open ? [`${plural(f.open, "אחד מחכה", "מחכים")} לתשובה${f.old ? ` (${aged(f.old)})` : ""}`] : []), ...(f.fix ? [`${f.fix} בתיקון${f.late ? ` (${plural(f.late, "אחד עוד נראה", "עוד נראים")} אחרי חודש)` : ""}`] : [])];
  return "• ממצאים מהדוחות של הבוטים: " + parts.join(", ");
}
// dead-man findings (out: {id, he}, the id for the triage) and the sources that could not be read (bad)
function deadman(src, now) {
  const out = [], bad = [], s = src.state, wf = src.wf, hb = (s && s.hb) || {}, add = (id, he) => out.push({ id, he });
  if (!wf) bad.push("בדיקת התהליכים: לא מחובר");
  else {
    for (const w of wf.late) add("late:" + w.file, `הבוט "${botName(w.name)}" לא רץ כמתוכנן (${w.t ? "ריצה אחרונה " + ilTime(new Date(w.t)) : "עוד לא רץ אף פעם"})`);
    for (const w of wf.off) add("off:" + w.file, `הבוט "${botName(w.name)}" מושבת (${OFF_HE[w.state] || w.state})`);
    if (wf.unchecked) bad.push(`בדיקת התהליכים: ${plural(wf.unchecked, "תהליך אחד לא נבדק", "תהליכים לא נבדקו")}`);
  }
  // a bot that did run and left nothing behind (one that did not run, or is off, has its own line above)
  const told = new Set(wf ? [...wf.late, ...wf.off].map(w => w.name) : []), ol = src.outs || [], dark = ol.filter(x => !x.t).map(x => outId(x.o));
  for (const { o, t } of ol) if (t && now - t > o.h * H && !told.has(o.wf)) add("out:" + outId(o), `הבוט "${botName(o.wf)}"${o.part ? ` (${o.part})` : ""} לא כתב תוצאה מאז ${ilTime(new Date(t))}`);
  if (dark.length) bad.push(dark.length === ol.length ? "התוצאות של הבוטים: לא נקראו" : `תוצאות של בוטים לא נקראו: ${dark.join(", ")}`);
  if (src.stuck === null) bad.push("הרצות תקועות: לא נבדק");
  else if (src.stuck?.length) {
    const names = [...new Set(src.stuck.map(r => botName(r.name)))], since = dm(src.stuck[0].t);
    add("stuck", (src.stuck.length === 1 ? `הרצה אחת תקועה מאז ${since}: ` : `${src.stuck.length} הרצות תקועות, הוותיקה מ-${since}: `) + names.slice(0, 5).join(", ") + (names.length > 5 ? ` ועוד ${names.length - 5}` : ""));
  }
  // points nobody answered for two weeks: for the morning triage (on Sunday they are a line of "אצל השרשורים")
  if (src.finds === null) bad.push("רשימת הממצאים של הבוטים: לא נקראה");
  else if (src.finds?.old) add("findings", `${plural(src.finds.old, "ממצא אחד מהדוחות של הבוטים מחכה", "ממצאים מהדוחות של הבוטים מחכים")} לתשובה של שרשור המוצר יותר משבועיים`);
  const fl = src.files || [], unread = fl.filter(x => !x.j).map(x => x.F.name);
  if (unread.length) bad.push(unread.length === fl.length ? "קובצי הנתונים של האפליקציה: לא נקראו" : `קובצי נתונים לא נקראו: ${unread.join(", ")}`);
  for (const { F, j } of fl) { const l = j && fileStale(F, j, now); if (l) add("file:" + F.name.split(" ")[0], l); }
  if (s) {   // the router itself
    const da = Date.parse(hb.dailyAt), ok = Date.parse(hb.tgOkAt), bad = Date.parse(hb.tgFailAt);
    if (!Number.isFinite(da)) add("router", "מערך ההתראות היומי עוד לא רץ");
    else if (now - da > 30 * H) add("router", `מערך ההתראות היומי לא רץ (אחרון: ${ilTime(new Date(da))})`);
    if (Number.isFinite(bad) && !(ok >= bad)) add("telegram", `בדיקת הטלגרם היומית נכשלה (${dm(bad)})`);
  }
  if (src.health === null) bad.push("בדיקת הזמינות לא עונה");
  else if (src.health) {
    const h = src.health, tick = Date.parse(h.tick), arm = h.armed || {};
    if (!(now - tick <= 30 * 6e4)) add("uptime", `בדיקת הזמינות לא רצה מאז ${Number.isFinite(tick) ? ilTime(new Date(tick)) : "?"}`);
    const un = [["home", "דף הבית"], ["api", "/api"]].filter(([k]) => arm[k] !== true).map(([, he]) => he);
    if (un.length) add("uptime:armed", `בדיקת הזמינות לא חמושה: ${un.join(", ")}`);
    if (h.email === false) add("uptime:mail", "לבדיקת הזמינות אין גיבוי מייל");
    if (h.tg === false) add("uptime:telegram", "בדיקת הזמינות לא מצליחה לשלוח לטלגרם");
  }
  return { out, bad };
}
// the same findings on any day, for the morning triage
export async function deadmanNow(env = process.env, now = Date.now()) { return deadman(await collect(env, now), now); }
// the /live board's items that wait for Dudu (every thread writes its own asks there, constitution 3א): the open ones, and the dated ones of
// the coming week
export function boardLines(c, now) {
  const today = new Date(now).toISOString().slice(0, 10), week = new Date(now + 7 * D).toISOString().slice(0, 10), txt = o => String(o.what).replace(/\s+/g, " ").trim().slice(0, 200);
  const ok = o => o && o.me && typeof o.what === "string" && o.what.trim();
  return [...(c.open || []).filter(ok).map(o => `• ${txt(o)}${Number.isFinite(Date.parse(o.since)) ? " · מאז " + dm(Date.parse(o.since)) : ""}`),
    ...(Array.isArray(c.items) ? c.items : []).filter(o => ok(o) && o.d >= today && o.d <= week).map(o => `• ${txt(o)} · ל-${dm(Date.parse(o.d + "T12:00:00Z"))}`)];
}
// a section: "(N)" counts findings only; a source that failed is its own line under the section's emoji (spec 9.3)
const sect = (e, h, l, bad, cap, none) => [...(l.length ? [`${e} ${h} (${l.length})`, ...l.slice(0, cap), ...(l.length > cap ? [`ועוד ${l.length - cap}`] : [])]
  : none && !bad.length ? [`${e} ${h}: ${none}`] : []), ...bad.map(b => `${e} ${b}`)].join("\n") || null;
// the whole block; complete = false when the state was not read while summary/silent are routed (run.py then does not mark the summary)
export function build(src, now, env = process.env) {
  const s = src.state, hb = (s && s.hb) || {}, on = LEVELS.filter(l => routed(l, env)), shadow = on.length < LEVELS.length;
  const sa = Date.parse(hb.summaryAt);   // failures and FYI since the last summary (7 to 14 days), so a late or missed Sunday skips nothing
  const from = Number.isFinite(sa) ? Math.max(now - 14 * D, Math.min(now - 7 * D, sa)) : now - 7 * D;
  const head = [`🧾 לוחית · סיכום שבועי ${dm(from)}–${dm(now - D)}`];
  if (shadow) head.push(on.length ? `(הנתב פעיל רק עבור: ${on.join(", ")}. השאר נשלח כרגיל)` : "(הנתב במצב ניסיון: ההודעות עדיין נשלחות כרגיל, והשורה האחרונה מראה מה היה משתנה איתו)");
  // his: what rings for him (alert.mjs `rings`); the other to-dos and the open PRs are the threads' (22.12.2026: they stood under "מחכה לך")
  const wg = s ? groups(s, "wait", now - 14 * D).sort((a, b) => b.last - a.last) : [], his = g => [...g.keys].some(rings);
  const wait = [...(src.board ? boardLines(src.board, now) : []), ...wg.filter(his).map(itemLine)], team = wg.filter(g => !his(g)).map(itemLine);
  const mag = new Set(wg.flatMap(g => [...g.keys]).filter(k => k.startsWith("mag:fail:")).map(k => k.slice(9)));
  const pr = src.pulls && prLine(src.pulls, env, mag);
  if (pr) team.push(pr);
  const fl = findsLine(src.finds);
  if (fl) team.push(fl);
  const wbad = [...(s ? [] : ["רשימת ההתראות: לא מחובר"]), ...(src.board ? [] : ["הלוח «מחכה לך»: לא נקרא"])], tbad = src.pulls ? [] : ["בקשות מיזוג פתוחות: לא מחובר"];
  const fail = s ? groups(s, "fail", from).sort((a, b) => b.n - a.n || b.last - a.last).map(x => itemLine(x.done ? { ...x, he: x.he + " · ✅ טופל" } : x)) : [];   // closed with an outcome
  const fyi = s ? groups(s, "fyi", from).sort((a, b) => b.last - a.last).map(itemLine) : [];
  const dead = deadman(src, now), lost = dead.out.filter(x => x.id !== "findings").map(x => "• " + x.he);
  const tail = s ? bell(s, from, shadow) : "🔔 התראות השבוע: לא מחובר";
  let text = "";
  for (let cap = CAP.lines; cap >= 1; cap--) {   // 6 lines a section, fewer when the block would pass 1,800 characters
    text = [head.join("\n"), sect("⏳", "מחכה לך", wait, wbad, cap, "אין כלום השבוע ✓"), sect("🛠", "אצל השרשורים", team, tbad, cap), sect("🪦", "לא רץ או התיישן", lost, dead.bad, cap),
      sect("🔧", "תקלות השבוע", fail, [], cap), sect("ℹ️", "לידיעה", fyi, [], cap), tail].filter(Boolean).join("\n\n");
    if (text.length <= CAP.block) break;
  }
  if (text.length > CAP.block) text = text.slice(0, CAP.block - 2).replace(/\n[^\n]*$/, "") + "\n…";
  return { text, complete: !!s || !(routed("summary", env) || routed("silent", env)) };
}

export async function main(file, env = process.env, now = Date.now()) {
  const { text, complete } = build(await collect(env, now), now, env);
  fs.writeFileSync(file, text + "\n");
  return complete ? 0 : 3;
}

// ---- selftest (offline: mocked fetch, fixtures, fixed clock) ----
async function selftest() {
  const os = await import("node:os");
  let n = 0, bad = 0;
  const ok = (c, m) => { n++; if (!c) { bad++; process.stderr.write("FAIL " + m + "\n"); } };
  const NOW = Date.parse("2026-10-18T05:25:00Z"), iso = t => new Date(t).toISOString(), ago = h => iso(NOW - h * H);   // Sunday 08:25 IDT
  const ENV = { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "ddsabag/vehicle-app", ALERT_ROUTE: "" };
  const it = (lastH, o = {}) => ({ lv: "day", src: "x", u: [], first: ago(lastH + 1), last: ago(lastH), n: 1, sent: null, pend: null, open: true, ...o });
  const lg = (k, h, a, td = "loud", sh = 1) => ({ t: ago(h), k, lv: "day", a, td, sh });
  const CMP = "https://github.com/ddsabag/vehicle-app/compare/main...seo-auto", RULES = "https://github.com/ddsabag/vehicle-app/blob/catalog-data/rules-report.md";
  const STATE = { v: 1, hb: { daily: "2026-10-17", dailyAt: ago(21), tgOkAt: ago(21), summaryAt: iso(Date.parse("2026-10-11T05:30:00Z")) },
    items: {
      "seo-auto:blocked:a1b2c3d": it(87, { lv: "summary", u: [CMP] }),
      "mag:fail:2026-10": it(12 * 24, { u: [] }),
      "catalog:0a1b2c3d4e5f": it(30, { lv: "summary", n: 1, u: [RULES] }), "catalog:1a1b2c3d4e5f": it(70, { lv: "summary", n: 3, u: [RULES] }),
      "expiry:domain": it(50, { open: false }),                      // resolved: not waiting any more
      "review:aaaaaaaaaaaa": it(15 * 24),                            // older than 14 days
      "wf:Reviews monitor": it(48, { n: 1 }), "ministry:recalls": it(72, { lv: "summary", n: 2 }), "wf:Fuel price": it(9 * 24),   // before the window
      "guard:warn:0badf00d": it(80, { lv: "summary" }), "mention:abcdefabcdef": it(5, { lv: "summary", n: 2, u: ["https://example.co.il/a", "https://news.example/b", "https://third.example/c"] }),
      "seo:daily": it(2, { lv: "silent", n: 7 }), "nope:x": it(3),
    },
    log: [lg("wf:Reviews monitor", 48, "loud"), lg("wf:Reviews monitor", 100, "loud"), lg("wf:Reviews monitor", 140, "deduped"), lg("wf:Reviews monitor", 200, "loud"),
      lg("ministry:recalls", 72, "queued"), lg("ministry:recalls", 96, "queued"), lg("seo:daily", 2, "logged", "silent"), lg("seo:daily", 26, "logged", "silent"),
      lg("mag:fail:2026-10", 12 * 24, "night"), lg("vitals:crash", 30, "night"), lg("nope:x", 3, "legacy", "none")] };
  const PULLS = [{ user: { login: "dependabot[bot]" }, head: { ref: "dependabot/x" }, created_at: "2026-10-13T09:00:00Z" },
    { user: { login: "dependabot[bot]" }, head: { ref: "dependabot/y" }, created_at: "2026-10-15T09:00:00Z" },
    { user: { login: "ddsabag" }, head: { ref: "feature" }, created_at: "2026-10-16T09:00:00Z" }, { user: { login: "github-actions[bot]" }, head: { ref: "magazine/2026-10" }, created_at: "2026-10-06T09:00:00Z" }];
  const fresh = { "models.json": { updated: "2026-10-05" }, "market.json": { updated: "2026-10-05" }, "modelstats.json": { updated: "2026-10-06" },
    "fuel.json": { checked: "2026-10-05" }, "status.json": { checked: ago(23.5) }, "meta.json": { u: "2026-10-17" } };
  const daily = k => Array.from({ length: 6 }, (_, i) => iso(NOW - (k + i) * D - 4 * 6e4));   // 05:21 UTC daily, newest k days ago
  const WFS = [{ file: "fuel.yml", name: "Fuel price", crons: ["17 5 * * *"] }, { file: "models.yml", name: "Model names", crons: ["10 7 5 * *"] },
    { file: "android.yml", name: "Android build", crons: [] }, { file: "zombie.yml", name: "Back-on-road detector", crons: ["7 7 3 * *"] }];
  // the /live board: one thing waits now, one has a day in the coming week, one is further away, one is a thread's own
  const BOARD = { open: [{ id: "wait-x", what: "להחליט אם לשחרר את התיקון", me: 1, since: "2026-10-16T09:00:00Z" }, { id: "own", what: "עבודה של שרשור", me: 0 }],
    items: [{ id: "a", d: "2026-10-20", what: "לחדש את המפתח", me: 1 }, { id: "b", d: "2026-11-20", what: "רחוק", me: 1 }, { id: "c", d: "2026-10-19", what: "בדיקה של בוט", me: 0 }] };
  // the findings list: one new point, one that waits for three weeks, one to be fixed, one that is so on purpose
  const FIND = (id, first, st = "open", x = {}) => ({ id, st, src: ["walk"], sev: "low", where: "w", what: "w", pic: "", first, last: "2026-10-12", n: 1, keys: ["w:" + id], ...x });
  const FINDS = { v: 1, next: 5, read: { walk: "2026-10-12" }, folds: [], items: [FIND("f1", "2026-10-12"), FIND("f2", "2026-09-28"), FIND("f3", "2026-09-21", "fix", { why: "x", on: "2026-10-12" }), FIND("f4", "2026-09-21", "meant", { why: "x", on: "2026-10-12" })] };
  let calls = [];
  // mocked network: o[source] = "500" | "hang" | value
  const net = (o = {}) => async (u, init = {}) => {
    const res = (v, status = 200) => new Response(JSON.stringify(v), { status });
    const pick = (k, v) => (o[k] === "hang" ? new Promise((_, no) => init.signal?.addEventListener("abort", () => no(new Error("aborted")))) : o[k] === "500" ? res({}, 500) : res(o[k] ?? v));
    if (u.includes("/contents/findings.json")) return o.finds === undefined ? res({}, 404) : pick("finds", null);   // 404: no list yet
    if (u.includes("/contents/state.json")) return o.state === "404" ? res({}, 404) : pick("state", null);
    if (u.includes("/pulls?")) return pick("pulls", PULLS);
    if (o.pages && /\/actions\/workflows\?/.test(u)) return res({ workflows: o.pages[Number(new URL(u).searchParams.get("page")) - 1] || [] });
    if (/\/actions\/workflows\?/.test(u)) return pick("list", { workflows: [{ path: ".github/workflows/fuel.yml", name: "Fuel price", state: "active" },
      { path: ".github/workflows/models.yml", name: "Model names", state: "active" }, { path: ".github/workflows/android.yml", name: "Android build", state: "disabled_manually" },
      { path: ".github/workflows/zombie.yml", name: "Back-on-road detector", state: "disabled_inactivity" }, { path: ".github/workflows/gone.yml", name: "Gone", state: "disabled_manually" }] });
    const m = /\/actions\/workflows\/([^/]+)\/runs/.exec(u);
    if (m) {
      const hand = u.includes("event=workflow_dispatch");
      calls.push(m[1] + (hand ? " hand" : ""));
      return hand ? pick("hand:" + m[1], { workflow_runs: [] }) : pick("runs:" + m[1], { workflow_runs: [{ created_at: m[1] === "fuel.yml" ? daily(1)[0] : iso(NOW - 13 * D + 3 * H) }] });
    }
    const of = OUT.find(o => o.f && u.includes(`/${o.b}/${o.f}?`));
    if (of) return pick("file:" + of.f, { at: ago(20) });
    const br = /\/branches\/([\w-]+)$/.exec(u), st = /\/actions\/runs\?status=(\w+)/.exec(u);
    if (br) return pick("branch:" + br[1], branchAt(20));
    if (st) return pick("status:" + st[1], { workflow_runs: [{ id: 1, name: "Social publish", created_at: ago(1) }] });
    if (u.includes("/calendar/calendar.json")) return pick("board", BOARD);
    if (u.includes("/health")) return pick("health", { v: "uptime-1", tick: ago(0.1), armed: { home: true, api: true }, tg: true, email: true });
    const f = Object.keys(fresh).find(k => u.includes("/" + k + "?"));
    if (f) return pick(f, fresh[f]);
    return res({}, 404);
  };
  const stateRes = s => ({ sha: "s", content: Buffer.from(JSON.stringify(s)).toString("base64") });
  const branchAt = h => ({ commit: { commit: { committer: { date: ago(h) } } } });
  const keep = { fetch: globalThis.fetch, env: { ...process.env }, T: { ...T }, write: process.stdout.write };
  const stdout = [];
  const setEnv = e => { for (const k of ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "ALERT_ROUTE", "ALERT_UPTIME_URL"]) delete process.env[k]; Object.assign(process.env, e); };
  const run = async (o = {}, env = ENV) => {   // collect + build against the mock (readState goes through alert.mjs, which reads process.env)
    globalThis.fetch = net({ state: stateRes(STATE), ...o }); setEnv(env); calls = [];
    const src = await collect(env, NOW, WFS);
    return { src, ...build(src, NOW, env) };
  };
  process.stdout.write = (s, ...a) => { stdout.push(String(s)); return true; };
  T.req = 150; T.all = 600;
  try {
    // dead-man rules
    const T5 = "17 5 * * *", at = x => Date.parse(x);   // fuel: 05:17 UTC every day; NOW is Sunday 18.10 05:25
    ok(wfLate(daily(1), [T5], NOW) === null, "daily: ran yesterday, and today's slot is not a day old yet");
    ok(wfLate(daily(2), [T5], NOW)?.slot === at("2026-10-17T05:17:00Z") && wfLate(daily(2), [T5], NOW).last === at(daily(2)[0]), "daily: yesterday's slot was not filled within a day");
    ok(wfLate(daily(2), [T5], NOW - 10 * 6e4) === null, "daily: the slot is not a day old yet, GitHub may still start it");
    ok(wfLate(["2026-10-17T23:59:00Z"], [T5], NOW) === null, "a run many hours late still fills the slot");
    const W = "20 6 * * 0";
    ok(wfLate(["2026-10-11T07:00:00Z"], [W], NOW) === null && wfLate(["2026-10-11T07:00:00Z"], [W], at("2026-10-19T06:19:00Z")) === null, "weekly: this week's slot not reached, or reached less than a day ago");
    ok(wfLate(["2026-10-11T07:00:00Z"], [W], at("2026-10-19T06:21:00Z"))?.slot === at("2026-10-18T06:20:00Z"), "weekly: a lost Sunday is told on Monday, not two weeks later");
    const M = "7 7 3 * *";
    ok(wfLate(["2026-10-03T09:00:00Z"], [M], NOW) === null && wfLate(["2026-10-03T09:00:00Z"], [M], at("2026-11-03T08:00:00Z")) === null, "monthly: judged by its own day, whatever ran in the weeks before");
    ok(wfLate(["2026-09-03T09:00:00Z"], [M], at("2026-10-04T07:08:00Z"))?.slot === at("2026-10-03T07:07:00Z"), "monthly: a lost month is told the next day");
    ok(wfLate([], [M], NOW)?.last === 0 && wfLate([], [M], NOW, at("2026-10-10T00:00:00Z")) === null, "never ran: told, unless the workflow is newer than the slot");
    ok(wfLate(["2026-10-17T06:00:00Z"], ["5 5 * * *", "5 6 * * *"], at("2026-10-18T07:00:00Z"))?.slot === at("2026-10-17T06:05:00Z"), "several lines: the newest lost slot");
    ok(wfLate([], ["*/5 * * * *"], NOW) === null && wfLate([], [], NOW) === null, "a line it cannot read, or none: not judged");
    const F = n => FILES.find(x => x.name.startsWith(n));
    for (const [n, v, want] of [["fuel", { checked: "2026-09-13" }, false], ["fuel", { checked: "2026-09-12" }, true], ["models", { updated: "2026-09-08" }, false],
      ["models", { updated: "2026-09-07" }, true], ["market", {}, true], ["status", { checked: ago(53.9) }, false], ["status", { checked: ago(54.1) }, true],
      ["meta", { u: "2026-10-17" }, false], ["meta", { u: "2026-10-16" }, false], ["meta", { u: "2026-10-15" }, true]]) ok(!!fileStale(F(n), v, NOW) === want, `file ${n} ${JSON.stringify(v)}`);
    ok(fileStale(F("meta"), { u: "2026-10-15" }, NOW) === "meta.json (הקטלוג) לא עודכן מאז 15.10", "file line");
    ok(fileStale(F("meta"), { u: "2026-10-16" }, Date.parse("2026-10-18T23:30:00Z")) === null, "catalog: UTC dates, not Jerusalem dates");
    const real = wfFiles();
    const crons = f => real.find(w => w.file === f)?.crons || [];
    ok(crons("weekly-analytics.yml").includes("20 6 * * 0") && !crons("alert-check.yml").length && !crons("seo-publish.yml").length && real.every(w => w.crons.every(c => Array.from({ length: 13 }, (_, i) => NOW + 40 * D * (i + 1)).some(t => lastFire(c, t)))), "workflow files read from disk: every line has a slot (a yearly one within the year), a commented one is off");
    // every output branch names a workflow that exists and writes it, and has a Hebrew name
    const srcs = real.map(w => ({ ...w, src: fs.readFileSync(path.join(WF_DIR, w.file), "utf8") }));
    ok(new Set(OUT.map(outId)).size === OUT.length, "every output has an id of its own");
    for (const o of OUT) ok(srcs.some(w => w.name === o.wf && w.src.includes(o.b)) && botName(o.wf) !== o.wf, `output branch ${o.b}: its workflow exists, names the branch and has a Hebrew name`);

    // layout snapshot (shadow)
    let x = await run();
    const SNAP = [
      "🧾 לוחית · סיכום שבועי 11.10–17.10",
      "(הנתב במצב ניסיון: ההודעות עדיין נשלחות כרגיל, והשורה האחרונה מראה מה היה משתנה איתו)",
      "",
      "⏳ מחכה לך (3)",
      "• להחליט אם לשחרר את התיקון · מאז 16.10",
      "• לחדש את המפתח · ל-20.10",
      "• שינוי SEO מחכה לאישור שלך (a1b2c3d) · 14.10 · " + CMP,
      "",
      "🛠 אצל השרשורים (3)",
      "• שמות דגמים חדשים בקטלוג לבדיקה ×4 · אחרון 17.10 · " + RULES,
      "• כתבת מגזין לא פורסמה, הבדיקות נכשלו: 2026-10 · 06.10",
      "• בקשות מיזוג פתוחות: 2 של Dependabot (הוותיקה מ-13.10), 1 אחרת · https://github.com/ddsabag/vehicle-app/pulls",
      "",
      "🪦 לא רץ או התיישן (2)",
      '• הבוט "בניית האפליקציה" מושבת (כובה ידנית)',
      '• הבוט "גלאי רכבים שחזרו לכביש" מושבת (כבה אחרי 60 יום בלי פעילות במאגר)',
      "",
      "🔧 תקלות השבוע (2)",
      '• הבוט "שומר הביקורות" נכשל ×3 · אחרון 16.10',
      "• מאגר של משרד התחבורה לא תקין: ריקולים לפי רכב ×2 · אחרון 15.10",
      "",
      "ℹ️ לידיעה (3)",
      "• התראה: nope:x · 18.10",
      "• אזכור חדש של לוחית ברשת ×2 · אחרון 18.10 · https://example.co.il/a · https://news.example/b",
      "• שינוי לא שובר במבנה מאגר של משרד התחבורה · 15.10",
      "",
      "🔔 השבוע בפועל: 8 הודעות (6 מצלצלות). עם הנתב: 3 הודעות (2 מצלצלות, 1 בלילה).",
    ].join("\n");
    ok(x.text === SNAP, "layout snapshot:\n" + x.text);
    ok(x.complete === true && !x.text.includes("—"), "complete, no em-dash");
    ok(!calls.some(c => c.endsWith(" hand")) && calls.includes("fuel.yml") && !calls.includes("android.yml"), "the runs by hand are read only for a job that is late by GitHub's own; a job without a schedule is not read");
    x = await run({ pages: [Array.from({ length: 100 }, (_, i) => ({ path: `.github/workflows/old-${i}.yml`, name: "Old " + i, state: "active" })), [{ path: ".github/workflows/android.yml", name: "Android build", state: "disabled_manually" }]] });
    ok(x.text.includes('• הבוט "בניית האפליקציה" מושבת (כובה ידנית)'), "a workflow on the second page of GitHub's list is seen\n" + x.text);
    x = await run({}, { ...ENV, ALERT_ROUTE: "critical,silent" });
    ok(x.text.split("\n")[1] === "(הנתב פעיל רק עבור: silent, critical. השאר נשלח כרגיל)", "partial rollout preview line");
    x = await run({ state: stateRes({ ...STATE, log: STATE.log.map(e => ({ ...e, sh: 0 })) }) }, { ...ENV, ALERT_ROUTE: "all" });
    ok(!x.text.includes("במצב ניסיון") && !x.text.includes("השאר נשלח כרגיל") && x.text.endsWith("🔔 התראות השבוע: 2 צלצלו · 1 נשלחה בשקט בלילה · 6 נרשמו בלי הודעה"), "routed: no preview, counts line\n" + x.text.split("\n").at(-1));
    x = await run({ state: stateRes({ ...STATE, log: [lg("a:b", 1, "loud", "loud", 0), lg("a:b", 2, "legacy", "silent", 0), lg("a:b", 3, "queued", "loud", 0)] }) }, { ...ENV, ALERT_ROUTE: "all" });
    ok(x.text.endsWith("🔔 התראות השבוע: 1 צלצלה · 0 נשלחו בשקט בלילה · 1 נשלחה בשקט · 1 נרשמה בלי הודעה"), "routed counts, singular\n" + x.text.split("\n").at(-1));
    // the outcome (alert.mjs, 26.10): a failure closed with an outcome says so; its outcome entry is not one more occurrence; quiet sends count as quiet
    {
      const items = { ...STATE.items, "wf:Reviews monitor": it(48, { n: 1, open: false, out: "fixed", outAt: ago(40) }) };
      const log = [...STATE.log.map(e => ({ ...e, sh: 0 })), lg("wf:Reviews monitor", 40, "fixed", "none", 0), lg("smoke:home", 4, "quiet", "loud", 0)];
      x = await run({ state: stateRes({ ...STATE, items, log }) }, { ...ENV, ALERT_ROUTE: "all" });
      ok(x.text.includes('• הבוט "שומר הביקורות" נכשל · ✅ טופל ×3 · אחרון 16.10') && x.text.endsWith("🔔 התראות השבוע: 2 צלצלו · 1 נשלחה בשקט בלילה · 2 נשלחו בשקט · 6 נרשמו בלי הודעה"),
        "fixed failure marked, quiet counted\n" + x.text);
    }
    ok(heOf("ministry:recalls") === "מאגר של משרד התחבורה לא תקין: ריקולים לפי רכב" && heOf("ministry:pulse") === "משרד התחבורה לא ענה, ובדיקות הרכב נכשלו", "the ministry's service is not a dataset");
    // the morning ring: one message with a row for each item
    x = await run({ state: stateRes({ ...STATE, log: [lg("smoke:home", 3, "ring", "none", 0), lg("wf:Data truth", 3, "ring", "none", 0), lg("wf:Data truth", 27, "ring", "none", 0), lg("a:b", 1, "loud", "loud", 0)] }) }, { ...ENV, ALERT_ROUTE: "all" });
    ok(x.text.endsWith("🔔 התראות השבוע: 3 צלצלו · 0 נשלחו בשקט בלילה · 0 נרשמו בלי הודעה"), "two morning rings of three rows and one alert: three\n" + x.text.split("\n").at(-1));
    // empty case: nothing waiting, nothing stale
    x = await run({ state: stateRes({ v: 1, items: {}, hb: STATE.hb, log: [] }), pulls: [], list: { workflows: [] }, board: { open: [], items: [] } });
    ok(x.text === "🧾 לוחית · סיכום שבועי 11.10–17.10\n(הנתב במצב ניסיון: ההודעות עדיין נשלחות כרגיל, והשורה האחרונה מראה מה היה משתנה איתו)\n\n⏳ מחכה לך: אין כלום השבוע ✓\n\n🔔 השבוע בפועל: 0 הודעות (0 מצלצלות). עם הנתב: 0 הודעות (0 מצלצלות, 0 בלילה).", "empty case\n" + x.text);
    // dead-man through the mock: late workflow, stale files, the router, uptime
    x = await run({ "runs:fuel.yml": { workflow_runs: daily(3).map(c => ({ created_at: c })) }, "hand:fuel.yml": { workflow_runs: [{ created_at: daily(4)[0] }] }, "fuel.json": { checked: "2026-09-01" }, "meta.json": { u: "2026-10-14" },
      state: stateRes({ ...STATE, hb: { dailyAt: ago(31), tgOkAt: ago(50), tgFailAt: ago(31) } }),
      health: { tick: ago(2), armed: { home: true, api: false }, tg: false, email: false } }, { ...ENV, ALERT_UPTIME_URL: "https://up.example/" });
    for (const [id, l] of [["late:fuel.yml", 'הבוט "מחיר הדלק" לא רץ כמתוכנן (ריצה אחרונה 15.10 08:21)'], ["file:fuel.json", "fuel.json לא עודכן מאז 01.09"], ["file:meta.json", "meta.json (הקטלוג) לא עודכן מאז 14.10"],
      ["router", "מערך ההתראות היומי לא רץ (אחרון: 17.10 01:25)"], ["telegram", "בדיקת הטלגרם היומית נכשלה (17.10)"], ["uptime", "בדיקת הזמינות לא רצה מאז 18.10 06:25"],
      ["uptime:armed", "בדיקת הזמינות לא חמושה: /api"], ["uptime:mail", "לבדיקת הזמינות אין גיבוי מייל"], ["uptime:telegram", "בדיקת הזמינות לא מצליחה לשלוח לטלגרם"]])
      ok(deadman(x.src, NOW).out.some(o => o.id === id && o.he === l), "dead-man line " + l);
    ok(/🪦 לא רץ או התיישן \(11\)\n(.*\n){6}ועוד 5\n/.test(x.text), "6 lines per section, then ועוד");
    // the backup clock's start (by hand) fills a slot that GitHub lost
    x = await run({ "runs:fuel.yml": { workflow_runs: [{ created_at: daily(3)[0] }] }, "hand:fuel.yml": { workflow_runs: [{ created_at: daily(1)[0] }] } });
    ok(!x.text.includes("מחיר הדלק") && calls.includes("fuel.yml hand"), "a slot the backup clock filled is not late\n" + x.text);
    // a bot that runs and writes nothing; a bot that did not run has one line only; a branch that is not read is said, not guessed
    x = await run({ "branch:data-truth": branchAt(60), "branch:seo-weekly": branchAt(230), "branch:explore-out": branchAt(200), "branch:web-watch": "500" });
    const dl = deadman(x.src, NOW);
    ok(dl.out.some(o => o.id === "out:data-truth" && o.he === `הבוט "בדיקת אמת מול משרד התחבורה" לא כתב תוצאה מאז ${ilTime(new Date(NOW - 60 * H))}`) && dl.out.some(o => o.id === "out:seo-weekly" && o.he.includes("(הטיוטה השבועית)"))
      && !dl.out.some(o => o.id === "out:explore-out") && dl.bad.includes("תוצאות של בוטים לא נקראו: web-watch"), "output branches: " + JSON.stringify(dl));
    x = await run({ "branch:visual-review-out": branchAt(1), "file:ui/report.json": { at: ago(80) }, "file:app/report.json": "500" });
    ok(deadman(x.src, NOW).out.some(o => o.id === "out:visual-review-out/ui" && o.he === `הבוט "עין שנייה על צילומי המסך" (מסכי האתר) לא כתב תוצאה מאז ${ilTime(new Date(NOW - 80 * H))}`)
      && deadman(x.src, NOW).bad.includes("תוצאות של בוטים לא נקראו: visual-review-out/app"), "a pull request's review does not hide a night that did not come: " + JSON.stringify(deadman(x.src, NOW)));
    x = await run({ "branch:data-truth": branchAt(60) });
    ok(!deadman({ ...x.src, wf: { off: [], late: [{ name: "Data truth", file: "data-truth.yml", t: NOW - 60 * H }], unchecked: 0 } }, NOW).out.some(o => o.id === "out:data-truth"), "a bot that did not run: one line, not two");
    // what the report-only bots found: a line of the threads on Sunday, a finding of the morning check only when nobody answers
    x = await run({ finds: stateRes(FINDS) });
    ok(x.text.includes("🛠 אצל השרשורים (4)\n") && x.text.includes("\n• ממצאים מהדוחות של הבוטים: 2 מחכים לתשובה (אחד מהם יותר משבועיים), 1 בתיקון\n") && x.text.includes("🪦 לא רץ או התיישן (2)")
      && deadman(x.src, NOW).out.some(o => o.id === "findings" && o.he === "ממצא אחד מהדוחות של הבוטים מחכה לתשובה של שרשור המוצר יותר משבועיים"), "findings: one line on Sunday, and the morning check hears of the old one\n" + x.text);
    x = await run({ finds: stateRes({ ...FINDS, items: [FINDS.items[0], FINDS.items[3]] }) });
    ok(x.text.includes("\n• ממצאים מהדוחות של הבוטים: אחד מחכה לתשובה\n") && !deadman(x.src, NOW).out.some(o => o.id === "findings"), "findings: a new point waits quietly\n" + x.text);
    x = await run({ finds: stateRes({ ...FINDS, items: [FINDS.items[3]] }) });
    ok(!x.text.includes("ממצאים מהדוחות"), "findings: everything answered, no line");
    x = await run({ finds: "500" });
    ok(x.text.includes("🪦 רשימת הממצאים של הבוטים: לא נקראה"), "findings: a list that is not read is said");
    // runs stuck in the queue
    const q = (name, h) => ({ id: 7, name, created_at: ago(h) });
    x = await run({ "status:queued": { workflow_runs: [q("Social publish", 2), q("Failure alert", 160), q("Site smoke test (12,42 * * * *)", 161), q("Failure alert", 159), q("Ministry pulse", 361)] } });
    ok(deadman(x.src, NOW).out.some(o => o.id === "stuck" && o.he === "3 הרצות תקועות, הוותיקה מ-11.10: בדיקת האתר החי, התראת כשל"), "stuck runs: one line, each bot once, not one that GitHub lost two weeks ago " + JSON.stringify(deadman(x.src, NOW).out));
    x = await run({ "status:in_progress": { workflow_runs: [{ ...q("Model statistics", 300), run_started_at: ago(13) }] } });
    ok(deadman(x.src, NOW).out.some(o => o.he === "הרצה אחת תקועה מאז 17.10: סטטיסטיקת הדגמים"), "one stuck run, by the start of its last attempt");
    x = await run({ "status:pending": "500" });
    ok(x.text.includes("🪦 הרצות תקועות: לא נבדק"), "stuck runs not read");
    globalThis.fetch = net({ state: stateRes(STATE) }); setEnv(ENV);
    ok(Array.isArray((await deadmanNow(ENV, NOW)).out), "the same findings for the morning triage");
    x = await run({ state: "404" });
    ok(x.text.includes("• מערך ההתראות היומי עוד לא רץ") && x.text.includes("⏳ מחכה לך (2)") && x.text.includes("🛠 אצל השרשורים (1)"), "no state branch yet");
    // a magazine PR is left out only while its mag:fail item is listed (14 days, open); otherwise it is an open PR like any other
    const magPR = [PULLS[3]], magSt = (o = {}) => stateRes({ v: 1, hb: STATE.hb, log: [], items: { "mag:fail:2026-10": it(12 * 24, o) } }), PRS = "https://github.com/ddsabag/vehicle-app/pulls";
    x = await run({ pulls: magPR, state: magSt() });
    ok(x.text.includes("🛠 אצל השרשורים (1)\n• כתבת מגזין לא פורסמה") && !x.text.includes("בקשות מיזוג"), "magazine PR listed through mag:fail\n" + x.text);
    for (const [st, m] of [[magSt({ last: ago(15 * 24) }), "mag:fail older than 14 days"], [magSt({ open: false }), "mag:fail resolved"], [stateRes({ ...STATE, items: {} }), "no mag:fail item"],
      [stateRes({ v: 1, hb: STATE.hb, log: [], items: { "mag:fail:2026-09": it(12 * 24) } }), "mag:fail of another slug"]])
      ok((x = await run({ pulls: magPR, state: st })).text.includes("• בקשות מיזוג פתוחות: 1 · " + PRS), "magazine PR still listed: " + m + "\n" + x.text);
    ok(build({ state: null, pulls: magPR, wf: { off: [], late: [], unchecked: 0 }, files: [] }, NOW, ENV).text.includes("• בקשות מיזוג פתוחות: 1 · " + PRS), "magazine PR listed when the state is not read");

    // an Alpha upload that later reached Production, or was followed by a newer upload, is no longer waiting (25.10)
    const shipSt = (extra) => stateRes({ v: 1, hb: STATE.hb, log: [], items: { "ship:done:1.37": it(72), ...extra } });
    ok((x = await run({ pulls: [], state: shipSt({}) })).text.includes("גרסה 1.37 ב-Alpha"), "an Alpha upload alone is waiting\n" + x.text);
    ok(!(x = await run({ pulls: [], state: shipSt({ "prod:sent:127": it(70) }) })).text.includes("גרסה 1.37 ב-Alpha"), "settled by a later Production step\n" + x.text);
    ok(!(x = await run({ pulls: [], state: shipSt({ "ship:done:1.38": it(10) }) })).text.includes("גרסה 1.37 ב-Alpha"), "settled by a newer upload\n" + x.text);
    ok((x = await run({ pulls: [], state: shipSt({ "prod:sent:126": it(80) }) })).text.includes("גרסה 1.37 ב-Alpha"), "an older Production step does not settle it\n" + x.text);

    // each source failing gives its own line and leaves the others intact
    // "(N)" counts the "• " lines under the header; a failed source is a line of its own and is not counted
    const counted = t => t.split("\n\n").every(p => { const m = /^\S+ [^\n(]+ \((\d+)\)\n/.exec(p); return !m || /\nועוד \d+/.test(p) || p.split("\n").filter(l => l.startsWith("• ")).length === +m[1]; });
    for (const [o, line, env] of [[{ state: "500" }, "⏳ רשימת ההתראות: לא מחובר"], [{ pulls: "500" }, "🛠 בקשות מיזוג פתוחות: לא מחובר"], [{ list: "500" }, "🪦 בדיקת התהליכים: לא מחובר"], [{ board: "500" }, "⏳ הלוח «מחכה לך»: לא נקרא"],
      [{ "runs:fuel.yml": "500" }, "🪦 בדיקת התהליכים: תהליך אחד לא נבדק"], [{ "fuel.json": "500" }, "🪦 קובצי נתונים לא נקראו: fuel.json"],
      [{ "status.json": "hang", "meta.json": "500" }, "🪦 קובצי נתונים לא נקראו: status.json (מצב המאגרים), meta.json (הקטלוג)"],
      [{ health: "500" }, "🪦 בדיקת הזמינות לא עונה", { ...ENV, ALERT_UPTIME_URL: "https://up.example" }]]) {
      x = await run(o, env);
      const k = Object.keys(o)[0], mine = /לשחרר את התיקון|לחדש את המפתח/;
      const others = SNAP.split("\n").filter(l => l.startsWith("• ") && !(k === "state" ? !/Dependabot|מושבת/.test(l) && !mine.test(l) : k === "pulls" ? /Dependabot/.test(l) : k === "board" ? mine.test(l) : k === "list" && /מושבת/.test(l)))
        .map(l => (k === "state" ? l.replace("1 אחרת", "2 אחרות") : l));   // without the state, the magazine PR is no longer covered by mag:fail
      ok(x.text.includes(line) && others.every(l => x.text.includes(l)) && counted(x.text), `source failure ${Object.keys(o)[0]}: ${line}\n${x.text}`);
    }
    x = await run({ pulls: "500" });
    ok(x.text.includes("⏳ מחכה לך (3)\n") && x.text.includes("🛠 אצל השרשורים (2)\n") && x.text.includes("\n🪦 לא רץ או התיישן (2)\n"), "a failed source does not change the counts\n" + x.text);
    x = await run({ "fuel.json": "500", list: { workflows: [] } });
    ok(!x.text.includes("🪦 לא רץ או התיישן") && x.text.includes("\n\n🪦 קובצי נתונים לא נקראו: fuel.json\n\n"), "only a failed source: no counted header\n" + x.text);
    x = { text: build({ state: null, pulls: [], board: { open: [] }, wf: { off: [], late: [], unchecked: 0 }, files: [] }, NOW, ENV).text };
    ok(x.text.includes("\n\n⏳ רשימת ההתראות: לא מחובר\n\n") && !/\(\d+\)|אין כלום/.test(x.text), "state not read, no PRs: one line, no count, no all-clear\n" + x.text);
    x = await run({ state: "500" });
    ok(x.text.endsWith("🔔 התראות השבוע: לא מחובר") && x.complete === true, "state failure in shadow: still complete (nothing is held back)");
    x = await run({ state: "500" }, { ...ENV, ALERT_ROUTE: "critical,summary" });
    ok(x.complete === false, "state failure with summary routed: not complete (the summary is not marked)");
    x = await run({}, { ...ENV, GITHUB_TOKEN: "" });
    ok(x.text.includes("⏳ רשימת ההתראות: לא מחובר"), "no token: state not connected");
    // every source hangs: bounded by the deadline, each one says so
    const t1 = Date.now();
    x = await run(Object.fromEntries(["state", "pulls", "list", "health", "board", "status:queued", ...OUT.map(o => (o.f ? "file:" + o.f : "branch:" + o.b)), ...Object.keys(fresh)].map(k => [k, "hang"])), { ...ENV, ALERT_UPTIME_URL: "https://up.example" });
    const el = Date.now() - t1;
    ok(el < T.all + 200 && ["⏳ רשימת ההתראות: לא מחובר", "⏳ הלוח «מחכה לך»: לא נקרא", "🛠 בקשות מיזוג פתוחות: לא מחובר", "🪦 בדיקת התהליכים: לא מחובר", "🪦 התוצאות של הבוטים: לא נקראו", "🪦 הרצות תקועות: לא נבדק", "🪦 קובצי הנתונים של האפליקציה: לא נקראו",
      "🪦 בדיקת הזמינות לא עונה", "🔔 התראות השבוע: לא מחובר"].every(l => x.text.includes(l)) && !/\(\d+\)|אין כלום/.test(x.text),
      `all sources hang: ${el} ms\n${x.text}`);
    T.req = 5000;   // a request that ignores nothing but outlives the whole deadline: the deadline still ends the collect
    const t2 = Date.now();
    x = await run({ "runs:fuel.yml": "hang", pulls: "hang" });
    ok(Date.now() - t2 < T.all + 300 && x.text.includes("🛠 בקשות מיזוג פתוחות: לא מחובר") && x.text.includes("🪦 בדיקת התהליכים: תהליך אחד לא נבדק"), "deadline ends the collect " + (Date.now() - t2));
    T.req = 150;

    // caps: 6 lines a section, 1,800 characters in all
    const many = { v: 1, hb: STATE.hb, log: [], items: {} };
    for (let i = 0; i < 40; i++) many.items[`wf:Workflow number ${String.fromCharCode(65 + (i % 26))}${i > 25 ? "x" : ""} ${"long name ".repeat(4).trim()}`] = it(10 + i, { u: ["https://github.com/ddsabag/vehicle-app/actions/runs/" + "a".repeat(200), "https://b.example/" + "b".repeat(250)] });
    for (let i = 0; i < 12; i++) many.items["catalog:" + "abcdef0123" + String.fromCharCode(97 + i) + "f"] = it(20 + i, { u: ["https://c.example/" + "c".repeat(120) + i] });
    x = await run({ state: stateRes(many) });
    ok(x.text.length <= CAP.block && x.text.startsWith("🧾") && x.text.includes("⏳ מחכה לך") && x.text.includes("🛠 אצל השרשורים") && /ועוד \d+/.test(x.text), `block capped at 1,800 (${x.text.length})`);
    ok(x.text.split("\n").every(l => l.length <= CAP.line + 40), "lines capped");
    x = { text: build({ state: many, pulls: [], wf: { off: [], late: [], unchecked: 0 }, files: [] }, NOW, { ALERT_ROUTE: "" }).text };
    ok(x.text.length <= CAP.block, "pure build capped");

    // main writes the file, never stdout
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "waiting-")), "w.txt");
    globalThis.fetch = net({ state: stateRes(STATE) }); setEnv(ENV);
    ok(await main(file, ENV, NOW) === 0 && fs.readFileSync(file, "utf8").startsWith("🧾 לוחית"), "main writes the block to the file");
    globalThis.fetch = net({ state: "500" }); setEnv({ ...ENV, ALERT_ROUTE: "all" });
    ok(await main(file, { ...ENV, ALERT_ROUTE: "all" }, NOW) === 3 && fs.readFileSync(file, "utf8").includes("לא מחובר"), "main exit 3 when routed and the state is not read");
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    ok(stdout.length === 0, "nothing written to stdout: " + JSON.stringify(stdout.join("").slice(0, 200)));
  } finally { process.stdout.write = keep.write; globalThis.fetch = keep.fetch; setEnv({}); Object.assign(process.env, keep.env); Object.assign(T, keep.T); }
  process.stdout.write(bad ? `waiting selftest: ${bad} of ${n} checks FAILED\n` : `waiting selftest ok (${n} checks)\n`);
  return bad ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("waiting.mjs")) {
  const a = process.argv[2];
  if (a === "--selftest") process.exit(await selftest());
  if (!a) { process.stderr.write("usage: waiting.mjs <out file> | --selftest\n"); process.exit(2); }
  process.exit(await main(a));
}
