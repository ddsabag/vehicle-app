// Two things that read the same bots:
// 1 the Sunday block on top of the weekly brief (analytics/run.py): "מחכה לך" (the open items of the /live board, and what rang for Dudu and is
//   still open) and one line on the week's problems. Until 25.12.2026 it also listed the threads' to-dos, open PRs, what did not run, news and
//   counts: about 3,000 characters, of which only the first part was his. The rest reaches its owner through the morning triage, and problems and
//   news are in the morning message (alert.mjs). Plain text (notify.py sends without parse_mode), at most 1,800 characters.
// 2 the dead-man (deadmanNow, every morning for the triage, triage-prep.mjs): workflows, what the bots write, stuck runs, points of the report-only
//   bots that nobody answered (findings.mjs), data files, the router itself and luchit-uptime's /health.
// Every source is fetched in parallel with its own timeout; a failing source gives one line, the rest stays.
//   node .github/scripts/waiting.mjs <out file>   writes the block to the file, never to stdout (the public job log gets no numbers)
//   node .github/scripts/waiting.mjs --selftest   offline (mocked fetch, fixtures, fixed clock)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LABELS, label, his, ilTime, readState } from "./alert.mjs";
import { SETS } from "./datasets.mjs";
import { load as findingsList, tally } from "./findings.mjs";
import { lastFire } from "./slot-done.mjs";
import { botName } from "./tg-text.mjs";

const SELF = fileURLToPath(import.meta.url), WF_DIR = path.resolve(path.dirname(SELF), "../workflows");
const H = 36e5, D = 864e5;
export const T = { req: 10000, all: 40000 };   // per request; whole collect (run.py allows 120 s)
const CAP = { lines: 12, block: 1800, line: 300 };
const RAW = "https://raw.githubusercontent.com/ddsabag/vehicle-app/";
// the files the app reads, and when each counts as stale (from its writer on main, checked on Sunday at 08:xx Jerusalem time)
export const FILES = [
  // models/market/modelstats.yml run monthly (5th, 5th, 6th) and every run writes today's date: 31 days + a week to fix a failed month
  { url: "https://luchit.app/models.json", name: "models.json", f: "updated", days: 40 },
  { url: "https://luchit.app/market.json", name: "market.json", f: "updated", days: 40 },
  { url: "https://luchit.app/modelstats.json", name: "modelstats.json", f: "updated", days: 40 },
  // models.yml, job specs (the 5th): the day of the last build, also when no figure changed
  { url: "https://luchit.app/specs/meta.json", name: "specs (המידות)", f: "d", days: 40 },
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
const LOST_H = 8 * 24;   // and an older one is lost: GitHub refuses to cancel it (409 to cancel and to force-cancel, 22.12.2026) and closes it by itself after 35 days, so it is told for a week and not for five
const OFF_HE = { disabled_inactivity: "כבה אחרי 60 יום בלי פעילות במאגר", disabled_manually: "כובה ידנית", disabled_fork: "כבוי בפורק" };
const dm = t => ilTime(new Date(t)).slice(0, 5);                      // DD.MM, Jerusalem
const day = t => Math.floor(t / D);                                  // UTC day number (the files' dates are UTC dates)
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
// a set of sources in parallel, all bounded by one deadline; one(p) = its value, or null when it failed or came late. Never throws
async function together(run) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), T.all), dl = ac.signal;
  const late = new Promise(r => dl.addEventListener("abort", () => r(null), { once: true }));
  const one = p => Promise.race([Promise.resolve().then(p).then(v => v ?? null, () => null), late]);
  try { return await run(one, dl, late); } finally { clearTimeout(timer); ac.abort(); }
}
// the Sunday block's two
export const sources = (env = process.env, now = Date.now()) => together(async (one, dl) => {
  const [state, board] = await Promise.all([one(() => readState(dl)), one(() => getJSON(RAW + "calendar/calendar.json?w=" + now, dl))]);
  return { state, board: board && Array.isArray(board.open) ? board : null };
});
// the dead-man's (files and output branches: each its own)
export const collect = (env = process.env, now = Date.now(), wfs = null) => together(async (one, dl, late) => {
  const tok = env.GITHUB_TOKEN || "", api = `https://api.github.com/repos/${repo(env)}`, up = String(env.ALERT_UPTIME_URL || "").replace(/\/+$/, "");
  const [state, wf, files, outs, stuck, finds, health] = await Promise.all([
    one(() => readState(dl)),
    Promise.resolve().then(() => workflows(env, now, dl, wfs || wfFiles(), late)).catch(() => null),   // bounded by dl inside, keeps partial results
    Promise.all(FILES.map(F => one(() => getJSON(F.url + "?w=" + now, dl)).then(j => ({ F, j })))),
    Promise.all(OUT.map(o => one(async () => Date.parse(o.f ? (await getJSON(`${RAW}${o.b}/${o.f}?w=${now}`, dl)).at : (await getJSON(`${api}/branches/${o.b}`, dl, tok)).commit.commit.committer.date) || null).then(t => ({ o, t })))),
    one(() => stuckRuns(api, now, dl, tok)),
    one(async () => tally((await findingsList({ ...env, GITHUB_REPOSITORY: repo(env) })).list, new Date(now).toISOString())),
    up ? one(() => getJSON(up + "/health", dl)) : undefined,
  ]);
  return { state, wf, files, outs, stuck, finds, health };
});

// ---- layout (pure) ----
const heOf = k => {   // ministry ids are dataset keys: render their titles
  const s = k.split(":");
  const ids = s[0] === "ministry" && s[1] ? s[1].split("+").map(x => SETS.find(z => z.key === x)?.title) : [];
  return ids.length && ids.every(Boolean) ? LABELS.ministry.he.replace("{ids}", ids.join(", ")) : label(k).he;
};
// the state items that take(key, item) picks and that were seen since `from`, grouped by Hebrew label: count (log occurrences, else n), newest
// date, up to 2 links, and whether all of them ended
function groups(s, take, from) {
  const g = new Map();
  for (const [k, it] of Object.entries(s.items || {})) {
    const last = Date.parse(it?.last);
    if (!(last >= from) || !take(k, it)) continue;
    const he = heOf(k), x = g.get(he) || { he, keys: new Set(), last: 0, n: 0, its: [] };
    x.keys.add(k); x.last = Math.max(x.last, last); x.n += it.n || 1; x.its.push(it);
    g.set(he, x);
  }
  const log = Array.isArray(s.log) ? s.log : [];
  return [...g.values()].map(x => {
    const c = log.filter(e => x.keys.has(e.k) && e.a !== "ring" && e.a !== "fixed" && Date.parse(e.t) >= from).length;   // occurrences, not the outcome
    const u = [...new Set(x.its.sort((a, b) => Date.parse(b.last) - Date.parse(a.last)).flatMap(it => (Array.isArray(it.u) ? it.u : [])))].slice(0, 2);
    return { he: x.he, n: c || x.n, last: x.last, u, done: x.its.every(it => it.open === false) };
  });
}
const withLinks = (t, u) => u.reduce((s, l) => (s.length + 3 + l.length <= CAP.line ? s + " · " + l : s), t);
const itemLine = x => withLinks(`• ${x.he}${x.n > 1 ? ` ×${x.n} · אחרון ${dm(x.last)}` : ` · ${dm(x.last)}`}`, x.u);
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
  // points of the report-only bots that nobody answered for two weeks (the product thread answers them once a week)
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
// the week's problems in one line: how many (the same headline once) and whether they ended
function faults(l) {
  const open = l.filter(x => !x.done).length, n = l.length;
  if (!n) return "🔧 תקלות השבוע: לא היו.";
  if (n === 1) return `🔧 תקלות השבוע: אחת, ${open ? "ועוד פתוחה אצל השרשור האחראי" : "והיא נפתרה"}.`;
  const all = n === 2 ? "שתיהן" : "כולן";
  return `🔧 תקלות השבוע: ${n}, ${!open ? all + " נפתרו" : open === n ? all + " עוד פתוחות אצל השרשורים" : open === 1 ? "מהן אחת עוד פתוחה אצל השרשור האחראי" : `מהן ${open} עוד פתוחות אצל השרשורים`}.`;
}
// the whole block. mine = what only he can do (alert.mjs `his`) and is still open; the other to-dos are the threads' (22.12.2026). Not a timed
// reminder of a kit (social:remind): it was said at its time, and no bot can see that it was done
export function build(src, now) {
  const s = src.state, sa = Date.parse(s?.hb?.summaryAt);   // problems since the last summary (7 to 14 days), so a late or missed Sunday skips nothing
  const from = Number.isFinite(sa) ? Math.max(now - 14 * D, Math.min(now - 7 * D, sa)) : now - 7 * D;
  const waits = (k, it) => it.open !== false && his(k, it.lv) && !k.startsWith("social:remind:");
  const mine = s ? groups(s, waits, now - 14 * D).sort((a, b) => b.last - a.last) : [];
  const wait = [...(src.board ? boardLines(src.board, now) : []), ...mine.map(itemLine)];
  const bad = [...(src.board ? [] : ["הלוח «מחכה לך» לא נקרא הפעם, הוא נמצא בדשבורד."]), ...(s ? [] : ["רשימת ההתראות לא נקראה הפעם."])];
  let text = "";
  for (let cap = CAP.lines; cap >= 1; cap--) {   // fewer lines when the block would pass 1,800 characters
    text = [[...(wait.length ? [`⏳ מחכה לך (${wait.length})`, ...wait.slice(0, cap), ...(wait.length > cap ? [`ועוד ${wait.length - cap}`] : [])] : bad.length ? [] : ["⏳ מחכה לך: אין כלום השבוע ✓"]),
      ...bad.map(b => "⚠️ " + b)].join("\n"), s && faults(groups(s, (k, it) => label(k).sect === "fail" && !waits(k, it), from))].filter(Boolean).join("\n\n");
    if (text.length <= CAP.block) break;
  }
  return text.length > CAP.block ? text.slice(0, CAP.block - 2).replace(/\n[^\n]*$/, "") + "\n…" : text;
}

export async function main(file, env = process.env, now = Date.now()) {
  fs.writeFileSync(file, build(await sources(env, now), now) + "\n");
  return 0;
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
      "seo-auto:blocked:a1b2c3d": it(87, { u: [CMP] }),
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
  const fresh = { "models.json": { updated: "2026-10-05" }, "market.json": { updated: "2026-10-05" }, "modelstats.json": { updated: "2026-10-06" },
    "specs/meta.json": { d: "2026-10-05" }, "fuel.json": { checked: "2026-10-05" }, "status.json": { checked: ago(23.5) }, "meta.json": { u: "2026-10-17" } };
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
  const on = (o, env) => { globalThis.fetch = net({ state: stateRes(STATE), ...o }); setEnv(env); calls = []; };   // readState goes through alert.mjs, which reads process.env
  const run = async (o = {}, env = ENV) => { on(o, env); return build(await sources(env, NOW), NOW); };          // the Sunday block against the mock
  const dead = async (o = {}, env = ENV) => { on(o, env); const src = await collect(env, NOW, WFS); return { src, ...deadman(src, NOW) }; };   // the dead-man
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

    // the Sunday block: what waits for him, and the week's problems in one line
    let x = await run();
    const WAIT = ["• להחליט אם לשחרר את התיקון · מאז 16.10", "• לחדש את המפתח · ל-20.10"], SEO = "• שינוי SEO מחכה לאישור שלך (a1b2c3d) · 14.10 · " + CMP;
    ok(x === ["⏳ מחכה לך (3)", ...WAIT, SEO, "", "🔧 תקלות השבוע: 2, שתיהן עוד פתוחות אצל השרשורים."].join("\n") && !/—|--/.test(x), "the Sunday block:\n" + x);
    ok(!calls.length, "and it reads no runs");
    const sun = (items, o = {}, hb = STATE.hb) => run({ state: stateRes({ v: 1, hb, log: [], items }), board: { open: [], items: [] }, ...o });
    ok(await sun({}) === "⏳ מחכה לך: אין כלום השבוע ✓\n\n🔧 תקלות השבוע: לא היו.", "a quiet week");
    // a problem that only he can end waits for him and is not the threads'; ended, it is one of the week's problems. A slow Google is nobody's job
    x = await sun({ "ai:key": it(30), "ship:fail:access": it(20), "truth:km": it(20, { open: false, out: "fixed", outAt: ago(3) }), "prod:wait:130": it(4, { lv: "summary" }), "ship:done:1.60": it(9), catalog: it(5), "stl:review": it(6) });
    ok(x === "⏳ מחכה לך (2)\n• העלאה ל-Alpha נכשלה: אין גישה ל-Google Play · 17.10\n• מפתח ה-Claude API לא עובד או שהקרדיט נגמר, והבוטים ממשיכים בלעדיו · 17.10\n\n🔧 תקלות השבוע: אחת, והיא נפתרה.", "his own problems, never the threads' to-dos:\n" + x);
    ok(/^⏳ מחכה לך: אין כלום השבוע ✓\n\n🔧 תקלות השבוע: אחת, והיא נפתרה\.$/.test(await sun({ "ai:key": it(30, { open: false }) })), "ended: no longer waits");
    const F1 = (n, open) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["wf:Bot " + "abcdefgh"[i], it(20 + i, i < open ? {} : { open: false, out: "fixed", outAt: ago(2) })]));
    for (const [n, open, want] of [[1, 1, "אחת, ועוד פתוחה אצל השרשור האחראי."], [2, 0, "2, שתיהן נפתרו."], [5, 0, "5, כולן נפתרו."], [5, 1, "5, מהן אחת עוד פתוחה אצל השרשור האחראי."], [5, 2, "5, מהן 2 עוד פתוחות אצל השרשורים."], [3, 3, "3, כולן עוד פתוחות אצל השרשורים."]])
      ok((x = await sun(F1(n, open))).endsWith("\n\n🔧 תקלות השבוע: " + want), `the week's problems, ${open} of ${n} open: ` + x);
    ok((await sun({ "ministry:recalls": it(20, { open: false }), "ministry:recalls+wltp": it(30, { open: false }), "wf:Fuel price": it(9 * 24) }, {}, { ...STATE.hb, summaryAt: ago(10 * 24) })).endsWith("תקלות השבוע: 3, מהן אחת עוד פתוחה אצל השרשור האחראי."), "after a missed Sunday it looks back to the last summary");
    ok(heOf("ministry:recalls") === "מאגר של משרד התחבורה לא תקין: ריקולים לפי רכב" && heOf("ministry:pulse") === "משרד התחבורה לא ענה, ובדיקות הרכב נכשלו", "the ministry's service is not a dataset");
    // a source that was not read has its own line, the other one stays, and nothing says "all clear"
    const NOSTATE = "⚠️ רשימת ההתראות לא נקראה הפעם.", NOBOARD = "⚠️ הלוח «מחכה לך» לא נקרא הפעם, הוא נמצא בדשבורד.";
    ok((x = await run({ state: "500" })) === ["⏳ מחכה לך (2)", ...WAIT, NOSTATE].join("\n"), "the router was not read:\n" + x);
    ok(await run({}, { ...ENV, GITHUB_TOKEN: "" }) === x, "nor without a token");
    ok((x = await run({ board: "500" })) === ["⏳ מחכה לך (1)", SEO, NOBOARD, "", "🔧 תקלות השבוע: 2, שתיהן עוד פתוחות אצל השרשורים."].join("\n"), "the board was not read:\n" + x);
    ok((x = await sun({}, { board: { wrong: 1 } })) === NOBOARD + "\n\n🔧 תקלות השבוע: לא היו.", "a board of another shape is not read as an empty one:\n" + x);
    ok((x = await sun({}, { state: "500" })) === NOSTATE, "an empty board and no router: no all-clear:\n" + x);
    ok((x = await run({ state: "404" })) === ["⏳ מחכה לך (2)", ...WAIT, "", "🔧 תקלות השבוע: לא היו."].join("\n"), "no state branch yet:\n" + x);
    const t0 = Date.now();
    ok(await run({ state: "hang", board: "hang" }) === NOBOARD + "\n" + NOSTATE && Date.now() - t0 < T.all + 200, "both hang: the block is still written, in time " + (Date.now() - t0));
    // caps: 12 lines of what waits, 1,800 characters in all, and the count is the real one
    const long = i => ({ id: "w" + i, me: 1, since: "2026-10-16T09:00:00Z", what: `דבר מספר ${i} ` + "ארוך מאוד ".repeat(30) });
    x = await run({ board: { open: Array.from({ length: 40 }, (_, i) => long(i)) } });
    ok(x.length <= CAP.block && x.startsWith("⏳ מחכה לך (41)\n• דבר מספר 0 ") && /\nועוד 3\d\n\n🔧/.test(x) && x.split("\n").every(l => l.length <= CAP.line), `block capped at 1,800 (${x.length})`);
    x = await run({ board: { open: Array.from({ length: 15 }, (_, i) => ({ id: "s" + i, me: 1, what: "קצר " + i })) } });
    ok(x.split("\n").filter(l => l.startsWith("• ")).length === 12 && x.includes("\nועוד 4\n"), "12 lines, then how many more:\n" + x);

    // the dead-man through the mock: nothing to say, then a late workflow, stale files, the router, uptime
    let d = await dead();
    ok(d.out.map(o => o.id).join() === "off:android.yml,off:zombie.yml" && d.out[0].he === 'הבוט "בניית האפליקציה" מושבת (כובה ידנית)' && d.out[1].he === 'הבוט "גלאי רכבים שחזרו לכביש" מושבת (כבה אחרי 60 יום בלי פעילות במאגר)' && !d.bad.length, "dead-man: only the two that are off " + JSON.stringify(d.out));
    ok(!calls.some(c => c.endsWith(" hand")) && calls.includes("fuel.yml") && !calls.includes("android.yml"), "the runs by hand are read only for a job that is late by GitHub's own; a job without a schedule is not read");
    d = await dead({ pages: [Array.from({ length: 100 }, (_, i) => ({ path: `.github/workflows/old-${i}.yml`, name: "Old " + i, state: "active" })), [{ path: ".github/workflows/android.yml", name: "Android build", state: "disabled_manually" }]] });
    ok(d.out.some(o => o.id === "off:android.yml"), "a workflow on the second page of GitHub's list is seen " + JSON.stringify(d.out));
    d = await dead({ "runs:fuel.yml": { workflow_runs: daily(3).map(c => ({ created_at: c })) }, "hand:fuel.yml": { workflow_runs: [{ created_at: daily(4)[0] }] }, "fuel.json": { checked: "2026-09-01" }, "meta.json": { u: "2026-10-14" },
      state: stateRes({ ...STATE, hb: { dailyAt: ago(31), tgOkAt: ago(50), tgFailAt: ago(31) } }),
      health: { tick: ago(2), armed: { home: true, api: false }, tg: false, email: false } }, { ...ENV, ALERT_UPTIME_URL: "https://up.example/" });
    for (const [id, l] of [["late:fuel.yml", 'הבוט "מחיר הדלק" לא רץ כמתוכנן (ריצה אחרונה 15.10 08:21)'], ["file:fuel.json", "fuel.json לא עודכן מאז 01.09"], ["file:meta.json", "meta.json (הקטלוג) לא עודכן מאז 14.10"],
      ["router", "מערך ההתראות היומי לא רץ (אחרון: 17.10 01:25)"], ["telegram", "בדיקת הטלגרם היומית נכשלה (17.10)"], ["uptime", "בדיקת הזמינות לא רצה מאז 18.10 06:25"],
      ["uptime:armed", "בדיקת הזמינות לא חמושה: /api"], ["uptime:mail", "לבדיקת הזמינות אין גיבוי מייל"], ["uptime:telegram", "בדיקת הזמינות לא מצליחה לשלוח לטלגרם"]])
      ok(d.out.some(o => o.id === id && o.he === l), "dead-man line " + l);
    ok(d.out.length === 11, "and the two that are off " + d.out.length);
    d = await dead({ state: "404" });
    ok(d.out.some(o => o.id === "router" && o.he === "מערך ההתראות היומי עוד לא רץ"), "no state branch yet");
    // the backup clock's start (by hand) fills a slot that GitHub lost
    d = await dead({ "runs:fuel.yml": { workflow_runs: [{ created_at: daily(3)[0] }] }, "hand:fuel.yml": { workflow_runs: [{ created_at: daily(1)[0] }] } });
    ok(!d.out.some(o => o.id.startsWith("late:")) && calls.includes("fuel.yml hand"), "a slot the backup clock filled is not late");
    // a bot that runs and writes nothing; a bot that did not run has one line only; a branch that is not read is said, not guessed
    d = await dead({ "branch:data-truth": branchAt(60), "branch:seo-weekly": branchAt(230), "branch:explore-out": branchAt(200), "branch:web-watch": "500" });
    ok(d.out.some(o => o.id === "out:data-truth" && o.he === `הבוט "בדיקת אמת מול משרד התחבורה" לא כתב תוצאה מאז ${ilTime(new Date(NOW - 60 * H))}`) && d.out.some(o => o.id === "out:seo-weekly" && o.he.includes("(הטיוטה השבועית)"))
      && !d.out.some(o => o.id === "out:explore-out") && d.bad.includes("תוצאות של בוטים לא נקראו: web-watch"), "output branches: " + JSON.stringify(d.out));
    ok(!deadman({ ...d.src, wf: { off: [], late: [{ name: "Data truth", file: "data-truth.yml", t: NOW - 60 * H }], unchecked: 0 } }, NOW).out.some(o => o.id === "out:data-truth"), "a bot that did not run: one line, not two");
    d = await dead({ "branch:visual-review-out": branchAt(1), "file:ui/report.json": { at: ago(80) }, "file:app/report.json": "500" });
    ok(d.out.some(o => o.id === "out:visual-review-out/ui" && o.he === `הבוט "עין שנייה על צילומי המסך" (מסכי האתר) לא כתב תוצאה מאז ${ilTime(new Date(NOW - 80 * H))}`)
      && d.bad.join() === "תוצאות של בוטים לא נקראו: visual-review-out/app", "a pull request's review does not hide a night that did not come: " + JSON.stringify(d.out) + d.bad);
    // what the report-only bots found: the morning check hears of it only when nobody answers, and the Sunday block never does
    d = await dead({ finds: stateRes(FINDS) });
    ok(d.out.some(o => o.id === "findings" && o.he === "ממצא אחד מהדוחות של הבוטים מחכה לתשובה של שרשור המוצר יותר משבועיים") && !d.bad.length, "a point that waits for three weeks is told: " + JSON.stringify(d.out));
    ok(!(await run({ finds: stateRes(FINDS) })).includes("ממצא"), "and not to Dudu on Sunday");
    d = await dead({ finds: stateRes({ ...FINDS, items: [FINDS.items[0], FINDS.items[2], FINDS.items[3]] }) });
    ok(!d.out.some(o => o.id === "findings") && !d.bad.length, "a new point waits quietly, and an answered one is nobody's wait");
    // runs stuck in the queue
    const q = (name, h) => ({ id: 7, name, created_at: ago(h) });
    d = await dead({ "status:queued": { workflow_runs: [q("Social publish", 2), q("Failure alert", 160), q("Site smoke test (12,42 * * * *)", 161), q("Failure alert", 159), q("Ministry pulse", 361)] } });
    ok(d.out.some(o => o.id === "stuck" && o.he === "3 הרצות תקועות, הוותיקה מ-11.10: בדיקת האתר החי, התראת כשל"), "stuck runs: one line, each bot once, not one that GitHub lost two weeks ago " + JSON.stringify(d.out));
    d = await dead({ "status:in_progress": { workflow_runs: [{ ...q("Model statistics", 300), run_started_at: ago(13) }] } });
    ok(d.out.some(o => o.he === "הרצה אחת תקועה מאז 17.10: סטטיסטיקת הדגמים"), "one stuck run, by the start of its last attempt");
    on({}, ENV);
    ok(Array.isArray((await deadmanNow(ENV, NOW)).out), "the same findings for the morning triage");
    // each source that fails is said once and leaves the others intact
    const UP = { ...ENV, ALERT_UPTIME_URL: "https://up.example" }, OFF = "off:android.yml,off:zombie.yml";
    for (const [o, line, ids, env] of [[{ list: "500" }, "בדיקת התהליכים: לא מחובר", ""], [{ "runs:fuel.yml": "500" }, "בדיקת התהליכים: תהליך אחד לא נבדק", OFF], [{ "fuel.json": "500" }, "קובצי נתונים לא נקראו: fuel.json", OFF],
      [{ "status.json": "hang", "meta.json": "500" }, "קובצי נתונים לא נקראו: status.json (מצב המאגרים), meta.json (הקטלוג)", OFF], [{ "status:pending": "500" }, "הרצות תקועות: לא נבדק", OFF], [{ finds: "500" }, "רשימת הממצאים של הבוטים: לא נקראה", OFF], [{ health: "500" }, "בדיקת הזמינות לא עונה", OFF, UP]]) {
      d = await dead(o, env);
      ok(d.bad.join() === line && d.out.map(z => z.id).join() === ids, `source failure ${Object.keys(o)[0]}: ${d.bad.join()} / ${d.out.map(z => z.id).join()}`);
    }
    // every source hangs: bounded by the deadline, each one says so
    const t1 = Date.now();
    d = await dead(Object.fromEntries(["state", "list", "health", "status:queued", ...OUT.map(o => (o.f ? "file:" + o.f : "branch:" + o.b)), ...Object.keys(fresh)].map(k => [k, "hang"])), UP);
    ok(Date.now() - t1 < T.all + 200 && !d.out.length && ["בדיקת התהליכים: לא מחובר", "התוצאות של הבוטים: לא נקראו", "הרצות תקועות: לא נבדק", "קובצי הנתונים של האפליקציה: לא נקראו", "בדיקת הזמינות לא עונה"].every(l => d.bad.includes(l)),
      `all sources hang: ${Date.now() - t1} ms ${JSON.stringify(d.bad)}`);
    T.req = 5000;   // a request that ignores nothing but outlives the whole deadline: the deadline still ends the collect
    const t2 = Date.now();
    d = await dead({ "runs:fuel.yml": "hang", "fuel.json": "hang" });
    ok(Date.now() - t2 < T.all + 300 && d.bad.includes("בדיקת התהליכים: תהליך אחד לא נבדק") && d.bad.includes("קובצי נתונים לא נקראו: fuel.json"), "deadline ends the collect " + (Date.now() - t2));
    T.req = 150;

    // main writes the file, never stdout
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "waiting-")), "w.txt");
    on({}, ENV);
    ok(await main(file, ENV, NOW) === 0 && fs.readFileSync(file, "utf8").startsWith("⏳ מחכה לך (3)\n"), "main writes the block to the file");
    on({ state: "500", board: "500" }, ENV);
    ok(await main(file, ENV, NOW) === 0 && fs.readFileSync(file, "utf8") === NOBOARD + "\n" + NOSTATE + "\n", "and says what it could not read");
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    ok(stdout.length === 0, "nothing written to stdout: " + JSON.stringify(stdout.join("").slice(0, 200)));
  } finally { process.stdout.write = keep.write; globalThis.fetch = keep.fetch; setEnv({}); Object.assign(process.env, keep.env); Object.assign(T, keep.T); }
  process.stdout.write(bad ? `waiting selftest: ${bad} of ${n} checks FAILED\n` : `waiting selftest ok (${n} checks)\n`);
  return bad ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("waiting.mjs")) {
  const a = process.argv[2];
  if (a === "--selftest" || a === "selftest") process.exit(await selftest());   // the bare word too: on 10.12.2026 it was taken for the output file's name
  if (!a) { process.stderr.write("usage: waiting.mjs <out file> | --selftest\n"); process.exit(2); }
  process.exit(await main(a));
}
