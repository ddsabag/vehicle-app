// Daily infrastructure watch, the infra part of Site smoke test's daily run: the sign-up Worker answers and its mail key works, the app's page on Google
// Play is up, free-quota headroom (Cloudflare Workers and their storage, Brevo), the zone's Cloudflare settings (encryption mode against GitHub's own
// certificate, and what .github/edge.json keeps), the size of the repository, and on the 1st of the month a count of old branches. The home page and sitemap.xml are checked by site-smoke.mjs, so not here. The run's log is public: it says over or under the
// line, never how many (rule 11).
//   node .github/scripts/infra-watch.mjs --selftest   offline
import fs from "node:fs";
import tls from "node:tls";
import { flash } from "./flash.mjs";
import { msg, heError } from "./tg-text.mjs";
// Alerts to Telegram only when something needs attention (needs TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID). DRY_RUN=1 prints instead of sending.
// Keys: CF_API_TOKEN + CF_ACCOUNT_ID (Workers usage), BREVO_API_KEY (daily send count), CLOUDFLARE_API_TOKEN (the zone's settings and routes, only
// read here), GITHUB_TOKEN + GITHUB_REPOSITORY (size, branches). A reading that fails twice, or a missing key, is a finding of its own ("read"): a check that
// cannot see is not a check that passed (24.12.2026: Brevo timed out, and the run said "all clear").
// STALE_BRANCHES=yes|no picks the old-branch count by the cron line that fired; unset = on the 1st by the clock (and always with DRY_RUN=1).
// INFRA_HANDOFF=1: check only, and write the messages as the step output "report" (JSON {alert, notice}) for site-smoke.mjs to send in its
// one morning message. Either way, a run that read everything and found nothing closes the open infra alerts (alert.mjs resolve).
// INFRA_REPORT=<that JSON>: send those messages as this script would have (the fallback when site-smoke.mjs did not);
// with INFRA_FLASHED=1 site-smoke.mjs already wrote the /live line, so only Telegram is tried again.
const DRY = process.env.DRY_RUN === "1", E = process.env;
const SITE = "https://luchit.app";
const CF_DAILY_LIMIT = 100000, BREVO_DAILY_LIMIT = 300, WARN = 0.8;
export const KV_LIMITS = { read: 100000, write: 1000, delete: 1000, list: 1000 };   // Workers KV, free plan, a UTC day each
const REPO_MB = 700;   // GitHub asks to stay under 1 GB; the 391 MB of 24.12.2026 are mostly the data files' history
const PLAY = "https://play.google.com/store/apps/details?id=", PKG = "com.ddsabag.pratirechev";
// problems: {id, he, raw, urgent}; an id has a Hebrew name in alert.mjs LABELS (infra)
const problems = [];
const read = new Set();   // the checks that got a reading this run: open infra items close only when all of READS did
const READS = ["api", "mail", "store", "quota-cf", "quota-kv", "quota-brevo", "repo", "ssl", "edge"];
const unread = (he, raw) => { problems.push({ id: "read", he, raw }); };
let stale = null;   // {all, old} on the 1st
const he = raw => heError(raw).split("\n<blockquote")[0].replace(/\.$/, "");
const day = d => d.toISOString().slice(0, 10);
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function retry(fn) { try { return await fn(); } catch { await sleep(3000); return fn(); } }
const get = (url, opt = {}) => fetch(url, { signal: AbortSignal.timeout(15000), ...opt });

async function liveness() {
  const checks = [
    ["שירות ההרשמה למגזין", "/api/confirm", async () => { const r = await get(SITE + "/api/confirm?e=x&x=1&t=x", { redirect: "manual" }); return r.status === 302 && /subscribed=expired/.test(r.headers.get("location") || ""); }],
  ];
  for (const [name, raw, fn] of checks) { let ok = false; try { ok = await retry(fn); } catch { /* counted as down */ } if (!ok) problems.push({ id: "api", he: `${name} לא מגיב כצפוי, ולכן הרשמות חדשות לא מאושרות`, raw: `Worker ${raw}`, urgent: true }); }
  read.add("api");
}
// the key the sign-up Worker sends with, asked by the Worker itself (GET /api/health in worker/api/worker.js): the check above is answered before
// Brevo is ever asked, so a cancelled key would have been found only by whoever tried to sign up (full check 24.12.2026)
export const MAIL_HE = { refused: "Brevo לא מקבל את המפתח של שירות ההרשמה, ולכן הרשמות למגזין ופניות של עסקים לא נקלטות", off: "Brevo כיבה את שליחת המיילים בחשבון, ולכן מיילים של הרשמה לא יוצאים",
  list: "רשימה ב-Brevo שההרשמות נשמרות בה לא קיימת יותר, ולכן הרשמות לא נקלטות" };
async function mailKey() {
  const r = await get(SITE + "/api/health"), mail = r.ok ? (await r.json()).mail : "HTTP " + r.status;
  if (mail !== "ok" && !MAIL_HE[mail]) throw new Error(mail === "unreachable" ? "Brevo did not answer our Worker" : String(mail).slice(0, 60));
  console.log("sign-up mail service:", mail);
  read.add("mail");
  if (mail !== "ok") problems.push({ id: "mail", he: MAIL_HE[mail], raw: "Worker /api/health: " + mail, urgent: true });
}
// the app's page on Google Play as anyone sees it. Google can take an app down with no warning, and the only sign was a mail to the developer
// (full check 24.12.2026). A page that does not exist answers 404; anything else that is not our page is "not read", never "gone"
export const storeSays = (status, text) => status === 404 ? "gone" : status === 200 && String(text).includes(PKG) ? "up" : "unclear";
async function store() {
  const ask = async q => { const r = await get(PLAY + PKG + q, { headers: { "accept-language": "he" } }); return [storeSays(r.status, r.ok ? await r.text() : ""), r.status]; };
  let [v, status] = await ask("&hl=iw&gl=IL");
  if (v === "gone") { await sleep(DRY ? 1000 : 45000); [v, status] = await ask("&hl=en&gl=US"); }   // told only when a second look, at another country's page, finds nothing too
  if (v === "unclear") throw new Error("Google Play HTTP " + status);
  console.log("the app's page on Google Play:", v);
  read.add("store");
  if (v === "gone") problems.push({ id: "store", he: "דף האפליקציה ב-Google Play לא נמצא, גם בבדיקה שנייה. ייתכן שהאפליקציה הוסרה מהחנות: הסיבה מופיעה ב-Play Console ובמייל של חשבון המפתח", raw: "Google Play HTTP 404", urgent: true });
}

// a share of a free daily quota, in words: the exact number is a business number and this log is public
const share = (n, limit) => `${Math.floor(100 * n / limit)}% מהמכסה החינמית`;
const line = (n, limit) => n >= limit * WARN ? `over ${WARN * 100}% of the free quota` : `under ${WARN * 100}% of the free quota`;

// the fullest of the four kinds of storage operations on any one day, as [count, its limit]
export const kvPeak = groups => {
  const m = new Map();
  for (const g of groups) { const k = `${g.dimensions.date} ${g.dimensions.actionType}`; m.set(k, (m.get(k) || 0) + g.sum.requests); }
  return [...m].map(([k, n]) => [n, KV_LIMITS[k.split(" ")[1]] || Infinity]).sort((x, y) => y[0] / y[1] - x[0] / x[1])[0] || [0, Infinity];
};
async function cloudflareQuota() {
  if (!E.CF_API_TOKEN || !E.CF_ACCOUNT_ID) return unread("המכסות היומיות ב-Cloudflare לא נבדקו (חסר מפתח)", "Cloudflare: no CF_API_TOKEN/CF_ACCOUNT_ID");
  const since = new Date(Date.now() - 86400e3).toISOString(), now = new Date().toISOString();
  const q = `query($a:String!,$f:AccountWorkersInvocationsAdaptiveFilter_InputObject,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:1000,filter:$f){sum{requests}} kvOperationsAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$u}){sum{requests} dimensions{date actionType}}}}}`;
  const r = await get("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { Authorization: `Bearer ${E.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query: q, variables: { a: E.CF_ACCOUNT_ID, f: { datetime_geq: since, datetime_leq: now }, s: since.slice(0, 10), u: now.slice(0, 10) } }) }).then(r => r.json());
  if (r.errors) return unread("המכסות היומיות ב-Cloudflare לא נבדקו: למפתח אין הרשאת קריאה לנתוני השימוש", "Cloudflare GraphQL: " + String(r.errors[0]?.message).slice(0, 80));
  const n = (r.data.viewer.accounts[0]?.workersInvocationsAdaptive || []).reduce((s, x) => s + x.sum.requests, 0);
  console.log("cloudflare workers requests (24h):", line(n, CF_DAILY_LIMIT));
  read.add("quota-cf");
  if (n >= CF_DAILY_LIMIT * WARN) problems.push({ id: "quota-cf", he: `מכסת הבקשות היומית של שרתי האתר: ${share(n, CF_DAILY_LIMIT)} ב-24 שעות`, raw: "Cloudflare Workers requests" });
  const [kv, most] = kvPeak(r.data.viewer.accounts[0]?.kvOperationsAdaptiveGroups || []);
  console.log("cloudflare storage operations (busiest day of two):", line(kv, most));
  read.add("quota-kv");
  if (kv >= most * WARN) problems.push({ id: "quota-kv", he: `המכסה היומית של האחסון ב-Cloudflare: ${share(kv, most)} ביום אחד. כשהיא נגמרת, שומר הזמינות והדשבורד לא שומרים נתונים עד 02:00 או 03:00 בלילה`, raw: "Cloudflare KV operations" });
}

async function brevoQuota() {
  if (!E.BREVO_API_KEY) return unread("מכסת המיילים היומית לא נבדקה (חסר מפתח)", "Brevo: no BREVO_API_KEY");
  let peak = 0;
  for (let i = 0; i < 3; i++) {
    const d = day(new Date(Date.now() - i * 86400e3));
    const r = await get(`https://api.brevo.com/v3/smtp/statistics/aggregatedReport?startDate=${d}&endDate=${d}`, { headers: { "api-key": E.BREVO_API_KEY, accept: "application/json" } });
    if (r.status >= 500) throw new Error("HTTP " + r.status);   // the retry below asks once more
    if (!r.ok) return unread(`מכסת המיילים היומית לא נבדקה: ${he("HTTP " + r.status)}`, "Brevo API HTTP " + r.status);
    peak = Math.max(peak, (await r.json()).requests || 0);
  }
  console.log("brevo peak sends/day (3d, transactional):", line(peak, BREVO_DAILY_LIMIT));
  read.add("quota-brevo");
  if (peak >= BREVO_DAILY_LIMIT * WARN) problems.push({ id: "quota-brevo", he: `מכסת המיילים היומית: ${share(peak, BREVO_DAILY_LIMIT)} ביום אחד`, raw: "Brevo transactional" });
}

// ---- the connection behind Cloudflare (ops audit 24.12.2026) ----
// Since 12.10.2026 Cloudflare stands in front of GitHub Pages, and GitHub cannot renew its own certificate for luchit.app from behind it: on 24.12 its
// renewal had failed (Pages API: bad_authz) and the one it holds ends on 9.1.2027. Visitors see Cloudflare's certificate, which site-smoke.mjs watches.
// GitHub's matters only by Cloudflare's encryption mode: in "full" nobody looks at it and the site works; in "strict" every visitor gets error 526 from
// the minute it ends; "flexible" and "off" ask GitHub over http, which it answers with a redirect to https, a loop. Cloudflare's automatic mode can move
// a zone to strict by itself (it never moves back), so with it on and the certificate near its end this says so before it happens.
export const CERT_SOON = 21, AUTO_SOON = 30;
// mode = the zone's setting; auto = the automatic mode is on; days = whole days left on GitHub's certificate, below 0 when it is not valid any more
export function sslVerdict({ mode, auto, days }) {
  const p = (he, urgent = false) => ({ id: "ssl", he, urgent, raw: `Cloudflare SSL ${mode}${auto ? " (automatic)" : ""}, GitHub certificate ${days} days` });
  if (mode === "off" || mode === "flexible") return p("Cloudflare פונה לשרת של האתר בלי הצפנה, ולכן האתר עלול להסתובב בין הפניות ולא להיפתח. צריך להחזיר את מצב ההצפנה ל-Full", true);
  if (mode !== "full") {   // strict (and any stricter mode)
    if (days < 0) return p("התעודה שמאחורי Cloudflare לא בתוקף, ומצב ההצפנה דורש תעודה בתוקף, ולכן האתר לא נפתח. צריך להחזיר את מצב ההצפנה ל-Full", true);
    if (days < CERT_SOON) return p(`התעודה שמאחורי Cloudflare מסתיימת בעוד ${days} ימים, ומצב ההצפנה דורש תעודה בתוקף. בלי שינוי, האתר יפסיק להיפתח באותו יום`);
    return null;
  }
  if (auto && days < AUTO_SOON) return p(`Cloudflare רשאי לשנות לבד את מצב ההצפנה, והתעודה שמאחוריו ${days < 0 ? "כבר לא בתוקף" : `מסתיימת בעוד ${days} ימים`}. צריך לקבע את המצב ל-Full, כדי שהאתר לא ייחסם`);
  return null;
}
// GitHub Pages' own certificate for the domain, asked at GitHub directly (any of its addresses); not valid for the domain = -1
const PAGES_IPS = ["185.199.108.153", "185.199.109.153"];
const originDays = ip => new Promise((res, rej) => {
  const s = tls.connect({ host: ip, port: 443, servername: new URL(SITE).hostname, rejectUnauthorized: false }, () => {
    const left = Math.floor((new Date(s.getPeerCertificate().valid_to) - Date.now()) / 864e5); s.end(); res(s.authorized && Number.isFinite(left) ? left : -1); });
  s.on("error", rej); s.setTimeout(15000, () => { s.destroy(); rej(new Error("The operation was aborted due to timeout")); });
});
// what differs from .github/edge.json (edge-settings.mjs compares), told apart from the encryption finding above when that one already speaks
export function edgeVerdict(off, sslSaid) {
  const left = off.filter(c => c.kind !== "setting" || !sslSaid), has = kind => left.some(c => c.kind === kind);
  if (!left.length) return null;
  const he = [has("open") && "ביום שבו נגמרת המכסה החינמית של הבקשות האתר ייעצר, במקום להמשיך לעבוד", has("bare") && "קבצים שלא צריכים את השרת שלנו מנצלים את המכסה היומית",
    has("taken") && "נתיב של קבצים כאלה שייך עכשיו לשרת", has("setting") && "מצב ההצפנה לא קבוע"].filter(Boolean).join(". ");
  return { id: "edge", he: `הגדרות ב-Cloudflare לא כמו שנקבע: ${he}. שרשור התפעול מחזיר אותן בהפעלה אחת`, raw: ("Workers deploy, mode on · " + left.map(c => c.say).join("; ")).slice(0, 300) };
}
// the zone as it is: {mode, auto} of its encryption, and what differs
export async function zoneState(pasted, ask = get) {
  const { openZone, readEdge, plan } = await import("./edge-settings.mjs"), live = await readEdge(await openZone(pasted, ask));
  return { mode: live.settings.ssl, auto: live.settings.ssl_automatic_mode === "auto", off: plan(live) };
}
async function edge() {
  if (!E.CLOUDFLARE_API_TOKEN) return unread("ההגדרות ב-Cloudflare לא נבדקו (חסר מפתח)", "Cloudflare: no CLOUDFLARE_API_TOKEN");
  try {
    const z = await zoneState(E.CLOUDFLARE_API_TOKEN);
    let days; try { days = await originDays(PAGES_IPS[0]); } catch { days = await originDays(PAGES_IPS[1]); }
    const v = sslVerdict({ ...z, days }), w = edgeVerdict(z.off, !!v);
    console.log("behind Cloudflare:", v ? "needs attention" : "ok", "· GitHub's certificate:", days < 0 ? "not valid" : `${days} days`);
    console.log("Cloudflare settings:", z.off.length ? `${z.off.length} differ from .github/edge.json` : "as .github/edge.json says"); z.off.forEach(c => console.log("  differs · " + c.say));
    read.add("ssl"); read.add("edge");
    problems.push(...[v, w].filter(Boolean));
  } catch (e) { if (!e.refused) throw e; unread(`ההגדרות ב-Cloudflare לא נבדקו: ${he(e.message)}`, "Cloudflare zone settings: " + e.message); }
}

// how big the repository is: GitHub asks to keep it under 1 GB, and a bigger one makes every run and every restore slower. A cleanup is planned for
// weeks, so this is not one of the problems, which ring every morning while they last: a key of its own (infra-repo), told quietly once a week, on
// Sunday, and closed on the first day it is small again. A Sunday that is also the 1st: the monthly count of old branches goes in the same message
export const repoSays = (mb, sunday = true, b = null) => mb >= REPO_MB && sunday ? msg({ kind: "info", area: "bots", title: `מאגר הקוד גדל: ${mb} מגה מתוך 1,000`,
  text: "GitHub מבקש להישאר מתחת ל-1,000 מגה. עדיין לא קורה כלום, וצריך לתכנן ניקוי של ענפים וקובצי נתונים ישנים. את הניקוי מתכנן שרשור התפעול, והוא נעשה רק אחרי אישור." + (b?.old ? ` ${b.old} מתוך ${b.all} ענפים בלי שינוי יותר מ-30 יום.` : ""), raw: "repository size" }) : null;
let repoMb = 0;
async function repoSize() {
  if (!E.GITHUB_TOKEN || !E.GITHUB_REPOSITORY) return unread("גודל מאגר הקוד לא נבדק (חסר מפתח)", "GitHub: no GITHUB_TOKEN/GITHUB_REPOSITORY");
  const r = await get("https://api.github.com/repos/" + E.GITHUB_REPOSITORY, { headers: { Authorization: `Bearer ${E.GITHUB_TOKEN}`, accept: "application/vnd.github+json" } }), kb = r.ok ? (await r.json()).size : 0;
  if (!(kb > 0)) throw new Error("GitHub HTTP " + r.status);
  repoMb = Math.round(kb / 1024);
  console.log(`repository: ${repoMb} MB`);
  read.add("repo");
}

// how many branches are old: every branch with the date of its last commit, 100 a call (24.12.2026: 565 branches, and the list read the first 100).
// A count only: nothing is deleted without Dudu's word, and hundreds of names help nobody
const KEEP = new Set(["main", "next", "data-status", "gh-pages", "flashes", "guard-baseline", "ui-baseline", "inspect-output", "seo-data", "seo-track", "own-data", "zombie-data", "web-watch", "seo-auto", "catalog-data"]);
export const oldBranches = (all, now) => all.filter(b => !KEEP.has(b.name) && now - Date.parse(b.at) > 30 * 86400e3);
async function staleBranches() {
  const pick = E.STALE_BRANCHES;
  if (!DRY && (pick === "no" || (pick !== "yes" && new Date().getUTCDate() !== 1))) return;
  if (!E.GITHUB_TOKEN || !E.GITHUB_REPOSITORY) return;
  const [owner, name] = E.GITHUB_REPOSITORY.split("/"), all = [];
  const query = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){refs(refPrefix:"refs/heads/",first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{name target{... on Commit{committedDate}}}}}}`;
  for (let after = null, i = 0; i < 50; i++) {
    const r = await get("https://api.github.com/graphql", { method: "POST", headers: { Authorization: `Bearer ${E.GITHUB_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { owner, name, after } }) }).then(r => r.json());
    const refs = r.data?.repository?.refs; if (!refs) throw new Error("GitHub GraphQL: " + String(r.errors?.[0]?.message || r.message).slice(0, 80));
    all.push(...refs.nodes.map(n => ({ name: n.name, at: n.target?.committedDate })));
    if (!refs.pageInfo.hasNextPage) break;
    after = refs.pageInfo.endCursor;
  }
  stale = { all: all.length, old: oldBranches(all, Date.now()).length };
  console.log(`branches: ${stale.all}, ${stale.old} with no commit in 30 days`);
}

const toLive = (text, silent) => E.INFRA_REPORT && E.INFRA_FLASHED === "1" ? null : flash("infra", silent ? "info" : "alert", text);   // INFRA_FLASHED=1: site-smoke.mjs already put it on /live
async function telegram(text, silent = false) {
  if (DRY || !E.TELEGRAM_BOT_TOKEN) { console.log("[telegram]\n" + text); return DRY; }
  const r = await fetch(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: E.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, disable_notification: silent }) });
  if (!r.ok) console.log("telegram failed", r.status);
  return r.ok;
}

// 🔴 when a service users need is down, 🟠 when a quota nears its limit; the monthly branch list is 🔵, silent
const alertText = () => msg({ kind: problems.some(p => p.urgent) ? "urgent" : "today", area: "site",
  title: problems.some(p => p.id === "store") ? "האפליקציה לא נמצאת ב-Google Play" : problems.every(p => p.id === "read") ? "בדיקה יומית לא הצליחה לקרוא את הנתון שלה" : "שירות באתר או מכסה דורשים תשומת לב",
  text: problems.map(p => "• " + esc(p.he)).join("\n"),
  what: problems.some(p => p.urgent) ? 'לכתוב בשרשור "תפעול, בוטים ומייל", ואבדוק.' : "כרגע אין תקלה. כדאי לדעת לפני שהשירות ייחסם; אם זה נמשך כמה ימים, לכתוב בשרשור \"תפעול, בוטים ומייל\".",
  raw: problems.map(p => p.raw).filter(Boolean).join(" · ") });
const noticeText = () => msg({ kind: "info", area: "bots", title: "🧹 תחזוקה חודשית: ענפים ישנים במאגר הקוד",
  text: `${stale.old} מתוך ${stale.all} ענפים בלי שינוי יותר מ-30 יום. הם לא מפריעים לכלום. ניקוי נעשה בשרשור התפעול, ורק אחרי אישור.${repoMb ? ` גודל המאגר: ${repoMb} מגה מתוך 1,000 ש-GitHub ממליץ עליהם.` : ""}` });

// send what was found, through the alert router (alert.mjs) with the direct send as its fallback: the alert (infra:<ids>, critical when a
// service is down, else day) rings; the monthly branch list (infra-branches) is a silent notice for the Sunday summary, and a repository that grew
// too big (infra-repo) a quiet message on Sundays
async function route(level, key, text, silent) {
  await toLive(text, silent);
  let router = null; try { router = await import("./alert.mjs"); } catch { /* direct below */ }
  if (!router) return telegram(text, silent);
  const run = E.GITHUB_SERVER_URL && E.GITHUB_RUN_ID ? `${E.GITHUB_SERVER_URL}/${E.GITHUB_REPOSITORY}/actions/runs/${E.GITHUB_RUN_ID}` : "";
  return !!(await router.alert(level, key, text, run, { today: silent ? "silent" : "loud", legacy: () => telegram(text, silent) })).delivered;
}
async function deliver({ alert, notice, key, level }) {
  if (alert) {
    const sent = await route(level || "day", key || "infra:site", alert, false);
    process.exit(sent ? 0 : 1);   // alert delivered: finish green so GitHub does not also mail "workflow failed"
  }
  if (notice) await route(level || "summary", key || "infra-branches", notice, true);
  console.log("all clear");
}

async function selftest() {
  let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } };
  const v = (mode, auto, days) => { const x = sslVerdict({ mode, auto, days }); return x ? (x.urgent ? "now" : "day") : "ok"; };
  ok(v("full", false, 200) === "ok" && v("full", false, 3) === "ok" && v("full", false, -1) === "ok", "pinned full: GitHub's certificate does not matter, not even after its end");
  ok(v("full", true, 200) === "ok" && v("full", true, 29) === "day" && v("full", true, -1) === "day", "automatic mode: told once the certificate is near its end");
  ok(v("strict", false, 60) === "ok" && v("strict", false, 20) === "day" && v("strict", true, 0) === "day" && v("strict", false, -1) === "now", "strict: told 3 weeks before, at once when it ended");
  ok(v("flexible", false, 60) === "now" && v("off", false, 60) === "now" && v("origin_pull", false, -1) === "now", "no encryption to the origin, or a stricter mode with no certificate: at once");
  ok(/בעוד 16 ימים/.test(sslVerdict({ mode: "full", auto: true, days: 16 }).he) && sslVerdict({ mode: "strict", auto: false, days: 5 }).id === "ssl", "the text says how many days are left");
  const { WANT } = await import("./edge-settings.mjs"), T = "Ab1_".repeat(10), asked = [];
  const cfFake = (o = {}) => async (u, q) => { asked.push(q.headers.Authorization); const p = u.split("/zones")[1];
    return { status: o.status || 200, json: async () => ({ success: !o.status, result: p.startsWith("?") ? [{ id: "z1" }] : p.endsWith("/routes") ? [{ id: "a", pattern: "luchit.app/*", script: "luchit-og", request_limit_fail_open: !!o.open }, ...(o.bare ? WANT.noWorker.map(pattern => ({ pattern })) : [])]
      : { value: p.endsWith("/ssl") ? "full" : o.auto || "custom" } }) }; };
  let z = await zoneState(`curl "https://api.cloudflare.com/client/v4/user/tokens/verify" \\\n -H "Authorization: Bearer ${T}"\n`, cfFake({ auto: "auto" }));
  ok(z.mode === "full" && z.auto === true && z.off.length === WANT.noWorker.length + 2 && asked.every(a => a === "Bearer " + T), "the zone is read with the key taken out of the pasted test command, and what differs is listed");
  ok(/ייעצר/.test(edgeVerdict(z.off, true).he) && /מנצלים/.test(edgeVerdict(z.off, true).he) && !/ההצפנה/.test(edgeVerdict(z.off, true).he) && /ההצפנה/.test(edgeVerdict(z.off, false).he), "the encryption mode is told once, not by both findings");
  z = await zoneState(T, cfFake({ open: true, bare: true })); ok(z.auto === false && !z.off.length && edgeVerdict(z.off, false) === null, "all as edge.json says: nothing to tell");
  ok(WANT.settings.ssl === "full" && WANT.settings.ssl_automatic_mode === "custom", "edge.json keeps both settings the encryption finding reads");
  const why = async o => { try { await zoneState(T, cfFake(o)); return "none"; } catch (e) { return e.refused ? "refused" : "again"; } };
  ok(await why({ status: 403 }) === "refused" && await why({ status: 502 }) === "again", "a refused key is said at once; Cloudflare's own error is tried again");
  ok(share(83999, CF_DAILY_LIMIT) === "83% מהמכסה החינמית" && !/\d{3}/.test(line(83999, CF_DAILY_LIMIT) + line(5, BREVO_DAILY_LIMIT)) && /^over/.test(line(80000, CF_DAILY_LIMIT)) && /^under/.test(line(239, BREVO_DAILY_LIMIT)), "the public log and the message hold a share, never a count");
  ok(storeSays(404, "") === "gone" && storeSays(200, "x " + PKG + " y") === "up" && storeSays(200, "consent page") === "unclear" && storeSays(429, "") === "unclear" && storeSays(503, PKG) === "unclear", "the store page: gone only by a 404, and a page that is not ours is not read as gone");
  const g = (date, actionType, requests) => ({ dimensions: { date, actionType }, sum: { requests } });
  ok(kvPeak([g("d1", "read", 50000), g("d1", "write", 300), g("d1", "write", 250), g("d2", "write", 100), g("d2", "list", 540)]).join() === "550,1000" && kvPeak([g("d1", "read", 90000), g("d1", "write", 100)]).join() === "90000,100000" && /^under/.test(line(...kvPeak([]))) && /^under/.test(line(...kvPeak([g("d1", "other", 9e9)]))), "storage: each kind against its own limit, per day, and the fullest is told");
  ok(repoSays(391) === null && /700 מגה/.test(repoSays(700)) && /^<b>🔵/.test(repoSays(700)) && repoSays(900, false) === null && !/ענפים בלי/.test(repoSays(700)) && /120 מתוך 121 ענפים בלי שינוי/.test(repoSays(700, true, { all: 121, old: 120 })), "the repository: told from 700 MB, once a week and quietly, with the month's count of old branches when that day is the 1st");
  const src = fs.readFileSync(new URL("../../worker/api/worker.js", import.meta.url), "utf8"), words = [...src.slice(src.indexOf("async function mailHealth"), src.indexOf("async function health")).matchAll(/"(\w+)"(?=[;: ])/g)].map(m => m[1]);
  ok(["refused", "list", "off", "ok", "unreachable"].every(w => words.includes(w)) && Object.keys(MAIL_HE).every(w => words.includes(w)), "the sign-up Worker's own words are the ones read here: " + words.join());
  const now = Date.parse("2026-12-24T00:00:00Z"), at = d => new Date(now - d * 86400e3).toISOString();
  ok(oldBranches([{ name: "main", at: at(90) }, { name: "a", at: at(31) }, { name: "b", at: at(29) }, { name: "c", at: undefined }], now).map(b => b.name).join() === "a", "old: over 30 days, not a branch the bots keep, not one with no date");
  const { LABELS } = await import("./alert.mjs");
  ok([...READS.filter(id => id !== "repo"), "read"].every(id => LABELS.infra.ids[id]) && LABELS["infra-repo"], "every finding here has its Hebrew name in the router");
  console.log(bad ? `infra-watch selftest: ${bad} of ${n} checks FAILED` : `infra-watch selftest ok (${n} checks)`);
  process.exit(bad ? 1 : 0);
}

if (process.argv.includes("--selftest")) await selftest();
if (E.INFRA_REPORT) {   // fallback in Site smoke test: the report the infra job handed over was not sent by site-smoke.mjs
  let report = {}; try { report = JSON.parse(E.INFRA_REPORT) || {}; } catch (e) { console.log("unreadable INFRA_REPORT:", e.message); process.exit(1); }
  await deliver(report);
} else {
  for (const [step, name] of [[liveness, "שירות ההרשמה"], [mailKey, "המפתח של שירות ההרשמה"], [store, "דף האפליקציה ב-Google Play"], [cloudflareQuota, "המכסות היומיות ב-Cloudflare"], [brevoQuota, "מכסת המיילים היומית"], [repoSize, "גודל מאגר הקוד"], [edge, "ההגדרות ב-Cloudflare"], [staleBranches, "ספירת הענפים"]]) {
    try { await retry(step); } catch (e) { unread(`בדיקה אחת לא רצה עד הסוף, גם בניסיון שני (${name}): ${he(e.message)}`, `${step.name}: ${String(e.message).slice(0, 100)}`); }
  }
  const big = repoSays(repoMb, new Date().getUTCDay() === 0, stale);
  const report = problems.length ? { alert: alertText(), key: "infra:" + [...new Set(problems.map(p => p.id))].sort().join("+"), level: problems.some(p => p.urgent) ? "critical" : "day" }
    : big ? { notice: big, key: "infra-repo", level: "summary" } : stale?.old ? { notice: noticeText(), key: "infra-branches", level: "summary" } : {};
  // everything was read and is fine: the open infra items close (the router tells each announced one "חזר לתקין"); a reading that failed is a
  // finding of its own and leaves them open, since this run cannot say they ended
  const done = [...(!problems.length && READS.every(x => read.has(x)) ? ["infra:"] : []), ...(read.has("repo") && repoMb < REPO_MB ? ["infra-repo"] : [])];
  if (done.length) {
    let router = null; try { router = await import("./alert.mjs"); } catch { /* nothing to close without it */ }
    if (router?.resolve) try { await router.resolve(done); } catch { /* the morning ledger still shows them open */ }
  }
  if (!done.includes("infra:")) console.log(`open infra alerts stay open${READS.every(x => read.has(x)) ? "" : ": not read this run: " + READS.filter(x => !read.has(x)).join(", ")}`);
  if (E.INFRA_HANDOFF === "1") {
    console.log(report.alert || report.notice || "all clear: nothing to hand over");
    const line = report.alert || report.notice ? `report=${JSON.stringify(report)}\n` : "";   // one line: JSON escapes the newlines
    if (line && E.GITHUB_OUTPUT) fs.appendFileSync(E.GITHUB_OUTPUT, line);
  } else await deliver(report);
}
