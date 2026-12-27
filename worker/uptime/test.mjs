// Offline test of luchit-uptime (worker/uptime/worker.js): probes, paging, observe mode, reminders, recovery, the mail morning ring,
// the GitHub heartbeat watch, one KV write per tick and the /health whitelist. Mocked fetch, KV and clock (timers run 100x faster);
// a stub cloudflare:email module. The Worker is loaded as a data: URL, so any Node 20+ reads it as ESM.
//   node worker/uptime/test.mjs
import fs from "node:fs";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
  return s === "cloudflare:email" ? { url: "data:text/javascript,export class EmailMessage { constructor(f, t, r) { this.raw = r; } }", shortCircuit: true } : next(s, c);
}`));
const src = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const w = (await import("data:text/javascript," + encodeURIComponent(src))).default;
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (f, t, ...a) => realTimeout(f, (t || 0) / 100, ...a);

const RealDate = Date;
let clock = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
const T = s => RealDate.parse(s), M = 6e4, H = 36e5;
const enc = s => (typeof s === "string" ? new TextEncoder().encode(s) : s);
const HB = "https://raw.githubusercontent.com/ddsabag/vehicle-app/alert-state/heartbeat.json";
const OKPAGE = ["<!doctype html><html><head>", '<input id="pl', 'ate" type="text">', "</body></html>"];   // the marker split across chunks
let gh = { runs: {}, calls: [], sent: [], status: 0 };
// the daily bots whose run name carries the cron line (22.12.2026): a run given here by its time only is a run of that line
const LAUNCH = ["0 4 * * *", "0 5 * * *", "30 11 * * *"];   // the magazine's launch bot ran on time unless a test sets its runs, like the ministry pulse
const LINE = { "app-guardian.yml": "37 1 * * *", "ui-guardian.yml": "17 2 * * *", "seo-data.yml": "30 3 * * *", "data-truth.yml": "47 4 * * *", "catalog.yml": "20 9 * * *" };
let site, tg, chk, mails, brevo, hb, hbReads, tgDown, tgCode, chkCodes, homeHits, pulled, cancels, logs;
const reset = () => { site = { home: { status: 200, chunks: OKPAGE }, api: { status: 302, loc: "https://luchit.app/magazine/?subscribed=expired" } }; hb = undefined; tgDown = false; tgCode = 0; chkCodes = []; };
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  if (u.startsWith("https://api.telegram.org/")) {
    if (u.includes("/getChat?")) { chk++; ok(u.endsWith("?chat_id=SECRET"), "getChat names the chat"); return new Response("{}", { status: chkCodes.shift() || (tgDown ? 401 : 200) }); }
    tg.push(JSON.parse(o.body)); return new Response("{}", { status: tgCode || (tgDown ? 500 : 200) });
  }
  if (u.startsWith("https://api.github.com/")) {   // the backup clock: runs list and dispatch
    ok(o.headers?.authorization === "Bearer GHTOKEN" && /luchit-uptime/.test(o.headers?.["user-agent"] || ""), "clock calls carry the token and a user-agent");
    const m = u.match(/workflows\/([a-z-]+\.yml)\/(runs|dispatches)/);
    gh.calls.push(m ? m[1] + " " + m[2] : u);
    if (gh.status) return new Response(gh.body || "{}", { status: gh.status, headers: gh.headers || {} });
    if (m && m[1] === gh.gone) return new Response("{}", { status: 404 });
    if (m && m[2] === "dispatches") { gh.sent.push([m[1], JSON.parse(o.body)]); return new Response(null, { status: gh.dispatchStatus || 204 }); }
    // gh.runs[wf] = a created_at (one scheduled run) or a list of runs; the created>= filter as GitHub applies it, newest first
    const since = Date.parse(decodeURIComponent((u.match(/[?&]created=([^&]+)/) || [])[1] || "").replace(/^>=/, "")) || 0;
    // ministry pulse (in the clock since 27.11) ran on time unless a test sets its runs: the older checks keep their lists
    const t = m && (m[1] === "ministry-pulse.yml" && !(m[1] in gh.runs) ? new Date(since).toISOString() : m[1] === "magazine-launch.yml" && !(m[1] in gh.runs) ? LAUNCH.map(l => ({ created_at: new Date(since).toISOString(), display_title: `Magazine launch (${l})` })) : gh.runs[m[1]]), list = (Array.isArray(t) ? t : t ? [{ created_at: t }] : []).map(r => ({ event: "schedule", conclusion: "success", ...(LINE[m[1]] ? { display_title: `Bot (${LINE[m[1]]})` } : {}), ...r }));
    ok(!m || /[?&]branch=main&/.test(u) && since > 0, "a runs read is on main, since a cut-off " + u);
    return new Response(JSON.stringify({ workflow_runs: list.filter(r => Date.parse(r.created_at) >= since).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) }));
  }
  if (u.startsWith("https://api.brevo.com/")) { brevo.push(JSON.parse(o.body)); return new Response("{}", { status: 201 }); }
  if (u === HB) { hbReads++; return hb === undefined ? new Response("404: Not Found", { status: 404 }) : new Response(JSON.stringify({ t: hb })); }
  const home = /^https:\/\/luchit\.app\/\?u=\d+$/.test(u); homeHits += home;
  let s = u.startsWith("https://luchit.app/api/confirm?") ? site.api : home ? site.home : null;
  if (Array.isArray(s)) s = s.length > 1 ? s.shift() : s[0];   // one answer per try
  if (!s) return new Response("unexpected", { status: 599 });
  if (s === "timeout") throw new DOMException("timed out", "TimeoutError");
  if (s === "net") throw new TypeError("fetch failed");
  if (s.loc !== undefined || s.status === 302) { ok(o.redirect === "manual", "api probe uses redirect: manual"); return new Response(null, { status: s.status, headers: s.loc ? { location: s.loc } : {} }); }
  let i = 0;
  return new Response(new ReadableStream({ pull(c) { if (i < (s.chunks || []).length) { pulled++; c.enqueue(enc(s.chunks[i++])); } else c.close(); }, cancel() { cancels++; } }), { status: s.status });
};
function KV(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return { m, puts: 0, dels: 0, fail: false,
    async get(k, t) { if (this.fail) throw new Error("kv down"); const v = m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; },
    async put(k, v) { this.puts++; m.set(k, v); },
    async list({ prefix }) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; },
    async delete(k) { this.dels++; m.delete(k); } };
}
const log = console.log;
let n = 0, bad = 0;
function ok(c, m) { n++; if (!c) { bad++; log("FAIL " + m); } }
async function tick(env, at) {
  clock = at; tg = []; chk = 0; homeHits = 0; mails = []; brevo = []; hbReads = 0; pulled = 0; cancels = 0; logs = [];
  const p0 = env.ALERTS?.puts || 0;
  console.log = (...a) => logs.push(a.join(" "));
  try { await w.scheduled({ scheduledTime: at, cron: "*/10 * * * *" }, env, {}); } finally { console.log = log; }
  ok(!logs.some(l => /[֐-׿]|TOKEN|SECRET/.test(l)), "logs hold no Hebrew text and no secret " + JSON.stringify(logs));
  return { tg, mails, brevo, puts: (env.ALERTS?.puts || 0) - p0, logs };
}
const U = env => JSON.parse(env.ALERTS.m.get("u"));
async function health(env, path = "/health", method = "GET") {
  const r = await w.fetch(new Request("https://luchit-uptime.example.workers.dev" + path, { method }), env);
  return { status: r.status, j: r.status === 404 ? null : await r.json() };
}
const mailEnv = () => ({ send: async m => { mails.push(m.raw); } });
const PAGE = () => ({ ALERTS: KV(), TELEGRAM_BOT_TOKEN: "TOKEN", TELEGRAM_CHAT_ID: "SECRET", ALERT_ROUTE: "critical", MAIL: mailEnv() });
const DAY = T("2026-10-20T09:00:00Z");   // 12:00 in Israel, not a heartbeat hour

// 0. the block is a byte-identical copy of worker/lib/alert-lib.js
{
  const lib = fs.readFileSync(new URL("../lib/alert-lib.js", import.meta.url), "utf8"), A = "// >>> alert-lib v1", B = "// <<< alert-lib v1";
  const blk = s => s.slice(s.indexOf(A), s.indexOf(B) + B.length);
  ok(src.includes(A) && blk(src) === blk(lib), "alert-lib v1 block is byte-identical to worker/lib/alert-lib.js");
}

// 1. paging mode: hello, 1 bad tick -> nothing, 2 -> one critical + email, 3rd -> nothing, recovery -> one silent line
reset();
let env = PAGE(), x;
x = await tick(env, DAY);
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && /בדיקת הזמינות פועלת/.test(x.tg[0].text) && x.puts === 1, "first tick: one silent hello, one KV write " + JSON.stringify(x.tg));
let h = await health(env);
ok(h.status === 200 && h.j.mode === "page" && h.j.armed.home && h.j.armed.api && h.j.tg === true && h.j.email === true && h.j.tick === new RealDate(DAY).toISOString(), "/health after a good tick " + JSON.stringify(h.j));
ok(JSON.stringify(Object.keys(h.j)) === '["v","mode","tick","armed","tg","email","clock"]' && h.j.clock.on === false && JSON.stringify(Object.keys(h.j.armed)) === '["home","api"]' && h.j.v === "uptime-1", "/health field whitelist");
ok((await health(env, "/")).status === 404 && (await health(env, "/health", "POST")).status === 404 && (await health(env, "/u")).status === 404, "anything else -> 404");
x = await tick(env, DAY + 10 * M);
ok(x.tg.length === 0 && x.puts === 1, "healthy tick: no message");
site.home = { status: 503, chunks: ["down"] };
x = await tick(env, DAY + 20 * M);
ok(x.tg.length === 0 && x.mails.length === 0 && x.puts === 1 && U(env).probes.home.fails === 1, "1 bad tick -> nothing");
x = await tick(env, DAY + 30 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === false && /לוחית לא זמינה/.test(x.tg[0].text) && /דף הבית לא עונה כבר 10 דקות \(2 בדיקות ברצף/.test(x.tg[0].text) && /השרת החזיר קוד 503/.test(x.tg[0].text) && /👉 מה לעשות/.test(x.tg[0].text),
  "2 bad ticks -> one loud page " + JSON.stringify(x.tg));
ok(x.mails.length === 1 && /Subject: =\?UTF-8\?B\?/.test(x.mails[0]) && x.puts === 1, "page: email in parallel, one KV write");
x = await tick(env, DAY + 40 * M);
ok(x.tg.length === 0 && x.mails.length === 0 && x.puts === 1, "3rd bad tick -> nothing");
site.home = { status: 200, chunks: OKPAGE };
x = await tick(env, DAY + 50 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && /^<b>✅ בוצע · אתר<\/b>\nדף הבית חזר לעבוד אחרי 30 דקות\.\n👌 לא צריך לעשות כלום\.$/.test(x.tg[0].text) && x.mails.length === 0, "recovery -> one silent line " + JSON.stringify(x.tg));
x = await tick(env, DAY + 60 * M);
ok(x.tg.length === 0 && U(env).probes.home.fails === 0 && !U(env).probes.home.pagedAt, "after recovery: quiet, state reset");

// 2. both probes down in the same tick -> one message; a timeout and a wrong redirect are failures
site.home = "timeout"; site.api = { status: 302, loc: "https://luchit.app/magazine/?subscribed=error" };
await tick(env, DAY + 70 * M);
x = await tick(env, DAY + 80 * M);
ok(x.tg.length === 1 && /דף הבית/.test(x.tg[0].text) && /שירות ההרשמה \(\/api\)/.test(x.tg[0].text) && /האתר לא ענה בזמן/.test(x.tg[0].text) && /הפניה לא צפויה/.test(x.tg[0].text) && x.mails.length === 1,
  "two probes down -> one page, one email " + JSON.stringify(x.tg));
reset();
x = await tick(env, DAY + 90 * M);
ok(x.tg.length === 1 && /דף הבית חזר/.test(x.tg[0].text) && /שירות ההרשמה \(\/api\) חזר/.test(x.tg[0].text), "both recover -> one silent message");

// 2b. the retry 5 s later in the same tick: 503 then 200 is no failure; two failed tries are one
reset(); env = PAGE();
await tick(env, DAY);
site.home = [{ status: 503, chunks: ["down"] }, { status: 200, chunks: OKPAGE }];
await tick(env, DAY + 10 * M);
ok(homeHits === 2 && U(env).probes.home.fails === 0 && U(env).probes.home.last === "200", "first try fails, retry works -> fails 0 (" + homeHits + " home fetches)");
site.home = [{ status: 503, chunks: [] }, { status: 502, chunks: [] }];
await tick(env, DAY + 20 * M);
ok(homeHits === 2 && U(env).probes.home.fails === 1 && U(env).probes.home.last === "502", "both tries fail -> fails 1");
// a recovery line that Telegram refused is sent on the next OK tick, once; a new page drops it
site.home = { status: 503, chunks: [] };
x = await tick(env, DAY + 30 * M);
ok(x.tg.length === 1 && !!U(env).probes.home.pagedAt, "paged");
site.home = { status: 200, chunks: OKPAGE }; tgDown = true;
x = await tick(env, DAY + 40 * M);
ok(x.tg.length === 2 && U(env).probes.home.back > 0 && !U(env).probes.home.pagedAt, "recovery line refused: kept for later");
tgDown = false;
x = await tick(env, DAY + 50 * M);
ok(x.tg.length === 1 && /^<b>✅ בוצע · אתר<\/b>\nדף הבית חזר לעבוד אחרי 20 דקות\.\n👌/.test(x.tg[0].text) && x.tg[0].disable_notification === true && U(env).probes.home.back === null, "recovery line sent on the next OK tick " + JSON.stringify(x.tg));
x = await tick(env, DAY + 60 * M);
ok(x.tg.length === 0, "and only once");
site.home = { status: 503, chunks: [] }; await tick(env, DAY + 70 * M); await tick(env, DAY + 80 * M);
site.home = { status: 200, chunks: OKPAGE }; tgDown = true; await tick(env, DAY + 90 * M); tgDown = false;
site.home = { status: 503, chunks: [] }; await tick(env, DAY + 100 * M);
x = await tick(env, DAY + 110 * M);
ok(x.tg.length === 1 && /לוחית לא זמינה/.test(x.tg[0].text) && U(env).probes.home.back === null, "a new page drops a pending recovery line");
site.home = { status: 200, chunks: OKPAGE };
x = await tick(env, DAY + 120 * M);
ok(x.tg.length === 1 && /אחרי 20 דקות\.\n👌/.test(x.tg[0].text), "the next recovery is for the new outage");

// 3. reminders: one after 22.5 h at the first daytime tick, none at night; paged at night (critical rings at night)
reset(); env = PAGE();
const N0 = T("2026-10-20T22:40:00Z");   // 01:40 in Israel
await tick(env, N0);
site.api = { status: 500 };
await tick(env, N0 + 10 * M);
x = await tick(env, N0 + 20 * M);   // 23:00Z: paged
ok(x.tg.length === 1 && x.tg[0].disable_notification === false && x.mails.length === 1, "night page is loud with email");
x = await tick(env, T("2026-10-21T11:00:00Z"));
ok(x.tg.length === 0, "12 h later by day: no reminder yet");
x = await tick(env, T("2026-10-21T21:40:00Z"));   // 22.7 h, 00:40 in Israel
ok(x.tg.length === 0 && x.mails.length === 0, "22.5 h passed at night: no reminder");
x = await tick(env, T("2026-10-22T05:00:00Z"));   // 08:00 in Israel
ok(x.tg.length === 1 && /^🔁 תזכורת: זה עדיין קורה/.test(x.tg[0].text) && x.tg[0].disable_notification === false && x.mails.length === 1, "first daytime tick -> one reminder " + JSON.stringify(x.tg));
x = await tick(env, T("2026-10-22T05:10:00Z"));
ok(x.tg.length === 0, "the tick after the reminder: nothing");
x = await tick(env, T("2026-10-22T20:00:00Z"));   // 15 h after the reminder
ok(x.tg.length === 0, "no second reminder within 22.5 h");

// 4. a probe that never worked never pages
reset(); env = PAGE(); site.home = { status: 404, chunks: ["nope"] };
let sent = 0;
for (let i = 0; i < 4; i++) { x = await tick(env, DAY + i * 10 * M); sent += x.tg.filter(m => !/בדיקת הזמינות פועלת/.test(m.text)).length + x.mails.length; }
ok(sent === 0, "unarmed probe: no page in 4 bad ticks");
h = await health(env);
ok(h.j.armed.home === false && h.j.armed.api === true, "/health shows home unarmed " + JSON.stringify(h.j));

// 5. observe mode (no ALERT_ROUTE): silent "(מצב ניסיון)" only, no email
reset(); env = { ...PAGE(), ALERT_ROUTE: undefined };
await tick(env, DAY);
site.home = { status: 502, chunks: [] };
await tick(env, DAY + 10 * M);
x = await tick(env, DAY + 20 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && x.tg[0].text.startsWith("🧪 (מצב ניסיון) <b>🔴 דחוף · אתר</b>") && x.mails.length === 0 && x.brevo.length === 0, "observe: one silent trial message, no email " + JSON.stringify(x.tg));
ok((await health(env)).j.mode === "observe", "/health mode observe");
site.home = { status: 200, chunks: OKPAGE };
x = await tick(env, DAY + 30 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && x.tg[0].text.startsWith("🧪 (מצב ניסיון) <b>✅ בוצע"), "observe: recovery silent, marked as a trial");
env.ALERT_ROUTE = "silent,day";   // a list without "critical" is observe too
site.home = { status: 502, chunks: [] };
await tick(env, DAY + 40 * M); x = await tick(env, DAY + 50 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && x.mails.length === 0, "ALERT_ROUTE without critical -> observe");

// 6. no Telegram secrets: probes run and record, nothing is sent, /health tg false; Telegram down: the page is retried next tick
reset(); env = { ALERTS: KV(), ALERT_ROUTE: "critical" };
await tick(env, DAY); site.home = { status: 503, chunks: [] };
await tick(env, DAY + 10 * M); x = await tick(env, DAY + 20 * M);
h = await health(env);
ok(x.tg.length === 0 && x.puts === 1 && h.j.tg === false && h.j.email === false && h.j.armed.home, "no secrets: silent, recorded " + JSON.stringify(h.j));
reset(); env = PAGE(); delete env.MAIL;
await tick(env, DAY); site.home = { status: 503, chunks: [] }; tgDown = true;
await tick(env, DAY + 10 * M); x = await tick(env, DAY + 20 * M);
ok(x.tg.length >= 2 && !U(env).probes.home.pagedAt && U(env).tg === false && (await health(env)).j.tg === false, "Telegram down, no email path: not marked paged, tg false");
tgDown = false; x = await tick(env, DAY + 30 * M);
ok(x.tg.length === 1 && x.tg[0].disable_notification === false && !!U(env).probes.home.pagedAt && U(env).tg === true, "next tick retries the page; tg true again");
reset(); env = { ...PAGE(), BREVO_KEY: "KEYX" }; delete env.MAIL;
await tick(env, DAY); site.api = { status: 404 };
await tick(env, DAY + 10 * M); x = await tick(env, DAY + 20 * M);
ok(x.brevo.length === 1 && x.tg.length === 1, "no MAIL binding: the email goes through BREVO_KEY");

// 7. the marker: across a chunk edge (above), absent within 256 KB, early in a long body (the rest is not read)
const K64 = "x".repeat(65536);
reset(); env = PAGE();
site.home = { status: 200, chunks: [K64, K64, K64, K64, 'id="plate"'] };
await tick(env, DAY);
ok(U(env).probes.home.last === "marker" && !U(env).probes.home.armed, "marker after 256 KB -> missing");
site.home = { status: 200, chunks: [K64, K64, K64, K64.slice(0, 65536 - 10), 'id="plate"', K64] };
await tick(env, DAY + 10 * M);
ok(U(env).probes.home.last === "200", "marker ending exactly at 256 KB -> found");
site.home = { status: 200, chunks: [K64, K64, K64, K64.slice(0, 65536 - 9), 'id="plate"'] };
await tick(env, DAY + 20 * M);
ok(U(env).probes.home.last === "marker", "marker crossing the 256 KB line -> missing");
site.home = { status: 200, chunks: ['<b id="', 'plate">', ...Array(40).fill(K64)] };
await tick(env, DAY + 30 * M);
ok(U(env).probes.home.last === "200" && pulled < 6 && cancels === 1, "marker found early: the body is cancelled (" + pulled + " chunks read)");
site.home = { status: 200, chunks: ["id='plate'", 'id="Plate"'] };
await tick(env, DAY + 40 * M);
ok(U(env).probes.home.last === "marker", "only the exact bytes count");
x = await tick(env, DAY + 50 * M);
ok(/הדף נטען אבל בלי תיבת המספר/.test(x.tg[0]?.text || ""), "page text names the missing marker");

// 8. mail morning ring: by day, keys deleted; a failed ring keeps them; expired pointers are dropped quietly; the daily getChat
const seeded = (extra = {}) => KV({ u: { v: 1, tick: new RealDate(DAY - 10 * M).toISOString(), hello: true, tg: true, morning: "2026-10-19",
  probes: { home: { armed: true, fails: 0 }, api: { armed: true, fails: 0 } } }, ...extra });
reset(); env = { ...PAGE(), ALERTS: seeded({ "p:1": { c: "mail:privacy", at: "2026-10-19T23:05:00Z" }, "p:2": { c: "mail:crash", at: "2026-10-19T22:10:00Z" } }) };
x = await tick(env, T("2026-10-20T03:00:00Z"));   // 06:00 in Israel: night
ok(x.tg.length === 0 && env.ALERTS.m.has("p:1"), "no ring at night");
tgDown = true;
x = await tick(env, T("2026-10-20T05:10:00Z"));   // 08:10
ok(env.ALERTS.m.has("p:1") && env.ALERTS.m.has("p:2") && chk === 1 && U(env).tg === false && x.puts === 1, "failed ring keeps the keys");
tgDown = false;
x = await tick(env, T("2026-10-20T05:20:00Z"));
ok(x.tg.length === 1 && x.tg[0].disable_notification === false && /^<b>🟠 לטיפול היום · מייל<\/b>\n☀️ <b>פניות שהגיעו בלילה<\/b>\n• פנייה בנושא תקלה באפליקציה התקבלה ב-01:10\n• פנייה בנושא פרטיות או מחיקה התקבלה ב-02:05\n/.test(x.tg[0].text),
  "one loud ring, in time order " + JSON.stringify(x.tg));
ok(!env.ALERTS.m.has("p:1") && !env.ALERTS.m.has("p:2") && U(env).morning === "2026-10-20" && U(env).tg === true && x.puts === 1 && chk === 0, "keys deleted, getChat once a day, one KV write");
x = await tick(env, T("2026-10-20T05:30:00Z"));
ok(x.tg.length === 0 && chk === 0, "ring done: nothing more");
reset(); env = { ...PAGE(), ALERTS: seeded({ "p:1": { c: "mail:legal", at: "2026-10-19T23:05:00Z" } }) };   // a legal letter that came at night (27.12.2026)
x = await tick(env, T("2026-10-20T05:20:00Z"));
ok(x.tg.length === 1 && x.tg[0].text.includes("• פנייה בנושא מכתב משפטי (לא לענות) התקבלה ב-02:05"), "a legal letter in the morning ring " + JSON.stringify(x.tg));
reset(); env = { ...PAGE(), ALERTS: seeded() };
x = await tick(env, T("2026-10-20T05:20:00Z"));
ok(x.tg.length === 0 && U(env).morning === "2026-10-20" && U(env).tg === true && chk === 1, "no pointers: no message, the check ran");
reset(); env = { ...PAGE(), ALERTS: seeded() }; tgDown = true;
await tick(env, T("2026-10-20T05:20:00Z"));
ok(U(env).tg === false && chk === 1, "getChat 401 -> tg false at once (no deferral for luchit-mail)");
reset(); env = { ...PAGE(), ALERTS: seeded() }; chkCodes = [502];
await tick(env, T("2026-10-20T05:20:00Z"));
ok(U(env).tg === true && chk === 2, "one getChat 502 is retried: tg stays true");
// the check runs before the tick's sends: a page that Telegram refuses (chat gone) leaves tg false all night although getChat said OK
reset(); env = { ...PAGE(), ALERTS: seeded() }; site.home = { status: 503, chunks: [] };
await tick(env, T("2026-10-20T04:40:00Z")); tgCode = 400;
x = await tick(env, T("2026-10-20T05:00:00Z"));   // 08:00: the check, then the page
ok(chk === 1 && x.mails.length === 1 && U(env).tg === false, "page refused after a good getChat -> tg false");
tgCode = 0; site.home = { status: 200, chunks: OKPAGE }; tgDown = true;
await tick(env, T("2026-10-20T20:00:00Z"));   // 23:00
ok(U(env).tg === false && (await health(env)).j.tg === false, "still false at night");
// a pointer written just after the 08:00 tick rings at 08:10; over 20 -> "ועוד N"; older than 12 h -> with its date
reset(); env = { ...PAGE(), ALERTS: seeded() };
await tick(env, T("2026-10-20T05:00:00Z"));
env.ALERTS.m.set("p:9", JSON.stringify({ c: "mail:privacy", at: "2026-10-20T04:59:58Z" }));
x = await tick(env, T("2026-10-20T05:10:00Z"));
ok(x.tg.length === 1 && /• פנייה בנושא פרטיות או מחיקה התקבלה ב-07:59\n/.test(x.tg[0].text) && !env.ALERTS.m.has("p:9"), "late pointer rings on the next daytime tick " + JSON.stringify(x.tg));
const many = {}; for (let i = 0; i < 25; i++) many["p:" + i] = { c: "mail:crash", at: new RealDate(T("2026-10-19T20:00:00Z") + i * M).toISOString() };
many["p:old"] = { c: "mail:other", at: "2026-10-19T03:00:00Z" };
reset(); env = { ...PAGE(), ALERTS: seeded(many) };
x = await tick(env, T("2026-10-20T05:20:00Z"));
ok(x.tg.length === 1 && x.tg[0].text.split("\n").filter(l => l.startsWith("• ")).length === 20 && /\nועוד 6 פניות\n/.test(x.tg[0].text) && /^<b>🟠 לטיפול היום · מייל<\/b>\n☀️ <b>פניות שהגיעו בלילה<\/b>\n• פנייה התקבלה ב-19\.10 06:00\n• פנייה בנושא תקלה באפליקציה התקבלה ב-23:00\n/.test(x.tg[0].text),
  "26 pointers: 20 lines, 'ועוד 6', the old one dated " + JSON.stringify(x.tg));
ok(![...env.ALERTS.m.keys()].some(k => k.startsWith("p:")), "all listed pointers deleted");
// a mail that did not reach the inbox ("p:f:<hash>", written by luchit-mail): waits for its due time, then rings once, beside the night's own lines
const stuckAt = { c: "mail:privacy", at: "2026-10-19T11:05:00Z", due: "2026-10-20T11:05:00Z", why: "x" };
reset(); env = { ...PAGE(), ALERTS: seeded({ "p:f:aa": stuckAt, "p:3": { c: "mail:crash", at: "2026-10-19T23:05:00Z" } }) };
x = await tick(env, T("2026-10-20T05:20:00Z"));
ok(x.tg.length === 1 && !/לא עברו/.test(x.tg[0].text) && env.ALERTS.m.has("p:f:aa") && !env.ALERTS.m.has("p:3"), "before its due time a stuck mail stays out of the ring and keeps its key " + JSON.stringify(x.tg));
x = await tick(env, T("2026-10-20T11:00:00Z"));
ok(x.tg.length === 0 && env.ALERTS.m.has("p:f:aa"), "still not due: nothing");
tgDown = true; x = await tick(env, T("2026-10-20T11:10:00Z")); tgDown = false;
ok(env.ALERTS.m.has("p:f:aa"), "a failed ring keeps the stuck mail's key");
x = await tick(env, T("2026-10-20T11:20:00Z"));
ok(x.tg.length === 1 && x.tg[0].disable_notification === false && /^<b>🟠 לטיפול היום · מייל<\/b>\n📪 <b>פניות שלא עברו לג'ימייל כבר יותר מיממה<\/b>\n• פנייה בנושא פרטיות או מחיקה התקבלה ב-19\.10 14:05\n👉 מה לעשות: לענות לכתובת/.test(x.tg[0].text) && !env.ALERTS.m.has("p:f:aa"),
  "due: one loud ring with the date, the key gone " + JSON.stringify(x.tg));
reset(); env = { ...PAGE(), ALERTS: seeded({ "p:f:aa": { ...stuckAt, due: "2026-10-20T03:00:00Z" }, "p:f:bb": { c: "mail:other", at: "2026-10-19T03:00:00Z", due: "2026-10-20T03:00:00Z" }, "p:3": { c: "mail:crash", at: "2026-10-19T23:05:00Z" } }) };
x = await tick(env, T("2026-10-20T03:10:00Z"));
ok(x.tg.length === 0 && env.ALERTS.m.has("p:f:aa"), "due at night: waits for the morning");
x = await tick(env, T("2026-10-20T05:10:00Z"));
ok(x.tg.length === 1 && (x.tg[0].text.match(/🟠 לטיפול היום · מייל/g) || []).length === 1 && /☀️ <b>פניות שהגיעו בלילה<\/b>\n• פנייה בנושא תקלה באפליקציה התקבלה ב-02:05\n👉[^\n]*\n\n📪 <b>[^\n]*\n• פנייה התקבלה ב-19\.10 06:00\n• פנייה בנושא פרטיות או מחיקה התקבלה ב-19\.10 14:05\n👉/.test(x.tg[0].text)
  && ![...env.ALERTS.m.keys()].some(k => k.startsWith("p:")), "both kinds in one ring, each with its own to-do " + JSON.stringify(x.tg));
// a pointer whose read failed is neither told nor dropped: the next tick tells it (until 22.12.2026 it was deleted unread)
reset(); env = { ...PAGE(), ALERTS: seeded({ "p:4": { c: "mail:privacy", at: "2026-10-19T23:05:00Z" } }) };
{ const get = env.ALERTS.get; env.ALERTS.get = async (k, t) => { if (k === "p:4") throw new Error("kv read"); return get.call(env.ALERTS, k, t); };
  x = await tick(env, T("2026-10-20T05:10:00Z")); ok(x.tg.length === 0 && env.ALERTS.m.has("p:4"), "a failed read keeps the pointer");
  env.ALERTS.get = get; x = await tick(env, T("2026-10-20T05:20:00Z")); ok(x.tg.length === 1 && !env.ALERTS.m.has("p:4"), "and the next tick rings"); }

// 9. GitHub heartbeat: 4 checks a day, armed after first sight, over 28 h old -> one daytime alert (+ email in page mode)
reset(); env = { ...PAGE(), ALERTS: seeded() };
x = await tick(env, T("2026-10-20T05:00:00Z"));
ok(hbReads === 0, "no heartbeat read outside hours 0/6/12/18 UTC");
for (const t of ["2026-10-20T06:00:00Z", "2026-10-20T12:00:00Z", "2026-10-22T18:00:00Z"]) x = await tick(env, T(t));
ok(x.tg.length === 0 && !U(env).gh.seenAt, "heartbeat never seen (404): never alerts");
x = await tick(env, T("2026-10-22T18:10:00Z"));
ok(hbReads === 0, "one heartbeat read per hour");
hb = "2026-10-23T05:30:00Z";
x = await tick(env, T("2026-10-23T06:00:00Z"));
ok(hbReads === 1 && U(env).gh.seenAt && x.tg.length === 0, "fresh heartbeat seen: armed, quiet");
hb = undefined;   // GitHub stops; the file cannot be read either
x = await tick(env, T("2026-10-24T06:00:00Z"));   // 24.5 h: the largest real gap since the backup clock was 24.4 h
ok(x.tg.length === 0, "24.5 h: not yet");
x = await tick(env, T("2026-10-25T00:00:00Z"));   // 42.5 h, 03:00 in Israel
ok(x.tg.length === 0, "stale at night: no alert");
x = await tick(env, T("2026-10-25T06:00:00Z"));   // 08:00 in Israel (winter)
ok(x.tg.length === 1 && /הבוטים ב-GitHub לא רצו כבר יותר מיממה<\/b>\nהדופק האחרון שלהם היה ב-23\.10 08:30/.test(x.tg[0].text) && x.tg[0].disable_notification === false && x.mails.length === 1,
  "stale by day: one loud alert plus email " + JSON.stringify(x.tg));
for (const t of ["2026-10-25T12:00:00Z", "2026-10-25T18:00:00Z"]) { x = await tick(env, T(t)); ok(x.tg.length === 0, "at most once per 22.5 h (" + t + ")"); }
x = await tick(env, T("2026-10-26T06:00:00Z"));
ok(x.tg.length === 1, "next day: once more");
// weekend audit 6.12 W1-07: a heartbeat written at 07:21 UTC whose bots then stop is told the next afternoon, not after 52-59 h
reset(); env = { ...PAGE(), ALERTS: seeded() };
hb = "2026-11-30T07:21:00Z";
x = await tick(env, T("2026-11-30T12:00:00Z"));
hb = undefined;
x = await tick(env, T("2026-12-01T06:00:00Z"));
ok(x.tg.length === 0, "22.7 h after the heartbeat: not yet");
x = await tick(env, T("2026-12-01T12:00:00Z"));
ok(x.tg.length === 1 && x.mails.length === 1, "28.7 h after the heartbeat, by day: told (was 52.6 h) " + JSON.stringify(x.tg.map(m => m.text)));
reset(); env = { ...PAGE(), ALERT_ROUTE: undefined, ALERTS: seeded() };
hb = "2026-10-20T00:00:00Z";
x = await tick(env, T("2026-10-23T06:00:00Z"));
ok(x.tg.length === 1 && x.tg[0].disable_notification === true && x.tg[0].text.startsWith("🧪") && x.mails.length === 0, "observe: stale heartbeat is a silent trial line, no email");

// 10. KV: unreadable -> the tick is skipped with no write and no message; corrupt "u" -> starts over; no binding -> nothing
reset(); env = PAGE(); env.ALERTS.fail = true;
x = await tick(env, DAY);
ok(x.puts === 0 && x.tg.length === 0, "KV read fails: no write, no message");
h = await health(env);
ok(h.status === 503 && h.j.tick === null, "/health when KV fails");
reset(); env = PAGE(); env.ALERTS.m.set("u", "{broken");
x = await tick(env, DAY);
ok(x.puts === 1 && U(env).v === 1 && U(env).probes.home.armed, "corrupt u -> fresh state");
reset(); env = { ...PAGE(), ALERTS: undefined };
x = await tick(env, DAY);
ok(x.tg.length === 0, "no KV binding: nothing sent");
h = await health(env);
ok(h.status === 200 && h.j.tick === null && h.j.armed.home === false, "/health without KV");

// 11. the backup clock (2.11.2026): off without a token; once an hour; starts what is late inside its hours, with its inputs; the morning
// only while today's heartbeat is missing; a refused token = one day alert per 22.5 h and no further calls; one quiet line a week
{
  const { clockDue } = await import("data:text/javascript," + encodeURIComponent(src));
  const names = (t, hbT) => clockDue(T(t), hbT ? T(hbT) : null).map(c => c.wf).join();
  ok(names("2026-11-02T03:00:00Z") === "live-watch.yml,ministry-pulse.yml,app-guardian.yml", "03:00 UTC: the dashboard watch and the app guardian " + names("2026-11-02T03:00:00Z"));
  ok(names("2026-11-02T06:50:00Z", "2026-11-01T06:52:00Z").startsWith("social-publish.yml,live-watch.yml,ministry-pulse.yml,alert-daily.yml,"), "08:50 local, heartbeat from yesterday: the morning is due " + names("2026-11-02T06:50:00Z", "2026-11-01T06:52:00Z"));
  ok(names("2026-11-02T06:40:00Z", "2026-11-01T06:52:00Z").includes("alert-daily") === false, "08:40 local: the morning is not due yet");
  ok(names("2026-11-02T06:50:00Z", "2026-11-02T06:10:00Z").includes("alert-daily") === false, "today's heartbeat: the morning is done");
  ok(names("2026-11-02T22:30:00Z", "2026-11-01T06:52:00Z") === "live-watch.yml,ministry-pulse.yml", "00:30 local: no morning at night, no posts or daily bots after 22 UTC " + names("2026-11-02T22:30:00Z", "2026-11-01T06:52:00Z"));
  ok(names("2026-11-02T20:30:00Z", "2026-11-01T06:52:00Z") === "social-publish.yml,live-watch.yml,ministry-pulse.yml", "22:30 local: posts until 22 UTC, no morning or daily bots " + names("2026-11-02T20:30:00Z", "2026-11-01T06:52:00Z"));
  ok(names("2026-11-02T12:00:00Z", "2026-11-02T06:10:00Z").split(",").length === 4 + 14 + 4, "Monday midday after the morning: four frequent, fourteen daily by the hours and the four Monday ones " + names("2026-11-02T12:00:00Z", "2026-11-02T06:10:00Z"));
  ok(!names("2026-11-02T06:29:00Z", null).includes("site-smoke") && names("2026-11-02T06:31:00Z", null).includes("site-smoke") && !names("2026-11-02T06:31:00Z", null).includes("reviews-monitor"), "the site check starts at 06:31 UTC, an hour before the morning message " + names("2026-11-02T06:31:00Z", null));
  ok(!names("2026-11-02T08:30:00Z", "2026-11-02T06:10:00Z").includes("web-watch") && names("2026-11-02T09:30:00Z", "2026-11-02T06:10:00Z").includes("web-watch"), "a daily bot waits about an hour after its slot");
}
reset(); gh = { runs: {}, calls: [], sent: [], status: 0 };
env = PAGE(); env.ALERT_ROUTE = "all"; hb = "2026-11-02T06:10:00Z";   // today's morning went out
const NOON = T("2026-11-02T12:00:00Z");
x = await tick(env, NOON);
ok(gh.calls.length === 0 && U(env).clock.at === null, "no token: the clock is off");
env.GH_DISPATCH_TOKEN = "GHTOKEN"; env.CLOCK = "off";
x = await tick(env, NOON + 10 * M);
ok(gh.calls.length === 0, "CLOCK=off: the clock is off");
delete env.CLOCK;
const DAILY = ["app-guardian", "ui-guardian", "seo-data", "own-data", "ministry-watch", "data-guard", "release-guard", "data-truth", "fuel", "site-smoke", "reviews-monitor", "web-watch", "catalog"].map(w => w + ".yml");
const ranToday = () => Object.fromEntries(DAILY.map(w => [w, "2026-11-02T09:30:00Z"]));   // after every daily slot (catalog 09:20 is the last)
gh.runs = { ...ranToday(), "social-publish.yml": "2026-11-02T12:18:00Z", "live-watch.yml": "2026-11-02T09:42:00Z", "release-watch.yml": "2026-11-01T17:40:00Z",
  "copy-audit.yml": [{ created_at: "2026-11-02T09:50:00Z", display_title: "Copy audit (41 5 * * 1)" }], "seo-daily.yml": [{ created_at: "2026-11-02T05:31:00Z", display_title: "SEO daily digest (37 3 * * 1)" }], "seo-check.yml": "2026-11-02T06:23:00Z", "explore.yml": [{ created_at: "2026-11-02T10:52:00Z", display_title: "Exploratory walk (7 3 * * 1)" }] };   // Monday 2.11: the Monday bots ran late
x = await tick(env, NOON + 20 * M);
ok(JSON.stringify(gh.sent) === JSON.stringify([["live-watch.yml", { ref: "main", inputs: { dry_run: "false" } }], ["release-watch.yml", { ref: "main", inputs: { mode: "on" } }]]), "starts only what is late, on main, with its inputs " + JSON.stringify(gh.sent));
ok(x.tg.length === 0 && U(env).clock.n === 2, "a late GitHub is counted for /health and told nowhere: there is nothing to do about it " + JSON.stringify(x.tg.map(m => m.text)));
gh.calls = []; gh.sent = [];
x = await tick(env, NOON + 30 * M);
ok(gh.calls.length === 0, "once an hour: the next ticks do not call (social publish, read on every tick, ran 12 min ago and was seen)");
gh.runs["social-publish.yml"] = "2026-11-02T11:49:00Z";
x = await tick(env, NOON + 80 * M);
ok(gh.sent.map(a => a[0]).join() === "social-publish.yml,live-watch.yml,release-watch.yml" && x.tg.length === 0, "an hour later: late ones again, no second line " + JSON.stringify(gh.sent));
h = await health(env);
ok(h.j.clock.on === true && h.j.clock.today === 5 && h.j.clock.ok === true, "/health shows the clock " + JSON.stringify(h.j.clock));
gh.calls = []; gh.sent = []; gh.status = 401;
x = await tick(env, NOON + 150 * M);
h = await health(env);
ok(gh.calls.length === 1 && gh.sent.length === 0 && x.tg.length === 0 && h.j.clock.ok === true, "a token refused in one hourly pass: no more calls in it, and nothing told yet (24.12.2026: a sound token was refused for ten minutes) " + JSON.stringify(x.tg.map(m => m.text)));
x = await tick(env, NOON + 160 * M);
ok(x.tg.length === 0 && U(env).clock.no === 1, "refused again on a tick between the hourly passes: still not told");
x = await tick(env, NOON + 210 * M);
ok(x.tg.length === 1 && /שעון הגיבוי של הבוטים לא עובד/.test(x.tg[0].text) && x.tg[0].disable_notification === false && U(env).clock.err === "refused 401", "refused in the next hourly pass too: one loud day alert by day " + JSON.stringify(x.tg.map(m => m.text)));
x = await tick(env, NOON + 270 * M);
ok(x.tg.length === 0 && U(env).clock.err === "refused 401", "refused again within 22.5 h: no second alert");
h = await health(env);
ok(h.j.clock.ok === false, "/health: clock not ok");
gh.status = 0; gh.runs = { ...ranToday() }; gh.calls = []; gh.sent = [];
hb = "2026-11-02T06:10:00Z";
x = await tick(env, T("2026-11-03T06:50:00Z"));   // 08:50 local on 3.11, heartbeat from 2.11
ok(gh.sent.map(a => a[0]).includes("alert-daily.yml") && JSON.stringify(gh.sent.find(a => a[0] === "alert-daily.yml")[1]) === '{"ref":"main","inputs":{"dry_run":"false"}}' && U(env).clock.err === null, "the morning: Alert daily started for real when today's heartbeat is missing " + JSON.stringify(gh.sent));
ok(U(env).clock.n === gh.sent.length, "a new day restarts the count");
// 3.11.2026: GitHub started no daily bot at all; the pass starts the late ones with their inputs, at most CLOCK_MAX
gh.runs = {}; gh.calls = []; gh.sent = []; hb = "2026-11-03T06:10:00Z";
x = await tick(env, T("2026-11-03T12:30:00Z"));
ok(gh.sent.length === 10 && gh.sent.every(a => a[1].ref === "main"), "a dead GitHub day: ten starts in one pass " + gh.sent.map(a => a[0]).join());
const first = gh.sent.slice();
gh.calls = []; gh.sent = [];
for (const [w] of first) gh.runs[w] = "2026-11-03T12:30:00Z";   // what the first pass started is running now
x = await tick(env, T("2026-11-03T13:30:00Z"));
const all = [...first, ...gh.sent];
ok(gh.sent.some(a => a[0] === "catalog.yml") && DAILY.every(w => all.filter(a => a[0] === w).length === 1), "the next pass starts the rest, no daily bot twice " + gh.sent.map(a => a[0]).join());
ok(JSON.stringify(all.find(a => a[0] === "data-truth.yml")[1].inputs) === '{"job":"audit","schedule":"47 4 * * *"}' && JSON.stringify(all.find(a => a[0] === "app-guardian.yml")[1].inputs) === '{"schedule":"37 1 * * *"}' && JSON.stringify(all.find(a => a[0] === "release-guard.yml")[1].inputs) === '{"mode":"on"}', "daily bots get the inputs that act as their schedule");


// 11b. the weekly and monthly bots (3.11.2026): the last slot of a cron line; due from an hour after it for 14 hours; only a run of the bot's
// own counts (not a push or pull-request run, not skipped, the magazine's data part, data truth's line); a bot seen done is not read again
{
  const { clockSlot, clockDue, counts } = await import("data:text/javascript," + encodeURIComponent(src));
  const S = (c, t) => { const v = clockSlot(c, T(t)); return v ? new Date(v).toISOString().slice(0, 16) : 0; };
  ok(S("40 4 * * 3", "2026-11-04T05:00:00Z") === "2026-11-04T04:40" && S("40 4 * * 3", "2026-11-04T04:39:00Z") === "2026-10-28T04:40", "weekly: this Wednesday's slot, or last week's before it");
  ok(S("40 4 * * 3", "2026-11-04T04:40:00Z") === "2026-11-04T04:40", "the slot minute itself counts");
  ok(S("7 7 3 * *", "2026-11-03T12:30:00Z") === "2026-11-03T07:07" && S("17 5 1-3 * *", "2026-11-04T00:00:00Z") === "2026-11-03T05:17", "monthly, a day range");
  ok(S("12,42 * * * *", "2026-11-03T12:50:00Z") === "2026-11-03T12:42" && S("17 1 * * 7", "2026-11-03T12:00:00Z") === "2026-11-01T01:17", "a minute list; weekday 7 is Sunday");
  ok(S("0 6 1 * 1", "2026-11-03T12:00:00Z") === "2026-11-02T06:00", "day of month and weekday both set: either one (cron)");
  ok(S("*/10 * * * *", "2026-11-03T12:00:00Z") === 0 && S("40 4 * *", "2026-11-03T12:00:00Z") === 0, "an unsupported or short line is never due");
  const due = t => clockDue(T(t), T("2026-11-02T06:10:00Z")).filter(c => c.cron).map(c => c.wf + (c.wf === "data-truth.yml" ? ":" + c.inputs.job : "")).join();
  ok(due("2026-11-02T06:40:00Z") === "seo-check.yml,seo-daily.yml,explore.yml" && due("2026-11-02T06:41:00Z") === "seo-check.yml,copy-audit.yml,seo-daily.yml,explore.yml", "Monday: each from an hour after its slot " + due("2026-11-02T06:41:00Z"));
  ok(due("2026-11-02T19:35:00Z") === "copy-audit.yml" && due("2026-11-02T19:41:00Z") === "", "for 14 hours");
  ok(due("2026-11-01T02:20:00Z") === "data-truth.yml:invariants" && due("2026-11-05T08:00:00Z") === "market.yml,magazine.yml" && due("2026-11-05T08:10:00Z") === "market.yml,models.yml,magazine.yml", "Sunday's full read; Thursday the 5th: market data, models, the data article " + due("2026-11-05T08:10:00Z"));
  ok(due("2026-11-04T21:45:00Z") === "" && due("2026-11-06T09:10:00Z") === "modelstats.yml,magazine.yml", "Wednesday night: nothing (the kit draft is off); the monthly article on the 6th " + due("2026-11-06T09:10:00Z"));
  ok(due("2026-11-06T06:20:00Z") === "modelstats.yml" && due("2026-11-03T08:07:00Z") === "zombie.yml" && due("2026-11-04T05:40:00Z") === "camp-data.yml", "the 6th, the 3rd, Wednesday");
  const wk = t => clockDue(T(t), T("2026-11-02T06:10:00Z")).filter(c => c.wf === "weekly-analytics.yml").map(c => c.inputs.schedule).join();
  ok(wk("2026-11-08T07:25:00Z") === "20 6 * * 0" && wk("2026-06-07T06:25:00Z") === "20 5 * * 0", "the weekly report: only the line that is 08:xx in Israel, winter and summer");
  ok(due("2026-11-01T06:20:00Z") === "data-truth.yml:invariants,settlements.yml,data-truth.yml:deep,competitor-check.yml" && !due("2026-11-02T06:20:00Z").includes("data-truth.yml"), "the 1st: the deep audit and the competitors; not on the 2nd (GitHub's own retry) " + due("2026-11-01T06:20:00Z"));
  ok(due("2026-11-19T12:20:00Z") === "data-truth.yml:deep,data-truth.yml:deep,magazine.yml", "the 19th (a Thursday): both deep lines and the data article");
  const D = { wf: "x.yml" }, M = { wf: "magazine.yml", title: "(data)" }, W = { wf: "weekly-analytics.yml", title: "(20 6 * * 0)" };
  ok(counts(W, { event: "workflow_dispatch", display_title: "Weekly analytics report (20 6 * * 0)" }) && !counts(W, { event: "workflow_dispatch", display_title: "Weekly analytics report" }) && !counts(W, { event: "schedule", display_title: "Weekly analytics report (20 5 * * 0)" }), "a slot-checked bot: only a run of its line counts");
  ok(counts(D, { event: "schedule", conclusion: null }) && counts(D, { event: "workflow_dispatch", conclusion: "failure" }), "a scheduled or started run counts, running or failed");
  ok(!counts(D, { event: "push", conclusion: "success" }) && !counts(D, { event: "pull_request", conclusion: "success" }) && !counts(D, { event: "schedule", conclusion: "skipped" }), "a push, pull-request or skipped run does not");
  ok(counts(M, { event: "schedule", display_title: "Magazine (data)" }) && !counts(M, { event: "schedule", display_title: "Magazine (monthly)" }), "the magazine: only its data part");
}
reset(); gh = { runs: {}, calls: [], sent: [], status: 0 };
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN"; hb = "2026-11-03T06:10:00Z";
const ranAll = t => Object.fromEntries(["social-publish", "live-watch", "release-watch", "alert-daily", ...DAILY.map(w => w.slice(0, -4))].map(w => [w + ".yml", t]));
// 3.11.2026, 12:30 UTC: everything ran; site smoke's newest run is a push run (skipped) and today's scheduled one never came
gh.runs = { ...ranAll("2026-11-03T12:10:00Z"), "site-smoke.yml": [{ created_at: "2026-11-03T12:20:00Z", event: "push", conclusion: "skipped" }, { created_at: "2026-11-02T06:28:00Z" }],
  "data-truth.yml": [{ created_at: "2026-11-03T12:15:00Z", display_title: "Data truth (17 5 1-3 * *)" }, { created_at: "2026-11-03T12:16:00Z", event: "workflow_dispatch", display_title: "Data truth" }], "zombie.yml": "2026-11-03T07:40:00Z" };
x = await tick(env, T("2026-11-03T12:30:00Z"));
ok(gh.sent.map(a => a[0]).filter(w => w !== "social-publish.yml").sort().join() === "data-truth.yml,site-smoke.yml" && JSON.stringify(gh.sent.find(a => a[0] === "data-truth.yml")[1].inputs) === '{"job":"audit","schedule":"47 4 * * *"}', "a push run is not site smoke's daily run; the deep audit and a check by hand after a web deploy are not the daily audit " + JSON.stringify(gh.sent));
ok(gh.calls.includes("zombie.yml runs") && !gh.calls.includes("zombie.yml dispatches"), "the zombie ran on the 3rd: not started");
ok(gh.calls.filter(c => / runs$/.test(c)).length <= 20 && gh.calls.every(c => / (runs|dispatches)$/.test(c)), "at most 20 runs reads a pass, and no other reads");
gh.runs["data-truth.yml"] = [{ created_at: "2026-11-03T12:31:00Z", event: "workflow_dispatch", conclusion: null }, ...gh.runs["data-truth.yml"]];   // the audit the clock started, running
gh.calls = []; gh.sent = [];
x = await tick(env, T("2026-11-03T13:30:00Z"));
ok(!gh.calls.some(c => /^(app-guardian|ui-guardian|seo-data|catalog|zombie|reviews-monitor)\.yml runs/.test(c)), "a bot seen done is not read again until its next cut-off " + gh.calls.join());
ok(!gh.sent.some(a => a[0] === "data-truth.yml") && gh.calls.includes("data-truth.yml runs"), "the running audit counts, not started twice");
gh.calls = [];
x = await tick(env, T("2026-11-03T14:30:00Z"));
ok(!gh.calls.some(c => c.startsWith("data-truth")), "and it is remembered " + gh.calls.join());
// Sunday 1.11, 02:30 UTC: the weekly full read never came (the daily audit's run does not count for it); Wednesday 4.11: the campaign snapshot
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";   // a fresh KV: the clock goes back to 1.11
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-01T02:20:00Z"), "data-truth.yml": [{ created_at: "2026-11-01T02:10:00Z", event: "workflow_dispatch" }] };
x = await tick(env, T("2026-11-01T02:30:00Z"));
ok(JSON.stringify(gh.sent) === JSON.stringify([["data-truth.yml", { ref: "main", inputs: { job: "invariants", schedule: "17 1 * * 0" } }]]), "Sunday: the full read started, with its job " + JSON.stringify(gh.sent));
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-04T05:30:00Z"), "camp-data.yml": "2026-10-28T05:15:00Z" };
x = await tick(env, T("2026-11-04T05:45:00Z"));
ok(JSON.stringify(gh.sent.filter(a => a[0] !== "social-publish.yml")) === JSON.stringify([["camp-data.yml", { ref: "main", inputs: {} }]]), "Wednesday: last week's snapshot does not count " + JSON.stringify(gh.sent));
gh.calls = []; gh.sent = []; gh.runs["camp-data.yml"] = "2026-11-04T05:46:00Z";
x = await tick(env, T("2026-11-04T06:45:00Z"));
ok(!gh.sent.some(a => a[0] === "camp-data.yml") && gh.calls.includes("camp-data.yml runs"), "the next hour sees it ran: not started twice");
// the 5th: the market data ran late by itself, the model names never came; nothing for the magazine (a second run publishes the next article)
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T08:20:00Z"), "market.yml": "2026-11-05T06:30:00Z" };
x = await tick(env, T("2026-11-05T08:30:00Z"));
ok(JSON.stringify(gh.sent) === JSON.stringify([["models.yml", { ref: "main", inputs: { skip_gate: "false" } }], ["magazine.yml", { ref: "main", inputs: { part: "data", schedule: "30 5 * * 4" } }]]), "Thursday the 5th: the model names and the data article, with their inputs " + JSON.stringify(gh.sent));
ok(x.tg.length === 0, "and nothing is told");

// Sunday 8.11, 07:30 UTC (winter): GitHub ran only the gated-out 05:20 line of the weekly report, and settlements only on a push
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-08T07:20:00Z"), "weekly-analytics.yml": [{ created_at: "2026-11-08T05:25:00Z", display_title: "Weekly analytics report (20 5 * * 0)" }],
  "settlements.yml": [{ created_at: "2026-11-08T06:00:00Z", event: "push", display_title: "Settlements list update" }],
  "data-truth.yml": ["47 4 * * *", "17 1 * * 0"].map((l, i) => ({ created_at: `2026-11-08T0${6 - 3 * i}:40:00Z`, display_title: `Data truth (${l})` })) };
x = await tick(env, T("2026-11-08T07:30:00Z"));
ok(JSON.stringify(gh.sent) === JSON.stringify([["weekly-analytics.yml", { ref: "main", inputs: { schedule: "20 6 * * 0" } }], ["settlements.yml", { ref: "main", inputs: { schedule: "43 4 * * 0", dry: "false" } }]]), "Sunday: the 08:20 line of the weekly report and the settlements watch, each with its line " + JSON.stringify(gh.sent));
ok(x.tg.length === 0, "a week with late bots: still nothing to tell " + JSON.stringify(x.tg.map(m => m.text)));
gh.calls = []; gh.sent = []; gh.runs["weekly-analytics.yml"].unshift({ created_at: "2026-11-08T07:31:00Z", event: "workflow_dispatch", display_title: "Weekly analytics report (20 6 * * 0)" });
x = await tick(env, T("2026-11-08T08:30:00Z"));
ok(!gh.sent.some(a => a[0] === "weekly-analytics.yml"), "the next hour finds the clock's run of the line: not again");
// 4.11.2026: the daily cut-off is today's slot, not "no run in 20 h" (GitHub's run of 11:49 the day before held the morning's start until 07:49)
{
  const { clockDue } = await import("data:text/javascript," + encodeURIComponent(src));
  const has = (t, w) => clockDue(T(t), T("2026-11-04T06:10:00Z")).some(c => c.wf === w);
  ok(!has("2026-11-04T05:10:00Z", "release-guard.yml") && has("2026-11-04T05:30:00Z", "release-guard.yml"), "release guard (04:23) is due from 05:23, inside its hours");
  ok(!has("2026-11-04T04:50:00Z", "ministry-watch.yml") && has("2026-11-04T05:10:00Z", "ministry-watch.yml"), "ministry watch (04:07) from 05:07");
}
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";   // a fresh KV: the clock goes back to 4.11
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-04T06:20:00Z"), "camp-data.yml": "2026-11-04T05:29:00Z", "ministry-watch.yml": "2026-11-03T11:49:00Z" };
x = await tick(env, T("2026-11-04T06:30:00Z"));
ok(JSON.stringify(gh.sent) === JSON.stringify([["ministry-watch.yml", { ref: "main", inputs: { dry_run: "false" } }]]), "yesterday's late run does not count for today: started at 06:30, not 07:49 " + JSON.stringify(gh.sent));
gh.calls = []; gh.sent = []; gh.runs["ministry-watch.yml"] = "2026-11-04T06:31:00Z";
x = await tick(env, T("2026-11-04T07:30:00Z"));
ok(!gh.sent.some(a => DAILY.includes(a[0])) && gh.calls.includes("ministry-watch.yml runs"), "the next hour sees today's run: no daily bot started " + JSON.stringify(gh.sent));
gh.calls = []; gh.sent = [];
x = await tick(env, T("2026-11-04T08:30:00Z"));
ok(!gh.calls.includes("ministry-watch.yml runs"), "seen done since today's slot: not read again today");
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-04T05:20:00Z"), "camp-data.yml": "2026-11-04T05:29:00Z", "site-smoke.yml": "2026-11-04T05:45:00Z", "data-truth.yml": "2026-11-04T04:40:00Z" };
x = await tick(env, T("2026-11-04T06:30:00Z"));
ok(JSON.stringify(gh.sent.filter(a => DAILY.includes(a[0]))) === JSON.stringify([["data-truth.yml", { ref: "main", inputs: { job: "audit", schedule: "47 4 * * *" } }]]), "runs since each slot count; a run at 04:40, before the audit's 04:47 slot, does not " + JSON.stringify(gh.sent));
// 5.11.2026: live watch is started every hour while GitHub skips it (gap 50, not 75)
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "live-watch.yml": "2026-11-05T12:21:00Z" };   // the clock's own start of the last pass
x = await tick(env, T("2026-11-05T13:21:00Z"));
ok(gh.sent.some(a => a[0] === "live-watch.yml"), "an hour after the clock's start: started again " + JSON.stringify(gh.sent.map(a => a[0])));
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "live-watch.yml": "2026-11-05T12:42:00Z" };   // GitHub's own :42 run
x = await tick(env, T("2026-11-05T13:21:00Z"));
ok(!gh.sent.some(a => a[0] === "live-watch.yml"), "GitHub's run 39 min ago counts: not started");
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "ministry-pulse.yml": "2026-11-05T09:11:00Z" };   // GitHub skipped the pulse for hours
x = await tick(env, T("2026-11-05T13:21:00Z"));
ok(gh.sent.some(a => a[0] === "ministry-pulse.yml" && JSON.stringify(a[1]) === '{"ref":"main","inputs":{}}'), "ministry pulse skipped for hours: started on main " + JSON.stringify(gh.sent.map(a => a[0])));
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "ministry-pulse.yml": "2026-11-05T13:11:00Z" };   // GitHub's own :11 run
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
x = await tick(env, T("2026-11-05T13:21:00Z"));
ok(!gh.sent.some(a => a[0] === "ministry-pulse.yml"), "the pulse's own run 10 min ago counts: not started");
// 8.11.2026: social publish is read on every 10-minute tick (its slots are at :00/:15/:30 Israel; the hourly pass at :21 was 51 min late)
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-08T17:20:00Z"), "social-publish.yml": "2026-11-08T17:21:00Z" };
x = await tick(env, T("2026-11-08T17:21:00Z"));
ok(!gh.sent.some(a => a[0] === "social-publish.yml"), "the hourly pass: social publish ran now, not started");
gh.calls = []; gh.sent = [];
x = await tick(env, T("2026-11-08T17:31:00Z"));
ok(gh.calls.length === 0, "10 min later: seen 10 min ago, no read");
x = await tick(env, T("2026-11-08T17:41:00Z"));
ok(JSON.stringify(gh.sent) === JSON.stringify([["social-publish.yml", { ref: "main", inputs: { mode: "run" } }]]), "20 min later, between hourly passes: only social publish is started " + JSON.stringify(gh.sent));
ok(!gh.calls.some(c => !/social-publish/.test(c)), "and only its runs are read " + JSON.stringify(gh.calls));
gh.calls = []; gh.sent = []; gh.runs["social-publish.yml"] = "2026-11-08T22:00:00Z";
x = await tick(env, T("2026-11-08T22:31:00Z"));
ok(!gh.sent.some(a => a[0] === "social-publish.yml"), "outside its hours (05-22 UTC): not started");
// 24.12.2026: the magazine's launch bot, two lines a day: each is started when no run of that line came, and a run of the other line does not count
{
  const L = (l, t) => ({ created_at: t, display_title: `Magazine launch (launch) (${l})` }), inp = l => ["magazine-launch.yml", { ref: "main", inputs: { part: "launch", schedule: l } }];
  env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
  gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-10T05:20:00Z"), "magazine-launch.yml": [L("0 5 * * *", "2026-11-09T12:00:00Z"), L("0 4 * * *", "2026-11-10T05:10:00Z")] };
  x = await tick(env, T("2026-11-10T05:30:00Z"));
  ok(!gh.sent.some(a => a[0] === "magazine-launch.yml"), "the launch bot: not before an hour after its 05:00 line");
  gh.runs = { ...ranAll("2026-11-10T06:29:00Z"), "magazine-launch.yml": gh.runs["magazine-launch.yml"] }; gh.sent = [];
  x = await tick(env, T("2026-11-10T06:31:00Z"));
  ok(JSON.stringify(gh.sent) === JSON.stringify([inp("0 5 * * *")]), "at 06:31 it is started as the 05:00 line; yesterday's run and the 04:00 line's do not count " + JSON.stringify(gh.sent));
  gh.runs["magazine-launch.yml"].push(L("0 5 * * *", "2026-11-10T06:31:30Z")); gh.sent = [];
  gh.runs = { ...ranAll("2026-11-10T12:29:00Z"), "magazine-launch.yml": gh.runs["magazine-launch.yml"] };
  x = await tick(env, T("2026-11-10T12:31:00Z"));
  ok(JSON.stringify(gh.sent) === JSON.stringify([inp("30 11 * * *")]), "at 12:31 only the 11:30 line is started " + JSON.stringify(gh.sent));
  // 07:00 in Israel is the 04:00 line in summer: it is watched then, and in winter (06:00 in Israel) it is not
  const { clockDue: cd } = await import("data:text/javascript," + encodeURIComponent(src)), lines = t => cd(T(t), null).filter(c => c.wf === "magazine-launch.yml").map(c => c.slot).join(" | ");
  ok(lines("2027-07-06T05:31:00Z") === "0 4 * * *" && lines("2027-07-06T06:31:00Z") === "0 4 * * * | 0 5 * * *", "the launch bot in summer: the 04:00 line from 05:00, then both " + lines("2027-07-06T05:31:00Z"));
  ok(lines("2026-12-24T05:31:00Z") === "" && lines("2026-12-24T06:31:00Z") === "0 5 * * *", "in winter: only the 05:00 line, from 06:00 " + lines("2026-12-24T06:31:00Z"));
}
// 24.12.2026: a run GitHub lost (queued for good, as five on 7.12) does not count for its slot: one more is started, and only one
{
  const { lost } = await import("data:text/javascript," + encodeURIComponent(src)), at = T("2026-12-07T10:00:00Z"), Q = (min, status) => ({ status, created_at: new Date(at - min * M).toISOString() });
  ok(lost(Q(91, "queued"), at) && !lost(Q(89, "queued"), at) && !lost(Q(600, "in_progress"), at) && !lost(Q(600, "completed"), at) && !lost(Q(600), at), "lost: over 90 minutes in the queue; a run that works or ended is not");
}
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN"; hb = "2026-11-05T06:10:00Z";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "ministry-watch.yml": [{ created_at: "2026-11-05T05:31:00Z", event: "workflow_dispatch", status: "queued", conclusion: null }] };
x = await tick(env, T("2026-11-05T06:31:00Z"));
ok(!gh.sent.some(a => a[0] === "ministry-watch.yml") && !U(env).clock.seen["ministry-watch.yml"], "an hour in the queue: not started again, and not remembered as done " + JSON.stringify(U(env).clock.seen));
gh.calls = []; gh.sent = [];
x = await tick(env, T("2026-11-05T07:31:00Z"));
ok(gh.sent.filter(a => a[0] === "ministry-watch.yml").length === 1, "two hours in the queue: GitHub lost it, one more is started " + JSON.stringify(gh.sent.map(a => a[0])));
gh.calls = []; gh.sent = []; gh.runs["ministry-watch.yml"].unshift({ created_at: "2026-11-05T07:32:00Z", event: "workflow_dispatch", status: "queued", conclusion: null });
x = await tick(env, T("2026-11-05T09:31:00Z"));
ok(!gh.sent.some(a => a[0] === "ministry-watch.yml") && x.logs.some(l => /ministry-watch\.yml: 2 runs lost/.test(l)), "the second was lost too: no pile of runs " + JSON.stringify(gh.sent.map(a => a[0])));
Object.assign(gh.runs["ministry-watch.yml"][0], { status: "completed", conclusion: "success" });
x = await tick(env, T("2026-11-05T10:31:00Z"));
gh.calls = []; gh.sent = [];
x = await tick(env, T("2026-11-05T11:31:00Z"));
ok(!gh.sent.some(a => a[0] === "ministry-watch.yml") && !gh.calls.some(c => c.startsWith("ministry-watch")), "the second one ran: remembered, not read again today");
// audit 6.12 W1-03: an error other than a refused token (here GitHub answers a start with 422, as when a workflow loses the clock's
// input) marks the clock not ok after three hourly passes in a row, for Alert daily to raise; one or two passes heal by themselves
env = PAGE(); env.ALERT_ROUTE = "all"; env.GH_DISPATCH_TOKEN = "GHTOKEN";
gh.calls = []; gh.sent = []; gh.runs = { ...ranAll("2026-11-05T12:20:00Z"), "live-watch.yml": "2026-11-05T12:21:00Z" }; gh.dispatchStatus = 422;
x = await tick(env, T("2026-11-05T13:21:00Z"));
x = await tick(env, T("2026-11-05T14:21:00Z"));
h = await health(env);
ok(gh.sent.filter(a => a[0] === "live-watch.yml").length === 2 && U(env).clock.fails === 2 && h.j.clock.ok === true && h.j.clock.err === null && x.tg.length === 0,
  "a start answered 422 twice: still ok, nothing told " + JSON.stringify(U(env).clock));
x = await tick(env, T("2026-11-05T14:41:00Z"));
ok(U(env).clock.fails === 2, "a tick between hourly passes does not count a pass");
x = await tick(env, T("2026-11-05T15:21:00Z"));
h = await health(env);
ok(U(env).clock.fails === 3 && /^errors .*live-watch\.yml 422/.test(U(env).clock.err) && h.j.clock.ok === false && h.j.clock.err === "errors" && /live-watch\.yml 422/.test(h.j.clock.last)
  && x.tg.length === 0, "the third hourly pass with errors: /health shows the clock not ok, with the bot and the answer " + JSON.stringify(h.j.clock));
gh.dispatchStatus = 0;
x = await tick(env, T("2026-11-05T16:21:00Z"));
h = await health(env);
ok(U(env).clock.fails === 0 && U(env).clock.err === null && h.j.clock.ok === true && h.j.clock.err === null && h.j.clock.last === null, "a clean hourly pass clears it " + JSON.stringify(h.j.clock));
gh.status = 401;
x = await tick(env, T("2026-11-05T17:21:00Z"));
gh.status = 0;
x = await tick(env, T("2026-11-05T18:21:00Z"));
ok(U(env).clock.no === 0, "accepted again in the next pass: the count starts over");
// GitHub's hourly limit answers 403 (or 429) as well: a wait, never "make a new token"; it counts as an error, told quietly after three passes
gh.status = 403; gh.headers = { "x-ratelimit-remaining": "0" };
x = await tick(env, T("2026-11-05T19:21:00Z"));
gh.headers = {}; gh.body = '{"message":"You have exceeded a secondary rate limit"}';
x = await tick(env, T("2026-11-05T20:21:00Z"));
h = await health(env);
ok(x.tg.length === 0 && U(env).clock.no === 0 && U(env).clock.fails === 2 && h.j.clock.ok === true, "GitHub's limit twice: not a refused token, nothing told " + JSON.stringify(U(env).clock));
gh.calls = []; gh.status = 429; gh.body = "";
x = await tick(env, T("2026-11-05T21:21:00Z"));
ok(gh.calls.length === 1 && U(env).clock.err === "errors GitHub limit", "at the limit one call and no more in that pass; the third pass in a row marks the clock " + gh.calls.join());
gh.status = 401;
x = await tick(env, T("2026-11-05T22:21:00Z"));
x = await tick(env, T("2026-11-05T23:21:00Z"));
h = await health(env);
ok(h.j.clock.ok === false && h.j.clock.err === "refused", "/health: a refused token reads err refused (the Worker tells it itself) " + JSON.stringify(h.j.clock));
gh.status = 0; gh.dispatchStatus = 429; gh.runs = {}; gh.sent = [];   // the morning after, everything late: the first start meets the limit
x = await tick(env, T("2026-11-06T09:21:00Z"));
ok(gh.sent.length === 1 && U(env).clock.last === "GitHub limit", "the limit reached on a start: the other starts wait for the next pass " + gh.sent.map(a => a[0]).join());
gh.dispatchStatus = 0; gh.sent = []; gh.gone = "release-watch.yml";   // one workflow renamed on main, and the Worker still has the old list
x = await tick(env, T("2026-11-06T10:21:00Z"));
ok(gh.sent.length > 3 && !gh.sent.some(a => a[0] === gh.gone) && U(env).clock.no === 0 && /release-watch.yml 404/.test(U(env).clock.last), "a workflow that is gone: only its own entry fails, the others are started, and it is not a refused token " + gh.sent.map(a => a[0]).join() + " | " + U(env).clock.last);
gh.gone = "";
// 11c. the clock with the levels the live Worker really routes (wrangler.toml: "critical" only). Every clock test above routes them all, and so nobody
// saw until 25.12.2026 that on the live one the weekly quiet line rang, and that a refused token rang in the middle of the night
{
  const live = /^ALERT_ROUTE = "([^"]*)"/m.exec(fs.readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8"))[1], about = re => x.tg.filter(m => re.test(m.text)), KEY = /GH_DISPATCH_TOKEN/, BACK = /עובד שוב: GitHub קיבל את המפתח/;
  reset(); gh = { runs: {}, calls: [], sent: [], status: 0 };
  env = PAGE(); env.ALERT_ROUTE = live; env.GH_DISPATCH_TOKEN = "GHTOKEN"; hb = "2026-11-02T06:10:00Z";
  x = await tick(env, T("2026-11-02T12:00:00Z"));
  ok(about(/שעון הגיבוי|באיחור/).length === 0 && gh.sent.length > 3, "live levels: what the clock started for GitHub is told nowhere " + JSON.stringify(x.tg));
  ok(about(BACK).length === 0, "no refusal was told, so no end is told");
  gh.status = 401;
  x = await tick(env, T("2026-11-02T21:00:00Z")); const n1 = about(KEY).length;
  x = await tick(env, T("2026-11-02T22:00:00Z"));   // midnight in Israel
  ok(n1 === 0 && about(KEY).length === 0 && U(env).clock.err === "refused 401", "refused twice in the night: /health says so, and nothing rings");
  x = await tick(env, T("2026-11-03T06:00:00Z"));
  ok(about(KEY).length === 1 && about(KEY)[0].disable_notification === false, "at 08:00 it rings once");
  gh.status = 0;
  x = await tick(env, T("2026-11-03T07:00:00Z"));
  ok(about(BACK).length === 1 && about(BACK)[0].disable_notification === true && U(env).clock.err === null && U(env).clock.errAt === null, "a new token is taken: its end is told once, quietly " + JSON.stringify(x.tg));
  x = await tick(env, T("2026-11-03T08:00:00Z"));
  ok(about(BACK).length === 0, "and only once");
  env.ALERTS.put && await env.ALERTS.put("u", JSON.stringify({ ...U(env), clock: { ...U(env).clock, errAt: "2026-10-30T08:20:00Z", at: null } }));
  x = await tick(env, T("2026-11-03T12:00:00Z"));
  ok(about(BACK).length === 0 && U(env).clock.errAt === null, "a refusal told days ago is forgotten, not announced as repaired now");
}
// every scheduled workflow has a backup-clock entry or a reason it has none (ops deep-audit verification 22.11.2026): a new scheduled bot
// must be a choice here, not forgotten
{ const { clockSlot } = await import("data:text/javascript," + encodeURIComponent(src)), NO_BACKUP = {
    "vanished.yml": "data's twice-weekly detector; owner to decide",
    "web-deploy.yml": "a scheduled rebuild; every push deploys anyway",
  };
  const i = src.indexOf("const CLOCK = ["), blk = src.slice(i, src.indexOf("\n];", i)), inClock = new Set([...blk.matchAll(/wf:\s*"([^"]+)"/g)].map(x => x[1]));
  const dir = new URL("../../.github/workflows/", import.meta.url), sched = fs.readdirSync(dir).filter(f => /^\s*- cron:/m.test(fs.readFileSync(new URL(f, dir), "utf8")));   // a "schedule" input alone is not a schedule
  const missing = sched.filter(f => !inClock.has(f) && !NO_BACKUP[f]);
  ok(!missing.length, "every scheduled workflow is in CLOCK or in NO_BACKUP" + (missing.length ? ": " + missing.join(", ") : ""));
  const gone = [...inClock].filter(f => !sched.includes(f)).concat(Object.keys(NO_BACKUP).filter(f => !sched.includes(f)));
  ok(!gone.length, "CLOCK and NO_BACKUP name only scheduled workflows that exist" + (gone.length ? ": " + gone.join(", ") : ""));
  // an entry's line is a line of the workflow itself, and a slot-checked entry (title) is one the workflow can carry: the input "schedule",
  // the run name that holds it and the slot check (22.12.2026: a line changed on one side only would start the bot twice a day, or never)
  const CL = new Function("return [" + blk.slice(blk.indexOf("[") + 1) + "\n]")(), wrong = [];
  for (const c of CL) {
    const y = fs.readFileSync(new URL(c.wf, dir), "utf8"), lines = [...y.matchAll(/^\s*- cron:\s*"([^"]+)"/gm)].map(x => x[1]), line = c.inputs?.schedule || c.slot || c.cron;
    // site smoke's daily slot is two lines in the workflow (the 1st, the other days), so without a title the slot has to be a firing time of a line
    const at = line && !c.title && Array.from({ length: 62 }, (_, i) => clockSlot(line, T("2026-11-01T23:59:00Z") + i * 24 * H));
    if (line && !(at ? at.every(t => lines.some(l => clockSlot(l, t) === t)) : lines.includes(line))) wrong.push(`${c.wf}: no line ${line}`);
    if (!!c.title !== !!c.inputs?.schedule || (c.title && (c.title !== `(${line})` || (c.slot && c.slot !== line)))) wrong.push(`${c.wf}: title ${c.title}`);
    if (c.title && !(/^run-name:.*inputs\.schedule/m.test(y) && /^      schedule:$/m.test(y) && y.includes("slot-done.mjs"))) wrong.push(`${c.wf}: no schedule input, run name or slot check`);
  }
  ok(!wrong.length && CL.filter(c => c.title).length >= 15, "every entry's line is in its workflow, with the slot check when it has a title" + (wrong.length ? ": " + wrong.join("; ") : "")); }
log(bad ? `uptime test: ${bad} of ${n} checks FAILED` : `uptime test ok (${n} checks)`);
process.exit(bad ? 1 : 0);
