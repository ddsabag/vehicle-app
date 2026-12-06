// Weekend audit 5-6.12.2026 (measurement thread, probe-perf branch only, never main): raw reads that let the KPI file, the live goals' first
// road redraw (6.12) and the event pipeline be checked against an independent count. The Worker's code is taken from main (W_JS) only for its
// GA4, Cloudflare and KV readers and the goals engine; every count below is a plain GA4 or Cloudflare query of its own, so the check does not
// reuse /live's formulas. Read-only everywhere (Workers KV through Cloudflare's API, nothing written). The output is encrypted with
// .github/seo-data.pub.pem; the log says only which part answered and how long it took. A run: a new last line in .github/audit1205-run.txt.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env;
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const NAMES = ["report", "REAL", "APP", "actsGet", "cfQuery", "ilDay", "addDays", "goalRows", "goalSide", "goalsGet", "gTick", "gView", "collect"];
const have = NAMES.filter(n => new RegExp("(?:const|let|function)\\s+" + n + "\\b").test(WJS));
const src = WJS.replace("export default", "const _default =") + "\nexport { " + have.join(", ") + " };\n";
const tmp = E.W_TMP || "/tmp/audit1205-worker.mjs";
fs.writeFileSync(tmp, src);
const toml = fs.existsSync(E.W_TOML || "") ? fs.readFileSync(E.W_TOML, "utf8") : "";
const tv = (k, dflt) => (new RegExp("^" + k + '\\s*=\\s*"([^"]+)"', "m").exec(toml) || [0, dflt])[1];
const rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
const cf = p => fetch("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
let ns = null;
const nsId = async () => ns ??= ((await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || []).find(x => x.title === "luchit-alerts")?.id || "";
const ALERTS = {
  get: async (k, type) => { const id = await nsId(); if (!id) return null; const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); if (r.status === 404) return null; if (!r.ok) throw new Error("kv " + r.status); return type === "json" ? r.json() : r.text(); },
  put: async () => {}, delete: async () => {}, list: async () => ({ keys: [] }),
};
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", ""), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", ""),
  GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
const W = await import(tmp);
const out = { generated: new Date().toISOString(), exported: have, parts: {}, ms: {} };
const part = async (name, fn) => { const t = Date.now(); try { out.parts[name] = await fn(); out.ms[name] = Date.now() - t; console.log(name, "ok", out.ms[name], "ms"); }
  catch (e) { out.parts[name] = { error: String(e.message || e).replace(/[A-Za-z0-9_-]{20,}/g, "***").slice(0, 400) }; out.ms[name] = Date.now() - t; console.log(name, "failed", String(e.message || e).replace(/\d/g, "#").slice(0, 120)); } };
const today = W.ilDay(Date.now()), yday = W.addDays(today, -1), FROM = "2026-11-01", LAUNCH = "2026-10-18";
out.today = today; out.yday = yday;
const rows = r => r.map(x => [...(x.dimensionValues || []).map(v => v.value), ...x.metricValues.map(v => +v.value)]);
const inList = (f, vs) => ({ filter: { fieldName: f, inListFilter: { values: vs } } }), eq = (f, v) => ({ filter: { fieldName: f, stringFilter: { value: v } } });
const and = (...x) => ({ andGroup: { expressions: x } });

// W1. the goals state as the Worker keeps it, Dudu's answers, the revenue line, the board marks (KV, read only)
await part("kvGoals", () => ALERTS.get("lv:goals", "json"));
await part("kvGoalsErr", () => ALERTS.get("lv:goals:err", "json"));
await part("kvActs", () => W.actsGet ? W.actsGet(env) : null);
await part("kvRev", () => ALERTS.get("lv:rev", "json"));
// W1. the goals engine's own weekly rows from the launch to the week 29.11-5.12 so far (yesterday), as goalsTick builds them on Sunday
await part("gRows", async () => { const g = await W.goalRows(env, LAUNCH, "2026-11-29", null, yday); await W.goalSide(env, today, g.rows, "2026-11-29"); return g; });
// W1. independent counts: every event by day, platform and country (REAL = web or IL is applied by the reader), and new users by day
await part("evDay", () => W.report(env, { dateRanges: [{ startDate: FROM, endDate: yday }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "countryId" }, { name: "eventName" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], limit: 100000 }).then(rows));
await part("newUsers", () => W.report(env, { dateRanges: [{ startDate: LAUNCH, endDate: yday }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "countryId" }],
  metrics: [{ name: "newUsers" }, { name: "totalUsers" }], limit: 20000 }).then(rows));
await part("failKind", () => W.report(env, { dateRanges: [{ startDate: FROM, endDate: yday }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "customEvent:kind" }, { name: "customEvent:why" }],
  metrics: [{ name: "eventCount" }], dimensionFilter: and(W.REAL, eq("eventName", "lookup_failed")), limit: 20000 }).then(rows));
await part("durDay", () => W.report(env, { dateRanges: [{ startDate: FROM, endDate: yday }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "customEvent:dur" }],
  metrics: [{ name: "eventCount" }], dimensionFilter: and(W.REAL, eq("eventName", "car_lookup")), limit: 20000 }).then(rows));
// app devices per whole week (users do not add up across days), four weeks to 28.11 and the week so far
{ const wk = ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"].map(s => ({ startDate: s, endDate: W.addDays(s, 6) }));
  await part("appWeekUsers", () => W.report(env, { dateRanges: wk, metrics: [{ name: "totalUsers" }, { name: "newUsers" }], dimensionFilter: W.APP }).then(rows));
  await part("appWeekUsersNow", () => W.report(env, { dateRanges: [{ startDate: "2026-11-29", endDate: yday }], metrics: [{ name: "totalUsers" }, { name: "newUsers" }], dimensionFilter: W.APP }).then(rows)); }

// W2. every event by app version and platform (35 days): what each version emits, to compare with the code's track() calls
await part("evVer", () => W.report(env, { dateRanges: [{ startDate: "35daysAgo", endDate: "yesterday" }], dimensions: [{ name: "platform" }, { name: "appVersion" }, { name: "eventName" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: W.REAL, limit: 20000 }).then(rows));
await part("appVerDay", () => W.report(env, { dateRanges: [{ startDate: "2026-11-25", endDate: yday }], dimensions: [{ name: "date" }, { name: "appVersion" }],
  metrics: [{ name: "totalUsers" }, { name: "newUsers" }], dimensionFilter: W.APP, limit: 5000 }).then(rows));
// 6.12 day-14 read of 1.39 (release-139-d7.md): the weeks 22-28.11 and 29.11-5.12 by platform, app version and event, and the save and share events by their "from"
const D14 = [{ startDate: "2026-11-22", endDate: "2026-11-28" }, { startDate: "2026-11-29", endDate: "2026-12-05" }];
await part("d14Ver", () => W.report(env, { dateRanges: D14, dimensions: [{ name: "platform" }, { name: "appVersion" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: W.REAL, limit: 20000 }).then(rows));
await part("d14From", () => W.report(env, { dateRanges: D14, dimensions: [{ name: "platform" }, { name: "appVersion" }, { name: "eventName" }, { name: "customEvent:from" }], metrics: [{ name: "eventCount" }],
  dimensionFilter: and(W.REAL, inList("eventName", ["car_save", "first_save", "car_unsave", "shared_next_check", "compare_open", "share", "share_open"])), limit: 5000 }).then(rows));
// W2. install attribution: new Android devices in Israel by their first source, medium, campaign and the store link's utm_content
await part("attrib", () => W.report(env, { dateRanges: [{ startDate: FROM, endDate: yday }], dimensions: [{ name: "date" }, { name: "firstUserSource" }, { name: "firstUserMedium" }, { name: "firstUserCampaignName" }, { name: "firstUserManualAdContent" }],
  metrics: [{ name: "newUsers" }], dimensionFilter: W.APP, limit: 20000 }).then(rows));
// W2. the site's install clicks by tag and source (honest from 2.12 ~04:10 UTC), and the site's visits by operating system per day (Cloudflare)
await part("webInstall", () => W.report(env, { dateRanges: [{ startDate: "2026-11-25", endDate: yday }], dimensions: [{ name: "date" }, { name: "customEvent:via" }, { name: "customEvent:src" }],
  metrics: [{ name: "eventCount" }], dimensionFilter: and(eq("platform", "web"), eq("eventName", "web_install_click")), limit: 5000 }).then(rows));
await part("webFunnelSrc", () => W.report(env, { dateRanges: [{ startDate: "2026-11-25", endDate: yday }], dimensions: [{ name: "date" }, { name: "customEvent:src" }, { name: "eventName" }],
  metrics: [{ name: "eventCount" }], dimensionFilter: and(eq("platform", "web"), inList("eventName", ["web_visit", "car_lookup", "web_install_click", "web_hint_click", "home_sheet", "link_landing"])), limit: 20000 }).then(rows));
await part("cfOsDay", async () => { const o = {}; for (let d = "2026-11-25"; d <= yday; d = W.addDays(d, 1)) { const g = await W.cfQuery(env, d, "userAgentOS", 20, d); o[d] = g ? g.map(x => [x.dimensions.userAgentOS, Math.round(x.sum.visits), x.count]) : null; } return o; });
await part("cfOs28", () => W.cfQuery(env, W.addDays(today, -28), "userAgentOS", 20, yday).then(g => g && g.map(x => [x.dimensions.userAgentOS, Math.round(x.sum.visits), x.count])));
// W2. alerts: every app event whose name holds "alert" or "notif", with the on/off switch, the kind and the answer, by day since the launch
await part("alertsEv", () => W.report(env, { dateRanges: [{ startDate: LAUNCH, endDate: yday }], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "customEvent:on" }, { name: "customEvent:kind" }, { name: "customEvent:res" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: and(W.APP, { orGroup: { expressions: [{ filter: { fieldName: "eventName", stringFilter: { matchType: "CONTAINS", value: "alert" } } }, { filter: { fieldName: "eventName", stringFilter: { matchType: "CONTAINS", value: "notif" } } }] } }), limit: 20000 }).then(rows));
await part("alertsDev", () => W.report(env, { dateRanges: [{ startDate: LAUNCH, endDate: yday }], dimensions: [{ name: "eventName" }, { name: "customEvent:on" }],
  metrics: [{ name: "totalUsers" }, { name: "eventCount" }], dimensionFilter: and(W.APP, { orGroup: { expressions: [{ filter: { fieldName: "eventName", stringFilter: { matchType: "CONTAINS", value: "alert" } } }, { filter: { fieldName: "eventName", stringFilter: { matchType: "CONTAINS", value: "notif" } } }] } }), limit: 500 }).then(rows));
await part("activeApp28", () => W.report(env, { dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }], metrics: [{ name: "totalUsers" }, { name: "activeUsers" }], dimensionFilter: W.APP }).then(rows));

const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/audit.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "local") + "\n");
console.log("written, encrypted; parts with errors:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
