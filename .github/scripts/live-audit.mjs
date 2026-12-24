// One-off (probe-perf branch, not for main), 3.11.2026 for the measurement thread: the whole /live/data answer as the Worker builds it, plus
// rerun 1.12.2026: Dudu asked why the today view shows no full yesterday for site visits
// (12.11: the answer is now built with liveData()'s own expression, copied from main's source, so new parts such as goals and acts come along;
// for the CEO thread's phone screenshots of the current build, Dudu 12.11 "תעבור עם אמולטור על הדשבורד לייב")
// the /live/now line, so every item on the dashboard can be checked for data (Dudu's ask: "שכל דבר שנמצא בדשבורד באמת מקבל נתון"). The
// Worker's code is taken from main (W_JS), its collect() and the readers of the side branches are run here with the same secrets; Workers KV
// is read through Cloudflare's API, nothing is written. Encrypted with .github/seo-data.pub.pem; the log says only which part answered and how long it took.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env;
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const WORK = /const work = \(async \(\) => (\(\{[\s\S]*?\}\))\)\(\);/.exec(WJS);
if (!WORK) throw new Error("liveData's work line changed: update live-audit.mjs");
const src = WJS.replace("export default", "const _default =") + "\nasync function __snap(env) { return " + WORK[1] + "; }\nexport { __snap, rangeData, collect, onlineNow, realtime, report, cfQuery, ilDay, addDays, REAL, googleToken, SC };\n";
const tmp = E.W_TMP || "/tmp/live-audit-worker.mjs";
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
  put: async () => {}, list: async () => ({ keys: [] }),
};
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", "557990379"), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", "pubsite_prod_4688106336294834537"),
  GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
const W = await import(tmp);
const out = { generated: new Date().toISOString(), parts: {}, ms: {} };
const part = async (name, fn) => { const t = Date.now(); try { out.parts[name] = await fn(); out.ms[name] = Date.now() - t; console.log(name, "ok", out.ms[name], "ms"); }
  catch (e) { out.parts[name] = { error: String(e.message || e).slice(0, 400) }; out.ms[name] = Date.now() - t; console.log(name, "failed", String(e.message || e).replace(/\d/g, "#").slice(0, 120)); } };
await part("snap", () => W.__snap(env));
await part("online", () => W.onlineNow(env));
await part("kvgoals", () => ALERTS.get("lv:goals", "json"));   // 19.11: the goals state as the cron stored it, to check the re-anchor of live-60
await part("kvgoalserr", () => ALERTS.get("lv:goals:err", "json"));
// 1.12.2026 (Dudu: rework every /live screen from research and checks): can the today view compare with yesterday up to the same hour, how far
// apart are the two visit counts day by day, and is a per-minute "online now" line available. Read-only reports, encrypted with the rest.
{ const today = W.ilDay(Date.now()), yday = W.addDays(today, -1), EV = ["car_lookup", "first_open", "web_visit", "share"];
  await part("xHourly", () => W.report(env, { dateRanges: [{ startDate: "yesterday", endDate: "today" }], dimensions: [{ name: "date" }, { name: "hour" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [W.REAL, { filter: { fieldName: "eventName", inListFilter: { values: EV } } }] } }, limit: 1000 }).then(r => r.map(x => [x.dimensionValues[0].value, x.dimensionValues[1].value, x.dimensionValues[2].value, +x.metricValues[0].value])));
  await part("xCfHourly", () => W.cfQuery(env, yday, "datetimeHour", 60, today, "datetimeHour_ASC").then(g => g && g.map(x => [x.dimensions.datetimeHour, Math.round(x.sum.visits), x.count])));
  await part("xCfDaily", () => W.cfQuery(env, W.addDays(today, -14), "date", 20, yday, "date_ASC").then(g => g && g.map(x => [x.dimensions.date, Math.round(x.sum.visits), x.count])));
  await part("xGaDaily", () => W.report(env, { dateRanges: [{ startDate: "14daysAgo", endDate: "yesterday" }], dimensions: [{ name: "date" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "web_visit" } } }, limit: 30 }).then(r => r.map(x => [x.dimensionValues[0].value, +x.metricValues[0].value])));
  await part("xRtMinutes", () => W.realtime(env, { dimensions: [{ name: "minutesAgo" }, { name: "platform" }], metrics: [{ name: "activeUsers" }], dimensionFilter: W.REAL, limit: 200 }).then(r => r.map(x => [x.dimensionValues[0].value, x.dimensionValues[1].value, +x.metricValues[0].value])));
  await part("xRtScreens", () => W.realtime(env, { dimensions: [{ name: "unifiedScreenName" }, { name: "platform" }], metrics: [{ name: "activeUsers" }], dimensionFilter: W.REAL, limit: 15 }).then(r => r.map(x => [x.dimensionValues[0].value, x.dimensionValues[1].value, +x.metricValues[0].value])));
}
// 1.12.2026 evening (Dudu: is today's site-visits number right; it looked higher before the dashboard update): one finished day, 1.12, from
// every source the old and the new page used: Google Analytics by hour and as a day, the live tally as kept in KV, Cloudflare by hour and by page.
{ const D = "2026-12-01", EV = ["car_lookup", "first_open", "web_visit", "share"], wv = { filter: { fieldName: "eventName", stringFilter: { value: "web_visit" } } };
  const hf = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const il = m => { const p = {}; hf.formatToParts(m * 6e4).forEach(x => { p[x.type] = x.value; }); return p; };
  await part("dRtKv", async () => { const k = await ALERTS.get("lv:rt:" + D, "json"); if (!k) return null; const h = EV.map(() => Array(24).fill(0)), tot = EV.map(() => 0), first = EV.map(() => null), ms = Object.keys(k.m || {}).map(Number).sort((a, b) => a - b);
    for (const m of ms) { const v = k.m[m], p = il(m); if (p.year + "-" + p.month + "-" + p.day !== D) continue; ["first_open", "car_lookup", "web_visit", "share"].forEach((key, i) => { const n = Number(v[i]) || 0, j = EV.indexOf(key); h[j][Number(p.hour)] += n; tot[j] += n; if (n > 0 && !first[j]) first[j] = p.hour + ":" + p.minute; }); }
    return { at: new Date(k.at).toISOString(), minutes: ms.length, keys: EV, h, tot, first }; });
  await part("dGaHour", () => W.report(env, { dateRanges: [{ startDate: D, endDate: D }], dimensions: [{ name: "hour" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [W.REAL, { filter: { fieldName: "eventName", inListFilter: { values: EV } } }] } }, limit: 200 }).then(r => r.map(x => [x.dimensionValues[0].value, x.dimensionValues[1].value, +x.metricValues[0].value])));
  await part("dGaDay", () => W.report(env, { dateRanges: [{ startDate: D, endDate: D }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: { andGroup: { expressions: [W.REAL, wv] } }, limit: 5 }).then(r => r.map(x => [x.dimensionValues[0].value, +x.metricValues[0].value, +x.metricValues[1].value])));
  await part("dGaDayAll", () => W.report(env, { dateRanges: [{ startDate: D, endDate: D }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: wv, limit: 5 }).then(r => r.map(x => [x.dimensionValues[0].value, +x.metricValues[0].value, +x.metricValues[1].value])));
  await part("dGaWeb", () => W.report(env, { dateRanges: [{ startDate: D, endDate: D }], dimensions: [{ name: "platform" }], metrics: [{ name: "sessions" }, { name: "totalUsers" }, { name: "screenPageViews" }], limit: 5 })
    .then(r => r.map(x => [x.dimensionValues[0].value, +x.metricValues[0].value, +x.metricValues[1].value, +x.metricValues[2].value])));
  await part("dCfDay", () => W.cfQuery(env, D, "", 1).then(g => g && g.map(x => [Math.round(x.sum.visits), x.count])));
  await part("dCfHour", () => W.cfQuery(env, D, "datetimeHour", 30, D, "datetimeHour_ASC").then(g => g && g.map(x => [x.dimensions.datetimeHour, Math.round(x.sum.visits), x.count])));
  await part("dCfPaths", () => W.cfQuery(env, D, "requestPath", 15).then(g => g && g.map(x => [x.dimensions.requestPath, Math.round(x.sum.visits), x.count])));
}
// 2.12.2026 (Dudu: the conversion from a site visit to an app install): new app devices by store source and the site button's tag (utm_content),
// 7 and 28 days, and the site's visits by operating system (Cloudflare), since only Android visitors can install.
{ const APPF = { andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, { filter: { fieldName: "countryId", stringFilter: { value: "IL" } } }] } };
  for (const [nm, st] of [["cSrc7", "7daysAgo"], ["cSrc28", "28daysAgo"]])
    await part(nm, () => W.report(env, { dateRanges: [{ startDate: st, endDate: "yesterday" }], dimensions: [{ name: "firstUserSource" }, { name: "firstUserManualAdContent" }, { name: "firstUserCampaignName" }], metrics: [{ name: "newUsers" }], dimensionFilter: APPF, limit: 500 })
      .then(r => r.map(x => [...x.dimensionValues.map(v => v.value), +x.metricValues[0].value])));
  await part("cWeb7", () => W.report(env, { dateRanges: [{ startDate: "7daysAgo", endDate: "yesterday" }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["web_visit", "web_install_click", "car_lookup"] } } }, limit: 10 }).then(r => r.map(x => [x.dimensionValues[0].value, +x.metricValues[0].value])));
  const td = W.ilDay(Date.now());
  await part("cCfOs", () => W.cfQuery(env, W.addDays(td, -7), "userAgentOS", 20, W.addDays(td, -1)).then(g => g && g.map(x => [x.dimensions.userAgentOS, Math.round(x.sum.visits), x.count])));
}
// 2.12.2026 for the marketing thread (Dudu asked it to re-spec the Facebook group posts): per link topic and day since 20.10, site visits and
// car checks (web, customEvent:camp), app opens by a tagged link, and new app devices by the store campaign. Encrypted with the rest.
{ const WEB = { filter: { fieldName: "platform", stringFilter: { value: "web" } } }, APPF = { andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, { filter: { fieldName: "countryId", stringFilter: { value: "IL" } } }] } };
  const rows = r => r.map(x => [...x.dimensionValues.map(v => v.value), +x.metricValues[0].value]);
  await part("fWeb", () => W.report(env, { dateRanges: [{ startDate: "2026-10-20", endDate: "today" }], dimensions: [{ name: "date" }, { name: "customEvent:camp" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [WEB, { filter: { fieldName: "eventName", inListFilter: { values: ["web_visit", "car_lookup", "link_landing"] } } }] } }, limit: 10000 }).then(rows));
  await part("fInst", () => W.report(env, { dateRanges: [{ startDate: "2026-10-20", endDate: "today" }], dimensions: [{ name: "date" }, { name: "firstUserCampaignName" }], metrics: [{ name: "newUsers" }], dimensionFilter: APPF, limit: 5000 }).then(rows));
  await part("fOpen", () => W.report(env, { dateRanges: [{ startDate: "2026-10-20", endDate: "today" }], dimensions: [{ name: "date" }, { name: "customEvent:camp" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [APPF, { filter: { fieldName: "eventName", stringFilter: { value: "link_open" } } }] } }, limit: 5000 }).then(rows));
}
// 3.12.2026 for the SEO thread (Dudu asked for an SEO/AEO/GEO report on a timeline): site visits and car checks (web) by day and by the page's
// own source (customEvent:src; google/search = search engines, chatgpt..., perplexity... = AI assistants), since 1.10. Encrypted with the rest.
{ const WEB = { filter: { fieldName: "platform", stringFilter: { value: "web" } } };
  await part("sSrc", () => W.report(env, { dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [{ name: "date" }, { name: "customEvent:src" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [WEB, { filter: { fieldName: "eventName", inListFilter: { values: ["web_visit", "car_lookup"] } } }] } }, limit: 20000 })
    .then(r => r.map(x => [...x.dimensionValues.map(v => v.value), +x.metricValues[0].value])));
}
// 3.12.2026 for the in-car radiation demand test (Dudu chose a 4-week test): Search Console queries with radiation words, last 90 days.
await part("gscEmf", async () => { const t = await W.googleToken(env), u = "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(W.SC) + "/searchAnalytics/query";
  const q = async (dims, from) => { const r = await fetch(u, { method: "POST", headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: JSON.stringify({ startDate: from, endDate: new Date(Date.now() - 864e5).toISOString().slice(0, 10), dimensions: dims, rowLimit: 25000 }), signal: AbortSignal.timeout(30e3) }); if (!r.ok) throw new Error("gsc " + r.status); return (await r.json()).rows || []; };
  const from = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), re = /קרינ|קרינה|מגנט|emf|אלקטרומגנט|radiation/i;
  const rows = await q(["query"], from), hit = rows.filter(x => re.test(x.keys[0]));
  return { from, queries: rows.length, hits: hit.map(x => [x.keys[0], x.clicks, x.impressions, Math.round(x.position * 10) / 10]), pages: (await q(["page"], from)).filter(x => /radiat|emf|קרינ/i.test(decodeURIComponent(x.keys[0]))).map(x => [x.keys[0], x.clicks, x.impressions]) }; });
// 24.12.2026 (Dudu: end-to-end check of /live, number by number against its source): the range answers as the page asks for them
// (from the start, last 30 days, last 7), and an independent day-by-day table of the main events and installs straight from GA4, so each
// /live number can be recomputed in a different way. Encrypted with the rest.
{ const td = W.ilDay(Date.now()), y = W.addDays(td, -1), rng = async (f, t) => { const r = await W.rangeData(env, new URL("https://x/live/range?f=" + f + "&t=" + t)); return r.json(); };
  await part("rAll", () => rng("2026-10-15", y));
  await part("r30", () => rng(W.addDays(td, -30), y));
  await part("r7", () => rng(W.addDays(td, -7), y));
  const rows = r => r.map(x => [...x.dimensionValues.map(v => v.value), ...x.metricValues.map(v => +v.value)]);
  await part("tEv", () => W.report(env, { dateRanges: [{ startDate: "60daysAgo", endDate: "today" }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "countryId" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], limit: 100000 }).then(rows));
  await part("tNew", () => W.report(env, { dateRanges: [{ startDate: "60daysAgo", endDate: "today" }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "countryId" }, { name: "appVersion" }], metrics: [{ name: "newUsers" }, { name: "activeUsers" }], limit: 100000 }).then(rows));
  await part("tKind", () => W.report(env, { dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }, { name: "customEvent:kind" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [W.REAL, { filter: { fieldName: "eventName", inListFilter: { values: ["lookup_fail", "car_lookup", "km_check", "share", "car_save"] } } }] } }, limit: 100000 }).then(rows));
  await part("tCf", () => W.cfQuery(env, W.addDays(td, -30), "date", 40, y, "date_ASC").then(g => g && g.map(x => [x.dimensions.date, Math.round(x.sum.visits), x.count])));
  for (const k of ["lv:rev", "lv:cal:done", "lv:acts"]) await part("kv_" + k, () => ALERTS.get(k, "json"));
}
const P = out.parts;
out.data = P.snap && !P.snap.error ? P.snap : null;
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/live-data.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; parts with errors:", Object.keys(P).filter(k => P[k] && P[k].error).join(", ") || "none");
// run 2026-11-13: Dudu reports /live not loading; rebuild the answer to render it
// run 2026-11-20: /live redesign, the current answer to render the page at phone size (Dudu 20.11 08:28 UTC)
// run 2026-11-20 09:15: /live v3 released (live-62, Dudu "שחרר" 20.11 09:09 UTC), the answer from main after the deploy
// run 2026-11-20 09:30: /live desktop layout released (live-63, Dudu "שחרר" 20.11 09:26 UTC)
// probe: live audit after the week/today switch release (live-64)
// probe: live audit after the month and gate release (live-66)
// run 2026-12-01 14:30: hourly, per-minute and two-source visit checks for the /live rework
// run 2026-12-01 22:05: one finished day (1.12) of site visits from every source, old page against new page
// run 2026-12-02 06:05: site visit to app install conversion
// run 2026-12-02 08:05: Facebook group tags by day, for the marketing thread
// run 2026-12-24 07:40: end-to-end /live check (Dudu 24.12 07:28 UTC), ranges + independent GA4 day table
