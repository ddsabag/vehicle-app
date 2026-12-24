// luchit-live: a private business dashboard for the owner. GET /live is the page, GET /live/data the numbers (GA4, Cloudflare Web Analytics, Search Console, Google Play store page, Play Console releases and its statistics reports).
// Protected twice: Cloudflare Access in front (route luchit.app/live*), and this Worker verifies the Access JWT itself, so a misconfigured Access policy cannot leak data.
// Returns only aggregate counts, never anything personal. Secrets: GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN. Vars: see wrangler.toml.
// Cloudflare Web Analytics keeps luchit.app as two sites: the home page's own beacon (index.html, site tag 03eb..., since 8.10; the token in the
// page, 9bb0..., is not a site tag) and the beacon Cloudflare adds by itself to every page (5c0a..., since 12.10). A page reports through one of
// them only, so the two are added up. The owner's own /live screen is left out, and so are automated browsers (headless Chrome: the site's own
// checks and crawlers, about a sixth of the page views; the page's own beacon already skips them, the added one does not).
const CF_SITES = ["03eb6fb7a75440649781d7a00b29c4ff", "5c0a33a14f5f4201b25fd680a29ae723"];
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const BUILD = "live-78";   // shown in /live/data so the running version is visible
const HEAD = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...HEAD, "content-type": "application/json; charset=utf-8" } });

let jwks = null, jwksAt = 0;
async function verifyAccess(req, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return false;          // not configured: refuse
  const tok = req.headers.get("cf-access-jwt-assertion"); if (!tok) return false;
  const [h, p, s] = tok.split("."); if (!s) return false;
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), pay = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const certs = async () => { jwks = (await (await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(10e3) })).json()).keys; jwksAt = Date.now(); };
  if (Date.now() - jwksAt > 3600e3 || !jwks) await certs();
  // Access rotates its signing keys: a kid not in the cached set fetches the keys again (at most once in 5 minutes), so a rotation is not a 403 for an hour
  if (!jwks.some(k => k.kid === head.kid) && Date.now() - jwksAt > 300e3) await certs();
  const jwk = jwks.find(k => k.kid === head.kid); if (!jwk) return false;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(s), new TextEncoder().encode(h + "." + p));
  const aud = Array.isArray(pay.aud) ? pay.aud : [pay.aud];
  return ok && aud.includes(env.ACCESS_AUD) && pay.exp * 1000 > Date.now() && pay.iss === `https://${env.ACCESS_TEAM_DOMAIN}`;
}

// one token for every Google API the screen reads (a Worker request may make only 50 outside calls, so no token per API)
const SCOPES = ["analytics.readonly", "webmasters.readonly", "androidpublisher", "devstorage.read_only"].map(x => "https://www.googleapis.com/auth/" + x).join(" ");
const gtoks = {};
// collect() asks for the token once, before its parallel calls, and a refused one is not asked again for a minute. A request never waits on
// another request's token call: a request that ends mid-load (the screen closed or reloaded) leaves its unfinished calls unsettled for good,
// and on 20.10 from 14:00 UTC every /live/data request waited on such a shared call until the browser gave up (live-27)
let gtokErr = null, gtokErrAt = 0;
async function googleToken(env) {
  const c = gtoks[SCOPES]; if (c && Date.now() < c.exp) return c.tok;
  if (gtokErr && Date.now() - gtokErrAt < 60e3) throw gtokErr;
  try { return await newToken(env); } catch (e) { gtokErr = e; gtokErrAt = Date.now(); throw e; }
}
async function newToken(env) {
  const scope = SCOPES, sa = JSON.parse(env.GA_SERVICE_ACCOUNT_JSON), now = Math.floor(Date.now() / 1000);
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 });
  const pem = sa.private_key.replace(/-----[^-]+-----|\s/g, "");
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = b64u(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + sig }), signal: AbortSignal.timeout(10e3) });
  if (!r.ok) throw new Error("google auth " + r.status);
  const tok = (await r.json()).access_token; gtoks[scope] = { tok, exp: Date.now() + 2900e3 }; return tok;
}
// every GA4 call gives up after GA_MS. On 13.11 Google answered many reports only after about a minute, with a 502 or a 429 (too many at once):
// a Worker request keeps 6 connections open at a time, so the hung calls also held up the last-good answer's own read, and the screen stayed
// on "loading" past the browser's 35 s. The timer counts from the call, so a call still waiting for a connection gives up too.
const GA_MS = 20e3;
const realtime = async (env, body, ms = GA_MS) => {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}:runRealtimeReport`, { method: "POST", headers: { authorization: "Bearer " + await googleToken(env), "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("ga4 " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 120));
  return (await r.json()).rows || [];
};
const CUT = new Set();
const report = async (env, body) => {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}:runReport`, { method: "POST", headers: { authorization: "Bearer " + await googleToken(env), "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(GA_MS) });
  if (!r.ok) throw new Error("ga4 report " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 120));
  const j = await r.json(), rows = j.rows || [];
  // a report cut at its limit says so: rowCount is how many rows GA4 has, and the names of the cut report's dimensions go to CUT (no numbers)
  if (+j.rowCount > rows.length) CUT.add((body.dimensions || []).map(d => d.name).join("+") + "@" + (body.limit || "default"));
  return rows;
};
// GA4 funnels (v1alpha): the saver return windows. A breakdown takes 15 values at most (install weeks here)
const funnel = async (env, body) => {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1alpha/properties/${env.GA_PROPERTY_ID}:runFunnelReport`, { method: "POST", headers: { authorization: "Bearer " + await googleToken(env), "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(GA_MS) });
  if (!r.ok) throw new Error("ga4 funnel " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 120));
  return ((await r.json()).funnelTable || {}).rows || [];
};
// Return of savers and non-savers within 7, 30 and 60 days (CEO save plan, 24.11; strategy: the same install cohorts for every window, only
// cohorts old enough for it). Savers start at first_save (install day, from 1.36 = 21.10); non-savers at a car check by a new device that never
// saved (a check, not first_open: first_open sits in the install session, so a "new session" after it counted almost everyone). "Back" = a new
// session within the window. By ISO install week; a week counts in a window when its last day plus the window is at most the report's end.
// Asked once a day (six funnels), the last good answer kept for the same end.
let retWin = null, retWinAt = 0;
const RW_FROM = "2026-10-21", RW = [7, 30, 60];
function isoMon(yw) { const y = +yw.slice(0, 4), w = +yw.slice(4), j4 = new Date(Date.UTC(y, 0, 4)), d = (j4.getUTCDay() + 6) % 7; return new Date(j4.getTime() + ((w - 1) * 7 - d) * 864e5).toISOString().slice(0, 10); }
function rwSum(rows, end, days) {
  const o = { n: 0, back: 0, weeks: 0 };
  for (const r of rows || []) { const v = r.dimensionValues.map(x => x.value), wk = v[v.length - 1], step = v[0]; if (!/^\d{6}$/.test(wk)) continue;
    if (addDays(isoMon(wk), 6 + days) > end) continue; const c = Number(r.metricValues[0].value);
    if (step.startsWith("1.")) { o.n += c; o.weeks++; } else if (step.startsWith("2.")) o.back += c; }
  return o;
}
async function retWindows(env, end) {
  if (retWin && retWin.end === end && Date.now() - retWinAt < 864e5) return retWin;
  const app = { funnelFieldFilter: { fieldName: "platform", stringFilter: { value: "Android" } } }, BD = { breakdownDimension: { name: "isoYearIsoWeek" }, limit: 15 };
  const steps = (first, d) => [{ name: "start", filterExpression: { andGroup: { expressions: [{ funnelEventFilter: { eventName: first } }, app] } } },
    { name: "back", isDirectlyFollowedBy: false, withinDurationFromPriorStep: d * 864e2 + "s", filterExpression: { funnelEventFilter: { eventName: "session_start" } } }];
  const se = n => ({ segmentEventFilter: { eventName: n } }), C = x => ({ andConditionGroups: [{ conditionScoping: "USER_CRITERIA_ACROSS_ALL_SESSIONS", segmentFilterExpression: se(x) }] });
  const never = { name: "never_saved", userSegment: { userInclusionCriteria: C("first_open"), exclusion: { userExclusionDuration: "USER_EXCLUSION_PERMANENT", userExclusionCriteria: C("car_save") } } };
  const R = [{ startDate: RW_FROM, endDate: end }], out = { end };
  for (const d of RW) {
    const [s, ns] = await Promise.all([funnel(env, { dateRanges: R, funnel: { isOpenFunnel: false, steps: steps("first_save", d) }, funnelBreakdown: BD }),
      funnel(env, { dateRanges: R, funnel: { isOpenFunnel: false, steps: steps("car_lookup", d) }, segments: [never], funnelBreakdown: BD })]);
    out[d] = { s: rwSum(s, end, d), ns: rwSum(ns, end, d) };
  }
  retWin = out; retWinAt = Date.now(); return out;
}
const cleanToken = t => String(t || "").replace(/^[\s"']*(bearer\s+)?/i, "").replace(/[\s"']+$/, "").replace(/[^\x21-\x7e]/g, "");   // pasted secrets often carry a newline, quotes or the word Bearer
// "today" means the Israel calendar day (GA4 uses the property time zone; Cloudflare is queried with the same boundaries)
const ilDay = t => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
function ilStart(day) {
  for (const h of [3, 2]) { const t = Date.parse(day + "T00:00:00Z") - h * 3600e3; if (ilDay(t) === day && ilDay(t - 1) !== day) return new Date(t).toISOString(); }
  return day + "T00:00:00Z";
}
const addDays = (day, k) => new Date(Date.parse(day + "T12:00:00Z") + k * 864e5).toISOString().slice(0, 10);
async function cfQuery(env, day, dim, limit, lastDay = day, order = "sum_visits_DESC") {   // Israel days day..lastDay
  const token = cleanToken(env.CF_API_TOKEN), account = String(env.CF_ACCOUNT_ID || "").trim();
  if (!token || !account) return null;
  const dims = dim ? `dimensions{${dim}}` : "";
  const q = `query($acc:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){rumPageloadEventsAdaptiveGroups(filter:$f,limit:${limit},orderBy:[${order}]){count sum{visits} ${dims}}}}}`;
  const f = { AND: [{ datetime_geq: ilStart(day), datetime_lt: ilStart(addDays(lastDay, 1)) }, { siteTag_in: CF_SITES }, { requestPath_notlike: "/live%" }, { userAgentBrowser_neq: "ChromeHeadless" }] };
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ query: q, variables: { acc: account, f } }), signal: AbortSignal.timeout(SIDE_MS) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 140));
  return j?.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups || [];
}
// yesterday's full count does not change once the day is over: kept for the rest of today after one answer (asked again only if that answer came
// in the first half hour after midnight), so a slow or refused Cloudflare call no longer leaves the "yesterday" line empty (Dudu 1.12.2026)
let vyKeep = null;
async function cfYesterday(env, day) {
  if (vyKeep && vyKeep.day === day && vyKeep.at - Date.parse(ilStart(addDays(day, 1))) >= 1800e3) return vyKeep.v;
  try { const v = await cfVisits(env, day); if (v) vyKeep = { day, v, at: Date.now() }; return v; }
  catch (e) { if (vyKeep && vyKeep.day === day) return vyKeep.v; throw e; }
}
async function cfVisits(env, day) {
  const g = await cfQuery(env, day, "", 1); if (g == null) return null;
  return g[0] ? { visits: Math.round(g[0].sum.visits), views: g[0].count } : { visits: 0, views: 0 };
}
async function cfTop(env, day, dim, lastDay = day, limit = 12, order) {
  const g = await cfQuery(env, day, dim, limit, lastDay, order); if (g == null) return null;
  return g.map(x => [x.dimensions[dim] || "", Math.round(x.sum.visits), x.count]);
}

// Google Play's pre-launch report installs every uploaded build on test devices abroad, so app numbers count only devices in Israel; the site keeps every visitor
const REAL = { orGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "web" } } }, { filter: { fieldName: "countryId", stringFilter: { value: "IL" } } }] } };
const withReal = f => ({ andGroup: { expressions: [f, REAL] } });
// app devices in Israel only: on the site every page load is a new GA4 "user" (the web client id is never saved), so user counts come from the app
const APP = { andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, { filter: { fieldName: "countryId", stringFilter: { value: "IL" } } }] } };

// A collector that was answered from memory says so (cached), so a quota error it remembers does not stop this request's own calls. A part that
// failed keeps its last good numbers (and its error is shown), and the collector asks again after a minute instead of its usual wait.
const keep = (fresh, prev, keys) => { const o = { ...fresh }; for (const k of keys) if (o[k] == null && prev && prev[k] != null) o[k] = prev[k]; return o; };
let daily = null, dailyAt = 0, dailyTtl = 0;
async function collectDaily(env) {
  // "today" and "yesterday" are Israel days: a copy from before midnight is neither served nor kept for a failed part after it
  if (daily && ilDay(dailyAt) !== ilDay(Date.now())) daily = null;
  if (daily && Date.now() - dailyAt < dailyTtl) return { ...daily, cached: true };
  const errors = {};
  const dr = [{ startDate: "today", endDate: "today" }, { startDate: "yesterday", endDate: "yesterday" }];
  const safe = (p, k) => p.catch(e => { errors[k] = String(e.message || e).slice(0, 200); return null; });
  // where people came from, the last 7 days with today [0] and today alone [1]: visits to the site by the source the page sends (src, from
  // 20.10), and new app devices in Israel by the link they reached the store from (Google Play's install referrer, firstUserSource)
  const R = [{ startDate: "6daysAgo", endDate: "today" }, { startDate: "today", endDate: "today" }];
  const web = v => ({ andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "web" } } }, { filter: { fieldName: "eventName", stringFilter: { value: v } } }] } });
  const [evs, chSite, chApp, life] = await Promise.all([
    safe(report(env, { dateRanges: dr, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: REAL, limit: 100 }), "ga4 events"),
    safe(report(env, { dateRanges: R, dimensions: [{ name: "customEvent:src" }], metrics: [{ name: "eventCount" }], dimensionFilter: web("web_visit"), limit: 100 }), "ga4 channels site"),
    safe(report(env, { dateRanges: R, dimensions: [{ name: "firstUserSource" }], metrics: [{ name: "newUsers" }], dimensionFilter: APP, limit: 100 }), "ga4 channels app"),
    // the app's first opens and removals in Israel by day: "installed now" is Google Play's count on its last reported day plus what came after
    safe(report(env, { dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [{ name: "date" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [APP, { filter: { fieldName: "eventName", inListFilter: { values: ["first_open", "app_remove"] } } }] } }, limit: 1000 }), "ga4 installs now")]);
  const range = r => r.dimensionValues[r.dimensionValues.length - 1].value;   // "date_range_0" (today) or "date_range_1"
  const ev = { today: {}, yesterday: {} };
  for (const r of evs || []) ev[range(r) === "date_range_0" ? "today" : "yesterday"][r.dimensionValues[0].value] = [Number(r.metricValues[0].value), Number(r.metricValues[1].value)];
  const byRange = rows => { const o = [{}, {}]; for (const r of rows || []) { const i = range(r) === "date_range_1" ? 1 : 0, k = r.dimensionValues[0].value || "(not set)"; o[i][k] = (o[i][k] || 0) + Number(r.metricValues[0].value); } return o; };
  const lf = {};   // { "2026-10-19": [first opens, removals] }
  for (const r of life || []) { const v = r.dimensionValues[0].value, k = v.slice(0, 4) + "-" + v.slice(4, 6) + "-" + v.slice(6); (lf[k] ||= [0, 0])[r.dimensionValues[1].value === "app_remove" ? 1 : 0] += Number(r.metricValues[0].value); }
  daily = keep({ errors, events: evs ? ev : null, ch: chSite || chApp ? { site: chSite ? byRange(chSite) : null, app: chApp ? byRange(chApp) : null } : null, life: life ? lf : null }, daily, ["events", "ch", "life"]);
  dailyAt = Date.now(); dailyTtl = Object.keys(errors).length ? 60e3 : 300e3; return daily;
}

// Where a visit came from, in the buckets of the marketing plan. The site's events reach GA4 through the Measurement Protocol, without a
// session, so their session source is always "(not set)": the page sends the source itself with every event (src, index.html LAND): the
// utm_source of the /go/ short links, "share" for a shared report or comparison, else the referring site or app (google, search, facebook,
// whatsapp..., site = another page of luchit.app, direct). The app is one bucket, because a session inside the app carries no source worth
// reading. Site events from before src existed (20.10.2026) are "unknown".
const GO_SOURCES = ["tiktok", "instagram", "facebook", "linkedin", "youtube", "whatsapp", "newsletter", "press", "dealer", "qr", "share"];
const WEB_SOURCES = ["google", "search", "direct", "site"];
// AI assistants add utm_source to the links in their answers (chatgpt.com reaches the page as "chatgptcom"); one bucket for all of them (CEO review
// 12.11.2026). Since 24.12.2026 the page also names the assistant from the referring site or app, Gemini too (REF_AI in index.html, lib/cfb.js).
const AI_SRC = /^(chatgpt|perplexity|copilot|gemini|claude|openai|deepseek|grok|metaai)/;
function srcBucket(platform, src) {
  if (platform !== "web") return "app";
  const s = String(src || "").toLowerCase();
  if (GO_SOURCES.includes(s) || WEB_SOURCES.includes(s)) return s;
  if (AI_SRC.test(s)) return "ai";
  return !s || s === "(not set)" ? "unknown" : "other";
}

// The month's three questions (until 22.11) count from the release of 1.36, the first version that sends share_open, first_save and app_return
const Q_FROM = "2026-10-21";
// the events kept day by day for the charts (about 9 weeks): car checks, installs (first opens), shares, site visits and saved cars
const HIST_EV = ["car_lookup", "first_open", "share", "web_visit", "car_save"];
const iso8 = v => v.slice(0, 4) + "-" + v.slice(4, 6) + "-" + v.slice(6);
const v136 = v => { const m = /^(\d+)\.(\d+)/.exec(v || ""); return !!m && (Number(m[1]) > 1 || Number(m[2]) >= 36); };

// The business view: whole weeks, not "right now". GA4 needs about a day to finish counting, so the week ends yesterday after noon and the day before until then.
const ilHour = t => Number(new Date(t).toLocaleString("en-US", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }));
let weekly = null, weeklyAt = 0, weeklyTtl = 0;
// the inspection fake door (product, up from 23.11 on «שחרר», switch inspect_fake_door on branch flags). The read was written before it went up
// (reports/fake-door-read-2026-11.md, 12.11.2026), on unique devices from the first day it was shown to yesterday:
// main rate = devices that tapped (inspect_fake_door) over devices that saw it (inspect_fake_door_view);
// Dudu's rule = devices that tapped over devices that checked a car not their own (car_lookup kind=car, role none or saved: never shown to owners).
// Both split by place and by role. Nothing is asked of GA4 before 23.11 or before the first view.
// Website only (Dudu, choice (a) on the CEO card, 22.11 04:36 UTC): the app has no door before a Play version, so every count is platform web.
const FD_FROM = "2026-11-23", FD_EV = ["inspect_fake_door", "inspect_fake_door_view"];
async function fdRead(env, end) {
  const WEB = { filter: { fieldName: "platform", stringFilter: { value: "web" } } };
  const evIn = v => withReal({ andGroup: { expressions: [{ filter: { fieldName: "eventName", inListFilter: { values: v } } }, WEB] } }), num = r => r.metricValues.map(m => Number(m.value));
  const days = await report(env, { dateRanges: [{ startDate: FD_FROM, endDate: end }], dimensions: [{ name: "date" }], metrics: [{ name: "eventCount" }], dimensionFilter: evIn(["inspect_fake_door_view"]), limit: 400 });
  const seen = (days || []).filter(r => num(r)[0] > 0).map(r => r.dimensionValues[0].value).sort();
  if (!seen.length) return { first: null, end };
  const first = seen[0].slice(0, 4) + "-" + seen[0].slice(4, 6) + "-" + seen[0].slice(6), R = [{ startDate: first, endDate: end }];
  const eq = (k, v) => ({ filter: { fieldName: k, stringFilter: { value: v } } }), MT = [{ name: "eventCount" }, { name: "totalUsers" }];
  const elig = { andGroup: { expressions: [WEB, eq("eventName", "car_lookup"), eq("customEvent:kind", "car"), { filter: { fieldName: "customEvent:role", inListFilter: { values: ["none", "saved"] } } }] } };
  const [tot, byPl, byRo, base, baseRo] = await Promise.all([
    report(env, { dateRanges: R, dimensions: [{ name: "eventName" }], metrics: MT, dimensionFilter: evIn(FD_EV) }),
    report(env, { dateRanges: R, dimensions: [{ name: "eventName" }, { name: "customEvent:place" }], metrics: MT, dimensionFilter: evIn(FD_EV), limit: 50 }),
    report(env, { dateRanges: R, dimensions: [{ name: "eventName" }, { name: "customEvent:role" }], metrics: MT, dimensionFilter: evIn(FD_EV), limit: 50 }),
    report(env, { dateRanges: R, dimensions: [{ name: "platform" }], metrics: MT, dimensionFilter: withReal(elig) }),
    report(env, { dateRanges: R, dimensions: [{ name: "platform" }, { name: "customEvent:role" }], metrics: MT, dimensionFilter: withReal(elig), limit: 50 })]);
  const k = e => e === "inspect_fake_door" ? "tap" : "view", add = (a, b) => [a[0] + b[0], a[1] + b[1]], T = {}, P = {}, RO = {};
  for (const r of tot || []) T[k(r.dimensionValues[0].value)] = num(r);
  for (const r of byPl || []) { const [e, p] = r.dimensionValues.map(x => x.value); (P[p] ||= {})[k(e)] = num(r); }
  for (const r of byRo || []) { const [e, ro] = r.dimensionValues.map(x => x.value); (RO[ro] ||= {})[k(e)] = num(r); }
  let chk = [0, 0];
  for (const r of base || []) chk = add(chk, num(r));
  for (const r of baseRo || []) { const o = (RO[r.dimensionValues[1].value] ||= {}); o.chk = add(o.chk || [0, 0], num(r)); }
  return { first, end, days: Math.round((Date.parse(end) - Date.parse(first)) / 864e5) + 1, tap: T.tap || [0, 0], view: T.view || [0, 0], place: P, role: RO, checks: chk[0], devices: chk[1] };
}
async function collectWeekly(env, today) {
  if (weekly && Date.now() - weeklyAt < weeklyTtl) return { ...weekly, cached: true };
  const errors = {}, safe = (p, k) => p.catch(e => { errors[k] = String(e.message || e).slice(0, 200); return null; });
  const end = addDays(today, ilHour(Date.now()) >= 12 ? -1 : -2);
  const W = [addDays(end, -6), end], P = [addDays(end, -13), addDays(end, -7)], M = [addDays(end, -27), end];
  const dr = w => ({ startDate: w[0], endDate: w[1] }), only = v => ({ filter: { fieldName: "eventName", stringFilter: { value: v } } }), any = vs => ({ filter: { fieldName: "eventName", inListFilter: { values: vs } } });
  const histFrom = [addDays(end, -62), "2026-10-04"].sort()[0];   // the growth target is chained from the week of 18-24.10, so keep that week in reach
  const CW = [addDays(today, -7), addDays(today, -1)];            // Cloudflare counts in real time: the last 7 whole days
  const bySrcQ = dims => report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "platform" }, ...dims, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["web_visit", "car_lookup"])), limit: 5000 });
  // src (from 20.10) and camp (the topic of a go/ link, ?c=, from 23.10) are custom fields: GA4 answers 400 for a field it does not know, so
  // each is dropped in turn and its column reads "(not set)"
  const is400 = e => /\b400\b/.test(e.message), pad = (rows, at, k) => rows.map(r => ({ ...r, dimensionValues: [...r.dimensionValues.slice(0, at), ...Array(k).fill({ value: "(not set)" }), ...r.dimensionValues.slice(at)] }));
  const srcRows = () => bySrcQ([{ name: "customEvent:src" }, { name: "customEvent:camp" }]).catch(e => !is400(e) ? Promise.reject(e)
    : bySrcQ([{ name: "customEvent:src" }]).then(rows => pad(rows, 2, 1)).catch(e2 => !is400(e2) ? Promise.reject(e2) : bySrcQ([]).then(rows => pad(rows, 1, 2))));
  const [evs, fails, links, hist, app, money, src, pages, saveU, bySrc, ret, appS, appC, durs, door, e28, fd] = await Promise.all([
    safe(report(env, { dateRanges: [dr(W), dr(P), dr(M)], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: REAL, limit: 250 }), "ga4 week"),
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "customEvent:kind" }, { name: "customEvent:why" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("lookup_failed")), limit: 200 }), "ga4 failures"),
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }, { name: "customEvent:kind" }, { name: "customEvent:via" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["link_landing", "link_open", "referral_open", "link_out"])), limit: 200 }), "ga4 shared links"),
    safe(report(env, { dateRanges: [{ startDate: histFrom, endDate: end }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(HIST_EV)), limit: 2000 }), "ga4 history"),
    safe(report(env, { dateRanges: [dr(W), dr(P), dr(M)], dimensions: [{ name: "countryId" }], metrics: [{ name: "newUsers" }, { name: "activeUsers" }, { name: "totalUsers" }], dimensionFilter: { filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, limit: 250 }), "ga4 app"),
    safe(report(env, { dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: any(["b2b_lead_submit", "newsletter_confirm"]) }), "ga4 money"),
    safe(cfTop(env, CW[0], "refererHost", CW[1], 100), "site week sources"), safe(cfTop(env, CW[0], "requestPath", CW[1], 12, "count_DESC"), "site week pages"),
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }], metrics: [{ name: "totalUsers" }], dimensionFilter: { andGroup: { expressions: [APP, any(["car_lookup", "car_save"])] } } }), "ga4 app savers"),
    // without the src field the site is one row, "unknown", rather than no table at all
    safe(srcRows(), "ga4 sources"),
    // the month's questions: each day's new installs from 1.36 on (first_open by app version), their saves on the install day and their returns
    // on days 1 to 7, both by install day (kind); and new app devices by the link that brought them to the store (google-play = found in the store)
    end >= Q_FROM ? safe(report(env, { dateRanges: [{ startDate: Q_FROM, endDate: end }], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "appVersion" }, { name: "customEvent:n" }, { name: "customEvent:kind" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [APP, any(["first_open", "first_save", "app_return"])] } }, limit: 5000 }), "ga4 return") : null,
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "firstUserSource" }, { name: "firstUserCampaignName" }, { name: "firstUserManualAdContent" }], metrics: [{ name: "newUsers" }], dimensionFilter: APP, limit: 1000 }), "ga4 app sources"),
    // the app opened by a tagged link with a topic (link_open kind campaign, via = the network, camp = the topic; the app sends it from 1.38)
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "customEvent:kind" }, { name: "customEvent:via" }, { name: "customEvent:camp" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("link_open")), limit: 1000 }), "ga4 app campaign opens"),
    // how long car checks took, by the bucket the site and every app version send alike (dur: lt2, 2to5, 5to10, gt10)
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "customEvent:dur" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("car_lookup")), limit: 20 }), "ga4 check durations"),
    // the car-file door (1.38): the "פתיחת תיק" row seen at the end of the overview (file_cta_shown, once per car) and files opened, by where
    // (mine_set from: overview = that row, menu, home), so the 22.11 file read tells "not seen" from "not wanted"
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }, { name: "customEvent:from" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["file_cta_shown", "mine_set"])), limit: 50 }), "ga4 file door"),
    // every event by day and by platform over the 28 days, for the drill-down of each action in the usage drawer (site or app, day by day) and the weekly funnel
    safe(report(env, { dateRanges: [dr(M)], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: REAL, limit: 10000 }), "ga4 events by day"),
    end >= FD_FROM ? safe(fdRead(env, end), "ga4 fake door") : null]);
  // the save plan (CEO 24.11): saves and undos by door, app and site, with checks for the rate; alerts sent and opened by kind, four ISO weeks
  // (kind "test" is the alerts' own test and is left out); the saver return windows
  const [sdr, ntf, rw, sak] = await Promise.all([
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "platform" }, { name: "eventName" }, { name: "customEvent:from" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["car_save", "car_unsave", "car_lookup"])), limit: 1000 }), "ga4 save doors"),
    safe(report(env, { dateRanges: [{ startDate: addDays(end, -27), endDate: end }], dimensions: [{ name: "isoYearIsoWeek" }, { name: "eventName" }, { name: "customEvent:kind" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: withReal(any(["notif_sent", "notif_open"])), limit: 500 }), "ga4 alerts"),
    end >= RW_FROM ? safe(retWindows(env, end), "ga4 return windows") : null,
    // Android browsers after a save: the line «תזכורות יש רק באפליקציה» (web_hint_click where save_ask, product/save-word) against web saves there
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }, { name: "customEvent:where" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: withReal({ andGroup: { expressions: [any(["car_save", "web_hint_click"]), { filter: { fieldName: "platform", stringFilter: { value: "web" } } }, { filter: { fieldName: "operatingSystem", stringFilter: { value: "Android" } } }] } }), limit: 100 }), "ga4 save ask")]);
  const ri = r => { const v = r.dimensionValues[r.dimensionValues.length - 1].value; return /^date_range_\d$/.test(v) ? Number(v.slice(-1)) : 0; };
  const ev = [{}, {}, {}];
  for (const r of evs || []) ev[ri(r)][r.dimensionValues[0].value] = [Number(r.metricValues[0].value), Number(r.metricValues[1].value)];
  // { "shown" | "overview" | "menu" | "home" | "other": [this week, week before] }
  const dr8 = {};
  for (const r of door || []) { const [nm, fr] = r.dimensionValues.map(x => x.value), k = nm === "file_cta_shown" ? "shown" : ["overview", "menu", "home"].includes(fr) ? fr : "other"; (dr8[k] ||= [0, 0])[ri(r)] += Number(r.metricValues[0].value); }
  const fk = [{}, {}];
  for (const r of fails || []) { const k = failKind(r.dimensionValues[0].value, r.dimensionValues[1].value), o = fk[ri(r)]; o[k] = (o[k] || 0) + Number(r.metricValues[0].value); }
  // arrivals from a shared report or comparison: web landings and app opens whose link carried s=img|full|pdf|txt|qr, or a comparison link.
  // Not arrivals: campaign links (counted apart), the "open in the app" bar and "copy the link" of a page already open (s=bar, s=copy: the
  // same visit going on, kept as bar) and the first launch after an install from a shared link (referral_open: the landing before it counted)
  // social: clicks on the site footer's links to our pages (link_out kind social, via = the network); other outbound links are not counted here
  const shared = [{ web: 0, app: 0, bar: 0, inst: 0, by: {} }, { web: 0, app: 0, bar: 0, inst: 0, by: {} }], social = [{}, {}];
  for (const r of links || []) {
    const [name, kind, via] = r.dimensionValues.map(x => x.value), c = Number(r.metricValues[0].value), o = shared[ri(r)];
    if (name === "link_out") { if (kind === "social" && via && via !== "(not set)") social[ri(r)][via] = (social[ri(r)][via] || 0) + c; continue; }
    if (name === "referral_open") { o.inst += c; continue; }
    if (kind === "campaign") continue;
    if (via === "bar" || via === "copy") { o.bar += c; continue; }
    const k = kind === "cmp" ? "cmp" : via && via !== "none" && via !== "(not set)" ? via : null;
    if (!k) continue;
    o[name === "link_landing" ? "web" : "app"] += c; o.by[k] = (o.by[k] || 0) + c;
  }
  // first opens (new devices) and active devices of the app, in Israel and abroad (abroad is mostly Google's pre-launch test devices)
  const appU = [0, 1, 2].map(i => { const o = { newUsers: 0, activeUsers: 0, totalUsers: 0, abroadNew: 0, abroadActive: 0 };
    for (const r of app || []) if (ri(r) === i) { const il = r.dimensionValues[0].value === "IL"; o[il ? "newUsers" : "abroadNew"] += Number(r.metricValues[0].value); o[il ? "activeUsers" : "abroadActive"] += Number(r.metricValues[1].value); if (il && r.metricValues[2]) o.totalUsers += Number(r.metricValues[2].value); }
    return o; });
  const m = {}; for (const r of money || []) m[r.dimensionValues[0].value] = Number(r.metricValues[0].value);
  // site visits (web_visit, once per opening of the page) and car checks (site and app) by where the visit came from, this week [0] and the
  // week before [1]: { bucket: [visits, checks] }; byCamp the same for visits that came by a tagged link with a topic: { "source|topic": [visits, checks] }
  // srcSeen: the week has site rows with a measured source (from 20.10), so its site rows can be compared with another week's
  const bs = [{}, {}], srcSeen = [false, false], bc = [{}, {}], tagged = v => v && v !== "(not set)";
  for (const r of bySrc || []) { const [pf, so, cp, name] = r.dimensionValues.map(x => x.value), i = ri(r), k = srcBucket(pf, so), j = name === "car_lookup" ? 1 : 0, c = Number(r.metricValues[0].value);
    (bs[i][k] ||= [0, 0])[j] += c; if (k !== "app" && k !== "unknown") srcSeen[i] = true;
    if (pf === "web" && tagged(cp) && k !== "share" && k !== "site") (bc[i][k + "|" + cp] ||= [0, 0])[j] += c; }
  // { install day: [new installs from 1.36, saved a car that day, came back on days 1-7 having saved, having not, of those counted by estimate] }
  // The install day rides in kind (MM-DD), but GA4 got kind "(not set)" from the app on every one of them since 22.10 (deep check, 25.10), so a row
  // without it is placed by estimate until the app sends it again: first_save fires only on the install day (its own date), and app_return is the
  // first opening on days 1 to 7, most often day 1 (its date minus one). The drawer marks such numbers as an estimate.
  const coh = {};
  // app_return's kind is the install day as MM-DD: its year is the return's own year, or the one before when the month is later (a return on 3.1 of a 30.12 install)
  const mdDay = (dt, k) => /^\d{8}$/.test(dt) ? (+k.slice(0, 2) > +dt.slice(4, 6) ? +dt.slice(0, 4) - 1 : dt.slice(0, 4)) + "-" + k : Q_FROM.slice(0, 5) + k;
  for (const r of ret || []) { const [dt, name, ver, nv, kind] = r.dimensionValues.map(x => x.value), c = Number(r.metricValues[0].value), md = /^\d\d-\d\d$/.test(kind || "");
    const day = name === "first_open" ? iso8(dt) : md ? mdDay(dt, kind) : /^\d{8}$/.test(dt) ? (name === "first_save" ? iso8(dt) : addDays(iso8(dt), -1)) : null;
    if (!/^\d{4}-\d\d-\d\d$/.test(day || "")) continue; const o = coh[day] ||= [0, 0, 0, 0, 0];
    if (name !== "first_open" && !md) o[4] += c;
    if (name === "first_open") { if (v136(ver)) o[0] += c; } else if (name === "first_save") o[1] += c; else o[nv === "1" ? 2 : 3] += c; }
  // new app devices by the link that brought them to the store: all, found in the store (google-play), and by tagged link and topic ("source|topic")
  // site = installed through a store button on the site (live-76, Dudu 2.12: "ההמרה של מי שמגיע לאתר ומוריד את האפליקציה"): every such button
  // sends the store utm_source=luchit.app, or the campaign the visit came with plus utm_content = the button (index.html playWeb, lib/cfb.js);
  // our go/ links and shared reports carry no utm_content. Only installs that kept the store's referrer are seen, so it is a lower bound.
  const aSrc = [{ store: 0, all: 0, site: 0, camp: {} }, { store: 0, all: 0, site: 0, camp: {} }];
  for (const r of appS || []) { const o = aSrc[ri(r)], c = Number(r.metricValues[0].value), so = String(r.dimensionValues[0].value).toLowerCase(), cp = String(r.dimensionValues[1].value).toLowerCase(), ct = String(r.dimensionValues[2].value).toLowerCase();
    o.all += c; if (so === "luchit.app" || so === "luchitapp" || /^[a-z][a-z0-9_]{1,30}$/.test(ct)) o.site += c; if (so === "google-play") o.store += c; else if (tagged(so) && so !== "(direct)" && so !== "luchit.app" && tagged(cp) && cp !== "(direct)" && cp !== "(organic)" && cp !== "car_share") o.camp[so + "|" + cp] = (o.camp[so + "|" + cp] || 0) + c; }
  // app opens by tagged link and topic: { "source|topic": opens } (a link without a topic counts under the network's default, as the go/ link sets it)
  const aOpen = [{}, {}];
  for (const r of appC || []) { const [kind, via, cp] = r.dimensionValues.map(x => String(x.value).toLowerCase()), c = Number(r.metricValues[0].value);
    if (kind === "campaign" && tagged(via) && tagged(cp)) aOpen[ri(r)][via + "|" + cp] = (aOpen[ri(r)][via + "|" + cp] || 0) + c; }
  // { bucket: checks } this week [0] and the week before [1]; checks without a bucket ("(not set)") are left out
  const dur = [{}, {}];
  for (const r of durs || []) { const b = r.dimensionValues[0].value; if (/^(lt2|2to5|5to10|gt10)$/.test(b)) dur[ri(r)][b] = (dur[ri(r)][b] || 0) + Number(r.metricValues[0].value); }
  // day by day for the charts: { event: { day: count } } for the events in HIST_EV, plus car checks on the site alone (site_lookup)
  const hd = Object.fromEntries([...HIST_EV, "site_lookup"].map(k => [k, {}]));
  for (const r of hist || []) { const [dt, pf, name] = r.dimensionValues.map(x => x.value), day = iso8(dt), c = Number(r.metricValues[0].value);
    if (!hd[name]) continue; hd[name][day] = (hd[name][day] || 0) + c; if (name === "car_lookup" && pf === "web") hd.site_lookup[day] = (hd.site_lookup[day] || 0) + c; }
  // { event: { a: [28 days in the app], w: [28 days on the site] } }, oldest first: the week shown is the last 7 days, the week before the 7 before them
  const ed = {};
  for (const r of e28 || []) { const [dt, pf, name] = r.dimensionValues.map(x => x.value), i = Math.round((Date.parse(iso8(dt) + "T12:00:00Z") - Date.parse(M[0] + "T12:00:00Z")) / 864e5); if (!(i >= 0 && i <= 27)) continue; (ed[name] ||= { a: Array(28).fill(0), w: Array(28).fill(0) })[pf === "web" ? "w" : "a"][i] += Number(r.metricValues[0].value); }
  // { app|web: [this week, week before] of { checks, save: { door: n }, unsave: { door: n } } }; door: star (the star or a tab's save button),
  // file, recv, buy_ask, plus ("+"), compare, other (bulk, anything unknown)
  const DOOR = { file: "file", recv: "recv", buy_ask: "buy_ask", add: "plus", compare: "compare", bulk: "other", "(not set)": "other", "": "other" };
  const sdoor = sdr ? { app: [0, 1].map(() => ({ checks: 0, save: {}, unsave: {} })), web: [0, 1].map(() => ({ checks: 0, save: {}, unsave: {} })) } : null;
  for (const r of sdr || []) { const [pf, nm, fr] = r.dimensionValues.map(x => x.value), o = sdoor[pf === "web" ? "web" : "app"][ri(r)], c = Number(r.metricValues[0].value);
    if (nm === "car_lookup") o.checks += c; else { const k = DOOR[fr] || "star", t = nm === "car_save" ? o.save : o.unsave; t[k] = (t[k] || 0) + c; } }
  // { saves, ask } of Android browsers, this week [0] and the week before [1]
  if (sdoor && sak) sdoor.androidWeb = [0, 1].map(() => ({ saves: 0, ask: 0 }));
  for (const r of sak || []) { const [nm, wh] = r.dimensionValues.map(x => x.value), o = sdoor && sdoor.androidWeb && sdoor.androidWeb[ri(r)]; if (!o) break;
    if (nm === "car_save") o.saves += Number(r.metricValues[0].value); else if (wh === "save_ask") o.ask += Number(r.metricValues[0].value); }
  // { kind: { ISO week: [sent, opened, devices sent to] } }
  const alerts = ntf ? {} : null;
  for (const r of ntf || []) { const [wk, nm, kd] = r.dimensionValues.map(x => x.value), o = ((alerts[kd || "(not set)"] ||= {})[wk] ||= [0, 0, 0]);
    if (nm === "notif_sent") { o[0] += Number(r.metricValues[0].value); o[2] += Number(r.metricValues[1].value); } else o[1] += Number(r.metricValues[0].value); }
  const fresh = { errors, end, W, P, M, CW, sdoor, alerts, retWin: rw, ev: evs ? ev : null, fails: fails ? fk : null, shared: links ? shared : null, social: links ? social : null,
    days: hist ? hd.car_lookup : null, series: hist ? hd : null,
    app: app ? appU : null, savers: saveU ? Object.fromEntries(saveU.filter(r => ri(r) === 0).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)])) : null, saversP: saveU ? Object.fromEntries(saveU.filter(r => ri(r) === 1).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)])) : null, money: money ? { leads: Math.max(0, (m.b2b_lead_submit || 0) - testsOf("b2b_lead_submit", "2026-10-01")), subscribers: Math.max(0, (m.newsletter_confirm || 0) - testsOf("newsletter_confirm", "2026-10-01")) } : null, sources: src, pages, bySource: bySrc ? bs : null, srcSeen: bySrc ? srcSeen : null, byCamp: bySrc ? bc : null, coh: ret ? coh : null, appSrc: appS ? aSrc : null, appOpen: appC ? aOpen : null, dur: durs ? dur : null, door: door ? dr8 : null, e28: e28 ? ed : null, fd: end >= FD_FROM ? fd || { error: true } : null };
  // the last good numbers stand in for a part that failed, but only for the same week (a new week starts clean)
  weekly = keep(fresh, weekly && weekly.end === end ? weekly : null, ["ev", "fails", "shared", "social", "days", "series", "app", "savers", "money", "sources", "pages", "bySource", "srcSeen", "byCamp", "coh", "appSrc", "appOpen", "dur", "door", "saversP", "e28", "sdoor", "alerts", "retWin"]);
  // a Google part that failed is asked again after a minute; Cloudflare alone after five, so its failure does not re-run the Google queries every minute
  weeklyAt = Date.now(); weeklyTtl = Object.keys(errors).some(k => k.startsWith("ga4")) ? 60e3 : Object.keys(errors).length ? 300e3 : 900e3; return weekly;
}

// Is the app public on Google Play? The store page answers 404 until the app is published to everyone; it flips to "live" only when anyone
// can install. Checked hourly with a time limit; playSeen is the last answer that counted. A request that comes while a check is running gets
// the last known answer (sharing the running check could leave later requests waiting forever if the first one is cancelled).
let play = null, playAt = 0, playSeen = null;
async function playStatus() {
  if (Date.now() - playAt < (play ? 3600e3 : 600e3)) return play;
  playAt = Date.now();
  try {
    const r = await fetch("https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&hl=he", { redirect: "manual", cf: { cacheTtl: 900 }, signal: AbortSignal.timeout(8e3) });
    if (r.status === 200 && (await r.text()).includes("com.ddsabag.pratirechev")) { play = "live"; playSeen = new Date().toISOString(); }
    else if (r.status === 404) { play = "review"; playSeen = new Date().toISOString(); }
  } catch {}
  return play;
}

// Where the production release stands, straight from Play Console (Play Developer API, a read-only list that needs no edit): in review,
// approved, rejected, published. Needs the Google Play Android Developer API enabled in the service account's Cloud project and the account
// invited in Play Console; until then { ok: false, why } and the screen keeps the store page check alone. Never throws.
// a side source that fails after it once answered keeps its last good answer (marked stale) and is asked again in 5 minutes. On a cold
// refresh about 45 Google calls start together and a Worker opens 6 connections at a time, so a call can wait its turn longer than its own
// timeout: a timeout says nothing about the source itself (26.10: GA time zone and Play reports showed "aborted due to timeout")
const keepGood = (prev, why) => prev && prev.ok ? { ...prev, stale: why } : { ok: false, why };
const sideFresh = (o, at, ttl) => o && Date.now() - at < (o.ok && !o.stale ? ttl : o.ok ? 300e3 : 900e3);
const SIDE_MS = 15e3;
let rel = null, relAt = 0;
async function playRelease(env) {
  if (sideFresh(rel, relAt, 900e3)) return rel;
  relAt = Date.now();
  try {
    const r = await fetch("https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.ddsabag.pratirechev/tracks/production/releases",
      { headers: { authorization: "Bearer " + await googleToken(env) }, signal: AbortSignal.timeout(SIDE_MS) });
    if (!r.ok) { const t = await r.text(); let m = t; try { m = JSON.parse(t).error.message || t; } catch {} rel = keepGood(rel, r.status + " " + String(m).replace(/\s+/g, " ").slice(0, 160)); }
    else {
      const list = ((await r.json()).releases || []).map(x => ({ name: String(x.releaseName || "").slice(0, 40), state: String(x.releaseLifecycleState || "").replace("RELEASE_LIFECYCLE_STATE_", "").toLowerCase(),
        code: Math.max(0, ...(x.activeArtifacts || []).map(a => Number(a.versionCode) || 0)) }));
      list.sort((a, b) => b.code - a.code);   // newest build first
      rel = { ok: true, at: new Date().toISOString(), list: list.slice(0, 3) };
    }
  } catch (e) { rel = keepGood(rel, String(e.message || e).slice(0, 160)); }
  return rel;
}

// Exact installs from Google Play's own statistics: the monthly reports Play Console writes to its Cloud Storage bucket (stats/installs and
// stats/store_performance, by country), read with the same service account. Needs the bucket name (var PLAY_REPORTS_BUCKET, "pubsite_prod_..."
// from Download reports > Statistics) and the account-level Play Console permission "View app information and download bulk reports".
// Google posts each day a few days late, so the week here is the last 7 days that have data. Until then { ok: false, why }. Never throws.
const PKG = "com.ddsabag.pratirechev";
const csvText = b => {   // Play writes UTF-16LE with a byte order mark; anything else is read as UTF-8
  const u = new Uint8Array(b), le = u[0] === 0xff && u[1] === 0xfe;
  if (!le && !(u.length > 1 && u[0] !== 0 && u[1] === 0)) return new TextDecoder().decode(u);
  const c = []; for (let i = le ? 2 : 0; i + 1 < u.length; i += 2) c.push(u[i] | u[i + 1] << 8);
  let s = ""; for (let i = 0; i < c.length; i += 8192) s += String.fromCharCode(...c.slice(i, i + 8192));
  return s;
};
const csvRows = t => {   // rows as objects keyed by the header in lower case letters only ("Daily User Installs" -> dailyuserinstalls)
  const split = l => { const o = []; let c = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(c.trim()); c = ""; } else c += ch; } o.push(c.trim()); return o; };
  const lines = t.split(/\r?\n/).filter(l => l.trim()), head = split(lines[0] || "").map(h => h.toLowerCase().replace(/[^a-z]/g, ""));
  return lines.slice(1).map(l => { const v = split(l), r = {}; head.forEach((h, i) => { r[h] = v[i]; }); return r; });
};
const isoDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : (t => isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10))(Date.parse(s + " UTC"));
let pst = null, pstAt = 0;
async function playStats(env, today) {
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0];
  if (!bucket) return { ok: false, why: "no bucket" };
  if (sideFresh(pst, pstAt, 3 * 3600e3)) return pst;
  pstAt = Date.now();
  try {
    const tok = await googleToken(env);
    const month = k => { const d = new Date(Date.parse(today.slice(0, 7) + "-15T12:00:00Z")); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 7).replace("-", ""); };
    const get = async (kind, m) => {
      const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(`stats/${kind}/${kind}_${PKG}_${m}_country.csv`)}?alt=media`,
        { headers: { authorization: "Bearer " + tok }, signal: AbortSignal.timeout(SIDE_MS) });
      if (r.status === 404) return null;   // this month's file does not exist yet
      if (!r.ok) { const t = await r.text(); let msg = t; try { msg = JSON.parse(t).error.message || t; } catch {} throw new Error(r.status + " " + String(msg).replace(/\s+/g, " ").slice(0, 140)); }
      return csvRows(csvText(await r.arrayBuffer()));
    };
    const [i0, i1, s0, s1] = await Promise.all([get("installs", month(-1)), get("installs", month(0)), get("store_performance", month(-1)), get("store_performance", month(0))]);
    if (!i0 && !i1) throw new Error("404 no installs report in the bucket for " + month(-1) + " or " + month(0));
    // per day: new users in Israel, new users abroad, users who uninstalled (Israel), all install events incl. reinstalls (Israel), store listing visitors and acquisitions (Israel)
    const day = {}, at = d => day[d] || (day[d] = [0, 0, 0, 0, 0, 0, 0]), num = v => Number(String(v || "").replace(/,/g, "")) || 0, cc = r => r.country ?? r.countryregion ?? "";
    let lastIL = "";
    const act = {}, mon = {};   // mon: device installs in every country per month, the way Play Console's "total installs" chart adds them up   // devices in Israel that have the app (active in the last 30 days), per day
    for (const r of [...(i0 || []), ...(i1 || [])]) {
      const d = isoDay(r.date || ""); if (!d) continue;
      const a = at(d), dv = num(r.dailydeviceinstalls);
      a[6] += dv; const mk = d.slice(0, 7); mon[mk] = mon[mk] || [0, "9999-12-31"]; mon[mk][0] += dv; if (dv && d < mon[mk][1]) mon[mk][1] = d;
      if (cc(r) === "IL") { a[0] += num(r.dailyuserinstalls); a[2] += num(r.dailyuseruninstalls); a[3] += num(r.installevents); act[d] = (act[d] || 0) + num(r.activedeviceinstalls); if (d > lastIL) lastIL = d; }
      else a[1] += num(r.dailyuserinstalls);
    }
    for (const r of [...(s0 || []), ...(s1 || [])]) { const d = isoDay(r.date || ""); if (d && cc(r) === "IL") { const a = at(d); a[4] += num(r.storelistingvisitors); a[5] += num(r.storelistingacquisitions); } }
    const last = Object.keys(day).sort().pop();   // the newest day Google has posted
    if (!last) throw new Error("the installs report has no rows");
    const sum = w => { const o = [0, 0, 0, 0, 0, 0, 0]; for (const [d, a] of Object.entries(day)) if (d >= w[0] && d <= w[1]) a.forEach((v, i) => { o[i] += v; });
      return { users: o[0], abroad: o[1], uninstalls: o[2], events: o[3], visitors: o[4], acquisitions: o[5], dev: o[6] }; };
    // the running total since the first install: the Worker reads only this month and last, so each month's sum is kept in KV (private) and added up
    let cum = null, cumFrom = null;
    try { if (env.ALERTS) { const K = "lv:play:months", old = (await env.ALERTS.get(K, "json")) || {}, all = { ...old };
      for (const [k, v] of Object.entries(mon)) all[k] = v;
      if (JSON.stringify(all) !== JSON.stringify(old)) await env.ALERTS.put(K, JSON.stringify(all));
      const ks = Object.keys(all).sort(); cum = ks.reduce((t, k) => t + (all[k][0] || 0), 0); cumFrom = ks.map(k => all[k]).find(v => v[0])?.[1] || null; } } catch {}
    const W = [addDays(last, -6), last], P = [addDays(last, -13), addDays(last, -7)];
    const wk = {}; for (let s = gSun(addDays(last, -42)); addDays(s, 6) <= last; s = addDays(s, 7)) { const o = sum([s, addDays(s, 6)]); wk[s] = [o.users, o.uninstalls]; }   // whole weeks, for the live goals
    pst = { ok: true, at: new Date().toISOString(), last, W, P, cur: sum(W), prev: sum(P), wk, cum, cumFrom, store: !!(s0 || s1), active: lastIL ? act[lastIL] : null, activeDay: lastIL || null };
  } catch (e) { pst = keepGood(pst, String(e.message || e).slice(0, 160)); }
  return pst;
}

// The store rating for milestone M3 (rating 4.5 or more, 21 ratings): Play Console's monthly reports in the same bucket. The average is the
// lifetime "Total Average Rating" of the newest day in stats/ratings; the count is every rating in reviews/ (a star rating with or without
// text, one row per person, from the first month on Play, 10.2026). A closed month's count is kept in KV (lv:rv:<yyyymm>) so a cold request
// reads two months, not every month since launch. Refreshed every 6 hours; { ok: false, why } until the reports exist. Never throws.
const csvAll = t => {   // like csvRows, but a quoted field may hold line breaks (review texts do)
  const rows = []; let row = [], c = "", q = false;
  for (let i = 0; i < t.length; i++) { const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(c.trim()); c = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(c.trim()); c = ""; if (row.some(v => v)) rows.push(row); row = []; }
    else c += ch; }
  row.push(c.trim()); if (row.some(v => v)) rows.push(row);
  const head = (rows.shift() || []).map(h => h.toLowerCase().replace(/[^a-z]/g, ""));
  return rows.map(v => { const r = {}; head.forEach((h, i) => { r[h] = v[i]; }); return r; });
};
const RV_FROM = "202610";
let prt = null, prtAt = 0;
async function playRatings(env, today) {
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0];
  if (!bucket) return { ok: false, why: "no bucket" };
  if (sideFresh(prt, prtAt, 6 * 3600e3)) return prt;
  prtAt = Date.now();
  try {
    const tok = await googleToken(env);
    const month = k => { const d = new Date(Date.parse(today.slice(0, 7) + "-15T12:00:00Z")); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 7).replace("-", ""); };
    const get = async path => {
      const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(path)}?alt=media`,
        { headers: { authorization: "Bearer " + tok }, signal: AbortSignal.timeout(SIDE_MS) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(r.status + " " + path);
      return csvAll(csvText(await r.arrayBuffer()));
    };
    const tally = rows => { const o = { n: 0, sum: 0, txt: 0, last: "" };
      for (const r of rows || []) { const st = Number(r.starrating); if (!(st >= 1 && st <= 5)) continue;
        o.n++; o.sum += st; if ((r.reviewtext || "").trim()) o.txt++; const d = isoDay(String(r.reviewsubmitdateandtime || "").slice(0, 10)); if (d > o.last) o.last = d; }
      return o; };
    const cur = month(0), prev = month(-1), closed = [];
    for (let k = -2; month(k) >= RV_FROM && k > -36; k--) closed.push(month(k));
    const [r0, r1, v0, v1, ...old] = await Promise.all([
      get(`stats/ratings/ratings_${PKG}_${cur}_overview.csv`), get(`stats/ratings/ratings_${PKG}_${prev}_overview.csv`),
      get(`reviews/reviews_${PKG}_${cur}.csv`), prev >= RV_FROM ? get(`reviews/reviews_${PKG}_${prev}.csv`) : null,
      ...closed.map(async m => { const k = "lv:rv:" + m, kept = env.ALERTS ? await env.ALERTS.get(k, "json").catch(() => null) : null;
        if (kept) return kept;
        const t = tally(await get(`reviews/reviews_${PKG}_${m}.csv`));
        if (env.ALERTS) await env.ALERTS.put(k, JSON.stringify(t)).catch(() => {});
        return t; })]);
    let avg = null, avgDay = "";
    for (const r of [...(r1 || []), ...(r0 || [])]) { const d = isoDay(r.date || ""), a = Number(r.totalaveragerating); if (d && a > 0 && d >= avgDay) { avg = a; avgDay = d; } }
    const all = [tally(v0), tally(v1), ...old], n = all.reduce((t, o) => t + o.n, 0), sum = all.reduce((t, o) => t + o.sum, 0);
    if (!r0 && !r1 && !n) throw new Error("404 no ratings or reviews report in the bucket yet");
    prt = { ok: true, at: new Date().toISOString(), avg: avg ?? (n ? Math.round(sum / n * 100) / 100 : null), avgDay: avgDay || null, own: avg == null,
      n, txt: all.reduce((t, o) => t + o.txt, 0), last: all.reduce((t, o) => (o.last > t ? o.last : t), "") || null };
  } catch (e) { prt = keepGood(prt, String(e.message || e).slice(0, 160)); }
  return prt;
}

// GA4 counts days in the property's time zone; the screen assumes Israel, so the technical drawer shows it (Admin API, read-only, daily). Never throws.
let gaTz = null, gaTzAt = 0;
async function gaTimeZone(env) {
  if (sideFresh(gaTz, gaTzAt, 864e5)) return gaTz;
  gaTzAt = Date.now();
  try {
    const r = await fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}`, { headers: { authorization: "Bearer " + await googleToken(env) }, signal: AbortSignal.timeout(SIDE_MS) });
    if (!r.ok) { const t = await r.text(); let m = t; try { m = JSON.parse(t).error.message || t; } catch {} gaTz = keepGood(gaTz, r.status + " " + String(m).replace(/\s+/g, " ").slice(0, 140)); }
    else gaTz = { ok: true, at: new Date().toISOString(), tz: (await r.json()).timeZone || "" };
  } catch (e) { gaTz = keepGood(gaTz, String(e.message || e).slice(0, 140)); }
  return gaTz;
}

const SC = "sc-domain:luchit.app";
let seo = null, seoAt = 0, seoTtl = 0;
async function collectSeo(env, today) {
  if (seo && Date.now() - seoAt < seoTtl) return { ...seo, cached: true };
  const t = await googleToken(env), base = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SC)}`;
  const errors = {}, safe = (p, k) => p.catch(e => { errors[k] = String(e.message || e).slice(0, 160); return null; });
  const q = async body => { const r = await fetch(base + "/searchAnalytics/query", { method: "POST", headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(SIDE_MS) }); if (!r.ok) throw new Error("search console " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 100)); return (await r.json()).rows || []; };
  const end = addDays(today, -3), w1 = [addDays(end, -6), end], w0 = [addDays(end, -13), addDays(end, -7)], d28 = [addDays(end, -27), end];
  const win = w => ({ startDate: w[0], endDate: w[1] });
  const [cur, prev, days, queries, pages, sm] = await Promise.all([
    safe(q({ ...win(w1) }), "seo totals"), safe(q({ ...win(w0) }), "seo prev"),
    safe(q({ ...win(d28), dimensions: ["date"], rowLimit: 40 }), "seo days"),
    safe(q({ ...win(d28), dimensions: ["query"], rowLimit: 250 }), "seo queries"),
    safe(q({ ...win(d28), dimensions: ["page"], rowLimit: 25 }), "seo pages"),
    safe(fetch(base + "/sitemaps", { headers: { authorization: "Bearer " + t } }).then(async r => { if (!r.ok) throw new Error("sitemaps " + r.status); return (await r.json()).sitemap || []; }), "seo sitemaps")]);
  const tot = r => r && r[0] ? { clicks: r[0].clicks, imps: r[0].impressions, ctr: r[0].ctr, pos: r[0].position } : null;
  const row = r => [r.keys[0], r.clicks, r.impressions, r.ctr, r.position];
  const fresh = { errors, range: w1, cur: cur ? tot(cur) : null, prev: prev ? tot(prev) : null, days: days ? days.map(r => [r.keys[0], r.clicks, r.impressions]).sort() : null,
    queries: queries ? queries.map(row) : null, pages: pages ? pages.map(row) : null,
    sitemaps: sm ? sm.map(x => ({ path: x.path, submitted: (x.contents || []).reduce((a, c) => a + Number(c.submitted || 0), 0), errors: Number(x.errors || 0), warnings: Number(x.warnings || 0), last: x.lastDownloaded || null })) : null };
  // a week with no clicks or views at all is an answer (zeros), not a missing number
  if (cur && !fresh.cur) fresh.cur = { clicks: 0, imps: 0, ctr: 0, pos: null };
  if (prev && !fresh.prev) fresh.prev = { clicks: 0, imps: 0, ctr: 0, pos: null };
  seo = keep(fresh, seo && seo.range && seo.range[1] === w1[1] ? seo : null, ["cur", "prev", "days", "queries", "pages", "sitemaps"]);
  seoAt = Date.now(); seoTtl = Object.keys(errors).length ? 60e3 : 1800e3; return seo;
}

// agent news for the flashes card: what .github/scripts/flash.mjs writes (branch "flashes", public-safe text), and every alert the router
// recorded as sent to Telegram (branch "alert-state": the key's fixed Hebrew headline he and section sc, never the message text). Most
// alerts go only through the router, so without it the card stopped at 16.10. A router alert of the same kind and the same weight (news, or
// a failure / a decision) within 10 minutes of a flash.mjs item is the same news and is left out. l: alert = a failure, wait = asks for the
// owner's decision, info = news only. How a problem ended is news, never an alert: "fixed" (closed by a check that passed, and told) is
// "✅ טופל", a self-repair (the "quiet" entry that closed its own item, outcome self) is "✅ תוקן לבד". q 1: a failure that needs no one's
// attention now (sent quietly, or closed since), so the attention list does not count it.
const RKIND = k => { const f = String(k).split(":")[0];
  return /^(review|review3|vitals|reviews)$/.test(f) ? "reviews" : /^(ship|listing|watch|safety|prod)$/.test(f) ? "release"
    : /^(guard|ministry|checker|truth|catalog|stl)$/.test(f) ? "data" : /^(seo|seo-auto|mention|mag)$/.test(f) ? "content" : "infra"; };
// shadow entries (sh 1): the caller sent as td says; routed ones: the router sent it (loud, at night, a reminder, quietly, or how it ended),
// or handed it back to the caller's own send
const RSENT = e => e.sh === 1 ? e.td !== "none" : ["loud", "night", "remind", "remind-night", "quiet", "fixed"].includes(e.a) || (["legacy", "failed"].includes(e.a) && e.td !== "none");
let flashes = null, flashesAt = 0, flRaw = [], stRaw = null;
async function getFlashes() {
  if (flashes && Date.now() - flashesAt < 300e3) return flashes;
  const get = async path => { try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/" + path, { cf: { cacheTtl: 120 }, signal: AbortSignal.timeout(8e3) }); return r.ok ? await r.json() : null; } catch { return null; } };
  const [fl, st] = await Promise.all([get("flashes/flashes.json"), get("alert-state/state.json")]);   // a failed read keeps the last good one
  if (Array.isArray(fl)) flRaw = fl;
  if (st && Array.isArray(st.log)) stRaw = st;
  const own = flRaw.filter(f => f && f.t && f.x), at = f => Date.parse(f.t);
  const routed = stRaw ? stRaw.log.filter(e => e && e.he && e.t && RSENT(e)).map(e => {
    const it = (stRaw.items || {})[e.k] || {}, u = it.u, link = Array.isArray(u) && typeof u[0] === "string" && u[0].startsWith("https://") ? u[0] : "";
    const done = e.a === "fixed" ? "✅ טופל: " : e.a === "quiet" && it.out === "self" && it.outAt === e.t ? "✅ תוקן לבד: " : "";
    const l = done ? "info" : e.sc === "fail" ? "alert" : e.sc === "wait" ? "wait" : "info";
    const q = l === "alert" && (e.a === "quiet" || (it.open === false && Date.parse(it.outAt) >= Date.parse(e.t)));
    return { t: e.t, k: RKIND(e.k), l, x: done + e.he, ...(q ? { q: 1 } : {}), ...(link ? { u: link } : {}) };
  }).filter(r => !own.some(f => f.k === r.k && (f.l === "info") === (r.l === "info") && Math.abs(at(f) - at(r)) < 600e3)) : [];
  flashes = [...own, ...routed].sort((a, b) => at(b) - at(a)).slice(0, 30);
  flashesAt = Date.now(); return flashes;
}

// the page gets the index numbers and the bots board (each scheduled workflow's latest run on main, from Live watch's bots-status.mjs)
const slimMetrics = m => { const x = m && m.index, b = m && m.bots;
  return { ...(x ? { index: { indexed: x.indexed, crawledNotIndexed: x.crawledNotIndexed, inspected: x.inspected, total: x.total, at: x.at } } : {}),
    ...(b && Array.isArray(b.list) ? { bots: { at: b.at, list: b.list.map(o => ({ n: o.n, f: o.f, p: o.p, c: o.c, t: o.t, u: o.u, run: o.run, he: o.he, w: o.w, s: o.s })) } } : {}) }; };
// aggregate numbers published by the workflows (branch "flashes", metrics.json), e.g. how many pages Google reports as indexed
let metrics = null, metricsAt = 0;
async function getMetrics() {
  if (metrics && Date.now() - metricsAt < 300e3) return metrics;
  try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/flashes/metrics.json", { cf: { cacheTtl: 120 }, signal: AbortSignal.timeout(SIDE_MS) }); metrics = r.ok ? await r.json() : (metrics || {}); } catch { metrics = metrics || {}; }
  metricsAt = Date.now(); return metrics;
}

// what the bots changed by themselves (autopilot rules, strategy/autopilot-rules.md, Dudu 25.10): branch "autopilot", log.json, a mirror of
// the private change log with no numbers in it (autopilot-mirror.mjs in the project files masks them): each zone's mode and the latest rows
let auto = null, autoAt = 0;
async function getAuto() {
  if (auto && Date.now() - autoAt < 300e3) return auto;
  try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/autopilot/log.json", { cf: { cacheTtl: 120 }, signal: AbortSignal.timeout(8e3) }); if (r.ok) auto = await r.json(); } catch {}
  autoAt = Date.now(); return auto;
}
// what is planned ahead (Dudu 26.10: "יומן בדשבורד לייב עם דברים מתוכננים קדימה"): branch "calendar", calendar.json, written every morning by
// the measurement thread from the scheduled tasks and the thread capsules (no numbers in it): dated items, open items with no date, and the
// recurring ones; "me" marks what needs Dudu. The page hides dated items that already passed, so a late refresh never shows the past as ahead
let cal = null, calAt = 0;
async function getCal() {
  if (cal && Date.now() - calAt < 60e3) return cal;
  try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/calendar/calendar.json", { cf: { cacheTtl: 60 }, signal: AbortSignal.timeout(8e3) }); if (r.ok) cal = await r.json(); } catch {}
  calAt = Date.now(); return cal;
}
// the autopost queue's own record (branch social-queue, state.json): the publishing board takes each post's outcome from here on every load,
// so a post the bot put up reads "פורסם" within minutes, not when the calendar bot next runs (5.11.2026: GitHub skipped most of Live watch's
// half-hourly runs and the backup clock starts it about every 2 hours; Dudu saw the 20:30 reel as not up an hour after it was). Same rules as
// calendar-refresh.mjs buildPubs: a final status as is, "ready" = waiting for the version, anything else planned; the worst target wins.
let queue = null, queueAt = 0, queueOk = 0;
async function getQueue() {
  if (queue && Date.now() - queueAt < 60e3) return queue;
  try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/social-queue/state.json", { cf: { cacheTtl: 60 }, signal: AbortSignal.timeout(8e3) });
    if (r.ok) { const j = await r.json(); if (j && j.posts && typeof j.posts === "object") { queue = j.posts; queueOk = Date.now(); } } } catch {}
  queueAt = Date.now(); return queue;
}
const PUB_OK = new Set(["done", "missed", "failed", "unsure"]), PUB_RANK = { failed: 5, missed: 4, unsure: 3, planned: 2, wait: 1, done: 0 };
const PUB_LINK = /^https:\/\/(www\.)?(facebook|instagram|tiktok)\.com\/[\w\/.?=&%-]{1,200}$/;
function livePubs(cal, posts, okAt) {
  if (!cal || !Array.isArray(cal.pubs) || !posts) return cal;
  for (const o of cal.pubs) {
    if (o.src !== "auto" || !o.q || !o.q.length) continue;
    const st = {}, link = {};
    for (const c of o.ch) { let w = null;
      for (const q of o.q) { const p = posts[q + "/" + c] || {}, v = PUB_OK.has(p.status) ? p.status : p.status === "ready" ? "wait" : "planned";
        if (w === null || PUB_RANK[v] > PUB_RANK[w]) w = v; if (!link[c] && PUB_LINK.test(p.link || "")) link[c] = p.link; }
      st[c] = w || "planned"; }
    o.st = st; o.link = link;
  }
  cal.qAt = okAt ? new Date(okAt).toISOString() : null;
  return cal;
}
const cut = (x, k) => String(x || "").slice(0, k);
const calId = x => /^[a-z0-9-]{1,60}$/.test(x || "") ? x : "";
// ==== live goals engine (begin) ====
// Live goals (CEO spec 5.11.2026, reports/live-goals/spec-2026-11-05.html in the project files; Dudu 5.11 18:42 "יעדים חיים ... יתעדכנו לבד").
// Since live-75 (Dudu 1.12.2026: "לבחון ולחקור לעניין היעדים, אם נחוץ בכלל, מה נחוץ ואיפה ... במקומות שנדרש היעד - לבצע") a number carries a
// goal only where a decision hangs on it, its owner can move it inside the week it is judged on, and the week is big enough to tell a move
// from noise. That leaves three kinds of line. The road (road): the weekly car checks against the line that leads to the 31.3 gate. A
// standard (health): a fixed bar from outside (Play vitals, Core Web Vitals) or our own rule, crossed or not. A decision line (line). Every
// other number is watched (watch): its value and its 90% interval are kept, with no target, no colour and no proposal. The rules for a
// monthly goal (anchor, floor, cap, proposal) stay for a record that is given a goal again, as after the 31.3 decision.
// Level from our data (the median of the last 4 whole weeks), slope from the plan, health lines from outside standards. A goal is set once a
// month (the first Sunday) and judged every Sunday on the week Sunday to Saturday that ended the day before. It rises by itself and never
// falls by itself: a lower goal is a proposal that waits for Dudu ("מאשר" / "להשאיר" on the page, through lv:act). Pure code, no I/O:
// gTick(state, rows, today, acts, mode) -> the new state; the Worker keeps it in KV (lv:goals) and .github/scripts/goals-check.mjs runs this
// same block for its selftest and backtest. No numbers leave the Worker except to the page and the private KPI file.
const G_START = "2026-11-08", G_LAUNCH = "2026-10-18", G_OLD_UNTIL = "2026-11-22", G_GATE = "2027-03-31", G_MAR = "2027-03-31", G_OCT = "2027-10-31";
// the plan's weekly lines (reports/marketing-goals-2026-10.json, the same numbers as GOALS in the page): [cons, base, opt] where the line
// starts, at the end of March 2027 and at the end of October 2027. The slope of a week is the plan's average weekly growth over its part of
// the year (start to 31.3, then 31.3 to 31.10), so the month-to-month wiggles of the plan do not make one week easy and the next one steep.
const G_PLAN = {
  weekly_checks: { from: ["2026-10-25", [170, 170, 170]], mar: [320, 470, 800], oct: [740, 1430, 3540] },
  installs_week: { from: ["2026-11-30", [30, 40, 50]], mar: [60, 90, 155], oct: [105, 210, 525] },
  google_clicks_week: { from: ["2026-11-30", [4, 5, 6]], mar: [22, 33, 57], oct: [95, 190, 475] } };
const G_BAND = ["cons", "base", "opt"], G_BANDN = { cons: "הזהיר", base: "הבסיס", opt: "הגבוה" };
// one-time re-anchors Dudu asked for, each applied once by its id and logged. 19.11.2026, Dudu in the CEO thread: "האם היעדים רציונליים?
// אפשר לנתח אותם ולעדכן בהתאם לסטטוס?" The first anchors leaned on the launch week and the viral week, and the 90% floor kept them from
// coming down. Car checks and installs: the anchor is the week 8-14.11 and the slope 5% a week until 31.3. On the first Sunday after the week
// 15-21.11 closes, if its car checks are above the line, the checks anchor is the mean of the two weeks (anchored on 15.11). Open proposals to
// lower these goals close. Not applied after `by` (the next month's anchor would already be set).
const G_RE = [{ id: "re-1911", keys: ["checks", "installs"], w: "2026-11-08", rate: 1.05, until: G_MAR, by: "2026-12-05", two: { k: "checks", w: "2026-11-15", over: 1400 } }];
// the 31.3 gate's decision lines for weekly car checks (strategy, autopilot-rules.md): at or above go on, under the second change course
const G_GATEL = { checks: { go: 3000, turn: 1700 } };
// t: growth (a weekly count), ratio (a share of something, x of n), line (a fixed decision line), health (a fixed outside bar), track (no goal)
// road: the growth goal is the line from the month's level to that gate line (G_GATEL). watch: counted and kept, never judged against a goal
// lens 1: one of the 8 judged on the CEO lens. lag 1: judged a week late, once the data is whole (day 1 and day 7 returns, Search Console)
const G_REC = [
  { k: "checks", t: "growth", road: "checks", lens: 1, plan: "weekly_checks", u: "n", owner: "שיווק", name: "בדיקות רכב בשבוע", src: "5% עד 7% בשבוע הוא קצב טוב לחברה צעירה, 10% יוצא דופן (Paul Graham, Startup = Growth)" },
  { k: "installs", t: "growth", watch: 1, lens: 1, plan: "installs_week", u: "n", owner: "שיווק", name: "התקנות בשבוע (ישראל)", src: "בלי יעד: ההתקנות אינן תנאי ב-31.3, ושבוע של כמה עשרות התקנות זז גם בלי סיבה. נבחן מול הטווח הרגיל שלו" },
  { k: "d1", t: "ratio", watch: 1, lens: 1, lag: 1, bench: 22.5, u: "pct", owner: "מוצר", name: "חזרה למחרת, משתמשים חדשים", src: "בלי יעד שבועי: מכמה עשרות התקנות בשבוע טווח הטעות רחב מכל יעד סביר, והמספר זז רק כשהאפליקציה משתנה. נשפט בכל גרסה חדשה. לשם השוואה, באנדרואיד: 20% עד 25% (AppsFlyer 2025, Adjust, Phiture)" },
  { k: "save1", t: "ratio", watch: 1, lens: 1, plus: 1, u: "pct", owner: "מוצר", name: "שמירת רכב ביום ההתקנה", src: "בלי יעד שבועי: אין רף מקובל, והמספר זז רק כשהאפליקציה משתנה. נשפט בכל גרסה חדשה" },
  { k: "ret7x", t: "line", lens: 1, lag: 1, line: 3, u: "x", owner: "אסטרטגיה", name: "חזרה תוך 7 ימים: שומרים מול לא שומרים", src: "קו החלטה, לא יעד: מתחת לקו ההחלטות שכבר התקבלו נשארות. פי 3 לאפליקציית אייפון; לתיק הרכב הקו הוא פי 1.5" },
  { k: "share", t: "ratio", watch: 1, lens: 1, bench: 3, cnt: 1, u: "per100", owner: "מוצר", name: "שיתופים ל-100 בדיקות", src: "בלי יעד: בשבוע יש שיתופים בודדים, ולכן המספר קופץ מעצמו. מוצג כשאלה פתוחה", dep: "תלוי בשינוי במוצר: בלי שינוי בדרך לשתף, המספר לא צפוי לזוז" },
  { k: "google", t: "growth", watch: 1, lens: 1, lag: 1, plan: "google_clicks_week", u: "n", owner: "חיפוש (SEO)", name: "קליקים מגוגל בשבוע", src: "בלי יעד שבועי: חיפוש נבנה בחודשים, ושבוע של כמה עשרות קליקים זז גם בלי סיבה. נבחן בשאלה אם אנשים מגיעים בלי דחיפה" },
  { k: "fail", t: "health", lens: 1, warn: 2, bad: 3, lower: 1, min: 100, u: "pct", owner: "נתונים", name: "בדיקות שנכשלו", src: "הכלל שלנו: עד 2%; התרחיש הזהיר של התוכנית: 3%" },
  { k: "crash", t: "health", warn: 1, bad: 1.09, lower: 1, min: 50, u: "pct", owner: "מוצר", name: "קריסות באפליקציה", src: "Google Play, Android vitals: 1.09%" },
  { k: "anr", t: "health", warn: .43, bad: .47, lower: 1, min: 50, u: "pct", owner: "מוצר", name: "האפליקציה לא מגיבה (ANR)", src: "Google Play, Android vitals: 0.47%" },
  { k: "lcp", t: "health", warn: 2.5, bad: 4, lower: 1, u: "s", owner: "חיפוש (SEO)", name: "מהירות האתר (LCP)", src: "Core Web Vitals של גוגל: עד 2.5 שניות טוב, מעל 4 גרוע" },
  { k: "weberr", t: "health", warn: 1.5, bad: 3, lower: 1, cnt: 1, min: 100, u: "per100", owner: "מוצר", name: "שגיאות בקוד שלנו באתר ל-100 בדיקות", src: "הרמה שלנו לפני 1.38: 1.5; שגיאות בלי קובץ או מסקריפט שהוזרק (שורה 1) לא נספרות" },
  { k: "slow", t: "health", warn: 10, bad: null, lower: 1, min: 100, u: "pct", owner: "נתונים", name: "בדיקות איטיות (מעל 5 שניות)", src: "הכלל שלנו: תשומת לב מעל 10%. בצד המקור, בלי ידית שלנו, לכן לעולם לא אדום" },
  { k: "rating", t: "health", warn: 4.5, bad: 4.5, lower: 0, fixed: 1, need: 60, u: "stars", owner: "מוצר", name: "דירוג ב-Play", src: "השער של 31.3: לפחות 4.5, עם 60 דירוגים (לבקשתך, 19.11)" },
  { k: "uninst", t: "track", u: "pct", owner: "מוצר", name: "הסרות מתוך התקנות", src: "מעקב בלי יעד: אין החלטה שתלויה בו" },
  { k: "file", t: "track", u: "pct", owner: "מוצר", name: "\"תיק חי\" מתוך ההתקנות", src: "מעקב בלי יעד: תיק הרכב נבחן בקו ההחלטה שלו, החזרה של מי ששמר רכב" },
  { k: "leads", t: "track", u: "n", owner: "אסטרטגיה", name: "פניות עסקיות", src: "יעד רק כשמתחילה פנייה לסוחרים" },
  { k: "pages", t: "track", u: "n", owner: "חיפוש (SEO)", name: "עמודים באינדקס של גוגל", src: "מעקב בלי יעד: המספר נקבע במה שמתפרסם" }];
const G_BY = Object.fromEntries(G_REC.map(r => [r.k, r]));
const gAdd = (d, k) => new Date(Date.parse(d + "T12:00:00Z") + k * 864e5).toISOString().slice(0, 10);
const gDays = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
const gSun = d => gAdd(d, -new Date(d + "T12:00:00Z").getUTCDay());   // the Sunday that starts the week of day d
const gFirstSun = d => Number(d.slice(8)) <= 7;                        // a Sunday in the first 7 days of its month starts a goal month
const gMed = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : null; };
const gR = (x, k = 1) => x == null || !isFinite(x) ? null : Math.round(x * 10 ** k) / 10 ** k;
// the plan's weekly growth on the week that ends on day e, for a band
function gRate(plan, band, e) {
  const P = G_PLAN[plan], b = Math.max(0, G_BAND.indexOf(band));
  if (e <= G_MAR) return Math.pow(P.mar[b] / P.from[1][b], 7 / gDays(P.from[0], G_MAR));
  return Math.pow(P.oct[b] / P.mar[b], 7 / gDays(G_MAR, G_OCT));
}
// 90% intervals: Wilson for a share, exact-ish Poisson (Wilson-Hilferty) for a count
const GZ = 1.645;
function gWilson(x, n) { if (!n) return [null, null]; const p = x / n, d = 1 + GZ * GZ / n, c = p + GZ * GZ / (2 * n), h = GZ * Math.sqrt(p * (1 - p) / n + GZ * GZ / (4 * n * n)); return [(c - h) / d, (c + h) / d]; }
function gPois(x) { const lo = x <= 0 ? 0 : x * Math.pow(1 - 1 / (9 * x) - GZ / (3 * Math.sqrt(x)), 3), y = x + 1, hi = y * Math.pow(1 - 1 / (9 * y) + GZ / (3 * Math.sqrt(y)), 3); return [lo, hi]; }
// a metric's value in a week's row: { v } for a plain number, { x, n } for a share (percent, or per 100 for counts), the ratio of two shares for a line
function gVal(r, o) {
  if (!o) return null;
  if (r.t === "line") return o.ns > 0 && o.nn > 0 && o.xn > 0 ? (o.xs / o.ns) / (o.xn / o.nn) : null;
  if (o.n != null) return o.n > 0 ? 100 * o.x / o.n : null;
  return o.v == null || !isFinite(o.v) ? null : o.v;
}
// the weeks a metric can be judged on, oldest first: [week, row] with a value, up to week w
const gHist = (st, r, w) => Object.keys(st.rows).sort().filter(x => x <= w && x >= G_LAUNCH && gVal(r, st.rows[x][r.k]) != null).map(x => [x, st.rows[x][r.k]]);
// a share pooled over the last k weeks ending at w (each part summed)
function gPool(st, r, w, k) { const H = gHist(st, r, w).filter(([x]) => gDays(x, w) < 7 * k); const o = {}; for (const [, v] of H) for (const f of ["x", "n", "xs", "ns", "xn", "nn"]) if (v[f] != null) o[f] = (o[f] || 0) + v[f]; return { o, weeks: H.map(([x]) => x) }; }
// a growth goal's weekly growth on the week that ends on day e: a slope set by a re-anchor for the weeks that start by its end date, otherwise the plan's
const gSlope = (g, r, e) => g && g.rate && gAdd(e, -6) <= (g.until || G_MAR) ? g.rate : gRate(r.plan, g && g.b, e);
// a growth goal's target for week w (its Sunday): the anchor times the weekly growth for every week since the anchor's week
function gTarget(g, r, w) {
  if (!g || g.a == null || !g.aw || w <= g.aw) return null;
  if (g.flat != null) return g.flat;
  let t = g.a; for (let x = gAdd(g.aw, 7); x <= w; x = gAdd(x, 7)) t *= gSlope(g, r, gAdd(x, 6));
  return t;
}
// the week a metric judges on a Sunday J: the week that ended the day before, or the one before it for a lagged metric
const gWeekOf = (r, J) => gAdd(J, -7 - 7 * (r.lag || 0));
function gLog(st, J, k, kind, txt) { st.log.unshift({ at: J, k, kind, txt }); st.log = st.log.slice(0, 120); }
// judge one metric for its week, on Sunday J
function gJudge(st, r, J) {
  const w = gWeekOf(r, J), row = st.rows[w], g = st.g[r.k] ||= {};
  if (w < G_LAUNCH || !row || gVal(r, row[r.k]) == null) return;
  let v = gVal(r, row[r.k]), tgt = null, lo = null, hi = null, s = "early", pooled = 0;
  if (r.t === "growth") {
    tgt = r.watch ? null : gTarget(g, r, w);
    if (r.watch) { [lo, hi] = gPois(v); s = "ref"; }
    else if (tgt != null) { [lo, hi] = gPois(v); s = v >= tgt ? "ok" : v >= .9 * tgt || hi >= tgt ? "warn" : "bad"; } else s = "cal";
  } else if (r.t === "ratio" || r.t === "line") {
    let o = row[r.k];
    const size = r.t === "line" ? (o.ns || 0) + (o.nn || 0) : o.n || 0;
    if (size < 100) { o = gPool(st, r, w, 4).o; pooled = 1; v = gVal(r, o); }
    tgt = r.t === "line" ? r.line : !r.watch && g.T != null && g.ps && w >= g.ps ? g.T : null;
    const big = r.t === "line" ? (o.ns || 0) >= 10 && (o.nn || 0) >= 10 && o.xs > 0 && o.xn > 0 : (o.n || 0) >= 30;
    if (v == null || !big) s = "early";
    else {
      if (r.t === "line") { const se = Math.sqrt(1 / o.xs - 1 / o.ns + 1 / o.xn - 1 / o.nn); lo = v * Math.exp(-GZ * se); hi = v * Math.exp(GZ * se); }
      else if (r.cnt) { const [a, b] = gPois(o.x); lo = 100 * a / o.n; hi = 100 * b / o.n; }
      else { const [a, b] = gWilson(o.x, o.n); lo = 100 * a; hi = 100 * b; }
      s = r.watch ? "ref" : tgt == null ? "cal" : v >= tgt ? "ok" : hi >= tgt ? "warn" : "bad";
      // a decision line is not a growth target (strategy 29.11): under it the decisions already made hold, so it reads neutral, never red
      if (r.t === "line" && s !== "ok" && s !== "cal") s = "ref";
    }
  } else if (r.t === "health") {
    const o = row[r.k], warn = g.warn ?? r.warn;
    if (o.n != null && o.n < (r.min || 0)) s = "early";
    else {
      if (o.n != null) { if (r.cnt) { const [a, b] = gPois(o.x); lo = 100 * a / o.n; hi = 100 * b / o.n; } else { const [a, b] = gWilson(o.x, o.n); lo = 100 * a; hi = 100 * b; } }
      if (r.lower) s = v <= warn ? "ok" : r.bad == null || v <= r.bad ? "warn" : lo != null && lo <= r.bad ? "warn" : "bad";
      else s = v >= warn ? "ok" : "bad";
      // a count to reach by the gate (the ratings): on a straight line from the launch; behind the line a good level is amber
      if (r.need && o.c != null) { const pace = r.need * Math.min(1, gDays(G_LAUNCH, gAdd(w, 6)) / gDays(G_LAUNCH, G_GATE)); g.c = o.c; g.pace = gR(pace, 0); if (s === "ok" && o.c < pace) s = "warn"; }
    }
    tgt = warn;
  } else return;
  (g.j ||= {})[w] = [gR(v, 2), gR(tgt, 2), s, gR(lo, 2), gR(hi, 2), pooled];
}
// after judging: a growth goal that was green 3 weeks of the last 4 moves up a band at the next month; 3 red of 4 tells the owner's thread
function gLearn(st, r, J) {
  const g = st.g[r.k]; if (!g || !g.j || r.watch) return;
  const last = Object.keys(g.j).sort().slice(-4).map(w => g.j[w][2]), ok = last.filter(s => s === "ok").length, bad = last.filter(s => s === "bad").length;
  if (r.t === "growth" && last.length === 4 && ok >= 3 && g.b !== "opt" && !g.nb && !(g.rate && J <= (g.until || G_MAR))) { g.nb = G_BAND[G_BAND.indexOf(g.b) + 1]; gLog(st, J, r.k, "band", "3 מתוך 4 השבועות האחרונים בירוק: מהחודש הבא השיפוע עולה לתרחיש " + G_BANDN[g.nb] + " של התוכנית"); }
  const red = last.length === 4 && bad >= 3;
  if (red && !g.red) { g.red = J; gLog(st, J, r.k, "red", r.road ? "3 מתוך 4 השבועות האחרונים מתחת לקו ל-31.3: השרשור של " + r.owner + " מתבקש לבדוק מה משנים בתוכנית (הקו עצמו לא זז)" : "3 מתוך 4 השבועות האחרונים באדום: השרשור של " + r.owner + " מתבקש לבדוק מה גורם לזה"); }
  if (!red && g.red) delete g.red;
}
// The health lines are standards, and they stay where the standard put them. Until live-75 a line moved halfway to where we were after 8
// calm weeks; such a line follows the noise, and the next ordinary week reads as a fault. A line a past run moved (g.warn) is still honoured.
// a new month (or the first live Sunday): growth anchors and ratio targets from the weeks so far
function gMonth(st, r, J) {
  if (r.watch) return;
  const g = st.g[r.k] ||= {}, w = gWeekOf(r, J), first = g.ps == null;
  if (r.t === "growth") {
    const H = gHist(st, r, w).slice(-4); if (H.length < 2) return;
    const vs = H.map(([, o]) => gVal(r, o)), med = gMed(vs), prev = g.a;
    // the road: from the level of the last weeks to the gate's go-on line, by the week of the gate. No floor, no cap and no proposal: the
    // gate does not move, so what moves is the weekly growth the line asks for, and that number is the one to read
    const go = r.road && G_GATEL[r.road] ? G_GATEL[r.road].go : null, left = go ? Math.round(gDays(w, gSun(G_GATE)) / 7) : 0;
    if (go && left >= 1 && med > 0) {
      const over = med >= go, rate = over ? 1 : Math.pow(go / med, 1 / left);
      for (const p of st.props) if (p.k === r.k && p.st === "open") { p.st = "re"; p.ans = J; }
      delete g.nb; g.b ||= "base";
      Object.assign(g, { a: over ? go : med, aw: w, aws: H.map(([x, o]) => [x, gR(gVal(r, o), 1)]), med: gR(med, 1), ps: J, rate, until: G_GATE, flat: null,
        why: over ? "הרמה שלנו כבר מעל קו ההמשך: הקו הוא קו ההמשך עצמו" : "הקו ל-31.3: מחציון " + H.length + " השבועות האחרונים עד קו ההמשך של ההכרעה" });
      gLog(st, J, r.k, first ? "set" : "month", over ? "הקו ל-31.3: הרמה שלנו מעל קו ההמשך" : "הקו ל-31.3 צויר מחדש מחציון " + H.length + " השבועות האחרונים: נדרשים " + gR((rate - 1) * 100, 1) + "% בשבוע");
      return;
    }
    let a = med, why = "חציון של " + H.length + " השבועות האחרונים";
    if (!first && prev != null) {
      if (med < .9 * prev) { a = .9 * prev; why = "החציון נמוך מ-90% מהעוגן הקודם, לכן היעד לא יורד לבד: העוגן נשאר על 90%"; if (med < .95 * a) gPropose(st, r, J, a, med, "4 שבועות מתחת לקצב: החציון של השבועות האחרונים נמוך ביותר מ-10% מהעוגן הקודם"); }
      else if (med > 1.5 * prev) { a = 1.5 * prev; why = "החציון גבוה מפי 1.5 מהעוגן הקודם: העוגן עולה עד פי 1.5 בחודש אחד, והשאר בחודש הבא"; }
    }
    if (g.nb) { g.b = g.nb; delete g.nb; } else g.b ||= "base";
    Object.assign(g, { a, aw: w, aws: H.map(([x, o]) => [x, gR(gVal(r, o), 1)]), med: gR(med, 1), ps: J, why, flat: null });
    gLog(st, J, r.k, first ? "set" : "month", "עוגן " + gR(a, 0) + " (" + why + "), שיפוע " + gR((gSlope(g, r, gAdd(J, 6)) - 1) * 100, 1) + "% בשבוע" + (g.rate && J <= (g.until || G_MAR) ? " עד 31.3" : " מהתרחיש " + G_BANDN[g.b] + " של התוכנית"));
  } else if (r.t === "ratio") {
    const cur = gPool(st, r, w, 4); if (cur.weeks.length < 2) return;
    const cv = gVal(r, cur.o), H = gHist(st, r, w);
    let best = g.best ?? null;
    for (let i = 0; i < H.length; i++) { const ws = H.slice(Math.max(0, i - 3), i + 1); if (ws.length < Math.min(4, H.length)) continue; const p = gPool(st, r, ws[ws.length - 1][0], 4).o, v = gVal(r, p); if (v != null && (best == null || v > best)) best = v; }
    let T = r.bench != null ? (cv >= r.bench ? best : Math.max(best, cv + (r.bench - cv) / 4)) : best + (r.plus || 0), why = r.bench != null ? (cv >= r.bench ? "הגענו לרף: היעד הוא השיא שהוחזק" : "הגבוה מבין השיא שהוחזק לבין הנוכחי ועוד רבע מהפער לרף") : "השיא שהוחזק ועוד " + r.plus + " נקודה";
    const prevT = g.T;
    if (!first && prevT != null && T < prevT) { if (T < .95 * prevT) gPropose(st, r, J, prevT, T, "4 השבועות האחרונים נמוכים מהיעד הקודם"); T = prevT; why = "היעד לא יורד לבד: נשאר כמו בחודש הקודם"; }
    Object.assign(g, { T, best, cur: gR(cv, 2), cws: cur.weeks, ps: J, why });
    gLog(st, J, r.k, first ? "set" : "month", "יעד " + gR(T, 2) + " (" + why + "; הנוכחי " + gR(cv, 2) + (r.bench != null ? ", הרף " + r.bench : "") + ")");
  }
}
// the one-time re-anchors (G_RE): step 1 sets the anchor on the week w once that week is whole and live goals exist; step 2, once the week
// two.w is whole, moves the anchor of two.k to the mean of the two weeks if that week is above two.over. Each step runs once and is logged
function gRe1(st, J, list) {
  const done = st.re ||= {};
  for (const R of list || []) {
    if (done[R.id]) continue;
    if (J > R.by) { done[R.id] = "skip " + J; continue; }
    const row = st.rows[R.w]; if (!row || !R.keys.some(k => st.g[k] && st.g[k].a != null)) continue;
    for (const k of R.keys) {
      const r = G_BY[k], g = st.g[k], v = g && g.a != null ? gVal(r, row[k]) : null; if (v == null) continue;
      Object.assign(g, { a: v, aw: R.w, aws: [[R.w, gR(v, 1)]], med: gR(v, 1), rate: R.rate, until: R.until, why: "עוגן חדש לבקשתך (19.11): השבוע של " + gDm(R.w) + ", בלי שבוע ההשקה והשבוע הוויראלי" });
      delete g.nb; if (g.flat != null) { g.flat = null; g.flat = gR(gTarget(g, r, gSun(J)), 1); }
      for (const p of st.props) if (p.k === k && p.st === "open") { p.st = "re"; p.ans = J; }
      gLog(st, J, k, "re", "עוגן חדש לבקשתך: " + gR(v, 0) + " (השבוע של " + gDm(R.w) + "), שיפוע " + gR((R.rate - 1) * 100, 1) + "% בשבוע עד 31.3");
    }
    done[R.id] = J;
  }
}
function gRe2(st, J, list) {
  const done = st.re ||= {};
  for (const R of list || []) {
    const T = R.two, id = R.id + ":two"; if (!T || done[id] || !done[R.id] || /^skip/.test(done[R.id])) continue;
    const row = st.rows[T.w], r = G_BY[T.k], g = st.g[T.k]; if (!row || !g) continue;
    const v = gVal(r, row[T.k]), b = gVal(r, (st.rows[R.w] || {})[T.k]);
    if (v != null && b != null && v > T.over && g.aw === R.w) {
      const a = (b + v) / 2;
      Object.assign(g, { a, aw: T.w, aws: [[R.w, gR(b, 1)], [T.w, gR(v, 1)]], med: gR(a, 1), why: "עוגן חדש לבקשתך (19.11): הממוצע של השבועות " + gDm(R.w) + " ו-" + gDm(T.w) + ", כי השני עבר את " + T.over });
      if (g.flat != null) { g.flat = null; g.flat = gR(gTarget(g, r, gSun(J)), 1); }
      gLog(st, J, T.k, "re", "השבוע של " + gDm(T.w) + " עבר את " + T.over + ": העוגן הוא הממוצע של שני השבועות, " + gR(a, 0));
    } else if (v != null) gLog(st, J, T.k, "re", "השבוע של " + gDm(T.w) + " לא עבר את " + T.over + ": העוגן נשאר השבוע של " + gDm(R.w));
    if (v != null) done[id] = J;
  }
}
const gDm = d => Number(d.slice(8)) + "." + Number(d.slice(5, 7));
function gPropose(st, r, J, from, to, why) {
  const id = "goal-" + r.k + "-" + J.replace(/-/g, "");
  if (st.props.some(p => p.id === id)) return;
  st.props.unshift({ id, k: r.k, at: J, from: gR(from, 2), to: gR(to, 2), why, st: "open" }); st.props = st.props.slice(0, 40);
}
// Dudu's answers to proposals (lv:act { id: { c } }): "מאשר" lowers the goal to the proposed value, "להשאיר" keeps it; both logged
function gAnswers(st, acts, today) {
  for (const p of st.props) {
    if (p.st !== "open" || !acts || !acts[p.id]) continue;
    const c = String(acts[p.id].c || ""), r = G_BY[p.k], g = st.g[p.k] || {};
    if (/מאשר|אשר|כן/.test(c)) { if (r.t === "growth") { g.a = p.to; g.why = "הורד באישור שלך"; } else g.T = p.to; p.st = "yes"; gLog(st, today, p.k, "approved", "אישרת להוריד את היעד ל-" + p.to); }
    else { p.st = "no"; gLog(st, today, p.k, "kept", "בחרת להשאיר את היעד"); }
    p.ans = today;
  }
}
// a number that is now only watched drops what its goal left behind (the anchor or the target, the red mark, an open proposal). Once, logged
function gUnset(st, today) {
  for (const r of G_REC) {
    const g = st.g[r.k]; if (!r.watch || !g || (g.ps == null && g.a == null && g.T == null && !g.red)) continue;
    for (const f of ["a", "aw", "aws", "med", "b", "nb", "rate", "until", "flat", "T", "best", "cur", "cws", "ps", "why", "red"]) delete g[f];
    for (const p of st.props) if (p.k === r.k && p.st === "open") { p.st = "re"; p.ans = today; }
    gLog(st, today, r.k, "watch", "בלי יעד מעכשיו: המספר נבחן מול הטווח הרגיל שלו");
  }
}
// the weekly growth the road asks for from the level of the last 4 judged weeks (their median), and the weeks left to the gate's week
function gNeed(st, r, cw) {
  const go = r.road && G_GATEL[r.road] ? G_GATEL[r.road].go : null, g = st.g[r.k]; if (!go || !g || !g.j) return null;
  const ws = Object.keys(g.j).sort().slice(-4), med = gMed(ws.map(w => g.j[w][0])), left = Math.round(gDays(ws[ws.length - 1], gSun(G_GATE)) / 7);
  if (!ws.length || !(med > 0) || left < 1) return null;
  const end = g.a != null ? gTarget(g, r, gSun(G_GATE)) : null;   // where the line now in force gets by the gate's week (a line set before the road ends near the gate line, not on it)
  return { go, need: med >= go ? 0 : gR((Math.pow(go / med, 1 / left) - 1) * 100, 1), weeks: left, line: g.rate && cw <= (g.until || G_MAR) ? gR((g.rate - 1) * 100, 1) : null, end: end != null ? Math.round(end) : null };
}
// a forecast to the 31.3 gate: at the pace of the last 4 weeks (a straight line on the log scale), where the weekly count gets by then
function gForecast(st, r, J) {
  const H = gHist(st, r, gWeekOf(r, J)).slice(-4); if (H.length < 4) return null;   // the pace of 4 whole weeks, or none yet
  const ys = H.map(([, o]) => Math.log(Math.max(1, gVal(r, o)))), xs = H.map((_, i) => i), mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sl = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0), last = H[H.length - 1][0], k = Math.max(0, Math.floor(gDays(last, gSun(G_GATE)) / 7));
  return { pace: gR((Math.exp(sl) - 1) * 100, 1), x: Math.round(Math.exp(my + sl * (xs.length - 1 - mx + k))), from: last, weeks: k };
}
// one step: every Sunday from the last one done to today (a Sunday counts once the caller says its week is whole). mode "fixed" freezes the
// goals (no new anchors, no band; growth targets stay where they are) while judging goes on
// upTo: the last Sunday to judge (default today); between Sundays the page passes the last judged one, so an answer or a switch is logged today
function gTick(prev, rows, today, acts, mode, upTo, re = G_RE) {
  const st = prev && prev.v === 1 ? JSON.parse(JSON.stringify(prev)) : { v: 1, mode: "live", rows: {}, g: {}, props: [], log: [], last: null };
  for (const [w, o] of Object.entries(rows || {})) st.rows[w] = { ...(st.rows[w] || {}), ...o };
  const m = mode === "fixed" ? "fixed" : "live";
  if (m !== st.mode) { gLog(st, today, "", "mode", m === "fixed" ? "יעדים קבועים: היעדים הוקפאו על מה שהיה בתוקף" : "היעדים חוזרים להתעדכן לבד"); if (m === "fixed") for (const r of G_REC) if (r.t === "growth" && st.g[r.k]) st.g[r.k].flat = gR(gTarget(st.g[r.k], r, gSun(today)), 1); else if (r.t === "growth" && st.g[r.k]) st.g[r.k].flat = null; st.mode = m; }
  if (m === "live") for (const r of G_REC) if (r.t === "growth" && st.g[r.k] && st.g[r.k].flat != null) st.g[r.k].flat = null;
  gAnswers(st, acts, today);
  gUnset(st, today);
  for (let J = st.last ? gAdd(st.last, 7) : G_START; J <= (upTo || today); J = gAdd(J, 7)) {
    gRe1(st, J, re);                          // a re-anchor whose week is whole sets the goal before this Sunday judges
    for (const r of G_REC) gJudge(st, r, J);
    gRe2(st, J, re);
    for (const r of G_REC) gLearn(st, r, J);
    if (J === G_START || (st.mode === "live" && gFirstSun(J))) for (const r of G_REC) gMonth(st, r, J);
    st.fc = { checks: gForecast(st, G_BY.checks, J), installs: gForecast(st, G_BY.installs, J) };
    st.last = J;
  }
  if (st.last) { gRe1(st, today, re); gRe2(st, today, re); }   // between Sundays: a re-anchor that just arrived applies at once
  // rows older than a year are dropped (the judged history stays with each goal)
  for (const w of Object.keys(st.rows)) if (gDays(w, today) > 400) delete st.rows[w];
  return st;
}
// what the page gets: per goal its latest judged week, this week's target, the recipe and the last changes; open proposals; the log
function gView(st, today) {
  if (!st) return null;
  const cw = gSun(today), out = { mode: st.mode, last: st.last, start: G_START, oldUntil: G_OLD_UNTIL, gate: G_GATE, gl: G_GATEL, fc: st.fc || {}, props: st.props.filter(p => p.st === "open").map(p => ({ ...p, name: G_BY[p.k].name, u: G_BY[p.k].u })), log: st.log.slice(0, 40), items: [] };
  for (const r of G_REC) {
    const g = st.g[r.k] || {}, js = Object.keys(g.j || {}).sort(), lw = js[js.length - 1] || null, lj = lw ? g.j[lw] : null;
    const now = r.watch ? null : r.t === "growth" ? gR(gTarget(g, r, cw), 1) : r.t === "ratio" ? gR(g.ps ? g.T : null, 2) : r.t === "line" ? r.line : r.t === "health" ? (g.warn ?? r.warn) : null;
    out.items.push({ k: r.k, t: r.t, watch: r.watch ? 1 : 0, road: gNeed(st, r, cw), lens: r.lens || 0, lag: r.lag || 0, u: r.u, name: r.name, owner: r.owner, src: r.src, bad: r.bad ?? null, lower: r.lower ?? null,
      wk: lw, v: lj ? lj[0] : null, tgt: lj && !r.watch ? lj[1] : null, s: lj ? (r.watch && lj[2] !== "early" ? "ref" : lj[2]) : r.t === "track" ? "ref" : "early", lo: lj ? lj[3] : null, hi: lj ? lj[4] : null, pooled: lj ? lj[5] : 0,
      now, cw, a: g.a != null ? gR(g.a, 1) : null, aw: g.aw || null, aws: g.aws || null, med: g.med ?? null, b: g.b || null, nb: g.nb || null, rate: r.plan && g.b ? gR((gSlope(g, r, gAdd(cw, 6)) - 1) * 100, 1) : null, fix: g.rate && cw <= (g.until || G_MAR) ? 1 : 0,
      c: g.c ?? null, need: r.need ?? null, pace: g.pace ?? null, dep: r.dep || "",
      T: g.T != null ? gR(g.T, 2) : null, best: g.best != null ? gR(g.best, 2) : null, cur: g.cur ?? null, bench: r.bench ?? null, why: g.why || "", ps: g.ps || null, red: g.red || null,
      hist: js.slice(-8).map(w => r.watch ? [w, g.j[w][0], null, g.j[w][2] === "early" ? "early" : "ref"] : [w, ...g.j[w].slice(0, 3)]),
      // a growth goal's target by week (8 weeks back, 4 ahead), for the tiles' charts and their target lines
      tw: r.t === "growth" && g.a != null ? Object.fromEntries(Array.from({ length: 13 }, (_, i) => gAdd(cw, 7 * (i - 8))).map(w => [w, gR(gTarget(g, r, w), 1)]).filter(([, t]) => t != null)) : null });
  }
  return out;
}
// ==== live goals engine (end) ====
// ---- live goals: the weeks' numbers and the state in KV (lv:goals). The engine above is pure; this part reads GA4, Search Console and the
// Play reports, once a week: after 09:00 Israel on Sunday (the weekly report's own hour), the week Sunday to Saturday that ended the day
// before is whole. A run that fails keeps the last state, says why (no numbers) in lv:goals:err and tries again after 30 minutes.
const GOALS_KEY = "lv:goals", GOALS_ERR = "lv:goals:err";
// known test sends that reached GA4 as if they were real: subtracted from the lead and subscriber counts (the since-1.10 tile and the goals
// rows), never below zero. A count per day and event only, no address. 7.11.2026: the CEO thread's end-to-end form test through luchit-api
// (4 business leads, type and interest "אחר", 14:22-14:53 UTC, and 1 magazine sign-up), read back in GA4 at 21:01 UTC, all at 16:00 Israel.
const KNOWN_TESTS = [{ d: "2026-11-07", ev: "b2b_lead_submit", n: 4 }, { d: "2026-11-07", ev: "newsletter_confirm", n: 1 }];
const testsOf = (ev, from, to) => KNOWN_TESTS.filter(t => t.ev === ev && (!from || t.d >= from) && (!to || t.d <= to)).reduce((a, t) => a + t.n, 0);
async function goalsGet(env) { try { return (env.ALERTS && await env.ALERTS.get(GOALS_KEY, "json")) || null; } catch { return null; } }
const goalsMode = (env, acts) => String(env.GOALS_MODE || "").trim() === "fixed" ? "fixed" : acts && acts["goals-mode"] && /קבוע/.test(acts["goals-mode"].c || "") ? "fixed" : "live";
// { Sunday: { metric: { v } | { x, n } | { xs, ns, xn, nn } } } for the whole weeks from `from` (a Sunday) to `to` (a Sunday, its week whole)
async function goalRows(env, from, to, need, endDay) {
  const sat = endDay || gAdd(to, 6), rows = {}, at = w => rows[w] ||= {}, wk = d => gSun(d), dr = { startDate: from, endDate: sat };
  const ev = vs => ({ filter: { fieldName: "eventName", inListFilter: { values: vs } } }), add = (o, k, f, c) => { (o[k] ||= {})[f] = (o[k][f] || 0) + c; };
  const errs = [], safe = (p, k) => p.catch(e => { errs.push(k + ": " + String(e.message || e).slice(0, 120)); return null; });
  await googleToken(env).catch(() => {});
  const [evs, kinds, durs, inst, coh, gsc, jse] = await Promise.all([
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(ev(["car_lookup", "share", "lookup_failed", "js_error", "b2b_lead_submit"])), limit: 5000 }), "events"),
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "customEvent:kind" }, { name: "customEvent:why" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(ev(["lookup_failed"])), limit: 10000 }), "failures"),
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "customEvent:dur" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(ev(["car_lookup"])), limit: 5000 }), "durations"),
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }], metrics: [{ name: "newUsers" }], dimensionFilter: APP, limit: 1000 }), "installs"),
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "appVersion" }, { name: "customEvent:n" }, { name: "customEvent:kind" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [APP, ev(["first_open", "first_save", "app_return"])] } }, limit: 10000 }), "installs cohort"),
    safe((async () => { const t = await googleToken(env), r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SC)}/searchAnalytics/query`, { method: "POST", headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: JSON.stringify({ startDate: from, endDate: sat, dimensions: ["date"], rowLimit: 500 }), signal: AbortSignal.timeout(SIDE_MS) });
      if (!r.ok) throw new Error("search console " + r.status); return (await r.json()).rows || []; })(), "search console"),
    // web errors by where they come from (product 29.11): only our own file or the page counts; line 1 col <=20 has no code of ours (an
    // in-app browser's or an extension's injected script), and errors with no file go to ext, not to the goal
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "customEvent:efile" }, { name: "customEvent:line" }, { name: "customEvent:col" }], metrics: [{ name: "eventCount" }], dimensionFilter: { andGroup: { expressions: [withReal(ev(["js_error"])), { filter: { fieldName: "platform", stringFilter: { value: "web" } } }] } }, limit: 10000 }), "web errors")]);
  const day = r => iso8(r.dimensionValues[0].value), num = r => Number(r.metricValues[0].value);
  if (evs) for (const r of evs) { const [, pf, nm] = r.dimensionValues.map(x => x.value), w = wk(day(r)), o = at(w), c = num(r);
    if (nm === "car_lookup") { add(o, "checks", "v", c); add(o, "share", "n", c); add(o, "fail", "n", c); if (pf === "web") add(o, "weberr", "n", c); }
    else if (nm === "share") add(o, "share", "x", c); else if (nm === "lookup_failed") add(o, "fail", "n", c); else if (nm === "js_error" && pf === "web" && !jse) add(o, "weberr", "x", c); else if (nm === "b2b_lead_submit") add(o, "leads", "v", c); }
  if (jse) for (const r of jse) { const [, f, ln, cl] = r.dimensionValues.map(x => x.value), o = at(wk(day(r))), c = num(r);
    add(o, "weberr", /^(own|site)$/.test(f) && !(Number(ln) === 1 && Number(cl) <= 20) ? "x" : "ext", c); }
  if (evs) for (const w of Object.keys(rows)) { const o = rows[w]; for (const k of ["share", "weberr", "fail"]) if (o[k]) o[k].x ||= 0; o.leads ||= { v: 0 }; o.leads.v = Math.max(0, o.leads.v - testsOf("b2b_lead_submit", w, gAdd(w, 6))); }
  if (kinds) for (const r of kinds) { const k = failKind(r.dimensionValues[1].value, r.dimensionValues[2].value); if (["source_down", "offline", "net_err", "js_err"].includes(k)) add(at(wk(day(r))), "fail", "x", num(r)); }
  if (durs) for (const r of durs) { const b = r.dimensionValues[1].value, o = at(wk(day(r))); if (/^(lt2|2to5|5to10|gt10)$/.test(b)) { add(o, "slow", "n", num(r)); add(o, "slow", "x", b === "5to10" || b === "gt10" ? num(r) : 0); } }
  if (inst) for (const r of inst) add(at(wk(day(r))), "installs", "v", num(r));
  if (gsc) for (const r of gsc) add(at(wk(r.keys[0])), "google", "v", r.clicks || 0);
  // installs by install day (as collectWeekly's "coh"): new installs from 1.36, saved a car that day, came back on days 1-7 having saved, having not
  if (coh) { const c = {};
    for (const r of coh) { const [dt, nm, ver, nv, kind] = r.dimensionValues.map(x => x.value), n = num(r), md = /^\d\d-\d\d$/.test(kind || "");
      const y = md && kind > iso8(dt).slice(5) ? String(Number(dt.slice(0, 4)) - 1) : dt.slice(0, 4), d = nm === "first_open" ? iso8(dt) : md ? y + "-" + kind : nm === "first_save" ? iso8(dt) : gAdd(iso8(dt), -1), o = c[d] ||= [0, 0, 0, 0];
      if (nm === "first_open") { if (v136(ver)) o[0] += n; } else if (nm === "first_save") o[1] += n; else o[nv === "1" ? 2 : 3] += n; }
    for (const [d, o] of Object.entries(c)) { if (d < from || d > sat) continue; const r = at(wk(d)); add(r, "save1", "n", o[0]); add(r, "save1", "x", o[1]);
      add(r, "ret7x", "ns", o[1]); add(r, "ret7x", "xs", o[2]); add(r, "ret7x", "nn", Math.max(0, o[0] - o[1])); add(r, "ret7x", "xn", o[3]); } }
  // per week (users do not add up across days): app devices and those that crashed; day-1 return from GA4's own cohorts (first session day)
  const weeks = []; for (let w = from; w <= to; w = gAdd(w, 7)) weeks.push(w);
  for (let i = 0; i < weeks.length; i += 4) { const part = weeks.slice(i, i + 4), drs = part.map(w => ({ startDate: w, endDate: gAdd(w, 6) }));
    const [tot, cr] = await Promise.all([safe(report(env, { dateRanges: drs, metrics: [{ name: "totalUsers" }], dimensionFilter: APP }), "app devices"),
      safe(report(env, { dateRanges: drs, dimensions: [{ name: "eventName" }], metrics: [{ name: "totalUsers" }], dimensionFilter: { andGroup: { expressions: [APP, ev(["app_exception"])] } } }), "crashes")]);
    const ri = r => { const v = r.dimensionValues && r.dimensionValues.length ? r.dimensionValues[r.dimensionValues.length - 1].value : "date_range_0"; return /^date_range_\d$/.test(v) ? Number(v.slice(-1)) : 0; };
    if (tot) { for (const w of part) at(w).crash = { x: 0, n: 0 }; for (const r of tot) at(part[ri(r)]).crash.n += num(r); if (cr) for (const r of cr) at(part[ri(r)]).crash.x += num(r); else for (const w of part) delete at(w).crash; } }
  for (const w of weeks) { if (need && !need.includes(w)) continue;
    const days = []; for (let k = 0; k < 7; k++) days.push(gAdd(w, k));
    const c = await safe(report(env, { dimensions: [{ name: "cohort" }, { name: "cohortNthDay" }], metrics: [{ name: "cohortActiveUsers" }, { name: "cohortTotalUsers" }], dimensionFilter: APP,
      cohortSpec: { cohorts: days.map(d => ({ name: d, dimension: "firstSessionDate", dateRange: { startDate: d, endDate: d } })), cohortsRange: { granularity: "DAILY", startOffset: 0, endOffset: 1 } } }), "day-1 return");
    if (c) { const o = { x: 0, n: 0 }; for (const r of c) { const nth = r.dimensionValues[1].value; if (nth === "0000") o.n += Number(r.metricValues[1].value); else if (nth === "0001") o.x += Number(r.metricValues[0].value); } at(w).d1 = o; } }
  return { rows, errs };
}
// the week's outside numbers that are a level, not a count: the store rating and Google's indexed pages, written on the week just closed;
// Play's own uninstalls for whole weeks it has posted
async function goalSide(env, today, rows, to) {
  const [rat, pls, m] = await Promise.all([playRatings(env, today).catch(() => null), playStats(env, today).catch(() => null), getMetrics().catch(() => null)]);
  const o = rows[to] ||= {};
  if (rat && rat.ok && rat.avg != null) o.rating = { v: rat.avg, c: rat.n };
  const ix = m && m.index; if (ix && ix.indexed != null) o.pages = { v: ix.indexed };
  if (pls && pls.ok && pls.wk) for (const [w, a] of Object.entries(pls.wk)) if (rows[w] || w <= to) (rows[w] ||= {}).uninst = { x: a[1], n: a[0] };
}
let goalsBusy = false;
// week true (the scheduled run): once a week, the rows of the last 5 whole weeks (older ones stay as they were), then the engine. Any run,
// the page's included: a proposal answered or the switch moved is applied at once (no Google call, only KV)
async function goalsTick(env, opts = {}) {
  if (!env.ALERTS) return null;
  if (goalsBusy) return goalsGet(env).catch(() => null);   // the weekly run is busy in this isolate: the page shows the last saved state, not none
  const now = Date.now(), today = ilDay(now), J = gSun(today), hour = ilHour(now);
  const [prev, acts, err] = await Promise.all([goalsGet(env), actsGet(env), env.ALERTS.get(GOALS_ERR, "json").catch(() => null)]);
  const mode = goalsMode(env, acts), weekDue = !!opts.week && J >= G_START && (!prev || !prev.last || prev.last < J) && (today > J || hour >= 9);
  const answered = prev && prev.props && prev.props.some(p => p.st === "open" && acts[p.id]), switched = prev && prev.mode !== mode;
  const reDue = !!(prev && prev.last && G_RE.some(R => !(prev.re || {})[R.id]));   // a re-anchor that arrived with a release applies at once
  // a number that is only watched from this release on and still carries its old goal: cleaned on the first run, not next Sunday
  const unsetDue = !!(prev && prev.last && G_REC.some(r => { const g = r.watch && prev.g && prev.g[r.k]; return g && (g.ps != null || g.a != null || g.T != null || g.red); }));
  if (!weekDue && !answered && !switched && !reDue && !unsetDue) return prev;
  if (weekDue && err && now - Date.parse(err.at || 0) < 1800e3) return prev;
  goalsBusy = true;
  try {
    let rows = {};
    if (weekDue) {
      const to = gAdd(J, -7), from = [gAdd(to, -28), G_LAUNCH].sort().pop(), have = prev ? prev.rows || {} : {};
      // day-1 cohorts only where they are not kept yet, or still settling (the last two weeks)
      const need = []; for (let w = from; w <= to; w = gAdd(w, 7)) if (!have[w] || !have[w].d1 || gDays(w, to) < 14) need.push(w);
      const got = await goalRows(env, prev ? from : G_LAUNCH, to, prev ? need : null);
      if (got.errs.length) { await env.ALERTS.put(GOALS_ERR, JSON.stringify({ at: new Date(now).toISOString(), why: got.errs.join("; ").replace(/\d{3,}/g, "#").slice(0, 300) })).catch(() => {}); goalsBusy = false; return prev; }
      rows = got.rows; await goalSide(env, today, rows, to);
    }
    const st = gTick(prev, rows, today, acts, mode, weekDue ? J : prev.last);   // an answer between Sundays judges no new week
    st.at = new Date(now).toISOString();
    await env.ALERTS.put(GOALS_KEY, JSON.stringify(st));
    if (err) await env.ALERTS.delete(GOALS_ERR).catch(() => {});
    goalsBusy = false; return st;
  } catch (e) { goalsBusy = false; await env.ALERTS.put(GOALS_ERR, JSON.stringify({ at: new Date(now).toISOString(), why: String(e.message || e).replace(/\d{3,}/g, "#").slice(0, 300) })).catch(() => {}); return prev; }
}
// "בוצע" marks Dudu sets on the page (POST /live/cal, behind the same Access check): Workers KV luchit-alerts, key lv:cal:done = { id: time }.
// Live watch copies the ids to metrics.json (calDone) so the measurement thread's morning refresh takes them off the calendar for good
const CAL_KEY = "lv:cal:done";
async function calDone(env) { try { return (env.ALERTS && await env.ALERTS.get(CAL_KEY, "json")) || {}; } catch { return {}; } }
async function calMark(req, env) {
  let b = null; try { b = await req.json(); } catch {}
  const id = calId(b && b.id); if (!id || !env.ALERTS) return json({ ok: false }, 400);
  const m = await calDone(env);
  if (b.done) m[id] = new Date().toISOString(); else delete m[id];
  const keys = Object.keys(m).sort((x, y) => m[y].localeCompare(m[x])).slice(0, 300), out = Object.fromEntries(keys.map(k => [k, m[k]]));
  await env.ALERTS.put(CAL_KEY, JSON.stringify(out));
  return json({ ok: true, done: out });
}
// decisions Dudu answers on the page (POST /live/act, behind the same Access check): Workers KV luchit-alerts, key lv:act = { id: { c: the option pressed, at } }.
// Live watch copies it to the public board (metrics.json "acts") and the done-marks task relays each answer to the thread that owns the item
const ACT_KEY = "lv:act";
async function actsGet(env) { try { return (env.ALERTS && await env.ALERTS.get(ACT_KEY, "json")) || {}; } catch { return {}; } }
async function actMark(req, env) {
  let b = null; try { b = await req.json(); } catch {}
  const id = calId(b && b.id); if (!id || !env.ALERTS) return json({ ok: false }, 400);
  const m = await actsGet(env);
  if (b.undo) delete m[id]; else { const c = cut(b.c, 40).trim(); if (!c) return json({ ok: false }, 400); m[id] = { c, at: new Date().toISOString() }; }
  const keys = Object.keys(m).sort((x, y) => String(m[y].at).localeCompare(String(m[x].at))).slice(0, 300), out = Object.fromEntries(keys.map(k => [k, m[k]]));
  await env.ALERTS.put(ACT_KEY, JSON.stringify(out));
  return json({ ok: true, acts: out });
}
const optsOf = a => Array.isArray(a) ? a.slice(0, 4).map(x => cut(x, 40)).filter(Boolean) : undefined;   // a decision item's own answers, when the calendar gives them
const isoAt = v => typeof v === "string" && /^\d{4}-\d\d-\d\d(T[\d:.]+Z)?$/.test(v) && isFinite(Date.parse(v)) ? v : null;
const slimCal = c => c && typeof c === "object" ? { at: c.at, sync: typeof c.sync === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(c.sync) ? c.sync : null,
  open: (Array.isArray(c.open) ? c.open : []).slice(0, 20).map(o => ({ id: calId(o.id), what: cut(o.what, 200), owner: cut(o.owner, 40), me: o.me ? 1 : 0, ask: cut(o.ask, 200), opts: optsOf(o.opts), since: isoAt(o.since) })),
  // what was closed lately, of the things that waited for Dudu: the tasks screen shows it so that an answer he gave in a thread is seen as recorded
  arch: (Array.isArray(c.archive) ? c.archive : []).filter(o => o && (o.me || /^wait-/.test(o.id || "")) && isoAt(o.at)).slice(-6).reverse().map(o => ({ what: cut(o.what, 200), owner: cut(o.owner, 40), why: cut(o.why, 200), at: isoAt(o.at) })),
  items: (Array.isArray(c.items) ? c.items : []).filter(o => /^\d{4}-\d\d-\d\d$/.test(o.d || "")).slice(0, 80).map(o => ({ id: calId(o.id), d: o.d, t: /^\d\d:\d\d$/.test(o.t || "") ? o.t : "", what: cut(o.what, 200), owner: cut(o.owner, 40), me: o.me ? 1 : 0, ask: cut(o.ask, 200), opts: optsOf(o.opts) })),
  weekly: (Array.isArray(c.weekly) ? c.weekly : []).slice(0, 12).map(o => ({ when: cut(o.when, 60), what: cut(o.what, 200), owner: cut(o.owner, 40) })),
  // the publishing board, rebuilt by the calendar bot from the autopost queue, the magazine's crons and the Cowork rules (Dudu 5.11.2026)
  pubs: (Array.isArray(c.pubs) ? c.pubs : []).filter(o => /^\d{4}-\d\d-\d\d$/.test(o.d || "") && /^\d\d:\d\d$/.test(o.t || "")).slice(0, 80).map(o => ({ d: o.d, t: o.t,
    ch: (Array.isArray(o.ch) ? o.ch : []).filter(x => /^[a-z_]{2,20}$/.test(x)).slice(0, 4), what: cut(o.what, 120), src: /^(auto|mag|cowork)$/.test(o.src) ? o.src : "",
    st: Object.fromEntries(Object.entries(o.st && typeof o.st === "object" ? o.st : {}).filter(([k, v]) => /^[a-z_]{2,20}$/.test(k) && /^(done|missed|failed|unsure|planned|wait)$/.test(v)).slice(0, 4)),
    link: Object.fromEntries(Object.entries(o.link && typeof o.link === "object" ? o.link : {}).filter(([k, v]) => /^[a-z_]{2,20}$/.test(k) && /^https:\/\/(www\.)?(facebook|instagram|tiktok)\.com\/[\w\/.?=&%-]{1,200}$/.test(v)).slice(0, 4)),
    q: (Array.isArray(o.q) ? o.q : []).filter(x => /^\d{4}-\d\d-\d\d\/[\w-]{1,40}$/.test(x)).slice(0, 8) })) } : null;
const slimAuto = a => a && typeof a === "object" ? { at: a.at, modes: a.modes || {}, rows: (Array.isArray(a.rows) ? a.rows : []).slice(0, 20).map(r => ({ d: r.d, z: r.z, m: r.m, x: String(r.x || "").slice(0, 240), r: r.r })) } : null;

// today's car checks and new installs as seen in realtime, minute by minute: realtime covers only the last 30 minutes, so each request keeps
// what it saw and today's count only grows, until GA4's own report for today arrives hours later. Kept twice: this data centre's cache (every
// request) and Workers KV (luchit-alerts, key "lv:rt:<day>", one copy for every data centre, written when it changed and at most every 5
// minutes). On 20.10 the cache alone lost the day's count while the screen was closed for an hour (Cloudflare may drop a cached item nobody
// reads) and installed-now fell by about half. Minutes older than the realtime window keep the larger count of the two copies; the last 30
// minutes are always realtime's own. A failed realtime call still answers with what was kept.
// live-75: web_visit and share join the tally, so "today" on every station comes from one source (Dudu 1.12). Minutes kept before live-75 hold two numbers; the missing ones read as 0.
const RT_KEYS = ["first_open", "car_lookup", "web_visit", "share"], RT_KV_EVERY = 300e3, rt0 = () => RT_KEYS.map(() => 0);
async function rtToday(env, today) {
  const t1 = Date.now(), key = "https://luchit.app/live/_rt/" + today, kvKey = "lv:rt:" + today;
  let failed = null;
  const [rows, local, kept] = await Promise.all([
    realtime(env, { dimensions: [{ name: "minutesAgo" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [REAL, { filter: { fieldName: "eventName", inListFilter: { values: RT_KEYS } } }] } }, limit: 200 }).catch(e => { failed = e; return null; }),
    caches.default.match(key).then(r => (r ? r.json() : null)).catch(() => null),
    env.ALERTS ? env.ALERTS.get(kvKey, "json").catch(() => null) : null]);
  const now = Math.floor(Date.now() / 6e4), seen = {};
  for (const src of [local, kept && kept.m]) for (const [m, v] of Object.entries(src || {})) { const s = (seen[m] ||= rt0()); RT_KEYS.forEach((_, i) => { s[i] = Math.max(s[i] || 0, Number(v[i]) || 0); }); }
  // a call that crossed a minute boundary cannot tell which minute "00" was, so it only reads what was kept
  if (rows && Math.floor(t1 / 6e4) === now) {
    for (let a = 0; a < 30; a++) delete seen[now - a];
    for (const r of rows) {
      const m = now - Number(r.dimensionValues[0].value), i = RT_KEYS.indexOf(r.dimensionValues[1].value);
      if (i >= 0 && ilDay(m * 6e4) === today) (seen[m] ||= rt0())[i] += Number(r.metricValues[0].value);
    }
    const body = JSON.stringify(seen);
    try { await caches.default.put(key, new Response(body, { headers: { "content-type": "application/json", "cache-control": "max-age=172800" } })); } catch {}
    if (env.ALERTS && body !== JSON.stringify((kept && kept.m) || {}) && !(kept && Date.now() - kept.at < RT_KV_EVERY))
      await Promise.race([env.ALERTS.put(kvKey, JSON.stringify({ at: Date.now(), m: seen }), { expirationTtl: 172800 }), new Promise(r => setTimeout(r, 3e3))]).catch(() => {});
  }
  if (failed && !Object.keys(seen).length) throw failed;
  const o = {}; RT_KEYS.forEach((k, i) => { o[k] = Object.values(seen).reduce((t, v) => t + (Number(v[i]) || 0), 0); });
  // the same tally by hour of the Israel day, for the hours Google Analytics has not processed yet (the "today against yesterday" chart)
  const hf = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }); o.h = {}; RT_KEYS.forEach(k => { o.h[k] = Array(24).fill(0); });
  for (const [m, v] of Object.entries(seen)) { const p = {}; hf.formatToParts(m * 6e4).forEach(x => { p[x.type] = x.value; }); const h = Number(p.hour);
    if (p.year + "-" + p.month + "-" + p.day === today && h >= 0 && h < 24) RT_KEYS.forEach((k, i) => { o.h[k][h] += Number(v[i]) || 0; }); }
  return o;
}

// yesterday and today by hour, for "today against yesterday up to the same hour" (Dudu 1.12: a part of a day was shown beside a whole day).
// Google Analytics processes today a few hours late, so `last` is the last hour of today it has; the live tally covers the hours after it.
const HR_KEYS = ["car_lookup", "first_open", "web_visit", "share"];
let hrC = null, hrAt = 0;
async function hourly(env, today, yday) {
  if (hrC && hrC.day === today && Date.now() - hrAt < 600e3) return hrC;
  const rows = await report(env, { dateRanges: [{ startDate: yday, endDate: today }], dimensions: [{ name: "date" }, { name: "hour" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
    dimensionFilter: { andGroup: { expressions: [REAL, { filter: { fieldName: "eventName", inListFilter: { values: HR_KEYS } } }] } }, limit: 500 });
  const o = { day: today, y: {}, t: {}, last: -1 }, td = today.replace(/-/g, "");
  HR_KEYS.forEach(k => { o.y[k] = Array(24).fill(0); o.t[k] = Array(24).fill(0); });
  for (const r of rows) {
    const [d, h, k] = r.dimensionValues.map(x => x.value), v = Number(r.metricValues[0].value) || 0, hh = Number(h);
    if (!o.y[k] || !(hh >= 0 && hh < 24)) continue;
    if (d === td) { o.t[k][hh] += v; if (hh > o.last) o.last = hh; } else o.y[k][hh] += v;
  }
  hrC = o; hrAt = Date.now(); return o;
}
// who was on in each of the last 30 minutes, the app and the site apart (the "online now" screen). Asked once a minute with the rest of the data.
let mnC = null, mnAt = 0;
async function minutes30(env) {
  if (mnC && (Date.now() - mnAt < 55e3 || Date.now() < backoffUntil)) return mnC;
  const rows = await realtime(env, { dimensions: [{ name: "minutesAgo" }, { name: "platform" }], metrics: [{ name: "activeUsers" }], dimensionFilter: REAL, limit: 120 });
  const a = Array.from({ length: 30 }, () => [0, 0]);
  for (const r of rows) { const m = Number(r.dimensionValues[0].value), p = r.dimensionValues[1].value, i = p === "Android" ? 0 : p === "web" ? 1 : -1; if (i >= 0 && m >= 0 && m < 30) a[m][i] += Number(r.metricValues[0].value) || 0; }
  mnC = a; mnAt = Date.now(); return a;
}

// yesterday's tally as kept in KV: GA4's report of yesterday is still incomplete for hours after midnight (on 21.10 it read 44 first opens
// of 19.10 at night and 63 the next morning), so yesterday counts at least what realtime saw. Read at most every 5 minutes.
let rtY = null, rtYAt = 0, rtYDay = "";
async function rtKept(env, day) {
  if (rtY && rtYDay === day && Date.now() - rtYAt < 300e3) return rtY;
  const kept = env.ALERTS ? await env.ALERTS.get("lv:rt:" + day, "json") : null;
  const o = {}; RT_KEYS.forEach((k, i) => { o[k] = Object.values((kept && kept.m) || {}).reduce((t, v) => t + (Number(v[i]) || 0), 0); });
  rtY = o; rtYAt = Date.now(); rtYDay = day; return o;
}

let cache = null, cacheAt = 0, backoffUntil = 0;
// who is on right now: the last 5 minutes (Dudu 2.11), the top line of the page. The page asks /live/now every 30 seconds on its own (the
// rest of the page every minute), so this keeps its answer only 20 seconds, and after a Google quota error answers with the last one.
// The page gives /live/now 15 s, so Google gets NOW_MS: a slow answer ends here, with the last count or a 502 the page passes over, before the
// page gives up. With GA_MS (20 s) the page cut every /live/now while Google was slow, and Live watch read the cut requests as a stuck
// screen (13.11 19:21 Israel, a false alarm: /live/data answered within 23 s).
const NOW_MS = 10e3;
let onl = null, onlAt = 0;
async function onlineNow(env) {
  if (onl && (Date.now() - onlAt < 20e3 || Date.now() < backoffUntil)) return onl;
  const rows = await realtime(env, { dimensions: [{ name: "platform" }], metrics: [{ name: "activeUsers" }], dimensionFilter: REAL, minuteRanges: [{ startMinutesAgo: 4, endMinutesAgo: 0 }] }, NOW_MS);
  const sum = k => rows.filter(r => r.dimensionValues[0].value === k).reduce((t, r) => t + Number(r.metricValues[0].value || 0), 0);
  onl = { app: sum("Android"), web: sum("web") }; onlAt = Date.now(); return onl;
}
async function collect(env) {
  // GA4 realtime has an hourly token quota: answer from cache for a minute, and after a 429 stop asking for 5 minutes (serve the last good numbers)
  if (cache && (Date.now() - cacheAt < 60e3 || Date.now() < backoffUntil)) return cache;
  const today = ilDay(Date.now()), yday = addDays(today, -1);
  const errors = {};
  const safe = (p, k) => p.catch(e => { errors[k] = String(e.message || e).slice(0, 200); return null; });
  // a Worker request may make only 50 outside calls: get the token once, before the parallel calls, or each of them fetches its own
  await googleToken(env).catch(() => {});
  // realtime: events, and active users by platform (the app's devices in Israel, and the site, where every opening of the page is its own "user")
  const [events, plats, online, vToday, vYday, dly, sc, wk, ps, rt, rty, hr, mn] = await Promise.all([
    safe(realtime(env, { dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: REAL, limit: 250 }), "events"),
    safe(realtime(env, { dimensions: [{ name: "platform" }], metrics: [{ name: "activeUsers" }], dimensionFilter: REAL }), "platforms"),
    safe(onlineNow(env), "online"),
    safe(cfVisits(env, today), "visitsToday"), safe(cfYesterday(env, yday), "visitsYesterday"), safe(collectDaily(env), "daily"), safe(collectSeo(env, today), "seo"),
    safe(collectWeekly(env, today), "weekly"), playStatus(), safe(rtToday(env, today), "today"), safe(rtKept(env, yday), "yesterday tally"),
    safe(hourly(env, today, yday), "hourly"), safe(minutes30(env), "minutes")]);
  // the side Google sources (cached for hours, so usually no call at all) go after the GA4 batch: started with it, they waited for one of the
  // 6 connections a Worker opens at a time and ran out of time without the source being slow (26.10)
  const [rl, pls, tz, rat] = await Promise.all([playRelease(env), playStats(env, today), gaTimeZone(env), playRatings(env, today)]);
  // a quota error counts only when this request's own calls met it, not one a collector remembers from an earlier request
  const own = { ...errors, ...(dly && !dly.cached ? dly.errors : {}), ...(sc && !sc.cached ? sc.errors : {}), ...(wk && !wk.cached ? wk.errors : {}) };
  Object.assign(errors, dly?.errors || {}, sc?.errors || {}, wk?.errors || {});
  const quota = Object.values(own).some(m => /429|quota|Exhausted/i.test(m));
  if (quota) backoffUntil = Date.now() + 300e3;
  const prev = cache || {};
  const plat = k => plats ? plats.filter(r => r.dimensionValues[0].value === k).reduce((t, r) => t + Number(r.metricValues[0].value || 0), 0) : (quota ? prev.activeUsers ?? null : null);
  const strip = o => { if (!o) return null; const { errors: _e, cached: _c, ...rest } = o; return rest; };
  cache = { build: BUILD, cut: [...CUT], errors: quota ? { ga4: "מכסת Google מלאה, מוצגים נתונים אחרונים ויתעדכנו בעוד כמה דקות", ...errors } : errors, stale: quota, at: quota && prev.at ? prev.at : new Date().toISOString(),
    activeUsers: plat("Android"),
    online: online ?? (quota ? prev.online ?? null : null),
    events: events ? events.map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)]).sort((a, b) => b[1] - a[1]) : (quota ? prev.events ?? null : null),
    rtToday: rt ?? (quota ? prev.rtToday ?? null : null), rtYday: rty ?? prev.rtYday ?? null, visitsToday: vToday?.visits ?? (prev.at && ilDay(Date.parse(prev.at)) === today ? prev.visitsToday ?? null : null), visitsYesterday: vYday?.visits ?? null,
    hourly: hr ?? (prev.hourly && prev.hourly.day === today ? prev.hourly : null), mins: mn ?? (quota ? prev.mins ?? null : null),
    // a collector that failed as a whole (no token) falls back to the last numbers it had; each carries its own dates
    seo: strip(sc || seo), daily: strip(dly || daily), weekly: strip(wk || weekly), play: ps, playAt: playSeen, release: rl, stats: pls, rating: rat, gaTz: tz };
  cacheAt = Date.now(); return cache;
}

const PAGE = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" type="image/png" href="https://luchit.app/icon-192.png"><link rel="apple-touch-icon" href="https://luchit.app/apple-touch-icon.png"><title>לוחית, מצב העסק</title>
<style>
:root{--app:#2f5bb7;--site:#93acdf;--prev:#c5cbd5;--c-social:#eb6834;--c-search:#1baf7a;--c-direct:#eda100;--c-share:#e87ba4;--c-site:#6250d6;--c-other:#a3aab5;--bg:#f5f6f8;--card:#fff;--fg:#141922;--muted:#5b6474;--line:#e2e6ec;--soft:#f1f3f6;--accent:#2f5bb7;--ok:#1d7a4c;--ok-bg:#e7f3ec;--warn:#985a00;--warn-bg:#fbf0de;--bad:#ad2f29;--bad-bg:#fbe9e8;--nt:#626b7b;--nt-bg:#eef0f3}
@media(prefers-color-scheme:dark){:root{--app:#8fadf2;--site:#4a6299;--prev:#4a5363;--c-social:#d95926;--c-search:#199e70;--c-direct:#c98500;--c-share:#d55181;--c-site:#9085e9;--c-other:#6b7484;--bg:#0f131a;--card:#171c25;--fg:#e8ecf2;--muted:#a0a9b8;--line:#283142;--soft:#1d2330;--accent:#8fadf2;--ok:#6fcb97;--ok-bg:#15281e;--warn:#e3a957;--warn-bg:#2b2316;--bad:#f2908a;--bad-bg:#2f1c1c;--nt:#a0a9b8;--nt-bg:#222a36}}
*{box-sizing:border-box}html{direction:rtl}body{margin:0;background:var(--bg);color:var(--fg);font-family:Arial,"Arial Hebrew","Liberation Sans",Helvetica,sans-serif;font-variant-numeric:tabular-nums;line-height:1.5;text-align:right}
main{max-width:1280px;margin:0 auto;padding:20px 24px 32px}h1,h2,h3,p{margin:0}a{color:var(--accent)}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px}.brand{display:flex;align-items:center;gap:10px}.brand img{width:36px;height:36px;border-radius:9px;display:block}.brand h1{font-size:1.15rem}
.onl{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;font-size:.86rem;color:var(--muted);margin:-8px 0 14px}.onl b{color:var(--fg);font-size:1rem}.onl .pd{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--ok)}
.meta{font-size:.82rem;color:var(--muted)}.meta .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--nt);margin-inline-end:6px;vertical-align:middle}.meta.stale{color:var(--warn)}.meta.stale .dot{background:var(--warn)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;min-width:0}
h2{font-size:.95rem;font-weight:700;margin-bottom:10px}
.s-ok{--s:var(--ok);--sb:var(--ok-bg)}.s-warn{--s:var(--warn);--sb:var(--warn-bg)}.s-bad{--s:var(--bad);--sb:var(--bad-bg)}.s-early,.s-nodata,.s-cal,.s-wait{--s:var(--nt);--sb:var(--nt-bg)}
.cal{margin-top:14px}.cal>details>summary{list-style:none;cursor:pointer}.cal>details>summary::-webkit-details-marker{display:none}
.calh{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}.calh .ct2{font-size:1.05rem;font-weight:700}.calh .ct2::before{content:"▾ ";color:var(--muted)}.cal details:not([open]) .ct2::before{content:"◂ "}
.cal .tks{list-style:none;margin:10px 0 0;padding:0}
.cal .tk{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:10px 0;border-top:1px solid var(--line)}.cal .tk:first-child{border-top:0}
.cal .tw{min-width:0;display:grid;gap:2px}.cal .tw b{font-weight:600}.cal .ca{font-size:.84rem}.cal .co{font-size:.78rem;color:var(--muted)}.cal .due{color:var(--warn);font-weight:700}
.cal .tb{display:flex;gap:10px;align-items:center;flex:none}.cal .okb{font:inherit;font-size:.82rem;font-weight:600;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:4px 12px;cursor:pointer}.cal .okb:hover{border-color:var(--app)}
.cal .tb a{font-size:.82rem}.cal .bl{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:6px;font-size:.84rem}.cal .bl li>span:first-child{color:var(--muted);margin-inline-end:8px}
.cal .un{font:inherit;font-size:.76rem;border:0;background:none;color:var(--app);cursor:pointer;text-decoration:underline}
.chip{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-size:.76rem;font-weight:600;color:var(--s);background:var(--sb);border-radius:999px;padding:2px 10px 2px 9px}.chip i{font-style:normal;font-weight:700}
.r1{display:grid;grid-template-columns:2fr 1fr;gap:14px}
.verdict{border-inline-start:5px solid var(--s)}.verdict .vh{display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap}.verdict .vh span.lbl{font-size:.8rem;color:var(--muted)}
.verdict .vs{font-size:1.3rem;font-weight:600;line-height:1.55}.verdict .vn{font-size:.8rem;color:var(--muted);margin-top:10px}
.att ol{margin:0;padding:0;list-style:none;display:grid;gap:8px}.att li{display:flex;gap:8px;align-items:flex-start;font-size:.9rem}.att li .chip{flex:none}.att .none{color:var(--muted);font-size:.88rem}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-top:14px;padding:0}
.kpi{padding:16px 18px;display:flex;flex-direction:column;gap:6px;min-width:0;border-inline-start:1px solid var(--line)}.kpi:first-child{border-inline-start:0}
.kpi .kh{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}.kpi h3{font-size:.88rem;font-weight:600;color:var(--muted)}.more{display:none}h3 .win{display:block;font-size:.72rem;font-weight:400;color:var(--muted);margin-top:1px}
.kpi .big{font-size:2.5rem;font-weight:700;line-height:1.1;margin-top:2px;font-variant-numeric:proportional-nums}.kpi .big small{font-size:.9rem;font-weight:500;color:var(--muted);margin-inline-start:6px}
.kpi .dl{font-size:.84rem;min-height:1.3em}.kpi p.m{font-size:.8rem;color:var(--muted)}.kpi p.m b{color:var(--fg)}.kpi .foot{margin-top:auto;padding-top:6px;font-size:.72rem;color:var(--muted)}
.gb{height:6px;background:var(--soft);border-radius:999px;overflow:hidden;margin-top:2px}.gb i{display:block;height:100%;background:var(--s);border-radius:999px}.s-cal .gb i,.s-early .gb i{background:var(--app)}
.sp{display:block;width:100%;height:38px;margin-top:4px}.sp rect{fill:var(--app);opacity:.32}.sp rect.last{opacity:1}
.sec{font-size:1.05rem;font-weight:700;margin:28px 0 10px}
.g2{display:grid;grid-template-columns:3fr 2fr;gap:14px;margin-top:14px}.g2b{grid-template-columns:1fr 1fr}
.ct{font-size:.98rem;font-weight:700}.cs{font-size:.84rem;color:var(--muted);margin:2px 0 10px}.cs b{color:var(--fg)}
.lg{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:.78rem;color:var(--muted);margin-bottom:6px}.lg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:5px;vertical-align:-1px}
.lg i.la{background:var(--app)}.lg i.ls{background:var(--site)}.lg i.lp{background:var(--prev)}.lg i.lgo{height:0;border-top:2px dashed var(--muted);border-radius:0;vertical-align:3px}
.hero svg{width:100%;height:auto;display:block}.t-app{fill:var(--app)}.t-site{fill:var(--site)}
.dn{display:grid;grid-template-columns:150px 1fr;gap:16px;align-items:center}.dn svg{width:150px;height:150px;display:block}.d-big{font-size:26px;font-weight:700;fill:var(--fg)}.d-lbl{font-size:11px;fill:var(--muted)}
.d-social{stroke:var(--c-social)}.d-search{stroke:var(--c-search)}.d-direct{stroke:var(--c-direct)}.d-share{stroke:var(--c-share)}.d-site{stroke:var(--c-site)}.d-other{stroke:var(--c-other)}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:6px;vertical-align:-1px}.sw-social{background:var(--c-social)}.sw-search{background:var(--c-search)}.sw-direct{background:var(--c-direct)}.sw-share{background:var(--c-share)}.sw-site{background:var(--c-site)}.sw-other{background:var(--c-other)}
.cmr{display:grid;grid-template-columns:7.5rem 1fr 4.2rem;gap:4px 10px;align-items:center;padding:7px 0;border-top:1px solid var(--line);font-size:.86rem}.cmr:first-of-type{border-top:0}
.cmr .bb{display:grid;gap:3px}.cmr .bb i{display:block;height:9px;border-radius:3px;min-width:2px}.cmr .bb i.c{background:var(--app)}.cmr .bb i.p{background:var(--prev)}.cmr .nn{font-size:.74rem;color:var(--muted);grid-column:2}.cmr .pc{text-align:left;font-weight:600;white-space:nowrap}
.dm{padding:8px 0;border-top:1px solid var(--line)}.dm:first-child{border-top:0;padding-top:0}.dmh{display:flex;justify-content:space-between;gap:10px;font-size:.84rem;margin-bottom:4px}.dmh span{color:var(--muted);font-size:.78rem}
.dm .spark rect{fill:var(--app);opacity:.75}
.hl{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));padding:0}.hc{padding:16px 18px;border-inline-start:1px solid var(--line);display:flex;flex-direction:column;gap:5px;min-width:0}.hc:first-child{border-inline-start:0}
.hc h3{font-size:.88rem;font-weight:600;color:var(--muted);display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap}.hc .big{font-size:2rem;font-weight:700;line-height:1.15;font-variant-numeric:proportional-nums}.hc p{font-size:.8rem;color:var(--muted)}.hc p b{color:var(--fg)}
.dots{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}.dots a,.dots span{width:12px;height:12px;border-radius:50%;background:var(--s);display:block}.dots .s-bad,.dots .s-warn{width:15px;height:15px;color:var(--card);font-size:10px;font-weight:700;line-height:15px;text-align:center;margin-top:-1.5px}
.drs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:start}.grp{padding:6px 16px}.grp>h3{font-size:.8rem;color:var(--muted);font-weight:600;margin:10px 0 2px}
.grp details.dr{border-top:1px solid var(--line);padding:12px 0}.grp h3+details.dr{border-top:0}
.mini{display:inline-flex;align-items:center;gap:4px;font-size:.74rem;font-weight:600;color:var(--s)}
.up{color:var(--ok)}.down{color:var(--bad)}.flat{color:var(--muted)}.evmore{margin:6px 0 0}.evmore summary{color:var(--accent,var(--muted));font-size:.85rem;justify-content:flex-start;margin:0 0 4px}
.ms{list-style:none;margin:0;padding:0;display:grid;gap:14px}.ms li{display:grid;gap:4px}.ms .k{font-size:.8rem;color:var(--muted)}.ms .v{font-size:.95rem;font-weight:600}
.bar{height:8px;background:var(--soft);border-radius:999px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent);border-radius:999px}
.trend svg{width:100%;height:auto;display:block}.trend .t-lbl{fill:var(--muted);font-size:12px}.trend .t-val{fill:var(--fg);font-size:13px;font-weight:600}.trend .t-bar{fill:var(--accent);opacity:.85}.trend .t-goal{stroke:var(--muted);stroke-width:1.5;stroke-dasharray:4 3}.trend .t-mark{stroke:var(--muted);stroke-width:1;stroke-dasharray:3 3}.trend .t-base{stroke:var(--line)}
.note{font-size:.78rem;color:var(--muted);margin-top:8px}
details.dr>summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:10px}details.dr>summary::-webkit-details-marker{display:none}
details.dr>summary b{font-size:.95rem}details.dr>summary span{font-size:.8rem;color:var(--muted);flex:1}details.dr>summary:after{content:"▾";color:var(--muted);transition:transform .2s}details.dr[open]>summary:after{transform:rotate(180deg)}
details.dr[open]>summary{margin-bottom:12px}.dr h4{font-size:.85rem;margin:14px 0 6px}.dr h4:first-of-type{margin-top:0}
table.t{width:100%;border-collapse:collapse;font-size:.86rem}.t th{font-weight:500;color:var(--muted);font-size:.74rem;text-align:right;padding:2px 6px 5px}.t td{text-align:right;padding:6px;border-top:1px solid var(--line);vertical-align:top}.t td.n,.t th.n{width:5.5rem;font-variant-numeric:tabular-nums;white-space:nowrap}.t td.w{word-break:break-word}.tg td.n,.tg th.n{width:auto}.tg th.n{white-space:normal}.tg td.w{min-width:8.5rem;word-break:normal}
.kv{list-style:none;margin:0;padding:0}.kv li{display:grid;grid-template-columns:1fr auto;gap:10px;padding:6px 0;border-top:1px solid var(--line);font-size:.86rem}.kv li:first-child{border-top:0}.kv b{font-variant-numeric:tabular-nums;text-align:right}.kv small{display:block;color:var(--muted);font-size:.74rem}.pg small{display:block;color:var(--muted);font-size:.74rem;font-weight:400}.t small{font-size:.74rem}
.fl li{grid-template-columns:auto 1fr}.fl .ft{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}.fl .lv{color:var(--muted)}.fl .lv.alert{color:var(--bad)}.fl small{white-space:nowrap}
.spark{display:block;width:100%;height:auto}.spark rect{fill:var(--accent);opacity:.8}.axis{display:flex;justify-content:space-between;direction:ltr;font-size:.72rem;color:var(--muted);margin-top:2px}
.foot{font-size:.76rem;color:var(--muted);margin-top:16px}#er{color:var(--bad);margin-top:6px}
.hdr{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.hb{font:inherit;font-size:.78rem;font-weight:600;color:var(--accent);background:none;border:1px solid var(--line);border-radius:999px;padding:3px 11px;cursor:pointer}body.hp .hb{background:var(--accent);color:#fff;border-color:var(--accent)}
.help{display:none;font-size:.8rem;color:var(--muted);background:var(--soft);border-radius:8px;padding:8px 11px;margin:10px 0 0;line-height:1.5}body.hp .help{display:block}.help b{color:var(--fg)}#leg{margin:0 0 14px}#leg .chip{margin-inline-end:2px;vertical-align:middle}
.verdict .vt{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:.84rem;margin-top:10px;padding-top:8px;border-top:1px solid var(--line)}.verdict .vt:empty{display:none}
details.dr{scroll-margin-top:14px}details.dr.hit>summary b{color:var(--accent)}.hit{animation:hit 1.6s ease-out}@keyframes hit{0%{background:var(--warn-bg)}100%{background:transparent}}
.fn2{display:grid;grid-template-columns:1fr 1fr;gap:10px 28px;margin-top:4px}.fn h4{font-size:.88rem;margin:0 0 4px}.fr{display:grid;grid-template-columns:9rem 1fr 4rem;gap:2px 10px;align-items:center;font-size:.86rem;padding:5px 0}.fr .fb{display:grid;gap:3px}.fr .fb i{display:block;height:10px;border-radius:3px;min-width:2px}.fr .fb i.c{background:var(--app)}.fr .fb i.p{background:var(--prev);height:5px}.fr .pc{text-align:left;font-weight:600;white-space:nowrap}.fr .nn{grid-column:2/4;font-size:.74rem;color:var(--muted)}
.fs{font-size:.76rem;color:var(--muted);margin-inline-start:9rem;display:flex;gap:6px;align-items:center}.fs i{font-style:normal}
tr[data-ev]{cursor:pointer}tr.skr td{padding:2px 6px 8px;border-top:0}.skr rect.t-app{fill:var(--app)}.skr rect.t-site{fill:var(--site)}tr.skr small{display:block;color:var(--muted);font-size:.74rem;margin-top:2px}
@media(max-width:1023px){.r1,.g2,.fn2{grid-template-columns:1fr}.kpis,.hl{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi:nth-child(3),.hc:nth-child(odd){border-inline-start:0}.kpi:nth-child(n+3),.hc:nth-child(n+3){border-top:1px solid var(--line)}.hc:nth-child(5){grid-column:1/-1}.drs{grid-template-columns:1fr}}
@media(max-width:560px){.cal .tk{flex-direction:column}.cal .tb{align-self:flex-start}main{padding:14px 12px 24px}.t td.n,.t th.n{width:3.4rem}.kpi,.hc{padding:12px}.kpi .big{font-size:1.8rem}.hc .big{font-size:1.6rem}.kpi .kh{flex-direction:column;gap:4px}.hc h3{flex-direction:column;gap:4px}.kpi .sp,.kpi p.m,.kpi .foot,.hc p{display:none}.kpi.open .sp,.kpi.open p.m,.kpi.open .foot,.hc.open p{display:block}.kpi.open,.hc.open{grid-column:1/-1}.kpi,.hc{cursor:pointer}.kpi .more,.hc .more{display:block;font-size:.72rem;color:var(--accent);margin-top:2px}.kpi.open .more,.hc.open .more{display:none}.verdict .vs{font-size:1.12rem}.dn{grid-template-columns:1fr;justify-items:center}.dn table{justify-self:stretch}.cmr{grid-template-columns:6rem 1fr 3.6rem}.fr{grid-template-columns:6.8rem 1fr 3.4rem}.fs{margin-inline-start:6.8rem}body.hp .kpi .help,body.hp .hc .help{display:none}body.hp .kpi.open .help,body.hp .hc.open .help{display:block}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
@media print{details.dr{display:none}body{background:#fff}}
</style></head><body><main>
<header class="top"><div class="brand"><img src="https://luchit.app/icon-192.png" alt="" width="36" height="36"><h1>לוחית · מצב העסק</h1></div><div class="hdr"><button class="hb" id="hb" type="button" aria-pressed="false">הסבר</button><p class="meta" id="meta"><span class="dot"></span>טוען</p></div></header>
<p class="onl" id="onl" hidden></p>
<p class="help" id="leg"><b>מצב הסבר.</b> לכל כרטיס מצורף הסבר קצר: מה המספר אומר, מאיפה הוא מגיע ומה עושים איתו. הסימונים: <span class="chip s-ok"><i>✓</i>תקין</span> ביעד או מעליו · <span class="chip s-warn"><i>!</i>דורש תשומת לב</span> קצת מתחת ליעד · <span class="chip s-bad"><i>✕</i>מתחת ליעד</span> · <span class="chip s-early"><i>◷</i>מוקדם לשפוט</span> · <span class="chip s-nodata"><i>?</i>אין נתון</span>. «לפירוט» ליד מספר פותח את המגירה שלו בתחתית הדף, ובה המספרים שמאחוריו. הכפתור «הסבר» למעלה מכבה את ההסברים, והבחירה נשמרת.</p>

<section class="r1">
<div class="card verdict s-cal" id="vd"><div class="vh" id="vh"><span class="lbl">השורה התחתונה</span></div><p class="vs" id="vs">טוען את הנתונים</p><p class="vn" id="vn"></p><p class="vt" id="vt"></p><p class="help">השורה התחתונה מסכמת את השבוע שהסתיים אתמול: בדיקות רכב מול היעד, הדבר הראשון לטפל בו, ותקינות השירות. הצבע הוא החמור מבין המדדים שנשפטים (עד שבוע הבסיס: רק תקינות השירות, דפים בגוגל והחנות). מתחתיה מה קרה היום עד עכשיו, בזמן אמת.</p></div>
<div class="card att"><h2>דורש תשומת לב</h2><ol id="att"><li class="none">טוען</li></ol><p class="help">כל מדד שאינו תקין, מהחמור לקל: אדום לפני צהוב, ומי שרחוק יותר מהיעד קודם. עד ארבעה פריטים, ואחריהם ההתראות מטלגרם ביממה האחרונה. רשימה ריקה פירושה שאין מה לטפל בו.</p></div>
</section>

<section class="card kpis" id="tiles" aria-label="ארבעת המדדים הראשיים"></section>

<section class="card cal" id="cal" aria-label="המשימות שלך והיומן"><details id="calx" open><summary><span class="calh"><span class="ct2">המשימות שלך והיומן</span><span class="cs" id="cals">טוען</span></span></summary><div id="calb"></div><p class="help">למעלה: מה מחכה לפעולה או להחלטה שלך, מהדחוף ועד מה שבהמשך. «בוצע» מוריד משימה מהרשימה ומעדכן גם את Claude. «ליומן» מוסיף אותה ליומן Google שלך. למטה, מקופל: מה הבוטים עושים לבד, ומה קורה כל שבוע. הרשימה מתעדכנת לבד כל בוקר, וכל משימה נבדקת לפני שהיא נרשמת.</p></details></section>

<h2 class="sec">צמיחה</h2>
<section class="g2">
<div class="card hero trend"><h3 class="ct">בדיקות רכב בשבוע</h3><p class="cs" id="trs"></p><div class="lg"><span><i class="la"></i>באפליקציה</span><span><i class="ls"></i>באתר</span><span><i class="lgo"></i>היעד השבועי</span></div><div id="tr"></div><p class="note" id="trn"></p><p class="help">כל עמודה היא שבוע שלם, מהישן (משמאל) לחדש (מימין). החלק הכהה הוא האפליקציה והבהיר האתר, והקו המקווקו הוא היעד של אותו שבוע. מגמה עולה שבוע אחרי שבוע חשובה יותר מכל מספר בודד.</p></div>
<div class="card"><h3 class="ct">מאיפה הגיעו הבדיקות באתר</h3><p class="cs" id="dns"></p><div id="dn"></div><p class="help">רק הבדיקות שנעשו באתר (לפתיחה של האפליקציה אין מקור), לפי מאיפה הגיע מי שבדק: הרשתות והקישורים שלנו, חיפוש בגוגל, ישיר, דוחות ששותפו, דפים אחרים באתר ואתרים אחרים. ככל שהחלק של החיפוש והשיתופים גדל, הצמיחה תלויה פחות בפוסטים.</p></div>
</section>
<section class="g2 g2b">
<div class="card"><h3 class="ct">השבוע מול השבוע הקודם</h3><p class="cs" id="cms"></p><div class="lg"><span><i class="la"></i>השבוע</span><span><i class="lp"></i>שבוע קודם</span></div><div id="cm"></div><p class="help">חמש הפעולות העיקריות, השבוע מול השבוע שלפניו, כל פעולה על הסולם שלה. אחוז השינוי משמאל. מספרים קטנים משתנים הרבה בלי סיבה אמיתית: שינוי של עשרות אחוזים על עשרות בודדות הוא לרוב רעש. כל פעולה שנספרה, במגירה «שימוש».</p></div>
<div class="card"><h3 class="ct">יום אחרי יום, 4 שבועות</h3><p class="cs">כל עמודה היא יום. העמודה הימנית ביותר היא אתמול.</p><div id="dl"></div><p class="help">28 הימים האחרונים, יום אחרי יום, לשלושה מדדים. כאן רואים יום חריג (פוסט שהצליח, או תקלה) ואת ההבדל בין ימי חול לסופי שבוע. כל פעולה אחרת, יום אחרי יום: במגירה «שימוש», בלחיצה על הפעולה.</p></div>
</section>
<section class="card" style="margin-top:14px"><h3 class="ct">המשפך השבועי</h3><p class="cs" id="fns"></p><div class="fn2" id="fn"></div><p class="help">שני מסלולים. באתר: מהכניסה לבדיקת רכב ועד לחיצה על «להתקנה». באפליקציה, במכשירים: כמה פתחו אותה בשבוע, כמה מהם בדקו רכב וכמה שמרו. האחוז בין שני שלבים הוא ההמרה, והשלב שבו הכי הרבה נושרים הוא המקום לשפר. השבוע הקודם בקו האפור הדק.</p></section>

<h2 class="sec">תקינות</h2>
<section class="card hl" id="hl" aria-label="תקינות השירות והבוטים"></section>

<h2 class="sec">פירוט</h2>
<section class="drs">
<div class="card grp"><h3>צמיחה ושימוש</h3>
<details class="dr" id="dr-src"><summary><b>מקורות</b><span>מאיפה מגיעים אנשים, לאתר ולאפליקציה, לפי רשת, קישור ונושא</span></summary><p class="help" style="margin:0 0 10px">כל הדרכים שבהן אנשים מגיעים: לפי רשת (7 ימים כולל היום), לפי קישור go/ ונושא (השבוע), מהאתר לעמודים שלנו ברשתות, ובדיקות הרכב לפי המקור של הכניסה. כאן בודקים איזה פוסט או ערוץ הביא בדיקות, ולא רק כניסות.</p><div id="src"></div></details>
<details class="dr" id="dr-use"><summary><b>שימוש</b><span>מה אנשים עושים, וכמה מכשירים יש לאפליקציה</span></summary><p class="help" style="margin:0 0 10px">מה אנשים עושים: שמירת רכב, כל פעולה שנספרה השבוע מול השבוע הקודם (לחיצה על פעולה פותחת אותה יום אחרי יום, באפליקציה ובאתר), ודלת תיק הרכב. למטה: כמה מכשירים יש לאפליקציה, לפי Google Play ולפי גוגל אנליטיקס.</p><div id="use"></div></details>
<details class="dr" id="dr-web"><summary><b>האתר</b><span>מאיפה נכנסו לאתר, והדפים שהכי נצפו</span></summary><p class="help" style="margin:0 0 10px">ביקורים באתר לפי Cloudflare: מאיפה נכנסו (האתר המפנה) והדפים שהכי נצפו. Cloudflare סופר כל כניסה, גם כאלה שגוגל אנליטיקס לא רואה, ולכן המספרים כאן גבוהים יותר.</p><div id="web"></div></details>
<details class="dr" id="dr-seo"><summary><b>חיפוש בגוגל</b><span>חיפושים, דפים והופעות בתוצאות</span></summary><p class="help" style="margin:0 0 10px">חיפוש בגוגל: כניסות לפי יום, הדפים שלנו שגוגל מכיר, מה חיפשו כשהופענו, וחיפושים שקרובים לעמוד הראשון (המקומות 8 עד 20), שכדאי לחזק בתוכן.</p><div id="seo"></div></details>
</div>
<div class="card grp"><h3>יעדים</h3>
<details class="dr" id="dr-goal"><summary><b>יעדים לשנה</b><span>איפה אנחנו מול היעד, עד אוקטובר 2027</span></summary><p class="help" style="margin:0 0 10px">היעדים מתוכנית השיווק לכל חודש עד אוקטובר 2027, ואיפה אנחנו היום מול הקו. בין חודש לחודש היעד עולה בהדרגה, ולכן «היעד להיום» משתנה כל יום.</p><div id="goal"></div></details>
<details class="dr" id="dr-q"><summary><b>שאלות החודש</b><span>שלוש השאלות שיקבעו מה בונים אחרי 22.11</span></summary><p class="help" style="margin:0 0 10px">שלוש השאלות שיכריעו ב-22.11 מה בונים: האם יש צמיחה בלי דחיפה, האם רכב שמור מחזיר אנשים, ואיפה השיתוף נשבר. לכל שאלה סטטוס, המספרים שמאחוריו והספים.</p><div id="q"></div></details>
<details class="dr" id="dr-ms"><summary><b>אבני דרך</b><span>Google Play, קו הכנסה ראשון, פניות עסקיות</span></summary><p class="help" style="margin:0 0 10px">אבני הדרך: מצב האפליקציה ב-Google Play, קו ההכנסה הראשון עד 31.3, ופניות עסקיות ונרשמים למגזין.</p><ul class="ms" id="ms"></ul></details>
</div>
<div class="card grp"><h3>תפעול</h3>
<details class="dr" id="dr-now"><summary><b>עכשיו</b><span>מי פעיל ברגע זה ומה קרה היום</span></summary><p class="help" style="margin:0 0 10px">מה קורה ברגע זה: 30 הדקות האחרונות, והיום עד עכשיו. היום מתעדכן באיחור, ולכן מוצג «לפחות» כשהספירה בזמן אמת ראתה יותר ממה שגוגל אנליטיקס כבר עיבד.</p><ul class="kv" id="now"></ul><p class="note">נתוני היום חלקיים: גוגל אנליטיקס מעדכן אותם בעיכוב של שעה עד כמה שעות.</p></details>
<details class="dr" id="dr-bots"><summary><b>בוטים</b><span>כל המשימות האוטומטיות: מתי רצו, ואם הצליחו</span></summary><p class="help" style="margin:0 0 10px">כל המשימות האוטומטיות, הבעיות קודם. לכל בוט: מה הוא עושה, מתי הוא רץ (שעון ישראל), הריצה האחרונה (קישור ליומן הריצה) והמצב. כבוי: מושבת ב-GitHub. דילג: הריצה האחרונה לא הייתה צריכה לעשות דבר, וזה תקין.</p><div id="bots"></div></details>
<details class="dr" id="dr-tec"><summary><b>טכני</b><span>כשלים לפי סיבה, קריסות ומקורות שלא ענו</span></summary><p class="help" style="margin:0 0 10px">לטיפול בתקלות: כשלים לפי סיבה, בדיקות איטיות, קריסות, חיפושי דגם בלי תוצאה, וחיבורי הנתונים של הדף הזה (מה מחובר ומה לא).</p><div id="tec"></div></details>
<details class="dr" id="dr-auto"><summary><b>מה השתנה לבד</b><span>מה הבוטים שינו בעצמם, ומה רק היו משנים</span></summary><p class="help" style="margin:0 0 10px">מה הבוטים שינו בעצמם לפי כללי הטייס האוטומטי, ובאיזה אזור. בתצפית: רק רושמים מה היו משנים. כל שינוי נבדק אחרי שבוע ומוחזר לבד אם המדד שלו ירד.</p><div id="auto"></div></details>
<details class="dr" id="dr-fl"><summary><b>מבזקים</b><span>ההתראות שנשלחו לטלגרם, מהחדשה לישנה</span></summary><p class="help" style="margin:0 0 10px">ההתראות שנשלחו לטלגרם, מהחדשה לישנה. ● תקלה או בקשה להחלטה. ○ מידע. רוב התקלות מטופלות אוטומטית, והודעה מגיעה רק כשנדרשת החלטה שלך.</p><ul class="kv fl" id="fl"></ul><p class="note">● תקלה, או בקשה להחלטה שלך. ○ מידע בלבד. כשיש תקלה אני מטפל בה בשגרה, ופונה אליך רק כשנדרשת החלטה שלך.</p></details>
</div>
</section>

<p class="foot">מקורות: גוגל אנליטיקס (אפליקציה ואתר), Cloudflare (ביקורים באתר), Search Console (חיפוש בגוגל) ו-Google Play (דף האפליקציה, Play Console ודוחות ההתקנות). לכל מספר מצוינים התאריכים שלו, כי לכל מקור יש איחור אחר. הדף מתרענן כל דקה. <span id="build"></span></p>
<p class="foot" id="er"></p>
</main>
<script>
/* Business dashboard. Spec: Claude Doc "לוחית: אפיון דשבורד מנהלים", sections 3 (targets) and 4 (traffic light). */
const CAL_END="2026-11-02";        // until the base week 26.10-1.11 is over, only health, Google pages and the store get a colour
const COLS=new Date(Date.parse(CAL_END+"T12:00:00Z")+864e5).toISOString().slice(0,10);   // the first day the colors show: the window that ends on CAL_END is there after noon the next day
const SITE_FROM="2026-10-15";      // car checks on the site are counted from this day (the app's from the start)
// Yearly goals from the CMO plan (reports/marketing-goals-2026-10.json): per month [cons, base, opt], the weekly figure or level expected in the
// month's last week, Nov 2026 to Oct 2027. Colour vs base: at or above base ok, between cons and base warn, below cons bad (failures: lower is better).
// Between month ends the target moves in a straight line; "from" gives a starting point where one is known, otherwise the first month holds before it.
const GOALS={first:"2026-11",k:{weekly_checks:[[160,190,240],[190,240,330],[250,330,490],[270,380,600],[320,470,800],[360,550,990],[430,680,1310],[500,820,1670],[560,970,2080],[640,1150,2600],[690,1290,3050],[740,1430,3540]],installs_week:[[30,40,50],[35,50,70],[50,70,105],[50,75,120],[60,90,155],[65,100,185],[75,125,245],[85,145,300],[95,165,360],[105,190,435],[105,200,480],[105,210,525]],google_clicks_week:[[4,5,6],[7,9,13],[11,15,23],[15,22,36],[22,33,57],[29,45,83],[37,60,117],[47,80,165],[60,105,228],[74,135,308],[84,160,383],[95,190,475]],pages_indexed:[[100,120,150],[110,150,180],[120,165,200],[130,180,220],[140,195,240],[145,210,255],[150,220,265],[155,230,275],[160,240,285],[165,250,295],[170,260,300],[175,270,305]],share_per_100:[[2,3,4],[3,4,5],[3,4,6],[3,5,7],[4,6,8],[4,6,9],[4,7,9],[5,7,10],[5,8,11],[5,9,12],[6,9,13],[6,10,14]],app_active_28d:[[110,150,190],[150,200,280],[210,300,450],[240,350,550],[290,430,730],[330,510,900],[410,650,1200],[480,780,1510],[540,910,1860],[620,1080,2300],[670,1200,2650],[720,1320,3030]],failures_pct:[[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5]],subscribers_total:[[5,15,45],[10,30,90],[20,50,150],[30,70,210],[35,90,270],[50,120,360],[60,150,450],[80,200,600],[100,250,750],[120,300,900],[140,350,1050],[160,400,1200]]},
 from:{weekly_checks:["2026-10-25",170],google_clicks_week:["2026-10-14",0],pages_indexed:["2026-10-17",90],app_active_28d:["2026-10-18",23],subscribers_total:["2026-10-01",0]},
 calib:{keys:["weekly_checks","installs_week"],end:"2026-11-01",lo:.5,hi:20}};   // the base week 26.10-1.11 sets the level of car checks and installs (Dudu 26.10): r = its actual / the plan's line on 1.11 (174 checks, 40 installs), 0.5 to 20. Not the launch week 19-25.10: its posts would set every later target (decided 20.10)
const SUBMITTED="2026-10-17";      // production access requested in Play Console

const N={svc_line_open:"פתיחת שורת מרווח הטיפולים בסקירה",lookup_auto_retry:"בדיקה חוזרת אוטומטית כשהחיבור חזר",inspect_fake_door:"לחיצה על «לקבוע בדיקה במכון» (דלת מדומה)",inspect_fake_door_view:"הצגת «לקבוע בדיקה במכון» (דלת מדומה)",car_lookup:"בדיקת רכב",alert_ask:"בקשת תזכורות ברגע «הרכב שלי»",cf_doc_cancel:"סגירת בורר הקבצים בלי מסמך",cf_doc_tap:"לחיצה על כפתור המסמך בתיק",ask_gauge:"המחיר המבוקש מול הטווח המשוער",match_check:"בדיקת הרכב מול הרישום (שלדה, צבע, דלק)",km_check:"בדיקת הק״מ בלוח מול הטסט האחרון",seller_msg:"הודעה מוכנה למוכר (פתיחה, שליחה או העתקה)",transfer_link:"בדיקה חיצונית לפני העברת בעלות",transfer_check:"בדיקה אם אפשר להעביר בעלות",buy_stage:"מעבר בין שלבי הקנייה",shared_next_check:"בדיקת רכב אחר מדוח שנשלח אליך",storage_restored:"שחזור רכבים שמורים מהגיבוי",storage_lost:"רכבים שמורים לא נטענו (אין מקום)",car_save:"שמירת רכב ברשימה",share:"שיתוף (דוח רכב או השוואה)",compare_open:"השוואת רכבים",tab_view:"מעבר בין לשוניות",link_out:"לחיצה על קישור חיצוני",alerts_toggle:"הדלקה או כיבוי של התראות",alert_kind:"בחירת סוג התראה",upgrade_open:"פתיחת חלונית המנוי (PRO)",voice_search:"חיפוש בקול",bulk_check:"בדיקת כמה רכבים יחד",camera_scan:"סריקת לוחית במצלמה",buy_card_open:"פתיחת כרטיס בלשונית קנייה",settlement_shown:"הצגת הסדר פשרה",checklist_pdf:"הורדת רשימת בדיקה",doc_add:"הוספת מסמך לרכב",doc_exp:"תאריך תוקף למסמך (הוספה או שינוי)",doc_scan:"קריאת תאריך התוקף מהמסמך (בטלפון)",simple_view:"מעבר לתצוגה פשוטה",market_open:"פתיחת מסך שוק הרכב",demo_open:"פתיחת רכב לדוגמה",search_no_result:"חיפוש דגם בלי תוצאה",user_screenshot:"צילום מסך",first_open:"התקנה חדשה (פתיחה ראשונה)",lookup_repeat:"פתיחה חוזרת של רכב (רענון)",notif_open:"פתיחת התראה מהטלפון",notif_sent:"התראה שנשלחה לטלפון",web_hint_click:"לחיצה על הצעה להתקין מהאתר",web_install_click:"מעבר מהאתר להתקנה",calendar_reminder_click:"הוספת תזכורת ליומן",link_landing:"כניסה לאתר מקישור",link_open:"פתיחת קישור באפליקציה",web_visit:"כניסה לאתר",referral_open:"פתיחה ראשונה אחרי התקנה מקישור ששותף",share_open:"פתיחת חלון השיתוף",nav:"מעבר בתפריט התחתון",cars_mode:"החלפת תצוגה ברכבים שלי",alert_item:"לחיצה על פריט במסך ההתראות",road_docs:"פתיחת מסמכים לנסיעה",history_pdf:"הפקת דוח היסטוריה (PDF)",mine_set:"פתיחת תיק לרכב שלי",mine_unset:"ביטול סימון הרכב שלי",car_unsave:"הסרת רכב מהרכבים שלי",home_open:"פתיחה מהאייקון במסך הבית (אתר)",home_sheet:"הצעה באייפון להוסיף למסך הבית",first_save:"שמירת רכב ראשונה (ביום ההתקנה)",app_return:"חזרה לאפליקציה בשבוע הראשון",zombie_shown:"הצגת רכב שירד מהכביש וחזר",lookup_from_cache:"הצגת בדיקה שמורה (בלי חיבור)",buy_step_done:"סימון שלב ברשימת הקנייה",check_open:"פתיחת סעיף ברשימת הבדיקה",simple_more:"הרחבה בתצוגה הפשוטה",calendar_reminder_shown:"הצגת הצעה לתזכורת ביומן",car_nick:"כינוי לרכב",web_install_prompt:"הצגת הצעה להתקין (באתר)",svc_add:"רישום טיפול או קילומטראז' לרכב",svc_cal:"הטיפול הבא ליומן",trial_start:"התחלת ניסיון PRO",trial_end_shown:"הודעת סוף ניסיון PRO",upgrade_purchase_start:"התחלת רכישת PRO",update_prompt:"הצעה לעדכן גרסה",update_start:"התחלת עדכון גרסה",update_done:"התקנת עדכון גרסה",file_cta_shown:"הצגת השורה «פתיחת תיק» בסקירת הרכב",exp_expose:"הצגת נוסח בניסוי",js_error:"שגיאת קוד באתר או באפליקציה",lookup_abort:"בדיקה שבוטלה באמצע",lookup_failed:"בדיקה שנכשלה",lookup_slow:"בדיקה איטית (הופיעה הודעת המתנה)",lookup_timeout:"בדיקה שלא הסתיימה בזמן",app_exception:"קריסה של האפליקציה",newsletter_confirm:"אישור הרשמה למגזין",b2b_lead_submit:"פנייה עסקית מהאתר"};
// events Google sends by itself: shown with this name and marked as automatic; any other name GA4 has that neither list knows is shown raw, marked new
const AUTO={session_start:"פתיחה (אוטומטי)",user_engagement:"זמן שימוש (אוטומטי)",screen_view:"מעבר מסך באפליקציה (אוטומטי)",page_view:"צפייה בדף (אוטומטי)",first_visit:"כניסה ראשונה לאתר (אוטומטי)",app_remove:"הסרת האפליקציה (אוטומטי)",app_update:"עדכון האפליקציה (אוטומטי)",os_update:"עדכון מערכת בטלפון (אוטומטי)",app_clear_data:"ניקוי נתוני האפליקציה (אוטומטי)",firebase_campaign:"פתיחה מקמפיין (אוטומטי)",notification_receive:"קבלת התראה (אוטומטי)",notification_open:"פתיחת התראה (אוטומטי)",notification_dismiss:"סגירת התראה (אוטומטי)",notification_foreground:"התראה כשהאפליקציה פתוחה (אוטומטי)",screen_view_web:"מעבר מסך (אוטומטי)",scroll:"גלילה בדף (אוטומטי)",click:"לחיצה על קישור יוצא (אוטומטי)",form_start:"התחלת מילוי טופס (אוטומטי)",form_submit:"שליחת טופס (אוטומטי)",file_download:"הורדת קובץ (אוטומטי)",view_search_results:"תוצאות חיפוש באתר (אוטומטי)",video_start:"התחלת וידאו (אוטומטי)",in_app_purchase:"רכישה באפליקציה (אוטומטי)"};
const KIND={source_down:"משרד התחבורה לא ענה",offline:"לא התקבלה תשובה (חיבור או זמן המתנה)",devoff:"הטלפון היה בלי רשת (לא נספר ביעד)",not_found:"מספר שלא קיים (הוקלד לא נכון)",net_err:"החיבור למאגרי משרד התחבורה נכשל",js_err:"תקלה בקוד שלנו בזמן הבדיקה","(not set)":"לא ידוע"};
const FK={data:"נתונים",infra:"תשתית",content:"תוכן",release:"שחרור",experiment:"ניסוי",reviews:"ביקורות"};
const VIA={img:"תמונה",full:"תמונה מלאה",pdf:"PDF",txt:"טקסט",cmp:"השוואה"};
const HT={t1:"המדד הראשי: כמה בדיקות רכב נעשו בשבוע שהסתיים אתמול, באפליקציה ובאתר יחד. הפס מראה כמה מהיעד השבועי הושג, והעמודות הקטנות את השבועות האחרונים. היעד נקבע מתוכנית השיווק ומשבוע הבסיס.",
 t2:"כמה אנשים הגיעו לאתר מתוצאות חיפוש בגוגל בשבוע, לפי Search Console (שמוסר באיחור של 3 ימים). מתחת: כמה מדפי האתר מופיעים בגוגל. יותר דפים בגוגל מביאים עם הזמן יותר כניסות בלי פרסום.",
 t3:"כמה שיתופים (דוח רכב או השוואה) היו על כל 100 בדיקות. מודד אם אנשים מרוצים מספיק כדי להעביר הלאה, וזה המנוע לצמיחה בלי פרסום. נספר מ-100 בדיקות בשבוע; עד אז מ-28 ימים.",
 t4:"כמה מכשירים בישראל פתחו את האפליקציה בפעם הראשונה בשבוע (התקנה חדשה). מתחת: כמה מכשירים מחזיקים אותה עכשיו, כמה התקינו היום, ומה מצב הגרסה ב-Google Play. היעד נקבע מתוכנית השיווק ומשבוע הבסיס.",
 h1:"אחוז הבדיקות שקיבלו תשובה. כשל הוא רק כשמשרד התחבורה לא ענה או שלא התקבלה תשובה; מספר שהוקלד לא נכון אינו כשל. היעד: עד 2% כשלים.",
 h2:"חלק הבדיקות שלקחו יותר מ-5 שניות. עד 10% זה תקין. מעל זה הבעיה בדרך כלל אצל משרד התחבורה, לא אצלנו.",
 h3:"כמה פעמים האפליקציה קרסה השבוע, לפי גוגל אנליטיקס. אחרי שחרור גרסה שומר הקריסות משווה ל-7 הימים שלפניו ומתריע על בעיה חדשה.",
 h4:"הדירוג הממוצע בחנות ומספר הדירוגים, מדוחות Google Play (באיחור של כמה ימים). אבן הדרך M3: דירוג 4.5 ומעלה עם 21 דירוגים.",
 h5:"כל המשימות האוטומטיות: כמה רצו כמו שצריך מתוך כולן. נקודה אדומה: בוט שנכשל. סימן קריאה: באיחור, או כבוי. בוט שנכשל מטופל אוטומטית; הרשימה המלאה, עם מה כל בוט עושה, במגירה «בוטים»."};
const ST={ok:["תקין","✓"],warn:["דורש תשומת לב","!"],bad:["מתחת ליעד","✕"],early:["מוקדם לשפוט","◷"],nodata:["אין נתון","?"],cal:["יעד מ-"+Number(COLS.slice(8))+"."+Number(COLS.slice(5,7)),"·"],wait:["ממתין","◷"]};

const $=i=>document.getElementById(i);
const n=x=>x==null||!isFinite(x)?"-":Math.round(x).toLocaleString("en-US");
const n1=x=>x==null||!isFinite(x)?"-":(Math.round(x*10)/10).toLocaleString("en-US");
// a source that did not answer in time is told in Hebrew; one that answered before keeps that answer and says so (26.10)
const TOUT=/abort|timed? ?out/i,whyT=w=>TOUT.test(w||"")?"לא ענה בזמן. ייבדק שוב בעוד כמה דקות":(w||"");
const stl=o=>o&&o.stale?"<b>הבדיקה האחרונה לא ענתה בזמן.</b> מוצג המידע הקודם"+(o.at?" מתאריך <bdi>"+new Date(o.at).toLocaleDateString("he-IL",{timeZone:"Asia/Jerusalem",day:"numeric",month:"numeric"})+"</bdi> בשעה <bdi>"+new Date(o.at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"})+"</bdi>":"")+". ":"";
const esc=t=>String(t==null?"":t).replace(/[<>&"]/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;"})[c]);
// a page of the site by its Hebrew name, with its address under it
const PGN=[[/^\\/$/,"דף הבית: בדיקת רכב"],[/^\\/magazine\\//,"מגזין"],[/^\\/model\\/$/,"כל הדגמים"],[/^\\/model\\//,"דף דגם"],[/^\\/check\\/$/,"כל הבדיקות"],[/^\\/check\\/recall\\//,"בדיקת ריקול"],[/^\\/check\\/settlements\\//,"הסדרי פשרה"],[/^\\/check\\/license-fee\\//,"אגרת רישוי"],[/^\\/check\\/owners\\//,"כמה ידיים היו לרכב"],[/^\\/check\\/test\\//,"מתי הטסט"],[/^\\/check\\/off-road\\//,"רכב שירד מהכביש"],[/^\\/check\\/value\\//,"שווי רכב"],[/^\\/business\\//,"לעסקים"],[/^\\/guide\\//,"מדריך"],[/^\\/go(\\/|$)/,"קישור מרשת חברתית"]];
const PG=u=>{const p=String(u||"/").replace(/^https?:\\/\\/[^/]+/,"").replace(/[?#].*$/,"")||"/",m=PGN.find(x=>x[0].test(p));return '<span class="pg">'+(m?m[1]:"דף אחר")+'<small><bdi dir="ltr">'+esc(p)+"</bdi></small></span>"};
const dm=s=>{const p=String(s).slice(0,10).split("-");return Number(p[2])+"."+Number(p[1])};
const rng=w=>w?dm(w[0])+" עד "+dm(w[1]):"";
const addD=(d,k)=>new Date(Date.parse(d+"T12:00:00Z")+k*864e5).toISOString().slice(0,10);
const between=(a,b)=>Math.round((Date.parse(b+"T12:00:00Z")-Date.parse(a+"T12:00:00Z"))/864e5);
const chip=(s,w)=>'<span class="chip s-'+s+'"><i aria-hidden="true">'+ST[s][1]+'</i>'+(w||ST[s][0])+'</span>';
const mini=s=>'<span class="mini s-'+s+'"><i aria-hidden="true">'+ST[s][1]+'</i>'+ST[s][0]+'</span>';
const mark=s=>'<span class="mini s-'+s+'" title="'+ST[s][0]+'" aria-label="'+ST[s][0]+'">'+ST[s][1]+'</span>';
const spark28=(o,M)=>{const T=o.a.map((x,i)=>x+o.w[i]),mx=Math.max(1,...T),sum=T.reduce((a,b)=>a+b,0),ta=o.a.reduce((a,b)=>a+b,0),tw=o.w.reduce((a,b)=>a+b,0),D=i=>addD(M[0],i);
 return '<svg class="spark" viewBox="0 0 280 50" direction="ltr" style="direction:ltr" role="img" aria-label="יום אחרי יום, 28 ימים">'+T.map((t,i)=>{if(!t)return "";const ha=o.a[i]?Math.max(2,o.a[i]/mx*44):0,hw=o.w[i]?Math.max(2,o.w[i]/mx*44):0,x=i*10+1;return (ha?'<rect class="t-app" x="'+x+'" y="'+(48-ha)+'" width="8" height="'+ha+'" rx="1.5"><title>'+dm(D(i))+": באפליקציה "+n(o.a[i])+"</title></rect>":"")+(hw?'<rect class="t-site" x="'+x+'" y="'+(48-ha-hw-(ha?1:0))+'" width="8" height="'+hw+'" rx="1.5"><title>'+dm(D(i))+": באתר "+n(o.w[i])+"</title></rect>":"")}).join("")+'</svg><div class="axis"><span>'+dm(D(0))+"</span><span>"+dm(D(27))+"</span></div><small>28 ימים: "+n(sum)+" בסך הכול, "+n1(sum/28)+" ביום בממוצע"+(ta&&tw?". באפליקציה "+n(ta)+", באתר "+n(tw):tw?". באתר":"")+"</small>"};
const delta=(a,b,unit)=>{if(a==null||b==null)return "";const d=Math.round(a-b);return d>0?'<span class="up">▲ '+n(d)+'</span> יותר מהשבוע הקודם'+(unit||""):d<0?'<span class="down">▼ '+n(-d)+'</span> פחות מהשבוע הקודם'+(unit||""):'<span class="flat">כמו בשבוע הקודם</span>'};
const pois=(a,lam)=>{let t=Math.exp(-lam),s=t;for(let k=1;k<=a;k++){t*=lam/k;s+=t}return s};   // chance of seeing a or fewer when lam is expected
// one rulebook (spec section 4): at or above pace = ok, 80% (or 70%) and up = warn, below = bad, but with small numbers only when it cannot be bad luck
function judge(a,exp,minExp,warnAt){if(exp==null)return "early";if(exp<minExp)return "early";const r=a/exp;if(r>=1)return "ok";if(r>=warnAt)return "warn";if(exp<20&&pois(a,exp)>=.05)return "warn";return "bad"}
const mEnd=m=>addD((Number(m.slice(5))===12?(Number(m.slice(0,4))+1)+"-01":m.slice(0,5)+String(Number(m.slice(5))+1).padStart(2,"0"))+"-01",-1);
const MONTHS=GOALS.k.weekly_checks.map((x,i)=>{const y=2026+Math.floor((10+i)/12),mo=(10+i)%12+1;return y+"-"+String(mo).padStart(2,"0")});
// [cons, base, opt] on a given day, or null without goals
function goal(key,day,r){const k=GOALS.k[key];if(!k||!day)return null;const pts=MONTHS.map((m,i)=>[mEnd(m),k[i]]),f=GOALS.from[key];if(f)pts.unshift([f[0],[f[1],f[1],f[1]]]);
 let v=pts[0][1];if(day>=pts[pts.length-1][0])v=pts[pts.length-1][1];else for(let i=0;i+1<pts.length;i++)if(day>=pts[i][0]&&day<pts[i+1][0]){const t=between(pts[i][0],day)/between(pts[i][0],pts[i+1][0]);v=pts[i][1].map((a,j)=>a+(pts[i+1][1][j]-a)*t);break}
 return v.map(x=>x*(r||1))}
// a calibrated goal's r: the base week's actual over the plan's line on its last day, within lo to hi. Every target of the goal is the plan's
// times r, so the plan's growth shape is kept. null for a goal that is not calibrated, or without the base week's count
function calib(key,actual){const C=GOALS.calib;return actual==null||C.keys.indexOf(key)<0?null:Math.min(C.hi,Math.max(C.lo,actual/goal(key,C.end)[1]))}
// at or above base ok, cons to base warn, below cons bad; small counts only bad when it cannot be bad luck; lower=true flips it (failures)
function band(a,g,lower,small){if(a==null)return "nodata";if(!g)return "early";const c=g[0],b=g[1];if(lower)return a<=b?"ok":a<=c?"warn":"bad";if(a>=b)return "ok";if(a>=c)return "warn";if(small&&c<20&&pois(a,c)>=.05)return "warn";return "bad"}
const gtxt=g=>g?"היעד "+n1(g[1])+" (טווח "+n1(g[0])+" עד "+n1(g[2])+")":"";
const MN=["ינואר","פברואר","מרץ","אפריל","מאי","יוני","יולי","אוגוסט","ספטמבר","אוקטובר","נובמבר","דצמבר"];
const mname=(m,y)=>MN[Number(m.slice(5,7))-1]+(y?" "+m.slice(0,4):"");
// a count target in whole numbers; while it is still under 1 a week (the first weeks of a goal that starts near zero), the month-end target
const gtxtN=(key,g,day)=>{if(!g)return "";if(g[1]>=1)return "היעד "+n(g[1])+" (טווח "+n(g[0])+" עד "+n(g[2])+")";const m=MONTHS.find(x=>mEnd(x)>=day)||MONTHS[0];return "היעד לסוף "+mname(m)+": "+n(goal(key,mEnd(m))[1])+" בשבוע"};
const RANK={bad:0,nodata:1,warn:2};
// production release states in Play Console: [what it means, status]
const RS={draft:["טיוטה בקונסול","wait"],not_sent_for_review:["מוכנה, עוד לא נשלחה לבדיקה","wait"],in_review:["בבדיקה של גוגל","wait"],approved_not_published:["אושרה, מחכה שתפרסם","wait"],not_approved:["נדחתה בבדיקה","bad"],published:["פורסמה","ok"]};
const hm=ts=>{if(!ts)return "";const o={timeZone:"Asia/Jerusalem"},t=new Date(ts),day=t.toLocaleDateString("en-CA",o);return (day!==new Date().toLocaleDateString("en-CA",o)?dm(day)+" ":"")+t.toLocaleTimeString("he-IL",{...o,hour:"2-digit",minute:"2-digit"})};

function render(d){
const W=d.weekly||null,ev=W&&W.ev,E0=ev?ev[0]:{},E1=ev?ev[1]:{},E2=ev?ev[2]:{},ge=(o,k,i)=>o&&o[k]?o[k][i||0]:0;
const end=W?W.end:null,cal=!end||end<CAL_END,days=W&&W.days;
const week=e=>{if(!days)return null;let s=0;for(let i=0;i<7;i++)s+=days[addD(e,-i)]||0;return s};
const M={},att=[];
const push=(key,s,prio,ratio,text,short,w)=>{M[key]=s;if(RANK[s]!=null)att.push({key,s,prio,ratio,text,short,w})};
// where each number is explained: the drawer behind it
const DR={ns:"dr-src",clicks:"dr-seo",pages:"dr-seo",share:"dr-q",installs:"dr-use",store:"dr-ms",health:"dr-tec",slow:"dr-tec",bots:"dr-bots"};
// day by day series (about 9 weeks): weekly sums for the charts, the up to 8 whole weeks that have checks, oldest first
const SR=W&&W.series,wsum=(k,e)=>{const o=SR&&SR[k];if(!o)return null;let s=0;for(let i=0;i<7;i++)s+=o[addD(e,-i)]||0;return s};
// the calibration (GOALS.calib) once the base week is over: its car checks from the day by day counts, its installs from the first opens
// series (the count the installs tile shows, new users in Israel); r 1 before then, and no installs target when that series is missing
const CB=GOALS.calib,base=end>=CB.end,cw=days&&base?week(CB.end):null,ci=base?wsum("first_open",CB.end):null;
const RC=cw!=null?calib("weekly_checks",cw):1,RI=base?calib("installs_week",ci):1,RCAL={weekly_checks:RC,installs_week:RI};
const nsGoal=e=>!days||e<CAL_END?null:goal("weekly_checks",e,RC),nsTarget=e=>{const g=nsGoal(e);return g?g[1]:null};
const ENDS=[];if(end&&days){for(let i=7;i>=0;i--)ENDS.push(addD(end,-7*i));while(ENDS.length>2&&!week(ENDS[0]))ENDS.shift()}
// a small bar chart of a few weeks under a number; the last bar (the week shown) is solid
const spark=(vals,labels,fmt)=>{if(!vals||vals.length<2)return "";const v=vals.map(x=>x==null||!isFinite(x)?0:x),mx=Math.max(1e-9,...v),k=v.length,sw=200/k,bw=Math.max(3,sw*.6);
 return '<svg class="sp" viewBox="0 0 200 38" preserveAspectRatio="none" direction="ltr" style="direction:ltr" role="img" aria-label="'+labels.map((l,i)=>l+": "+fmt(vals[i])).join(", ")+'">'+v.map((x,i)=>{const h=x?Math.max(2,x/mx*36):0;return '<rect'+(i===k-1?' class="last"':"")+' x="'+(i*sw+(sw-bw)/2)+'" y="'+(38-h)+'" width="'+bw+'" height="'+h+'" rx="2"><title>'+labels[i]+": "+fmt(vals[i])+"</title></rect>"}).join("")+"</svg>"};
const wl=e=>"שבוע עד "+dm(e);
// the bots board (Live watch writes it every 30 minutes): each scheduled workflow's latest run on main, in plain words
const BN={"alert-daily.yml":["צלצול הבוקר של ההתראות","ניטור"],"live-watch.yml":["שומר הדשבורד","ניטור"],"web-watch.yml":["שומר האתר היומי","ניטור"],"explore.yml":["הסיור השבועי באפליקציה","ניטור"],"site-smoke.yml":["בדיקת האתר החי","ניטור"],"data-guard.yml":["שומר הנתונים","ניטור"],"data-truth.yml":["בדיקת אמת מול משרד התחבורה","ניטור"],"ministry-watch.yml":["שומר מאגרי משרד התחבורה","ניטור"],"ministry-pulse.yml":["דופק משרד התחבורה","ניטור"],"release-watch.yml":["שומר הקריסות אחרי שחרור","ניטור"],"release-guard.yml":["שומר הגרסה החדשה","ניטור"],"app-guardian.yml":["שומר העיצוב באפליקציה","ניטור"],"ui-guardian.yml":["שומר העיצוב","ניטור"],"copy-audit.yml":["בדיקת הנוסח השבועית","ניטור"],"notes-draft.yml":["טיוטת הערות השחרור","פריסה"],"reviews-monitor.yml":["שומר הביקורות","ניטור"],
 "catalog.yml":["קטלוג הדגמים","נתונים"],"fuel.yml":["מחיר הדלק","נתונים"],"market.yml":["נתוני השוק","נתונים"],"models.yml":["שמות הדגמים","נתונים"],"modelstats.yml":["סטטיסטיקת הדגמים","נתונים"],"own-data.yml":["העתק נתוני הבעלות","נתונים"],"settlements.yml":["הסדרי פשרה","נתונים"],"zombie.yml":["גלאי רכבים שחזרו לכביש","נתונים"],"vanished.yml":["רכבים שנעלמו מהמאגר","נתונים"],
 "seo-data.yml":["צילום נתוני SEO","גוגל"],"seo-daily.yml":["סיכום SEO שבועי","גוגל"],"seo-check.yml":["בדיקת SEO","גוגל"],"seo-publish.yml":["פרסום SEO אוטומטי","גוגל"],
 "magazine.yml":["המגזין","תוכן ושיווק"],"pages-rebuild.yml":["בנייה מחדש של עמודי הדגמים","תוכן ושיווק"],"magazine-launch.yml":["השקות במגזין","תוכן ושיווק"],"magazine-unpublish.yml":["הסרת כתבה מהמגזין","תוכן ושיווק"],"social-publish.yml":["הפרסום האוטומטי לפייסבוק ואינסטגרם","תוכן ושיווק"],"camp-data.yml":["צילום נתוני הקמפיינים","תוכן ושיווק"],"competitor-check.yml":["בדיקת המתחרים החודשית","תוכן ושיווק"],"kit-draft.yml":["טיוטת ערכת התוכן השבועית","תוכן ושיווק"],"kit-qa.yml":["הבדיקה הוויזואלית של ערכת התוכן","תוכן ושיווק"],"weekly-analytics.yml":["הדוח השבועי","תוכן ושיווק"],
 "web-deploy.yml":["פריסת האתר","פריסה"],"workers-deploy.yml":["פריסת ה-Workers","פריסה"],"ship-tail.yml":["זנב השחרור (העלאה ל-Alpha)","פריסה"]};
// what each bot does, one line
const BD={"copy-audit.yml":"פעם בשבוע: קורא את כל הנוסח בעברית באפליקציה, באתר ובדף החנות, ומסמן ניסוח לא אחיד, הבטחה שלא מתקיימת, פנייה במגדר או שגיאת כתיב. רק מציע, לא משנה כלום.","notes-draft.yml":"כשמכינים גרסה חדשה: כותב טיוטה בעברית להערות השחרור ב-Google Play מתוך השינויים, לפי הכללים של החנות. רק טיוטה, לא נשלחת לבד.","kit-draft.yml":"ביום רביעי בלילה: Claude כותב טיוטה של טקסטי ערכת התוכן השבועית מהעובדות המאומתות, ובודק אותה בבודק הערכה. שרשור השיווק עובר עליה ביום חמישי.","kit-qa.yml":"אחרי שערכת התוכן נכנסת לתור הפרסום: Claude עובר על כל תמונה ועל פריימים מהסרטון ומחפש טקסט חתוך, טעות כתיב, ימין-לשמאל, תג Google Play חסר או לוחית רישוי שאינה לדוגמה.","competitor-check.yml":"פעם בחודש: מחפש ברשת שינויים אצל אפליקציות ושירותים דומים (מחיר, התראות, גרסה חדשה) ושומר רק שינוי שנמצא לו מקור.","app-guardian.yml":"כל לילה: פותח את האפליקציה האמיתית על אנדרואיד 12 ו-15, בכמה גדלי מסך וגופן, ובודק שכל מסך במקום, שהמקלדת, כפתור החזרה והמצב הכהה עובדים, ושהתראה או קישור פותחים את המסך הנכון.","ui-guardian.yml":"כל לילה: עובר בדפדפן על כל המסכים באפליקציה ובאתר, בטלפון, בטאבלט ובמחשב, בהיר וכהה, ובודק שכל מסך נפתח במקום, שאין גלילה הצידה או משהו שחורג מהמסך, ושהאנליטיקה שולחת את מה שהדשבורד קורא, בלי פרטים אישיים.","alert-daily.yml":"סיכום הבוקר בטלגרם: מה קרה בלילה ומה מחכה להחלטה.","live-watch.yml":"בודק כל חצי שעה שהדשבורד הזה עונה, ומעדכן את לוח הבוטים.","web-watch.yml":"פעם ביום: מהירות האתר בטלפון וזמן הטעינה האמיתי, ובדיקה שצינור הנתונים (אנליטיקס מול Cloudflare) תקין.","site-smoke.yml":"פותח את האתר החי בדפדפן אמיתי, בודק רכב ודפים מרכזיים, ועוקב אחרי תוקף האבטחה והדומיין.","data-guard.yml":"משווה כל יום את מבנה מאגרי משרד התחבורה לבסיס שמור, ועוצר בניית גרסה כשמשהו נשבר.","data-truth.yml":"פותח מדגם של כ-40 רכבים באתר כמו משתמש, ומשווה כל לשונית למאגר של משרד התחבורה.","ministry-watch.yml":"פעם ביום: המאגרים של משרד התחבורה שהאפליקציה קוראת זמינים ועודכנו.","ministry-pulse.yml":"כל חצי שעה: בודק שמשרד התחבורה עונה לבדיקת רכב, ומתריע כשהוא לא עונה פעמיים ברצף.","release-watch.yml":"72 שעות אחרי שגרסה מגיעה ל-Google Play: קריסות ותקיעות חדשות באותה גרסה, התראה אחת לכל בעיה.","release-guard.yml":"ביום 1, 3 ו-7 אחרי גרסה חדשה: משווה את השימוש לגרסה הקודמת, לכל 100 בדיקות.","reviews-monitor.yml":"פעם ביום: ביקורות חדשות של 1 עד 3 כוכבים וחריגות בקריסות, לטלגרם.",
 "catalog.yml":"בונה את קטלוג הדגמים להשוואה (יצרן, דגם, שנה, רמת גימור) מנתוני משרד התחבורה.","fuel.yml":"מחיר הדלק המפוקח, לחישובי העלות.","market.yml":"נתוני השוק החודשיים ממשרד התחבורה, לכתבות ולדפי הדגמים.","models.yml":"שמות הדגמים בעברית, מהרישוי.","modelstats.yml":"סטטיסטיקה לכל דגם, פעם בחודש.","own-data.yml":"העתק יומי של קובץ היסטוריית הבעלות, לשימוש כשמאגר המשרד מחזיר ריק.","settlements.yml":"רשימת הסדרי הפשרה (תביעות ייצוגיות) שהאפליקציה קוראת מהאתר, פעם בשבוע.","zombie.yml":"פעם בחודש: רכבים שירדו מהכביש וחזרו, מהשוואת המאגר לחודש שעבר.","vanished.yml":"פעמיים בשבוע: רכבים שנעלמו מהמאגר הפעיל בלי לעבור ללא פעיל או לביטול, עם הפרטים האחרונים שלהם (מוצפן).",
 "seo-data.yml":"צילום יומי מ-Search Console: חיפושים, דפים ומצב האינדוקס, והתראה כשמספר הדפים בגוגל יורד.","seo-daily.yml":"פעם בשבוע, בבוקר יום שני: סיכום החיפוש בגוגל ואזכורים חדשים של luchit.app ברשת, לסבב השבועי של ה-SEO.","seo-check.yml":"בדיקות SEO לאתר על כל שינוי, ובשני גם בדיקה של האתר החי.","seo-publish.yml":"מפרסם שינויי SEO שהוכנו מראש, אחרי כיום, כשכל הבדיקות עוברות.",
 "magazine.yml":"כתבת נתונים שבועית (חמישי) וכתבה חודשית (ב-6 בחודש) במגזין.","pages-rebuild.yml":"ביד בלבד: בונה מחדש את עמודי הדגמים, המותגים והבדיקות מ-main, בודק ומעלה.","magazine-launch.yml":"מאתר השקות דגמים, בונה כתבת השקה מההודעה הרשמית ומהנתונים, ומפרסם רק אם כל הבדיקות עברו.","magazine-unpublish.yml":"ביד בלבד: מסיר כתבה מהמגזין ומשאיר בכתובת דף הסרה.","social-publish.yml":"מפרסם את ערכת התוכן השבועית לעמוד הפייסבוק ולאינסטגרם, לפי התור.","camp-data.yml":"צילום שבועי של מה שכל נושא קמפיין הביא, לערכת התוכן.","weekly-analytics.yml":"הדוח השבועי בטלגרם: 7 הימים האחרונים, חריגות והמגמה.","explore.yml":"פעם בשבוע: Claude משתמש באפליקציה ובאתר שבדרך לשחרור כמו אדם סקרן, מחוץ למסלולים הקבועים של השומרים, עם לוחיות לדוגמה בלבד ובלי ששום דבר יוצא מהמחשב, ורושם מה נראה שבור או מבלבל.",
 "web-deploy.yml":"בונה את האתר לפרסום (הקוד נדחס ומוגש מהר יותר).","workers-deploy.yml":"אחרי כל שינוי ב-main: מעלה את השרתים (הדשבורד, ההתראות והקישורים).","ship-tail.yml":"אחרי בניית גרסה: מעלה אותה ל-Alpha, מסנכרן את אנליטיקס ושולח הודעה אחת."};
const every=p=>!p?"אחרי כל שחרור":p<=15?"כל רבע שעה":p<=30?"כל חצי שעה":p<=60?"כל שעה":p<=13*60?"כמה פעמים ביום":p<=1500?"פעם ביום":p<=10600?"פעם בשבוע":"פעם בחודש";
// switched off in GitHub / failed / late (no run for its interval plus a quarter, at least an hour and a half) / skipped (its last run had nothing to do) / never ran / ok
const bst=o=>o.s==="off"?["warn","כבוי"]:o.c==="failure"||o.c==="timed_out"?["bad","נכשל"]:o.c==="unread"?["nodata","לא נקרא"]:o.c==="none"?["early","עוד לא רץ"]:o.c==="skipped"?["early","דילג, לא היה צורך"]:o.c==="cancelled"?["warn","בוטל"]:o.run?["ok","רץ עכשיו"]:o.p&&o.t&&Date.now()-Date.parse(o.t)>(o.p+Math.max(90,o.p*.25))*60e3?["warn","באיחור"]:["ok","תקין"];
const BO=d.metrics&&d.metrics.bots,BL=BO?BO.list.map(o=>({...o,st:bst(o),he:(BN[o.f]||[o.he||o.n,"אחר"])[0],gr:(BN[o.f]||[o.n,"אחר"])[1]})):null;

// 1. weekly car checks (north star)
let t1;{const L=ev?ge(E0,"car_lookup"):null,Lp=ev?ge(E1,"car_lookup"):null,G=end?nsGoal(end):null,tg=G?G[1]:null;let s;
// a previous week that began before SITE_FROM has no (or only some) site checks: the change is the app's alone
const BS=W&&W.bySource,mix=W&&W.W&&addD(W.W[0],-7)<SITE_FROM,La=BS&&BS[0].app?BS[0].app[1]:null,Lpa=BS&&BS[1].app?BS[1].app[1]:null,app1=mix&&La!=null&&Lpa!=null;
if(!ev)s="nodata";else if(cal)s="cal";else{s=band(L,G,false,true);if(s==="ok"&&(app1?Lpa>=30&&La<.8*Lpa:Lp>=30&&L<.8*Lp))s="warn"}
push("ns",s,1,tg?L/tg:1,"בדיקות רכב: "+n(L)+(tg?", היעד "+n(tg):""),s==="nodata"?"חסר נתון מגוגל אנליטיקס":"הבדיקות מתחת ליעד");
const l1=!ev?"גוגל אנליטיקס לא ענה":tg?n(L/tg*100)+"% מהיעד ("+n(tg)+", טווח "+n(G[0])+" עד "+n(G[2])+")":"שבוע הבסיס הוא "+rng([addD(CB.end,-6),CB.end])+", ולפיו ייקבע היעד";
const l2=!mix?delta(L,Lp):app1?"באפליקציה: "+delta(La,Lpa)+". את האתר עוד אי אפשר להשוות, הוא נספר מ-"+dm(SITE_FROM):"";
const site=wsum("site_lookup",end);
t1={s,title:"בדיקות רכב בשבוע",big:n(L),lines:[l1,l2],win:rng(W&&W.W),foot:"אפליקציה ואתר",L,Lp,tg,dl:ev?l2:"",
 gl:tg?n(L/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?L/tg:0,gn:!tg&&ev?"היעד השבועי ייקבע לפי שבוע הבסיס, "+rng([addD(CB.end,-6),CB.end]):"",
 sp:spark(ENDS.map(week),ENDS.map(wl),n),sub:site!=null&&ev?"באפליקציה <b>"+n(Math.max(0,week(end)-site))+"</b>"+(W.savers&&W.savers.car_lookup?" (מ-"+n(W.savers.car_lookup)+" מכשירים)":"")+", באתר <b>"+n(site)+"</b>":""}}

// 2. Google clicks, with pages Google knows under it
let t2;{const S=d.seo,c=S&&S.cur,a=c?Math.round(c.clicks):null,sd=S&&S.range?S.range[1]:null,GC=goal("google_clicks_week",sd),exp=GC?GC[1]:null;let s;
if(!c)s="nodata";else if(cal)s="cal";else if(exp<2)s="early";else s=band(a,GC,false,true);
push("clicks",s,2,exp?a/exp:1,"כניסות מגוגל: "+n(a)+(exp>=1?", היעד "+n(exp):""),s==="nodata"?"חסר נתון מ-Search Console":"הכניסות מגוגל מתחת ליעד");
// pages
const X=d.metrics&&d.metrics.index,today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),GP2=goal("pages_indexed",today),pexp=GP2[1];let ps;
// pages come into Google in batches, so a few pages short of the line (3, or 5% of it) is yellow, not red
if(!X||X.indexed==null||Date.now()-Date.parse(X.at)>48*3600e3)ps="nodata";else{ps=band(X.indexed,GP2,false,false);if(ps==="bad"&&X.indexed>=pexp-Math.max(3,pexp*.05))ps="warn"}
push("pages",ps,3,X&&pexp?X.indexed/pexp:1,"דפים שמופיעים בגוגל: "+(X?n(X.indexed):"-")+", היעד "+n(pexp),ps==="nodata"?"חסר נתון על הדפים בגוגל":"פחות דפים בגוגל מהיעד");
const imps=c?Math.round(c.imps):null,ip=S&&S.prev?Math.round(S.prev.imps):null,ap2=S&&S.prev?Math.round(S.prev.clicks):null;
// Google clicks a week, from the 28 days Search Console gives (up to 4 weeks, oldest first)
const gd=S&&S.days?S.days:[],gw=[];if(sd)for(let i=3;i>=0;i--){const e=addD(sd,-7*i);let v=0,any=false;gd.forEach(r=>{if(r[0]<=e&&r[0]>addD(e,-7)){v+=r[1];any=true}});if(any)gw.push([e,v])}
t2={s,dl:c?delta(a,ap2):"",gl:exp>=1?n(a/exp*100)+"% מהיעד השבועי ("+n(exp)+")":"",gp:exp>=1?a/exp:0,gn:c&&exp<1?gtxtN("google_clicks_week",GC,sd):"",
 sp:spark(gw.map(x=>x[1]),gw.map(x=>wl(x[0])),n),sub:'דפים שמופיעים בגוגל: <b>'+(X?n(X.indexed):"-")+"</b>"+(X?" מתוך "+n(X.total||X.inspected):"")+" "+mini(ps),title:"כניסות מגוגל בשבוע",big:n(a),lines:[c?gtxtN("google_clicks_week",GC,sd):"Search Console לא ענה","הופענו בתוצאות החיפוש "+n(imps)+" פעמים"+(ip!=null?" (שבוע קודם "+n(ip)+")":""),
 'דפים שמופיעים בגוגל: <b>'+(X?n(X.indexed):"-")+"</b>"+(X?" מתוך "+n(X.total||X.inspected)+" באתר":"")+" "+mini(ps)],win:S&&S.range?rng(S.range):"",foot:"גוגל מוסר באיחור של 3 ימים"}}

// 3. arrived from a share
let t3;{const GS=goal("share_per_100",end||new Date().toISOString().slice(0,10)),Lw=ge(E0,"car_lookup"),Sw=ge(E0,"share"),Lm=ge(E2,"car_lookup"),Sm=ge(E2,"share"),sh=W&&W.shared;let rate=null,win="",s;
if(!ev)s="nodata";else{if(Lw>=100){rate=Sw/Lw*100;win=rng(W.W)}else if(Lm>=100){rate=Sm/Lm*100;win=rng(W.M)+" (28 ימים, עד שיש 100 בדיקות בשבוע)"}
 if(rate==null)s="early";else if(cal)s="cal";else s=band(rate,GS,false,false)}
push("share",s,4,rate!=null?rate/GS[1]:1,"שיתופים: "+n1(rate)+" לכל 100 בדיקות, היעד "+n1(GS[1]),s==="nodata"?"חסר נתון על שיתופים":"מעט שיתופים");
const arr=sh?sh[0].web+sh[0].app:null,arrp=sh?sh[1].web+sh[1].app:null;
// last week's rate (when it had 100 checks) and the weekly rate over the weeks with at least 30 checks
const Lp1=ge(E1,"car_lookup"),rp=Lp1>=100?ge(E1,"share")/Lp1*100:null,rw=ENDS.map(e=>{const l=wsum("car_lookup",e),x=wsum("share",e);return l>=30&&x!=null?x/l*100:null});
const dR=rate!=null&&rp!=null?(rate>rp+.05?'<span class="up">▲ '+n1(rate-rp)+"</span> יותר מהשבוע הקודם ("+n1(rp)+")":rate<rp-.05?'<span class="down">▼ '+n1(rp-rate)+"</span> פחות מהשבוע הקודם ("+n1(rp)+")":'<span class="flat">כמו בשבוע הקודם</span>'):"";
t3={s,rate,dl:dR,gl:rate!=null&&!cal?n(rate/GS[1]*100)+"% מהיעד ("+n1(GS[1])+")":"",gp:rate!=null?rate/GS[1]:0,gn:rate==null&&ev?"עוד מעט מדי בדיקות כדי לחשב: "+n(Sw)+" שיתופים מתוך "+n(Lw)+" בדיקות":rate!=null&&cal?"היעד "+n1(GS[1])+" לכל 100 בדיקות":"",
 sp:spark(rw,ENDS.map(wl),n1),sub:sh?"נכנסו מקישור ששותף: <b>"+n(arr)+"</b>"+(arrp!=null?" (שבוע קודם "+n(arrp)+")":""):"",title:"שיתופים לכל 100 בדיקות",big:!ev?"-":rate!=null?(rate>=10?n(rate):n1(rate)):n(Sw),unit:!ev||rate!=null?"":"שיתופים",lines:[!ev?"גוגל אנליטיקס לא ענה":rate!=null?gtxt(GS):"עוד מעט מדי בדיקות כדי לחשב: "+n(Sw)+" שיתופים מתוך "+n(Lw)+" בדיקות","נכנסו מקישור ששותף: <b>"+n(arr)+"</b>"+(arrp!=null?" (שבוע קודם "+n(arrp)+")":""),sh&&sh[0].inst?"התקינו את האפליקציה מקישור ששותף: <b>"+n(sh[0].inst)+"</b>":""],win:win||rng(W&&W.W),foot:"אפליקציה ואתר"}}

// Google Play: the public store page says whether anyone can install; Play Console, when connected, says where the production release stands
const RL=d.release&&d.release.ok?d.release:null,top=RL&&RL.list&&RL.list[0]||null;
// Google Play statistics reports, when connected: exact installs from the store, a few days late
const PS=d.stats&&d.stats.ok&&d.stats.cur?d.stats:null;
const RU={draft:"עדכון בטיוטה",not_sent_for_review:"עדכון שעוד לא נשלח לבדיקה",in_review:"עדכון בבדיקה",approved_not_published:"עדכון שאושר ומחכה שתפרסם",not_approved:"עדכון שנדחה בבדיקה"};
const GP=d.play==="live"?{s:top&&top.state==="not_approved"?"bad":"ok",txt:"באוויר בחנות"+(top&&RU[top.state]?" · "+RU[top.state]:"")}:top?{s:(RS[top.state]||[0,"wait"])[1],txt:(RS[top.state]||[top.state?"מצב "+esc(top.state):"מצב לא ידוע"])[0]}:RL?{s:"wait",txt:"עוד אין גרסה בחנות"}:d.play==="review"?{s:"wait",txt:"עדיין לא פתוח לכולם"}:{s:"wait",txt:"לא הצלחתי לבדוק את דף החנות"};
// installed now: Google Play's count of devices in Israel that have the app, on the last day its reports reached, plus first opens minus
// removals in Analytics since that day (today and yesterday at least what the realtime tally saw, as the day's report lags hours behind);
// without Play reports, Analytics alone since 1.10
let inst=null,instHow="",instMin=false,instToday=null,instTodayMin=false;{const LF=d.daily&&d.daily.life,td0=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),rf=(d.events||[]).find(e=>e[0]==="first_open"),rtf=d.rtToday?d.rtToday.first_open:rf?rf[1]:0,pa=PS&&PS.active!=null?PS.activeDay:"";
if(LF){const yd0=new Date(Date.parse(td0+"T12:00:00Z")-864e5).toISOString().slice(0,10),rty=d.rtYday?d.rtYday.first_open||0:0;let fo=LF[td0]?0:rtf,rm=0;instMin=rtf>(LF[td0]?LF[td0][0]:0);if(yd0>pa&&!LF[yd0])fo+=rty;for(const [k,v] of Object.entries(LF))if(k>pa){fo+=k===td0?Math.max(v[0],rtf):k===yd0?Math.max(v[0],rty):v[0];rm+=v[1]}
 inst=(pa?PS.active:0)+fo-rm;instHow=(pa?n(PS.active)+" מכשירים לפי Google Play ב-"+dm(pa)+", ועוד ":"")+n(fo)+" התקנות חדשות פחות "+n(rm)+" הסרות "+(pa?"מאז":"מ-1.10")+", לפי גוגל אנליטיקס"+(instMin?". ההתקנות של היום נספרות בינתיים בזמן אמת, כל 10 דקות, עד שגוגל אנליטיקס יעבד את היום":"")}
else if(pa){inst=PS.active;instHow="לפי Google Play ב-"+dm(pa)}
// today, so far: Analytics' report of today, or more when realtime saw more (realtime counts only while this screen is open: a minimum)
{const tdv=LF&&LF[td0]?LF[td0][0]:null;instToday=tdv==null?rtf:Math.max(tdv,rtf);instTodayMin=tdv==null||rtf>tdv}}
// 4. new app installs a week: first opens in Israel, the same week as the other tiles; under them what is installed now and the store status
let t4;{const A=W&&W.app,a=A?A[0].newUsers:null,ap=A?A[1].newUsers:null,live=d.play==="live",GI=RI==null?null:goal("installs_week",end,RI),tg=live&&!cal&&GI?GI[1]:null;let s;
if(a==null)s="nodata";else if(!live)s="early";else if(cal)s="cal";else s=band(a,GI,false,true);
push("installs",s,5,tg?a/tg:1,"התקנות חדשות: "+n(a)+(tg?", היעד "+n(tg):""),s==="nodata"?"חסר נתון על התקנות":"מעט התקנות");
push("store",GP.s,0,0,"Google Play: הגרסה החדשה נדחתה בבדיקה של גוגל. הסיבה במייל ובקונסול","גרסה חדשה נדחתה בבדיקה של גוגל","נדחתה");
t4={s,dl:delta(a,ap),gl:tg?n(a/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?a/tg:0,gn:!live?"עד שהאפליקציה בחנות, מתקינים רק בודקים":GP.s!=="ok"||GP.txt.indexOf("·")>=0?"Google Play: "+GP.txt:"",
 sp:spark(ENDS.map(e=>wsum("first_open",e)),ENDS.map(wl),n),
 sub:[inst!=null?"מותקנת עכשיו: <b>"+(instMin?"לפחות ":"בערך ")+n(inst)+'</b> מכשירים (<a href="#dr-use" data-open="dr-use">איך מחושב</a>)':"",instToday!=null?"היום עד עכשיו: <b>"+(instTodayMin&&instToday>0?"לפחות ":"")+n(instToday)+"</b>":""].filter(Boolean).join("<br>"),title:"התקנות חדשות בשבוע",big:n(a),lines:[delta(a,ap),instToday!=null?"היום עד עכשיו: <b>"+(instTodayMin&&instToday>0?"לפחות ":"")+n(instToday)+"</b> התקנות חדשות (לא נכללות בשבוע)":"",inst!=null?"מותקנת עכשיו בסך הכול: <b>"+(instMin?"לפחות ":"בערך ")+n(inst)+'</b> מכשירים בישראל (הערכה, <a href="#dr-use" data-open="dr-use">איך מחושב</a>)':"",GP.s!=="ok"||GP.txt.indexOf("·")>=0?"Google Play: "+GP.txt+(!live&&!top&&d.play==="review"?" (הבקשה הוגשה "+dm(SUBMITTED)+")":""):"",tg?n(a/tg*100)+"% מהיעד ("+n(tg)+", טווח "+n(GI[0])+" עד "+n(GI[2])+")":live?"":"עד שהאפליקציה בחנות, מתקינים רק בודקים"],win:rng(W&&W.W),foot:"פתיחה ראשונה של האפליקציה בישראל"}}

// health: failures caused by us or the ministry, out of all attempts (a mistyped plate is not a failure)
let H;{const fk=W&&W.fails?W.fails[0]:null,tech=fk?(fk.source_down||0)+(fk.offline||0)+(fk.net_err||0)+(fk.js_err||0):null,att2=ev?ge(E0,"car_lookup")+ge(E0,"lookup_failed"):null;let s,r=null;
const GF=goal("failures_pct",end||new Date().toISOString().slice(0,10));
if(!fk||!ev)s="nodata";else if(att2<50)s="early";else{r=tech/att2*100;s=band(r,GF,true);if(s==="bad"&&tech<5)s="warn"}
push("health",s,0,r!=null?GF[1]/Math.max(r,.01):1,"בדיקות שנכשלו: "+n1(r)+"%, היעד עד "+n1(GF[1])+"%","",s==="bad"?"יותר מדי כשלים":s==="warn"?"מעט יותר כשלים":"");
H={s,r,tech,att:att2}}

// slow checks: the share of the week's car checks that took more than 5 seconds (Dudu, 23.10), by the duration bucket every version sends
// alike; it needs attention above 10%, and is judged from 50 checks with a known bucket
let SL5;{const DU=W&&W.dur,sl=o=>{const k=(o.lt2||0)+(o["2to5"]||0)+(o["5to10"]||0)+(o.gt10||0);return k?{k,p:((o["5to10"]||0)+(o.gt10||0))/k*100,p10:(o.gt10||0)/k*100}:null};
SL5=DU?{c:sl(DU[0]),p:sl(DU[1])}:null;
if(SL5&&SL5.c&&SL5.c.k>=50&&SL5.c.p>10)push("slow","warn",6,10/SL5.c.p,"בדיקות איטיות: "+n1(SL5.c.p)+"% מהבדיקות לקחו יותר מ-5 שניות","","מעל 10%")}

// bots: a failed or late bot is listed (I handle failures; this shows they exist), without changing the verdict
if(BL){const bad=BL.filter(o=>o.st[0]==="bad"||o.st[0]==="warn");if(bad.length)push("bots","warn",7,.5,"בוטים: "+bad.slice(0,3).map(o=>o.he+" ("+o.st[1]+")").join(", ")+(bad.length>3?" ועוד "+n(bad.length-3):""),"",bad.some(o=>o.st[0]==="bad")?"בוט נכשל":bad.some(o=>o.s==="off")?"בוט כבוי":"בוט באיחור")}

// verdict
att.sort((x,y)=>RANK[x.s]-RANK[y.s]||x.ratio-y.ratio||x.prio-y.prio);
const judged=["health","pages","store"].concat(cal?[]:["ns","clicks","share","installs"]).map(k=>M[k]);
const vs=judged.includes("bad")?"bad":judged.includes("nodata")?"nodata":judged.includes("warn")?"warn":judged.includes("ok")?"ok":cal?"cal":"early";
const head=t1.L==null?"אין עדיין נתון על בדיקות רכב השבוע.":t1.tg?"השבוע: "+n(t1.L)+" בדיקות רכב, "+n(t1.L/t1.tg*100)+"% מהיעד.":"השבוע: "+n(t1.L)+" בדיקות רכב"+(t1.Lp!=null?", "+(t1.L>t1.Lp?n(t1.L-t1.Lp)+" יותר מהשבוע הקודם":t1.L<t1.Lp?n(t1.Lp-t1.L)+" פחות מהשבוע הקודם":"כמו בשבוע הקודם"):"")+".";
const first=att.find(x=>x.short);const mid=first?first.short+".":H.s==="ok"?"אין מה לטפל בו.":"";
const tail=H.s==="ok"?"השירות תקין.":H.s==="warn"?n1(H.r)+"% מהבדיקות נכשלו, מעט מעל הרגיל.":H.s==="bad"?n1(H.r)+"% מהבדיקות נכשלו.":H.s==="early"?"מעט מדי בדיקות כדי לשפוט את תקינות השירות.":"אין נתון על תקינות השירות.";
$("vd").className="card verdict s-"+vs;$("vh").innerHTML=chip(vs,att[0]&&att[0].s===vs?att[0].w:"")+'<span class="lbl">השורה התחתונה</span>';$("vs").textContent=[head,mid,tail].filter(Boolean).join(" ");
{const Ed=d.daily&&d.daily.events,T=Ed&&Ed.today||{},rt=d.events||[],g=k=>(rt.find(e=>e[0]===k)||[0,0])[1],tc=T.car_lookup?T.car_lookup[0]:null,rc=d.rtToday&&d.rtToday.car_lookup!=null?d.rtToday.car_lookup:g("car_lookup"),ck=Ed?Math.max(tc||0,rc):d.rtToday?rc:null;
onl(d.online,d.stale,d.at);
$("vt").innerHTML=ck==null&&instToday==null&&d.visitsToday==null?"":"<span>היום עד עכשיו:</span>"+(ck!=null?"<span><b>"+n(ck)+"</b> בדיקות רכב</span>":"")+(instToday!=null?"<span><b>"+n(instToday)+"</b> התקנות חדשות</span>":"")+(d.visitsToday!=null?"<span><b>"+n(d.visitsToday)+"</b> ביקורים באתר</span>":"")+'<a href="#dr-now" data-open="dr-now">לפירוט</a>'}
$("vn").textContent=cal?"שבוע הבסיס הוא "+rng([addD(CB.end,-6),CB.end])+": לפיו ייקבעו היעדים לבדיקות רכב ולהתקנות, ומ-"+dm(COLS)+" בצהריים כל מספר יקבל צבע מול היעד שלו. עד אז יש צבע רק לתקינות השירות, לדפים בגוגל ולחנות. בדיקות מהאתר נספרות מ-15.10.":"";

// attention list
const alerts=(d.flashes||[]).filter(f=>f.l==="alert"&&!f.q&&Date.now()-Date.parse(f.t)<864e5).length;
$("att").innerHTML=(att.length?att.slice(0,4).map(x=>"<li>"+chip(x.s,x.w||(x.s==="warn"?"מעט מתחת ליעד":""))+"<span>"+esc(x.text)+(DR[x.key]?' <a href="#'+DR[x.key]+'" data-open="'+DR[x.key]+'">לפירוט</a>':"")+"</span></li>").join(""):'<li class="none">אין כרגע דבר שדורש תשומת לב.</li>')+(alerts?'<li><span class="chip s-warn"><i aria-hidden="true">!</i>מבזקים</span><span>'+(alerts===1?"התראה אחת על תקלה":n(alerts)+" התראות על תקלות")+' ב-24 השעות האחרונות. <a href="#dr-fl" data-open="dr-fl">לפירוט</a></span></li>':"");

// tiles
// one panel, four numbers: status, the number, the change from last week, the way to the goal, the last weeks, one fact under it
const tile=t=>'<article class="kpi s-'+t.s+'"><div class="kh"><h3>'+t.title+(t.win?'<small class="win">'+t.win+"</small>":"")+"</h3>"+chip(t.s)+'</div><div class="big">'+t.big+(t.unit?"<small>"+t.unit+"</small>":"")+'</div><p class="dl">'+(t.dl||"")+"</p>"
 +(t.gl?'<div class="gb" role="img" aria-label="'+esc(t.gl)+'"><i style="width:'+Math.max(2,Math.min(100,t.gp*100))+'%"></i></div><p class="m">'+t.gl+"</p>":t.gn?'<p class="m">'+t.gn+"</p>":"")
 +(t.sp||"")+(t.sub?'<p class="m">'+t.sub+"</p>":"")+(t.help?'<p class="help">'+t.help+"</p>":"")+'<p class="foot">'+t.foot+(t.dd?' · <a href="#'+t.dd+'" data-open="'+t.dd+'">לפירוט</a>':"")+'</p><span class="more">לפרטים</span></article>';
t1.dd="dr-src";t2.dd="dr-seo";t3.dd="dr-q";t4.dd="dr-use";t1.help=HT.t1;t2.help=HT.t2;t3.help=HT.t3;t4.help=HT.t4;
$("tiles").innerHTML=[t1,t2,t3,t4].map(tile).join("");

// milestones
{const A=W&&W.app,mau=A?A[2].activeUsers:null,mo=W&&W.money,pt=hm(d.playAt),td=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),GA=goal("app_active_28d",td),GN=goal("subscribers_total",td);
const revSt=R=>R&&R.ils>0?"קו פעיל: "+n(R.ils)+" ₪ בחודש"+(R.y?" מתוך כ-"+n(R.y)+" ₪ (הערכה)":""):"עדיין אין קו הכנסה פעיל"; const revSub=R=>"קודי עסק שנשלחו "+(R&&R.keys!=null?n(R.keys):"—")+" · סוחרים פעילים השבוע "+(R&&R.active!=null?n(R.active):"—")+" · משלמים "+n(R?R.paying:0); const revHelp=R=>"החלטה (c) מ-20.11: קו הכנסה אחד פעיל ו"+(R&&R.y?"כ-"+n(R.y)+" ₪ בחודש":"הסכום החודשי שנקבע")+" עד 31.3. נספרים תשלומי סוחרים ועמלות שותפים, לא פרסום."; $("ms").innerHTML='<li><span class="k">Google Play</span><span class="v">'+GP.txt+(GP.s==="ok"&&GP.txt.indexOf("·")<0?" ✓":"")+'</span><span class="k">'+[top?"הגרסה האחרונה: "+esc(top.name||"")+" ("+(RS[top.state]||["מצב לא ידוע"])[0]+", לפי Play Console"+(RL.at?", נבדק ב-"+hm(RL.at):"")+").":RL&&d.play!=="live"?"אחרי אישור הבקשה צריך ליצור גרסה לחנות, ואז יופיע כאן אם היא בבדיקה, אושרה או נדחתה.":"",d.play!=="live"&&!(top||RL)?"הבקשה הוגשה ב-"+dm(SUBMITTED)+". אישור Google מגיע במייל ובקונסול; כאן הסטטוס מתחלף כשהאפליקציה מופיעה בחנות לכולם.":"",!top&&(d.play==="live"||!RL)?(pt?"דף החנות הציבורי נבדק ב-"+pt+".":"דף החנות הציבורי נבדק כל שעה."):""].filter(Boolean).join(" ")+"</span></li>"
+(()=>{const R=d.rev;return '<li><span class="k">קו הכנסה ראשון עד 31.3</span><span class="v">'+esc(revSt(R))+'</span><span class="k">'+esc(revSub(R))+'. '+esc(revHelp(R))+'</span></li>'})()
+'<li><span class="k">פניות עסקיות ונרשמים למגזין (מ-1.10)</span><span class="v">'+(mo?n(mo.leads)+" פניות עסקיות · "+n(mo.subscribers)+" נרשמים למגזין":"אין נתון")+'</span><span class="k">'+(mo&&!cal?mini(band(mo.subscribers,GN,false,true))+" ":"")+"היעד להיום: "+n(GN[1])+" נרשמים (טווח "+n(GN[0])+" עד "+n(GN[2])+"). לפניות עסקיות אין יעד עד שמתחילים למכור."+'</span></li>'}

// trend: weekly car checks, up to 8 weeks, oldest on the left so the latest week sits next to the right edge, each split into the app
// (below) and the site (above); weeks before the first counted check are left out (they would read as a drop to zero)
{const box=$("tr");if(!ENDS.length){box.innerHTML='<p class="note">אין עדיין נתון היסטורי מגוגל אנליטיקס.</p>';$("trn").textContent="";$("trs").textContent=""}else{
const k=ENDS.length,tot=ENDS.map(week),st=ENDS.map(e=>Math.min(wsum("site_lookup",e)||0,week(e))),tgs=ENDS.map(nsTarget),mx=Math.max(1,...tot,...tgs.filter(Boolean))*1.16;
const nar=box.clientWidth&&box.clientWidth<520,VW=nar?360:640,X0=nar?4:12,SW=(VW-2*X0)/k,BW=Math.min(58,SW*.62),H=172,Y=v=>H-v/mx*(H-30);let g='<line class="t-base" x1="'+X0+'" x2="'+(VW-X0)+'" y1="'+H+'" y2="'+H+'"/>';
ENDS.forEach((e,i)=>{const x=X0+i*SW,cx=x+SW/2,v=tot[i],sv=st[i],av=v-sv,ya=Y(av),yt=Y(v),lb=wl(e);
 if(av)g+='<rect class="t-app" x="'+(cx-BW/2)+'" y="'+ya+'" width="'+BW+'" height="'+(H-ya)+'" rx="3"><title>'+lb+": באפליקציה "+n(av)+"</title></rect>";
 if(sv&&ya-yt>2)g+='<rect class="t-site" x="'+(cx-BW/2)+'" y="'+yt+'" width="'+BW+'" height="'+(ya-yt-2)+'" rx="3"><title>'+lb+": באתר "+n(sv)+"</title></rect>";
 g+='<text class="t-val" x="'+cx+'" y="'+(yt-6)+'" text-anchor="middle">'+n(v)+'</text><text class="t-lbl" x="'+cx+'" y="'+(H+18)+'" text-anchor="middle">'+(nar?"":"עד ")+dm(e)+"</text>";
 if(tgs[i])g+='<line class="t-goal" x1="'+(cx-BW/2-6)+'" x2="'+(cx+BW/2+6)+'" y1="'+Y(tgs[i])+'" y2="'+Y(tgs[i])+'"><title>היעד לשבוע: '+n(tgs[i])+"</title></line>";
 // the label stands on the later side of the line (the weeks it speaks of), unless it would run off the chart
 if(addD(e,-6)<="2026-10-15"&&e>="2026-10-15")g+='<line class="t-mark" x1="'+(x+2)+'" x2="'+(x+2)+'" y1="16" y2="'+H+'"/><text class="t-lbl" x="'+(x+112<VW-4?x+6:x-2)+'" y="12" text-anchor="'+(x+112<VW-4?"start":"end")+'">מכאן נספר גם האתר</text>'});
box.innerHTML='<svg viewBox="0 0 '+VW+' 196" direction="ltr" style="direction:ltr" role="img" aria-label="בדיקות רכב בשבוע: '+tot.map(n).join(", ")+'">'+g+"</svg>";
const L0=tot[k-1],S0=st[k-1],P0=k>1?tot[k-2]:null;
$("trs").innerHTML="השבוע שהסתיים אתמול: <b>"+n(L0)+"</b> בדיקות, "+n(L0-S0)+" באפליקציה ו-"+n(S0)+" באתר"+(P0!=null?(L0>P0?", <b>"+n(Math.round((L0-P0)/Math.max(1,P0)*100))+"%</b> יותר מהשבוע שלפניו":L0<P0?", <b>"+n(Math.round((P0-L0)/Math.max(1,P0)*100))+"%</b> פחות מהשבוע שלפניו":""):"")+".";
$("trn").textContent=cal?"היעד השבועי יופיע מהשבוע שאחרי שבוע הבסיס ("+rng([addD(CB.end,-6),CB.end])+").":"הקו המקווקו הוא היעד של כל שבוע."}}

// where the week's site checks came from: a ring by source, in a fixed order and colour per source, with a table of the numbers
{const box=$("dn"),B=W&&W.bySource;
const G=[["social","רשתות וקישורים שלנו",["facebook","instagram","tiktok","youtube","whatsapp","linkedin","newsletter","press","dealer","qr"]],["search","חיפוש בגוגל ובמנועים אחרים",["google","search"]],["direct","ישיר, בלי מקור מזוהה",["direct"]],["share","דוחות רכב ששותפו",["share"]],["site","מדפים אחרים באתר",["site"]],["other","אתרים ואפליקציות אחרים",["other"]]];
if(!B){box.innerHTML='<p class="note">גוגל אנליטיקס לא ענה על המקורות.</p>';$("dns").textContent=""}else{
const c=B[0],val=ks=>ks.reduce((a,k)=>a+((c[k]||[0,0])[1]),0),rows=G.map(x=>[x[0],x[1],val(x[2])]),tot=rows.reduce((a,r)=>a+r[2],0),unk=(c.unknown||[0,0])[1];
if(!tot){box.innerHTML='<p class="note">עוד אין השבוע בדיקות באתר עם מקור ידוע.</p>';$("dns").textContent=""}else{
const C=2*Math.PI*56;let off=0,arcs="";
rows.forEach(r=>{if(!r[2])return;const len=r[2]/tot*C,gap=rows.filter(x=>x[2]).length>1?2:0;arcs+='<circle class="d-'+r[0]+'" r="56" cx="80" cy="80" fill="none" stroke-width="24" stroke-dasharray="'+Math.max(.5,len-gap)+" "+(C-Math.max(.5,len-gap))+'" stroke-dashoffset="'+(-off)+'" transform="rotate(-90 80 80)"><title>'+r[1]+": "+n(r[2])+"</title></circle>";off+=len});
const top=rows.slice().sort((a,b)=>b[2]-a[2])[0];
$("dns").innerHTML="הכי הרבה: <b>"+top[1]+"</b>, "+n(top[2]/tot*100)+"% מהבדיקות באתר ("+rng(W.W)+").";
box.innerHTML='<div class="dn"><svg viewBox="0 0 160 160" role="img" aria-label="'+rows.filter(r=>r[2]).map(r=>r[1]+" "+n(r[2])).join(", ")+'">'+arcs+'<text x="80" y="82" text-anchor="middle" class="d-big">'+n(tot)+'</text><text x="80" y="102" text-anchor="middle" class="d-lbl">בדיקות באתר</text></svg>'
+'<table class="t tg"><tbody>'+rows.map(r=>'<tr><td class="w"><span class="sw sw-'+r[0]+'"></span>'+r[1]+'</td><td class="n">'+n(r[2])+'</td><td class="n">'+(r[2]?n(r[2]/tot*100)+"%":"-")+"</td></tr>").join("")+"</tbody></table></div>"
+(unk?'<p class="note">עוד '+n(unk)+" בדיקות באתר בלי מקור: לפני 20.10, כשהמקור עוד לא נמדד.</p>":"")+'<p class="note">רשתות וקישורים שלנו: פייסבוק, אינסטגרם, טיקטוק, יוטיוב, וואטסאפ וקישורי go/. הפירוט לפי רשת וקישור במגירה <a href="#dr-src" data-open="dr-src">מקורות</a>.</p>'}}}

// this week against last week, per action: two bars on each action's own scale, and the change in percent
{const box=$("cm");if(!ev){box.innerHTML='<p class="note">גוגל אנליטיקס לא ענה.</p>';$("cms").textContent=""}else{const A=W.app,part=W.W&&addD(W.W[0],-7)<SITE_FROM;
const R=[["כניסות לאתר",ge(E0,"web_visit"),ge(E1,"web_visit"),part],["בדיקות רכב",ge(E0,"car_lookup"),ge(E1,"car_lookup"),part],["שמירת רכב",ge(E0,"car_save"),ge(E1,"car_save")],["שיתופים",ge(E0,"share"),ge(E1,"share"),part],["התקנות חדשות",A?A[0].newUsers:null,A?A[1].newUsers:null]];
const pc=(a,b)=>a==null||b==null?"-":!b?(a?"חדש":"-"):a===b?'<span class="flat">0%</span>':a>b?'<span class="up">▲ '+n((a-b)/b*100)+"%</span>":'<span class="down">▼ '+n((b-a)/b*100)+"%</span>";
$("cms").textContent=rng(W.W)+" מול "+rng(W.P)+".";
box.innerHTML=R.map(r=>{const mx=Math.max(1,r[1]||0,r[2]||0);return '<div class="cmr"><span>'+r[0]+'</span><div class="bb"><i class="c" style="width:'+((r[1]||0)/mx*100)+'%" title="השבוע: '+n(r[1])+'"></i><i class="p" style="width:'+((r[2]||0)/mx*100)+'%" title="שבוע קודם: '+n(r[2])+'"></i></div><span class="pc">'+pc(r[1],r[2])+'</span><span class="nn">'+n(r[1])+" מול "+n(r[2])+(r[3]?" (בשבוע הקודם האתר נספר רק מ-"+dm(SITE_FROM)+")":"")+"</span></div>"}).join("")}}

// day by day, the last 28 days: car checks, new installs, site visits (the site is counted from SITE_FROM)
{const box=$("dl");if(!SR||!end){box.innerHTML='<p class="note">אין עדיין נתון יומי מגוגל אנליטיקס.</p>'}else{const D=[];for(let i=27;i>=0;i--)D.push(addD(end,-i));
const M3=[["car_lookup","בדיקות רכב"],["first_open","התקנות חדשות"],["web_visit","כניסות לאתר",SITE_FROM]];
box.innerHTML=M3.map(m=>{const o=SR[m[0]]||{},v=D.map(x=>m[2]&&x<m[2]?null:o[x]||0),vv=v.filter(x=>x!=null),mx=Math.max(1,...vv),sum=vv.reduce((a,b)=>a+b,0),avg=vv.length?sum/vv.length:0;
 const bars=v.map((x,i)=>{if(!x)return "";const h=Math.max(2,x/mx*44);return '<rect x="'+(i*10+1)+'" y="'+(48-h)+'" width="8" height="'+h+'" rx="1.5"><title>'+dm(D[i])+": "+n(x)+"</title></rect>"}).join("");
 return '<div class="dm"><div class="dmh"><b>'+m[1]+"</b><span>"+n1(avg)+" ביום בממוצע, הכי הרבה "+n(mx)+'</span></div><svg class="spark" viewBox="0 0 280 50" direction="ltr" style="direction:ltr" role="img" aria-label="'+m[1]+' לפי יום">'+bars+'</svg><div class="axis"><span>'+dm(D[0])+"</span><span>"+dm(D[27])+"</span></div></div>"}).join("")}}

// the weekly funnel. On the site: visits, car checks, clicks on the install button (events, by platform from the day-by-day events when GA4
// gave them). In the app, devices: opened it this week, checked a car, saved one (the same device counts as the savers line). Each step
// against the one before it, this week with the week before under it in grey
{const box=$("fn"),E28=W&&W.e28,or=(a,b)=>a==null?b:a,pw=(k,i)=>{const o=E28&&E28[k];return o?o.w.slice(i?14:21,i?21:28).reduce((x,y)=>x+y,0):null};
if(!ev){box.innerHTML='<p class="note">גוגל אנליטיקס לא ענה.</p>';$("fns").textContent=""}else{const site=wsum("site_lookup",end),siteP=wsum("site_lookup",addD(end,-7)),A=W.app,SV=W.savers||{},SP=W.saversP||{};
const S=[["כניסות לאתר",or(pw("web_visit",0),ge(E0,"web_visit")),or(pw("web_visit",1),ge(E1,"web_visit"))],["בדיקות רכב באתר",or(pw("car_lookup",0),site),or(pw("car_lookup",1),siteP)],["לחיצות «להתקנה»",or(pw("web_install_click",0),ge(E0,"web_install_click")),or(pw("web_install_click",1),ge(E1,"web_install_click"))]];
const AP=[["פתחו את האפליקציה",A?A[0].totalUsers||null:null,A?A[1].totalUsers||null:null],["בדקו רכב",SV.car_lookup||null,SP.car_lookup||null],["שמרו רכב",SV.car_save||0,SP.car_save||0]];
const pc=(a,b)=>a==null||!b?"-":a>b?"פי "+n1(a/b):Math.round(a/b*100)+"%";
// every bar is scaled on the largest number of its block (26.10: a step larger than the first, more checks than visits, ran over its number)
const fun=(t,R)=>{const mx=Math.max(1,...R.map(r=>Math.max(r[1]||0,r[2]||0)));return '<div class="fn"><h4>'+t+"</h4>"+R.map((r,i)=>(i?'<div class="fs"><i>↓</i> '+pc(r[1],R[i-1][1])+" מהשלב הקודם"+(r[1]>R[i-1][1]&&R[i-1][1]?" (אפשר לבדוק כמה רכבים בכניסה אחת)":"")+(R[i-1][2]&&r[2]!=null?' <span class="flat">(שבוע קודם '+pc(r[2],R[i-1][2])+")</span>":"")+"</div>":"")+'<div class="fr"><span>'+r[0]+'</span><div class="fb"><i class="c" style="width:'+(r[1]?Math.max(1,r[1]/mx*100):0)+'%" title="השבוע: '+n(r[1])+'"></i><i class="p" style="width:'+(r[2]?Math.max(1,r[2]/mx*100):0)+'%" title="שבוע קודם: '+n(r[2])+'"></i></div><span class="pc">'+n(r[1])+'</span><span class="nn">'+(r[2]===0&&!i&&r[1]>0?"שבוע קודם: עוד לא נמדד":"שבוע קודם "+n(r[2]))+"</span></div>").join("")+"</div>"};
box.innerHTML=fun("באתר ("+rng(W.W)+")",S)+fun("באפליקציה, מכשירים ("+rng(W.W)+")",AP);
$("fns").innerHTML="באתר: "+(S[0][1]&&S[1][1]>S[0][1]?"<b>"+n1(S[1][1]/S[0][1])+"</b> בדיקות רכב לכל כניסה (יש מי שבודק כמה רכבים)":"<b>"+pc(S[1][1],S[0][1])+"</b> מהנכנסים בדקו רכב")+", ו-<b>"+pc(S[2][1],S[1][1])+"</b> מהבדיקות הביאו ללחיצה על «להתקנה». באפליקציה: <b>"+pc(AP[1][1],AP[0][1])+"</b> מהמכשירים שנפתחו בדקו רכב, ו-<b>"+pc(AP[2][1],AP[1][1])+"</b> מהבודקים שמרו. "+'<a href="#dr-use" data-open="dr-use">לפירוט</a>'}}

// health: the service, speed, crashes and the bots, side by side
{const box=$("hl"),cr=ev?ge(E0,"app_exception"):null,crp=ev?ge(E1,"app_exception"):null,sl=SL5&&SL5.c,slS=!sl?"nodata":sl.k<50?"early":sl.p>10?"warn":"ok";
const cell=(t,s,w,big,sub,win,dd,help)=>'<div class="hc s-'+s+'"><h3><span>'+t+(win?'<small class="win">'+win+"</small>":"")+"</span>"+(s?chip(s,w):"")+'</h3><div class="big">'+big+"</div><p>"+sub+(dd?' <a href="#'+dd+'" data-open="'+dd+'">לפירוט</a>':"")+"</p>"+(help?'<p class="help">'+help+"</p>":"")+'<span class="more">לפרטים</span></div>';
const RA=d.rating&&d.rating.ok?d.rating:null,raS=!RA?"nodata":RA.n<5?"early":RA.avg>=4.5?"ok":"warn",raLeft=RA?Math.max(0,21-RA.n):21;
const okN=BL?BL.filter(o=>o.st[0]==="ok").length:0,probs=BL?BL.filter(o=>o.st[0]!=="ok"):[],bS=!BL?"nodata":probs.some(o=>o.st[0]==="bad")?"bad":probs.some(o=>o.st[0]==="warn")?"warn":"ok";
box.innerHTML=cell("השירות",H.s,H.s==="bad"?"יותר מדי כשלים":"",H.r!=null?n1(100-H.r)+"%":"-",H.r!=null?"מהבדיקות קיבלו תשובה. נכשלו <b>"+n(H.tech)+"</b> מתוך "+n(H.att)+". מספר שהוקלד לא נכון לא נחשב כשל.":"אין עדיין מספיק בדיקות כדי לשפוט.",rng(W&&W.W),"dr-tec",HT.h1)
+cell("בדיקות איטיות",slS,slS==="warn"?"מעל 10%":"",sl?n1(sl.p)+"%":"-",sl?"מהבדיקות לקחו יותר מ-5 שניות. עד 10% זה תקין.":"אין נתון על משך הבדיקות.",rng(W&&W.W),"dr-tec",HT.h2)
+cell("קריסות",null,"",n(cr),"קריסות של האפליקציה"+(crp!=null?", בשבוע הקודם "+n(crp):"")+'. <a href="#dr-tec" data-open="dr-tec">לפירוט</a>',rng(W&&W.W),"",HT.h3)
+cell("דירוג בחנות",raS,raS==="ok"?"4.5 ומעלה":raS==="warn"?"מתחת ל-4.5":"",RA&&RA.avg!=null?n1(RA.avg)+'<small style="font-size:.9rem;font-weight:500;color:var(--muted)"> ★ מתוך 5</small>':"-",
 RA?"<b>"+n(RA.n)+"</b> דירוגים, "+n(RA.txt)+" מהם עם ביקורת כתובה. "+(raLeft?"עד היעד של M3 (דירוג 4.5 ומעלה ו-21 דירוגים) חסרים עוד <b>"+n(raLeft)+"</b>.":"יש מספיק דירוגים ליעד של M3 (21).")+(RA.own?" הממוצע מחושב מהביקורות.":""):"עוד אין דירוגים בדוחות של Google Play. הם מתעדכנים פעם ביום, באיחור של כמה ימים.","מאז ההשקה","dr-ms",HT.h4)
+cell("בוטים",bS,bS==="bad"?"בוט נכשל":bS==="warn"?"בוט באיחור":"",BL?n(okN)+"<small style=\\"font-size:.9rem;font-weight:500;color:var(--muted)\\"> מתוך "+n(BL.length)+"</small>":"-",
 BL?'<span class="dots">'+BL.map(o=>'<span class="s-'+o.st[0]+'" title="'+esc(o.he+": "+o.st[1])+'">'+(o.st[0]==="bad"?"✕":o.st[0]==="warn"?"!":"")+"</span>").join("")+"</span>"+(probs.length?probs.slice(0,3).map(o=>esc(o.he)+": "+o.st[1]).join(", ")+". ":"כל המשימות האוטומטיות רצות כרגיל. ")+'<a href="#dr-bots" data-open="dr-bots">לרשימה</a>':"הרשימה תתמלא אחרי הריצה הבאה של שומר הדשבורד (כל חצי שעה).","",HT.h5)}

// drawer: bots, problems first, then by group
{const box=$("bots");if(!BL){box.innerHTML='<p class="note">הרשימה תתמלא אחרי הריצה הבאה של שומר הדשבורד, שרץ כל חצי שעה.</p>'}else{const RK={bad:0,warn:1,nodata:2,early:3,ok:4},GO=["ניטור","נתונים","גוגל","תוכן ושיווק","פריסה","אחר"];
const L2=BL.slice().sort((a,b)=>RK[a.st[0]]-RK[b.st[0]]||GO.indexOf(a.gr)-GO.indexOf(b.gr)||a.he.localeCompare(b.he,"he"));
box.innerHTML='<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>בוט</th><th>מתי רץ</th><th>ריצה אחרונה</th><th>מצב</th></tr></thead><tbody>'
+L2.map(o=>'<tr><td class="w">'+esc(o.he)+'<small style="display:block;color:var(--muted)">'+esc(o.gr)+(BD[o.f]?" · "+BD[o.f]:"")+'</small></td><td>'+esc(o.w||every(o.p))+"</td><td>"+(o.t?(o.u&&o.u.indexOf("https://github.com/")===0?'<a href="'+esc(o.u)+'" target="_blank" rel="noopener">'+hm(o.t)+"</a>":hm(o.t)):"-")+(o.run?' <small style="color:var(--muted)">(רץ עכשיו)</small>':"")+"</td><td>"+chip(o.st[0],o.st[1])+"</td></tr>").join("")+"</tbody></table></div>"
+'<p class="note">כל משימה אוטומטית שרצה לפי שעון, וגם הפריסות. השעות בשעון ישראל. באיחור: לא רצה זמן ארוך מהרגיל שלה. דילג: הריצה האחרונה לא הייתה צריכה לעשות דבר (למשל שינוי באתר שלא נוגע לה), וזה תקין. כבוי: מושבת ב-GitHub. כשבוט נכשל מגיעה התראה, ואני מטפל בה. הרשימה עודכנה '+hm(BO.at)+".</p>"}}

// drawer: now
// problems = checks that failed and app crashes; a slow or cancelled check is not a problem, and a check that ran out of time is already a failed one
{const rt=d.events||[],g=k=>(rt.find(e=>e[0]===k)||[0,0])[1],bad=g("lookup_failed")+g("app_exception"),Ed=d.daily&&d.daily.events,T=Ed&&Ed.today||{},Y=Ed&&Ed.yesterday||{},dv=(o,k)=>o[k]?o[k][0]:0;
const li=(l,v,s)=>"<li><span>"+l+(s?"<small>"+s+"</small>":"")+"</span><b>"+v+"</b></li>";
// today's report lags hours behind: when the last 30 minutes alone saw more than it has, today is at least that many
const sofar=(k,l,s)=>{const t=Ed?dv(T,k):null,r=d.rtToday&&d.rtToday[k]!=null?d.rtToday[k]:d.events?g(k):0,low=t!=null&&r>t;return li(l,t==null?"-":low?"לפחות "+n(r):n(t),(low?"לפי הספירה בזמן אמת. ":"")+s+" אתמול, יום שלם: "+(Ed?n(Math.max(dv(Y,k),d.rtYday&&d.rtYday[k]||0)):"-"))};
$("now").innerHTML=li("באפליקציה, 30 הדקות האחרונות",n(d.activeUsers),"משתמשים בישראל")
+li("באתר, 30 הדקות האחרונות",d.events?n(g("web_visit")):"-","אנשים שנכנסו לאתר. מי שרענן את הדף או חזר אליו נספר פעם אחת")
+li("נכנסו לאתר מקישור, 30 הדקות האחרונות",d.events?n(g("link_landing")):"-","מתוך הנכנסים לאתר: מקישור לדוח רכב או להשוואה ששותפו, או מקישור go/ של רשת חברתית")
+li("בדיקות רכב, 30 הדקות האחרונות",d.events?n(g("car_lookup")):"-","באפליקציה ובאתר יחד")
+li("התקנות חדשות, 30 הדקות האחרונות",d.events?n(g("first_open")):"-","פתיחה ראשונה של האפליקציה בישראל")
+li("בעיות, 30 הדקות האחרונות",d.events?n(bad):"-",d.events?"בדיקות שנכשלו: "+n(g("lookup_failed"))+". קריסות של האפליקציה: "+n(g("app_exception"))+".":"")
+sofar("car_lookup","בדיקות רכב היום, עד כה","גוגל אנליטיקס מוסר את היום באיחור של כמה שעות.")
+sofar("first_open","התקנות חדשות היום, עד כה","פתיחה ראשונה של האפליקציה בישראל.")
+li("ביקורים באתר היום, עד כה",n(d.visitsToday),"כל דפי האתר, לפי Cloudflare. אתמול, יום שלם: "+n(d.visitsYesterday))}

// drawer: the yearly goals, now against the target of the day, and the month-end targets ahead
{const td=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),Ad=W&&W.app,mo=W&&W.money,X2=d.metrics&&d.metrics.index,S2=d.seo&&d.seo.cur;
const R=[["weekly_checks","בדיקות רכב בשבוע",t1.L,end],["installs_week","התקנות חדשות בשבוע",Ad?Ad[0].newUsers:null,end],["google_clicks_week","כניסות מגוגל בשבוע",S2?Math.round(S2.clicks):null,d.seo&&d.seo.range?d.seo.range[1]:td],
 ["pages_indexed","דפים שמופיעים בגוגל",X2?X2.indexed:null,td],["share_per_100","שיתופים לכל 100 בדיקות",t3.rate,end],["app_active_28d","משתמשים באפליקציה ב-28 ימים",Ad?Ad[2].activeUsers:null,td],
 ["failures_pct","אחוז הבדיקות שנכשלו",H.r,end,1,true],["subscribers_total","נרשמים למגזין",mo?mo.subscribers:null,td]];
// counts in whole numbers, rates with one decimal
const nx=[0,5,11].map(i=>MONTHS[i]),RATE={share_per_100:1,failures_pct:1};
// a goal that has a tile above gets the tile's status, so the two never disagree
const TK={weekly_checks:"ns",installs_week:"installs",google_clicks_week:"clicks",pages_indexed:"pages",share_per_100:"share",failures_pct:"health"};
$("goal").innerHTML='<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>מדד</th><th class="n">עכשיו</th><th class="n">היעד להיום</th>'+nx.map((m,i)=>'<th class="n">סוף '+mname(m,i===nx.length-1)+"</th>").join("")+"</tr></thead><tbody>"
+R.map(([k,l,v,day,,lower])=>{const rk=RCAL[k],g=rk===null?null:goal(k,day||td,rk),tk=TK[k],st=tk&&M[tk]?M[tk]:cal?"cal":band(v,g,lower,!lower),gf=RATE[k]?n1:x=>x>0&&x<1?"פחות מ-1":n(x);return '<tr><td class="w">'+l+'</td><td class="n">'+gf(v)+(st==="cal"?"":" "+mark(st))+'</td><td class="n">'+gf(g&&g[1])+'</td>'+nx.map(m=>'<td class="n">'+gf(rk===null?null:goal(k,mEnd(m),rk)[1])+"</td>").join("")+"</tr>"}).join("")+"</tbody></table></div>"
+'<p class="note">היעדים מתוכנית השיווק, בתרחיש הבסיס (בלי פרסום בתשלום). ✓ ירוק: ביעד או מעליו. ! צהוב: קצת מתחת ליעד, אבל מעל התרחיש הזהיר. ✕ אדום: מתחת לתרחיש הזהיר. בין סוף חודש לסוף החודש הבא היעד עולה בהדרגה. בבדיקות שנכשלו, נמוך יותר טוב. '+(cw!=null?"היעדים לבדיקות רכב ולהתקנות נקבעו לפי שבוע הבסיס ("+rng([addD(CB.end,-6),CB.end])+"): היו בו "+n(cw)+" בדיקות מול "+n(goal("weekly_checks",CB.end)[1])+" שהתוכנית הניחה"+(ci!=null?", ו-"+n(ci)+" התקנות מול "+n(goal("installs_week",CB.end)[1]):"")+". כל יעד שלהם הוא יעד התוכנית כפול היחס הזה, כך שקצב הגדילה של התוכנית נשמר"+(RC>=CB.hi||RI>=CB.hi?" (היחס מוגבל עד פי "+CB.hi+")":"")+".":"עד שייגמר שבוע הבסיס ("+rng([addD(CB.end,-6),CB.end])+") רוב השורות בלי צבע, והיעדים לבדיקות רכב ולהתקנות ייקבעו לפיו.")+'</p>'}

// drawer: sources. First, per channel, where people came from in the last 7 days: visits to the site by the source the page sends (src,
// from 20.10), and new app devices in Israel by the link they reached the store from (Google Play's install referrer). Then the plan's
// North Star (car checks a week) split by the source of the visit the check was made in
{const B=W&&W.bySource,box=$("src"),CH=d.daily&&d.daily.ch;
const SL={ai:"עוזרי AI (ChatGPT, Perplexity ודומיהם)",google:"חיפוש בגוגל",search:"מנועי חיפוש אחרים",direct:"בלי מקור מזוהה (הקלדה, או קישור בלי סימון)",site:"מדף אחר באתר (דגמים, מגזין)",unknown:"לפני 20.10, כשהמקור עוד לא נמדד",app:"באפליקציה (בלי פירוט מקור)",share:"קישור לדוח רכב או להשוואה ששותפו",tiktok:"טיקטוק",instagram:"אינסטגרם",facebook:"פייסבוק",linkedin:"לינקדאין",youtube:"יוטיוב",whatsapp:"וואטסאפ",newsletter:"ניוזלטר",press:"כתבות",dealer:"סוחרים",qr:"QR ודפוס",other:"אתרים ואפליקציות אחרים",store:"חיפוש ב-Google Play",fromsite:"דרך האתר (כפתור ההורדה)",nolink:"בלי מקור מזוהה (הקלדה, או קישור בלי סימון)"};
let h='<p class="note">אין כרגע נתון מגוגל אנליטיקס על הרשתות.</p>';
if(CH){const NET=["facebook","instagram","whatsapp","tiktok","youtube"],low=k=>String(k||"").toLowerCase(),own=s=>SL[s]&&s!=="unknown"&&s!=="app";
 // the site sends the plan's names; the app's install referrer is google-play (found in the store), luchit.app (the site's download
 // button after a visit without a campaign), a campaign name, or nothing
 const sb=k=>{const s=low(k);return !s||s==="(not set)"||s==="direct"?"nolink":own(s)?s:"other"};
 const ab=k=>{const s=low(k);return s==="google-play"?"store":s==="luchit.app"||s==="luchitapp"?"fromsite":!s||s==="(direct)"||s==="(not set)"?"nolink":own(s)?s:"other"};
 const fold=(o,f)=>{const m={};for(const [k,v] of Object.entries(o||{})){const b=f(k);m[b]=(m[b]||0)+v}return m};
 const s7=CH.site?fold(CH.site[0],sb):null,s1=CH.site?fold(CH.site[1],sb):null,a7=CH.app?fold(CH.app[0],ab):null,a1=CH.app?fold(CH.app[1],ab):null,tot=k=>(s7&&s7[k]||0)+(a7&&a7[k]||0),pos=k=>NET.includes(k)?NET.indexOf(k):9;
 const ks=[...new Set([...NET,...Object.keys(s7||{}),...Object.keys(a7||{})])].filter(k=>NET.includes(k)||tot(k)).sort((a,b)=>pos(a)-pos(b)||tot(b)-tot(a));
 const cell=(m,m1,k)=>!m?"-":n(m[k]||0)+(m1&&m1[k]?' <small class="flat">(היום '+n(m1[k])+")</small>":"");
 h="<h4>מאיפה הגיעו אנשים, 7 הימים האחרונים (כולל היום)</h4>"+'<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>מקור</th><th class="n">נכנסו לאתר</th><th class="n">התקינו את האפליקציה</th></tr></thead><tbody>'
 +ks.map(k=>'<tr><td class="w">'+esc(SL[k]||k)+'</td><td class="n">'+(k==="store"||k==="fromsite"?"":cell(s7,s1,k))+'</td><td class="n">'+cell(a7,a1,k)+"</td></tr>").join("")+"</tbody></table></div>"
 +(CH.site&&!Object.keys(CH.site[0]).length?'<p class="note">עוד אין כאן כניסות לאתר לפי רשת: האתר מוסר את המקור מ-20.10, וגוגל אנליטיקס מעבד כל יום באיחור של כמה שעות. בינתיים יש כניסות לפי אתר מפנה, לפי Cloudflare, במגירה "האתר".</p>':"")
 +'<p class="note">וואטסאפ: לרוב לא מוסר מאיפה הגיעו (באייפון אף פעם), ולכן קישור רגיל בהודעה נספר בדרך כלל בשורה "בלי מקור מזוהה". כדי לספור אותו בוודאות, משתפים את הקישור <bdi dir="ltr">luchit.app/go/wa</bdi>. דוח רכב ששותף בוואטסאפ נספר בשורת הקישורים ששותפו.</p>'
 +'<p class="note">נכנסו לאתר: כל כניסה נספרת פעם אחת. התקינו: פתיחה ראשונה של האפליקציה בישראל, לפי הקישור שהביא לחנות. התקנה מכפתור ההורדה באתר נספרת לפי קישור go/ או השיתוף שהביאו לאתר, ובלעדיהם כ"דרך האתר". היום מתעדכן באיחור של כמה שעות. כאן 7 הימים כוללים את היום, ולכן הסכומים שונים מהמשבצות למעלה, שסופרות שבוע שלם עד אתמול.</p>'}
// every tagged link with a topic (luchit.app/go/fb?c=market, a bio link, a newsletter issue): site visits and car checks in the week, and the
// app installs it brought (the topic rides the store link as utm_campaign). Topics are counted from 23.10 (the page sends them from then)
// from 4.11.2026 each Facebook group has its own topic (fbg_ and letters): the table keeps one "קבוצות פייסבוק" row (fb_groups), so the series
// goes on, and lists the groups under it
{const fam=k=>{const i=k.indexOf("|");return /^fbg_[a-z]{1,20}$/.test(k.slice(i+1))?k.slice(0,i)+"|fb_groups":k},mg=(o,f)=>{const r={};for(const[k,v]of Object.entries(o||{})){const m=fam(k);r[m]=f(r[m],v)}return r},sum2=(a,v)=>[(a||[0,0])[0]+v[0],(a||[0,0])[1]+v[1]],sum1=(a,v)=>(a||0)+v;
const BC=W&&W.byCamp,AC0=W&&W.appSrc&&W.appSrc[0]&&W.appSrc[0].camp,AO0=W&&W.appOpen&&W.appOpen[0]||{},cv0=BC?BC[0]:{},AC=AC0&&mg(AC0,sum1),AO=mg(AO0,sum1),op=Object.keys(AO).length>0,cv=mg(cv0,sum2),
GK=[...new Set([...Object.keys(cv0),...Object.keys(AC0||{}),...Object.keys(AO0)])].filter(k=>fam(k)!==k).sort((a,b)=>(cv0[b]||[0,0])[1]-(cv0[a]||[0,0])[1]||(AC0&&AC0[b]||0)-(AC0&&AC0[a]||0)||(a<b?-1:1)),ks=[...new Set([...Object.keys(cv),...Object.keys(AC||{}),...Object.keys(AO)])],ins=k=>AC&&AC[k]||0,ck=k=>(cv[k]||[0,0])[1];
const TOP={bio:"קישור בביו",post:"פוסט",message:"הודעה",magazine:"גיליון המגזין",article:"כתבה",qr:"קוד QR",dealer:"סוחר",market:"פוסט על השוק",offroad:"פוסט על רכבים שירדו מהכביש",one_line:"פוסט בשורה אחת",fb_group:"קבוצת פייסבוק",fb_groups:"קבוצות פייסבוק",friend_post:"פוסט של חבר",personal_post:"פוסט אישי"};
const tl=t=>TOP[t]||(/^fb_group_/.test(t)?"קבוצה: "+'<bdi dir="ltr">'+esc(t.slice(9))+"</bdi>":'<bdi dir="ltr">'+esc(t)+"</bdi>"),nm2=k=>{const i=k.indexOf("|");return esc(SL[k.slice(0,i)]||k.slice(0,i))+" · "+tl(k.slice(i+1))};
ks.sort((a,b)=>ck(b)-ck(a)||ins(b)-ins(a)||(cv[b]||[0,0])[0]-(cv[a]||[0,0])[0]||(AO[b]||0)-(AO[a]||0));
h+="<h4>לפי קישור ונושא ("+rng(W&&W.W)+")</h4>"+(!BC&&!AC?'<p class="note" style="margin:0">אין כרגע נתון מגוגל אנליטיקס.</p>':ks.length?'<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>קישור</th><th class="n">נכנסו לאתר</th><th class="n">בדיקות רכב</th><th class="n">התקינו</th>'+(op?'<th class="n">נפתחו באפליקציה</th>':"")+"</tr></thead><tbody>"
+ks.map(k=>'<tr><td class="w">'+nm2(k)+'</td><td class="n">'+n((cv[k]||[0,0])[0])+'</td><td class="n">'+n(ck(k))+'</td><td class="n">'+n(ins(k))+"</td>"+(op?'<td class="n">'+n(AO[k]||0)+"</td>":"")+"</tr>").join("")+"</tbody></table></div>"
+(GK.length?'<details style="margin-top:6px"><summary>«קבוצות פייסבוק» לפי קבוצה ('+n(GK.length)+')</summary><div style="overflow-x:auto"><table class="t tg"><thead><tr><th>תגית הקבוצה</th><th class="n">נכנסו לאתר</th><th class="n">בדיקות רכב</th><th class="n">התקינו</th>'+(op?'<th class="n">נפתחו באפליקציה</th>':"")+"</tr></thead><tbody>"
+GK.map(k=>'<tr><td class="w">'+esc(SL[k.slice(0,k.indexOf("|"))]||k.slice(0,k.indexOf("|")))+' · <bdi dir="ltr">'+esc(k.slice(k.indexOf("|")+1))+'</bdi></td><td class="n">'+n((cv0[k]||[0,0])[0])+'</td><td class="n">'+n((cv0[k]||[0,0])[1])+'</td><td class="n">'+n(AC0&&AC0[k]||0)+"</td>"+(op?'<td class="n">'+n(AO0[k]||0)+"</td>":"")+"</tr>").join("")+'</tbody></table></div><p class="note" style="margin:0">התגית מזהה את הקבוצה בקובץ תוכנית הפרסום. השורה «קבוצות פייסבוק» למעלה היא הסכום של כולן.</p></details>':"")
:'<p class="note" style="margin:0">עוד אין השבוע כניסות מקישור עם נושא.</p>')
+'<p class="note">כל קישור <bdi dir="ltr">luchit.app/go/</bdi> נספר כאן לפי הרשת והנושא שלו, למשל <bdi dir="ltr">go/fb?c=market</bdi> מופיע כ"פייסבוק · פוסט על השוק". קישור בלי נושא נספר לפי ברירת המחדל של הרשת (בביו, פוסט, הודעה). הנושא נמדד מ-23.10. התקינו: פתיחה ראשונה של האפליקציה אחרי הורדה דרך הקישור.'+(op?" נפתחו באפליקציה: מי שכבר מותקנת אצלו האפליקציה, והקישור פתח אותה במקום את האתר (מגרסה 1.38).":"")+'</p>'}
// clicks from the site to our own pages on the networks (the footer links), this week and the week before
{const SO=W&&W.social;if(SO){const ks=[...new Set(["facebook","instagram","tiktok",...Object.keys(SO[0]),...Object.keys(SO[1])])];
h+="<h4>מהאתר לעמודים שלנו ברשתות ("+rng(W.W)+")</h4>"+'<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>עמוד</th><th class="n">לחיצות השבוע</th><th class="n">שבוע קודם</th></tr></thead><tbody>'+ks.map(k=>'<tr><td class="w">'+esc(SL[k]||k)+'</td><td class="n">'+n(SO[0][k]||0)+'</td><td class="n">'+n(SO[1][k]||0)+"</td></tr>").join("")+"</tbody></table></div>"
+'<p class="note">לחיצות על הקישורים לעמודי פייסבוק, אינסטגרם וטיקטוק שבתחתית האתר. נספרות מהיום שהקישורים עלו לאתר.</p>'}}
if(!B){box.innerHTML=h+'<p class="note">'+(W?"גוגל אנליטיקס לא ענה על המקורות.":"אין נתונים")+"</p>"}else{
const c=B[0],p=B[1],seen=W.srcSeen||[true,true],ks=[...new Set([...Object.keys(c),...Object.keys(p)])].filter(k=>(c[k]||[0,0])[1]||(p[k]||[0,0])[1]).sort((a,b)=>(a==="app"?-1:b==="app"?1:0)||((c[b]||[0,0])[1]-(c[a]||[0,0])[1])),tc=ks.reduce((a,k)=>a+(c[k]||[0,0])[1],0);
// the previous week compares only what both weeks counted: the site from 15.10 (SITE_FROM), and its rows by source from 20.10
const pSite=W.W&&addD(W.W[0],-7)>=SITE_FROM,pv=k=>k==="app"?(p[k]||[0,0])[1]:!pSite||(k!=="unknown"&&!seen[1])?null:(p[k]||[0,0])[1],tp=pSite?ks.reduce((a,k)=>a+(p[k]||[0,0])[1],0):null;
const nm=k=>k==="app"?"באפליקציה":"באתר: "+(SL[k]||k);
box.innerHTML=h+"<h4>בדיקות רכב לפי מקור ("+rng(W.W)+")</h4>"+'<p class="note" style="margin:0 0 6px">אלה '+n(tc)+' בדיקות הרכב של המשבצת "בדיקות רכב בשבוע", לפי המקור של הכניסה שבה נעשתה כל בדיקה: האפליקציה, או באתר הרשת או הקישור שהביאו את הנכנס.</p>'+(ks.length?'<div style="overflow-x:auto"><table class="t tg"><thead><tr><th>מקור</th><th class="n">בדיקות רכב</th><th class="n">חלק מהבדיקות</th><th class="n">שבוע קודם</th></tr></thead><tbody>'
+ks.map(k=>{const a=c[k]||[0,0];return '<tr><td class="w">'+esc(nm(k))+'</td><td class="n">'+n(a[1])+'</td><td class="n">'+(tc?Math.round(a[1]*100/tc)+"%":"-")+'</td><td class="n">'+n(pv(k))+"</td></tr>"}).join("")
+'<tr><td class="w"><b>סך הכול</b></td><td class="n"><b>'+n(tc)+'</b></td><td class="n"></td><td class="n">'+n(tp)+"</td></tr></tbody></table></div>":'<p class="note" style="margin:0">אין עדיין נתונים לשבוע הזה.</p>')
+'<p class="note">באפליקציה אין מקור לכל פתיחה, ולכן היא שורה אחת. האתר נספר מ-15.10 ומוסר מקור מ-20.10: הבדיקות באתר שלפני 20.10 בשורה אחת, ובשבוע קודם שלא נספר בו האתר מופיע מקף, כי אין מה להשוות. השבוע נגמר אתמול, כי גוגל אנליטיקס מסיים לספור אחרי כיום.</p>'}}

// drawer: the month's three questions (report "רנטגן משפך AARRR", 21.10). Until 22.11 no new features; these readings decide what comes next.
// Each question: a status, what it reads now, and the numbers behind it. The thresholds are the report's; where it set none, the note says mine.
{const box=$("q"),QF="2026-10-21",QE="2026-11-22",td=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),left=between(td,QE);
const row=(l,v,sub)=>"<li><span>"+l+(sub?"<small>"+sub+"</small>":"")+"</span><b>"+v+"</b></li>",pc=x=>x==null||!isFinite(x)?"-":n1(x)+"%";
const head=(i,t,s,w,read)=>"<h4>"+i+". "+t+"</h4>"+'<p class="note" style="margin:0 0 6px">'+chip(s,w)+" "+read+"</p>";
let h='<p class="note" style="margin:0 0 6px">'+(left>0?"עד 22.11 לא מוסיפים פיצ'רים, והתשובות לשלוש השאלות קובעות מה בונים אחר כך. נשארו "+n(left)+" ימים.":"הגיע מועד ההחלטה (22.11): התשובות כאן הן הבסיס לה.")+"</p>";
// 1. organic: site checks from sources that are not our campaign links (Google, other search engines, direct, other pages of the site, shared reports, other sites)
{const ORG=["google","search","direct","site","share","ai","other"],B=W&&W.bySource,seen=W&&W.srcSeen||[false,false],AS=W&&W.appSrc;
const sc=(o,ks)=>ks.reduce((a,k)=>a+((o&&o[k]||[0,0])[1]),0),known=o=>Object.keys(o||{}).filter(k=>k!=="app"&&k!=="unknown");
const o0=B?sc(B[0],ORG):null,m0=B?sc(B[0],known(B[0])):null,o1=B&&seen[1]?sc(B[1],ORG):null,sh=m0?o0/m0*100:null,gr=o1?(o0-o1)/o1*100:null;
let s,w,r;
if(!B){s="nodata";r="גוגל אנליטיקס לא ענה על המקורות."}
else if(!seen[0]||m0<30){s="early";r="מעט נתונים עדיין: "+n(m0)+" בדיקות באתר שהמקור שלהן ידוע (המקור נמדד מ-20.10). צריך לפחות 30 בשבוע."}
else if(sh<25){s="warn";w="מתחת ל-25%";r="אם זה יישאר כך עד 22.11, החודש הבא מוקדש להפצה: שותפויות, קהילות, סוחרים. לא לפיצ'רים."}
else if(gr!=null&&gr>=20){s="ok";w="יש משיכה";r="מעל 25% ועולה ב-20% בשבוע או יותר: אפשר להתחיל להשקיע בלולאות (שיתוף, הפניות)."}
else{s="warn";w="עוד לא צומח";r="מעל 25%, אבל עוד לא עולה ב-20% בשבוע. אם זה לא יעלה עד 22.11, החודש הבא מוקדש להפצה."}
h+=head(1,"האם לוחית צומחת בלי דחיפה?",s,w,r)+(!B?"":'<ul class="kv">'
+row("בדיקות באתר ממקורות שאינם קישורי קמפיין",n(o0)+(o1!=null?' <small class="flat">(שבוע קודם '+n(o1)+")</small>":""),"גוגל, מנועי חיפוש, ישיר, דפים אחרים באתר, דוחות ששותפו ואתרים אחרים · "+rng(W&&W.W))
+row("החלק שלהן מהבדיקות באתר",pc(sh),"מתוך "+n(m0)+" בדיקות שהמקור שלהן ידוע · הסף 25%")
+(gr!=null?row("שינוי מהשבוע הקודם",'<bdi dir="ltr">'+(gr>0?"+":"")+n(gr)+"%</bdi>","הסף לצמיחה: 20% בשבוע"):"")
+(AS?row("התקנות שמצאו את האפליקציה בחנות",n(AS[0].store)+' <small class="flat">(שבוע קודם '+n(AS[1].store)+")</small>","מתוך "+n(AS[0].all)+" התקנות חדשות בישראל השבוע (Google Play, חיפוש ודפדוף בחנות)"):"")
+'</ul><p class="note">בדיקות באפליקציה לא נכללות, כי לפתיחה של האפליקציה אין מקור. "ישיר" כולל גם קישור שנשלח בוואטסאפ בלי סימון, ולכן המספר אופטימי במעט.</p>')}
// 2. does a saved car bring people back? new installs from 1.36 that saved a car on the install day vs those that did not, back on days 1 to 7
{const C=W&&W.coh,mat=end?addD(end,-7):null;let I=0,Sv=0,N1=0,N0=0,R1=0,R0=0,Est=0;
for(const [day,o] of Object.entries(C||{})){if(day<QF)continue;const sv=o[1];I+=o[0];Sv+=o[1];Est+=o[4]||0;if(day<=mat){N1+=sv;N0+=Math.max(0,o[0]-sv);R1+=o[2];R0+=o[3]}}
const r1=N1?R1/N1*100:null,r0=N0?R0/N0*100:null,x=r1==null||r0==null?null:r0>0?r1/r0:r1>0?Infinity:null;
let s,w,r;
if(!W||!end||end<QF){s="wait";w="ממתין לנתונים";r="הנתונים מתחילים עם 1.36: כל יום התקנות נכנס לחשבון שבוע אחרי שהותקן."}
else if(!C){s="nodata";r="גוגל אנליטיקס לא ענה."}
else if(N1<40||R1<5||N0<20){s="early";r="מעט נתונים עדיין: נספרים רק מי שהתקין מ-1.36 ועבר עליו שבוע שלם. ההחלטה נחשבת רק מ-40 ששמרו, ש-5 מהם חזרו (ו-20 לפחות שלא שמרו). אם לא יגיעו לזה עד 22.11, ההחלטה עוברת ל-6.12."}
else if(x>=3){s="ok";w="השמירה מחזירה";r="מי ששמר רכב חוזר פי 3 או יותר: השמירה היא המנוף, וכדאי לחזק את רגע השמירה אחרי בדיקה."}
else{s="warn";w="פחות מפי 3";r="השמירה לא מחזירה מספיק: אם זה יישאר כך, מפסיקים לדחוף התקנות, ולוחית היא כלי אתר לשימוש חד-פעמי, עם הכנסה מעסקים."}
h+=head(2,"האם רכב שמור מחזיר אנשים?",s,w,r)+(s==="wait"||!C?"":'<ul class="kv">'
+row("התקנות חדשות מ-1.36",n(I),"מ-"+dm(QF)+" עד "+(end?dm(end):"-")+", בישראל")
+row("שמרו רכב ביום ההתקנה",n(Sv)+(I?' <small class="flat">('+pc(Sv/I*100)+")</small>":""),"אחוז השומרים מתוך המתקינים")
+row("חזרו בתוך 7 ימים, מי ששמר",N1?n(R1)+" מתוך "+n(N1)+' <small class="flat">('+pc(r1)+")</small>":"-","התקנות שעבר עליהן שבוע שלם"+(mat&&mat>=QF?" (עד "+dm(mat)+")":""))
+row("חזרו בתוך 7 ימים, מי שלא שמר",N0?n(R0)+" מתוך "+n(N0)+' <small class="flat">('+pc(r0)+")</small>":"-","")
+row("פי כמה חוזרים מי ששמרו",x==null?"-":x===Infinity?"רק הם חזרו":"פי "+n1(x),"הסף: פי 3")
+row("גודל המדגם",n(N1)+" ששמרו · "+n(R1)+" מהם חזרו","המינימום להחלטה: 40 ששמרו ו-5 שחזרו. בלי זה ההחלטה עוברת מ-22.11 ל-6.12 (הוחלט 24.10)")+"</ul>"
+(Est?'<p class="note">הערכה: האפליקציה לא שולחת כרגע את יום ההתקנה, ולכן '+n(Est)+" שמירות וחזרות שויכו לפי התאריך שלהן (חזרה נספרת ליום שלפניה). המספרים יהיו מדויקים כשהאפליקציה תשלח אותו שוב.</p>":""))}
// 3. where sharing breaks: the share sheet opened per report shown, shares per opening, arrivals from a shared link per share
{const Lw=ge(E0,"car_lookup"),Ow=ge(E0,"share_open"),Sw=ge(E0,"share"),sh=W&&W.shared,Aw=sh?sh[0].web+sh[0].app:null,part=W&&W.W&&W.W[0]<QF;
const o=Lw?Ow/Lw*100:null,c=Ow?Sw/Ow*100:null,a=Sw&&Aw!=null?Aw/Sw:null;
let s,w,r;
if(!ev){s="nodata";r="גוגל אנליטיקס לא ענה."}
else if(part){s="early";r="פתיחת חלון השיתוף נמדדת מ-"+dm(QF)+". השבוע המלא הראשון ("+dm(QF)+" עד "+dm(addD(QF,6))+") יוצג כאן מ-"+dm(addD(QF,7))+"."}
else if(Lw<200){s="early";r="מעט בדיקות השבוע כדי לשפוט ("+n(Lw)+", צריך 200)."}
else if(o<2){s="warn";w="מעטים פותחים";r="פחות מ-2% פותחים את חלון השיתוף: בעיית מוטיבציה. הכיוון: הצד של המוכר, מוכר ששולח דוח לקונה."}
else if(Ow<20){s="early";r="מעט פתיחות של החלון כדי לשפוט את ההמשך ("+n(Ow)+", צריך 20)."}
else if(c<30){s="warn";w="מעטים משלימים";r="רבים פותחים את החלון ומעטים משתפים בפועל: תיקון קטן בחלון השיתוף."}
else if(Sw<10){s="early";r="מעט שיתופים כדי לשפוט אם הם מביאים אנשים ("+n(Sw)+", צריך 10)."}
else if(a<.1){s="warn";w="שיתופים בלי כניסות";r="משתפים, אבל כמעט אף אחד לא מגיע מהקישור: הקישור בטקסט יהיה ברירת המחדל במקום תמונה או PDF."}
else{s="ok";w="השיתוף עובד";r="אין שבר בולט בשלבי השיתוף."}
h+=head(3,"איפה נשבר השיתוף?",s,w,r)+'<ul class="kv">'
+row("דוחות שהוצגו (בדיקות רכב)",n(Lw),rng(W&&W.W)+" · אפליקציה ואתר")
+row("פתחו את חלון השיתוף",n(Ow)+' <small class="flat">('+pc(o)+")</small>","מתוך הדוחות · הסף 2%")
+row("שיתפו בפועל",n(Sw)+' <small class="flat">('+pc(c)+")</small>","מתוך הפתיחות")
+row("נכנסו מקישור ששותף",n(Aw)+(a!=null?' <small class="flat">('+n1(a*10)+" לכל 10 שיתופים)</small>":""),"")
+'</ul><p class="note">פתיחת החלון נמדדת באתר מ-21.10, ובאפליקציה אצל מי שעדכן ל-1.36. ספים שהדוח לא קבע ובחרתי: "מעטים משלימים" הוא פחות מ-30% מהפתיחות, ו"אף אחד לא מגיע" הוא פחות מכניסה אחת לכל 10 שיתופים.</p>'}
box.innerHTML=h}

// drawer: usage, this week against last week, and how many devices the app is on, from both sources
{const box=$("use");if(!ev){box.innerHTML='<p class="note">אין נתון מגוגל אנליטיקס.</p>'}else{
// every action GA4 counted in the two weeks, not only the named ones: the 14 biggest of ours in view, the rest and Google's automatic ones under "עוד"; a name the dashboard does not know
// yet (an event added in a new version) is shown as sent and marked, so nothing the app or site sends is hidden (Dudu, 25.10: full monitoring)
const all=[...new Set([...Object.keys(E0||{}),...Object.keys(E1||{})])].filter(k=>k&&k!=="(not set)"&&(ge(E0,k)||ge(E1,k))).sort((a,b)=>(AUTO[a]?1:0)-(AUTO[b]?1:0)||ge(E0,b)-ge(E0,a)||ge(E1,b)-ge(E1,a)),rows=all.filter(k=>!AUTO[k]).slice(0,14),more=all.filter(k=>!rows.includes(k)),unk=all.filter(k=>!N[k]&&!AUTO[k]);
const E28=W.e28,wk=(o,p)=>o[p].slice(21).reduce((x,y)=>x+y,0),split=k=>{const o=E28&&E28[k];if(!o)return "";const a=wk(o,"a"),w=wk(o,"w");return a&&w?'<small class="flat" style="display:block">באפליקציה '+n(a)+", באתר "+n(w)+"</small>":!a&&w?'<small class="flat" style="display:block">באתר</small>':""};
const lab=k=>N[k]||(AUTO[k]?'<span class="flat">'+AUTO[k]+"</span>":esc(k)+' <small class="flat">(חדש, עוד בלי שם)</small>'),trs=a=>a.map(k=>'<tr'+(E28&&E28[k]?' data-ev="'+esc(k)+'" title="לחיצה: יום אחרי יום"':"")+'><td class="w">'+lab(k)+split(k)+'</td><td class="n">'+n(ge(E0,k))+'</td><td class="n">'+n(ge(E1,k))+"</td></tr>").join("");
// saving is an app feature, so the share is of app devices; without that answer there is no fair stand-in (site "users" are page loads)
const SV=W.savers,Lu=SV?SV.car_lookup||0:null,Su=SV?SV.car_save||0:null;
const kvr=r=>"<li><span>"+r[0]+(r[2]!=null?" (שבוע קודם "+n(r[2])+")":"")+"</span><b>"+n(r[1])+"</b></li>";
box.innerHTML='<h4>שמירת רכב</h4><p class="note" style="margin:0 0 6px">'+(!SV?"אין נתון מגוגל אנליטיקס על מכשירים ששמרו רכב.":Lu>=50?n1(Su/Lu*100)+"% מהמכשירים באפליקציה שבדקו רכב שמרו אותו ברשימה (היעד 15%).":"מעט מדי מכשירים באפליקציה בדקו רכב השבוע כדי לחשב אחוז: "+n(Su)+" שמרו מתוך "+n(Lu)+".")+"</p>"
+'<h4>פעולות ('+rng(W.W)+") · "+n(all.length)+" סוגים</h4>"+'<table class="t"><thead><tr><th>פעולה</th><th class="n">השבוע</th><th class="n">שבוע קודם</th></tr></thead><tbody>'+trs(rows)+"</tbody></table>"
+(more.length?'<details class="evmore"><summary>עוד '+n(more.length)+" פעולות</summary>"+'<table class="t"><tbody>'+trs(more)+"</tbody></table></details>":"")
+(E28?'<p class="note" style="margin:4px 0 0">לחיצה על פעולה מציגה אותה יום אחרי יום ב-28 הימים האחרונים, באפליקציה ובאתר.</p>':"")
+(unk.length?'<p class="note" style="margin:4px 0 0">'+n(unk.length)+" פעולות עוד בלי שם בדשבורד, כנראה מגרסה חדשה. הן נספרות, והשם יתווסף.</p>":"")
+(W.door&&(W.door.shown||W.door.overview||W.door.menu||W.door.home)?(()=>{const D=W.door,g=(k,i)=>D[k]?D[k][i]:0,sh=g("shown",0),ov=g("overview",0);
return '<h4>תיק הרכב: הדלת בסקירה (מ-1.38)</h4><ul class="kv">'+kvr(["הצגת השורה «פתיחת תיק»",sh,g("shown",1)])+kvr(["תיקים שנפתחו מהשורה",ov,g("overview",1)])+kvr(["תיקים שנפתחו מהתפריט",g("menu",0),g("menu",1)])+kvr(["תיקים שנפתחו ממסך הבית",g("home",0),g("home",1)])+(g("other",0)||g("other",1)?kvr(["תיקים שנפתחו בלי מקור (גרסה ישנה)",g("other",0),g("other",1)]):"")+"</ul>"
+'<p class="note" style="margin:0 0 6px">'+(sh>=20?"מתוך מי שראה את השורה, "+n1(ov/sh*100)+"% פתחו תיק. כך אפשר להבדיל בין «לא ראו» לבין «לא רצו».":"עדיין מעט הצגות של השורה כדי לחשב אחוז.")+"</p>"})():"")
+(inst!=null?'<h4>כמה מכשירים יש לאפליקציה עכשיו (הערכה)</h4><ul class="kv">'+kvr(["מותקנת בישראל, "+(instMin?"לפחות":"בערך"),inst,null])+'</ul><p class="note" style="margin:0 0 6px">'+instHow+". כולל הטלפונים שלך ושל הבודקים.</p>":"")
+(PS?'<h4>לפי Google Play: המספרים המדויקים, עד '+dm(PS.last)+"</h4>"+'<ul class="kv">'+[PS.active!=null?["מכשירים בישראל שהאפליקציה מותקנת בהם, ב-"+dm(PS.activeDay),PS.active,null]:null,["התקנות חדשות בישראל, "+rng(PS.W),PS.cur.users,PS.prev.users],["הסרות, "+rng(PS.W),PS.cur.uninstalls,PS.prev.uninstalls],PS.store&&(PS.cur.visitors||PS.prev.visitors)?["ביקרו בדף האפליקציה בחנות",PS.cur.visitors,PS.prev.visitors]:null,PS.store&&(PS.cur.acquisitions||PS.prev.acquisitions)?["התקינו מתוך דף החנות",PS.cur.acquisitions,PS.prev.acquisitions]:null].filter(Boolean).map(kvr).join("")+'</ul><p class="note" style="margin:0 0 6px">Google Play סופר כל מי שהתקין, גם אם עוד לא פתח. הוא מוסר את המספרים באיחור של כמה ימים, ולכן התאריכים כאן מוקדמים משאר המסך.</p>':"")
+(W.app?'<h4>לפי גוגל אנליטיקס</h4><ul class="kv">'+[["התקנות חדשות בישראל, "+rng(W.W),W.app[0].newUsers,W.app[1].newUsers],["משתמשים באפליקציה בישראל, 28 ימים",W.app[2].activeUsers,null],['משתמשים בחו"ל, לא נספרים',W.app[2].abroadActive,null]].map(kvr).join("")+'</ul><p class="note" style="margin:0 0 6px">גוגל אנליטיקס רואה התקנה כשפותחים את האפליקציה בפעם הראשונה (האירוע first_open), ולכן מי שהתקין ועוד לא פתח לא נספר. עדכון גרסה לא נספר כהתקנה, אבל התקנה מחדש או מחיקת נתוני האפליקציה נספרות כהתקנה חדשה. מכשירים בחו"ל לא נספרים במסך: רובם מכשירי הבדיקה של גוגל, שמתקינה עליהם כל גרסה חדשה.</p>':"")
+(W.shared?'<h4>קישורים ששותפו והביאו אנשים, לפי סוג</h4><p class="note" style="margin:0">'+(Object.entries(W.shared[0].by).map(e=>(VIA[e[0]]||esc(e[0]))+": "+n(e[1])).join(" · ")||"עדיין אין כניסות מקישור ששותף.")+"</p>"
+(W.shared[0].bar?'<p class="note" style="margin:4px 0 0">ועוד '+n(W.shared[0].bar)+' פתיחות מהבר "פתחו באפליקציה" או מ"העתקת הקישור" בדף שכבר היה פתוח. זה אותו ביקור, ולכן הן לא נספרות כהגעה מקישור.</p>':""):"")}}

// drawer: the site
{const SRC=h=>!h?"בלי אתר מפנה (הקלדה, וואטסאפ, הודעות)":/^gemini\\.google\\./.test(h)?"Gemini":/google\\./.test(h)?"גוגל":/bing\\.|duckduckgo|yahoo|ecosia|yandex/.test(h)?"מנועי חיפוש אחרים":/whatsapp|^wa\\.me$/.test(h)?"וואטסאפ":/facebook|^fb\\.|^l\\.fb\\./.test(h)?"פייסבוק":/instagram/.test(h)?"אינסטגרם":/tiktok/.test(h)?"טיקטוק":/youtube|^youtu\\.be$/.test(h)?"יוטיוב":/^t\\.co$|twitter|^x\\.com$/.test(h)?"X (טוויטר)":/linkedin|^lnkd\\.in$/.test(h)?"לינקדאין":/telegram|^t\\.me$/.test(h)?"טלגרם":/luchit\\.app/.test(h)?"מתוך האתר":h;
const agg=(arr,f)=>{const m={};(arr||[]).forEach(r=>{const k=f(r[0]);m[k]=(m[k]||0)+r[1]});return Object.entries(m).sort((a,b)=>b[1]-a[1])};
const S7=W&&W.sources,tot=S7?S7.reduce((a,r)=>a+r[1],0):null,kv=a=>a&&a.length?'<ul class="kv">'+a.map(r=>"<li><span>"+r[0]+"</span><b>"+n(r[1])+"</b></li>").join("")+"</ul>":'<p class="note" style="margin:0">אין נתונים</p>';
$("web").innerHTML='<h4>ביקורים ב-7 ימים ('+rng(W&&W.CW)+"): "+n(tot)+"</h4>"+kv(S7?agg(S7,SRC).filter(r=>r[1]>0).map(r=>[esc(r[0]),r[1]]):null)
+"<h4>הדפים שהכי נצפו</h4>"+kv(W&&W.pages?W.pages.slice(0,8).map(r=>[PG(r[0]),r[2]]):null)
+'<p class="note">לפי Cloudflare, בכל דפי האתר. ביקור הוא כניסה לאתר מבחוץ, ומעבר בין דפים באותו ביקור לא נספר שוב; בדפים נספרת כל צפייה. Cloudflare סופר במדגם, ולכן המספרים מעוגלים לעשרות. וואטסאפ בדרך כלל לא מוסר מאיפה הגיעו, ולכן רוב הכניסות ממנו נספרות כ"בלי אתר מפנה". הפירוט לפי רשת, לאתר ולאפליקציה, נמצא במגירה "מקורות".</p>'}

// drawer: Google search
{const S=d.seo,box=$("seo");if(!S||!S.cur){box.innerHTML='<p class="note">'+(S?"אין עדיין נתוני חיפוש.":"Search Console לא ענה.")+"</p>"}else{
const qs=S.queries||[],ps=x=>n(x),X=d.metrics&&d.metrics.index;
const TB=(heads,rows)=>rows.length?'<table class="t"><thead><tr>'+heads.map((h,i)=>"<th"+(i?' class="n"':"")+">"+h+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>'<tr><td class="w">'+r[0]+"</td>"+r.slice(1).map(x=>'<td class="n">'+x+"</td>").join("")+"</tr>").join("")+"</tbody></table>":'<p class="note" style="margin:0">אין נתונים</p>';
const dd=(S.days||[]).slice(-28),mx=Math.max(1,...dd.map(x=>x[1]));
box.innerHTML="<h4>כניסות מגוגל לפי יום, 28 ימים</h4>"+'<svg class="spark" viewBox="0 0 280 60" role="img" aria-label="כניסות מגוגל לפי יום">'+dd.map((x,i)=>{const h=x[1]?Math.max(3,x[1]/mx*52):0;return '<rect x="'+(i*10+1)+'" y="'+(56-h)+'" width="7" height="'+h+'" rx="1.5"/>'}).join("")+"</svg>"+'<div class="axis"><span>'+(dd[0]?dm(dd[0][0]):"")+"</span><span>"+(dd.length?dm(dd[dd.length-1][0]):"")+"</span></div>"
+"<h4>הדפים שלנו בגוגל</h4>"+(X?'<ul class="kv"><li><span>מופיעים בגוגל</span><b>'+n(X.indexed)+"</b></li><li><span>גוגל ראה ועוד לא הכניס לתוצאות</span><b>"+n(X.crawledNotIndexed)+"</b></li><li><span>נבדקו בסך הכול</span><b>"+n(X.inspected)+"</b></li></ul>":'<p class="note" style="margin:0">אין נתון</p>')
+"<h4>מה חיפשו בגוגל כשהופענו (28 ימים)</h4>"+TB(["חיפוש","נכנסו","הופענו","מקום ממוצע"],qs.slice().sort((a,b)=>b[1]-a[1]||b[2]-a[2]).slice(0,10).map(r=>[esc(r[0]),n(r[1]),n(r[2]),ps(r[4])]))
+"<h4>חיפושים שקרובים לעמוד הראשון</h4>"+TB(["חיפוש","הופענו","מקום ממוצע"],qs.filter(r=>r[4]>=8&&r[4]<=20&&r[2]>=3).sort((a,b)=>b[2]-a[2]).slice(0,8).map(r=>[esc(r[0]),n(r[2]),ps(r[4])]))
+"<h4>הדפים שגוגל הציג (28 ימים)</h4>"+TB(["דף","נכנסו","הופענו"],(S.pages||[]).slice(0,8).map(r=>[PG(r[0]),n(r[1]),n(r[2])]))
+'<p class="note">נכנסו: לחצו על התוצאה ונכנסו לאתר. הופענו: כמה פעמים הופענו בתוצאות החיפוש. מקום ממוצע: המקום שלנו בתוצאות, כש-1 עד 10 הם העמוד הראשון.</p>'
+(S.sitemaps&&S.sitemaps.some(r=>r.errors||r.warnings)?'<p class="note">במפת האתר יש שגיאות או אזהרות. אני בודק ומתקן בסקירה השבועית.</p>':"")}}

// drawer: agent news
{const tm=t=>new Date(t).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"});
$("fl").innerHTML=(d.flashes||[]).slice(0,12).map(f=>'<li><span class="ft">'+dm(new Date(f.t).toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}))+" "+tm(f.t)+'</span><span><span class="lv '+(f.l==="alert"||f.l==="wait"?"alert":"")+'">'+(f.l==="alert"||f.l==="wait"?"●":"○")+"</span> <b>"+esc(FK[f.k]||f.k)+":</b> "+esc(String(f.x||"").replace(/\\s*פירוט:[\\s\\S]*$/,""))+(f.u&&/^https:\\/\\//.test(f.u)?' <a href="'+esc(f.u)+'" target="_blank" rel="noopener">קישור</a>':"")+"</span></li>").join("")||'<li><span class="note">אין מבזקים עדיין.</span></li>'}

// drawer: what changed by itself (autopilot): each zone's mode, then the latest changes and would-be changes
window.LVD=d;renderCal();
{const A=d.auto,ZN={A:"לוח החלטות (בדיקות בזמנים קבועים)",B:"שיווק ותוכן",C:"ניסויי ניסוח",D:"הודעות באפליקציה",E:"סידור המסך",SEO:"SEO"},MD={on:["ok","פועל"],observe:["wait","בתצפית, לא משנה"],off:["cal","כבוי"]},RS={kept:"נשאר",reverted:"הוחזר",pending:"בבדיקה"};
$("auto").innerHTML=!A?'<p class="note" style="margin:0">אין עדיין יומן שינויים.</p>':"<h4>מצב כל אזור</h4>"+'<ul class="kv">'+Object.keys(ZN).map(z=>{const m=MD[(A.modes||{})[z]]||MD.off;return "<li><span>"+ZN[z]+"</span><b>"+chip(m[0],z==="E"&&(A.modes||{})[z]!=="on"?"לא אושר עדיין":m[1])+"</b></li>"}).join("")+"</ul>"
+"<h4>שינויים אחרונים</h4>"+((A.rows||[]).length?'<ul class="kv fl">'+A.rows.slice(0,12).map(r=>'<li><span class="ft">'+(r.d?dm(r.d):"")+"</span><span><b>"+esc(ZN[r.z]||r.z||"")+":</b> "+(r.m==="observe"?"היה משנה: ":r.m==="on"?"שינה: ":"")+esc(r.x||"")+(RS[r.r]?' <span class="note">('+RS[r.r]+")</span>":"")+"</span></li>").join("")+"</ul>":'<p class="note" style="margin:0">עוד לא היו שינויים.</p>')
+'<p class="note">בתצפית: הבוט רק רושם מה היה משנה, ולא משנה כלום. כל שינוי נבדק אחרי שבוע, ומוחזר לבד אם המדד שלו ירד. המספרים עצמם נשמרים ביומן הפרטי.'+(A.at?" עודכן "+dm(String(A.at).slice(0,10))+".":"")+"</p>"}

// drawer: technical
{const fk=W&&W.fails?W.fails[0]:null;
const li=(l,v)=>"<li><span>"+l+"</span><b>"+v+"</b></li>";
$("tec").innerHTML="<h4>בדיקות שלא החזירו תוצאה, לפי סיבה ("+rng(W&&W.W)+")</h4>"+(fk?'<ul class="kv">'+(Object.entries(fk).sort((a,b)=>b[1]-a[1]).map(e=>li(KIND[e[0]]||esc(e[0]),n(e[1]))).join("")||li("אין","0"))+"</ul>":'<p class="note" style="margin:0">אין נתון</p>')
+'<p class="note">'+(H.att!=null?"מתוך "+n(H.att)+" ניסיונות בדיקה. בתקינות השירות נספרות רק שתי סיבות: משרד התחבורה לא ענה, ולא התקבלה תשובה. מספר שהוקלד לא נכון אינו תקלה.":"")+"</p>"
+"<h4>עוד סימנים טכניים השבוע</h4>"+'<ul class="kv">'+(()=>{const c=SL5&&SL5.c,p=SL5&&SL5.p,hi=c&&c.k>=50&&c.p>10;return "<li><span>בדיקות איטיות (יותר מ-5 שניות)<small>"+(c?"מתוך "+n(c.k)+" בדיקות. יותר מ-10 שניות: <bdi>"+n1(c.p10)+"%</bdi> מהבדיקות."+(p?" בשבוע הקודם: <bdi>"+n1(p.p)+"%</bdi> יותר מ-5 שניות.":"")+" דורש תשומת לב מעל 10%.":"אין נתון על משך הבדיקות")+"</small></span><b>"+(hi?chip("warn","מעל 10%")+" ":"")+(c?n1(c.p)+"%":"-")+"</b></li>"})()+[["בדיקות שבוטלו באמצע","lookup_abort"],["קריסות של האפליקציה","app_exception"],["חיפושי דגם בלי תוצאה","search_no_result"]].map(x=>li(x[0],ev?n(ge(E0,x[1])):"-")).join("")+"</ul>"
+"<h4>אזור הזמן של גוגל אנליטיקס</h4>"+'<p class="note" style="margin:0">'+(!d.gaTz?"לא נבדק":d.gaTz.ok?stl(d.gaTz)+(d.gaTz.tz==="Asia/Jerusalem"?"שעון ישראל, כמו שהמסך מניח ✓":"<b>"+esc(d.gaTz.tz||"לא ידוע")+"</b>: לא שעון ישראל, ולכן ימים ושבועות במסך נחתכים בשעה אחרת. אפשר לשנות ב-Analytics, בהגדרות הנכס."):"לא נבדק: "+(/not been used|disabled/i.test(d.gaTz.why||"")?"צריך להפעיל את Google Analytics Admin API בפרויקט של חשבון השירות. ":"")+'<bdi dir="ltr">('+esc(whyT(d.gaTz.why))+")</bdi>")+"</p>"
+"<h4>דוחות Google Play (התקנות)</h4>"+'<p class="note" style="margin:0">'+(PS?stl(d.stats)+"מחובר. היום האחרון שגוגל מסרה: "+dm(PS.last)+".":!d.stats?"לא נבדק":d.stats.why==="no bucket"?"לא מחובר עדיין: חסר שם הדלי של הדוחות. עד אז מספר המכשירים מחושב מגוגל אנליטיקס בלבד.":"לא מחובר עדיין"+(/^40[13]/.test(d.stats.why||"")?": לחשבון השירות אין עדיין הרשאה להוריד דוחות. צריך הרשאה ברמת החשבון ב-Play Console, והיא יכולה להיכנס לתוקף רק אחרי עד 48 שעות.":/^404/.test(d.stats.why||"")?": לא נמצאו דוחות התקנות. כדאי לבדוק את שם הדלי.":".")+' <bdi dir="ltr">('+esc(whyT(d.stats.why))+")</bdi>")+"</p>"
+"<h4>Play Console</h4>"+'<p class="note" style="margin:0">'+(d.release?d.release.ok?stl(d.release)+"מחובר. מצב הגרסאות בחנות נקרא משם.":"לא מחובר עדיין"+(/not been used|disabled/i.test(d.release.why||"")?": צריך להפעיל את Google Play Android Developer API בפרויקט של חשבון השירות ב-Google Cloud.":/permission|^40[13]/i.test(d.release.why||"")?": לחשבון השירות אין עדיין הרשאת צפייה באפליקציה ב-Play Console.":".")+' <bdi dir="ltr">('+esc(whyT(d.release.why))+")</bdi>":"לא נבדק")+"</p>"
+"<h4>מקורות נתונים</h4>"+'<ul class="kv">'+(Object.entries(d.errors||{}).map(e=>li(esc(e[0]),'<span style="font-weight:400">'+esc(whyT(e[1]))+"</span>")).join("")||li("כל המקורות ענו","✓"))+"</ul>"}

$("build").textContent="גרסה "+(d.build||"");
}

async function go(){const meta=$("meta");try{const r=await fetch("/live/data",{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(35e3):undefined});if(!r.ok)throw r.status;const d=await r.json();window.lastD=d;render(d);
const tz={timeZone:"Asia/Jerusalem"},tm=(new Date(d.at).toLocaleDateString("en-CA",tz)!==new Date().toLocaleDateString("en-CA",tz)?new Date(d.at).toLocaleDateString("he-IL",{...tz,day:"numeric",month:"numeric"})+" ":"")+new Date(d.at).toLocaleTimeString("he-IL",{...tz,hour:"2-digit",minute:"2-digit"});
meta.className="meta"+(d.stale||d.late?" stale":"");meta.innerHTML='<span class="dot"></span>'+(d.late?"נתונים מ-"+tm+": השרת לא ענה בזמן, ננסה שוב בעוד דקה":d.stale?"נתונים ישנים מ-"+tm+", גוגל הגביל זמנית את מספר הבקשות":"עודכן "+tm)}
catch(e){meta.className="meta stale";meta.innerHTML='<span class="dot"></span>'+(e===504?"השרת לא ענה בזמן, ננסה שוב בעוד דקה":"אין חיבור")+(window.lastD?". מוצגים הנתונים האחרונים":"")}}
document.addEventListener("click",e=>{const a=e.target.closest("[data-open]");if(a){const el=$(a.dataset.open);if(el){e.preventDefault();el.open=true;el.scrollIntoView({behavior:"smooth",block:"start"});el.classList.remove("hit");void el.offsetWidth;el.classList.add("hit");setTimeout(()=>el.classList.remove("hit"),1800)}return}
const tr=e.target.closest("tr[data-ev]");if(tr&&!e.target.closest("a")){const nx=tr.nextElementSibling;if(nx&&nx.classList.contains("skr")){nx.remove();return}const D=window.lastD,Wk=D&&D.weekly,o=Wk&&Wk.e28&&Wk.e28[tr.dataset.ev];if(!o)return;const r=document.createElement("tr");r.className="skr";r.innerHTML='<td colspan="3">'+spark28(o,Wk.M)+"</td>";tr.after(r);return}
// phones: a tile or a health cell shows its chart and lines on a tap
const k=e.target.closest(".kpi,.hc");if(k&&!e.target.closest("a")&&matchMedia("(max-width:560px)").matches)k.classList.toggle("open")});
// the top line on its own every 30 seconds; when the screen comes back (phone unlocked, tab reopened) everything at once, not at the next tick
function onl(o,stale,at){const e=$("onl");if(!o){if(!window.lastOnl)e.hidden=true;return}window.lastOnl=o;e.hidden=false;const tm=at?new Date(at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"}):"";e.innerHTML='<span><i class="pd"></i> מחוברים עכשיו:</span><span><b>'+o.app.toLocaleString("he-IL")+"</b> באפליקציה</span><span><b>"+o.web.toLocaleString("he-IL")+'</b> באתר</span><small>5 הדקות האחרונות'+(stale?", נתון אחרון שנשמר":"")+(tm?" · "+tm:"")+"</small>"}
async function now(){try{const r=await fetch("/live/now",{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(15e3):undefined});if(!r.ok)return;const j=await r.json();onl(j.online,j.stale,j.at)}catch(e){}}
let lastGo=Date.now();const tick=()=>{if(document.hidden)return;if(Date.now()-lastGo>=59e3){lastGo=Date.now();go()}else now()};
go();setInterval(tick,30000);document.addEventListener("visibilitychange",()=>{if(!document.hidden){lastGo=Date.now();go()}});
// the tasks and the calendar (Dudu 26.10): what needs Dudu first, a "בוצע" button that also reaches Claude, the bots' own plans folded
const calLocal={};
function renderCal(){const d=window.LVD||{},C=d.cal,box=$("calb");if(!box)return;if(!C){box.innerHTML='<p class="note">היומן עוד לא זמין.</p>';$("cals").textContent="";return}
const done=Object.assign({},d.calDone||{});for(const k in calLocal){if(calLocal[k])done[k]=calLocal[k];else delete done[k]}
const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"}),DN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"];
const days=x=>Math.round((Date.parse(x+"T12:00:00Z")-Date.parse(today+"T12:00:00Z"))/864e5);
const when=o=>{if(!o.d)return "אפשר כבר עכשיו";const x=new Date(o.d+"T12:00:00Z"),n=days(o.d),dm=x.getUTCDate()+"."+(x.getUTCMonth()+1)+(o.d.slice(0,4)!==today.slice(0,4)?"."+o.d.slice(2,4):"");return (n===0?"היום":n===1?"מחר":"יום "+DN[x.getUTCDay()]+" "+dm)+(o.t?" ב-"+o.t:"")};
const gcal=o=>{const st=o.d.replace(/-/g,"")+(o.t?"T"+o.t.replace(":","")+"00":""),en=o.t?(()=>{const m=+o.t.slice(0,2)*60+ +o.t.slice(3)+30;return o.d.replace(/-/g,"")+"T"+String(Math.floor(m/60)%24).padStart(2,"0")+String(m%60).padStart(2,"0")+"00"})():(()=>{const x=new Date(o.d+"T12:00:00Z");x.setUTCDate(x.getUTCDate()+1);return x.toISOString().slice(0,10).replace(/-/g,"")})();
return "https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("לוחית: "+o.what)+"&dates="+st+"/"+en+"&ctz=Asia/Jerusalem&details="+encodeURIComponent((o.ask?o.ask+" ":"")+"https://luchit.app/live")};
const all=[...(C.open||[]),...(C.items||[]).filter(o=>o.d>=today)],mine=all.filter(o=>o.me&&o.id&&!done[o.id]).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1);
const soon=mine.filter(o=>!o.d||days(o.d)<=7),later=mine.filter(o=>o.d&&days(o.d)>7),bots=(C.items||[]).filter(o=>!o.me&&o.d>=today).sort((x,y)=>(x.d+x.t)<(y.d+y.t)?-1:1),fin=all.filter(o=>o.id&&done[o.id]);
const task=o=>'<li class="tk"><div class="tw"><b>'+esc(o.what)+"</b>"+(o.ask?'<span class="ca">'+esc(o.ask)+"</span>":"")+'<span class="co">'+(o.d&&days(o.d)<=1?'<b class="due">'+when(o)+"</b>":when(o))+" · "+esc(o.owner)+'</span></div><div class="tb"><button type="button" class="okb" data-done="'+o.id+'">✓ בוצע</button>'+(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+"</div></li>";
const fold=(t,n,inner)=>n?'<details class="dr"><summary>'+t+" ("+n+")</summary>"+inner+"</details>":"";
$("cals").textContent=soon.length?(soon.length===1?"משימה אחת מחכה לך עכשיו או השבוע":soon.length+" משימות מחכות לך עכשיו או השבוע"):"שום דבר לא מחכה לך השבוע";
box.innerHTML=(soon.length?'<ul class="tks">'+soon.map(task).join("")+"</ul>":'<p class="note">אין משימות שלך השבוע.</p>')
+fold("המשימות שלך בהמשך",later.length,'<ul class="tks">'+later.map(task).join("")+"</ul>")
+fold("מה הבוטים עושים לבד, בלי שצריך אותך",bots.length,'<ul class="bl">'+bots.map(o=>"<li><span>"+when(o)+"</span>"+esc(o.what)+' <span class="co">'+esc(o.owner)+"</span></li>").join("")+"</ul>")
+fold("מה קורה כל שבוע",(C.weekly||[]).length,'<ul class="bl">'+(C.weekly||[]).map(o=>"<li><span>"+esc(o.when)+"</span>"+esc(o.what)+' <span class="co">'+esc(o.owner)+"</span></li>").join("")+"</ul>")
+fold("סימנת שבוצע",fin.length,'<ul class="bl">'+fin.map(o=>"<li><s>"+esc(o.what)+'</s> <button type="button" class="un" data-undo="'+o.id+'">ביטול</button></li>').join("")+"</ul>")
+(C.at?'<p class="note">הרשימה עודכנה '+new Date(C.at).toLocaleString("he-IL",{timeZone:"Asia/Jerusalem",day:"numeric",month:"numeric",hour:"2-digit",minute:"2-digit"})+".</p>":"")}
{const x=$("calx"),K="lv-cal-open";try{if(localStorage.getItem(K)==="0")x.open=false}catch(e){}x.addEventListener("toggle",()=>{try{localStorage.setItem(K,x.open?"1":"0")}catch(e){}});
$("cal").addEventListener("click",async e=>{const b=e.target.closest("[data-done],[data-undo]");if(!b)return;const id=b.getAttribute("data-done")||b.getAttribute("data-undo"),on=b.hasAttribute("data-done");b.disabled=true;
try{const r=await fetch("/live/cal",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:id,done:on})});if(!r.ok)throw r.status;calLocal[id]=on?new Date().toISOString():null;renderCal()}catch(err){b.disabled=false;b.textContent="לא נשמר, לנסות שוב"}})}
{const hb=$("hb"),HK="lv-help",set=on=>{document.body.classList.toggle("hp",on);hb.setAttribute("aria-pressed",on?"true":"false");hb.textContent=on?"בלי הסברים":"הסבר"};
hb.addEventListener("click",()=>{const on=!document.body.classList.contains("hp");set(on);try{localStorage.setItem(HK,on?"1":"0")}catch(e){}});let on=true;try{on=localStorage.getItem(HK)!=="0"}catch(e){}set(on)}
</script></body></html>`;

// /live/data answers within 25 s whatever an outside call does: on time = fresh data, kept as the last good answer (this isolate, and this
// data centre's cache for a new isolate); late or failed = that last good answer marked late, which the page shows with its time, or a
// 504 when there is none. On 20.10 one hung call kept every load of the screen on "loading" for two hours.
// the live goals as the page shows them: the state from KV (a proposal answered or the switch moved is applied here first), and why the last
// weekly run failed, if it did
// the first revenue line (decision (c), 20.11, strategy spec 22.11): who pays and the monthly ILS are entered by hand in KV lv:rev until a
// payment provider exists ({"paying":0,"ils":0,"y":<amount>,"keys":0,"active":0,"at":"YYYY-MM-DD","note":"one free line on where it stands"}), and so is y, the monthly amount Dudu
// set for 31.3, which stays out of this public code. Codes sent and dealers active this week are entered there too until the dealer beta
// sends dk on main; then they move to GA4 (dk) and dk is registered in analytics/ga4-admin.json.
async function revForPage(env) {
  let kv = null; try { kv = env.ALERTS ? await env.ALERTS.get("lv:rev", "json") : null; } catch {}
  const num = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0, cnt = v => v == null || v === "" ? null : num(v);
  return { paying: num(kv && kv.paying), ils: num(kv && kv.ils), y: num(kv && kv.y) || null, at: kv && kv.at || null, keys: cnt(kv && kv.keys), active: cnt(kv && kv.active), note: cut(kv && kv.note, 160) };
}
async function goalsForPage(env) {
  try { const st = await goalsTick(env, { week: false }), err = await env.ALERTS.get(GOALS_ERR, "json").catch(() => null);
    const v = st ? gView(st, ilDay(Date.now())) : null; return v ? { ...v, err: err ? err.why : null } : err ? { err: err.why } : null; } catch { return null; }
}
const DEADLINE = 25e3, LAST = "https://luchit.app/live/_last";
let lastGood = null;
// a new isolate starts from the data centre's copy of the last good answer: a part Google fails to send keeps its last numbers, as it already
// does within one isolate (keep() and the quota fallback), and a late answer has something to show. The weekly and SEO parts check their own
// window before they use it; the rest only from a copy of the same Israel day, since the daily parts carry no date of their own. 13.11: with
// Google failing, a new isolate showed empty cards.
async function seedFromCopy() {
  if (lastGood || cache) return;
  try {
    const r = await caches.default.match(LAST), o = r ? await r.json() : null; if (!o) return;
    if (!weekly && o.weekly) weekly = o.weekly; if (!seo && o.seo) seo = o.seo;
    if (!o.at || ilDay(Date.parse(o.at)) !== ilDay(Date.now())) return;
    lastGood = o; cache = o; if (!daily && o.daily) daily = o.daily;
  } catch {}
}
async function liveData(env, ctx) {
  let timer, failed = false;
  await seedFromCopy();
  const work = (async () => ({ ...(await collect(env)), flashes: (await getFlashes()).slice(0, 15), metrics: slimMetrics(await getMetrics()), auto: slimAuto(await getAuto()), cal: livePubs(slimCal(await getCal()), await getQueue(), queueOk), calDone: await calDone(env), acts: await actsGet(env), goals: await goalsForPage(env), rev: await revForPage(env) }))();
  const late = new Promise(r => { timer = setTimeout(() => r(null), DEADLINE); });
  const d = await Promise.race([work.catch(() => { failed = true; return null; }), late]);
  clearTimeout(timer);
  if (d) {
    lastGood = d;
    ctx?.waitUntil?.(caches.default.put(LAST, new Response(JSON.stringify(d), { headers: { "content-type": "application/json", "cache-control": "max-age=172800" } })).catch(() => {}));
    return json(d);
  }
  // late: the work goes on after this answer and, when it ends, becomes the last good answer, so the screen's next try (a minute later) has
  // fresh numbers. Until 13.11 a late answer was thrown away, and while Google stayed slow no load ever got past "loading".
  ctx?.waitUntil?.(work.then(x => { if (!x) return; lastGood = x; return caches.default.put(LAST, new Response(JSON.stringify(x), { headers: { "content-type": "application/json", "cache-control": "max-age=172800" } })); }).catch(() => {}));
  let keep = lastGood;
  if (!keep) try { const r = await caches.default.match(LAST); keep = r ? await r.json() : null; } catch {}
  return keep ? json({ ...keep, late: true }) : failed ? json({ error: "unavailable" }, 502) : json({ error: "timeout" }, 504);
}

// the new screen (3.11.2026, spec in the measurement thread): one registry of metrics with their definitions, sources and owners, one status engine,
// three lenses (CEO, division, department) and a drill-down panel, reading the same /live/data. Served at /live (and /live/v2) since Dudu's second "שחרר" of 3.11.2026; the old
// page stays at /live/v1 for a while. String.raw keeps the page's backslashes as written; the page holds no backtick and no "${".
const PAGE2 = String.raw`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light dark"><title>לוחית · מצב העסק</title><link rel="icon" href="https://luchit.app/icon-192.png"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;600;700;800&family=IBM+Plex+Mono:wght@600;700&display=swap">
<style>
:root{--bg:#F3F4F2;--card:#FFFFFF;--line:#E2E5E3;--fg:#1A1D21;--muted:#4A525C;--muted2:#5B6470;--soft:#F7F8F7;--soft2:#EEF0F2;--plate:#F6C945;--app:#2A78D6;--site:#EB6834;--aqua:#1BAF7A;--prev:#C9CDCB;--ok:#1B7F3B;--ok-bg:#E6F4EA;--warn:#8A5B00;--warn-bg:#FFF3D6;--bad:#A8271F;--bad-bg:#FBE9E7;--nt:#4A525C;--nt-bg:#EEF0F2;--link:#1A4F8A;--decide:#FFF8E1;--ink-on-plate:#1A1D21;--shade:rgba(26,29,33,.28)}
@media(prefers-color-scheme:dark){:root{--bg:#0F1316;--card:#171C21;--line:#2A3139;--fg:#E8ECEF;--muted:#B6BEC7;--muted2:#A3ACB6;--soft:#1D2329;--soft2:#242B32;--plate:#F6C945;--app:#6FA3EE;--site:#F0865E;--aqua:#3FC495;--prev:#4A535C;--ok:#6FCB97;--ok-bg:#15281E;--warn:#E3A957;--warn-bg:#2B2316;--bad:#F2908A;--bad-bg:#2F1C1C;--nt:#B6BEC7;--nt-bg:#242B32;--link:#8FB4EC;--decide:#2A2612;--shade:rgba(0,0,0,.5)}}
[hidden]{display:none!important}*{box-sizing:border-box}html{direction:rtl}body{margin:0;background:var(--bg);color:var(--fg);font-family:Arial,"Arial Hebrew","Liberation Sans",Helvetica,sans-serif;font-variant-numeric:tabular-nums;line-height:1.45;font-size:14px;text-align:right}
h1,h2,h3,h4,p,ul,ol{margin:0}a.card,a.q{text-decoration:none;color:inherit}ul,ol{padding:0;list-style:none}a{color:var(--link)}button{font-family:inherit;font-size:inherit;color:inherit}
.top{background:var(--card);border-bottom:1px solid var(--line);padding:10px 20px;display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;position:sticky;top:0;z-index:5}
.brand{display:flex;align-items:center;gap:10px}.brand .pl{display:inline-block;background:var(--plate);color:var(--ink-on-plate);border:2px solid #1A1D21;border-radius:5px;padding:1px 9px;font-weight:700;font-size:15px;letter-spacing:1px}.brand h1{font-size:16px;font-weight:700}
.seg{display:flex;gap:3px;background:var(--soft2);border-radius:999px;padding:3px}.seg button,.seg a{border:0;background:transparent;color:var(--fg);border-radius:999px;padding:6px 13px;cursor:pointer;text-decoration:none;white-space:nowrap;font-size:14px}.seg .on{background:var(--fg);color:var(--card);font-weight:700}
.meta{color:var(--muted);font-size:13px;display:flex;align-items:center;gap:6px}.meta .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--nt)}.meta.stale{color:var(--warn)}.meta.stale .dot{background:var(--warn)}
.onl{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}.onl b{color:var(--fg)}.onl .pd{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok)}
.hr{margin-inline-start:auto;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
main{max-width:1320px;margin:0 auto;padding:16px 20px 32px;display:flex;flex-direction:column;gap:14px}
.crumb{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;color:var(--muted);font-size:13px}.crumb a{color:var(--link);text-decoration:none}.crumb b{color:var(--fg)}
.tabs{display:flex;flex-wrap:wrap;gap:6px}.tabs a{display:inline-flex;align-items:center;gap:8px;text-decoration:none;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:13px}.tabs a.on{border-color:var(--fg);font-weight:700}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:0;display:flex;flex-direction:column;gap:10px}
.card h2{font-size:15px;font-weight:700}.ch{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px 12px}.ch small,.win{color:var(--muted);font-size:13px;font-weight:400}
.g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.span2{grid-column:span 2}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:2px 9px;font-size:13px;font-weight:700;white-space:nowrap;background:var(--sb);color:var(--s)}.chip i{font-style:normal}
.s-ok{--s:var(--ok);--sb:var(--ok-bg)}.s-warn{--s:var(--warn);--sb:var(--warn-bg)}.s-bad{--s:var(--bad);--sb:var(--bad-bg)}.s-early,.s-nodata,.s-live,.s-ref,.s-wait,.s-cal{--s:var(--nt);--sb:var(--nt-bg)}
.verdict{flex-direction:row;flex-wrap:wrap;align-items:center;gap:10px 16px}.verdict p{font-size:17px;font-weight:700;flex:1 1 380px;min-width:0}.verdict small{color:var(--muted);font-size:13px}
.plate{display:inline-flex;align-items:center;background:var(--plate);color:var(--ink-on-plate);border:3px solid #1A1D21;border-radius:8px;padding:4px 16px;font-size:50px;font-weight:700;line-height:1.05;text-decoration:none}.plate.sm{font-size:40px;padding:3px 14px}
.hero{display:flex;flex-wrap:wrap;align-items:center;gap:12px 26px}.hero .lines{display:flex;flex-direction:column;gap:5px;min-width:0}.hero .split{margin-inline-start:auto;display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--muted)}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;vertical-align:middle;margin-inline-end:6px}.sw.app{background:var(--app)}.sw.site{background:var(--site)}.sw.prev{background:var(--prev)}.sw.aqua{background:var(--aqua)}.sw.goal{width:14px;height:0;border-top:2px solid var(--fg)}
.up{color:var(--ok);font-weight:700}.down{color:var(--bad);font-weight:700}.flat{color:var(--muted)}
.bars{position:relative;direction:ltr;border-bottom:1px solid var(--prev);display:flex;align-items:flex-end;gap:8px;padding:0 2px;height:160px}.bars.sm{height:110px;gap:5px}.bars .b{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;position:relative}.bars .b i{display:block;width:100%;max-width:56px}.bars .b .a{background:var(--app);margin-top:2px}.bars .b .w{background:var(--site);border-radius:4px 4px 0 0}.bars .b .one{border-radius:4px 4px 0 0}.bars .b .g{position:absolute;left:50%;right:auto;width:76px;max-width:none;margin-left:-38px;height:0;border-top:2px solid var(--fg);z-index:1}.bars .b .v{font-size:13px;font-weight:700;margin-bottom:3px}.bars .b .l{position:absolute;top:100%;margin-top:5px;font-size:13px;color:var(--muted);white-space:nowrap}.bars .b.cur .l{color:var(--fg);font-weight:700}.bars+.ax{height:16px}
.lg{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px;color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}.tiles.k5{grid-template-columns:repeat(5,minmax(0,1fr))}.tiles.k4{grid-template-columns:repeat(4,minmax(0,1fr))}.tiles.k3{grid-template-columns:repeat(3,minmax(0,1fr))}
.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:13px 14px 11px;display:flex;flex-direction:column;gap:5px;min-width:0;text-decoration:none;color:inherit;cursor:pointer;text-align:right}.tile:hover{border-color:var(--fg)}.tile .nm{font-size:13px;color:var(--muted)}.tile .bg{font-size:28px;font-weight:700;line-height:1.1}.tile .bg small{font-size:13px;font-weight:400;color:var(--muted)}.tile .dl{font-size:13px}.tile .tg{font-size:13px}.tile .fr{font-size:13px;color:var(--muted2)}
.meter{height:6px;background:var(--soft2);border-radius:999px;overflow:hidden}.meter i{display:block;height:100%;border-radius:999px;background:var(--s)}
.todo{display:flex;flex-direction:column;gap:9px}.todo li{display:flex;flex-direction:column;gap:5px;padding:10px 12px;background:var(--soft);border-radius:10px}.todo li.dec{background:var(--decide)}.todo .tag{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--muted)}.todo .tag b{background:var(--fg);color:var(--card);border-radius:999px;padding:1px 8px;font-size:13px;font-weight:400}.todo .tag .fix{background:var(--bad-bg);color:var(--bad)}.todo .tag .fyi{background:var(--nt-bg);color:var(--nt)}.todo .what{font-weight:700}.todo .btns{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.todo small{color:var(--muted);font-size:13px}
.btn{background:var(--fg);color:var(--card);border:0;border-radius:8px;padding:7px 14px;font-size:13px;cursor:pointer}.btn.sec{background:var(--card);color:var(--fg);border:1px solid var(--prev)}.pch{display:inline-flex;align-items:baseline;gap:10px}.pcb{padding:3px 10px;font-size:13px}.btn:disabled{opacity:.6;cursor:default}.btn.done{background:var(--ok-bg);color:var(--ok);border:1px solid var(--ok-bg)}
.fun{display:flex;flex-direction:column;gap:7px;min-width:0}.fun h4{font-size:13px}.fr{display:flex;align-items:center;gap:10px}.fr span{width:132px;font-size:13px;flex:none}.fr .bb{flex:1;height:20px;background:var(--soft2);border-radius:4px;overflow:hidden;position:relative}.fr .bb i{display:block;height:100%;background:var(--c);opacity:.85}.fr .bb i.p{position:absolute;top:0;left:0;height:100%;background:transparent;border-left:2px solid var(--muted)}.fr b{width:60px;text-align:left;flex:none;direction:ltr}.fr .pc{width:56px;font-size:13px;color:var(--muted);flex:none}
.rows{display:flex;flex-direction:column;gap:8px}.row{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:inherit}.row:hover{border-color:var(--fg)}.row .h{display:flex;justify-content:space-between;align-items:center;gap:8px}.row small{color:var(--muted);font-size:13px}
.qs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.q{display:flex;flex-direction:column;gap:6px;padding:12px;background:var(--soft);border-radius:10px}.q small{font-size:13px;color:var(--muted)}.q .chip{align-self:flex-start}
.kv{display:flex;flex-direction:column;gap:5px;font-size:13px}.kv li{display:flex;justify-content:space-between;gap:10px;border-bottom:1px solid var(--soft2);padding-bottom:4px}.kv li span{min-width:0}.kv li small{display:block;color:var(--muted);font-size:13px}.kv li b{text-align:left;direction:ltr;white-space:nowrap}
.note{font-size:13px;color:var(--muted)}.help{font-size:13px;color:var(--muted);background:var(--soft);border-radius:8px;padding:8px 10px}
table.t{border-collapse:collapse;width:100%;font-size:13px}.t th{text-align:right;color:var(--muted);font-weight:400;font-size:13px;padding:5px 6px;border-bottom:1px solid var(--prev)}.t td{padding:6px 6px;border-bottom:1px solid var(--soft2);vertical-align:top}.t td.n,.t th.n{text-align:left;direction:ltr;white-space:nowrap}.t td.w{min-width:120px}.tw{overflow-x:auto}
.foot{color:var(--muted2);font-size:13px;display:flex;flex-wrap:wrap;gap:6px 18px}
.shade{position:fixed;inset:0;background:var(--shade);z-index:20}.panel{position:fixed;top:0;bottom:0;right:0;width:min(640px,100%);background:var(--card);box-shadow:-10px 0 28px rgba(0,0,0,.22);z-index:21;overflow-y:auto;display:flex;flex-direction:column}
.ph{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--line);padding:14px 20px 12px;display:flex;flex-direction:column;gap:10px;z-index:2}.ph h2{font-size:19px}.ph .r1{display:flex;align-items:flex-start;gap:12px}.ph .r1 div{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.ph .r2{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pb{padding:16px 20px 28px;display:flex;flex-direction:column;gap:16px}.pb h3{font-size:14px}.pb section{display:flex;flex-direction:column;gap:7px}
.brk{display:flex;align-items:center;gap:8px}.brk span{width:120px;font-size:13px;flex:none}.brk .bb{flex:1;height:14px;background:var(--soft2);border-radius:3px;overflow:hidden}.brk .bb i{display:block;height:100%;background:var(--c)}.brk b{width:48px;text-align:left;direction:ltr;font-size:13px;flex:none}
.tbtn{background:var(--card);color:var(--fg);border:1px solid var(--prev);border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer}
.dots span{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok);margin:0 1px 2px 0;vertical-align:middle;font-size:0}.dots .s-bad{background:var(--bad)}.dots .s-warn{background:var(--warn)}.dots .s-early,.dots .s-nodata{background:var(--prev)}
.lv{color:var(--muted)}.lv.alert{color:var(--bad)}.ft{color:var(--muted);font-size:13px;white-space:nowrap}
.spark{width:100%;height:50px;display:block}.spark rect{fill:var(--app)}.spark .t-site{fill:var(--site)}.axis{display:flex;justify-content:space-between;font-size:13px;color:var(--muted)}
.sec{font-size:15px;font-weight:700;margin-top:4px}
@media(max-width:900px){.g3,.g2{grid-template-columns:1fr}.span2{grid-column:auto}.tiles,.tiles.k5,.tiles.k4{grid-template-columns:repeat(3,minmax(0,1fr))}.qs{grid-template-columns:1fr}}
@media(max-width:700px){body{font-size:13px}.top{padding:8px 12px;gap:8px 12px}.hr{margin-inline-start:0;width:100%;justify-content:space-between}main{padding:10px 12px 24px;gap:10px}.card{padding:12px 13px}.tiles,.tiles.k5,.tiles.k4,.tiles.k3{grid-template-columns:repeat(2,minmax(0,1fr))}.plate{font-size:40px;padding:3px 12px}.bars{height:110px;gap:5px}.fr span{width:96px;font-size:13px}.fr b{width:46px}.fr .pc{width:36px}.panel{width:100%;box-shadow:none}.seg button,.seg a{padding:5px 10px;font-size:13px}.verdict p{font-size:15px}.brk span{width:90px}}
@media(prefers-reduced-motion:no-preference){.panel{animation:in .18s ease-out}@keyframes in{from{transform:translateX(100%)}to{transform:none}}}
.gls{display:flex;flex-direction:column;gap:6px}.gl{background:var(--soft);border-radius:10px;padding:8px 12px}.gl[open]{background:var(--card);outline:1px solid var(--soft2)}.gl>summary{display:grid;grid-template-columns:minmax(0,1.5fr) auto minmax(0,1fr) minmax(0,1fr);gap:4px 10px;align-items:center;cursor:pointer;list-style:none}.gl>summary::-webkit-details-marker{display:none}.gl .nm{font-weight:700;min-width:0}.gl .vv{min-width:0}.gl .vv small,.gl .nw{color:var(--muted);font-size:13px}.gl .nw{min-width:0}.gl .old{display:block;font-size:13px}.lgw .kv{margin-top:8px}.lgw .kv li b{direction:rtl;white-space:normal;text-align:start}.lgw .help{margin-top:6px}.gh{font-size:14px;margin:12px 0 6px}.gsw{margin-top:10px;align-items:center;flex-wrap:wrap}@media(max-width:700px){.gl>summary{grid-template-columns:minmax(0,1fr) auto}.gl .vv,.gl .nw{grid-column:1/-1}}

.top{flex-wrap:wrap;gap:6px 10px;padding-top:8px;padding-bottom:8px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}.top .brand{margin-inline-end:auto}.top .meta.stale{order:9;flex-basis:100%}
.onl i.pd{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--ok)}
.wsel{font:inherit;font-size:14px;color:var(--fg);background:var(--soft2);border:1px solid var(--line);border-radius:999px;padding:6px 10px;max-width:46vw;cursor:pointer}
body{padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}main.narrow{max-width:760px}
.btm{position:fixed;left:0;right:0;bottom:0;z-index:6;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));background:var(--card);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)}
.btm a{display:block;text-align:center;padding:11px 4px 12px;color:var(--muted);text-decoration:none;font-size:15px;border-top:3px solid transparent;margin-top:-1px}.btm a.on{color:var(--fg);font-weight:700;border-top-color:var(--fg)}
.verdict .cause{flex-basis:100%;font-size:14px;color:var(--muted)}
.big3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.b3{background:var(--soft);border-radius:10px;padding:12px 6px 10px;display:flex;flex-direction:column;align-items:center;gap:5px;text-align:center;text-decoration:none;color:inherit;min-width:0}.b3:hover{outline:1px solid var(--prev)}
.b3 .bg{font-size:28px;font-weight:700;line-height:1.1}.b3 .nm{font-size:14px;color:var(--muted)}.b3 .chip{white-space:normal;justify-content:center}.b3 small{font-size:13px;color:var(--muted)}
.sb{display:flex;flex-direction:column}.sb>a,.sb>div{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid var(--line);text-decoration:none;color:inherit}.sb>:first-child{border-top:0;padding-top:2px}
.sb .l{display:flex;flex-direction:column;gap:2px;min-width:0}.sb .l b{font-size:15px;font-weight:400}.sb .l small{font-size:13px;color:var(--muted)}.sb .r{display:flex;align-items:center;gap:8px;flex:none}.sb .r .v{font-size:17px;font-weight:700;white-space:nowrap}.sb .r .v small{font-size:13px;font-weight:400;color:var(--muted)}
.dsec{display:flex;flex-direction:column;gap:12px;scroll-margin-top:70px}.dh{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:12px;border-top:2px solid var(--line)}.dh h2{font-size:18px}
.more{display:block;text-align:center;padding:13px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:var(--link);text-decoration:none;font-weight:700}
h2 a{color:inherit;text-decoration:none}.tile .tg{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}.tile .tg small{white-space:nowrap}
@media(max-width:480px){.mw{display:none}.top:has(.onl:not([hidden])) h1{display:none}.b3 .bg{font-size:25px}}
.btm.k3{grid-template-columns:repeat(3,minmax(0,1fr))}
details.gx>summary{list-style:none;cursor:pointer}details.gx>summary::-webkit-details-marker{display:none}
details.gx>summary h2::before,details.gx>summary h3::before{content:"\25C2";display:inline-block;margin-inline-end:7px;color:var(--muted);transition:transform .15s}
details.gx[open]>summary h2::before,details.gx[open]>summary h3::before{transform:rotate(-90deg)}
details.gx>summary.ch{align-items:center}details.gx[open]>summary{margin-bottom:8px}
.gs{display:flex;align-items:center;gap:8px;flex:none}.gs small{color:var(--muted);font-size:13px}
.lnk{display:inline-block;margin-top:10px;color:var(--link);font-weight:700;text-decoration:none;font-size:14px}
.kv li b.rt{direction:rtl}.gnote{font-size:13px;color:var(--muted);margin:0 0 4px}
.dd{border-top:1px solid var(--line);padding-top:10px}.dd>summary h3{display:inline}
.hrow{display:flex;align-items:center;justify-content:space-between;gap:12px;text-decoration:none;color:inherit}.hrow .l{display:flex;flex-direction:column;gap:2px;min-width:0}.hrow .l b{font-size:15px}.hrow .l small{font-size:13px;color:var(--muted)}.hrow .lnk{margin:0;flex:none}
.hv{font-weight:700;margin-inline-start:4px}.dd>summary{list-style:none;cursor:pointer}
@media(prefers-reduced-motion:reduce){details.gx>summary h2::before,details.gx>summary h3::before{transition:none}}
html.v3 .top{background:var(--bg);border:0;padding:12px max(16px,env(safe-area-inset-right,0px)) 0 max(16px,env(safe-area-inset-left,0px));position:static}
html.v3 .brand .pl{background:none;border:0;padding:0;font-size:17px;letter-spacing:0;color:var(--fg)}html.v3 .brand h1{display:none}
main.qm{max-width:520px;gap:0;padding:6px max(16px,env(safe-area-inset-right,0px)) 40px max(16px,env(safe-area-inset-left,0px))}
main.qm .up{color:var(--ok)}main.qm .dn{color:var(--bad)}main.qm .mu{color:var(--muted)}
main.qm .s-bad{--c:var(--bad)}main.qm .s-ok{--c:var(--ok)}main.qm .s-warn{--c:var(--warn)}main.qm .s-nt{--c:var(--nt)}
.qtop{font-size:13px;color:var(--fa);margin:0 0 10px}
.qlead{font-size:23px;line-height:1.3;font-weight:700;margin:0 0 8px;text-wrap:balance}
.qwhy{color:var(--muted);font-size:14.5px;margin:0 0 16px}.qwhy b{color:var(--fg);font-weight:500}
.qroute{position:relative;margin:0 0 6px}.qroute::before{content:"";position:absolute;right:5px;top:22px;bottom:22px;width:2px;background:var(--nt);opacity:.45}
.qst{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto 64px;align-items:center;gap:10px;padding:8px 22px 8px 0;text-decoration:none;color:inherit}
.qst::before{content:"";position:absolute;right:0;top:50%;width:12px;height:12px;margin-top:-6px;border-radius:50%;background:var(--bg);border:2.5px solid var(--c);box-sizing:border-box}.qst.s-bad::before{background:var(--bad)}
.qst .nm{font-size:14.5px;min-width:0}.qst .nm small{display:block;color:var(--fa);font-size:12.5px;line-height:1.3}
.qst .v{text-align:left;font-weight:500;font-size:17px;line-height:1.2;white-space:nowrap}.qst .v small{display:block;font-weight:400;font-size:12px}.qst .v small.up,.qst .v small.dn,.qtb td.d{direction:ltr;unicode-bidi:isolate}
.qsp{width:64px;height:24px;display:block}.qsp polyline{fill:none;stroke:var(--fa);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.qsp circle{fill:var(--fg)}
.qside{border-top:1px solid var(--line);margin-top:8px}
.qrow{display:grid;grid-template-columns:76px minmax(0,1fr) 10px;gap:10px;align-items:baseline;padding:11px 0;border-bottom:1px solid var(--line);text-decoration:none;color:inherit;font-size:14.5px}
.qrow .k{color:var(--muted)}.qrow .go{color:var(--fa)}
.qdot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-left:6px;vertical-align:1px;background:var(--c);flex:none}
.qwait{margin-top:16px}.qwait h2{font-size:14px;font-weight:500;margin:0 0 4px;display:flex;justify-content:space-between;align-items:baseline}.qwait h2 a{font-weight:400;font-size:13.5px;text-decoration:none}
.qwi{display:grid;grid-template-columns:76px minmax(0,1fr);gap:10px;padding:5px 0;font-size:14px;text-decoration:none;color:inherit}.qwi>span:last-child{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.qwi .t{color:var(--link);font-weight:500}
.qback{display:inline-block;font-size:14px;margin:2px 0 12px;text-decoration:none}
.qdt{font-size:14px;color:var(--muted);margin:0}
.qbig{font-size:44px;font-weight:700;line-height:1.05;margin:2px 0 4px}.qbig small{font-size:15px;font-weight:400;color:var(--muted);margin-right:6px}
.qchg{font-size:14.5px;margin:0 0 16px}
.qch{width:100%;height:auto;display:block;margin:0 0 4px;direction:ltr}.qch rect{fill:var(--fa)}.qch rect.now{fill:var(--fg)}
.qch text{font-size:11px;fill:var(--fa);font-family:inherit}.qch text.v{fill:var(--muted)}.qch text.in{fill:var(--bg)}.qch line{stroke:var(--bad);stroke-width:1.4;stroke-dasharray:4 3}
.qnote{font-size:13.5px;color:var(--muted);margin:0}
.qsec{font-size:14px;font-weight:500;margin:20px 0 4px}
.qtb{width:100%;border-collapse:collapse;font-size:14px}.qtb td{padding:6px 0;border-bottom:1px solid var(--line)}.qtb td.n{text-align:left;width:56px}.qtb td.d{text-align:left;width:64px;font-size:13px;white-space:nowrap}
.qsub{display:grid;grid-template-columns:minmax(0,1fr) auto 14px;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line);text-decoration:none;color:inherit}
.qsub .l{font-size:14.5px;min-width:0}.qsub .l small{display:block;color:var(--fa);font-size:12.5px}.qsub .r{text-align:left;white-space:nowrap}.qsub .r b{font-weight:500;font-size:16px}.qsub .r small{display:block;font-size:12px;color:var(--muted)}
.qsubs .sb>a,.qsubs .sb>div{border-top:0;border-bottom:1px solid var(--line)}.qsubs .chip{background:none;padding:0;font-weight:500}
.qlnk{display:block;font-size:14px;margin:14px 0 0;text-decoration:none}
.qdet{border-top:1px solid var(--line);margin-top:16px;padding-top:10px;font-size:13.5px;color:var(--muted)}.qdet>summary{cursor:pointer;color:var(--fg);font-weight:500;font-size:14px}.qdet p{margin:6px 0}.qdet .kv{margin-top:8px}
html.v3 main.qm .todo{gap:0;margin-top:6px}html.v3 main.qm .todo li,html.v3 main.qm .todo li.dec{background:transparent;border-radius:0;border-bottom:1px solid var(--line);padding:12px 0}
html.v3 main.qm .todo .tag b{background:none;color:var(--link);padding:0;font-weight:500}html.v3 main.qm .todo .what{font-weight:500}
html.v3 main.qm .card{border:0;border-top:1px solid var(--line);border-radius:0;padding:14px 0 0;margin-top:16px}
html.v3 .foot{border-top:1px solid var(--line);padding-top:12px;margin-top:28px}
html.v3 a:focus-visible,html.v3 button:focus-visible,html.v3 summary:focus-visible{outline:2px solid var(--link);outline-offset:2px;border-radius:4px}
.qtop{display:flex;justify-content:space-between;align-items:center;gap:12px}
.qseg{display:inline-flex;background:var(--soft2);border-radius:999px;padding:3px;gap:2px;flex:none}
.qseg a{padding:6px 16px;border-radius:999px;font-size:14px;line-height:1.2;color:var(--muted);text-decoration:none}
.qseg a[aria-current]{background:var(--bg);color:var(--fg);font-weight:500;box-shadow:0 0 0 1px var(--line)}
.qseg a:focus-visible{outline:2px solid var(--link);outline-offset:1px}
.qbk{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 12px}.qbk .qback{margin:0}
.qfn{display:block;font-size:13px;color:var(--fa);margin-top:6px}
.qtl{list-style:none;margin:0 0 16px;padding:0;font-size:14px;color:var(--muted)}.qtl li{padding:3px 0}.qtl b{color:var(--fg);font-weight:500}
.qtd .qst .v small.mu{color:var(--muted)}
@media(min-width:900px){.qstn>.qbk{grid-column:1/-1;margin-bottom:20px}.qstn .qb .qsec:first-child{margin-top:4px}}
@media(min-width:900px){
html.v3 .top{max-width:1180px;margin:0 auto;padding-top:20px}
main.qm{max-width:1180px;padding-top:8px}
.qhome{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:"top top" "lead lead" "why why" "route route" "side wait";column-gap:56px}
.qtop{grid-area:top}.qlead{grid-area:lead;font-size:32px;margin-bottom:10px}.qwhy{grid-area:why;font-size:17px;max-width:70ch;margin-bottom:28px}
.qroute{grid-area:route;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px;margin:0 0 32px;padding-top:30px}
.qroute::before{right:8px;left:8px;top:5px;bottom:auto;width:auto;height:2px}
.qst{grid-template-columns:minmax(0,1fr);align-content:start;gap:8px;padding:16px 18px 14px;background:var(--soft);border-radius:14px}
.qst::before{top:-30px;right:18px;margin-top:0}
.qst:hover{background:var(--soft2)}
.qst .nm{font-size:15px;font-weight:500}.qst .nm small{font-weight:400;font-size:13px;margin-top:2px}
.qst .v{text-align:right;font-size:30px;font-weight:700}.qst .v small{font-size:14px;font-weight:500;margin-top:2px}
.qst .qsp{width:100%;height:44px}.qst .qsp circle{display:none}
.qside{grid-area:side;margin-top:0;align-self:start}.qrow{grid-template-columns:90px minmax(0,1fr) 10px;padding:14px 0}
.qwait{grid-area:wait;margin-top:0;align-self:start;border-top:1px solid var(--line);padding-top:10px}.qwi{grid-template-columns:90px minmax(0,1fr)}
.qstn{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);column-gap:64px;align-items:start}
.qa{position:sticky;top:16px}.qa .qbig{font-size:64px}.qb .qsec:first-child{margin-top:44px}.qb>.qsubs:first-child,.qb>.qsec:first-child+.qsubs{margin-top:0}
.qtasks{max-width:760px}
}
/* v4 (Dudu 1.12.2026): the לוחית logo, the week's checks on a plate, one card per station with its goal bar and five weeks, the drill in place */
html.v3{--bg:#F3F5F9;--card:#FFFFFF;--line:#E4E8EF;--fg:#161A22;--muted:#5A6272;--muted2:#5F6778;--soft:#F6F8FB;--soft2:#ECEFF4;--prev:#C9CED8;--link:#2350C0;--ok:#1B8048;--ok-bg:#E2F3E9;--warn:#9A6200;--warn-bg:#FFF0D4;--bad:#BF3329;--bad-bg:#FCE7E5;--nt:#5F6778;--nt-bg:#ECEFF4;--decide:#FFF5D1;--fa:#6B7383;--y:#FFC61A;--ys:#FFF5D1;--bs:#E6EDFC;--bm:#9DB5EC;--ink3:#8A92A1;--shadow:0 1px 2px rgba(22,30,50,.05),0 4px 14px rgba(22,30,50,.05)}
@media(prefers-color-scheme:dark){html.v3{--bg:#0F131B;--card:#181E29;--line:#273043;--fg:#ECEFF4;--muted:#A0A9B9;--muted2:#8D97A8;--soft:#1D2431;--soft2:#232B3A;--prev:#3A4558;--link:#8FB0F5;--ok:#5CC98A;--ok-bg:#15301F;--warn:#F0B455;--warn-bg:#33280F;--bad:#F08A80;--bad-bg:#3A1A17;--nt:#8D97A8;--nt-bg:#232B3A;--decide:#2A2612;--fa:#8790A2;--y:#FFC61A;--ys:#3A3013;--bs:#1C2842;--bm:#3D5594;--ink3:#727C8E;--shadow:none}}
html.v3 body{font-family:Assistant,"Segoe UI",Arial,"Arial Hebrew",sans-serif;font-size:15px;line-height:1.45}
.brand .lg{display:none}.brand .bt{display:flex;align-items:center;gap:10px}
html.v3 .top{max-width:1180px;margin:0 auto;padding:18px max(16px,env(safe-area-inset-right,0px)) 2px max(16px,env(safe-area-inset-left,0px));background:transparent;border:0;position:static;display:flex;align-items:center;flex-wrap:wrap;gap:10px 16px}
html.v3 .brand{margin-inline-end:auto;gap:10px}
html.v3 .brand .lg{display:block;width:38px;height:38px;border-radius:10px;flex:none}
html.v3 .brand .bt{display:block}
html.v3 .brand .pl{display:block;background:none;border:0;padding:0;font-size:1.25rem;font-weight:800;line-height:1.1;letter-spacing:-.01em;color:var(--fg)}
html.v3 .brand h1{display:block;font-size:.85rem;font-weight:400;line-height:1.25;color:var(--muted)}
.per:empty{display:none}
html.v3 .qseg{background:var(--card);border:1px solid var(--line);padding:3px}
html.v3 .qseg a{padding:5px 14px;font-size:.92rem}
html.v3 .qseg a[aria-current]{background:var(--fg);color:var(--bg);font-weight:600;box-shadow:none}
html.v3 .meta i.ok,html.v3 .meta .dot{background:var(--ok)}
html.v3 main.qm{max-width:1180px;display:flex;flex-direction:column;gap:18px;padding:12px max(16px,env(safe-area-inset-right,0px)) 40px max(16px,env(safe-area-inset-left,0px))}
.d-home{display:flex;flex-direction:column;gap:18px;font-variant-numeric:tabular-nums;min-width:0}
.d-home a{text-decoration:none;color:inherit}
.d-card{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);min-width:0}
.d-hero{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:22px;align-items:center;padding:22px 24px;position:relative;overflow:hidden}
.d-hero::before{content:"";position:absolute;inset-block:0;inset-inline-start:0;width:6px;background:var(--y)}
.d-wk{font-size:.88rem;color:var(--muted);margin:0 0 4px}
.d-hero h2{font-size:1.75rem;line-height:1.2;margin:0;font-weight:800;text-wrap:balance;letter-spacing:-.01em}
.d-why{margin:8px 0 0;color:var(--muted);font-size:1.02rem;max-width:62ch}.d-why b{color:var(--fg)}
.d-plate-w{display:flex;flex-direction:column;align-items:center;gap:7px}
.d-plate{flex:none;display:flex;direction:ltr;align-items:stretch;background:var(--y);border:3px solid #111;border-radius:9px;overflow:hidden;height:66px;box-shadow:0 2px 0 rgba(0,0,0,.08)}
.d-plate .il{background:#1F4FB4;color:#fff;width:30px;display:flex;flex-direction:column;align-items:center;justify-content:center;font:700 .72rem/1 "IBM Plex Mono",ui-monospace,monospace;gap:3px}
.d-plate .il svg{width:18px;height:13px}
.d-plate .num{font:700 2.45rem/1 "IBM Plex Mono",ui-monospace,monospace;color:#111;padding:0 16px;display:flex;align-items:center;letter-spacing:.02em}
.d-plate-cap{font-size:.88rem;color:var(--muted);text-align:center;margin:0}.d-plate-cap b{color:var(--fg)}
.d-path-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;margin:2px 2px -6px}
.d-path-h h3{margin:0;font-size:1rem;font-weight:700}.d-path-h span{font-size:.85rem;color:var(--muted)}
.d-path{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.d-kpi{display:flex;flex-direction:column;gap:6px;padding:14px 15px 12px;position:relative;transition:transform .15s,border-color .15s}
.d-kpi:hover{transform:translateY(-2px);border-color:var(--bm)}
.d-kpi:focus-visible,.d-home a:focus-visible{outline:2px solid var(--link);outline-offset:2px}
.k-l{font-size:.95rem;font-weight:700;display:flex;align-items:center;gap:7px;line-height:1.25}
.k-ic{width:22px;height:22px;border-radius:7px;background:var(--bs);color:var(--link);display:inline-flex;align-items:center;justify-content:center;flex:none}
.k-ic svg{width:14px;height:14px}
.k-row{display:flex;align-items:baseline;gap:4px 8px;flex-wrap:wrap}
.k-v{font-size:2rem;font-weight:800;letter-spacing:-.02em;line-height:1.05}
.k-u{font-size:.8rem;color:var(--muted)}
.d-home .chip{font-size:.8rem;font-weight:700;padding:1px 8px;border-radius:999px;white-space:nowrap;direction:ltr;unicode-bidi:isolate;background:var(--soft2);color:var(--muted)}
.d-home .chip.dn{background:var(--bad-bg);color:var(--bad)}.d-home .chip.up{background:var(--ok-bg);color:var(--ok)}
.k-goal{display:flex;flex-direction:column;gap:4px}
.d-home .bar{height:6px;border-radius:99px;background:var(--line);overflow:hidden}
.d-home .bar i{display:block;height:100%;border-radius:99px;background:var(--link)}
.d-home .bar.good i{background:var(--ok)}
.k-gt{font-size:.8rem;color:var(--muted)}
.k-sp{height:34px;margin-top:2px;display:block}
.k-sp svg{width:100%;height:100%;display:block;overflow:visible}
.k-sp .sa{fill:var(--bs);opacity:.8}.k-sp .sl{fill:none;stroke:var(--link);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.k-sp .se1{stroke:var(--card);stroke-width:10;stroke-linecap:round}.k-sp .se2{stroke:var(--link);stroke-width:6.5;stroke-linecap:round}
.d-low{display:grid;grid-template-columns:1.25fr 1fr 1.1fr;gap:12px;align-items:start}.d-low.k2{grid-template-columns:1fr 1.25fr}
.d-lc{padding:15px 16px;display:flex;flex-direction:column;gap:10px}
.d-home h3.d-h{margin:0;font-size:1rem;font-weight:700;display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.d-home h3.d-h small,.d-home h3.d-h a{font-weight:400;color:var(--muted);font-size:.82rem}
.d-home h3.d-h a{color:var(--link);font-weight:600}
.mv{display:grid;grid-template-columns:7.4em minmax(0,1fr) 3.4em;gap:8px;align-items:center;font-size:.9rem}
.mv .t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv .tr{height:10px;border-radius:99px;background:var(--bg)}
.mv .tr i{display:block;height:100%;border-radius:99px}
.mv .n{text-align:left;font-weight:700;direction:ltr}
.mv.neg .tr i{background:var(--bad);opacity:.75}.mv.neg .n{color:var(--bad)}
.mv.pos .tr i{background:var(--ok);opacity:.8}.mv.pos .n{color:var(--ok)}
.d-home .tag{font-size:.75rem;font-weight:700;padding:1px 8px;border-radius:999px;margin-inline-start:auto;flex:none}
.d-home .tag.warn{background:var(--warn-bg);color:var(--warn)}.d-home .tag.bad{background:var(--bad-bg);color:var(--bad)}.d-home .tag.ok{background:var(--ok-bg);color:var(--ok)}
.td{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px solid var(--line);font-size:.92rem}
.td:last-of-type{border-bottom:0}
.td .dt{flex:none;background:var(--ys);color:var(--fg);border-radius:8px;padding:2px 8px;font-weight:700;font-size:.8rem;min-width:4.8em;text-align:center;white-space:nowrap}
.td .w{min-width:0}.td .w small{display:block;color:var(--muted);font-size:.8rem}
.d-fresh{margin:2px 0 0;font-size:.8rem;color:var(--fa)}
.d-none{margin:0;color:var(--muted);font-size:.92rem}
.d-crumb{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:.92rem;color:var(--muted)}
.d-home .d-crumb a{color:var(--link);font-weight:600}
.d-dhead{display:grid;grid-template-columns:auto minmax(0,1fr);gap:22px;align-items:center;padding:20px 22px}
.d-big{display:flex;flex-direction:column;gap:6px;align-items:flex-start;padding-inline-end:22px;border-inline-end:1px solid var(--line);min-width:200px}
.d-big .l{font-size:.95rem;font-weight:700;display:flex;gap:7px;align-items:center}
.d-big .v{font-size:3rem;font-weight:800;letter-spacing:-.02em;line-height:1}
.d-big .v small{font-size:.95rem;font-weight:400;color:var(--muted);margin-inline-start:6px;letter-spacing:0}
.d-big .k-goal{width:100%}
.d-ins{margin:0;font-size:1.08rem;line-height:1.5;max-width:62ch}
.d-ins small{display:block;color:var(--muted);font-size:.88rem;margin-top:6px}
.d-ins ul{margin:0;padding:0;list-style:none}.d-ins li{padding:2px 0}.d-ins li b{font-weight:700}
.d-dr{display:grid;grid-template-columns:1.15fr 1fr;gap:12px;align-items:start}
.d-col{display:flex;flex-direction:column;gap:12px;min-width:0}
.d-dr .d-lc{gap:12px}
.wb{position:relative;height:200px;display:flex;align-items:flex-end;gap:12px;padding-bottom:24px;margin-top:6px}
.wb-c{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px;position:relative;min-width:0}
.wb-b{flex:none;display:block;width:100%;max-width:64px;border-radius:7px 7px 3px 3px;background:var(--bm);opacity:.55}
.wb-c.cur .wb-b{background:var(--link);opacity:1}
.wb-v{font-size:.85rem;font-weight:600;color:var(--muted);background:var(--card);padding:0 3px;border-radius:4px;position:relative;z-index:2;white-space:nowrap}
.wb-c.cur .wb-v{color:var(--fg);font-weight:800}
.wb-x{position:absolute;bottom:-22px;font-size:.8rem;color:var(--muted);white-space:nowrap}
.wb-g{position:absolute;left:0;right:0;border-top:1.5px dashed var(--ink3);z-index:1}
.wb-g span{position:absolute;left:0;top:-11px;background:var(--ys);color:var(--fg);font-size:.75rem;font-weight:700;padding:1px 8px;border-radius:999px;white-space:nowrap}
.split{display:flex;height:14px;border-radius:99px;overflow:hidden;gap:2px}.split i{display:block;height:100%}
.split-l{display:flex;justify-content:space-between;font-size:.88rem;color:var(--muted)}.split-l b{color:var(--fg)}
.d-home .qsubs{margin:0}.d-home .qnote{margin:0}
.d-tasks .d-lc>h2{margin:0;font-size:1.35rem;font-weight:800}
.d-tasks .btns a,.d-tasks .card a,.d-tasks summary a{color:var(--link)}
html.v3 main.qm .card{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);padding:15px 16px;margin-top:0}
html.v3 .foot{max-width:1180px;border-top:1px solid var(--line);padding-top:12px;margin-top:10px}
@media(min-width:721px) and (max-width:979px){.d-path{grid-template-columns:repeat(3,minmax(0,1fr))}.d-low{grid-template-columns:1fr 1fr}.d-low:not(.k2)>.d-wt{grid-column:1/-1}}
@media(max-width:720px){
 html.v3 .top{padding-top:14px}
 html.v3 main.qm,.d-home{gap:14px}
 .d-hero{grid-template-columns:1fr;padding:18px 18px 18px 16px;gap:14px}
 .d-hero h2{font-size:1.4rem}
 .d-plate-w{align-items:center;flex-direction:row;gap:12px}
 .d-plate{height:52px}.d-plate .num{font-size:1.9rem;padding:0 12px}
 .d-plate-cap{text-align:right}
 .d-path{grid-template-columns:1fr;gap:8px}
 .d-kpi{display:grid;grid-template-columns:minmax(0,1fr) 92px;grid-template-areas:"l sp" "r sp" "g g";column-gap:12px;row-gap:2px;padding:9px 12px 10px;border-radius:13px}
 .d-kpi .k-l{grid-area:l;font-size:.9rem}.d-kpi .k-row{grid-area:r}.d-kpi .k-goal,.d-kpi .k-gn{grid-area:g}.d-kpi .k-sp{grid-area:sp;height:36px;align-self:center}
 .d-kpi .k-goal{flex-direction:row;align-items:center;gap:8px;margin-top:4px}.d-kpi .k-goal .bar{flex:1;height:5px}.d-kpi .k-goal .k-gt{white-space:nowrap;font-size:.76rem}
 .d-kpi .k-v{font-size:1.45rem}
 .d-path-h span{display:none}
 .d-low,.d-low.k2,.d-dr{grid-template-columns:1fr}
 .d-col{display:contents}.d-dr .o1{order:1}.d-dr .o2{order:2}.d-dr .o3{order:3}.d-dr .o4{order:4}.d-dr .o5{order:5}
 .d-dr{display:flex;flex-direction:column;align-items:stretch}
 .d-dhead{grid-template-columns:1fr;gap:14px;padding:16px}
 .d-big{border-inline-end:0;padding-inline-end:0;border-bottom:1px solid var(--line);padding-bottom:14px;min-width:0;width:100%}
 .d-big .v{font-size:2.5rem}
 .wb{height:170px;gap:8px}
}
@media(prefers-reduced-motion:reduce){.d-kpi{transition:none}.d-kpi:hover{transform:none}}
/* v5 (Dudu 1.12.2026, "לבנות הכול"): today against yesterday, who is online now, state rows, station screens with evidence in place, the tasks screen */
/* the live chip in the header, on every screen but the home */
.lchip{display:inline-flex;align-items:center;gap:6px;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:4px 11px;font-size:.85rem;font-weight:600}
.pulse{width:9px;height:9px;border-radius:50%;background:var(--ok);flex:none;position:relative}
.pulse::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:2px solid var(--ok);opacity:.35}
/* row one of the home: the headline and what is happening now */
.h-top{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(0,1fr);gap:12px;align-items:stretch}
.d-hero.h5{grid-template-columns:minmax(0,1fr) auto;row-gap:14px}
.cmp{display:flex;flex-wrap:wrap;align-items:center;gap:6px 9px;margin-top:9px;font-size:1.02rem}
.cmp small{color:var(--muted);font-size:.9rem;flex-basis:100%}
.d-home .chip.nt{background:var(--soft2);color:var(--muted)}
.cum{grid-column:1/-1;border-top:1px solid var(--line);padding-top:12px}
.cum svg{width:100%;height:92px;display:block;overflow:visible}
.cum .cy{fill:none;stroke:var(--ink3);stroke-width:1.6;stroke-dasharray:4 4}
.cum .ct{fill:none;stroke:var(--link);stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round}
.cum .cd{fill:none;stroke:var(--link);stroke-width:2;stroke-dasharray:2 5;stroke-linecap:round}
.cum .ax{stroke:var(--line);stroke-width:1}
.lg5{display:flex;gap:14px;flex-wrap:wrap;font-size:.8rem;color:var(--muted);margin-top:4px}
.lg5 i{display:inline-block;width:18px;height:0;border-top:2.4px solid var(--link);vertical-align:middle;margin-inline-end:5px}
.lg5 i.y{border-top:1.6px dashed var(--ink3)}.lg5 i.d{border-top:2px dotted var(--link)}
.live{padding:16px 18px;display:flex;flex-direction:column;gap:8px}
.live h3{font-size:.95rem;font-weight:700;display:flex;align-items:center;gap:8px}
.live .n{font-size:3rem;font-weight:800;line-height:1;letter-spacing:-.02em}
.live .s{font-size:.92rem;color:var(--muted)}.live .s b{color:var(--fg)}
.mins{display:flex;align-items:flex-end;gap:2px;height:44px;direction:ltr;margin-top:2px}
.mins span{flex:1;display:flex;flex-direction:column-reverse;gap:1px;height:100%;justify-content:flex-start}
.mins i{display:block;border-radius:2px;background:var(--link)}.mins i.w{background:var(--bm)}
.mins span:empty::after,.mins .z{content:"";display:block;height:2px;border-radius:2px;background:var(--line)}
.mins-x{display:flex;justify-content:space-between;font-size:.74rem;color:var(--fa);direction:ltr}
.live .f{font-size:.8rem;color:var(--fa);margin-top:auto}
.d-home a.more{display:inline-block;align-self:flex-start;padding:0;border:0;border-radius:0;background:none;text-align:start;color:var(--link);font-weight:600;font-size:.88rem}
/* period tag: says when a card's window is not the screen's window */
.ptag{display:inline-block;font-size:.74rem;font-weight:600;color:var(--warn);background:var(--warn-bg);border-radius:6px;padding:0 6px;white-space:nowrap}
.k-gn{font-size:.82rem;color:var(--muted)}
.d-low.l5{grid-template-columns:1.15fr 1fr 1.15fr}
.d-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
/* a state row: a dot with a shape, a sentence, a tag */
.sr{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line)}
.sr:last-child{border-bottom:0}
.sd{width:20px;height:20px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;font-size:.72rem;font-weight:800;margin-top:1px}
.sd.ok{background:var(--ok-bg);color:var(--ok)}.sd.warn{background:var(--warn-bg);color:var(--warn)}.sd.bad{background:var(--bad-bg);color:var(--bad)}.sd.nt{background:var(--soft2);color:var(--muted)}
.sr .x{min-width:0;flex:1}.sr .x>b{display:block;font-size:.95rem;font-weight:700}.sr .x>span{font-size:.85rem;color:var(--muted)}.sr .x>span b{color:var(--fg);font-weight:600}
.sub-h{font-size:.78rem;font-weight:700;color:var(--muted);margin-top:4px}
.td .dt.now{background:var(--y);color:#111}
.td .w small b{color:var(--fg);font-weight:600}
.grp{font-size:.8rem;font-weight:700;color:var(--muted);margin-top:6px;display:flex;justify-content:space-between}
/* station screens */
.d-dhead .cmp{margin-top:0}
.irow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:10px 0;border-bottom:1px solid var(--line);align-items:center}
.irow:last-child{border-bottom:0}
.irow .nm{font-weight:600;font-size:.95rem}.irow .nm small{display:block;font-weight:400;color:var(--muted);font-size:.82rem}
.irow .vl{text-align:left;font-weight:800;font-size:1.15rem;white-space:nowrap}.irow .vl small{display:block;font-weight:400;color:var(--muted);font-size:.78rem}
.irow .ev{grid-column:1/-1;background:var(--soft);border-radius:10px;padding:10px 12px;font-size:.88rem;color:var(--muted);display:grid;gap:5px}
.irow .ev b{color:var(--fg)}
.irow .tg{grid-column:1/-1}
.early{display:inline-block;font-size:.76rem;font-weight:600;background:var(--soft2);color:var(--muted);border-radius:6px;padding:0 7px}
.st4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.st4 div{background:var(--soft);border-radius:10px;padding:8px 10px}
.st4 b{display:block;font-size:1.3rem;font-weight:800;line-height:1.15}.st4 span{font-size:.8rem;color:var(--muted)}
.tb{width:100%;border-collapse:collapse;font-size:.88rem}
.tb th{font-weight:600;color:var(--muted);text-align:right;padding:4px 0;border-bottom:1px solid var(--line);font-size:.8rem}
.tb td{padding:6px 0;border-bottom:1px solid var(--line)}.tb tr:last-child td{border-bottom:0}
.tb td.r,.tb th.r{text-align:left;font-variant-numeric:tabular-nums}.tb td.r b{font-weight:700}
.oq{border:1.5px dashed var(--bm);background:var(--soft);border-radius:14px;padding:13px 14px;display:flex;flex-direction:column;gap:8px}
.oq h4{margin:0;font-size:.98rem}.oq .q{font-size:.78rem;font-weight:700;color:var(--link)}
.oq p{font-size:.88rem;color:var(--muted)}.oq p b{color:var(--fg)}
.fresh{font-size:.8rem;color:var(--fa);display:flex;flex-wrap:wrap;gap:4px 14px}
.big-cum svg{height:190px}
.lv-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:12px;align-items:start}
.lv-big{padding:22px;display:flex;flex-direction:column;gap:10px}
.lv-big .n{font-size:4.4rem;font-weight:800;line-height:.95;letter-spacing:-.03em}
.mins.b{height:120px;gap:3px}
.ev5{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;font-size:.92rem}
.ev5 b{text-align:left}
.tk{display:flex;gap:12px;align-items:flex-start;padding:11px 0;border-bottom:1px solid var(--line)}
.tk:last-child{border-bottom:0}
.tk .w{flex:1;min-width:0}.tk .w b{display:block;font-size:.98rem}.tk .w small{display:block;color:var(--muted);font-size:.84rem;margin-top:1px}
.tk .go{flex:none;font-size:.82rem;font-weight:700;color:var(--link);border:1px solid var(--line);border-radius:999px;padding:3px 11px;background:var(--card);white-space:nowrap}
.tk .dn{flex:none;font-size:.82rem;font-weight:700;color:var(--ok)}
.tk.done b{font-weight:600;color:var(--muted)}
@media(min-width:721px) and (max-width:979px){.h-top{grid-template-columns:1fr}.d-low.l5{grid-template-columns:1fr 1fr}}
@media(max-width:720px){
 .h-top,.lv-grid{grid-template-columns:1fr}
 .live{flex-direction:row;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:11px 14px;order:-1}
 .live h3{flex-basis:100%;font-size:.88rem}.live .n{font-size:2.1rem}.live .s{flex:1;min-width:0;font-size:.88rem}
 .live .mins,.live .mins-x,.live .f{display:none}
 .d-low.l5{grid-template-columns:1fr}
 .st4{grid-template-columns:repeat(2,minmax(0,1fr))}
 .cum svg{height:80px}.big-cum svg{height:150px}
 .lv-big .n{font-size:3.4rem}
 .tk{flex-wrap:wrap}.tk .w{flex-basis:calc(100% - 96px)}
 .d-kpi .k-gn{white-space:normal}
}
.sd.nt{background:transparent;border:2px solid var(--line)}
.lv-ev{display:grid;gap:5px;margin-top:8px;border-top:1px solid var(--line);padding-top:10px}
.lv-ev .r{display:flex;justify-content:space-between;font-size:.9rem;color:var(--muted)}.lv-ev .r b{color:var(--fg)}
.tb tr.sum td{border-top:1.5px solid var(--line);border-bottom:0}
.sr .x .k-goal{display:block}.sr .x .k-goal .bar{display:block}
.irow .nm > span{min-width:0}
.d-kpi .k-gn .ptag{margin-inline-end:4px}
@media(max-width:720px){.lv-ev{display:none}}
.sd.nt{border:0}.sd.nt::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--ink3);opacity:.7}
.ev{background:var(--soft);border-radius:10px;padding:10px 12px;font-size:.88rem;color:var(--muted);display:grid;gap:5px}.ev b{color:var(--fg)}
.wb.sm{height:128px;margin-top:2px}.wb.sm .wb-b{max-width:56px}
.wb-g.g2{border-top-style:dotted}.wb-g.g2 span{background:var(--soft2);color:var(--muted)}
.cum.hw{display:flex;flex-direction:column;gap:4px}
@media(max-width:720px){.wb.sm{height:112px}}
@media(max-width:720px){.d-hero.h5{grid-template-columns:1fr}.lg5{gap:4px 12px}.wb.sm{padding-left:74px !important}}
.wstrip{display:none}.cum.hw{gap:12px}
@media(max-width:720px){.wstrip{display:flex;align-items:center;gap:8px;background:var(--ys);border-radius:14px;padding:10px 14px;font-size:.95rem;margin-top:10px}.wstrip b{font-size:1.25rem;font-weight:800}.wstrip i{font-style:normal;margin-inline-start:auto;color:var(--link);font-weight:600;font-size:.88rem}}
.lchip[hidden]{display:none}
html.v3 a.lchip{color:var(--fg);text-decoration:none}
@keyframes lvp{0%{transform:scale(.55);opacity:.55}100%{transform:scale(1.35);opacity:0}}
.pulse::after{animation:lvp 2.2s ease-out infinite}
@media(prefers-reduced-motion:reduce){.pulse::after{animation:none}}
.k-g{display:flex;flex-direction:column;gap:4px;min-width:0}.k-g:empty{display:none}
.k-row .k-gn{white-space:nowrap}
.mu5{color:var(--muted);font-weight:700}
.k-goal.pb5{margin-top:5px}
.g5{margin:-4px 0 0}
.lvh{display:inline-flex;align-items:center;gap:8px}
.lg5 i.w{border-top-color:var(--bm)}
.lv-ev .sub-h{margin:0}
.d-home .tag.t0{margin-inline-start:0}
.d-big .tag{align-self:flex-start}
.nm.cn{display:flex;gap:10px;align-items:flex-start}
/* a line that opens in place: its evidence, or a longer breakdown */
details.irow{display:block}
.ird>summary,.d5>summary{cursor:pointer;list-style:none}
.ird>summary::-webkit-details-marker,.d5>summary::-webkit-details-marker{display:none}
.ird>summary{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center}
.ir-m{grid-column:1/-1;font-size:.8rem;font-weight:600;color:var(--link)}
.ir-m::before{content:"+ "}.ird[open]>summary .ir-m::before{content:"− "}
.ird>.ev,.ird>.d5{margin-top:8px}
.ird>summary:focus-visible,.d5>summary:focus-visible{outline:2px solid var(--link);outline-offset:2px;border-radius:6px}
.d5{border-top:1px solid var(--line);padding-top:9px}
.d-lc>.d5:first-of-type{border-top:0;padding-top:0}
.d5>summary{font-size:.9rem;font-weight:600;color:var(--link)}
.d5>summary::before{content:"+ "}.d5[open]>summary::before{content:"− "}
.d5b{margin-top:8px;font-size:.9rem;min-width:0;overflow-x:auto}
.d-home .d5b .card{border:0;box-shadow:none;padding:0;background:transparent}
.oq .tb{background:transparent}.oq .d5{border-top-color:var(--bm)}
.d-card.of{background:transparent;border:0;box-shadow:none;padding:0 4px}
.d-dr .o6{order:6}.d-dr .of{order:9}
/* the tasks screen */
.tk .dt{flex:none;background:var(--ys);color:var(--fg);border-radius:8px;padding:2px 8px;font-weight:700;font-size:.8rem;min-width:5.6em;text-align:center;white-space:nowrap}
.tk .dt.now{background:var(--y);color:#111}
.tk .bt{flex:none;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end;max-width:46%}
.tk .bt a{font-size:.82rem;color:var(--link);font-weight:600}
.tk .w small.ask{color:var(--fg)}
.d-tasks .d-lc>h2 small{font-size:.9rem;font-weight:400;color:var(--muted);margin-inline-start:6px}
@media(max-width:720px){.tk .bt{max-width:none;flex-basis:100%;justify-content:flex-start}.tk .w{flex-basis:calc(100% - 110px)}
 .d-kpi .k-g{grid-area:g;margin-top:3px}.irow .vl{font-size:1.05rem}}
.lg5.sq i{width:10px;height:10px;border:0;border-radius:2px;background:var(--link)}.lg5.sq i.w{background:var(--bm)}
.d-home .brk .bb i{--c:var(--link) !important}
html.v3 .rg-in{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:6px 0 10px}
html.v3 .rg-in label{display:flex;flex-direction:column;gap:4px;font-size:.88rem;color:var(--muted)}
html.v3 .rg-in input{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:6px 8px;min-height:38px}
html.v3 .rg-pre{display:flex;flex-wrap:wrap;gap:8px}
html.v3 .rg-pre button{font:inherit;font-size:.88rem;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:5px 12px;cursor:pointer}
html.v3 .rg-pre button[aria-current]{background:var(--fg);color:var(--bg);border-color:var(--fg)}
html.v3 .rg-err{color:var(--muted)}
html.v3 .rg-in button,html.v3 .rg-err button{font:inherit;font-weight:600;background:var(--fg);color:var(--bg);border:0;border-radius:8px;padding:8px 16px;min-height:38px;cursor:pointer}
html.v3 .rg-err button{padding:4px 12px;min-height:0;margin-inline-start:6px}
html.v3 .rg-big{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
html.v3 .rg-big .d-card{padding:14px 16px;display:flex;flex-direction:column;gap:2px}
html.v3 .rg-big span{color:var(--muted);font-size:.9rem}html.v3 .rg-big b{font-size:1.9rem;font-weight:700;line-height:1.15}html.v3 .rg-big small{color:var(--muted);font-size:.82rem}
html.v3 .rg{display:flex;flex-direction:column;gap:12px}
html.v3 .rg .rg-t td.w small{display:block;color:var(--muted);font-size:.78rem;font-weight:400}
html.v3 .rg-in input:focus-visible,html.v3 .rg-pre button:focus-visible,html.v3 .rg-in button:focus-visible{outline:2px solid var(--link);outline-offset:1px}
@media (max-width:640px){html.v3 .rg-big{grid-template-columns:1fr 1fr}html.v3 .rg-big .d-card:first-child{grid-column:1/-1}html.v3 .rg .d-low.k2{grid-template-columns:1fr}}
</style></head><body>
<header class="top">
 <div class="brand"><img class="lg" src="https://luchit.app/icon-192.png" alt="" width="38" height="38"><div class="bt"><span class="pl">לוחית</span><h1>מצב העסק</h1></div></div>
 <div class="per" id="per"></div>
 <a class="onl" id="onl" hidden></a>
 <span class="meta" id="meta"><span class="dot"></span>טוען</span>
 <select id="win" class="wsel" aria-label="חלון זמן"><option value="week">שבוע</option><option value="m28">28 ימים</option><option value="today">היום</option></select>
</header>
<main id="main"><p class="note" style="padding:20px">טוען את הנתונים</p></main>
<nav class="btm" id="btm" aria-label="מסכים"></nav>
<div class="shade" id="shade" hidden></div>
<aside class="panel" id="panel" role="dialog" aria-modal="true" aria-label="פירוט מדד" hidden></aside>
<script>
"use strict";
// לוחית · מצב העסק: one registry of metrics, one status engine, three lenses (CEO, division, department) and a drill-down panel.
// Everything is computed here from /live/data (the same answer the old page reads), so no number has a second pipeline.
const CAL_END="2026-11-02";        // the base week 26.10-1.11: before its end only health, Google pages and the store had a colour
const COLS=new Date(Date.parse(CAL_END+"T12:00:00Z")+864e5).toISOString().slice(0,10);
const SITE_FROM="2026-10-15";      // car checks on the site are counted from this day (the app's from the start)
// Yearly goals from the CMO plan (reports/marketing-goals-2026-10.json): per month [cons, base, opt], Nov 2026 to Oct 2027 (same table as the old page)
const GOALS={first:"2026-11",k:{weekly_checks:[[160,190,240],[190,240,330],[250,330,490],[270,380,600],[320,470,800],[360,550,990],[430,680,1310],[500,820,1670],[560,970,2080],[640,1150,2600],[690,1290,3050],[740,1430,3540]],installs_week:[[30,40,50],[35,50,70],[50,70,105],[50,75,120],[60,90,155],[65,100,185],[75,125,245],[85,145,300],[95,165,360],[105,190,435],[105,200,480],[105,210,525]],google_clicks_week:[[4,5,6],[7,9,13],[11,15,23],[15,22,36],[22,33,57],[29,45,83],[37,60,117],[47,80,165],[60,105,228],[74,135,308],[84,160,383],[95,190,475]],pages_indexed:[[100,120,150],[110,150,180],[120,165,200],[130,180,220],[140,195,240],[145,210,255],[150,220,265],[155,230,275],[160,240,285],[165,250,295],[170,260,300],[175,270,305]],share_per_100:[[2,3,4],[3,4,5],[3,4,6],[3,5,7],[4,6,8],[4,6,9],[4,7,9],[5,7,10],[5,8,11],[5,9,12],[6,9,13],[6,10,14]],app_active_28d:[[110,150,190],[150,200,280],[210,300,450],[240,350,550],[290,430,730],[330,510,900],[410,650,1200],[480,780,1510],[540,910,1860],[620,1080,2300],[670,1200,2650],[720,1320,3030]],failures_pct:[[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5],[3,2,1.5]],subscribers_total:[[5,15,45],[10,30,90],[20,50,150],[30,70,210],[35,90,270],[50,120,360],[60,150,450],[80,200,600],[100,250,750],[120,300,900],[140,350,1050],[160,400,1200]]},
 from:{weekly_checks:["2026-10-25",170],google_clicks_week:["2026-10-14",0],pages_indexed:["2026-10-17",90],app_active_28d:["2026-10-18",23],subscribers_total:["2026-10-01",0]},
 calib:{keys:["weekly_checks","installs_week"],end:"2026-11-01",lo:.5,hi:20}};
const SUBMITTED="2026-10-17",QF="2026-10-21",QE="2026-11-22";
const N={svc_line_open:"פתיחת שורת מרווח הטיפולים בסקירה",lookup_auto_retry:"בדיקה חוזרת אוטומטית כשהחיבור חזר",inspect_fake_door:"לחיצה על «לקבוע בדיקה במכון» (דלת מדומה)",inspect_fake_door_view:"הצגת «לקבוע בדיקה במכון» (דלת מדומה)",car_lookup:"בדיקת רכב",alert_ask:"בקשת תזכורות ברגע «הרכב שלי»",cf_doc_cancel:"סגירת בורר הקבצים בלי מסמך",cf_doc_tap:"לחיצה על כפתור המסמך בתיק",ask_gauge:"המחיר המבוקש מול הטווח המשוער",match_check:"בדיקת הרכב מול הרישום (שלדה, צבע, דלק)",km_check:"בדיקת הק״מ בלוח מול הטסט האחרון",seller_msg:"הודעה מוכנה למוכר (פתיחה, שליחה או העתקה)",transfer_link:"בדיקה חיצונית לפני העברת בעלות",transfer_check:"בדיקה אם אפשר להעביר בעלות",buy_stage:"מעבר בין שלבי הקנייה",shared_next_check:"בדיקת רכב אחר מדוח שנשלח אליך",storage_restored:"שחזור רכבים שמורים מהגיבוי",storage_lost:"רכבים שמורים לא נטענו (אין מקום)",car_save:"שמירת רכב ברשימה",share:"שיתוף (דוח רכב או השוואה)",compare_open:"השוואת רכבים",tab_view:"מעבר בין לשוניות",link_out:"לחיצה על קישור חיצוני",alerts_toggle:"הדלקה או כיבוי של התראות",alert_kind:"בחירת סוג התראה",upgrade_open:"פתיחת חלונית המנוי (PRO)",voice_search:"חיפוש בקול",bulk_check:"בדיקת כמה רכבים יחד",camera_scan:"סריקת לוחית במצלמה",buy_card_open:"פתיחת כרטיס בלשונית קנייה",settlement_shown:"הצגת הסדר פשרה",checklist_pdf:"הורדת רשימת בדיקה",doc_add:"הוספת מסמך לרכב",doc_exp:"תאריך תוקף למסמך (הוספה או שינוי)",doc_scan:"קריאת תאריך התוקף מהמסמך (בטלפון)",simple_view:"מעבר לתצוגה פשוטה",market_open:"פתיחת מסך שוק הרכב",demo_open:"פתיחת רכב לדוגמה",search_no_result:"חיפוש דגם בלי תוצאה",user_screenshot:"צילום מסך",first_open:"התקנה חדשה (פתיחה ראשונה)",lookup_repeat:"פתיחה חוזרת של רכב (רענון)",notif_open:"פתיחת התראה מהטלפון",notif_sent:"התראה שנשלחה לטלפון",web_hint_click:"לחיצה על הצעה להתקין מהאתר",web_install_click:"מעבר מהאתר להתקנה",calendar_reminder_click:"הוספת תזכורת ליומן",link_landing:"כניסה לאתר מקישור",link_open:"פתיחת קישור באפליקציה",web_visit:"כניסה לאתר",referral_open:"פתיחה ראשונה אחרי התקנה מקישור ששותף",share_open:"פתיחת חלון השיתוף",nav:"מעבר בתפריט התחתון",cars_mode:"החלפת תצוגה ברכבים שלי",alert_item:"לחיצה על פריט במסך ההתראות",road_docs:"פתיחת מסמכים לנסיעה",history_pdf:"הפקת דוח היסטוריה (PDF)",mine_set:"פתיחת תיק לרכב שלי",mine_unset:"ביטול סימון הרכב שלי",car_unsave:"הסרת רכב מהרכבים שלי",home_open:"פתיחה מהאייקון במסך הבית (אתר)",home_sheet:"הצעה באייפון להוסיף למסך הבית",first_save:"שמירת רכב ראשונה (ביום ההתקנה)",app_return:"חזרה לאפליקציה בשבוע הראשון",zombie_shown:"הצגת רכב שירד מהכביש וחזר",lookup_from_cache:"הצגת בדיקה שמורה (בלי חיבור)",buy_step_done:"סימון שלב ברשימת הקנייה",check_open:"פתיחת סעיף ברשימת הבדיקה",simple_more:"הרחבה בתצוגה הפשוטה",calendar_reminder_shown:"הצגת הצעה לתזכורת ביומן",car_nick:"כינוי לרכב",web_install_prompt:"הצגת הצעה להתקין (באתר)",svc_add:"רישום טיפול או קילומטראז' לרכב",svc_cal:"הטיפול הבא ליומן",trial_start:"התחלת ניסיון PRO",trial_end_shown:"הודעת סוף ניסיון PRO",upgrade_purchase_start:"התחלת רכישת PRO",update_prompt:"הצעה לעדכן גרסה",update_start:"התחלת עדכון גרסה",update_done:"התקנת עדכון גרסה",file_cta_shown:"הצגת השורה «פתיחת תיק» בסקירת הרכב",exp_expose:"הצגת נוסח בניסוי",js_error:"שגיאת קוד באתר או באפליקציה",lookup_abort:"בדיקה שבוטלה באמצע",lookup_failed:"בדיקה שנכשלה",lookup_slow:"בדיקה איטית (הופיעה הודעת המתנה)",lookup_timeout:"בדיקה שלא הסתיימה בזמן",app_exception:"קריסה של האפליקציה",newsletter_confirm:"אישור הרשמה למגזין",b2b_lead_submit:"פנייה עסקית מהאתר"};
const AUTO={session_start:"פתיחה (אוטומטי)",user_engagement:"זמן שימוש (אוטומטי)",screen_view:"מעבר מסך באפליקציה (אוטומטי)",page_view:"צפייה בדף (אוטומטי)",first_visit:"כניסה ראשונה לאתר (אוטומטי)",app_remove:"הסרת האפליקציה (אוטומטי)",app_update:"עדכון האפליקציה (אוטומטי)",os_update:"עדכון מערכת בטלפון (אוטומטי)",app_clear_data:"ניקוי נתוני האפליקציה (אוטומטי)",firebase_campaign:"פתיחה מקמפיין (אוטומטי)",notification_receive:"קבלת התראה (אוטומטי)",notification_open:"פתיחת התראה (אוטומטי)",notification_dismiss:"סגירת התראה (אוטומטי)",notification_foreground:"התראה כשהאפליקציה פתוחה (אוטומטי)",screen_view_web:"מעבר מסך (אוטומטי)",scroll:"גלילה בדף (אוטומטי)",click:"לחיצה על קישור יוצא (אוטומטי)",form_start:"התחלת מילוי טופס (אוטומטי)",form_submit:"שליחת טופס (אוטומטי)",file_download:"הורדת קובץ (אוטומטי)",view_search_results:"תוצאות חיפוש באתר (אוטומטי)",video_start:"התחלת וידאו (אוטומטי)",in_app_purchase:"רכישה באפליקציה (אוטומטי)"};
const KIND={source_down:"משרד התחבורה לא ענה",offline:"לא התקבלה תשובה (חיבור או זמן המתנה)",devoff:"הטלפון היה בלי רשת (לא נספר ביעד)",not_found:"מספר שלא נמצא במאגר (טעות הקלדה, רכב חדש שעוד לא נכנס, או רכב שלא מתפרסם)",net_err:"החיבור למאגרי משרד התחבורה נכשל",js_err:"תקלה בקוד שלנו בזמן הבדיקה","(not set)":"לא ידוע"};
const FK={data:"נתונים",infra:"תשתית",content:"תוכן",release:"שחרור",experiment:"ניסוי",reviews:"ביקורות"};
const VIA={img:"תמונה",full:"תמונה מלאה",pdf:"PDF",txt:"טקסט",cmp:"השוואה"};
const ST={ok:["ביעד","✓"],warn:["לשים לב","!"],bad:["מתחת ליעד","✕"],early:["מוקדם לשפוט","◷"],nodata:["אין נתון","?"],cal:["עוד לא נשפט","·"],wait:["ממתין","◷"],ref:["בלי יעד","·"],live:["עכשיו","●"]};
const RANK={bad:0,nodata:1,warn:2};
const RS={draft:["טיוטה בקונסול","wait"],not_sent_for_review:["מוכנה, עוד לא נשלחה לבדיקה","wait"],in_review:["בבדיקה של גוגל","wait"],approved_not_published:["אושרה, מחכה שתפרסם","wait"],not_approved:["נדחתה בבדיקה","bad"],published:["פורסמה","ok"]};
// the bots board: each scheduled workflow's name and group
const BN={"alert-daily.yml":["צלצול הבוקר של ההתראות","ניטור"],"live-watch.yml":["שומר הדשבורד","ניטור"],"web-watch.yml":["שומר האתר היומי","ניטור"],"explore.yml":["הסיור השבועי באפליקציה","ניטור"],"site-smoke.yml":["בדיקת האתר החי","ניטור"],"data-guard.yml":["שומר הנתונים","ניטור"],"data-truth.yml":["בדיקת אמת מול משרד התחבורה","ניטור"],"ministry-watch.yml":["שומר מאגרי משרד התחבורה","ניטור"],"ministry-pulse.yml":["דופק משרד התחבורה","ניטור"],"release-watch.yml":["שומר הקריסות אחרי שחרור","ניטור"],"release-guard.yml":["שומר הגרסה החדשה","ניטור"],"app-guardian.yml":["שומר העיצוב באפליקציה","ניטור"],"ui-guardian.yml":["שומר העיצוב","ניטור"],"copy-audit.yml":["בדיקת הנוסח השבועית","ניטור"],"notes-draft.yml":["טיוטת הערות השחרור","פריסה"],"reviews-monitor.yml":["שומר הביקורות","ניטור"],
 "catalog.yml":["קטלוג הדגמים","נתונים"],"fuel.yml":["מחיר הדלק","נתונים"],"market.yml":["נתוני השוק","נתונים"],"models.yml":["שמות הדגמים","נתונים"],"modelstats.yml":["סטטיסטיקת הדגמים","נתונים"],"own-data.yml":["העתק נתוני הבעלות","נתונים"],"settlements.yml":["הסדרי פשרה","נתונים"],"zombie.yml":["גלאי רכבים שחזרו לכביש","נתונים"],"vanished.yml":["רכבים שנעלמו מהמאגר","נתונים"],
 "seo-data.yml":["צילום נתוני SEO","גוגל"],"seo-daily.yml":["סיכום SEO שבועי","גוגל"],"seo-check.yml":["בדיקת SEO","גוגל"],"seo-publish.yml":["פרסום SEO אוטומטי","גוגל"],
 "magazine.yml":["המגזין","תוכן ושיווק"],"pages-rebuild.yml":["בנייה מחדש של עמודי הדגמים","תוכן ושיווק"],"magazine-launch.yml":["השקות במגזין","תוכן ושיווק"],"magazine-unpublish.yml":["הסרת כתבה מהמגזין","תוכן ושיווק"],"social-publish.yml":["הפרסום האוטומטי לפייסבוק ואינסטגרם","תוכן ושיווק"],"camp-data.yml":["צילום נתוני הקמפיינים","תוכן ושיווק"],"competitor-check.yml":["בדיקת המתחרים החודשית","תוכן ושיווק"],"kit-draft.yml":["טיוטת ערכת התוכן השבועית","תוכן ושיווק"],"kit-qa.yml":["הבדיקה הוויזואלית של ערכת התוכן","תוכן ושיווק"],"weekly-analytics.yml":["הדוח השבועי","תוכן ושיווק"],
 "web-deploy.yml":["פריסת האתר","פריסה"],"workers-deploy.yml":["פריסת ה-Workers","פריסה"],"ship-tail.yml":["זנב השחרור (העלאה ל-Alpha)","פריסה"]};
const BD={"copy-audit.yml":"פעם בשבוע: קורא את כל הנוסח בעברית באפליקציה, באתר ובדף החנות, ומסמן ניסוח לא אחיד, הבטחה שלא מתקיימת, פנייה במגדר או שגיאת כתיב. רק מציע, לא משנה כלום.","notes-draft.yml":"כשמכינים גרסה חדשה: כותב טיוטה בעברית להערות השחרור ב-Google Play מתוך השינויים. רק טיוטה, לא נשלחת לבד.","kit-draft.yml":"ביום רביעי בלילה: טיוטה של טקסטי ערכת התוכן השבועית מהעובדות המאומתות.","kit-qa.yml":"אחרי שערכת התוכן נכנסת לתור הפרסום: בדיקה של כל תמונה ופריימים מהסרטון: טקסט חתוך, טעות כתיב, תג חסר או לוחית שאינה לדוגמה.","competitor-check.yml":"פעם בחודש: שינויים אצל אפליקציות ושירותים דומים (מחיר, התראות, גרסה חדשה), רק עם מקור.","app-guardian.yml":"כל לילה: פותח את האפליקציה האמיתית על אנדרואיד 12 ו-15, בכמה גדלי מסך וגופן, ובודק שכל מסך במקום.","ui-guardian.yml":"כל לילה: עובר בדפדפן על כל המסכים באפליקציה ובאתר, בטלפון, בטאבלט ובמחשב, בהיר וכהה.","alert-daily.yml":"סיכום הבוקר בטלגרם: מה קרה בלילה ומה מחכה להחלטה.","live-watch.yml":"בודק כל חצי שעה שהדשבורד הזה עונה, ומעדכן את לוח הבוטים.","web-watch.yml":"פעם ביום: מהירות האתר בטלפון וזמן הטעינה האמיתי, ובדיקה שצינור הנתונים (אנליטיקס מול Cloudflare) תקין.","site-smoke.yml":"פותח את האתר החי בדפדפן אמיתי, בודק רכב ודפים מרכזיים, ועוקב אחרי תוקף האבטחה והדומיין.","data-guard.yml":"משווה כל יום את מבנה מאגרי משרד התחבורה לבסיס שמור, ועוצר בניית גרסה כשמשהו נשבר.","data-truth.yml":"פותח מדגם של כ-40 רכבים באתר כמו משתמש, ומשווה כל לשונית למאגר של משרד התחבורה.","ministry-watch.yml":"פעם ביום: המאגרים של משרד התחבורה שהאפליקציה קוראת זמינים ועודכנו.","ministry-pulse.yml":"כל חצי שעה: בודק שמשרד התחבורה עונה לבדיקת רכב, ומתריע כשהוא לא עונה פעמיים ברצף.","release-watch.yml":"72 שעות אחרי שגרסה מגיעה ל-Google Play: קריסות ותקיעות חדשות באותה גרסה.","release-guard.yml":"ביום 1, 3 ו-7 אחרי גרסה חדשה: משווה את השימוש לגרסה הקודמת, לכל 100 בדיקות.","reviews-monitor.yml":"פעם ביום: ביקורות חדשות של 1 עד 3 כוכבים וחריגות בקריסות, לטלגרם.",
 "catalog.yml":"בונה את קטלוג הדגמים להשוואה מנתוני משרד התחבורה.","fuel.yml":"מחיר הדלק המפוקח, לחישובי העלות.","market.yml":"נתוני השוק החודשיים ממשרד התחבורה.","models.yml":"שמות הדגמים בעברית, מהרישוי.","modelstats.yml":"סטטיסטיקה לכל דגם, פעם בחודש.","own-data.yml":"העתק יומי של קובץ היסטוריית הבעלות.","settlements.yml":"רשימת הסדרי הפשרה שהאפליקציה קוראת מהאתר, פעם בשבוע.","zombie.yml":"פעם בחודש: רכבים שירדו מהכביש וחזרו.","vanished.yml":"פעמיים בשבוע: רכבים שנעלמו מהמאגר הפעיל, עם הפרטים האחרונים שלהם.",
 "seo-data.yml":"צילום יומי מ-Search Console: חיפושים, דפים ומצב האינדוקס, והתראה כשמספר הדפים בגוגל יורד.","seo-daily.yml":"פעם בשבוע, בבוקר יום שני: סיכום החיפוש בגוגל ואזכורים חדשים של luchit.app ברשת, לסבב השבועי של ה-SEO.","seo-check.yml":"בדיקות SEO לאתר על כל שינוי.","seo-publish.yml":"מפרסם שינויי SEO שהוכנו מראש, אחרי כיום, כשכל הבדיקות עוברות.",
 "magazine.yml":"כתבת נתונים שבועית (חמישי) וכתבה חודשית (ב-6 בחודש) במגזין.","pages-rebuild.yml":"ביד בלבד: בונה מחדש את עמודי הדגמים, המותגים והבדיקות מ-main, בודק ומעלה.","magazine-launch.yml":"מאתר השקות דגמים, בונה כתבת השקה מההודעה הרשמית ומהנתונים, ומפרסם רק אם כל הבדיקות עברו.","magazine-unpublish.yml":"ביד בלבד: מסיר כתבה מהמגזין ומשאיר בכתובת דף הסרה.","social-publish.yml":"מפרסם את ערכת התוכן השבועית לעמוד הפייסבוק ולאינסטגרם, לפי התור.","camp-data.yml":"צילום שבועי של מה שכל נושא קמפיין הביא.","weekly-analytics.yml":"הדוח השבועי בטלגרם: 7 הימים האחרונים, חריגות והמגמה.","explore.yml":"פעם בשבוע: שימוש באפליקציה ובאתר כמו אדם סקרן, עם לוחיות לדוגמה בלבד, ורישום מה נראה שבור או מבלבל.",
 "web-deploy.yml":"בונה את האתר לפרסום.","workers-deploy.yml":"אחרי כל שינוי ב-main: מעלה את השרתים (הדשבורד, ההתראות והקישורים).","ship-tail.yml":"אחרי בניית גרסה: מעלה אותה ל-Alpha, מסנכרן את אנליטיקס ושולח הודעה אחת."};
// which department each bot reports to (by file first, then by its group)
const BDEPT={"data-guard.yml":"data","data-truth.yml":"data","ministry-watch.yml":"data","ministry-pulse.yml":"data","vanished.yml":"data","weekly-analytics.yml":"data","release-watch.yml":"release","release-guard.yml":"release","reviews-monitor.yml":"release","notes-draft.yml":"release","app-guardian.yml":"release","ui-guardian.yml":"release","copy-audit.yml":"release","explore.yml":"release","site-smoke.yml":"release"};
const GDEPT={"ניטור":"ops","נתונים":"data","גוגל":"seo","תוכן ושיווק":"marketing","פריסה":"ops","אחר":"ops"};
const FDEPT={data:"data",infra:"ops",content:"marketing",release:"release",experiment:"release",reviews:"release"};
const every=p=>!p?"אחרי כל שחרור":p<=15?"כל רבע שעה":p<=30?"כל חצי שעה":p<=60?"כל שעה":p<=13*60?"כמה פעמים ביום":p<=1500?"פעם ביום":p<=10600?"פעם בשבוע":"פעם בחודש";
// off / failed / unread / never / skipped / cancelled / running now (the board is written by the run in progress, so its own time is the previous run's) / late / ok
const bst=o=>o.s==="off"?["early","כובה בכוונה"]:o.c==="failure"||o.c==="timed_out"?["bad","נכשל"]:o.c==="unread"?["nodata","לא נקרא"]:o.c==="none"?["early","עוד לא רץ"]:o.c==="skipped"?["early","דילג, לא היה צורך"]:o.c==="cancelled"?["warn","בוטל"]:o.run?["ok","רץ עכשיו"]:o.p&&o.t&&Date.now()-Date.parse(o.t)>(o.p+Math.max(90,o.p*.25))*60e3?["warn","באיחור"]:["ok","תקין"];

const $=i=>document.getElementById(i);
const n=x=>x==null||!isFinite(x)?"-":Math.round(x).toLocaleString("en-US");
const n1=x=>x==null||!isFinite(x)?"-":(Math.round(x*10)/10).toLocaleString("en-US");
const pc=x=>x==null||!isFinite(x)?"-":n1(x)+"%";
const esc=t=>String(t==null?"":t).replace(/[<>&"]/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;"})[c]);
const TOUT=/abort|timed? ?out/i,whyT=w=>TOUT.test(w||"")?"לא ענה בזמן. ייבדק שוב בעוד כמה דקות":(w||"");
const dm=s=>{const p=String(s).slice(0,10).split("-");return Number(p[2])+"."+Number(p[1])};
const rng=w=>w?dm(w[0])+" עד "+dm(w[1]):"";
const addD=(d,k)=>new Date(Date.parse(d+"T12:00:00Z")+k*864e5).toISOString().slice(0,10);
const between=(a,b)=>Math.round((Date.parse(b+"T12:00:00Z")-Date.parse(a+"T12:00:00Z"))/864e5);
const today=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"});
const chip=(s,w)=>'<span class="chip s-'+s+'"><i aria-hidden="true">'+ST[s][1]+'</i>'+(w||ST[s][0])+'</span>';
const dot=s=>'<span class="s-'+s+'" title="'+ST[s][0]+'"></span>';
const pois=(a,lam)=>{let t=Math.exp(-lam),s=t;for(let k=1;k<=a;k++){t*=lam/k;s+=t}return s};
const mEnd=m=>addD((Number(m.slice(5))===12?(Number(m.slice(0,4))+1)+"-01":m.slice(0,5)+String(Number(m.slice(5))+1).padStart(2,"0"))+"-01",-1);
const MONTHS=GOALS.k.weekly_checks.map((x,i)=>{const y=2026+Math.floor((10+i)/12),mo=(10+i)%12+1;return y+"-"+String(mo).padStart(2,"0")});
function goal(key,day,r){const k=GOALS.k[key];if(!k||!day)return null;const pts=MONTHS.map((m,i)=>[mEnd(m),k[i]]),f=GOALS.from[key];if(f)pts.unshift([f[0],[f[1],f[1],f[1]]]);
 let v=pts[0][1];if(day>=pts[pts.length-1][0])v=pts[pts.length-1][1];else for(let i=0;i+1<pts.length;i++)if(day>=pts[i][0]&&day<pts[i+1][0]){const t=between(pts[i][0],day)/between(pts[i][0],pts[i+1][0]);v=pts[i][1].map((a,j)=>a+(pts[i+1][1][j]-a)*t);break}
 return v.map(x=>x*(r||1))}
function calib(key,actual){const C=GOALS.calib;return actual==null||C.keys.indexOf(key)<0?null:Math.min(C.hi,Math.max(C.lo,actual/goal(key,C.end)[1]))}
// at or above base ok, cons to base warn, below cons bad; small counts only bad when it cannot be bad luck; lower=true flips it (failures)
function band(a,g,lower,small){if(a==null)return "nodata";if(!g)return "early";const c=g[0],b=g[1];if(lower)return a<=b?"ok":a<=c?"warn":"bad";if(a>=b)return "ok";if(a>=c)return "warn";if(small&&c<20&&pois(a,c)>=.05)return "warn";return "bad"}
const gtxt=g=>g?"היעד "+n1(g[1])+" (טווח "+n1(g[0])+" עד "+n1(g[2])+")":"";
const MN=["ינואר","פברואר","מרץ","אפריל","מאי","יוני","יולי","אוגוסט","ספטמבר","אוקטובר","נובמבר","דצמבר"];
const mname=(m,y)=>MN[Number(m.slice(5,7))-1]+(y?" "+m.slice(0,4):"");
const gtxtN=(key,g,day)=>{if(!g)return "";if(g[1]>=1)return "היעד "+n(g[1])+" (טווח "+n(g[0])+" עד "+n(g[2])+")";const m=MONTHS.find(x=>mEnd(x)>=day)||MONTHS[0];return "היעד לסוף "+mname(m)+": "+n(goal(key,mEnd(m))[1])+" בשבוע"};
const hm=ts=>{if(!ts)return "";const o={timeZone:"Asia/Jerusalem"},t=new Date(ts),day=t.toLocaleDateString("en-CA",o);return (day!==today()?dm(day)+" ":"")+t.toLocaleTimeString("he-IL",{...o,hour:"2-digit",minute:"2-digit"})};
const delta=(a,b,what)=>{if(a==null||b==null)return "";const d=Math.round(a-b),w=what||"מהשבוע הקודם";return d>0?'<span class="up">▲ '+n(d)+'</span> יותר '+w:d<0?'<span class="down">▼ '+n(-d)+'</span> פחות '+w:'<span class="flat">כמו '+(what?what.replace(/^מ/,"ב"):"בשבוע הקודם")+'</span>'};
const delta1=(a,b)=>{if(a==null||b==null)return "";return a>b+.05?'<span class="up">▲ '+n1(a-b)+'</span> יותר מהשבוע הקודם ('+n1(b)+')':a<b-.05?'<span class="down">▼ '+n1(b-a)+'</span> פחות מהשבוע הקודם ('+n1(b)+')':'<span class="flat">כמו בשבוע הקודם</span>'};
const pcd=(a,b)=>a==null||b==null?"-":!b?(a?"חדש":"-"):a===b?'<span class="flat">0%</span>':a>b?'<span class="up">▲ '+n((a-b)/b*100)+"%</span>":'<span class="down">▼ '+n((b-a)/b*100)+"%</span>";
const PGN=[[/^\/$/,"דף הבית: בדיקת רכב"],[/^\/magazine\//,"מגזין"],[/^\/model\/$/,"כל הדגמים"],[/^\/model\//,"דף דגם"],[/^\/check\/$/,"כל הבדיקות"],[/^\/check\/recall\//,"בדיקת ריקול"],[/^\/check\/settlements\//,"הסדרי פשרה"],[/^\/check\/license-fee\//,"אגרת רישוי"],[/^\/check\/owners\//,"כמה ידיים היו לרכב"],[/^\/check\/test\//,"מתי הטסט"],[/^\/check\/off-road\//,"רכב שירד מהכביש"],[/^\/check\/value\//,"שווי רכב"],[/^\/business\//,"לעסקים"],[/^\/guide\//,"מדריך"],[/^\/go(\/|$)/,"קישור מרשת חברתית"]];
const PG=u=>{const p=String(u||"/").replace(/^https?:\/\/[^/]+/,"").replace(/[?#].*$/,"")||"/",m=PGN.find(x=>x[0].test(p));return (m?m[1]:"דף אחר")+' <small><bdi dir="ltr">'+esc(p)+"</bdi></small>"};
const SL={ai:"עוזרי AI (ChatGPT, Perplexity ודומיהם)",google:"חיפוש בגוגל",search:"מנועי חיפוש אחרים",direct:"בלי מקור מזוהה (הקלדה, או קישור בלי סימון)",site:"מדף אחר באתר (דגמים, מגזין)",unknown:"לפני 20.10, כשהמקור עוד לא נמדד",app:"באפליקציה (בלי פירוט מקור)",share:"קישור לדוח רכב או להשוואה ששותפו",tiktok:"טיקטוק",instagram:"אינסטגרם",facebook:"פייסבוק",linkedin:"לינקדאין",youtube:"יוטיוב",whatsapp:"וואטסאפ",newsletter:"ניוזלטר",press:"כתבות",dealer:"סוחרים",qr:"QR ודפוס",other:"אתרים ואפליקציות אחרים",store:"חיפוש ב-Google Play",fromsite:"דרך האתר (כפתור ההורדה)",nolink:"בלי מקור מזוהה (הקלדה, או קישור בלי סימון)"};
const TOP={bio:"קישור בביו",post:"פוסט",message:"הודעה",magazine:"גיליון המגזין",article:"כתבה",qr:"קוד QR",dealer:"סוחר",market:"פוסט על השוק",offroad:"פוסט על רכבים שירדו מהכביש",one_line:"פוסט בשורה אחת",fb_group:"קבוצת פייסבוק",fb_groups:"קבוצות פייסבוק",friend_post:"פוסט של חבר",personal_post:"פוסט אישי"};
// a link of ours (network|topic) by a name a person reads. The groups' own names stay in marketing's file: a recall post and a post in one group are named by rule
const PRESS={queenoftheroad:"מלכת הכביש",auto:"אוטו",evm:"EV Magazine",yad:"מגזין יד2",ice:"אייס",cartube:"קארטיוב",thecar:"TheCar",speedometer:"ספידומטר",kvishim:"כבישים",evsix:"EV360",evclub:"מועדון הרכב החשמלי",moto:"מוטו מגזין",autoboom:"Autoboom",rechev:"רכב חשמלי",goelectric:"העמותה לרכב חשמלי"};
function linkNm(k){const i=k.indexOf("|"),sr=k.slice(0,i),t=k.slice(i+1),bd=x=>'<bdi dir="ltr">'+esc(x)+"</bdi>";
 if(t==="fb_groups")return "קבוצות פייסבוק";if(/^fbg_r_/.test(t))return "פוסט ריקול בקבוצת "+bd(t.slice(6).replace(/_/g," ").toUpperCase());if(/^fb_group_/.test(t))return "קבוצה: "+bd(t.slice(9));
 if(sr==="press")return "כתבה: "+(PRESS[t]?esc(PRESS[t]):bd(t));return esc(SL[sr]||sr)+" · "+(TOP[t]||"פוסט/קבוצה: "+bd(t))}
// small building blocks of markup
const kv=(l,v,sub)=>"<li><span>"+l+(sub?"<small>"+sub+"</small>":"")+"</span><b>"+v+"</b></li>";
const tbl=(heads,rows,cls)=>rows.length?'<div class="tw"><table class="t'+(cls?" "+cls:"")+'"><thead><tr>'+heads.map((h,i)=>"<th"+(i?' class="n"':"")+">"+h+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>'<tr><td class="w">'+r[0]+"</td>"+r.slice(1).map(x=>'<td class="n">'+x+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>":'<p class="note">אין נתונים</p>';
const note=t=>t?'<p class="note">'+t+"</p>":"";
// a column chart of a few weeks: the app below, the site above, a goal line where there is one; the last column is the window shown
function bars(cols,opts){const o=opts||{},H=o.h||(o.sm?92:140),mx=Math.max(1e-9,...cols.map(c=>Math.max(c.v||0,c.g||0))),k=cols.length;if(!k)return "";
 return '<div class="bars'+(o.sm?" sm":"")+'" style="height:'+(H+20)+'px" role="img" aria-label="'+esc(cols.map(c=>c.l+": "+n(c.v)).join(", "))+'">'+cols.map((c,i)=>{const v=c.v||0,s=Math.min(v,c.s||0),a=v-s,ha=a?Math.max(2,a/mx*H):0,hs=s?Math.max(2,s/mx*H):0;
 return '<div class="b'+(i===k-1?" cur":"")+'"><span class="v">'+(o.fmt||n)(c.v)+'</span>'+(hs?'<i class="w" style="height:'+hs+'px" title="באתר '+n(s)+'"></i>':"")+(ha?'<i class="'+(hs?"a":"one a")+'" style="height:'+ha+'px" title="באפליקציה '+n(a)+'"></i>':"")+(!ha&&!hs?'<i class="one" style="height:2px;background:var(--prev)"></i>':"")+(c.g?'<i class="g" style="bottom:'+(c.g/mx*H)+'px" title="היעד '+n(c.g)+'"></i>':"")+'<span class="l">'+esc(c.l)+"</span></div>"}).join("")+'</div><div class="ax"></div>'}
// day by day bars, 28 days, as a small svg
function spark(vals,labels,fmt){const v=vals.map(x=>x==null||!isFinite(x)?0:x),mx=Math.max(1e-9,...v),k=v.length,sw=280/k,bw=Math.max(2,sw*.7);if(!k)return "";
 return '<svg class="spark" viewBox="0 0 280 50" preserveAspectRatio="none" direction="ltr" style="direction:ltr" role="img" aria-label="'+esc(labels.map((l,i)=>l+": "+(fmt||n)(vals[i])).join(", "))+'">'+v.map((x,i)=>{if(!x)return "";const h=Math.max(2,x/mx*46);return '<rect x="'+(i*sw+(sw-bw)/2)+'" y="'+(48-h)+'" width="'+bw+'" height="'+h+'" rx="1.5"><title>'+esc(labels[i])+": "+(fmt||n)(vals[i])+"</title></rect>"}).join("")+'</svg><div class="axis"><span>'+esc(labels[0])+"</span><span>"+esc(labels[k-1])+"</span></div>"}

// the organisation: three divisions, six departments. A metric, a task, a bot and an alert each belong to one department
const DIVS={growth:{name:"אגף צמיחה",short:"צמיחה",depts:["marketing","seo"],what:"חשיפה, נחיתות באתר, בדיקות והתקנות: כל מה שמביא אנשים חדשים"},product:{name:"אגף מוצר ומערכת",short:"מוצר ומערכת",depts:["release","data","ops"],what:"בדיקה, שמירה, חזרה, שיתוף ודירוג: כל מה שקורה אחרי שהגיעו, והמערכת שמאחור"},business:{name:"אגף עסקים",short:"עסקים",depts:["strategy"],what:"פניות עסקיות, נרשמים למגזין, וכמה מכשירים מחזיקים את האפליקציה"}};
const DEPTS={marketing:{name:"שיווק ותוכן",div:"growth",owners:["שיווק","תוכן","קמפיין"],metrics:["installs","visits","campChecks","shares","organic"]},seo:{name:"SEO",div:"growth",owners:["SEO","סאו"],metrics:["google","impressions","pages","googleChecks"]},release:{name:"מוצר ושחרורים",div:"product",owners:["מוצר","שחרור","QA"],metrics:["store","rating","crashes","saves","save1","d1","return7","shareOpen"]},data:{name:"נתונים ואמינות",div:"product",owners:["נתונים","מדידה","אמינות"],metrics:["health","slow","siteChecks","checksApp"]},ops:{name:"תפעול ובוטים",div:"product",owners:["תפעול","בוטים","ארכיטקטורה"],metrics:["bots","alerts24","auto"]},strategy:{name:"אסטרטגיה ועסקים",div:"business",owners:["אסטרטגיה","עסקים"],metrics:["leads","subs","installedNow"]}};
// the CEO lens (live-58, approved 12.11.2026): three big numbers, then one scoreboard; every target is the one the drill explains
const BIG3=["checks","installs","leads"],B3N={checks:"בדיקות רכב",installs:"התקנות",leads:"פניות עסקיות מ-1.10"},CEO_ROWS=["shares","return7","google","health","rating"];
const ROWN={shares:"שיתופים ל-100 בדיקות",return7:"שומרים חוזרים תוך 7 ימים",google:"כניסות מגוגל בשבוע",health:"תקינות השירות",rating:"דירוג בחנות"};
const ownerDept=s=>{const t=String(s||"");for(const k in DEPTS)if(DEPTS[k].owners.some(o=>t.indexOf(o)>=0))return k;return null};
const botDept=(f,g)=>BDEPT[f]||GDEPT[g]||"ops";
const WIN={week:"שבוע",m28:"28 ימים",today:"היום"};

// everything the metrics share, computed once per answer
// the layout since 20.11.2026 (Dudu: "תתחיל מחדש, מ0, עם עיצוב נקי וחדש ולוגיקה חדשה. תסתכל על זה בעין ביקורתית וניהולית"):
// the home screen says what moved this week and why, then the user's path in five stations, one line for the service and one for
// income, and only what waits for Dudu. Each station opens its own screen; every metric of REG belongs to exactly one station there
// and opens its drill. /live/v2 keeps the layout before it (CEO lens, divisions, departments).
const NEW=!/^\/live\/v2\/?$/.test(location.pathname);if(NEW)document.documentElement.classList.add("v3");
const QS={visit:{name:"מגיעים לאתר",key:"visits",ser:"web_visit",ids:["google","impressions","pages","googleChecks","campChecks","organic"]},
 check:{name:"בודקים רכב",key:"checks",ser:"car_lookup",ids:["checksApp","siteChecks"]},
 inst:{name:"מתקינים את האפליקציה",key:"installs",ser:"first_open",ids:["installedNow","active28"]},
 ret:{name:"חוזרים למחרת",key:"d1",ids:["save1","saves","return7","saveDoor","alerts","retWin"],u:"מהמשתמשים החדשים"},
 share:{name:"משתפים",key:"shares",ser:"share",per:"car_lookup",ids:["shareOpen"],gu:" ל-100 בדיקות",u:"ל-100 בדיקות"},
 health:{name:"השירות",key:"health",ids:["slow","crashes","rating","store","bots","alerts24","auto"]},
 money:{name:"הדרך ל-31.3",key:"leads",ids:["subs","inspectDoor"]}},
 ROUTE=["visit","check","inst","ret","share"],
 SRCN={app:["באפליקציה","מהאפליקציה"],facebook:["מפייסבוק","מפייסבוק"],ai:["מצ׳אטבוטים כמו ChatGPT","מצ׳אטבוטים"],direct:["ישירות לאתר","מכניסות ישירות לאתר"],google:["מגוגל","מגוגל"],whatsapp:["מווטסאפ","מווטסאפ"]},
 G2={marketing:"check",seo:"visit",release:"ret",data:"health",ops:"health",strategy:"money",growth:"check",product:"ret",business:"money"},
 GOPEN=new Set();
// the fake door line shows from its first view only (C.fdOn)
const sIds=(C,g)=>QS[g].ids.filter(id=>id!=="inspectDoor"||C.fdOn);
const stOf=id=>Object.keys(QS).find(g=>QS[g].key===id||QS[g].ids.indexOf(id)>=0)||null;
function ctx(d){
const C={d};C.LG=d.goals||null;
const W=C.W=d.weekly||null,ev=C.ev=W&&W.ev,E0=C.E0=ev?ev[0]:{},E1=C.E1=ev?ev[1]:{},E2=C.E2=ev?ev[2]:{};
const ge=C.ge=(o,k,i)=>o&&o[k]?o[k][i||0]:0;
const end=C.end=W?W.end:null,cal=C.cal=!end||end<CAL_END,days=C.days=W&&W.days;
const week=C.week=e=>{if(!days)return null;let s=0;for(let i=0;i<7;i++)s+=days[addD(e,-i)]||0;return s};
const SR=C.SR=W&&W.series,wsum=C.wsum=(k,e,len)=>{const o=SR&&SR[k];if(!o)return null;let s=0;for(let i=0;i<(len||7);i++)s+=o[addD(e,-i)]||0;return s};
const CB=C.CB=GOALS.calib,base=C.base=end>=CB.end,cw=C.cw=days&&base?week(CB.end):null,ci=C.ci=base?wsum("first_open",CB.end):null;
const RC=C.RC=cw!=null?calib("weekly_checks",cw):1,RI=C.RI=base?calib("installs_week",ci):1;C.RCAL={weekly_checks:RC,installs_week:RI};
C.nsGoal=e=>!days||e<CAL_END?null:tgoal(C,"weekly_checks",e,RC);C.nsTarget=e=>{const g=C.nsGoal(e);return g?g[1]:null};
const ENDS=C.ENDS=[];if(end&&days){for(let i=7;i>=0;i--)ENDS.push(addD(end,-7*i));while(ENDS.length>2&&!week(ENDS[0]))ENDS.shift()}
C.wl=e=>"עד "+dm(e);C.td=today();C.yd=addD(C.td,-1);
C.D28=[];if(end)for(let i=27;i>=0;i--)C.D28.push(addD(end,-i));
C.mix=W&&W.W&&addD(W.W[0],-7)<SITE_FROM;   // the previous week began before the site was counted
// the bots board
const BO=C.BO=d.metrics&&d.metrics.bots;C.BL=BO?BO.list.map(o=>Object.assign({},o,{st:bst(o),he:(BN[o.f]||[o.he||o.n,"אחר"])[0],gr:(BN[o.f]||[o.n,"אחר"])[1],dept:botDept(o.f,(BN[o.f]||[0,"אחר"])[1])})):null;
// Google Play: the public store page says whether anyone can install; Play Console, when connected, where the production release stands
const RL=C.RL=d.release&&d.release.ok?d.release:null,top=C.top=RL&&RL.list&&RL.list[0]||null;
const PS=C.PS=d.stats&&d.stats.ok&&d.stats.cur?d.stats:null;
const RU={draft:"עדכון בטיוטה",not_sent_for_review:"עדכון שעוד לא נשלח לבדיקה",in_review:"עדכון בבדיקה",approved_not_published:"עדכון שאושר ומחכה שתפרסם",not_approved:"עדכון שנדחה בבדיקה"};
C.GP=d.play==="live"?{s:top&&top.state==="not_approved"?"bad":"ok",txt:"באוויר בחנות"+(top&&RU[top.state]?" · "+RU[top.state]:"")}:top?{s:(RS[top.state]||[0,"wait"])[1],txt:(RS[top.state]||[top.state?"מצב "+esc(top.state):"מצב לא ידוע"])[0]}:RL?{s:"wait",txt:"עוד אין גרסה בחנות"}:d.play==="review"?{s:"wait",txt:"עדיין לא פתוח לכולם"}:{s:"wait",txt:"לא הצלחתי לבדוק את דף החנות"};
C.live=d.play==="live";C.fdOn=!!(W&&W.fd&&(W.fd.first||W.fd.error));
// installed now: Play's devices on the last day its reports reached, plus first opens minus removals in Analytics since (as the old page)
{const LF=d.daily&&d.daily.life,td0=C.td,rf=(d.events||[]).find(e=>e[0]==="first_open"),rtf=d.rtToday?d.rtToday.first_open:rf?rf[1]:0,pa=PS&&PS.active!=null?PS.activeDay:"";
 let inst=null,instHow="",instMin=false;
 if(LF){const yd0=C.yd,rty=d.rtYday?d.rtYday.first_open||0:0;let fo=LF[td0]?0:rtf,rm=0;instMin=rtf>(LF[td0]?LF[td0][0]:0);if(yd0>pa&&!LF[yd0])fo+=rty;for(const k in LF){const v=LF[k];if(k>pa){fo+=k===td0?Math.max(v[0],rtf):k===yd0?Math.max(v[0],rty):v[0];rm+=v[1]}}
  inst=(pa?PS.active:0)+fo-rm;instHow=(pa?n(PS.active)+" מכשירים לפי Google Play ב-"+dm(pa)+", ועוד ":"")+n(fo)+" התקנות חדשות פחות "+n(rm)+" הסרות "+(pa?"מאז":"מ-1.10")+", לפי גוגל אנליטיקס"+(instMin?". ההתקנות של היום נספרות בינתיים בזמן אמת, כל 10 דקות, עד שגוגל אנליטיקס יעבד את היום":"")}
 else if(pa){inst=PS.active;instHow="לפי Google Play ב-"+dm(pa)}
 const tdv=LF&&LF[td0]?LF[td0][0]:null;C.inst=inst;C.instHow=instHow;C.instMin=instMin;C.instToday=tdv==null?rtf:Math.max(tdv,rtf);C.instTodayMin=tdv==null||rtf>tdv}
// today so far and the last 30 minutes (Analytics' day lags hours; realtime counts only while this screen is open: a minimum)
{const Ed=d.daily&&d.daily.events,T=C.T=Ed&&Ed.today||{},Y=C.Y=Ed&&Ed.yesterday||{},rt=d.events||[],g=C.rt=k=>(rt.find(e=>e[0]===k)||[0,0])[1];C.Ed=!!Ed;
 C.sofar=k=>{const t=Ed&&T[k]?T[k][0]:Ed?0:null,r=d.rtToday&&d.rtToday[k]!=null?d.rtToday[k]:d.events?g(k):0;return t==null?(d.rtToday||d.events?r:null):Math.max(t,r)};
 C.yfull=k=>Ed?Math.max(Y[k]?Y[k][0]:0,d.rtYday&&d.rtYday[k]||0):null;
 C.ck=C.sofar("car_lookup")}
// marks: done tasks and answered decisions, with what was pressed on this screen before the server's copy caught up
C.done=Object.assign({},d.calDone||{});for(const k in calLocal){if(calLocal[k])C.done[k]=calLocal[k];else delete C.done[k]}
C.acts=Object.assign({},d.acts||{});for(const k in actLocal){if(actLocal[k])C.acts[k]=actLocal[k];else delete C.acts[k]}
C.R={};C.att=[];C.M={};
return C}
const calLocal={},actLocal={};
// a metric's result for the answer, computed once
function M(C,id){if(C.R[id])return C.R[id];const m=REG[id];if(!m)return null;let r;try{r=m.calc(C)||{}}catch(e){r={s:"nodata",big:"-",lines:["החישוב נכשל: "+esc(e&&e.message||e)]}}
 r.id=id;r.name=m.name;r.m=m;if(!r.s)r.s="ref";if(r.big==null)r.big="-";if(!r.lines)r.lines=[];r.lines=r.lines.filter(Boolean);C.R[id]=r;C.M[id]=r.s;
 if(r.att&&RANK[r.s]!=null)C.att.push({key:id,s:r.s,prio:r.att.prio,ratio:r.att.ratio==null?1:r.att.ratio,text:r.att.text,short:r.att.short,w:r.att.w});return r}

// the registry: every number on the screen is one of these, with its definition, how it is computed, its source, its owner and its status rule.
// calc(C) returns {s, w, big, unit, dl, gl, gp, gn, lines, win, foot, chart, att, m28, today, drill}
const REG={};
REG.checks={name:"בדיקות רכב בשבוע",dept:null,def:"כמה בדיקות רכב נעשו באפליקציה ובאתר יחד בשבוע שהסתיים אתמול. זה המדד הראשי של לוחית.",how:"גוגל אנליטיקס, האירוע car_lookup, אפליקציה ואתר, 7 ימים עד אתמול (היום לא נספר, כי גוגל מסיים לספור אותו רק למחרת). האתר נספר מ-15.10. זה המספר היחיד עם יעד שבועי, כי לפיו מחליטים ב-31.3: הקו שמוביל מהרמה שלנו בתחילת החודש אל קו ההמשך של ההכרעה. הקו מצויר מחדש בתחילת כל חודש.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,E2=C.E2,end=C.end,cal=C.cal,W=C.W,ge=C.ge,wsum=C.wsum,week=C.week,CB=C.CB;const L=ev?ge(E0,"car_lookup"):null,Lp=ev?ge(E1,"car_lookup"):null,G=end?C.nsGoal(end):null,tg=G?G[1]:null;let s;
  const BS=W&&W.bySource,La=BS&&BS[0].app?BS[0].app[1]:null,Lpa=BS&&BS[1].app?BS[1].app[1]:null,app1=C.mix&&La!=null&&Lpa!=null;
  if(!ev)s="nodata";else if(cal)s="cal";else{s=band(L,G,false,true);if(s==="ok"&&(app1?Lpa>=30&&La<.8*Lpa:Lp>=30&&L<.8*Lp))s="warn"}
  const site=wsum("site_lookup",end),wk=week(end),app=site!=null&&wk!=null?Math.max(0,wk-site):null,SV=W&&W.savers;
  const l1=!ev?"גוגל אנליטיקס לא ענה":tg?n(L/tg*100)+"% מהיעד ("+n(tg)+", טווח "+n(G[0])+" עד "+n(G[2])+")":"שבוע הבסיס הוא "+rng([addD(CB.end,-6),CB.end])+", ולפיו ייקבע היעד";
  const dl=!C.mix?delta(L,Lp):app1?"באפליקציה: "+delta(La,Lpa)+". את האתר עוד אי אפשר להשוות, הוא נספר מ-"+dm(SITE_FROM):"";
  const chart=C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:week(e),s:Math.min(wsum("site_lookup",e)||0,week(e)||0),g:C.nsTarget(e)}))):"";
  const s28=C.SR?wsum("site_lookup",end,28):null,a28=ge(E2,"car_lookup");
  const by=BS?Object.keys(BS[0]).filter(k=>(BS[0][k]||[0,0])[1]||(BS[1][k]||[0,0])[1]).sort((a,b)=>(a==="app"?-1:b==="app"?1:0)||((BS[0][b]||[0,0])[1]-(BS[0][a]||[0,0])[1])):[],tc=by.reduce((a,k)=>a+(BS[0][k]||[0,0])[1],0),pSite=W&&W.W&&addD(W.W[0],-7)>=SITE_FROM,seen=W&&W.srcSeen||[true,true];
  const pv=k=>k==="app"?(BS[1][k]||[0,0])[1]:!pSite||(k!=="unknown"&&!seen[1])?null:(BS[1][k]||[0,0])[1];
  // the cause line under the verdict: the source whose checks moved most from the week before
  let CAU="";if(BS){let bk=null,bd=0;by.forEach(k=>{const p=pv(k);if(p==null)return;const x=(BS[0][k]||[0,0])[1]-p;if(Math.abs(x)>Math.abs(bd)){bd=x;bk=k}});if(bk&&Math.abs(bd)>=10)CAU=(bk==="app"?"באפליקציה":"באתר, "+(SL[bk]||bk))+": "+(bd>0?n(bd)+" בדיקות יותר":n(-bd)+" בדיקות פחות")+" ("+n((BS[0][bk]||[0,0])[1])+" מול "+n(pv(bk))+")"}
  const RI=lgItem(C,"checks"),road=RI&&RI.road&&C.LG.gate?Object.assign({dt:dm(C.LG.gate)},RI.road):null;
  return {s,v:L,L,Lp,tg,road,tt:tg?"היעד "+n(tg):"",cause:CAU,big:n(L),dl,gl:tg?n(L/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?L/tg:0,gn:!tg&&ev?"היעד השבועי ייקבע לפי שבוע הבסיס, "+rng([addD(CB.end,-6),CB.end]):"",
   lines:[l1,app!=null?"באפליקציה <b>"+n(app)+"</b>"+(SV&&SV.car_lookup?" (מ-"+n(SV.car_lookup)+" מכשירים)":"")+", באתר <b>"+n(site)+"</b>":""],win:rng(W&&W.W),foot:"אפליקציה ואתר",chart,
   att:{prio:1,ratio:tg?L/tg:1,text:"בדיקות רכב: "+n(L)+(tg?", היעד "+n(tg):""),short:s==="nodata"?"חסר נתון מגוגל אנליטיקס":"הבדיקות מתחת ליעד"},
   m28:ev?{big:n(a28),lines:[n1(a28/28)+" ביום בממוצע",s28!=null?"באפליקציה "+n(Math.max(0,(wsum("car_lookup",end,28)||0)-s28))+", באתר "+n(s28):""],win:rng(W.M)}:null,
   today:C.ck!=null?{big:n(C.ck),lines:["אתמול, יום שלם: <b>"+n(C.yfull("car_lookup"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("car_lookup"))+"</b>","גוגל אנליטיקס מוסר את היום באיחור של כמה שעות; עד אז הספירה בזמן אמת, כל 10 דקות"]}:null,
   drill:[BS?{h:"לפי מקור ("+rng(W.W)+")",html:tbl(["מקור","בדיקות","חלק","שבוע קודם"],by.map(k=>{const a=BS[0][k]||[0,0];return [k==="app"?"באפליקציה":"באתר: "+esc(SL[k]||k),n(a[1]),tc?Math.round(a[1]*100/tc)+"%":"-",n(pv(k))]}).concat([["<b>סך הכול</b>","<b>"+n(tc)+"</b>","",n(pSite?by.reduce((a,k)=>a+(BS[1][k]||[0,0])[1],0):null)]]))+note("באפליקציה אין מקור לכל פתיחה, ולכן היא שורה אחת. האתר מוסר מקור מ-20.10.")}:null,
    C.SR&&C.SR.car_lookup&&end?{h:"יום אחרי יום, 28 ימים",html:spark(C.D28.map(x=>C.SR.car_lookup[x]||0),C.D28.map(dm))}:null]}}};
REG.installs={name:"התקנות חדשות בשבוע",dept:"marketing",def:"כמה מכשירים בישראל פתחו את האפליקציה בפעם הראשונה בשבוע (התקנה חדשה).",how:"גוגל אנליטיקס, משתמשים חדשים בישראל, 7 ימים עד אתמול. עדכון גרסה לא נספר; התקנה מחדש כן. בלי יעד שבועי: ההתקנות אינן תנאי ב-31.3, ושבוע של כמה עשרות התקנות זז גם בלי סיבה. Google Play סופר אחרת: כל התקנה לפי מכשיר, גם אם האפליקציה עוד לא נפתחה, ובגרף «סך ההתקנות» גם מחו״ל ובלי להוריד הסרות.",src:"גוגל אנליטיקס, Google Play",owner:"שיווק",
 calc(C){const W=C.W,A=W&&W.app,a=A?A[0].newUsers:null,ap=A?A[1].newUsers:null,live=C.live,end=C.end,cal=C.cal,GI=C.RI==null?null:tgoal(C,"installs_week",end,C.RI),tg=live&&!cal&&GI?GI[1]:null,GP=C.GP,PS=C.PS;let s;
  if(a==null)s="nodata";else if(!live)s="early";else if(cal)s="cal";else s=GI?band(a,GI,false,true):"ref";
  const AS=W&&W.appSrc,fam=k=>{const i=k.indexOf("|");return /^fbg_[a-z]{1,20}$/.test(k.slice(i+1))?k.slice(0,i)+"|fb_groups":k},camp=AS&&AS[0].camp?Object.entries(AS[0].camp).reduce((m,e)=>{const k=fam(e[0]);m[k]=(m[k]||0)+e[1];return m},{}):null;
  const nm2=linkNm;
  return {s,v:a,tg,tt:tg?"היעד "+n(tg):"",big:n(a),dl:delta(a,ap),gl:tg?n(a/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?a/tg:0,gn:!live?"עד שהאפליקציה בחנות, מתקינים רק בודקים":GP.s!=="ok"||GP.txt.indexOf("·")>=0?"Google Play: "+GP.txt:"",
   lines:[tg?"היעד "+n(tg)+" (טווח "+n(GI[0])+" עד "+n(GI[2])+")":"",C.instToday!=null?"היום עד עכשיו: <b>"+(C.instTodayMin&&C.instToday>0?"לפחות ":"")+n(C.instToday)+"</b> (לא נכלל בשבוע)":"",C.inst!=null?"מותקנת עכשיו: <b>"+(C.instMin?"לפחות ":"בערך ")+n(C.inst)+"</b> מכשירים בישראל":"",PS&&PS.cur.dev!=null?"ב-Google Play, "+rng(PS.W)+": <b>"+n(PS.cur.dev)+"</b> התקנות"+(PS.cum!=null?", <b>"+n(PS.cum)+"</b> מאז "+dm(PS.cumFrom):""):""],win:rng(W&&W.W),foot:"פתיחה ראשונה של האפליקציה בישראל",
   chart:C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:C.wsum("first_open",e)}))):"",
   att:{prio:5,ratio:tg?a/tg:1,text:"התקנות חדשות: "+n(a)+(tg?", היעד "+n(tg):""),short:s==="nodata"?"חסר נתון על התקנות":"מעט התקנות"},
   m28:A?{big:n(A[2].newUsers),lines:[n1(A[2].newUsers/28)+" ביום בממוצע",'משתמשים בחו"ל, לא נספרים: '+n(A[2].abroadNew)],win:rng(W.M)}:null,
   today:C.instToday!=null?{big:(C.instTodayMin&&C.instToday>0?"לפחות ":"")+n(C.instToday),lines:["אתמול, יום שלם: <b>"+n(C.yfull("first_open"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("first_open"))+"</b>"]}:null,
   drill:[AS?{h:"מאיפה הגיעו ההתקנות ("+rng(W.W)+")",html:'<ul class="kv">'+kv("מצאו את האפליקציה בחנות",n(AS[0].store)+' <small class="flat">(שבוע קודם '+n(AS[1].store)+")</small>","Google Play, חיפוש ודפדוף בחנות")+kv("כל ההתקנות בישראל",n(AS[0].all))+"</ul>"+(camp&&Object.keys(camp).length?tbl(["קישור ונושא","התקינו"],Object.entries(camp).filter(e=>e[1]).sort((a,b)=>b[1]-a[1]).slice(0,10).map(e=>[nm2(e[0]),n(e[1])])):"")}:null,
    PS?{h:"לפי Google Play: המספרים המדויקים, עד "+dm(PS.last),html:'<ul class="kv">'+(PS.active!=null?kv("מכשירים בישראל שהאפליקציה מותקנת בהם, ב-"+dm(PS.activeDay),n(PS.active)):"")+kv("התקנות חדשות, "+rng(PS.W),n(PS.cur.users)+' <small class="flat">(שבוע קודם '+n(PS.prev.users)+")</small>","בישראל, לפי חשבון גוגל")+(PS.cur.dev!=null?kv("התקנות לפי מכשיר, "+rng(PS.W),n(PS.cur.dev)+' <small class="flat">(שבוע קודם '+n(PS.prev.dev)+")</small>","בכל המדינות, כמו בגרפים של Play Console"):"")+(PS.cum!=null?kv("סך ההתקנות מאז "+dm(PS.cumFrom),n(PS.cum),"המספר בגרף «סך ההתקנות» ב-Play Console: לפי מכשיר, בכל המדינות, ולא יורד בהסרה"):"")+kv("הסרות, "+rng(PS.W),n(PS.cur.uninstalls)+' <small class="flat">(שבוע קודם '+n(PS.prev.uninstalls)+")</small>")+(PS.store&&(PS.cur.visitors||PS.prev.visitors)?kv("ביקרו בדף האפליקציה בחנות",n(PS.cur.visitors)+' <small class="flat">(שבוע קודם '+n(PS.prev.visitors)+")</small>"):"")+"</ul>"+note("Google Play סופר כל מי שהתקין, גם אם עוד לא פתח, ומוסר את המספרים באיחור של כמה ימים. הכרטיס סופר רק פתיחה ראשונה בישראל, ולכן הוא נמוך יותר.")}:null]}}};
REG.shares={name:"שיתופים לכל 100 בדיקות",dept:"marketing",def:"כמה שיתופים (דוח רכב או השוואה) היו על כל 100 בדיקות. אם אנשים מעבירים הלאה, לוחית צומחת בלי פרסום.",how:"גוגל אנליטיקס: האירוע share חלקי car_lookup, כפול 100. נספר מהשבוע כשיש בו 100 בדיקות, אחרת מ-28 ימים. בלי יעד: בשבוע יש שיתופים בודדים, ולכן המספר קופץ מעצמו.",src:"גוגל אנליטיקס",owner:"שיווק",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,E2=C.E2,W=C.W,ge=C.ge,cal=C.cal,GS=tgoal(C,"share_per_100",C.end||C.td),Lw=ge(E0,"car_lookup"),Sw=ge(E0,"share"),Lm=ge(E2,"car_lookup"),Sm=ge(E2,"share"),sh=W&&W.shared;let rate=null,win="",s;
  if(!ev)s="nodata";else{if(Lw>=100){rate=Sw/Lw*100;win=rng(W.W)}else if(Lm>=100){rate=Sm/Lm*100;win=rng(W.M)+" (28 ימים, עד שיש 100 בדיקות בשבוע)"}
   if(rate==null)s="early";else if(cal)s="cal";else s=GS?band(rate,GS,false,false):"ref"}
  const arr=sh?sh[0].web+sh[0].app:null,arrp=sh?sh[1].web+sh[1].app:null,Lp1=ge(E1,"car_lookup"),rp=Lp1>=100?ge(E1,"share")/Lp1*100:null;
  const rw=C.ENDS.map(e=>{const l=C.wsum("car_lookup",e),x=C.wsum("share",e);return l>=30&&x!=null?x/l*100:null});
  return {s,v:rate,tt:GS?"היעד "+n1(GS[1])+" · תלוי בשינוי במוצר":"",big:!ev?"-":rate!=null?(rate>=10?n(rate):n1(rate)):n(Sw),unit:!ev||rate!=null?"":"שיתופים",dl:delta1(rate,rp),gl:rate!=null&&!cal&&GS?n(rate/GS[1]*100)+"% מהיעד ("+n1(GS[1])+")":"",gp:rate!=null&&GS?rate/GS[1]:0,gn:rate==null&&ev?"עוד מעט מדי בדיקות כדי לחשב: "+n(Sw)+" שיתופים מתוך "+n(Lw)+" בדיקות":rate!=null&&cal&&GS?"היעד "+n1(GS[1])+" לכל 100 בדיקות":"",
   lines:[!ev?"גוגל אנליטיקס לא ענה":rate!=null?gtxt(GS):"","השבוע: <b>"+n(Sw)+"</b> שיתופים על "+n(Lw)+" בדיקות",sh?"נכנסו מקישור ששותף: <b>"+n(arr)+"</b>"+(arrp!=null?" (שבוע קודם "+n(arrp)+")":""):"",sh&&sh[0].inst?"התקינו את האפליקציה מקישור ששותף: <b>"+n(sh[0].inst)+"</b>":""],win:win||rng(W&&W.W),foot:"אפליקציה ואתר",
   chart:C.ENDS.length?bars(C.ENDS.map((e,i)=>({l:dm(e),v:rw[i]})),{fmt:n1}):"",
   att:{prio:4,ratio:rate!=null&&GS?rate/GS[1]:1,text:"שיתופים: "+n1(rate)+" לכל 100 בדיקות"+(GS?", היעד "+n1(GS[1]):""),short:s==="nodata"?"חסר נתון על שיתופים":"מעט שיתופים"},
   m28:ev?{big:Lm>=100?n1(Sm/Lm*100):n(Sm),unit:Lm>=100?"":"שיתופים",lines:[n(Sm)+" שיתופים על "+n(Lm)+" בדיקות"],win:rng(W.M)}:null,
   today:C.Ed?{big:n(C.sofar("share")),unit:"שיתופים",lines:["על "+n(C.ck)+" בדיקות היום עד עכשיו"]}:null,
   drill:[sh?{h:"קישורים ששותפו והביאו אנשים, לפי סוג",html:'<ul class="kv">'+(Object.entries(sh[0].by||{}).map(e=>kv(VIA[e[0]]||esc(e[0]),n(e[1]))).join("")||kv("עדיין אין כניסות מקישור ששותף",""))+"</ul>"+(sh[0].bar?note("ועוד "+n(sh[0].bar)+' פתיחות מהבר "פתחו באפליקציה" או מהעתקת הקישור בדף שכבר היה פתוח: אותו ביקור, לא נספרות כהגעה מקישור.'):"")}:null]}}};
REG.google={name:"כניסות מגוגל בשבוע",dept:"seo",def:"כמה אנשים הגיעו לאתר מתוצאות חיפוש בגוגל בשבוע.",how:"Search Console, לחיצות, 7 ימים עד לפני 3 ימים (גוגל מוסר באיחור). בלי יעד שבועי: חיפוש נבנה בחודשים, ושבוע של כמה עשרות כניסות זז גם בלי סיבה.",src:"Search Console",owner:"SEO",
 calc(C){const S=C.d.seo,c=S&&S.cur,a=c?Math.round(c.clicks):null,sd=S&&S.range?S.range[1]:null,GC=tgoal(C,"google_clicks_week",sd),exp=GC?GC[1]:null,cal=C.cal;let s;
  if(!c)s="nodata";else if(cal)s="cal";else if(!GC)s="ref";else if(exp<2)s="early";else s=band(a,GC,false,true);
  const ap2=S&&S.prev?Math.round(S.prev.clicks):null,gd=S&&S.days?S.days:[],gw=[];if(sd)for(let i=3;i>=0;i--){const e=addD(sd,-7*i);let v=0,any=false;gd.forEach(r=>{if(r[0]<=e&&r[0]>addD(e,-7)){v+=r[1];any=true}});if(any)gw.push([e,v])}
  const qs=S&&S.queries||[],c28=gd.slice(-28).reduce((x,r)=>x+r[1],0);
  return {s,v:a,tt:exp!=null?"היעד "+(exp>=1?n(exp):n1(exp))+" בשבוע":"",big:n(a),dl:c?delta(a,ap2):"",gl:exp>=1?n(a/exp*100)+"% מהיעד השבועי ("+n(exp)+")":"",gp:exp>=1?a/exp:0,gn:c&&exp<1?gtxtN("google_clicks_week",GC,sd):"",
   lines:[c?gtxtN("google_clicks_week",GC,sd):"Search Console לא ענה",c?"הופענו בתוצאות החיפוש <b>"+n(c.imps)+"</b> פעמים":""],win:S&&S.range?rng(S.range):"",foot:"גוגל מוסר באיחור של 3 ימים",
   chart:gw.length>1?bars(gw.map(x=>({l:dm(x[0]),v:x[1]}))):"",
   att:{prio:2,ratio:exp?a/exp:1,text:"כניסות מגוגל: "+n(a)+(exp>=1?", היעד "+n(exp):""),short:s==="nodata"?"חסר נתון מ-Search Console":"הכניסות מגוגל מתחת ליעד"},
   m28:gd.length?{big:n(c28),lines:[n1(c28/28)+" ביום בממוצע"],win:gd.length?dm(gd[Math.max(0,gd.length-28)][0])+" עד "+dm(gd[gd.length-1][0]):""}:null,today:null,
   drill:[gd.length?{h:"כניסות מגוגל לפי יום, 28 ימים",html:spark(gd.slice(-28).map(x=>x[1]),gd.slice(-28).map(x=>dm(x[0])))}:null,
    {h:"מה חיפשו בגוגל כשהופענו (28 ימים)",html:tbl(["חיפוש","נכנסו","הופענו","מקום ממוצע"],qs.slice().sort((a,b)=>b[1]-a[1]||b[2]-a[2]).slice(0,10).map(r=>[esc(r[0]),n(r[1]),n(r[2]),n(r[4])]))},
    {h:"חיפושים שקרובים לעמוד הראשון",html:tbl(["חיפוש","הופענו","מקום ממוצע"],qs.filter(r=>r[4]>=8&&r[4]<=20&&r[2]>=3).sort((a,b)=>b[2]-a[2]).slice(0,8).map(r=>[esc(r[0]),n(r[2]),n(r[4])]))},
    {h:"הדפים שגוגל הציג (28 ימים)",html:tbl(["דף","נכנסו","הופענו"],(S&&S.pages||[]).slice(0,8).map(r=>[PG(r[0]),n(r[1]),n(r[2])]))+note("נכנסו: לחצו על התוצאה ונכנסו לאתר. הופענו: כמה פעמים הופענו בתוצאות. מקום ממוצע: 1 עד 10 הם העמוד הראשון.")}]}}};
REG.impressions={name:"הופעות בחיפוש גוגל",dept:"seo",def:"כמה פעמים דף של לוחית הופיע בתוצאות החיפוש של גוגל בשבוע, גם בלי לחיצה.",how:"Search Console, הופעות (impressions), אותו חלון כמו הכניסות מגוגל.",src:"Search Console",owner:"SEO",
 calc(C){const S=C.d.seo,c=S&&S.cur,a=c?Math.round(c.imps):null,ap=S&&S.prev?Math.round(S.prev.imps):null,gd=S&&S.days?S.days:[],i28=gd.slice(-28).reduce((x,r)=>x+r[2],0);
  return {s:c?"ref":"nodata",v:a,big:n(a),dl:delta(a,ap),lines:[c?"מקום ממוצע בתוצאות: <b>"+n1(c.pos)+"</b>"+(S.prev?" (שבוע קודם "+n1(S.prev.pos)+")":""):"Search Console לא ענה",c?"שיעור הלחיצה: "+n1(c.ctr*100)+"%":""],win:S&&S.range?rng(S.range):"",foot:"גוגל מוסר באיחור של 3 ימים",
   m28:gd.length?{big:n(i28),lines:[n1(i28/28)+" ביום בממוצע"],win:dm(gd[Math.max(0,gd.length-28)][0])+" עד "+dm(gd[gd.length-1][0])}:null,today:null,
   drill:[gd.length?{h:"הופעות לפי יום, 28 ימים",html:spark(gd.slice(-28).map(x=>x[2]),gd.slice(-28).map(x=>dm(x[0])))}:null]}}};
REG.pages={name:"דפים שמופיעים בגוגל",dept:"seo",def:"כמה מדפי האתר נמצאים באינדקס של גוגל ויכולים להופיע בתוצאות. יותר דפים בגוגל מביאים עם הזמן יותר כניסות בלי פרסום.",how:"בדיקת האינדוקס היומית של Search Console (צילום נתוני SEO). בלי יעד: המספר נקבע במה שמתפרסם ובקצב שבו גוגל מכניס דפים.",src:"Search Console",owner:"SEO",
 calc(C){const X=C.d.metrics&&C.d.metrics.index,ps=!X||X.indexed==null||Date.now()-Date.parse(X.at)>48*3600e3?"nodata":"ref";
  const S=C.d.seo;
  return {s:ps,v:X?X.indexed:null,big:X?n(X.indexed):"-",unit:X?"מתוך "+n(X.total||X.inspected):"",gl:"",gp:0,
   lines:[X?"גוגל ראה ועוד לא הכניס לתוצאות: <b>"+n(X.crawledNotIndexed)+"</b>":"אין עדיין צילום של האינדוקס",X?"נבדק "+hm(X.at):""],win:"היום",foot:"רמה, לא זרם: המספר נמדד להיום",
   att:{prio:3,ratio:1,text:"דפים שמופיעים בגוגל: "+(X?n(X.indexed):"-"),short:ps==="nodata"?"חסר נתון על הדפים בגוגל":""},
   drill:[S&&S.sitemaps&&S.sitemaps.length?{h:"מפת האתר",html:'<ul class="kv">'+S.sitemaps.map(r=>kv('<bdi dir="ltr">'+esc(r.path.replace(/^https?:\/\/[^/]+/,""))+"</bdi>",n(r.submitted)+" דפים"+(r.errors?", "+n(r.errors)+" שגיאות":"")+(r.warnings?", "+n(r.warnings)+" אזהרות":""),r.last?"נקראה "+hm(r.last):"")).join("")+"</ul>"}:null]}}};
REG.googleChecks={name:"בדיקות באתר שהגיעו מחיפוש",dept:"seo",def:"בדיקות רכב באתר שנעשו בכניסה שהגיעה מגוגל או ממנוע חיפוש אחר.",how:"גוגל אנליטיקס: בדיקות באתר לפי מקור הכניסה (google, search), 7 ימים עד אתמול.",src:"גוגל אנליטיקס",owner:"SEO",
 calc(C){const B=C.W&&C.W.bySource,v=B?((B[0].google||[0,0])[1]+(B[0].search||[0,0])[1]):null,p=B?((B[1].google||[0,0])[1]+(B[1].search||[0,0])[1]):null,vis=B?((B[0].google||[0,0])[0]+(B[0].search||[0,0])[0]):null;
  return {s:B?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[B?"מתוך <b>"+n(vis)+"</b> כניסות מחיפוש":"גוגל אנליטיקס לא ענה על המקורות"],win:rng(C.W&&C.W.W),foot:"האתר מוסר מקור מ-20.10"}}};
REG.visits={name:"כניסות לאתר בשבוע",dept:"marketing",def:"כמה פעמים נכנסו לאתר בשבוע. מי שרענן את הדף או חזר באותו ביקור נספר פעם אחת.",how:"גוגל אנליטיקס, האירוע web_visit, 7 ימים עד אתמול. לצידו Cloudflare סופר ביקורים בכל דפי האתר, במדגם.",src:"גוגל אנליטיקס, Cloudflare",owner:"שיווק",
 calc(C){const ev=C.ev,ge=C.ge,E0=C.E0,E1=C.E1,E2=C.E2,W=C.W,v=ev?ge(E0,"web_visit"):null,p=ev?ge(E1,"web_visit"):null,S7=W&&W.sources,tot=S7?S7.reduce((a,r)=>a+r[1],0):null;
  const SRC=h=>!h?"בלי אתר מפנה (הקלדה, וואטסאפ, הודעות)":/^gemini\.google\./.test(h)?"Gemini":/google\./.test(h)?"גוגל":/bing\.|duckduckgo|yahoo|ecosia|yandex/.test(h)?"מנועי חיפוש אחרים":/whatsapp|^wa\.me$/.test(h)?"וואטסאפ":/facebook|^fb\.|^l\.fb\./.test(h)?"פייסבוק":/instagram/.test(h)?"אינסטגרם":/tiktok/.test(h)?"טיקטוק":/youtube|^youtu\.be$/.test(h)?"יוטיוב":/^t\.co$|twitter|^x\.com$/.test(h)?"X (טוויטר)":/linkedin|^lnkd\.in$/.test(h)?"לינקדאין":/telegram|^t\.me$/.test(h)?"טלגרם":/luchit\.app/.test(h)?"מתוך האתר":h;
  const agg=(arr,f)=>{const m={};(arr||[]).forEach(r=>{const k=f(r[0]);m[k]=(m[k]||0)+r[1]});return Object.entries(m).sort((a,b)=>b[1]-a[1])};
  const CH=C.d.daily&&C.d.daily.ch,sb=k=>{const s=String(k||"").toLowerCase();return !s||s==="(not set)"||s==="direct"?"nolink":/^(chatgpt|perplexity|copilot|gemini|claude|openai|deepseek|grok|metaai)/.test(s)?"ai":SL[s]&&s!=="unknown"&&s!=="app"?s:"other"},fold=(o,f)=>{const m={};for(const k in o||{}){const b=f(k);m[b]=(m[b]||0)+o[k]}return m},s7=CH&&CH.site?fold(CH.site[0],sb):null;
  return {s:ev?"ref":"nodata",v,big:n(v),dl:delta(v,p),lines:[ev?"":"גוגל אנליטיקס לא ענה",tot!=null?"לפי Cloudflare, כל דפי האתר: <b>"+n(tot)+"</b> ביקורים ("+rng(W.CW)+")":"",C.d.visitsToday!=null?"היום עד עכשיו: <b>"+n(C.d.visitsToday)+"</b> ביקורים (Cloudflare)":""],win:rng(W&&W.W),foot:"גוגל אנליטיקס",
   chart:C.ENDS.length&&C.SR&&C.SR.web_visit?bars(C.ENDS.map(e=>({l:dm(e),v:addD(e,-6)<SITE_FROM?null:C.wsum("web_visit",e)}))):"",
   m28:ev?{big:n(ge(E2,"web_visit")),lines:[n1(ge(E2,"web_visit")/28)+" ביום בממוצע"],win:rng(W.M)}:null,
   today:C.d.visitsToday!=null||C.Ed?{big:n(C.d.visitsToday!=null?C.d.visitsToday:C.sofar("web_visit")),lines:[C.d.visitsToday!=null?"ביקורים לפי Cloudflare. אתמול, יום שלם: <b>"+n(C.d.visitsYesterday)+"</b>":"כניסות לפי גוגל אנליטיקס. אתמול, יום שלם: <b>"+n(C.yfull("web_visit"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("web_visit"))+"</b> נכנסו, "+n(C.rt("link_landing"))+" מהם מקישור"]}:null,
   drill:[s7?{h:"מאיפה הגיעו לאתר, 7 הימים האחרונים (כולל היום)",html:tbl(["מקור","נכנסו"],Object.entries(s7).sort((a,b)=>b[1]-a[1]).map(e=>[esc(SL[e[0]]||e[0]),n(e[1])]))+note("לפי המקור שהדף מוסר (מ-20.10). וואטסאפ לרוב לא מוסר מאיפה הגיעו, ולכן קישור רגיל נספר כ«בלי מקור מזוהה»; הקישור luchit.app/go/wa נספר בוודאות.")}:null,
    S7?{h:"ביקורים לפי אתר מפנה, לפי Cloudflare ("+rng(W.CW)+")",html:tbl(["מקור","ביקורים"],agg(S7,SRC).filter(r=>r[1]>0).map(r=>[esc(r[0]),n(r[1])]))}:null,
    W&&W.pages?{h:"הדפים שהכי נצפו",html:tbl(["דף","צפיות"],W.pages.slice(0,8).map(r=>[PG(r[0]),n(r[2])]))+note("Cloudflare סופר במדגם, ולכן המספרים מעוגלים לעשרות.")}:null]}}};
REG.campChecks={name:"בדיקות מקישורים שלנו",dept:"marketing",def:"בדיקות רכב באתר שהגיעו מקישור מסומן שלנו (go/ עם נושא): פוסטים, קבוצות, ביו, מגזין.",how:"גוגל אנליטיקס: בדיקות באתר לפי הרשת והנושא של הקישור, 7 ימים עד אתמול. נושאים נמדדים מ-23.10. קבוצות פייסבוק מקובצות לשורה אחת.",src:"גוגל אנליטיקס",owner:"שיווק",
 calc(C){const W=C.W,BC=W&&W.byCamp,fam=k=>{const i=k.indexOf("|");return /^fbg_[a-z]{1,20}$/.test(k.slice(i+1))?k.slice(0,i)+"|fb_groups":k},mg=o=>{const r={};for(const k in o||{}){const m=fam(k),v=o[k];r[m]=[(r[m]||[0,0])[0]+v[0],(r[m]||[0,0])[1]+v[1]]}return r};
  const cv=BC?mg(BC[0]):null,cp=BC?mg(BC[1]):null,sum=o=>o?Object.values(o).reduce((a,v)=>a+v[1],0):null,v=sum(cv),p=sum(cp),vis=cv?Object.values(cv).reduce((a,x)=>a+x[0],0):null;
  const AS=W&&W.appSrc,AC=AS&&AS[0].camp?(()=>{const r={};for(const k in AS[0].camp){const m=fam(k);r[m]=(r[m]||0)+AS[0].camp[k]}return r})():null;
  const nm2=linkNm;
  const ks=cv?Object.keys(Object.assign({},cv,AC||{})).filter(k=>(cv[k]||[0,0])[1]||(cv[k]||[0,0])[0]||(AC&&AC[k])).sort((a,b)=>(cv[b]||[0,0])[1]-(cv[a]||[0,0])[1]||((AC&&AC[b])||0)-((AC&&AC[a])||0)):[],top=ks[0];
  const SO=W&&W.social;
  return {s:BC?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[BC?"מ-<b>"+n(vis)+"</b> כניסות מקישורים מסומנים":"אין נתון מגוגל אנליטיקס",top?"הכי הרבה: "+nm2(top)+" ("+n(cv[top][1])+")":""],win:rng(W&&W.W),foot:"קישורי go/ עם נושא",rows:ks.map(k=>({nm:nm2(k),vi:(cv[k]||[0,0])[0],ck:(cv[k]||[0,0])[1],ins:AC&&AC[k]||0})),
   drill:[{h:"לפי קישור ונושא ("+rng(W&&W.W)+")",html:ks.length?tbl(["קישור","נכנסו לאתר","בדיקות רכב","התקינו"],ks.map(k=>[nm2(k),n((cv[k]||[0,0])[0]),n((cv[k]||[0,0])[1]),n(AC&&AC[k]||0)]))+note("כל קישור luchit.app/go/ נספר לפי הרשת והנושא שלו. התקינו: פתיחה ראשונה של האפליקציה אחרי הורדה דרך הקישור."):note("עוד אין השבוע כניסות מקישור עם נושא.")},
    SO?{h:"מהאתר לעמודים שלנו ברשתות",html:tbl(["עמוד","לחיצות השבוע","שבוע קודם"],[...new Set(["facebook","instagram","tiktok",...Object.keys(SO[0]),...Object.keys(SO[1])])].map(k=>[esc(SL[k]||k),n(SO[0][k]||0),n(SO[1][k]||0)]))}:null]}}};
REG.organic={name:"צמיחה בלי דחיפה",dept:"marketing",def:"החלק של בדיקות האתר שהגיעו ממקורות שאינם קישורי קמפיין שלנו: גוגל, מנועי חיפוש, ישיר, דפים אחרים באתר, דוחות ששותפו, עוזרי AI ואתרים אחרים. שאלה 1 של החודש.",how:"גוגל אנליטיקס, בדיקות באתר לפי מקור, 7 ימים עד אתמול. הסף 25% מהבדיקות שהמקור שלהן ידוע, ועלייה של 20% בשבוע. נשפט מ-30 בדיקות עם מקור ידוע.",src:"גוגל אנליטיקס",owner:"שיווק, אסטרטגיה",
 calc(C){const W=C.W,ORG=["google","search","direct","site","share","ai","other"],B=W&&W.bySource,seen=W&&W.srcSeen||[false,false],AS=W&&W.appSrc;
  const sc=(o,ks)=>ks.reduce((a,k)=>a+((o&&o[k]||[0,0])[1]),0),known=o=>Object.keys(o||{}).filter(k=>k!=="app"&&k!=="unknown");
  const o0=B?sc(B[0],ORG):null,m0=B?sc(B[0],known(B[0])):null,o1=B&&seen[1]?sc(B[1],ORG):null,sh=m0?o0/m0*100:null,gr=o1?(o0-o1)/o1*100:null;let s,w,r;
  if(!B){s="nodata";r="גוגל אנליטיקס לא ענה על המקורות."}
  else if(!seen[0]||m0<30){s="early";r="מעט נתונים עדיין: "+n(m0)+" בדיקות באתר שהמקור שלהן ידוע. צריך לפחות 30 בשבוע."}
  else if(sh<25){s="warn";w="מתחת ל-25%";r="ההכרעה ב-22.11 הייתה «עוד לא», ולכן החודש מוקדש להפצה: שותפויות, קהילות, סוחרים. ההכרעה הבאה ב-22.12."}
  else if(gr!=null&&gr>=20){s="ok";w="יש משיכה";r="מעל 25% ועולה ב-20% בשבוע או יותר: אפשר להתחיל להשקיע בלולאות (שיתוף, הפניות)."}
  else{s="warn";w="עוד לא צומח";r="מעל 25%, אבל עוד לא עולה ב-20% בשבוע. ההכרעה הבאה ב-22.12."}
  return {s,w,v:sh,big:pc(sh),unit:"מבדיקות האתר",read:r,dl:gr!=null?'<bdi dir="ltr">'+(gr>0?"+":"")+n(gr)+"%</bdi> בבדיקות האורגניות מול השבוע הקודם":"",lines:[B?"<b>"+n(o0)+"</b> בדיקות ממקורות שאינם קמפיין"+(o1!=null?" (שבוע קודם "+n(o1)+")":"")+", מתוך "+n(m0)+" עם מקור ידוע":"",r],win:rng(W&&W.W),foot:"הסף 25%, וצמיחה של 20% בשבוע",
   drill:[B?{h:"המספרים",html:'<ul class="kv">'+kv("בדיקות באתר ממקורות שאינם קישורי קמפיין",n(o0)+(o1!=null?' <small class="flat">(שבוע קודם '+n(o1)+")</small>":""),"גוגל, מנועי חיפוש, ישיר, דפים אחרים באתר, דוחות ששותפו, עוזרי AI ואתרים אחרים")+kv("החלק שלהן מהבדיקות באתר",pc(sh),"מתוך "+n(m0)+" בדיקות שהמקור שלהן ידוע · הסף 25%")+(gr!=null?kv("שינוי מהשבוע הקודם",'<bdi dir="ltr">'+(gr>0?"+":"")+n(gr)+"%</bdi>","הסף לצמיחה: 20% בשבוע"):"")+(AS?kv("התקנות שמצאו את האפליקציה בחנות",n(AS[0].store)+' <small class="flat">(שבוע קודם '+n(AS[1].store)+")</small>","מתוך "+n(AS[0].all)+" התקנות חדשות בישראל השבוע"):"")+"</ul>"+note('בדיקות באפליקציה לא נכללות, כי לפתיחה של האפליקציה אין מקור. "ישיר" כולל גם קישור שנשלח בוואטסאפ בלי סימון, ולכן המספר אופטימי במעט.')}:null]}}};
REG.siteChecks={name:"בדיקות רכב באתר",dept:"data",def:"בדיקות רכב שנעשו באתר (לא באפליקציה) בשבוע, ומאיפה הגיעו.",how:"גוגל אנליטיקס, בדיקות באתר לפי יום (site_lookup) ולפי מקור, 7 ימים עד אתמול. האתר נספר מ-15.10 ומוסר מקור מ-20.10.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const W=C.W,end=C.end,v=C.wsum("site_lookup",end),p=end?C.wsum("site_lookup",addD(end,-7)):null,wk=C.week(end),B=W&&W.bySource;
  const G=[["social","רשתות וקישורים שלנו",["facebook","instagram","tiktok","youtube","whatsapp","linkedin","newsletter","press","dealer","qr"]],["search","חיפוש בגוגל ובמנועים אחרים",["google","search"]],["direct","ישיר, בלי מקור מזוהה",["direct"]],["share","דוחות רכב ששותפו",["share"]],["site","מדפים אחרים באתר",["site"]],["ai","עוזרי AI (ChatGPT ודומיהם)",["ai"]],["other","אתרים ואפליקציות אחרים",["other"]]];
  const c=B&&B[0],rows=c?G.map(x=>[x[1],x[2].reduce((a,k)=>a+((c[k]||[0,0])[1]),0)]):[],tot=rows.reduce((a,r)=>a+r[1],0),unk=c?(c.unknown||[0,0])[1]:0,top=rows.slice().sort((a,b)=>b[1]-a[1])[0];
  return {s:v!=null?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[v!=null&&wk?n(v/wk*100)+"% מכל הבדיקות השבוע":"",top&&tot?"הכי הרבה: "+top[0]+", "+n(top[1]/tot*100)+"%":""],win:rng(W&&W.W),foot:"האתר נספר מ-15.10",
   chart:C.ENDS.length&&C.SR&&C.SR.site_lookup?bars(C.ENDS.map(e=>({l:dm(e),v:addD(e,-6)<SITE_FROM?null:C.wsum("site_lookup",e)}))):"",
   m28:C.SR?{big:n(C.wsum("site_lookup",end,28)),lines:[],win:rng(W.M)}:null,today:C.Ed?{big:n(C.sofar("car_lookup")),unit:"בדיקות באפליקציה ובאתר יחד",lines:["הפיצול לאתר ולאפליקציה נספר רק ליום שלם"]}:null,
   drill:[tot?{h:"לפי מקור ("+rng(W.W)+")",html:rows.map(r=>'<div class="brk"><span>'+r[0]+'</span><div class="bb"><i style="width:'+(r[1]/tot*100)+'%;--c:var(--site)"></i></div><b>'+n(r[1])+"</b></div>").join("")+(unk?note("ועוד "+n(unk)+" בדיקות באתר בלי מקור: לפני 20.10, כשהמקור עוד לא נמדד."):"")+note("עוזרי AI: קישורים מתוך תשובות של ChatGPT, Perplexity, Copilot ודומיהם, מ-12.11. לפני כן הם נספרו באתרים אחרים. Gemini נספר בינתיים בתוך גוגל.")}:null]}}};
REG.checksApp={name:"בדיקות רכב באפליקציה",dept:"data",def:"בדיקות רכב שנעשו באפליקציה בשבוע, וכמה מכשירים עשו אותן.",how:"גוגל אנליטיקס: כל הבדיקות (car_lookup) פחות הבדיקות באתר, ומכשירים שבדקו (savers). 7 ימים עד אתמול.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const W=C.W,end=C.end,wk=C.week(end),site=C.wsum("site_lookup",end),v=wk!=null&&site!=null?Math.max(0,wk-site):null,wp=end?C.week(addD(end,-7)):null,sp=end?C.wsum("site_lookup",addD(end,-7)):null,p=wp!=null&&sp!=null?Math.max(0,wp-sp):null,SV=W&&W.savers,SP=W&&W.saversP;
  return {s:v!=null?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[SV?"<b>"+n(SV.car_lookup)+"</b> מכשירים בדקו רכב"+(SP?" (שבוע קודם "+n(SP.car_lookup)+")":""):"",SV&&SV.car_lookup?n1(v/SV.car_lookup)+" בדיקות למכשיר בממוצע":""],win:rng(W&&W.W),foot:"גוגל אנליטיקס",
   chart:C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:Math.max(0,(C.week(e)||0)-Math.min(C.wsum("site_lookup",e)||0,C.week(e)||0))}))):""}}};

REG.store={name:"Google Play",dept:"release",def:"האם אפשר להתקין את האפליקציה מהחנות, ומה מצב הגרסה האחרונה בבדיקה של גוגל.",how:"דף החנות הציבורי נבדק כל שעה; Play Console, כשהוא מחובר, מוסר את מצב גרסת הייצור.",src:"Google Play, Play Console",owner:"מוצר ושחרורים",
 calc(C){const GP=C.GP,top=C.top,RL=C.RL,d=C.d,pt=hm(d.playAt);
  return {s:GP.s,w:GP.s==="ok"?"באוויר":GP.s==="bad"?"נדחתה":"",big:top?esc(top.name||""):d.play==="live"?"באוויר":"-",unit:top?(RS[top.state]||["מצב לא ידוע"])[0]:"",lines:[GP.txt,top?"לפי Play Console"+(RL.at?", נבדק ב-"+hm(RL.at):""):"",!top&&(d.play==="live"||!RL)?(pt?"דף החנות הציבורי נבדק ב-"+pt+".":"דף החנות הציבורי נבדק כל שעה."):"",d.play!=="live"&&!(top||RL)?"הבקשה הוגשה ב-"+dm(SUBMITTED)+". אישור Google מגיע במייל ובקונסול.":""],win:"עכשיו",foot:"מצב, לא זרם",
   att:{prio:0,ratio:0,text:"Google Play: הגרסה החדשה נדחתה בבדיקה של גוגל. הסיבה במייל ובקונסול",short:"גרסה חדשה נדחתה בבדיקה של גוגל",w:"נדחתה"},
   drill:[RL&&RL.list&&RL.list.length?{h:"גרסאות בקונסול",html:'<ul class="kv">'+RL.list.map(r=>kv(esc(r.name||"")+(r.code?' <small class="flat">('+n(r.code)+")</small>":""),(RS[r.state]||[esc(r.state||"")])[0])).join("")+"</ul>"}:null]}}};
REG.rating={name:"דירוג בחנות",dept:"release",def:"הדירוג הממוצע ב-Google Play ומספר הדירוגים, מאז ההשקה.",how:"דוחות Google Play (באיחור של כמה ימים). תקין: 4.5 ומעלה; נשפט מ-5 דירוגים. היעד של 31.3 (לבקשתך, 19.11): 4.5 ומעלה עם 60 דירוגים.",src:"Google Play",owner:"מוצר ושחרורים",
 calc(C){const RA=C.d.rating&&C.d.rating.ok?C.d.rating:null,s=!RA?"nodata":RA.n<5?"early":RA.avg>=4.5?"ok":"warn",left=RA?Math.max(0,60-RA.n):60;
  return {s,w:s==="warn"?"מתחת ל-4.5":"",tt:"התנאי ל-31.3: 4.5 ומעלה ו-60 דירוגים",v:RA?RA.avg:null,big:RA&&RA.avg!=null?n1(RA.avg):"-",unit:RA?"★ מתוך 5":"",gl:RA?n(Math.min(100,RA.n/60*100))+"% מהדרך ל-60 דירוגים":"",gp:RA?RA.n/60:0,
   lines:[RA?"<b>"+n(RA.n)+"</b> דירוגים, "+n(RA.txt)+" מהם עם ביקורת כתובה":"עוד אין דירוגים בדוחות של Google Play. הם מתעדכנים פעם ביום, באיחור של כמה ימים.",RA?(left?"עד היעד של 31.3 (דירוג 4.5 ומעלה ו-60 דירוגים) חסרים עוד <b>"+n(left)+"</b>":"יש מספיק דירוגים ליעד של 31.3 (60)"):"",RA&&RA.own?"הממוצע מחושב מהביקורות":"",RA&&RA.last?"נתון אחרון מ-"+dm(RA.last):""],win:"מאז ההשקה",foot:"Google Play, באיחור של כמה ימים",
   drill:[]}}};
REG.crashes={name:"קריסות של האפליקציה",dept:"release",def:"כמה פעמים האפליקציה קרסה בשבוע, ובאיזה חלק מהמכשירים שפתחו אותה.",how:"גוגל אנליטיקס, האירוע app_exception: מכשירים שקרסו חלקי המכשירים שפתחו את האפליקציה בשבוע. תקין: עד 1% מהמכשירים; צהוב: עד 2%; אדום: מעל 2%. נשפט מ-50 מכשירים. אחרי שחרור גרסה שומר הקריסות משווה ל-7 הימים שלפניו.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,ge=C.ge,A=C.W&&C.W.app,cr=ev?ge(E0,"app_exception"):null,cu=ev?ge(E0,"app_exception",1):null,crp=ev?ge(E1,"app_exception"):null,tot=A?A[0].totalUsers:null,rate=cu!=null&&tot?cu/tot*100:null;
  const s=!ev?"nodata":!tot||tot<50?"early":rate<=1?"ok":rate<=2?"warn":"bad";
  return {s,tt:"הרף: עד 1% מהמכשירים",w:s==="bad"?"הרבה קריסות":s==="warn"?"מעט יותר מהרגיל":"",v:cr,big:n(cr),unit:cr===1?"קריסה":"קריסות",dl:delta(cr,crp),lines:[rate!=null?"<b>"+pc(rate)+"</b> מהמכשירים שפתחו את האפליקציה ("+n(cu)+" מתוך "+n(tot)+")":ev?"אין עדיין מספיק מכשירים כדי לשפוט":"גוגל אנליטיקס לא ענה","תקין: עד 1% מהמכשירים"],win:rng(C.W&&C.W.W),foot:"גוגל אנליטיקס",
   chart:C.W&&C.W.e28&&C.W.e28.app_exception?spark(C.W.e28.app_exception.a.map((x,i)=>x+C.W.e28.app_exception.w[i]),C.D28.map(dm)):"",
   att:{prio:6,ratio:rate!=null?1/Math.max(rate,.01):1,text:"קריסות: "+n(cr)+" בשבוע, "+pc(rate)+" מהמכשירים",short:s==="bad"?"הרבה קריסות באפליקציה":"קצת יותר קריסות"},
   today:C.Ed?{big:n(C.sofar("app_exception")),unit:"קריסות היום",lines:["30 הדקות האחרונות: <b>"+n(C.rt("app_exception"))+"</b>"]}:null}}};
REG.saves={name:"שמירת רכב אחרי בדיקה",dept:"release",def:"איזה חלק מהמכשירים באפליקציה שבדקו רכב השבוע שמרו אותו ברשימה. שמירה היא הרגע שמחזיר אנשים.",how:"גוגל אנליטיקס: מכשירים ששמרו רכב (car_save) חלקי מכשירים שבדקו (car_lookup), 7 ימים עד אתמול. בלי יעד: המספר זז כשהאפליקציה משתנה, ולכן נשפט בכל גרסה חדשה. אחוז מחושב מ-50 מכשירים ומעלה.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const SV=C.W&&C.W.savers,SP=C.W&&C.W.saversP,Lu=SV?SV.car_lookup||0:null,Su=SV?SV.car_save||0:null,r=Lu>=50?Su/Lu*100:null,rp=SP&&SP.car_lookup>=50?(SP.car_save||0)/SP.car_lookup*100:null;
  const s=!SV?"nodata":Lu<50?"early":"ref",D=C.W&&C.W.door,g=(k,i)=>D&&D[k]?D[k][i]:0;
  return {s,w:"",v:r,big:r!=null?pc(r):SV?n(Su):"-",unit:r!=null?"מהבודקים":SV?"שמרו":"",dl:delta1(r,rp),gl:"",gp:0,gn:SV&&r==null?"מעט מדי מכשירים בדקו רכב השבוע כדי לחשב אחוז: "+n(Su)+" שמרו מתוך "+n(Lu):"",
   lines:[SV?"<b>"+n(Su)+"</b> מכשירים שמרו, מתוך "+n(Lu)+" שבדקו":"אין נתון מגוגל אנליטיקס על מכשירים ששמרו רכב"],win:rng(C.W&&C.W.W),foot:"מכשירים באפליקציה",
   chart:C.ENDS.length&&C.SR&&C.SR.car_save?bars(C.ENDS.map(e=>({l:dm(e),v:C.wsum("car_save",e)}))):"",
   att:{prio:6,ratio:r!=null?r/15:1,text:"שמירת רכב: "+pc(r)+" מהבודקים",short:"מעט שומרים רכב אחרי בדיקה"},
   drill:[D&&(D.shown||D.overview||D.menu||D.home)?{h:"תיק הרכב: הדלת בסקירה (מ-1.38)",html:'<ul class="kv">'+kv("הצגת השורה «פתיחת תיק»",n(g("shown",0)),"שבוע קודם "+n(g("shown",1)))+kv("תיקים שנפתחו מהשורה",n(g("overview",0)),"שבוע קודם "+n(g("overview",1)))+kv("תיקים שנפתחו מהתפריט",n(g("menu",0)))+kv("תיקים שנפתחו ממסך הבית",n(g("home",0)))+"</ul>"+note(g("shown",0)>=20?"מתוך מי שראה את השורה, "+n1(g("overview",0)/Math.max(1,g("shown",0))*100)+"% פתחו תיק.":"עדיין מעט הצגות של השורה כדי לחשב אחוז.")}:null]}}};
REG.return7={name:"רכב שמור מחזיר אנשים?",dept:"release",def:"פי כמה חוזרים בשבוע הראשון מי ששמרו רכב ביום ההתקנה, לעומת מי שלא שמרו. שאלה 2 של החודש.",how:"גוגל אנליטיקס, התקנות מ-1.36 (מ-21.10) שעבר עליהן שבוע שלם: חזרה בימים 1 עד 7. הסף: פי 3. ההחלטה נחשבת רק מ-40 ששמרו, ש-5 מהם חזרו, ו-20 לפחות שלא שמרו.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const W=C.W,end=C.end,Cq=W&&W.coh,mat=end?addD(end,-7):null;let I=0,Sv=0,N1=0,N0=0,R1=0,R0=0,Est=0;
  for(const day in Cq||{}){if(day<QF)continue;const o=Cq[day],sv=o[1];I+=o[0];Sv+=o[1];Est+=o[4]||0;if(day<=mat){N1+=sv;N0+=Math.max(0,o[0]-sv);R1+=o[2];R0+=o[3]}}
  const r1=N1?R1/N1*100:null,r0=N0?R0/N0*100:null,x=r1==null||r0==null?null:r0>0?r1/r0:r1>0?Infinity:null;let s,w,r;
  if(!W||!end||end<QF){s="wait";w="ממתין לנתונים";r="הנתונים מתחילים עם 1.36: כל יום התקנות נכנס לחשבון שבוע אחרי שהותקן."}
  else if(!Cq){s="nodata";r="גוגל אנליטיקס לא ענה."}
  else if(N1<40||R1<5||N0<20){s="early";r="מעט נתונים עדיין: "+n(N1)+" ששמרו ו-"+n(R1)+" שחזרו, מתוך מי שעבר עליו שבוע שלם. ההחלטה נחשבת מ-40 ששמרו, 5 שחזרו ו-20 שלא שמרו; אחרת היא עוברת מ-22.11 ל-6.12."}
  else if(x>=3){s="ok";w="השמירה מחזירה";r="מי ששמר רכב חוזר פי 3 או יותר: השמירה היא המנוף, וכדאי לחזק את רגע השמירה אחרי בדיקה."}
  else{s="warn";w="פחות מפי 3";r="השמירה לא מחזירה מספיק: אם זה יישאר כך, מפסיקים לדחוף התקנות, ולוחית היא כלי אתר לשימוש חד-פעמי."}
  return {s,w,v:x,big:x==null?"-":x===Infinity?"∞":"פי "+n1(x),unit:x==null?"":x>=1?"שומרים חוזרים יותר":"שומרים חוזרים פחות",tt:"קו ההחלטה: פי 3",read:r,lines:[r1!=null?"חזרו: <b>"+pc(r1)+"</b> ממי ששמרו, <b>"+pc(r0)+"</b> ממי שלא":"",s==="early"||s==="wait"?"":"הסף: פי 3"],win:"התקנות מ-"+dm(QF)+(mat?" עד "+dm(mat):""),foot:"עד 22.11, אחרת 6.12",
   drill:[s==="wait"||!Cq?null:{h:"המספרים",html:'<ul class="kv">'+kv("התקנות חדשות מ-1.36",n(I),"מ-"+dm(QF)+" עד "+(end?dm(end):"-")+", בישראל")+kv("שמרו רכב ביום ההתקנה",n(Sv)+(I?' <small class="flat">('+pc(Sv/I*100)+")</small>":""),"אחוז השומרים מתוך המתקינים")+kv("חזרו בתוך 7 ימים, מי ששמר",N1?n(R1)+" מתוך "+n(N1)+' <small class="flat">('+pc(r1)+")</small>":"-","התקנות שעבר עליהן שבוע שלם"+(mat&&mat>=QF?" (עד "+dm(mat)+")":""))+kv("חזרו בתוך 7 ימים, מי שלא שמר",N0?n(R0)+" מתוך "+n(N0)+' <small class="flat">('+pc(r0)+")</small>":"-","")+kv("פי כמה חוזרים מי ששמרו",x==null?"-":x===Infinity?"רק הם חזרו":"פי "+n1(x),"הסף: פי 3")+"</ul>"+(Est?note("הערכה: האפליקציה לא שולחת כרגע את יום ההתקנה, ולכן "+n(Est)+" שמירות וחזרות שויכו לפי התאריך שלהן."):"")}]}}};
// the save plan (CEO 24.11.2026): saves by door per 100 checks, alerts by kind, and saver return at 7, 30 and 60 days. Context rows: no goal,
// no colour judgement; numbers show from the first answer (strategy: x1.5 at 30 days stands beside the 7-day line, the line itself unchanged)
const DOOR_HE={star:"הכוכב",file:"תיק הרכב",recv:"אחרי הבדיקה",buy_ask:"שאלת הקנייה",plus:"«+»",compare:"השוואה",other:"אחר"};
REG.saveDoor={name:"שמירות לפי דלת",dept:"release",def:"כמה שמירות רכב יש לכל 100 בדיקות, לפי הכפתור שממנו שמרו, באפליקציה ובאתר. לידן: איזה חלק מהשמירות בוטל.",how:"גוגל אנליטיקס: car_save ו-car_unsave לפי from, חלקי car_lookup, 7 ימים עד אתמול. הכוכב כולל את כפתור השמירה של כל לשונית.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const D=C.W&&C.W.sdoor;if(!D)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};const sum=o=>Object.values(o).reduce((a,b)=>a+b,0),per=(o,i)=>o[i].checks?sum(o[i].save)/o[i].checks*100:null;
  const a=per(D.app,0),w=per(D.web,0),ap=per(D.app,1),row=(pf,he)=>{const o=D[pf][0],t=sum(o.save);return t?he+": "+Object.keys(o.save).sort((x,y)=>o.save[y]-o.save[x]).map(k=>DOOR_HE[k]+" <b>"+n1(o.save[k]/(o.checks||1)*100)+"</b>").join(", ")+" לכל 100 בדיקות; בוטלו "+pc(sum(o.unsave)/t*100):he+": אין שמירות"};
  return {s:"ok",v:a,big:a!=null?n1(a):"-",unit:"שמירות לכל 100 בדיקות באפליקציה",dl:delta1(a,ap),lines:[row("app","אפליקציה"),row("web","אתר")+(w!=null?" (סך "+n1(w)+")":""),D.androidWeb&&D.androidWeb[0].saves?"אתר באנדרואיד: <b>"+n(D.androidWeb[0].ask)+"</b> לחצו «לאפליקציה» אחרי שמירה, מתוך "+n(D.androidWeb[0].saves)+" שמירות":""],win:rng(C.W.W),foot:"שורת הקשר, בלי יעד"}}};
REG.alerts={name:"התראות שנשלחו ונפתחו",dept:"release",def:"כמה התראות נשלחו לרכבים שמורים בכל שבוע, לפי סוג, וכמה מהן נפתחו.",how:"גוגל אנליטיקס: notif_sent ו-notif_open לפי kind, ארבעה שבועות. באפליקציה בלבד, ממכשירים שלא כיבו את הסטטיסטיקה.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const A=C.W&&C.W.alerts,AK={owner:"בעלות חדשה",stl:"הסדר פשרה חדש",svc:"תזכורת טיפול",test:"טסט שעומד לפוג",recall:"ריקול חדש",doc:"תוקף ביטוח ומסמכים",status:"ירידה מהכביש",mods:"שינוי רשום"};
  if(!A)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};let S=0,O=0;const L=[],K=[];
  for(const k of Object.keys(A).sort()){let s=0,o=0;for(const wk in A[k]){s+=A[k][wk][0];o+=A[k][wk][1]}S+=s;O+=o;const nm=AK[k]||k;if(s)K.push([nm,s]);L.push(esc(nm)+": <b>"+n(s)+"</b> נשלחו, "+n(o)+" נפתחו"+(s?" ("+pc(o/s*100)+")":""))}
  K.sort((x,y)=>y[1]-x[1]);
  return {s:S?"ok":"early",big:S?pc(O/S*100):"-",unit:S?"מההתראות נפתחו":"עוד לא נשלחו התראות",lines:L.length?L:["אין התראות בארבעת השבועות"],win:"ארבעה שבועות עד "+(C.end?dm(C.end):"-"),foot:"שורת הקשר, בלי יעד",sent:S,opened:O,kinds:K}}};
REG.retWin={name:"שומרים מול לא שומרים: חזרה ב-7, 30 ו-60 יום",dept:"release",def:"פי כמה חוזרים מי ששמרו רכב ביום ההתקנה, לעומת מכשירים חדשים שבדקו רכב ולא שמרו, בתוך 7, 30 ו-60 יום. כל חלון נספר רק על שבועות התקנה שעבר עליהם החלון כולו.",how:"גוגל אנליטיקס, משפך: מ-first_save (שומרים) או מבדיקת רכב של מכשיר חדש שלא שמר, אל ביקור חדש בתוך החלון; לפי שבוע התקנה, מ-21.10. נשאל פעם ביום. הקו של תיק הרכב (פי 1.5) לא משתנה כאן.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const R=C.W&&C.W.retWin;if(!R)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};const x=d=>{const o=R[d];if(!o||!o.s.n||!o.ns.n)return null;const a=o.s.back/o.s.n,b=o.ns.back/o.ns.n;return b>0?a/b:null};
  const L=[7,30,60].map(d=>{const o=R[d];if(!o||!o.s.n)return d+" יום: עוד אין שבוע התקנה שעבר עליו החלון";const v=x(d);return d+" יום: "+(v!=null?"פי <b>"+n1(v)+"</b>":"-")+" (שמרו "+n(o.s.n)+", מהם חזרו "+n(o.s.back)+"; לא שמרו "+n(o.ns.n)+", מהם חזרו "+n(o.ns.back)+")"});
  const v30=x(30);return {s:v30!=null?"ok":"early",v:v30,big:v30!=null?"פי "+n1(v30):"-",unit:"ב-30 יום",tt:"קו תיק הרכב: פי 1.5",lines:L,win:"התקנות מ-"+dm("2026-10-21"),foot:"שורת הקשר, בלי יעד"}}};
// live goals that only the server computes (day-1 return, a save on install day): the week it last judged and the target now
function lgReg(k){return C=>{const i=lgItem(C,k);if(!i)return {s:"nodata",lines:["היעדים החיים עוד לא חושבו"]};const f=x=>gF(i.u,x),wk=i.wk?[i.wk,addD(i.wk,6)]:null;
 return {s:i.v==null?"nodata":i.watch?(i.s==="early"?"early":"ref"):i.tgt==null&&i.s==="cal"?"cal":i.s,v:i.v,big:f(i.v),watch:i.watch,err90:i.lo!=null&&i.hi!=null?[f(i.lo),f(i.hi)]:null,pooled:i.pooled,tt:i.watch?"":i.T!=null?"היעד "+f(i.T):i.now!=null?"היעד "+f(i.now):"",gl:i.tgt!=null?"באותו שבוע: "+f(i.v)+" מול "+f(i.tgt):"",
  lines:[wk?(i.watch?"השבוע שנמדד: ":"השבוע שנשפט: ")+rng(wk)+(i.lag?" (שבוע אחרי, כשהנתון שלם)":""):"",i.cur!=null?"הנוכחי: "+f(i.cur):""],win:wk?rng(wk):"",foot:i.watch?"מחושב בשרת פעם בשבוע, בלי יעד":"מחושב בשרת עם היעדים החיים, ונשפט כל יום ראשון"}}}
REG.d1={name:"חזרה למחרת, משתמשים חדשים",dept:"release",def:"איזה חלק מהמשתמשים החדשים באפליקציה חזרו אליה למחרת היום הראשון.",how:"גוגל אנליטיקס, קבוצות לפי יום הפתיחה הראשונה: מי שהיה פעיל ביום שאחרי, חלקי מי שפתח בפעם הראשונה. מחושב בשרת פעם בשבוע, שבוע אחרי, כשהנתון שלם. בלי יעד שבועי: מכמה עשרות התקנות טווח הטעות רחב, והמספר נשפט בכל גרסה חדשה של האפליקציה.",src:"גוגל אנליטיקס",owner:"מוצר",calc:lgReg("d1")};
REG.save1={name:"שמירת רכב ביום ההתקנה",dept:"release",def:"איזה חלק מההתקנות החדשות שמרו רכב כבר ביום ההתקנה.",how:"גוגל אנליטיקס: התקנות שבהן נשמר רכב ביום ההתקנה, חלקי כל ההתקנות של השבוע. מחושב בשרת פעם בשבוע. בלי יעד שבועי: המספר נשפט בכל גרסה חדשה של האפליקציה.",src:"גוגל אנליטיקס",owner:"מוצר",calc:lgReg("save1")};
REG.shareOpen={name:"איפה נשבר השיתוף?",dept:"release",def:"כמה מהדוחות שהוצגו פתחו את חלון השיתוף, כמה מהפתיחות הפכו לשיתוף, וכמה שיתופים הביאו מישהו. שאלה 3 של החודש.",how:"גוגל אנליטיקס: share_open חלקי car_lookup, share חלקי share_open, ונכנסו מקישור ששותף חלקי share. 7 ימים עד אתמול. ספים: 2% פותחים, 30% משלימים, כניסה אחת לכל 10 שיתופים. נשפט מ-200 בדיקות.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const ev=C.ev,E0=C.E0,ge=C.ge,W=C.W,Lw=ge(E0,"car_lookup"),Ow=ge(E0,"share_open"),Sw=ge(E0,"share"),sh=W&&W.shared,Aw=sh?sh[0].web+sh[0].app:null,part=W&&W.W&&W.W[0]<QF;
  const o=Lw?Ow/Lw*100:null,c=Ow?Sw/Ow*100:null,a=Sw&&Aw!=null?Aw/Sw:null;let s,w,r;
  if(!ev){s="nodata";r="גוגל אנליטיקס לא ענה."}
  else if(part){s="early";r="פתיחת חלון השיתוף נמדדת מ-"+dm(QF)+". השבוע המלא הראשון יוצג מ-"+dm(addD(QF,7))+"."}
  else if(Lw<200){s="early";r="מעט בדיקות השבוע כדי לשפוט ("+n(Lw)+", צריך 200)."}
  else if(o<2){s="warn";w="מעטים פותחים";r="פחות מ-2% פותחים את חלון השיתוף: בעיית מוטיבציה. הכיוון: הצד של המוכר, מוכר ששולח דוח לקונה."}
  else if(Ow<20){s="early";r="מעט פתיחות של החלון כדי לשפוט את ההמשך ("+n(Ow)+", צריך 20)."}
  else if(c<30){s="warn";w="מעטים משלימים";r="רבים פותחים את החלון ומעטים משתפים בפועל: תיקון קטן בחלון השיתוף."}
  else if(Sw<10){s="early";r="מעט שיתופים כדי לשפוט אם הם מביאים אנשים ("+n(Sw)+", צריך 10)."}
  else if(a<.1){s="warn";w="שיתופים בלי כניסות";r="משתפים, אבל כמעט אף אחד לא מגיע מהקישור: הקישור בטקסט יהיה ברירת המחדל במקום תמונה או PDF."}
  else{s="ok";w="השיתוף עובד";r="אין שבר בולט בשלבי השיתוף."}
  return {s,w,v:o,big:pc(o),unit:"פתחו את חלון השיתוף",read:r,lines:[ev?"<b>"+n(Ow)+"</b> פתיחות מתוך "+n(Lw)+" דוחות, <b>"+n(Sw)+"</b> שיתופים, <b>"+n(Aw)+"</b> נכנסו מקישור":"",r],win:rng(W&&W.W),foot:"ספים: 2% פותחים, 30% משלימים",
   drill:[ev?{h:"שלבי השיתוף",html:'<ul class="kv">'+kv("דוחות שהוצגו (בדיקות רכב)",n(Lw),rng(W&&W.W)+" · אפליקציה ואתר")+kv("פתחו את חלון השיתוף",n(Ow)+' <small class="flat">('+pc(o)+")</small>","מתוך הדוחות · הסף 2%")+kv("שיתפו בפועל",n(Sw)+' <small class="flat">('+pc(c)+")</small>","מתוך הפתיחות · הסף 30%")+kv("נכנסו מקישור ששותף",n(Aw)+(a!=null?' <small class="flat">('+n1(a*10)+" לכל 10 שיתופים)</small>":""),"הסף: כניסה אחת לכל 10 שיתופים")+"</ul>"+note("פתיחת החלון נמדדת באתר מ-21.10, ובאפליקציה אצל מי שעדכן ל-1.36.")}:null]}}};
REG.inspectDoor={name:"בדיקה במכון: יש ביקוש?",dept:"strategy",def:"הכפתור הניסיוני «לקבוע בדיקה במכון» (בלי מחיר; לחיצה מראה «בקרוב»): כמה מהמכשירים שראו אותו לחצו, וכמה מכל 100 מכשירים שבדקו רכב שאינו שלהם לחצו. הכלל נכתב מראש, ב-12.11.",how:"גוגל אנליטיקס, מכשירים ייחודיים באתר בלבד (האפליקציה בלי הכפתור עד גרסה בחנות), מהיום הראשון שהכפתור הוצג ועד אתמול. עובר: יותר מ-2 מכל 100 שבדקו רכב שאינו שלהם, וגם 3% ומעלה מהרואים לחצו, וגם לפחות 30 מכשירים לחצו. נופל: פחות מ-1 מכל 100; ביום ה-22 גם פחות מ-15 מכשירים שלחצו. אחרת קוראים עוד שבוע אחד, ואז ההחלטה לדודו. פסק הדין ביום ה-16 מההצגה הראשונה.",src:"גוגל אנליטיקס",owner:"אסטרטגיה ועסקים",
 calc(C){const W=C.W,F=W&&W.fd,td=C.td,on=!!(F&&F.first),k=on?F.tap[1]:0,
  wil=(a,m)=>{if(!m)return [null,null,null];const p=a/m,z=1.645,d=1+z*z/m,c=(p+z*z/(2*m))/d,h=z*Math.sqrt(p*(1-p)/m+z*z/(4*m*m))/d;return [p*100,Math.max(0,c-h)*100,Math.min(1,c+h)*100]},
  A=on?wil(k,F.view[1]):[null,null,null],B=on?wil(k,F.devices):[null,null,null],x1=A[0],x2=B[0];let s,w,r;
  if(W&&W.end?W.end<"2026-11-23"||F&&!F.error&&!F.first:!td||td<="2026-11-23"){s="wait";w="עוד לא הוצג";r="הכפתור עולה אחרי ה«שחרר» (מתוכנן ל-23.11). הקריאה מתחילה ביום שבו הוצג לראשונה, ופסק הדין ביום ה-16."}
  else if(!F||F.error){s="nodata";r="גוגל אנליטיקס לא ענה."}
  else{const pass=x2!=null&&x1!=null&&x2>2&&x1>=3&&k>=30,drop=x2!=null&&x2<1||k<15&&F.days>=22,d15=dm(addD(F.first,15)),d22=dm(addD(F.first,22));
   if(F.days<15){s="early";r="מוקדם לשפוט: יום "+n(F.days)+" מתוך 15. פסק הדין ב-"+d15+"."}
   else if(pass){s="ok";w="יש ביקוש";r="עבר את הכלל שנכתב מראש. אפשר לפנות לרשתות המכונים: זה אישור לשיחה, לא הוכחה להכנסה. בשיחה צריך לקבל מחיר לצרכן ועמלה לבדיקה שבוצעה."}
   else if(drop){s="warn";w="אין ביקוש";r=(x2!=null&&x2<1?"פחות מ-1 מכל 100 לחצו":"גם אחרי השבוע הנוסף פחות מ-15 מכשירים לחצו")+": מורידים את קו המכונים מהתוכנית ומשאירים את רשימת המכונים החינמית."}
   else if(F.days<22){s="early";w="לא ברור";r="לא עבר ולא נפל: קוראים עוד שבוע אחד, עד "+d22+"."}
   else{s="warn";w="לא ברור";r="גם אחרי השבוע הנוסף לא עבר ולא נפל: ההחלטה לדודו."}}
  const PN={result:"בסוף הסקירה",institutes:"בלשונית הקנייה"},RN={none:"רכב שאינו שמור",saved:"רכב שמור שאינו שלי"},g=(o,a,i)=>o&&o[a]?o[a][i]:0,rt=(a,b)=>b?n1(a/b*100):"-";
  return {s,w,v:x1,big:x1==null?"-":n1(x1)+"%",unit:x1!=null?"לחצו":"",read:r,
   lines:[on?"<b>"+n(k)+"</b> מכשירים לחצו מתוך <b>"+n(F.view[1])+"</b> שראו את הכפתור":"",on?"<b>"+n1(x2)+"</b> מכל 100 שבדקו רכב שאינו שלהם (הכלל: יותר מ-2)":"הכלל: יותר מ-2 מכל 100, 3% מהרואים ו-30 מכשירים"],
   win:on?"מ-"+dm(F.first)+" עד "+dm(F.end):"מ-23.11",foot:"פסק דין ביום ה-16",
   drill:[on?{h:"המספרים",html:'<ul class="kv">'+kv("ראו את הכפתור",n(F.view[1])+" מכשירים",n(F.view[0])+" הצגות")+kv("לחצו",n(k)+" מכשירים",n(F.tap[0])+" לחיצות · צריך לפחות 30")+kv("מהרואים לחצו",x1==null?"-":n1(x1)+"%",(A[1]!=null?"טווח 90%: "+n1(A[1])+" עד "+n1(A[2])+" · ":"")+"הסף 3%")+kv("בדקו רכב שאינו שלהם",n(F.devices)+" מכשירים",n(F.checks)+" בדיקות")+kv("לחצו מכל 100 שבדקו",n1(x2),(B[1]!=null?"טווח 90%: "+n1(B[1])+" עד "+n1(B[2])+" · ":"")+"הסף 2")+kv("לחיצות ל-100 בדיקות",F.checks?n1(F.tap[0]/F.checks*100):"-","לפי אירועים, להקשר בלבד")+"</ul>"+note("כפתור ניסיוני: מי שלוחץ רואה שהשירות עוד לא פתוח. לחיצה היא סימן לעניין, לא הזמנה.")}:null,
    on?{h:"לפי מקום ולפי סוג הרכב",html:tbl(["","ראו","לחצו","% מהרואים"],Object.keys(PN).map(p=>[PN[p],n(g(F.place[p],"view",1)),n(g(F.place[p],"tap",1)),rt(g(F.place[p],"tap",1),g(F.place[p],"view",1))]))+tbl(["","בדקו","לחצו","מכל 100","% מהרואים"],Object.keys(RN).map(o=>{const x=F.role&&F.role[o];return [RN[o],n(g(x,"chk",1)),n(g(x,"tap",1)),rt(g(x,"tap",1),g(x,"chk",1)),rt(g(x,"tap",1),g(x,"view",1))]}))+note("מכשיר אחד יכול להופיע בשני המקומות או בשני סוגי הרכב, ולכן השורות לא מסתכמות לסך הכול.")}:null]}}};
REG.health={name:"תקינות השירות",dept:"data",def:"אחוז הבדיקות שקיבלו תשובה. כשל הוא רק כשמשרד התחבורה לא ענה או שלא התקבלה תשובה; מספר שלא נמצא במאגר אינו כשל.",how:"גוגל אנליטיקס: בדיקות שנכשלו מסיבה טכנית (משרד התחבורה לא ענה, בלי תשובה, חיבור, קוד) חלקי כל ניסיונות הבדיקה, 7 ימים עד אתמול. הרף: עד 2% כשלים (צהוב עד 3%). נשפט מ-50 ניסיונות; פחות מ-5 כשלים אדומים נחשבים צהוב.",src:"גוגל אנליטיקס",owner:"נתונים",
 calc(C){const W=C.W,ev=C.ev,E0=C.E0,ge=C.ge,fk=W&&W.fails?W.fails[0]:null,tech=fk?(fk.source_down||0)+(fk.offline||0)+(fk.net_err||0)+(fk.js_err||0):null,att2=ev?ge(E0,"car_lookup")+ge(E0,"lookup_failed"):null,GF=tgoal(C,"failures_pct",C.end||C.td);let s,r=null;
  if(!fk||!ev)s="nodata";else if(att2<50)s="early";else{r=tech/att2*100;s=band(r,GF,true);if(s==="bad"&&tech<5)s="warn"}
  const d=C.d,PS=C.PS;
  return {s,tt:GF?"הרף: "+n1(100-GF[1])+"% ומעלה":"",w:s==="bad"?"יותר מדי כשלים":s==="warn"?"מעט יותר כשלים":"",v:r,big:r!=null?n1(100-r)+"%":"-",unit:r!=null?"קיבלו תשובה":"",gl:r!=null?"כשלים: "+n1(r)+"%, הרף עד "+n1(GF[1])+"%":"",gp:r!=null?Math.min(1,GF[1]/Math.max(r,.01)):0,
   lines:[r!=null?"נכשלו <b>"+n(tech)+"</b> מתוך "+n(att2)+" ניסיונות":ev&&fk?"אין עדיין מספיק בדיקות כדי לשפוט":"אין נתון מגוגל אנליטיקס","מספר שלא נמצא במאגר לא נחשב כשל"],win:rng(W&&W.W),foot:"הרף: עד 2% כשלים",
   att:{prio:0,ratio:r!=null?GF[1]/Math.max(r,.01):1,text:"בדיקות שנכשלו: "+n1(r)+"%, הרף עד "+n1(GF[1])+"%",short:"",w:s==="bad"?"יותר מדי כשלים":s==="warn"?"מעט יותר כשלים":""},
   today:C.Ed?{big:n(C.sofar("lookup_failed")),unit:"בדיקות שנכשלו היום",lines:["מכל הסיבות, גם מספר שלא נמצא במאגר","30 הדקות האחרונות: <b>"+n(C.rt("lookup_failed"))+"</b> נכשלו, "+n(C.rt("app_exception"))+" קריסות"]}:null,
   drill:[{h:"בדיקות שלא החזירו תוצאה, לפי סיבה ("+rng(W&&W.W)+")",html:fk?'<ul class="kv">'+(Object.entries(fk).sort((a,b)=>b[1]-a[1]).map(e=>kv(KIND[e[0]]||esc(e[0]),n(e[1]))).join("")||kv("אין","0"))+"</ul>":note("אין נתון")},
    {h:"מקורות הנתונים של המסך",html:'<ul class="kv">'+(Object.entries(d.errors||{}).map(e=>kv(esc(e[0]),'<span style="font-weight:400">'+esc(whyT(e[1]))+"</span>")).join("")||kv("כל המקורות ענו","✓"))+kv("אזור הזמן של גוגל אנליטיקס",!d.gaTz?"לא נבדק":d.gaTz.ok?(d.gaTz.tz==="Asia/Jerusalem"?"שעון ישראל ✓":esc(d.gaTz.tz||"לא ידוע")):"לא נבדק")+kv("דוחות Google Play",PS?"מחובר, עד "+dm(PS.last):"לא מחובר")+kv("Play Console",d.release&&d.release.ok?"מחובר":"לא מחובר")+"</ul>"}]}}};
REG.slow={name:"בדיקות איטיות",dept:"data",def:"איזה חלק מהבדיקות לקחו יותר מ-5 שניות. מעל 10% זה דורש תשומת לב; הבעיה בדרך כלל אצל משרד התחבורה.",how:"גוגל אנליטיקס, משך הבדיקה בקבוצות (עד 2, 2 עד 5, 5 עד 10, מעל 10 שניות), 7 ימים עד אתמול. נשפט מ-50 בדיקות עם משך ידוע.",src:"גוגל אנליטיקס",owner:"נתונים",
 calc(C){const DU=C.W&&C.W.dur,sl=o=>{const k=(o.lt2||0)+(o["2to5"]||0)+(o["5to10"]||0)+(o.gt10||0);return k?{k,p:((o["5to10"]||0)+(o.gt10||0))/k*100,p10:(o.gt10||0)/k*100}:null},c=DU?sl(DU[0]):null,p=DU?sl(DU[1]):null,s=!c?"nodata":c.k<50?"early":c.p>10?"warn":"ok";
  return {s,tt:"הרף: עד 10%",w:s==="warn"?"מעל 10%":"",v:c?c.p:null,big:c?pc(c.p):"-",unit:c?"לקחו יותר מ-5 שניות":"",dl:c&&p?delta1(c.p,p.p):"",lines:[c?"מתוך "+n(c.k)+" בדיקות. יותר מ-10 שניות: <b>"+pc(c.p10)+"</b>":"אין נתון על משך הבדיקות","עד 10% זה תקין"],win:rng(C.W&&C.W.W),foot:"גוגל אנליטיקס",
   att:s==="warn"?{prio:6,ratio:10/c.p,text:"בדיקות איטיות: "+n1(c.p)+"% מהבדיקות לקחו יותר מ-5 שניות",short:"",w:"מעל 10%"}:null,
   drill:[DU?{h:"לפי משך ("+rng(C.W.W)+")",html:'<ul class="kv">'+[["lt2","עד 2 שניות"],["2to5","2 עד 5 שניות"],["5to10","5 עד 10 שניות"],["gt10","יותר מ-10 שניות"]].map(x=>kv(x[1],n(DU[0][x[0]]||0)+(DU[1]?' <small class="flat">(שבוע קודם '+n(DU[1][x[0]]||0)+")</small>":""))).join("")+"</ul>"}:null]}}};
REG.bots={name:"הבוטים",dept:"ops",def:"כל המשימות האוטומטיות: כמה רצו כמו שצריך מתוך כולן. בוט שנכשל מטופל אוטומטית; כאן רואים שזה קרה.",how:"לוח הבוטים שכותב שומר הדשבורד כל חצי שעה: הריצה האחרונה של כל משימה מתוזמנת ב-main. באיחור: לא רצה זמן ארוך מהרגיל שלה (ועוד רבע). רץ עכשיו: ריצה בעיצומה, לא באיחור.",src:"GitHub Actions",owner:"תפעול",
 calc(C){const BL=C.BL,BO=C.BO,okN=BL?BL.filter(o=>o.st[0]==="ok").length:0,probs=BL?BL.filter(o=>o.st[0]!=="ok"):[],bad=BL?BL.filter(o=>o.st[0]==="bad"||o.st[0]==="warn"):[],s=!BL?"nodata":probs.some(o=>o.st[0]==="bad")?"bad":probs.some(o=>o.st[0]==="warn")?"warn":"ok";
  return {s,w:s==="bad"?"בוט נכשל":s==="warn"?"בוט באיחור":"",v:okN,big:BL?n(okN):"-",unit:BL?"מתוך "+n(BL.length)+" תקינים":"",gp:BL?okN/BL.length:0,gl:BL?n(okN/BL.length*100)+"% רצים כרגיל":"",
   lines:[BL?(probs.length?probs.slice(0,3).map(o=>esc(o.he)+": "+o.st[1]).join(", ")+(probs.length>3?" ועוד "+n(probs.length-3):""):"כל המשימות האוטומטיות רצות כרגיל"):"הרשימה תתמלא אחרי הריצה הבאה של שומר הדשבורד (כל חצי שעה)",BO&&BO.at?"הלוח עודכן "+hm(BO.at):""],win:"עכשיו",foot:"GitHub Actions",
   dots:BL?'<span class="dots">'+BL.map(o=>'<span class="s-'+o.st[0]+'" title="'+esc(o.he+": "+o.st[1])+'"></span>').join("")+"</span>":"",
   att:bad.length?{prio:7,ratio:.5,text:"בוטים: "+bad.slice(0,3).map(o=>o.he+" ("+o.st[1]+")").join(", ")+(bad.length>3?" ועוד "+n(bad.length-3):""),short:"",w:bad.some(o=>o.st[0]==="bad")?"בוט נכשל":"בוט באיחור"}:null,
   drill:[{h:"כל הבוטים",html:botTable(BL)}]}}};
function botTable(BL,dept){if(!BL)return note("הרשימה תתמלא אחרי הריצה הבאה של שומר הדשבורד, שרץ כל חצי שעה.");const RK={bad:0,warn:1,nodata:2,early:3,ok:4},GO=["ניטור","נתונים","גוגל","תוכן ושיווק","פריסה","אחר"];
 const L2=BL.filter(o=>!dept||o.dept===dept).slice().sort((a,b)=>RK[a.st[0]]-RK[b.st[0]]||GO.indexOf(a.gr)-GO.indexOf(b.gr)||a.he.localeCompare(b.he,"he"));
 return L2.length?'<div class="tw"><table class="t"><thead><tr><th>בוט</th><th>מתי רץ</th><th>ריצה אחרונה</th><th>מצב</th></tr></thead><tbody>'+L2.map(o=>'<tr><td class="w">'+esc(o.he)+'<small style="display:block;color:var(--muted)">'+(BD[o.f]?esc(BD[o.f]):esc(o.gr))+'</small></td><td>'+esc(o.w||every(o.p))+"</td><td>"+(o.t?(o.u&&o.u.indexOf("https://github.com/")===0?'<a href="'+esc(o.u)+'" target="_blank" rel="noopener">'+hm(o.t)+"</a>":hm(o.t)):"-")+(o.run?' <small style="color:var(--muted)">(רץ עכשיו)</small>':"")+"</td><td>"+chip(o.st[0],o.st[1])+"</td></tr>").join("")+"</tbody></table></div>":note("אין בוטים במחלקה הזאת.")}
REG.alerts24={name:"התראות ב-24 שעות",dept:"ops",def:"כמה התראות על תקלות הגיעו ב-24 השעות האחרונות, ומה הן אמרו.",how:"המבזקים של הבוטים (branch flashes): רשומות מסוג alert שלא נסגרו, ב-24 השעות האחרונות.",src:"מבזקי הבוטים",owner:"תפעול",
 calc(C){const fl=(C.d.flashes||[]),al=fl.filter(f=>f.l==="alert"&&!f.q&&Date.now()-Date.parse(f.t)<864e5);
  return {s:C.d.flashes?(al.length?"warn":"ok"):"nodata",w:al.length?n(al.length)+" התראות":"שקט",v:al.length,big:n(al.length),unit:al.length===1?"התראה":"התראות",lines:[al.length?esc(String(al[0].x||"").replace(/\s*פירוט:[\s\S]*$/,"")).slice(0,120):"אין התראות על תקלות ב-24 השעות האחרונות"],win:"24 שעות",foot:"מבזקי הבוטים",
   drill:[{h:"המבזקים האחרונים",html:flashList(fl,null,15)}]}}};
function flashList(fl,dept,k){const L=(fl||[]).filter(f=>!dept||(FDEPT[f.k]||"ops")===dept).slice(0,k||12);if(!L.length)return note("אין מבזקים.");
 return '<ul class="kv">'+L.map(f=>"<li><span>"+(f.l==="alert"||f.l==="wait"?'<span class="lv alert">●</span> ':'<span class="lv">○</span> ')+"<b>"+esc(FK[f.k]||f.k)+":</b> "+esc(String(f.x||"").replace(/\s*פירוט:[\s\S]*$/,""))+(f.u&&/^https:\/\//.test(f.u)?' <a href="'+esc(f.u)+'" target="_blank" rel="noopener">קישור</a>':"")+'<small>'+hm(f.t)+"</small></span></li>").join("")+"</ul>"}
REG.auto={name:"מה השתנה לבד",dept:"ops",def:"האזורים שבהם הבוטים רשאים לשנות דברים לבד (אוטופיילוט), ומה הם שינו לאחרונה.",how:"יומן האוטופיילוט: מצב כל אזור (פועל, בתצפית, כבוי) והשינויים האחרונים. כל שינוי נבדק אחרי שבוע ומוחזר לבד אם המדד שלו ירד.",src:"יומן האוטופיילוט",owner:"תפעול",
 calc(C){const A=C.d.auto,ZN={A:"לוח החלטות (בדיקות בזמנים קבועים)",B:"שיווק ותוכן",C:"ניסויי ניסוח",D:"הודעות באפליקציה",E:"סידור המסך",SEO:"SEO"},MD={on:["ok","פועל"],observe:["wait","בתצפית, לא משנה"],off:["cal","כבוי"]},RSx={kept:"נשאר",reverted:"הוחזר",pending:"בבדיקה"},on=A?Object.values(A.modes||{}).filter(x=>x==="on").length:null;
  return {s:A?"ref":"nodata",v:on,big:A?n(on):"-",unit:A?"אזורים פועלים מתוך "+n(Object.keys(ZN).length):"",lines:[A?Object.keys(ZN).filter(z=>(A.modes||{})[z]==="on").map(z=>ZN[z]).join(", ")||"אף אזור לא פועל":"אין עדיין יומן שינויים",A&&A.rows&&A.rows.length?"שינוי אחרון: "+esc(A.rows[0].x||"").slice(0,100):""],win:A&&A.at?"עודכן "+dm(String(A.at).slice(0,10)):"",foot:"אוטופיילוט",
   drill:[A?{h:"מצב כל אזור",html:'<ul class="kv">'+Object.keys(ZN).map(z=>{const m=MD[(A.modes||{})[z]]||MD.off;return kv(ZN[z],chip(m[0],z==="E"&&(A.modes||{})[z]!=="on"?"לא אושר עדיין":m[1]))}).join("")+"</ul>"}:null,
    A?{h:"שינויים אחרונים",html:(A.rows||[]).length?'<ul class="kv">'+A.rows.slice(0,12).map(r=>kv("<b>"+esc(ZN[r.z]||r.z||"")+":</b> "+(r.m==="observe"?"היה משנה: ":r.m==="on"?"שינה: ":"")+esc(r.x||"")+(RSx[r.r]?' <span class="note">('+RSx[r.r]+")</span>":""),r.d?dm(r.d):"")).join("")+"</ul>":note("עוד לא היו שינויים.")}:null]}}};
REG.active28={name:"משתמשים באפליקציה ב-28 ימים",dept:"strategy",def:"כמה מכשירים בישראל השתמשו באפליקציה ב-28 הימים האחרונים.",how:"גוגל אנליטיקס, משתמשים פעילים בישראל, 28 ימים עד אתמול. בלי יעד: המספר נגזר מההתקנות ומהחזרה.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const A=C.W&&C.W.app,mau=A?A[2].activeUsers:null,s=mau==null?"nodata":"ref";
  return {s,v:mau,big:n(mau),unit:"",gl:"",gp:0,lines:[A?"מכשירים בחו\"ל, לא נספרים: "+n(A[2].abroadActive):""],win:rng(C.W&&C.W.M),foot:"גוגל אנליטיקס",
   drill:[A?{h:"לפי גוגל אנליטיקס",html:'<ul class="kv">'+kv("משתמשים ב-28 ימים",n(A[2].activeUsers))+kv("משתמשים השבוע",n(A[0].activeUsers)+' <small class="flat">(שבוע קודם '+n(A[1].activeUsers)+")</small>")+kv("פתחו את האפליקציה השבוע (מכשירים)",n(A[0].totalUsers))+"</ul>"}:null]}}};
REG.subs={name:"נרשמים למגזין",dept:"strategy",def:"כמה אנשים נרשמו למגזין של לוחית מאז 1.10.",how:"גוגל אנליטיקס, אישורי הרשמה (newsletter_confirm) מ-1.10. בלי יעד: אין החלטה שתלויה במספר הזה.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const mo=C.W&&C.W.money,v=mo?mo.subscribers:null,s=v==null?"nodata":"ref";
  return {s,v,big:n(v),unit:v!=null?"נרשמים":"",gl:"",gp:0,lines:["עד 7.11 טופס המגזין דחה כל כתובת עם האות s, לכן ההרשמות לפני 7.11 נמוכות מהאמת","הרשמת הבדיקה של 7.11 לא נספרת"],win:"מ-1.10",foot:"גוגל אנליטיקס"}}};
REG.leads={name:"פניות עסקיות",dept:"strategy",def:"כמה פניות עסקיות הגיעו מהאתר מאז 1.10. לפניות אין יעד עד שמתחילים למכור.",how:"גוגל אנליטיקס, האירוע b2b_lead_submit מ-1.10.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const mo=C.W&&C.W.money,v=mo?mo.leads:null;return {s:v==null?"nodata":"ref",v,tt:"אין יעד",big:n(v),unit:v!=null?"פניות":"",lines:["אין יעד עד שמתחילים למכור","4 פניות הבדיקה של 7.11 לא נספרות"],win:"מ-1.10",foot:"גוגל אנליטיקס"}}};
REG.installedNow={name:"מותקנת עכשיו",dept:"strategy",def:"על כמה מכשירים בישראל האפליקציה מותקנת עכשיו (הערכה).",how:"Google Play מוסר את מספר המכשירים ביום האחרון שדוחותיו הגיעו; מאז נוספות ההתקנות החדשות פחות ההסרות לפי גוגל אנליטיקס.",src:"Google Play, גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const v=C.inst;return {s:v==null?"nodata":"ref",v,big:v==null?"-":(C.instMin?"לפחות ":"בערך ")+n(v),unit:v!=null?"מכשירים":"",lines:[C.instHow||"אין נתון","כולל הטלפונים שלך ושל הבודקים"],win:"עכשיו",foot:"הערכה"}}};
// the usage table (every action GA4 counted in the two weeks), for the product department
function usageTable(C){const ev=C.ev,E0=C.E0,E1=C.E1,ge=C.ge,W=C.W;if(!ev)return note("אין נתון מגוגל אנליטיקס.");
 const all=[...new Set([...Object.keys(E0||{}),...Object.keys(E1||{})])].filter(k=>k&&k!=="(not set)"&&(ge(E0,k)||ge(E1,k))).sort((a,b)=>(AUTO[a]?1:0)-(AUTO[b]?1:0)||ge(E0,b)-ge(E0,a)||ge(E1,b)-ge(E1,a)),rows=all.filter(k=>!AUTO[k]).slice(0,14),more=all.filter(k=>!rows.includes(k)),unk=all.filter(k=>!N[k]&&!AUTO[k]);
 const E28=W.e28,wk=(o,p)=>o[p].slice(21).reduce((x,y)=>x+y,0),split=k=>{const o=E28&&E28[k];if(!o)return "";const a=wk(o,"a"),w=wk(o,"w");return a&&w?'<small class="flat" style="display:block">באפליקציה '+n(a)+", באתר "+n(w)+"</small>":!a&&w?'<small class="flat" style="display:block">באתר</small>':""};
 const lab=k=>N[k]||(AUTO[k]?'<span class="flat">'+AUTO[k]+"</span>":esc(k)+' <small class="flat">(חדש, עוד בלי שם)</small>'),trs=a=>a.map(k=>'<tr><td class="w">'+lab(k)+split(k)+'</td><td class="n">'+n(ge(E0,k))+'</td><td class="n">'+n(ge(E1,k))+"</td></tr>").join("");
 return '<div class="tw"><table class="t"><thead><tr><th>פעולה</th><th class="n">השבוע</th><th class="n">שבוע קודם</th></tr></thead><tbody>'+trs(rows)+"</tbody></table></div>"+(more.length?'<details><summary class="note" style="cursor:pointer">עוד '+n(more.length)+' פעולות</summary><div class="tw"><table class="t"><tbody>'+trs(more)+"</tbody></table></div></details>":"")+(unk.length?note(n(unk.length)+" פעולות עוד בלי שם בדשבורד, כנראה מגרסה חדשה. הן נספרות, והשם יתווסף."):"")}

// the bottom line (the same rule as the old page: health, pages and the store always, the four plan goals once the base week is over)
function verdict(C){["checks","health","google","pages","shares","installs","store","slow","bots","crashes","saves"].forEach(k=>M(C,k));
 const t1=C.R.checks,H=C.R.health,att=C.att.slice().sort((x,y)=>RANK[x.s]-RANK[y.s]||x.ratio-y.ratio||x.prio-y.prio);
 const judged=["health","pages","store"].concat(C.cal?[]:["checks","google","shares","installs"]).map(k=>C.M[k]);
 const vs=judged.includes("bad")?"bad":judged.includes("nodata")?"nodata":judged.includes("warn")?"warn":judged.includes("ok")?"ok":C.cal?"cal":"early";
 const head=t1.L==null?"אין עדיין נתון על בדיקות רכב השבוע.":t1.tg?"השבוע: "+n(t1.L)+" בדיקות רכב, "+n(t1.L/t1.tg*100)+"% מהיעד.":"השבוע: "+n(t1.L)+" בדיקות רכב"+(t1.Lp!=null?", "+(t1.L>t1.Lp?n(t1.L-t1.Lp)+" יותר מהשבוע הקודם":t1.L<t1.Lp?n(t1.Lp-t1.L)+" פחות מהשבוע הקודם":"כמו בשבוע הקודם"):"")+".";
 const first=att.find(x=>x.short),mid=first?first.short+".":H.s==="ok"?"אין מה לטפל בו.":"";
 const tail=H.s==="ok"?"השירות תקין.":H.s==="warn"?n1(H.v)+"% מהבדיקות נכשלו, מעט מעל הרגיל.":H.s==="bad"?n1(H.v)+"% מהבדיקות נכשלו.":H.s==="early"?"מעט מדי בדיקות כדי לשפוט את תקינות השירות.":"אין נתון על תקינות השירות.";
 return {vs,att,text:[head,mid,tail].filter(Boolean).join(" ")}}
const inScope=(dept,scope)=>!scope||(DIVS[scope]?DIVS[scope].depts.indexOf(dept)>=0:dept===scope);
// what waits for Dudu: decisions (with buttons that act), his tasks (✓ בוצע), numbers that need attention, alerts of the last day
// the publishing board (Dudu 5.11.2026 18:46): what goes out and when, from calendar.json "pubs" (the calendar bot rebuilds it from the
// autopost queue with each post's outcome, the magazine's crons, and the Cowork rules for what runs on Dudu's PC); the next 7 days and
// yesterday's outcomes in the card, the week after folded
function pubBoard(C){const P=(C.d.cal&&C.d.cal.pubs)||[],td=C.td,DN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"];
 const hmNow=new Date().toLocaleTimeString("en-GB",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
 const days=x=>Math.round((Date.parse(x+"T12:00:00Z")-Date.parse(td+"T12:00:00Z"))/864e5);
 const CH={facebook:"פייסבוק",instagram:"אינסטגרם",fb_groups:"קבוצות פייסבוק",tiktok:"טיקטוק",magazine:"מגזין",newsletter:"ניוזלטר"};
 const STL={done:["פורסם","ok"],missed:["לא עלה בזמן","bad"],failed:["נכשל","bad"],unsure:["לא ברור אם עלה","warn"],wait:["ממתין שהגרסה תגיע לכולם","warn"]};
 const past=o=>o.d<td||(o.d===td&&o.t<=hmNow);
 // a post past its time with no outcome yet: the bot runs every quarter hour and GitHub delays it by up to about an hour, so the first 90 minutes are normal; after that it is late, and past 6.5 hours (the bot marks it missed at 6) it did not go out in time
 const mins=x=>+x.slice(0,2)*60+ +x.slice(3),late=o=>days(o.d)*-1440+mins(hmNow)-mins(o.t);
 const pend=o=>{const m=late(o);return m<=90?["ממתין לפרסום, עד שעה זה רגיל",""]:m<=390?["באיחור, עוד לא עלה","warn"]:["לא עלה בזמן","bad"]};
 const L=P.filter(o=>{const k=days(o.d);return k>=-1&&k<=14&&(o.src==="auto"||!past(o))});
 const dl=d=>{const k=days(d),x=new Date(d+"T12:00:00Z");return k===0?"היום":k===1?"מחר":k===-1?"אתמול":"יום "+DN[x.getUTCDay()]+" "+x.getUTCDate()+"."+(x.getUTCMonth()+1)};
 const right=o=>{if(o.src==="cowork")return '<small>רץ במחשב שלך</small>';if(o.src==="mag")return '<small>אוטומטי</small>';
  const parts=o.ch.map(c=>{const s=(o.st||{})[c]||"planned",lab=s==="planned"?(past(o)?pend(o):["מתוזמן",""]):STL[s]||["",""],nm=o.link&&o.link[c]?'<a href="'+esc(o.link[c])+'" target="_blank" rel="noopener">'+CH[c]+"</a>":(CH[c]||c);
   return {s:lab[0],c:lab[1],nm}});
  const same=parts.every(x=>x.s===parts[0].s),col=c=>c?' style="color:var(--'+c+')"':"";
  return same?'<small'+col(parts[0].c)+'>'+parts[0].s+(parts.some(x=>/<a /.test(x.nm))?": "+parts.map(x=>x.nm).join(" · "):"")+"</small>":parts.map(x=>'<small'+col(x.c)+'>'+x.nm+": "+x.s+"</small>").join(" ")};
 const row=o=>'<li><span><b>'+esc(o.t)+"</b> "+(o.src==="auto"?esc(o.ch.map(c=>CH[c]||c).join(" ו"))+" · ":"")+esc(o.what)+"</span><span>"+right(o)+"</span></li>";
 const grp=A=>{let h="",cur="";A.forEach(o=>{if(o.d!==cur){if(cur)h+="</ul>";cur=o.d;h+='<p class="note" style="margin:10px 0 2px"><b>'+dl(o.d)+'</b></p><ul class="kv">'}h+=row(o)});return h+(cur?"</ul>":"")};
 const near=L.filter(o=>days(o.d)<=7),far=L.filter(o=>days(o.d)>7),ahead=L.filter(o=>!past(o)&&days(o.d)<=7).length;
 // collapsed (a button on the card, kept in this browser): only what went wrong or is late, and the next post
 const bad=o=>o.src==="auto"&&past(o)&&o.ch.some(c=>((o.st||{})[c]||"planned")!=="done"),nx=L.find(o=>!past(o)),sh=L.filter(o=>bad(o)||o===nx);
 const cd=C.d.cal||{},fr=cd.qAt?"המצב של כל פוסט נבדק מול תור הפרסום ב-"+hm(cd.qAt)+".":cd.at?"המצב של הפוסטים מהעדכון של "+dm(cd.at.slice(0,10))+" "+hm(cd.at)+".":"";
 const short=!L.length?note("אין פרסומים מתוזמנים בשבועיים הקרובים."):grp(sh)+(L.length-sh.length===1?note("ועוד פרסום אחד בשבועיים הקרובים."):L.length>sh.length?note("ועוד "+n(L.length-sh.length)+" פרסומים בשבועיים הקרובים."):"");
 const html=!L.length?note("אין פרסומים מתוזמנים בשבועיים הקרובים."):grp(near)+(far.length?'<details><summary class="note" style="cursor:pointer">בשבוע שאחרי ('+n(far.length)+')</summary>'+grp(far)+"</details>":"")
  +'<p class="note">פייסבוק ואינסטגרם יוצאים מתור הפרסום האוטומטי, המגזין לפי התזמון שלו, וקבוצות הפייסבוק והטיקטוק ממשימות Cowork במחשב שלך.</p>';
 const prob=o=>{if(o.src!=="auto"||!past(o))return "";let r="";o.ch.forEach(c=>{const st=(o.st||{})[c]||"planned",x=st==="planned"?pend(o)[1]:(STL[st]||["",""])[1];if(x==="bad")r="bad";else if(x==="warn"&&r!=="bad")r="warn"});return r};
 return {html,short,fr,sum:ahead?n(ahead)+" ב-7 הימים הקרובים":"שום דבר ב-7 הימים הקרובים",nx,ahead,dl,CH,nbad:L.filter(o=>prob(o)==="bad").length,nlate:L.filter(o=>prob(o)==="warn").length}}
let pubC=!/^\/live\/v2\/?$/.test(location.pathname);try{const v=localStorage.getItem("lv-pubs-c");if(v)pubC=v==="1"}catch(e){}   // folded by default since 20.11 (the layout of that day), as the viewer left it after
const pubCard=C=>{const B=pubBoard(C);return '<section class="card" id="pubs"><div class="ch"><h2>לוח פרסומים</h2><span class="pch"><small>'+esc(B.sum)+'</small><button type="button" class="btn sec pcb" data-pubc aria-expanded="'+(pubC?"false":"true")+'">'+(pubC?"להציג הכול":"לצמצם")+"</button></span></div>"+(pubC?B.short:B.html)+(B.fr?'<p class="note">'+esc(B.fr)+"</p>":"")+"</section>"};
// live goals (CEO spec 5.11.2026): the Worker sends d.goals (the engine's view); the plan's targets stay for the weeks before its first Sunday
const LGK={weekly_checks:"checks",installs_week:"installs",google_clicks_week:"google",share_per_100:"share",failures_pct:"fail"},OLDK={checks:"weekly_checks",installs:"installs_week",google:"google_clicks_week",share:"share_per_100",fail:"failures_pct"};
const LGR={checks:"checks",installs:"installs",shares:"share",google:"google",health:"fail",crashes:"crash",rating:"rating",slow:"slow",return7:"ret7x",d1:"d1",save1:"save1"},BANDN={cons:"הזהיר",base:"הבסיס",opt:"הגבוה"};
const sunOf=d=>addD(d,-new Date(d+"T12:00:00Z").getUTCDay());
const gF=(u,x)=>x==null||!isFinite(x)?"-":u==="pct"?n1(x)+"%":u==="per100"?(Math.round(x*100)/100).toLocaleString("en-US"):u==="x"?"פי "+n1(x):u==="s"?n1(x)+" שנ'":u==="stars"?(Math.round(x*100)/100).toFixed(2):n(x);
const lgItem=(C,k)=>C.LG&&C.LG.items?C.LG.items.find(i=>i.k===k)||null:null;
// a tile's target: the live goal of that day's week once live goals exist for it, otherwise the plan's (as before)
const NOGOAL={installs_week:1,google_clicks_week:1,share_per_100:1};   // watched without a goal (the engine's "watch"), also when its state did not arrive
function tgoal(C,key,day,r){if(NOGOAL[key])return null;const L=C.LG,i=L&&L.last?lgItem(C,LGK[key]):null;
 if(i&&day&&day>=L.start){if(i.t==="growth"){const t=i.tw&&i.tw[sunOf(day)];if(t!=null)return [t*.9,t,t*1.1]}
  else if(i.t==="ratio"&&i.T!=null)return [i.T*.75,i.T,i.T*1.25];else if(i.t==="health"&&i.now!=null)return [i.bad!=null?i.bad:i.now,i.now,i.now*.75]}
 return goal(key,day,r)}
// "למה היעד הזה": the week judged, the noise, the recipe with its numbers, where the bar comes from, the last changes and the last weeks
const lgChip=i=>chip(i.s,i.road?({ok:"על הקו או מעליו",warn:"קצת מתחת לקו",bad:"מתחת לקו"})[i.s]:i.t==="health"?({ok:"עומד ברף",warn:"חורג מעט מהרף",bad:"לא עומד ברף"})[i.s]:i.t==="line"?({ok:"מעל קו ההחלטה",warn:"קרוב לקו ההחלטה",bad:"מתחת לקו ההחלטה"})[i.s]:"");
function lgWhy(C,i){const L=C.LG,f=x=>gF(i.u,x),li=[];
 if(i.wk)li.push("<li><span>השבוע שנשפט"+(i.lag?", שבוע אחרי, כשהנתון שלם":"")+"<small>"+rng([i.wk,addD(i.wk,6)])+"</small></span><b>"+f(i.v)+(i.tgt!=null?" מול "+f(i.tgt):"")+" "+(i.tgt==null&&i.s==="cal"?chip("cal","לא נשפט, לפני הקו הראשון"):lgChip(i))+"</b></li>");
 if(i.lo!=null)li.push(kv("טווח הטעות (90%)",f(i.lo)+" עד "+f(i.hi),i.pooled?"נשפט על 4 שבועות יחד, כי בשבוע היו פחות מ-100":i.watch?"המספר האמיתי נמצא כנראה בטווח הזה; שינוי בתוכו הוא תנודה רגילה":(i.road?"כשהקו":i.t==="line"?"כשקו ההחלטה":"כשהרף")+" בתוך הטווח הצבע צהוב, לא אדום"));
 let r="";
 if(i.watch)r="בלי יעד: המספר נבחן מול הטווח הרגיל שלו.";
 else if(i.road&&i.a!=null)r="הקו מתחיל ב-"+f(i.a)+" ("+esc(i.why)+") ועולה "+n1(i.road.line!=null?i.road.line:i.rate)+"% בכל שבוע, עד "+n(i.road.end!=null?i.road.end:i.road.go)+" בשבוע של "+(L&&L.gate?dm(L.gate):"31.3")+(i.road.end!=null&&i.road.end!==i.road.go?" (קו ההמשך של ההכרעה: "+n(i.road.go)+")":"")+". הקו לשבוע הזה: "+f(i.now)+". מהרמה של 4 השבועות האחרונים נדרשים עכשיו "+n1(i.road.need)+"% בכל שבוע. הקו מצויר מחדש בתחילת כל חודש, מהרמה שלנו אז; קו ההמשך עצמו לא זז.";
 else if(i.t==="growth"&&i.a!=null)r="עוגן "+f(i.a)+": "+esc(i.why)+(i.aws?" ("+i.aws.map(x=>dm(x[0])+": "+f(x[1])).join(", ")+")":"")+". שיפוע "+n1(i.rate)+"% בשבוע"+(i.fix?" עד 31.3, לבקשתך מ-19.11":", מהתרחיש "+(BANDN[i.b]||"")+" של התוכנית")+(i.nb?"; מהחודש הבא הוא עולה לתרחיש הגבוה":"")+". היעד לשבוע הזה: "+f(i.now)+".";
 else if(i.t==="ratio"&&i.T!=null)r="יעד החודש "+f(i.T)+": "+esc(i.why)+". הנוכחי "+f(i.cur)+(i.best!=null?", השיא שהוחזק "+f(i.best):"")+(i.bench!=null?", הרף "+f(i.bench):"")+".";
 else if(i.t==="line")r="קו החלטה קבוע: "+f(i.now)+".";
 else if(i.t==="health")r="קו האזהרה "+f(i.now)+(i.bad!=null&&i.bad!==i.now?", הרף "+f(i.bad):"")+(i.need?". ועוד "+n(i.need)+" דירוגים עד 31.3: עכשיו "+(i.c!=null?n(i.c):"-")+(i.pace!=null?", ובקו ישר מההשקה צריך כבר "+n(i.pace)+". דירוג טוב מתחת לקו הזה צהוב":"")+".":". הרף קבוע: הוא לא מתהדק ולא מתרופף לבד.");
 else if(i.t==="track")r="מעקב בלי יעד.";
 else r="היעד ייקבע כשיהיו 2 שבועות שלמים של נתונים.";
 const lg=((L&&L.log)||[]).filter(x=>x.k===i.k).slice(0,3);
 return '<div class="lgw"><ul class="kv">'+li.join("")+"</ul>"+(i.dep?"<p class='note'>"+esc(i.dep)+".</p>":"")+"<p class='help'>"+r+(i.watch||i.road||i.t==="track"?" ":" מקור הרף: ")+esc(i.src)+". אחראי: "+esc(i.owner)+".</p>"
  +(i.red?"<p class='note' style='color:var(--bad)'>3 מתוך 4 השבועות האחרונים "+(i.road?"מתחת לקו ל-31.3":"באדום")+": השרשור של "+esc(i.owner)+" מתבקש לבדוק "+(i.road?"מה משנים בתוכנית (הקו עצמו לא זז)":"מה גורם לזה")+".</p>":"")
  +(lg.length?'<ul class="kv">'+lg.map(x=>"<li><span>"+esc(x.txt)+"</span><b>"+dm(x.at)+"</b></li>").join("")+"</ul>":"")
  +(i.hist&&i.hist.length>1?'<p class="note">השבועות האחרונים: '+i.hist.map(h=>dm(h[0])+": "+f(h[1])+(h[2]!=null?" מול "+f(h[2])+" "+(ST[h[3]]||["",""])[1]:"")).join(" · ")+"</p>":"")+"</div>"}
function goalsMethod(C){const L=C.LG,GN=k=>{const i=lgItem(C,k);return i?i.name:""};let h='<section class="card" id="goals"><div class="ch"><h2>איפה יש יעד, ולמה</h2>';
 if(!L||!L.last)return h+"</div>"+note("היעדים עוד לא חושבו.")+(L&&L.err?'<p class="note" title="'+esc(L.err)+'">הריצה האחרונה לא הצליחה, והיא תנסה שוב בעוד חצי שעה.</p>':"")+"</section>";
 h+="<small>"+esc((L.mode==="fixed"?"קבועים · ":"")+"נשפטו לאחרונה ב-"+dm(L.last))+"</small></div>";
 if(L.err)h+=note("החישוב של השבוע עוד לא הצליח, והוא ינסה שוב בעוד חצי שעה. עד אז מוצג השבוע הקודם.");
 const dt=L.gate?dm(L.gate):"31.3",ck=lgItem(C,"checks"),rd=ck&&ck.road,fc=(L.fc||{}).checks,g=(L.gl||{}).checks;
 h+='<p class="note"><b>הכלל:</b> מספר מקבל יעד רק כשמחליטים לפיו, כשמי שאחראי עליו יכול להזיז אותו בתוך השבוע, וכשיש בשבוע מספיק מקרים כדי להבדיל בין שינוי אמיתי לרעש. יעד על מספר שלא עומד בזה נצבע באדום שבוע אחרי שבוע ולא מלמד דבר.</p>';
 h+='<ul class="kv">'+kv("יעד: הדרך ל-"+dt,"3 תנאים","בדיקות רכב בשבוע, קו הכנסה פעיל אחד, ו-60 דירוגים ב-4.5 ומעלה. לפיהם מחליטים אם ממשיכים")
  +kv("יעד שבועי: בדיקות רכב",rd&&ck.now!=null?n(ck.now)+" השבוע":"-","הקו שמוביל מהרמה שלנו בתחילת החודש ל-"+(g?n(g.go):"קו ההמשך")+" בשבוע של "+dt+(rd?". מהרמה של היום נדרשים "+n1(rd.need)+"% בכל שבוע; 5% עד 7% נחשב קצב טוב לחברה צעירה, ו-10% יוצא דופן":""))
  +kv("רף, לא יעד: תקינות השירות","קבוע","כשלים, קריסות, אפליקציה שלא מגיבה, מהירות האתר. הרף מגיע מ-Google Play ומ-Core Web Vitals או מהכלל שלנו, והוא לא מתהדק לבד. חוצים אותו או לא")
  +kv("קו החלטה: שאלות פתוחות","לפי תאריך","רכב שמור מחזיר אנשים? אנשים מגיעים בלי דחיפה? לכל שאלה כלל ותאריך הכרעה, בכרטיס המקווקו שלה")
  +kv("בלי יעד: כל השאר","מול הטווח הרגיל","כניסות, התקנות, חזרה למחרת, שמירת רכב, שיתופים, כניסות מגוגל. מושווים לשבועות הקודמים שלהם, וצבע מופיע רק כשהשינוי חורג מהתנודה הרגילה")+"</ul>";
 if(fc&&g)h+=note("אם הקצב של 4 השבועות האחרונים יימשך ("+(fc.pace>0?"+":"")+n1(fc.pace)+"% בשבוע), ב-"+dt+" יהיו כ-"+n(fc.x)+" בדיקות בשבוע: "+(fc.x>=g.go?"מעל קו ההמשך":fc.x<g.turn?"מתחת לקו של שינוי הכיוון":"בין שני הקווים")+". זו הארכה של הקצב הנוכחי, לא תחזית.");
 const wt=L.items.filter(i=>i.watch||i.t==="track");
 if(wt.length)h+='<details><summary class="note" style="cursor:pointer">למה אין יעד, מספר אחר מספר ('+n(wt.length)+')</summary><ul class="kv">'+wt.map(i=>"<li><span>"+esc(i.name)+"<small>"+esc(i.src)+"</small></span><b>"+esc(i.owner)+"</b></li>").join("")+"</ul></details>";
 h+='<details><summary class="note" style="cursor:pointer">יומן היעדים ('+n((L.log||[]).length)+')</summary><ul class="kv">'+(L.log||[]).map(x=>"<li><span>"+esc(x.txt)+(x.k?"<small>"+esc(GN(x.k))+"</small>":"")+"</span><b>"+dm(x.at)+"</b></li>").join("")+"</ul></details>";
 const a=C.acts["goals-mode"],fx=a?/קבוע/.test(a.c):L.mode==="fixed";
 h+='<div class="btns gsw" style="display:flex;gap:8px">'+(fx?'<button type="button" class="btn sec" data-act="goals-mode" data-c="חיים">להחזיר את הקו להתעדכן כל חודש</button><small class="note">הקו קבוע: הוא לא מצויר מחדש בתחילת החודש, והשיפוט ממשיך.</small>':'<button type="button" class="btn sec" data-act="goals-mode" data-c="קבועים">לקבע את הקו</button><small class="note">מקפיא את הקו לבדיקות כמו שהוא עכשיו. כל שינוי נרשם ביומן.</small>')+"</div>";
 return h+'<p class="note">המקורות: מחקר קביעת היעדים של Locke ו-Latham (יעד עוזר כשהדרך להזיז את המספר ידועה; כשהיא לא ידועה, עדיף לשאול שאלה), Wheeler על הבחנה בין שינוי אמיתי לרעש, Paul Graham על קצב שבועי אחד לחברה צעירה, והרפים של Google Play ושל Core Web Vitals.</p></section>'}
function todo(C,scope,lim){const d=C.d,Cl=d.cal,td=C.td,DN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"],days=x=>Math.round((Date.parse(x+"T12:00:00Z")-Date.parse(td+"T12:00:00Z"))/864e5);
 const when=o=>{if(!o.d)return "אפשר כבר עכשיו";const x=new Date(o.d+"T12:00:00Z"),k=days(o.d),s=x.getUTCDate()+"."+(x.getUTCMonth()+1);return (k===0?"היום":k===1?"מחר":k<0?"מ-"+s:"יום "+DN[x.getUTCDay()]+" "+s)+(o.t?" ב-"+o.t:"")};
 const gcal=o=>{const st=o.d.replace(/-/g,"")+(o.t?"T"+o.t.replace(":","")+"00":""),en=o.t?(()=>{const m=+o.t.slice(0,2)*60+ +o.t.slice(3)+30;return o.d.replace(/-/g,"")+"T"+String(Math.floor(m/60)%24).padStart(2,"0")+String(m%60).padStart(2,"0")+"00"})():addD(o.d,1).replace(/-/g,"");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("לוחית: "+o.what)+"&dates="+st+"/"+en+"&ctz=Asia/Jerusalem&details="+encodeURIComponent((o.ask?o.ask+" ":"")+"https://luchit.app/live")};
 const all=Cl?[...(Cl.open||[]),...(Cl.items||[]).filter(o=>o.d>=td)]:[],me1=all.filter(o=>o.me&&o.id&&!C.done[o.id]&&inScope(ownerDept(o.owner),scope)).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1),mine=me1.filter(o=>!o.d||days(o.d)<=7),later=me1.filter(o=>o.d&&days(o.d)>7);
 const gps=C.LG&&C.LG.props?C.LG.props.map(p=>{const i=lgItem(C,p.k);return {id:p.id,gp:1,owner:i?i.owner:"",what:"להוריד את היעד של «"+esc(p.name)+"» מ-"+gF(p.u,i&&i.now!=null?i.now:p.from)+" ל-"+gF(p.u,i&&i.now!=null&&p.from?i.now*p.to/p.from:p.to)+"?",ask:esc(p.why)+". «מאשר» מוריד אותו, «להשאיר» משאיר כמו שהוא. כל תשובה נרשמת ביומן היעדים.",opts:["מאשר","להשאיר"]}}).filter(o=>inScope(ownerDept(o.owner),scope)):[];
 const dec=gps.concat(mine.filter(o=>o.ask)),tasks=mine.filter(o=>!o.ask),soon=mine.filter(o=>!o.d||days(o.d)<=7),fin=all.filter(o=>o.id&&C.done[o.id]&&inScope(ownerDept(o.owner),scope));
 const att=[];   // a number below target shows in the scoreboard, not here (live-58)
 const al=[];    // alerts show with their department
 const own=o=>o.owner?' <span>· '+esc(o.owner)+"</span>":"";
 const li=[];
 dec.forEach(o=>{const a=C.acts[o.id],opts=Array.isArray(o.opts)&&o.opts.length?o.opts:["מאשר","לא עכשיו"];
  li.push('<li class="dec"><div class="tag"><b>להחלטה</b><span>'+when(o)+'</span>'+own(o)+'</div><div class="what">'+esc(o.what)+'</div><small>'+esc(o.ask)+'</small><div class="btns">'+(a?'<button type="button" class="btn done" disabled>✓ '+esc(a.c)+'</button><small>נרשם '+hm(a.at)+'</small><button type="button" class="btn sec" data-unact="'+o.id+'">ביטול</button>':opts.map((x,i)=>'<button type="button" class="btn'+(i?" sec":"")+'" data-act="'+o.id+'" data-c="'+esc(x)+'">'+esc(x)+'</button>').join("")+(o.gp?"":'<button type="button" class="btn sec" data-done="'+o.id+'">✓ בוצע</button>'))+(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+'</div></li>')});
 tasks.forEach(o=>li.push('<li><div class="tag"><b>משימה</b><span'+(o.d&&days(o.d)<=1?' style="color:var(--bad);font-weight:700"':"")+'>'+when(o)+'</span>'+own(o)+'</div><div class="what">'+esc(o.what)+'</div><div class="btns"><button type="button" class="btn" data-done="'+o.id+'">✓ בוצע</button>'+(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+'</div></li>'));
 att.forEach(x=>li.push('<li><div class="tag"><b class="fix">מספר</b>'+chip(x.s,x.w||(x.s==="warn"?"מעט מתחת ליעד":""))+'</div><div class="what">'+esc(x.text)+'</div><div class="btns"><a href="'+href({m:x.key})+'" data-m="'+x.key+'">לפירוט</a></div></li>'));
 al.slice(0,4).forEach(f=>li.push('<li><div class="tag"><b class="fix">התראה</b><span>'+hm(f.t)+'</span><span>· '+esc(FK[f.k]||f.k)+'</span></div><div class="what" style="font-weight:400">'+esc(String(f.x||"").replace(/\s*פירוט:[\s\S]*$/,""))+(f.u&&/^https:\/\//.test(f.u)?' <a href="'+esc(f.u)+'" target="_blank" rel="noopener">קישור</a>':"")+'</div></li>'));
 const k=dec.length+tasks.length+att.length+al.length,sum=!Cl?"היומן עוד לא זמין":k?(dec.length?n(dec.length)+" להחלטה, ":"")+(tasks.length?n(tasks.length)+" משימות, ":"")+(att.length?n(att.length)+" מספרים לתשומת לב, ":"")+(al.length?n(al.length)+" התראות":""):(later.length?"שום דבר לא מחכה השבוע":"שום דבר לא מחכה");
 if(lim){const f=dec.concat(tasks).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1)[0];return {k:dec.length+tasks.length,first:f?when(f)+", "+f.what:"",soon:soon.length}}
 const html=(li.length?'<ul class="todo">'+li.slice(0,6).join("")+"</ul>"+(li.length>6?'<details><summary class="note" style="cursor:pointer">עוד '+n(li.length-6)+' פריטים</summary><ul class="todo" style="margin-top:9px">'+li.slice(6).join("")+"</ul></details>":""):note((later.length?"אין השבוע דבר שמחכה לך":"אין כרגע דבר שמחכה לך")+(scope?" כאן":"")+"."))+(later.length?'<details><summary class="note" style="cursor:pointer">בהמשך, אחרי השבוע הקרוב ('+n(later.length)+')</summary><ul class="kv">'+later.map(o=>"<li><span>"+esc(o.what)+"</span><b>"+when(o)+"</b></li>").join("")+"</ul></details>":"")+(fin.length?'<details><summary class="note" style="cursor:pointer">סימנת שבוצע ('+n(fin.length)+')</summary><ul class="kv">'+fin.map(o=>"<li><span><s>"+esc(o.what)+'</s></span><b><button type="button" class="btn sec" data-undo="'+o.id+'">ביטול</button></b></li>').join("")+"</ul></details>":"");
 return {html,k,sum:sum.replace(/, $/,""),soon:soon.length}}
// a tile: the number for the window shown, its change or goal line, its status (only the week is judged)
function winOf(r,win){if(win==="m28"&&r.m28)return r.m28;if(win==="today"&&r.today)return r.today;return {big:r.big,unit:r.unit,lines:r.lines,win:r.win,noWin:win!=="week"}}
const WINL={week:"לשבוע",m28:"ל-28 ימים",today:"להיום"},pageWin=(C,w)=>!C.W?"":w==="week"?rng(C.W.W):w==="m28"?rng(C.W.M):"";
function tile(C,id,win){const r=M(C,id);if(!r)return "";const w=winOf(r,win||"week"),judged=(win||"week")==="week"||w.noWin,nm=judged?r.name:r.name.replace("בשבוע",win==="m28"?"ב-28 ימים":"היום"),sw=w.win&&w.win!==pageWin(C,win||"week")?w.win:"";
 return '<a class="tile s-'+(judged?r.s:"ref")+'" href="'+href({m:id})+'" data-m="'+id+'"><span class="nm">'+esc(nm)+(sw?' <small class="win">'+esc(sw)+"</small>":"")+'</span><span class="bg">'+w.big+(w.unit?' <small>'+w.unit+"</small>":"")+"</span>"
 +'<span class="dl">'+(judged?(r.dl||r.gl||r.lines[0]||""):(w.lines[0]||""))+"</span>"+(r.meter||"")+'<span class="tg">'+(judged?chip(r.s,r.w)+(r.tt&&r.s!=="ref"?' <small class="win">'+r.tt+"</small>":"")+(w.noWin?' <small class="win">אין נתון '+WINL[win]+"</small>":""):chip("ref",WIN[win]))+"</span></a>"}
const tiles=(C,ids,win)=>'<div class="tiles'+(ids.length<=3?" k3":ids.length===4?" k4":ids.length===5?" k5":"")+'">'+ids.map(i=>tile(C,i,win)).join("")+"</div>";
// the weekly funnel, site and app (as the old page)
function funnel(C){const ev=C.ev;if(!ev)return note("גוגל אנליטיקס לא ענה.");const W=C.W,E0=C.E0,E1=C.E1,ge=C.ge,end=C.end,E28=W.e28,or=(a,b)=>a==null?b:a,pw=(k,i)=>{const o=E28&&E28[k];return o?o.w.slice(i?14:21,i?21:28).reduce((x,y)=>x+y,0):null};
 const site=C.wsum("site_lookup",end),siteP=C.wsum("site_lookup",addD(end,-7)),A=W.app,SV=W.savers||{},SP=W.saversP||{};
 const Sx=[["כניסות לאתר",or(pw("web_visit",0),ge(E0,"web_visit")),or(pw("web_visit",1),ge(E1,"web_visit"))],["בדיקות רכב באתר",or(pw("car_lookup",0),site),or(pw("car_lookup",1),siteP)],["לחיצות «להתקנה»",or(pw("web_install_click",0),ge(E0,"web_install_click")),or(pw("web_install_click",1),ge(E1,"web_install_click"))]],AS=W.appSrc;
 if(AS&&AS[0].site!=null)Sx.push(["התקינו מהאתר",AS[0].site,AS[1]?AS[1].site:null]);
 const AP=[["פתחו את האפליקציה",A?A[0].totalUsers||null:null,A?A[1].totalUsers||null:null],["בדקו רכב",SV.car_lookup||null,SP.car_lookup||null],["שמרו רכב",SV.car_save||0,SP.car_save||0]];
 const pcf=(a,b)=>a==null||!b?"":a>b?"פי "+n1(a/b):Math.round(a/b*100)+"%";
 const fun=(t,R,col)=>{const mx=Math.max(1,...R.map(r=>Math.max(r[1]||0,r[2]||0)));return '<div class="fun"><h4>'+t+"</h4>"+R.map((r,i)=>'<div class="fr"><span>'+r[0]+'</span><div class="bb"><i style="width:'+(r[1]?Math.max(1,r[1]/mx*100):0)+'%;--c:'+col+'" title="השבוע: '+n(r[1])+'"></i>'+(r[2]?'<i class="p" style="left:auto;right:'+Math.max(1,r[2]/mx*100)+'%" title="שבוע קודם: '+n(r[2])+'"></i>':"")+'</div><b>'+n(r[1])+'</b><span class="pc" title="מהשלב הקודם">'+(i?pcf(r[1],R[i-1][1]):"")+"</span></div>").join("")+"</div>"};
 return '<div class="g2">'+fun("באתר",Sx,"var(--site)")+fun("באפליקציה, מכשירים",AP,"var(--app)")+'</div><p class="note">האחוז הוא מהשלב הקודם; הקו האפור הוא השבוע הקודם. '+rng(W.W)+"."+(AS&&AS[0].site!=null?" «התקינו מהאתר»: פתיחה ראשונה של האפליקציה אחרי לחיצה על כפתור של האתר שמוביל ל-Google Play.":"")+"</p>"}
// where the week's site checks came from
function srcBars(C){const r=M(C,"siteChecks"),x=r.drill&&r.drill[0];return x?x.html:note("עוד אין השבוע בדיקות באתר עם מקור ידוע.")}
// one scoreboard row: the number for the window shown, its target, its status in a word; a press opens the drill
function sbRow(C,id,win,name){const r=M(C,id);if(!r)return "";const w=winOf(r,win),judged=win==="week"||w.noWin;
 const un=NEW&&w.unit&&(name||ROWN[id]||r.name).indexOf(w.unit)>=0?"":w.unit||"",sub=judged?[un,r.tt||"",w.noWin?"אין נתון "+WINL[win]:""]:[un,w.lines[0]||""];
 return '<a href="'+href({m:id})+'" data-m="'+id+'"><span class="l"><b>'+esc(name||ROWN[id]||r.name)+"</b>"+(sub.filter(Boolean).length?"<small>"+sub.filter(Boolean).join(" · ")+"</small>":"")+'</span><span class="r"><span class="v">'+w.big+"</span>"+(judged&&!(NEW&&r.s==="ref")?chip(r.s,r.w):"")+"</span></a>"}
function pubRow(C,B){const nx=B.nx;
 return '<a href="'+href({v:"marketing",m:null})+'" data-v="marketing"><span class="l"><b>פרסומים</b><small>'+(nx?"הבא: "+B.dl(nx.d)+" ב-"+esc(nx.t)+" · "+(nx.src==="auto"?esc(nx.ch.map(c=>B.CH[c]||c).join(" ו"))+": ":"")+esc(nx.what):"אין פרסומים מתוזמנים בשבועיים הקרובים")+'</small></span><span class="r"><span class="v">'+n(B.ahead)+' <small>ב-7 ימים</small></span>'+(B.nbad?chip("bad",n(B.nbad)+(B.nbad===1?" לא עלה":" לא עלו")):B.nlate?chip("warn","באיחור"):"")+"</span></a>"}
function big3(C,win){return '<section class="card"><div class="big3">'+BIG3.map(id=>{const r=M(C,id),w=winOf(r,win),judged=win==="week"||w.noWin;
 const pill=(s,t)=>'<span class="chip s-'+s+'">'+t+"</span>",tag=!judged?"<small>"+(w.lines[0]||"")+"</small>":r.tg?pill(r.s,n(r.v/r.tg*100)+"% מ-"+n(r.tg)):r.tt?pill("ref",r.tt):chip(r.s,r.w);
 return '<a class="b3" href="'+href({m:id})+'" data-m="'+id+'"><span class="bg">'+w.big+'</span><span class="nm">'+esc(B3N[id])+"</span>"+tag+"</a>"}).join("")+"</div></section>"}
// a department's state in one word, and the numbers that make it so
// the business division shows the inspection fake door only once it has been shown (spec live-58 section 8)
const dmet=(C,p)=>p==="strategy"&&C.fdOn?DEPTS[p].metrics.concat("inspectDoor"):DEPTS[p].metrics;
function deptState(C,p){const st=dmet(C,p).map(i=>M(C,i)),bad=st.filter(r=>r.s==="bad"),warn=st.filter(r=>r.s==="warn"),nd=st.filter(r=>r.s==="nodata"),ok=st.filter(r=>r.s==="ok");
 const s=bad.length?"bad":warn.length?"warn":nd.length?"nodata":ok.length?"ok":"ref";
 return {s,word:{bad:"יש מה לתקן",warn:"לשים לב",nodata:"חסר נתון",ok:"תקין",ref:"בלי יעד"}[s],names:bad.concat(warn,nd).slice(0,3).map(r=>r.name)}}
const deptRows=(C,div)=>'<div class="sb">'+DIVS[div].depts.map(p=>{const x=deptState(C,p);return '<a href="'+href({v:p,m:null})+'" data-v="'+p+'"><span class="l"><b>'+DEPTS[p].name+"</b>"+(x.names.length?"<small>"+esc(x.names.join(", "))+"</small>":"")+'</span><span class="r">'+chip(x.s,x.word)+"</span></a>"}).join("")+"</div>";
function renderCeo(C){const V=verdict(C),t1=C.R.checks,w=S.w,T=todo(C,null),B=pubBoard(C);
 let h='<section class="card verdict s-'+V.vs+'">'+chip(V.vs,V.att[0]&&V.att[0].s===V.vs?V.att[0].w:"")+"<p>"+esc(V.text)+"</p>"+(t1.cause?'<small class="cause">השינוי העיקרי מהשבוע הקודם: '+esc(t1.cause)+"</small>":"")+"</section>";
 h+=big3(C,w);
 h+='<section class="card"><div class="ch"><h2>מחכה לך'+(T.k?" ("+n(T.k)+")":"")+"</h2>"+(T.k?"<small>"+esc(T.sum)+"</small>":"")+"</div>"+T.html+"</section>";
 h+='<section class="card"><div class="ch"><h2>לוח התוצאות</h2>'+(w!=="week"?"<small>"+WIN[w]+". היעדים נשפטים רק על השבוע</small>":"")+'</div><div class="sb">'+CEO_ROWS.map(id=>sbRow(C,id,w)).join("")+pubRow(C,B)+"</div></section>";
 h+='<section class="card"><div class="ch"><h2>שלוש השאלות של החודש</h2><small>'+(between(C.td,QE)>0?"התשובות עד 22.11, נשארו "+n(between(C.td,QE))+" ימים":"")+'</small></div><div class="sb">'+[["organic","האם לוחית צומחת בלי דחיפה?"],["return7","האם רכב שמור מחזיר אנשים?"],["shareOpen","איפה נשבר השיתוף?"]].map(x=>{const r=M(C,x[0]);
  return '<a href="'+href({m:x[0]})+'" data-m="'+x[0]+'"><span class="l"><b>'+x[1]+"</b>"+(r.big!=="-"?"<small>"+r.big+(r.unit?" "+r.unit:"")+"</small>":"")+'</span><span class="r">'+chip(r.s,r.w)+"</span></a>"}).join("")+"</div></section>";
 h+='<a class="more" href="'+href({v:"all",m:null})+'" data-v="all">כל המספרים: המשפך, המקורות, הבריאות והאגפים</a>';
 return h}
// "כל המספרים": the funnel, the sources, health, the publishing line, the divisions and how the targets are set
const HREG={fail:1,crash:1,slow:1,rating:1};
function lgRow(C,i){const f=x=>gF(i.u,x),hi=i.k==="rating";
 return '<div><span class="l"><b>'+esc(i.name)+"</b><small>"+[i.now!=null?(hi?"התנאי ל-31.3: "+f(i.now)+" ומעלה":"הרף: עד "+f(i.now)):"",i.need&&i.c!=null?n(i.c)+" מתוך "+n(i.need)+" דירוגים":"",i.dep?"תלוי בשינוי במוצר":"",i.wk?"שבוע "+rng([i.wk,addD(i.wk,6)]):""].filter(Boolean).join(" · ")+'</small></span><span class="r"><span class="v">'+f(i.v)+"</span>"+chip(i.s,i.s==="bad"?"מעל הרף":"")+"</span></div>"}
function renderAll(C){const w=S.w,wr=rng(C.W&&C.W.W),LH=C.LG&&C.LG.items?C.LG.items.filter(i=>i.t==="health"&&i.v!=null&&!HREG[i.k]):[];
 let h='<section class="card"><div class="ch"><h2>המשפך השבועי</h2><small class="win">'+wr+"</small></div>"+funnel(C)+"</section>";
 h+='<section class="card"><div class="ch"><h2>מאיפה הגיעו הבדיקות באתר</h2><small class="win">'+wr+"</small></div>"+srcBars(C)+'<p class="note">הפירוט לפי רשת וקישור בשיווק ותוכן, באגף צמיחה.</p></section>';
 h+='<section class="card"><div class="ch"><h2>הבריאות</h2></div><div class="sb">'+sbRow(C,"health",w)+sbRow(C,"slow",w)+sbRow(C,"crashes",w)+LH.map(i=>lgRow(C,i)).join("")+"</div></section>";
 h+='<section class="card"><div class="sb">'+pubRow(C,pubBoard(C))+"</div></section>";
 h+='<h2 class="sec">האגפים</h2>'+Object.keys(DIVS).map(k=>{const T2=todo(C,k);return '<section class="card"><div class="ch"><h2><a href="'+href({v:k,m:null})+'" data-v="'+k+'">'+DIVS[k].name+"</a></h2>"+(T2.k?"<small>"+n(T2.k)+" מחכים</small>":"")+"</div>"+deptRows(C,k)+"</section>"}).join("");
 return h+goalsMethod(C)}
// a division: its departments in a word each, what waits in it, then each department as a section (a department in the address scrolls to its section)
function renderDiv(C,div){const D=DIVS[div],T=todo(C,div),w=S.w;
 let h='<section class="card"><div class="ch"><h2>'+D.name+'</h2></div><p class="note">'+D.what+"</p>"+deptRows(C,div)+"</section>";
 if(T.k)h+='<section class="card"><div class="ch"><h2>מחכה באגף ('+n(T.k)+")</h2><small>"+esc(T.sum)+"</small></div>"+T.html+"</section>";
 D.depts.forEach(p=>{h+=deptSec(C,p,w)});
 return h}
function deptSec(C,dept,w){const P=DEPTS[dept],x=deptState(C,dept);
 let h='<section class="dsec" id="d-'+dept+'"><div class="dh"><h2>'+P.name+"</h2>"+chip(x.s,x.word)+"</div>"+tiles(C,dmet(C,dept),w);
 if(dept==="marketing")h+=pubCard(C);
 if(dept==="strategy")h+=note("לחיצות לשותפים עוד לא נמדדות. כשיימדדו, הן יופיעו כאן.");
 const X={marketing:["campChecks","visits"],seo:["google","pages"],release:["saves","return7","shareOpen"],data:["health","siteChecks"],ops:["auto"]}[dept]||[];
 const secs=[];X.forEach(id=>{const r=M(C,id);(r.drill||[]).filter(Boolean).forEach(y=>secs.push('<section class="card"><div class="ch"><h2>'+y.h+'</h2><small class="win">'+esc(r.name)+"</small></div>"+y.html+"</section>"))});
 if(dept==="release")secs.unshift('<section class="card"><div class="ch"><h2>פעולות באפליקציה ובאתר</h2><small class="win">'+rng(C.W&&C.W.W)+"</small></div>"+usageTable(C)+"</section>");
 if(secs.length)h+='<div class="g2">'+secs.join("")+"</div>";
 if(C.BL&&C.BL.some(o=>o.dept===dept))h+='<section class="card"><div class="ch"><h2>הבוטים של המחלקה</h2></div>'+botTable(C.BL,dept)+"</section>";
 if((C.d.flashes||[]).some(f=>(FDEPT[f.k]||"ops")===dept))h+='<section class="card"><div class="ch"><h2>מבזקים</h2></div>'+flashList(C.d.flashes,dept,10)+"</section>";
 return h+"</section>"}
// the drill-down panel: the number, its change and goal, its history, its breakdown, and how it is defined and computed
// the new layout's drill: the number, its goal and its weeks first; what explains it; the definitions folded at the end
function openDrill2(C,id){const r=M(C,id);if(!r)return;const P=$("panel"),m=r.m,g=stOf(id);P.hidden=false;$("shade").hidden=false;document.body.style.overflow="hidden";
 const sec=(t,x)=>"<section><h3>"+t+"</h3>"+x+"</section>";
 let b=r.chart?sec("השבועות האחרונים",r.chart+'<div class="lg"><span><i class="sw app"></i>אפליקציה</span><span><i class="sw site"></i>אתר</span><span><i class="sw goal"></i>יעד</span></div>'):"";
 const gl1=r.gl&&!r.lines.some(l=>String(l).indexOf("מהיעד")>=0);
 b+=sec("המספר",'<ul class="kv">'+(r.dl?kv("מול השבוע הקודם",r.dl):"")+(gl1?kv("מול היעד",r.gl):r.gl?"":r.tt?kv("יעד",r.tt):r.gn?kv("יעד",r.gn):"")+r.lines.map(l=>"<li><span>"+l+"</span></li>").join("")+(r.foot?'<li><span class="note">'+r.foot+"</span></li>":"")+"</ul>");
 if(r.read)b+=sec("מה זה אומר","<p>"+r.read+"</p>");
 if(id==="checks")b+=sec("המשפך השבועי",funnel(C))+sec("כל הפעולות באפליקציה ובאתר",usageTable(C));
 b+=(r.drill||[]).filter(Boolean).map(x=>sec(x.h,x.html)).join("");
 if(r.m28||r.today)b+=sec("בחלונות אחרים",'<ul class="kv">'+(r.m28?kv("28 ימים"+(r.m28.win?" ("+esc(r.m28.win)+")":""),r.m28.big+(r.m28.unit?" <small>"+r.m28.unit+"</small>":"")):"")+(r.today?kv("היום עד עכשיו",r.today.big+(r.today.unit?" <small>"+r.today.unit+"</small>":"")):"")+"</ul>");
 const why=LGR[id]&&C.LG&&C.LG.last&&lgItem(C,LGR[id])?sec("למה היעד הזה",lgWhy(C,lgItem(C,LGR[id]))):"";
 b+='<details class="gx dd" data-gk="dd"'+(GOPEN.has("dd")?" open":"")+"><summary><h3>פרטים: "+(why?"למה היעד הזה, ":"")+"הגדרה, חישוב ואחראי</h3></summary>"+why+sec("הגדרה",'<p class="help">'+esc(m.def)+"</p>")+sec("איך מחושב",'<p class="help">'+esc(m.how)+"</p>")+'<section><ul class="kv">'+kv("מקור",esc(m.src))+kv("אחראי",esc(m.owner))+"</ul></section></details>";
 P.innerHTML='<div class="ph"><div class="r1"><div><h2>'+esc(r.name)+'</h2><span class="note">'+(g?esc(QS[g].name):"")+'</span></div><button type="button" class="tbtn" data-close="1" aria-label="סגירה">✕ סגירה</button></div><div class="r2">'+chip(r.s,r.w)+'<span style="font-size:30px;font-weight:700">'+r.big+"</span>"+(r.unit?'<span class="note">'+r.unit+"</span>":"")+(r.win?'<span class="win">'+esc(r.win)+"</span>":"")+'</div></div><div class="pb">'+b+"</div>";
 P.scrollTop=0;S.m=id;sync();drillFocus(P)}
function openDrill(C,id){if(NEW)return openDrill2(C,id);const r=M(C,id);if(!r)return;const P=$("panel"),m=r.m;P.hidden=false;$("shade").hidden=false;document.body.style.overflow="hidden";
 P.innerHTML='<div class="ph"><div class="r1"><div><h2>'+esc(r.name)+'</h2><span class="note">'+(m.dept?DEPTS[m.dept].name+" · "+DIVS[DEPTS[m.dept].div].name:"המדד הראשי")+'</span></div><button type="button" class="tbtn" data-close="1" aria-label="סגירה">✕ סגירה</button></div><div class="r2">'+chip(r.s,r.w)+'<span style="font-size:30px;font-weight:700">'+r.big+"</span>"+(r.unit?'<span class="note">'+r.unit+"</span>":"")+(r.win?'<span class="win">'+esc(r.win)+"</span>":"")+"</div></div>"
 +'<div class="pb">'+(r.read?"<section><h3>מה זה אומר</h3><p>"+r.read+"</p></section>":"")
 +'<section><h3>המספר</h3><ul class="kv">'+(r.dl?kv("מול השבוע הקודם",r.dl):"")+(r.gl?kv("מול היעד",r.gl):r.tt?kv("יעד",r.tt):r.gn?kv("יעד",r.gn):"")+r.lines.map(l=>"<li><span>"+l+"</span></li>").join("")+(r.foot?'<li><span class="note">'+r.foot+"</span></li>":"")+"</ul></section>"
 +(LGR[id]&&C.LG&&C.LG.last&&lgItem(C,LGR[id])?"<section><h3>למה היעד הזה</h3>"+lgWhy(C,lgItem(C,LGR[id]))+"</section>":"")
 +(r.chart?"<section><h3>השבועות האחרונים</h3>"+r.chart+'<div class="lg"><span><i class="sw app"></i>אפליקציה</span><span><i class="sw site"></i>אתר</span><span><i class="sw goal"></i>יעד</span></div></section>':"")
 +(r.m28||r.today?'<section><h3>בחלונות אחרים</h3><ul class="kv">'+(r.m28?kv("28 ימים"+(r.m28.win?" ("+esc(r.m28.win)+")":""),r.m28.big+(r.m28.unit?" <small>"+r.m28.unit+"</small>":"")):"")+(r.today?kv("היום עד עכשיו",r.today.big+(r.today.unit?" <small>"+r.today.unit+"</small>":"")):"")+"</ul></section>":"")
 +(r.drill||[]).filter(Boolean).map(x=>"<section><h3>"+x.h+"</h3>"+x.html+"</section>").join("")
 +'<section><h3>הגדרה</h3><p class="help">'+esc(m.def)+'</p></section><section><h3>איך מחושב</h3><p class="help">'+esc(m.how)+'</p></section><section><ul class="kv">'+kv("מקור",esc(m.src))+kv("אחראי",esc(m.owner))+"</ul></section></div>";
 P.scrollTop=0;S.m=id;sync();drillFocus(P)}
// the panel is a modal dialog: focus moves into it when it opens and returns to what opened it when it closes
let dFrom=null;function drillFocus(P){if(!P.contains(document.activeElement))dFrom=document.activeElement;const b=P.querySelector("[data-close]");try{(b||P).focus({preventScroll:true})}catch(e){}}
function closeDrill(){$("panel").hidden=true;$("shade").hidden=true;document.body.style.overflow="";if(S.m){S.m=null;sync()}if(dFrom&&dFrom.isConnected)try{dFrom.focus({preventScroll:true})}catch(e){}dFrom=null}

// ---- the layout's screens: home, a station, what waits for Dudu
const qsc=s=>s==="bad"||s==="warn"||s==="ok"?s:"nt";
const qpc=x=>Math.round(Math.abs(x)*100)+"%";
const f1=x=>(Math.round(x*10)/10).toLocaleString("en-US");
// five whole weeks of a station's series, the last one ending where the week of the metrics ends
function w5(C,g){const s=QS[g];if(!s.ser||!C.end||!C.SR||!C.SR[s.ser])return null;const a=[];
 for(let i=4;i>=0;i--){const e=addD(C.end,-7*i),x=C.wsum(s.ser,e),p=s.per?C.wsum(s.per,e):1;if(p)a.push({e,v:s.per?x/p*100:x})}
 while(a.length>2&&!a[0].v)a.shift();return a.length>1?a:null}
const chg=a=>a&&a.length>1&&a[a.length-2].v?(a[a.length-1].v-a[a.length-2].v)/a[a.length-2].v:null;
function streak(a,down){let k=0;for(let i=a.length-1;i>0;i--){const c=(a[i].v-a[i-1].v)/(a[i-1].v||1);if(down?c<=-.05:c>=.05)k++;else break}return k}   // a week counts only when it moved 5% or more
// checks by where they came from, this week against the last (Analytics' source of each check, the app counted as one)
function srcRows(C){const B=C.W&&C.W.bySource,SS=C.W&&C.W.srcSeen;if(!B||!B[0]||!B[1]||!SS||!SS[0]||!SS[1])return null;
 const o={},ks=new Set(Object.keys(B[0]).concat(Object.keys(B[1])));
 ks.forEach(k=>{const id=SRCN[k]?k:"rest",x=o[id]||(o[id]={k:id,cur:0,prev:0});x.cur+=B[0][k]?B[0][k][1]||0:0;x.prev+=B[1][k]?B[1][k][1]||0:0});
 return Object.values(o).map(x=>Object.assign(x,{d:x.cur-x.prev,nm:x.k==="rest"?["משאר המקורות","משאר המקורות"]:SRCN[x.k]})).filter(x=>x.cur||x.prev)}
function cause(C,down){const R=srcRows(C);if(!R)return "";const tot=R.reduce((s,x)=>s+x.d,0);if(!tot||(tot<0)!==down)return "";
 const top=R.filter(x=>down?x.d<0:x.d>0).sort((x,y)=>down?x.d-y.d:y.d-x.d).slice(0,2),sum=top.reduce((s,x)=>s+x.d,0);if(!top.length)return "";
 const part=x=>x.nm[1]+" ("+n(Math.abs(x.d))+(down?" פחות":" יותר")+")",most=Math.abs(sum)*2>=Math.abs(tot);
 return most?"רוב "+(down?"הירידה":"העלייה")+" באה "+top.map(part).join(" ו")+".":(down?"הירידה":"העלייה")+" הגדולה ביותר באה "+part(top[0])+"."}
// the first lines: what moved most this week and why (the service first when it fails)
function lead(C){const h=M(C,"health"),a=w5(C,"check");
 if(h&&h.s==="bad")return {t:"השירות לא עובד כמו שצריך.",w:"רק "+h.big+" מהבדיקות קיבלו תשובה"+(h.tt?", "+esc(h.tt.replace(/ ומעלה$/,"")):"")+"."};
 if(!a)return {t:"עדיין אין מספיק שבועות כדי לראות כיוון.",w:""};
 const c=chg(a),cur=a[a.length-1].v,ORD=["","","שני","שלישי","רביעי","חמישי","שישי","שביעי","שמיני"];
 if(c==null)return {t:n(cur)+" בדיקות רכב השבוע.",w:""};
 const big=Math.abs(c)>=.1,down=c<0,st=streak(a,down);
 const t=!big?"מספר הבדיקות כמעט לא השתנה השבוע.":(down?"פחות":"יותר")+" אנשים בודקים רכב"+(st>=2?", שבוע "+(ORD[st]||n(st))+" ברצף.":" משבוע שעבר.");
 const w="<b>"+n(cur)+"</b> בדיקות, "+qpc(c)+(down?" פחות":" יותר")+" משבוע שעבר."+(big?" "+cause(C,down):"");
 return {t,w}}
// the service and income lines: a dot for the worst of the station's numbers, and one sentence
function worst(C,g){const rs=[QS[g].key].concat(sIds(C,g)).map(i=>M(C,i)).filter(Boolean);return rs.find(r=>r.s==="bad")?"bad":rs.find(r=>r.s==="warn")?"warn":rs.find(r=>r.s==="ok")?"ok":"nt"}
// what waits for Dudu: his items from the board, the nearest first; an answered decision no longer waits
function qmine(C){const Cl=C.d.cal,td=C.td;if(!Cl)return null;
 const gp=(C.LG&&C.LG.props||[]).filter(p=>!C.acts[p.id]).map(p=>({id:p.id,d:"",what:"להחליט על היעד של «"+p.name+"»"}));
 return gp.concat([...(Cl.open||[]),...(Cl.items||[]).filter(o=>o.d>=td)].filter(o=>o.me&&o.id&&!C.done[o.id]&&!C.acts[o.id]).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1))}
function whenL(C,o){if(!o.d)return "עכשיו";const k=between(C.td,o.d);return (k<=0?"היום":k===1?"מחר":dm(o.d))+(o.t?" "+o.t:"")}
const TD=()=>S.w==="today",MO=()=>S.w==="m28";
function qseg(){return '<div class="qseg" role="group" aria-label="איזו תקופה להציג">'+[["today","היום"],["week","השבוע"],["m28","חודש"],["rng","טווח"]].map(x=>'<a href="'+href({w:x[0]})+'" data-w="'+x[0]+'"'+(S.w===x[0]?' aria-current="true"':"")+">"+x[1]+"</a>").join("")+"</div>"}
const asOf=C=>C.d&&C.d.at?hm(C.d.at):"";
const tmo=(C,id)=>{const r=M(C,id);return r&&r.m28?r.m28:null};
const mwin=C=>C.W&&C.W.M?dm(C.W.M[0])+" עד "+dm(C.W.M[1]):"";
const w4=(C,g)=>{const a=w5(C,g);return a&&a.length>=4?a.slice(-4):null};
function leadM(C){const t=tmo(C,"checks"),a=w4(C,"check");if(!t)return {t:"עדיין אין נתונים לחודש.",w:""};
 let w=t.lines[0]?esc(t.lines[0])+".":"";
 if(a){const avg=a.reduce((x,o)=>x+o.v,0)/4,last=a[3].v,d=avg?(last-avg)/avg:0;
  w+=" בשבוע האחרון: <b>"+n(last)+"</b>, "+(Math.abs(d)<.05?"קרוב לממוצע השבועי של החודש":qpc(d)+(d<0?" פחות":" יותר")+" מהממוצע השבועי של החודש")+" ("+n(Math.round(avg))+")."}
 return {t:t.big+" בדיקות רכב ב-28 הימים האחרונים.",w}}
// the 31.3 gate has a money part too (Dudu 20.11): one live revenue line at the monthly amount he set; the amount is kept off this public page's code
const revSt=R=>R&&R.ils>0?"קו פעיל: "+n(R.ils)+" ₪ בחודש"+(R.y?" מתוך כ-"+n(R.y)+" ₪ (הערכה)":""):"עדיין אין קו הכנסה פעיל";
const qback='<a class="qback" href="?v=home" data-v="home">‹ חזרה</a>';
// v5 (Dudu 1.12.2026, "לבנות הכול"): every screen answers one question. Today is compared with yesterday at the same hour and carries no colour or goal;
// the week is coloured only when a change leaves its usual range; who is online now has its own card and screen; «מחכה לך» is what the threads really wait for.
const SVG=p=>'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+"</svg>";
const ICN={visit:SVG('<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"/>'),check:SVG('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>'),
 inst:SVG('<path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10"/>'),ret:SVG('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/>'),
 share:SVG('<circle cx="12" cy="3.5" r="1.8"/><circle cx="4" cy="8" r="1.8"/><circle cx="12" cy="12.5" r="1.8"/><path d="m5.6 7.1 4.8-2.7M5.6 8.9l4.8 2.7"/>'),
 health:SVG('<path d="M1.5 8.5h3l1.8-4 3.4 7 1.8-3H14.5"/>'),money:SVG('<path d="M3 14V2.5M3 3h8.5l-2 2.7 2 2.8H3"/>')};
const FLAG='<svg viewBox="0 0 18 13" aria-hidden="true"><rect width="18" height="13" rx="1.5" fill="#fff"/><rect y="2" width="18" height="1.6" fill="#1F4FB4"/><rect y="9.4" width="18" height="1.6" fill="#1F4FB4"/><path d="M9 4.2 11 7.6H7zM9 8.8 7 5.4h4z" fill="none" stroke="#1F4FB4" stroke-width=".8"/></svg>';
const SRCS={app:"האפליקציה",facebook:"פייסבוק",ai:"צ׳אטבוטים",direct:"ישירות לאתר",google:"גוגל",whatsapp:"ווטסאפ",rest:"שאר המקורות"};
const sgn=d=>(d>0?"+":d<0?"−":"")+n(Math.abs(d)),sgn1=d=>(d>0?"+":d<0?"−":"")+f1(Math.abs(d)),sgb=d=>'<bdi dir="ltr">'+sgn(d)+"</bdi>";
// the board writes an owner as one word; the screen says in which thread the thing waits
const THR={"שיווק":"שיווק ותוכן","אסטרטגיה":"אסטרטגיה ועסקים","תפעול":"תפעול, בוטים ומייל","מוצר":"מוצר ושחרורים","מדידה":"מדידה ודשבורד LIVE","נתונים":"נתונים ואמינות","SEO":"SEO וחשיפה בגוגל","מנכ״ל":"מנכ״ל שכיר",'מנכ"ל':"מנכ״ל שכיר"},thr=o=>THR[o]||o;
const DAYN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"];
const wkS=C=>C.W&&C.W.W?rng(C.W.W):"";
const num0=t=>{const x=parseInt(String(t==null?"":t).replace(/<[^>]+>/g,"").replace(/[^0-9]/g,""),10);return isFinite(x)?x:null};
// ---- today: Google Analytics hands today over a few hours late, so each hour is the larger of its count and the live tally's
const ild=ts=>{const t=new Date(ts);return isNaN(t)?String(ts).slice(0,10):t.toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"})};
const hmN=C=>{if(!C.d||!C.d.at||ild(C.d.at)!==C.td)return [0,0];const p=asOf(C).split(" ").pop().split(":");return [Number(p[0])||0,Number(p[1])||0]};
function hrsT(C,k){const d=C.d,H=d.hourly&&d.hourly.day===C.td?d.hourly:null,rh=d.rtToday&&d.rtToday.h&&d.rtToday.h[k];if(!H&&!rh)return null;
 const a=[];for(let h=0;h<24;h++)a.push(Math.max(H&&H.t&&H.t[k]?H.t[k][h]||0:0,rh?rh[h]||0:0));return a}
function tnow(C,k){const a=hrsT(C,k),s=a?a.reduce((x,y)=>x+y,0):0,f=k==="first_open"?C.instToday:C.sofar(k);return f==null&&!a?null:Math.max(f||0,s)}
// yesterday: hour by hour, up to the same time of day, and the whole day
function yst(C,k){const H=C.d.hourly;if(!H||H.day!==C.td||!H.y||!H.y[k])return null;const y=H.y[k],t=hmN(C);let s=0;for(let h=0;h<t[0];h++)s+=y[h]||0;
 return {y,same:Math.round(s+(y[t[0]]||0)*t[1]/60),full:Math.max(y.reduce((x,v)=>x+(v||0),0),C.yfull(k)||0)}}
// today against yesterday as running totals: yesterday dashed, today solid as far as Google Analytics has processed, dotted from there to now
function cumH(C,k,tN,cls){const Y=yst(C,k),a=hrsT(C,k);if(!Y||!a||tN==null)return "";const t=hmN(C),nowH=Math.max(.05,t[0]+t[1]/60),last=Math.min(C.d.hourly.last,t[0]-1),W=600,Hh=100,cy=[0],ct=[0];
 Y.y.forEach((v,i)=>cy.push(cy[i]+(v||0)));for(let i=0;i<=last;i++)ct.push(Math.min(tN,ct[i]+a[i]));
 const mx=Math.max(cy[24],tN)*1.08||1,X=h=>(h/24*W).toFixed(1),Yv=v=>(Hh-4-v/mx*(Hh-12)).toFixed(1),py=cy.map((v,h)=>X(h)+","+Yv(v)).join(" "),pt=ct.map((v,h)=>X(h)+","+Yv(v)).join(" ");
 let run=ct[ct.length-1],pd=X(last+1)+","+Yv(run);for(let h=last+1;h<t[0];h++){run=Math.min(tN,run+a[h]);pd+=" "+X(h+1)+","+Yv(run)}pd+=" "+X(nowH)+","+Yv(tN);
 const dotP=(v,c,w1,w2)=>'<path style="stroke:var(--card);stroke-width:'+w1+';stroke-linecap:round" vector-effect="non-scaling-stroke" d="M'+X(nowH)+" "+Yv(v)+'h0"/><path style="stroke:var('+c+");stroke-width:"+w2+';stroke-linecap:round" vector-effect="non-scaling-stroke" d="M'+X(nowH)+" "+Yv(v)+'h0"/>';
 return '<div class="cum '+(cls||"")+'" dir="ltr"><svg viewBox="0 0 '+W+" "+Hh+'" preserveAspectRatio="none" role="img" aria-label="היום עד '+asOf(C)+": "+n(tN)+". אתמול באותה שעה: "+n(Y.same)+". אתמול, יום שלם: "+n(Y.full)+'"><path class="ax" vector-effect="non-scaling-stroke" d="M0 '+(Hh-4)+"H"+W+'"/>'
  +'<polyline class="cy" vector-effect="non-scaling-stroke" points="'+py+'"/><polyline class="ct" vector-effect="non-scaling-stroke" points="'+pt+'"/><polyline class="cd" vector-effect="non-scaling-stroke" points="'+pd+'"/>'
  +dotP(Y.same,"--ink3",11,7)+dotP(tN,"--link",13,8.5)+'</svg><div class="mins-x"><span>0:00</span><span>6:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div>'
  +'<div class="lg5"><span><i></i>היום</span><span><i class="d"></i>השעות האחרונות, לפי הספירה החיה</span><span><i class="y"></i>אתמול</span></div>'}
// who was on in each of the last 30 minutes: the app under the site, the oldest minute on the left
function minsH(C,cls){const a=C.d.mins;if(!a||!a.length)return "";const mx=Math.max.apply(null,a.map(x=>(x[0]||0)+(x[1]||0)).concat([2])),u=100/mx,pk=Math.max.apply(null,a.map(x=>(x[0]||0)+(x[1]||0)));
 return '<div class="mins '+(cls||"")+'" role="img" aria-label="מחוברים בכל דקה ב-30 הדקות האחרונות. הכי הרבה בדקה אחת: '+n(pk)+'">'+a.slice().reverse().map(o=>"<span>"+(o[0]?'<i style="height:'+(o[0]*u).toFixed(0)+'%"></i>':"")+(o[1]?'<i class="w" style="height:'+(o[1]*u).toFixed(0)+'%"></i>':"")+(o[0]||o[1]?"":'<i class="z"></i>')+"</span>").join("")+'</div><div class="mins-x"><span>לפני 30 דקות</span><span>עכשיו</span></div>'}
function liveCard(C){const o=C.d.online,k=o?(o.app||0)+(o.web||0):null,rows=[["car_lookup","בדיקות רכב"],["web_visit","כניסות לאתר"],["first_open","התקנות חדשות"]];
 return '<a class="d-card live" href="'+href({v:"live",g:null,m:null})+'" data-v="live"><h3><i class="pulse"></i>מחוברים עכשיו</h3><span class="n" data-onl="k">'+(o?n(k):"—")+'</span><span class="s"><b data-onl="app">'+n(o?o.app||0:null)+'</b> באפליקציה, <b data-onl="web">'+n(o?o.web||0:null)+"</b> באתר</span>"+minsH(C)
  +(C.d.events?'<span class="lv-ev"><span class="sub-h">ב-30 הדקות האחרונות</span>'+rows.map(r=>'<span class="r"><span>'+r[1]+"</span><b>"+n(C.rt(r[0]))+"</b></span>").join("")+"</span>":"")
  +'<span class="f">מי שהיה פעיל ב-5 הדקות האחרונות. מתעדכן כל חצי דקה.</span></a>'}
// ---- the week: a change is coloured only when it is larger than one and a half times the usual week-to-week move (the median of the earlier weeks' moves)
function usual(a){const d=[];for(let i=1;i<a.length-1;i++)d.push(Math.abs(a[i]-a[i-1]));d.sort((x,y)=>x-y);const k=d.length;return k<3?null:k%2?d[(k-1)/2]:(d[k/2-1]+d[k/2])/2}
function wser(C,g){const s=QS[g];if(!s.ser||!C.ENDS||!C.SR||!C.SR[s.ser])return null;const a=[];C.ENDS.forEach(e=>{const x=C.wsum(s.ser,e),p=s.per?C.wsum(s.per,e):1;if(p)a.push(s.per?x/p*100:x)});return a.length>1?a:null}
function wchip(C,g){const a=wser(C,g);if(!a)return "";const c=a[a.length-1]-a[a.length-2],u=usual(a),p=a[a.length-2],big=u!=null?Math.abs(c)>1.5*u:p?Math.abs(c/p)>=.1:c!==0;
 return '<span class="chip '+(big?(c>0?"up":"dn"):"nt")+'">'+(QS[g].per?sgn1(c):sgn(c))+"</span>"+(big?"":'<span class="k-gn">בטווח הרגיל</span>')}
// a station's goal this week: how far it got (more is better on every station of the path) and the goal in its own unit
function qgoal(r){if(!r||!r.tt||r.tt==="אין יעד"||r.v==null||r.s==="nodata"||r.big==="-")return null;const t=String(r.tt).split(" · ")[0],gv=r.tg||parseFloat(t.replace(/[^0-9.]/g,""))||null,p=r.gp!=null?r.gp:gv?r.v/gv:null;
 if(p==null||!isFinite(p))return null;return {pc:Math.round(p*100),gv,road:r.road||null,txt:esc(t.replace(/^היעד /,"").replace(/ בשבוע$/,"").replace(/ ומעלה$/,""))}}
const gbar=(G,extra)=>'<span class="k-goal"><span class="bar'+(G.pc>=100?" good":"")+'"><i style="width:'+Math.max(0,Math.min(G.pc,100))+'%"></i></span><span class="k-gt">'+gof(G)+", "+G.txt+(extra||"")+"</span></span>";
// how a goal is named: the car checks' goal is the road to the gate (the line from the month's level to the go-on line of 31.3)
const gof=G=>G.pc+"% "+(G.road?"מהקו ל-"+G.road.dt:"מהיעד"),gln=G=>G&&G.road?"הקו ל-"+G.road.dt:"היעד של השבוע";
const needT=G=>G&&G.road&&G.road.need!=null?(G.road.need>0?"כדי להגיע ל-"+n(G.road.go)+" בשבוע עד "+G.road.dt+" צריך מעכשיו <bdi dir=\"ltr\">+"+n1(G.road.need)+"%</bdi> בכל שבוע":"הרמה של השבועות האחרונים כבר מעל "+n(G.road.go)+" בשבוע"):"";
const pbar=(p,good)=>'<span class="k-goal pb5"><span class="bar'+(good?" good":"")+'"><i style="width:'+Math.max(2,Math.min(p||0,100)).toFixed(0)+'%"></i></span></span>';
// five weeks as a small line, time left to right, the last week a dot
function kspark(a){if(!a||a.length<2)return "";const W=120,H=34,vs=a.map(o=>o.v),mn=Math.min.apply(null,vs),mx=Math.max.apply(null,vs),k=mx-mn||1;
 const P=a.map((o,i)=>[(i*W/(a.length-1)).toFixed(1),(H-4-(o.v-mn)/k*(H-10)).toFixed(1)]),p=P.map(q=>q.join(",")).join(" "),L=P[P.length-1];
 return '<svg viewBox="0 0 '+W+" "+H+'" preserveAspectRatio="none" aria-hidden="true"><polygon class="sa" points="0,'+H+" "+p+" "+W+","+H+'"/><polyline class="sl" vector-effect="non-scaling-stroke" points="'+p+'"/><path class="se1" vector-effect="non-scaling-stroke" d="M'+L[0]+" "+L[1]+'h0"/><path class="se2" vector-effect="non-scaling-stroke" d="M'+L[0]+" "+L[1]+'h0"/></svg>'}
// one station of the path as a card: its number, its change, its goal or its comparison, five weeks; a press opens it
function kcard(g,o){return '<a class="d-card d-kpi" href="'+href({v:"st",g,m:null})+'" data-st="'+g+'"><span class="k-l"><span class="k-ic">'+ICN[g]+"</span>"+esc(QS[g].name)+'</span><span class="k-row"><span class="k-v">'+o.big+"</span>"+(o.chip||"")+(o.unit?'<span class="k-u">'+esc(o.unit)+"</span>":"")+'</span><span class="k-g">'+(o.goal||"")+"</span>"+(o.spark?'<span class="k-sp">'+o.spark+"</span>":"")+"</a>"}
const ktag=t=>'<span class="k-gn"><span class="ptag">'+t+"</span></span>";
function kW(C,g){const s=QS[g],r=M(C,s.key);if(!r)return "";const a=w5(C,g),G=qgoal(r),wk=wkS(C);let goal;
 const cnt=g==="share"&&C.end&&r.v!=null?n(C.wsum("share",C.end))+" שיתופים השבוע. ":"";
 if(G)goal=gbar(G);
 else if(a&&a.length>2){const p=a.slice(0,-1).slice(-4);goal='<span class="k-goal"><span class="k-gt">'+cnt+"ממוצע "+(p.length===4?"4 השבועות הקודמים":"השבועות הקודמים")+": "+(s.per?f1:n)(p.reduce((x,o)=>x+o.v,0)/p.length)+"</span></span>"}
 else goal=cnt?'<span class="k-goal"><span class="k-gt">'+cnt+"</span></span>":"";
 return kcard(g,{big:r.big,chip:wchip(C,g),unit:r.v==null?r.unit||"":s.u||r.unit||"",goal:goal+(r.win&&wk&&r.win!==wk?ktag("שבוע "+esc(r.win)):""),spark:kspark(a)})}
function kT(C,g){const s=QS[g];if(!s.ser){const r=M(C,s.key);return kcard(g,{big:'<span class="mu5">'+(r?r.big:"—")+"</span>",goal:ktag("נמדד פעם בשבוע")})}
 const tN=tnow(C,s.ser),Y=yst(C,s.ser),yf=C.yfull(s.ser);if(tN==null)return kcard(g,{big:'<span class="mu5">—</span>',goal:'<span class="k-gn">עוד אין נתון להיום</span>'});
 return kcard(g,{big:n(tN),unit:g==="inst"&&C.instTodayMin?"לפחות":g==="share"?"שיתופים":"",chip:Y?'<span class="chip nt">'+sgn(tN-Y.same)+"</span>":"",goal:'<span class="k-gn">'+(Y?"אתמול באותה שעה: "+n(Y.same):yf!=null?"אתמול, יום שלם: "+n(yf):"")+"</span>"})}
function kM(C,g){const s=QS[g],r=M(C,s.key);if(!r)return "";const t=tmo(C,s.key),a=t?w4(C,g):null;
 return t?kcard(g,{big:t.big,unit:t.unit||s.u||"",goal:'<span class="k-gn">'+esc(t.lines[0]||"")+"</span>",spark:kspark(a)}):kcard(g,{big:'<span class="mu5">'+r.big+"</span>",goal:ktag("נמדד פעם בשבוע")})}
// the top card: the headline, why, the main number on an Israeli plate, and under them the period's chart
function plate(num,cap,al){return '<div class="d-plate-w"><div class="d-plate" role="img" aria-label="'+esc(al)+'"><span class="il">'+FLAG+'IL</span><span class="num">'+num+"</span></div>"+(cap?'<p class="d-plate-cap">'+cap+"</p>":"")+"</div>"}
const hero=(wk,t,w,pl,under)=>'<section class="d-card d-hero h5"><div><p class="d-wk">'+wk+"</p><h2>"+t+"</h2>"+(w||"")+"</div>"+(pl||"")+(under||"")+"</section>";
function wkbars(a,goal,fm,o){fm=fm||n;o=o||{};const mx=Math.max.apply(null,a.map(x=>x.v).concat(goal?[goal]:[],o.g2?[o.g2]:[]))*1.15||1,gut=goal||o.g2?' style="padding-left:'+(o.gut||84)+'px"':"";
 let h='<div class="wb'+(o.sm?" sm":"")+'" dir="ltr"'+gut+' role="img" aria-label="'+esc((o.al||"השבועות האחרונים")+": "+a.map(x=>dm(x.e)+" "+fm(x.v)).join(", ")+(goal?". "+(o.gl||"יעד")+" "+fm(goal):"")+(o.g2?". "+o.g2l+" "+fm(o.g2):""))+'">';
 a.forEach((x,i)=>{h+='<div class="wb-c'+(i===a.length-1?" cur":"")+'"><span class="wb-v">'+fm(x.v)+'</span><span class="wb-b" style="height:'+(x.v/mx*100).toFixed(1)+'%"></span><span class="wb-x">'+(i?"":"עד ")+dm(x.e)+"</span></div>"});
 if(goal)h+='<div class="wb-g" style="bottom:calc(24px + (100% - 24px) * '+(goal/mx).toFixed(3)+')"><span>'+(o.gl||"יעד")+" "+fm(goal)+"</span></div>";
 if(o.g2)h+='<div class="wb-g g2" style="bottom:calc(24px + (100% - 24px) * '+(o.g2/mx).toFixed(3)+')"><span>'+o.g2l+" "+fm(o.g2)+"</span></div>";
 return h+"</div>"}
function heroW(C){const L=lead(C),r=M(C,"checks"),a=w5(C,"check"),G=qgoal(r),c=a?a[a.length-1].v-a[a.length-2].v:null,gv=r&&(r.tg||(G&&G.gv))||null;
 return hero(wkS(C)?"השבוע: "+wkS(C):"השבוע",esc(L.t),L.w?'<p class="d-why">'+L.w+"</p>":"",r&&r.v!=null?plate(r.big,"<b>בדיקות רכב השבוע</b>"+(c!=null||G?"<br>"+[c!=null?sgb(c)+" משבוע שעבר":"",G?gof(G):""].filter(Boolean).join(", "):""),r.big+" בדיקות רכב השבוע"):"",
  a?'<div class="cum hw"><p class="k-gn">בדיקות רכב בחמשת השבועות האחרונים'+(gv?", מול "+gln(G):"")+(needT(G)?". "+needT(G):"")+".</p>"+wkbars(a,gv,null,{sm:1,gl:G&&G.road?"הקו":"יעד",al:"בדיקות רכב בשבועות האחרונים"})+"</div>":"")}
function heroT(C){const tN=tnow(C,"car_lookup"),Y=yst(C,"car_lookup"),tm=asOf(C),yf=C.yfull("car_lookup");let t,w="";
 if(tN==null)t="עדיין אין נתונים להיום.";
 else if(Y){const df=tN-Y.same,k=Math.abs(df);t=!df?"אותו מספר בדיקות כמו אתמול באותה שעה":(k===1?"בדיקה אחת ":n(k)+" בדיקות ")+(df<0?"פחות":"יותר")+" מאתמול באותה שעה";w="אתמול באותה שעה היו <b>"+n(Y.same)+"</b>, ובסוף היום <b>"+n(Y.full)+"</b>."}
 else{t=n(tN)+" בדיקות רכב היום, עד "+tm;w=yf!=null?"אתמול, יום שלם: <b>"+n(yf)+"</b>.":""}
 return hero("היום, יום "+DAYN[new Date(C.td+"T12:00:00Z").getUTCDay()]+" "+dm(C.td)+", עד "+tm,t,(w?'<p class="d-why">'+w+"</p>":"")+(tN!=null?'<p class="cmp"><small>היום עוד לא נגמר, ולכן אין כאן צבע ואין השוואה ליעד.</small></p>':""),
  tN!=null?plate(n(tN),"<b>בדיקות רכב היום</b><br>עד "+tm,n(tN)+" בדיקות רכב היום"):"",cumH(C,"car_lookup",tN))}
function heroM(C){const L=leadM(C),t=tmo(C,"checks"),a=w4(C,"check");
 return hero("28 ימים, "+mwin(C),esc(L.t),L.w?'<p class="d-why">'+L.w+"</p>":"",t?plate(t.big,"<b>בדיקות רכב ב-28 ימים</b>",t.big+" בדיקות רכב ב-28 ימים"):"",a?'<div class="cum hw"><p class="k-gn">בדיקות רכב בארבעת השבועות שבתוך החודש</p>'+wkbars(a,null,null,{sm:1,al:"בדיקות רכב בארבעת השבועות"})+"</div>":"")}
const pathH=(C,mode)=>'<div class="d-path-h"><h3>המסלול של משתמש</h3><span>'+(mode==="t"?"היום עד "+asOf(C)+", מול אתמול באותה שעה. לחיצה פותחת את התחנה.":mode==="m"?"28 ימים, "+mwin(C)+". לחיצה פותחת את התחנה.":"יעד שבועי יש רק לבדיקות, כי לפיהן מחליטים ב-31.3. צבע מופיע רק כשהשינוי חורג מהתנודה הרגילה.")+"</span></div>";
// what moved the checks this week: the five sources that changed most
function movedRows(C){const R=srcRows(C);if(!R)return "";const T=R.filter(x=>x.d).sort((p,q)=>Math.abs(q.d)-Math.abs(p.d)).slice(0,5);if(!T.length)return "";const mx=Math.abs(T[0].d)||1;
 return T.map(x=>'<div class="mv '+(x.d<0?"neg":"pos")+'"><span class="t">'+(SRCS[x.k]||esc(x.nm[0]))+'</span><span class="tr"><i style="width:'+Math.max(4,Math.abs(x.d)/mx*100).toFixed(0)+'%"></i></span><span class="n">'+sgn(x.d)+"</span></div>").join("")}
function movedCard(C){const m=movedRows(C);return m?'<div class="d-card d-lc"><h3 class="d-h">מה הזיז את הבדיקות השבוע <small>מול שבוע שעבר</small></h3>'+m+'<a class="more" href="'+href({v:"st",g:"check",m:null})+'" data-st="check">כל המקורות ‹</a></div>':""}
// a state row: a dot with a shape (not only a colour), one sentence, and a tag when it is off its goal
const SD={ok:["ok","✓"],warn:["warn","!"],bad:["bad","!"],nt:["nt",""]},TAGS={ok:["ok","תקין"],warn:["warn","חורג מעט מהרף"],bad:["bad","לא עומד ברף"]};
const sr=(st,b,sub,tag)=>'<div class="sr"><span class="sd '+SD[st][0]+'" aria-hidden="true">'+SD[st][1]+'</span><span class="x"><b>'+b+"</b>"+(sub?"<span>"+sub+"</span>":"")+"</span>"+(tag?'<span class="tag '+tag[0]+'">'+tag[1]+"</span>":"")+"</div>";
// the bots: a bot switched off on purpose, or one that skipped because there was nothing to do, is not a fault
function botsRow(C){const BL=C.BL;if(!BL)return "";const ok=BL.filter(o=>o.st[0]==="ok").length,off=BL.filter(o=>o.s==="off").length,skip=BL.filter(o=>o.s!=="off"&&o.c==="skipped").length,f=BL.filter(o=>o.st[0]==="bad"||o.st[0]==="warn");
 const parts=[f.length?f.slice(0,2).map(o=>esc(o.he)+": "+o.st[1]).join(", ")+(f.length>2?" ועוד "+n(f.length-2):""):"",off?(off===1?"אחד כובה בכוונה":n(off)+" כובו בכוונה"):"",skip?(skip===1?"אחד דילג כי לא היה צורך":n(skip)+" דילגו כי לא היה צורך"):""].filter(Boolean);
 return sr(f.some(o=>o.st[0]==="bad")?"bad":f.length?"warn":"ok",n(ok)+" מתוך "+n(BL.length)+" בוטים רצו כרגיל",parts.join(". "))}
function alertsRow(C){const a=M(C,"alerts24");if(!a||a.s==="nodata")return "";return a.v>0?sr("warn",a.v===1?"התראה אחת פתוחה":n(a.v)+" התראות פתוחות",(a.lines[0]||"")+". בטיפול של התפעול"):sr("ok","אין התראות פתוחות","ב-24 השעות האחרונות")}
function storeRow(C){const st=M(C,"store"),ra=M(C,"rating");if(!st)return "";const q=qsc(st.s);
 return sr(q,C.live?"האפליקציה באוויר"+(/^\d/.test(st.big)?", גרסה "+st.big:""):esc(C.GP.txt),ra&&ra.v!=null&&ra.lines[0]?"דירוג "+ra.big+", "+ra.lines[0].split(",")[0]:"")}
function svcCard(C,mode){const h=M(C,"health"),sl=M(C,"slow"),cr=M(C,"crashes");
 let x='<div class="d-card d-lc"><h3 class="d-h">השירות <a href="'+href({v:"st",g:"health",m:null})+'" data-st="health">לפרטים ‹</a></h3><div class="sub-h">למשתמשים'+(mode==="m"?' <span class="ptag">השבוע</span>':"")+"</div>";
 if(mode==="t"){const f=h&&h.today?num0(h.today.big):null,c=cr&&cr.today?num0(cr.today.big):null;
  x+=sr("nt",f==null?"עוד אין נתון להיום":!f?"אף בדיקה לא נכשלה היום":f===1?"בדיקה אחת לא הצליחה היום":n(f)+" בדיקות לא הצליחו היום",(f?"כולל מספר שלא נמצא במאגר. ":"")+(c!=null?"קריסות היום: "+n(c):""))}
 else if(h){const q=qsc(h.s);x+=sr(q,h.v!=null?h.big+" מהבדיקות קיבלו תשובה":"עוד אין מספיק בדיקות כדי לשפוט",[h.lines[0],h.tt?esc(h.tt):""].filter(Boolean).join(". "),q==="bad"||q==="warn"?TAGS[q]:null);
  [sl,cr].forEach(r=>{if(r&&(r.s==="bad"||r.s==="warn"))x+=sr(r.s,esc(ROWN[r.id]||r.name)+": "+r.big+(r.unit?" "+esc(r.unit):""),r.tt?esc(r.tt):"",TAGS[r.s])})}
 return x+storeRow(C)+'<div class="sub-h">מאחורי הקלעים</div>'+alertsRow(C)+botsRow(C)+"</div>"}
// the road to the 31.3 decision: three conditions, each with how far it is (the lines and the amount come with the data, not from this code)
function gateD(C){const L=C.LG,g=L&&L.gl&&L.gl.checks,r=M(C,"checks"),ra=C.d.rating&&C.d.rating.ok?C.d.rating:null;return {g,cur:r&&r.v!=null?r.v:null,ra,R:C.d.rev||null,days:L&&L.gate?between(C.td,L.gate):null,dt:L&&L.gate?dm(L.gate):"31.3"}}
function gateCard(C){const D=gateD(C),g=D.g,ra=D.ra,R=D.R,p=g&&D.cur!=null?D.cur/g.go*100:null;
 return '<div class="d-card d-lc"><h3 class="d-h">הדרך ל-'+D.dt+' <a href="'+href({v:"st",g:"money",m:null})+'" data-st="money">לפרטים ‹</a></h3><p class="k-gn g5">שלושת התנאים להמשך.'+(D.days>0?" עוד "+n(D.days)+" ימים.":"")+"</p>"
  +(g?sr(p>=100?"ok":"nt",n(g.go)+" בדיקות רכב בשבוע",(p!=null?"השבוע "+n(D.cur)+", "+n(p)+"% מהדרך":"עוד אין נתון לשבוע")+pbar(p,p>=100)):"")
  +(R&&R.ils>0?sr(R.y&&R.ils>=R.y?"ok":"nt","קו הכנסה פעיל אחד",esc(revSt(R))+(R.y?pbar(R.ils/R.y*100,R.ils>=R.y):"")):sr("bad","קו הכנסה פעיל אחד","עדיין אין",["bad","עוד לא התחיל"]))
  +(ra?sr(ra.avg>=4.5&&ra.n>=60?"ok":"nt","60 דירוגים בחנות, 4.5 ומעלה","יש "+n(ra.n)+" בדירוג "+n1(ra.avg)+(ra.n<60?", חסרים "+n(60-ra.n):"")+pbar(ra.n/60*100,ra.n>=60&&ra.avg>=4.5)):sr("nt","60 דירוגים בחנות, 4.5 ומעלה","עוד אין דירוגים בדוחות של Google Play"))+"</div>"}
// what waits for Dudu, live: now (asked in a thread, no date) and soon (dated). A «בוצע» press or an answer drops a line at once
function waitCard(C){const my=qmine(C),Cl=C.d.cal,sy=Cl&&Cl.sync?hm(Cl.sync):"",tk=href({v:"tasks",g:null,m:null});
 if(!my)return '<div class="d-card d-lc d-wt"><h3 class="d-h">מחכה לך</h3><p class="d-none">היומן עוד לא זמין.</p></div>';
 const now=my.filter(o=>!o.d),soon=my.filter(o=>o.d),row=(o,cls)=>'<a class="td" href="'+tk+'" data-v="tasks"><span class="dt '+cls+'">'+whenL(C,o)+'</span><span class="w">'+esc(o.what.length>72?o.what.slice(0,70)+"…":o.what)+(o.owner?"<small>בשרשור «"+esc(thr(o.owner))+"»</small>":"")+"</span></a>";
 return '<div class="d-card d-lc d-wt"><h3 class="d-h">מחכה לך'+(my.length?' <a href="'+tk+'" data-v="tasks">הכול, '+n(my.length)+" ‹</a>":"")+"</h3>"
  +'<div class="grp"><span>עכשיו'+(now.length?", "+n(now.length):"")+"</span></div>"+(now.length?now.slice(0,4).map(o=>row(o,"now")).join("")+(now.length>4?'<a class="more" href="'+tk+'" data-v="tasks">עוד '+n(now.length-4)+" ‹</a>":""):'<p class="d-none">שום דבר לא מחכה לך עכשיו.</p>')
  +(soon.length?'<div class="grp"><span>בקרוב</span></div>'+soon.slice(0,2).map(o=>row(o,"")).join(""):"")+(sy?'<p class="d-fresh">מסונכרן עם השרשורים. עודכן '+sy+"</p>":"")+"</div>"}
function wstrip(C){const my=qmine(C),k=my?my.filter(o=>!o.d).length:0;return k?'<a class="wstrip" href="'+href({v:"tasks",g:null,m:null})+'" data-v="tasks"><b>'+n(k)+"</b><span>"+(k===1?"דבר מחכה לך עכשיו":"דברים מחכים לך עכשיו")+"</span><i>לפתוח ‹</i></a>":""}
function renderHome(C){const mode=TD()?"t":MO()?"m":"";
 let h='<div class="d-home"><div class="h-top">'+(mode==="t"?heroT(C):mode==="m"?heroM(C):heroW(C))+liveCard(C)+"</div>"+wstrip(C)+pathH(C,mode);
 h+='<nav class="d-path" aria-label="המסלול של משתמש">'+ROUTE.map(g=>mode==="t"?kT(C,g):mode==="m"?kM(C,g):kW(C,g)).join("")+"</nav>";
 return h+'<section class="d-low l5">'+(mode?svcCard(C,mode)+gateCard(C):'<div class="d-stack">'+movedCard(C)+gateCard(C)+"</div>"+svcCard(C,""))+waitCard(C)+"</section></div>"}
// ---- a station's screen: where am I, the number with one sentence and its period, its weeks, what feeds it (each line opens its evidence in place), open questions, freshness
const crumb=t=>'<nav class="d-crumb" aria-label="איפה אני"><a href="?v=home" data-v="home">מצב העסק</a><span aria-hidden="true">‹</span><b>'+esc(t)+"</b></nav>";
const headS=(g,big,unit,mid,ins,sm)=>'<section class="d-card d-dhead"><div class="d-big"><span class="l"><span class="k-ic">'+ICN[g]+"</span>"+esc(QS[g].name)+'</span><span class="v">'+big+(unit?"<small>"+esc(unit)+"</small>":"")+"</span>"+(mid||"")+'</div><div class="d-ins">'+ins+(sm?"<small>"+sm+"</small>":"")+"</div></section>";
const card=(o,t,sm,body)=>'<div class="d-card d-lc '+o+'"><h3 class="d-h">'+t+(sm?" <small>"+sm+"</small>":"")+"</h3>"+body+"</div>";
// an opened line stays open when the minute's refresh redraws the screen (GOPEN, by screen and title)
let GKN={};
const gk=t=>{let k=(S.v+"|"+(S.g||"")+"|"+S.w+"|"+String(t).replace(/<[^>]+>/g,"")).slice(0,110);const c=GKN[k]=(GKN[k]||0)+1;if(c>1)k+="#"+c;return ' data-gk="'+esc(k)+'"'+(GOPEN.has(k)?" open":"")};
const det=(t,body)=>body?'<details class="d5"'+gk(t)+"><summary>"+t+'</summary><div class="d5b">'+body+"</div></details>":"";
const drh=(r,re)=>{const x=r&&(r.drill||[]).filter(Boolean).find(y=>re.test(y.h));return x?x.html:""};
const drAll=(r,skip)=>r?(r.drill||[]).filter(Boolean).filter(y=>!skip||!skip.test(y.h)).map(y=>det(y.h,y.html)).join(""):"";
const fresh=a=>'<div class="d-card d-lc of"><p class="fresh">'+a.filter(Boolean).map(x=>"<span>"+x+"</span>").join("")+"</p></div>";
const tb5=(heads,rows,foot)=>'<table class="tb"><tr>'+heads.map((h,i)=>"<th"+(i?' class="r"':"")+">"+h+"</th>").join("")+"</tr>"+rows.map(r=>"<tr>"+r.map((c,i)=>"<td"+(i?' class="r"':"")+">"+(i===1?"<b>"+c+"</b>":c)+"</td>").join("")+"</tr>").join("")+(foot?'<tr class="sum">'+foot.map((c,i)=>"<td"+(i?' class="r"':"")+"><b>"+c+"</b></td>").join("")+"</tr>":"")+"</table>";
const stw=s=>s==="ok"?"עומד ברף":s==="warn"?"חורג מעט מהרף":s==="bad"?"לא עומד ברף":"";
const ptg=(C,r)=>r&&r.win&&/\d+\.\d+ עד \d/.test(r.win)&&r.win!==wkS(C)?' <span class="ptag">'+esc(r.win)+"</span>":"";
// the evidence of a number, opened in place: what is counted, how, the source, when the data was pulled, who owns it
function evid(C,id,extra){const r=M(C,id);if(!r)return "";const m=r.m;
 return '<div class="ev"><span><b>מה סופרים:</b> '+esc(m.def)+"</span><span><b>איך:</b> "+esc(m.how)+"</span>"+(extra?"<span>"+extra+"</span>":"")+"<span><b>מקור:</b> "+esc(m.src)+" · <b>נמשך:</b> "+asOf(C)+" · <b>אחראי:</b> "+esc(thr(m.owner))+"</span></div>"}
function irow(nm,sub,vl,vsub,extra,more){const row='<span class="nm">'+nm+(sub?"<small>"+sub+"</small>":"")+'</span><span class="vl">'+vl+(vsub?"<small>"+vsub+"</small>":"")+"</span>";
 return more?'<details class="irow ird"'+gk("i:"+nm)+"><summary>"+row+(extra||"")+'<span class="ir-m">מה סופרים, ואיך</span></summary>'+more+"</details>":'<div class="irow">'+row+(extra||"")+"</div>"}
// a metric as an input line of its station; o: {nm, sub, big, vsub, extra, ev, nodrill}
function mrow(C,id,o){const r=M(C,id);if(!r)return "";o=o||{};
 const sub=o.sub!=null?o.sub:[r.tt&&r.tt!=="אין יעד"?esc(r.tt):"",r.lines[0]||""].filter(Boolean).join(" · ");
 return irow(esc(o.nm||ROWN[id]||r.name),sub+ptg(C,r),o.big||r.big,o.vsub!=null?o.vsub:stw(r.s),o.extra||"",evid(C,id,o.ev)+(o.nodrill?"":drAll(r)))}
const chgW=a=>a&&a.length>1?a[a.length-1].v-a[a.length-2].v:null;
// from a site visit to an app install (live-76, Dudu 2.12): installs through the site's store buttons per 100 visits, this week and last week
function siteConv(C){const W=C.W,AS=W&&W.appSrc,ge=C.ge,v0=C.ev?ge(C.E0,"web_visit"):null,v1=C.ev?ge(C.E1,"web_visit"):null;if(!AS||AS[0].site==null||!v0)return "";
 const s0=AS[0].site,s1=AS[1]?AS[1].site:null,pc=(a,b)=>a==null||!b?"-":(a/b*100).toFixed(a/b<.1?1:0)+"%",cl=C.ev?ge(C.E0,"web_install_click"):null;
 return card("o7","מהאתר לאפליקציה","7 ימים",'<div class="st4"><div><b>'+pc(s0,v0)+"</b><span>מהכניסות לאתר הסתיימו בהתקנה</span></div><div><b>"+n(s0)+"</b><span>התקינו דרך כפתור באתר, מתוך "+n(v0)+" כניסות</span></div>"
  +(s1!=null&&v1?"<div><b>"+pc(s1,v1)+"</b><span>בשבוע הקודם ("+n(s1)+" מתוך "+n(v1)+")</span></div>":"")+"</div>"
  +'<p class="k-gn">נספר מי שלחץ באתר על כפתור שמוביל ל-Google Play ופתח את האפליקציה בפעם הראשונה. מי שנכנס לאתר ואחר כך חיפש את האפליקציה בחנות בעצמו לא נכלל, ולכן זה הרף התחתון. באייפון אין אפליקציה, אז חלק מהכניסות לא יכולות להסתיים בהתקנה.'+(cl!=null?" לחיצות שנספרו על כפתורי ההתקנה: "+n(cl)+" (חלק מהכפתורים באתר עוד לא סופרים לחיצה).":"")+"</p>")}
function stVisit(C){const r=M(C,"visits"),a=w5(C,"visit"),g=M(C,"google"),im=M(C,"impressions"),pg=M(C,"pages"),cp=M(C,"campChecks"),c=chgW(a);
 const ctr=im&&im.lines.find(l=>/שיעור הלחיצה/.test(l)),LR=(cp&&cp.rows||[]).slice().sort((x,y)=>y.vi-x.vi||y.ck-x.ck),top=LR.slice(0,6),rest=LR.slice(6),sum=(A,k)=>A.reduce((x,o)=>x+o[k],0);
 let h=headS("visit",r.big,"כניסות",'<span class="cmp">'+wchip(C,"visit")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם."+(cp&&cp.v?" מהקישורים שלנו נכנסו <b>"+n(sum(LR,"vi"))+"</b>.":""):"השבוע."),"השבוע: "+wkS(C)+". בלי יעד: הכניסות מושוות לשבועות הקודמים שלהן.");
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים","",wkbars(a,null,null,{al:"כניסות לאתר בשבועות האחרונים"})):"");
 if(g&&g.s!=="nodata")h+=card("o4","חיפוש בגוגל"+ptg(C,g),"",'<div class="st4"><div><b>'+g.big+"</b><span>כניסות"+(g.gl?", "+esc(g.gl):"")+"</span></div>"+(im?"<div><b>"+im.big+"</b><span>הופעות בתוצאות</span></div>":"")+(ctr?"<div><b>"+ctr.split(": ").pop()+"</b><span>לחצו, מתוך מי שראה</span></div>":"")+(pg?"<div><b>"+pg.big+"</b><span>דפים בגוגל"+(pg.unit?", "+esc(pg.unit):"")+"</span></div>":"")+'</div><p class="k-gn">גוגל מוסר את נתוני החיפוש באיחור של 3 ימים, ולכן השבוע כאן מוקדם יותר.</p>'+drAll(g)+drAll(im)+drAll(pg));
 h+=card("o6","איך סופרים כניסה","",evid(C,"visits",r.lines[0]?"<b>לצד זה:</b> "+r.lines[0]+". Cloudflare סופר כל פתיחה של כל דף, גם חוזרות וגם בוטים, ולכן הוא מוצג רק כאן.":""))+siteConv(C)+"</div>";
 h+='<div class="d-col">'+card("o2","מאיפה הגיעו","7 ימים",drh(r,/מאיפה הגיעו/)+drAll(r,/מאיפה הגיעו/));
 if(cp&&cp.s!=="nodata")h+=card("o3","הקישורים שלנו","פוסטים, קבוצות, ביו ומגזין",LR.length?tb5(["קישור","נכנסו","בדקו רכב","התקינו"],top.map(o=>[o.nm,n(o.vi),n(o.ck),n(o.ins)]).concat(rest.length?[["עוד "+n(rest.length)+" קישורים",n(sum(rest,"vi")),n(sum(rest,"ck")),n(sum(rest,"ins"))]]:[]),["סך הכול",n(sum(LR,"vi")),n(sum(LR,"ck")),n(sum(LR,"ins"))])+'<p class="k-gn">התקינו: פתיחה ראשונה של האפליקציה אחרי הורדה דרך הקישור.</p>'+det("כל הקישורים, ומהאתר לעמודים שלנו ברשתות",drh(cp,/לפי קישור/)+drh(cp,/לעמודים שלנו/)):'<p class="d-none">עוד אין השבוע כניסות מקישור עם נושא.</p>');
 return h+oqOrganic(C)+fresh(["גוגל אנליטיקס, 7 ימים עד אתמול","נמשך "+asOf(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
function oqOrganic(C){const r=M(C,"organic");if(!r||r.s==="nodata")return "";
 return '<div class="oq o5"><span class="q">שאלה פתוחה · אחראים: שיווק ואסטרטגיה</span><h4>צמיחה בלי דחיפה: אנשים מגיעים גם בלי הפוסטים שלנו?</h4><p><b>'+r.big+"</b> מבדיקות האתר הגיעו לא מקישורים שלנו"+(r.lines[0]?": "+r.lines[0]:"")+".</p><p>הכלל: מעל 25%, ועלייה של 20% בשבוע."+(r.dl?" השבוע: "+r.dl+".":"")+"</p><p>ההכרעה ב-22.11 הייתה «עוד לא», ולכן החודש מוקדש להפצה. <b>ההכרעה הבאה: 22.12</b>, לפי אותו כלל.</p>"+drAll(r)+"</div>"}
function stCheck(C){const r=M(C,"checks"),a=w5(C,"check"),G=qgoal(r),A=M(C,"checksApp"),S=M(C,"siteChecks"),c=chgW(a),gv=r.tg||(G&&G.gv)||null,m=movedRows(C),av=A&&A.v,sv=S&&S.v,pa=av>=0&&sv>=0&&av+sv?av/(av+sv)*100:null;
 const why=LGR.checks&&C.LG&&C.LG.last&&lgItem(C,LGR.checks)?lgWhy(C,lgItem(C,LGR.checks)):"";
 let h=headS("check",r.big,"בדיקות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"check")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם"+(G?", "+gof(G):"")+". ":"")+(c?cause(C,c<0):""),"השבוע: "+wkS(C)+"."+(G?" "+gln(G)+" עומד השבוע על "+G.txt+"."+(needT(G)?" "+needT(G)+"; 5% עד 7% בשבוע נחשב קצב טוב לחברה צעירה, ו-10% יוצא דופן.":""):""));
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים",gv?"מול "+gln(G):"",wkbars(a,gv,null,{gl:G&&G.road?"הקו":"יעד",al:"בדיקות רכב בשבועות האחרונים"})):"")+(m?card("o3","מה הזיז את המספר","מול שבוע שעבר",m):"");
 h+=card("o6","עוד על הבדיקות","נפתח בלחיצה",drAll(r,/לפי מקור/)+det("המשפך השבועי",funnel(C))+det("כל הפעולות באפליקציה ובאתר",usageTable(C))+det(G&&G.road?"איך נקבע הקו ל-"+G.road.dt:"למה זה היעד",why)+det("איפה יש יעד, ולמה",goalsMethod(C).replace('<section class="card" id="goals">','<div id="goals">').replace(/<\/section>$/,"</div>"))+det("מה סופרים, ואיך",evid(C,"checks")))+"</div>";
 h+='<div class="d-col">'+(pa!=null?card("o2","איפה בדקו","",'<div class="split" role="img" aria-label="'+n(av)+" באפליקציה, "+n(sv)+' באתר"><i style="width:'+pa.toFixed(1)+'%;background:var(--link)"></i><i style="width:'+(100-pa).toFixed(1)+'%;background:var(--bm)"></i></div>'+irow("באפליקציה",A.lines.join(" · "),A.big,A.dl||"")+irow("באתר",S.lines[0]||"",S.big,S.dl||"")):"");
 h+=S?card("o4","מאיפה הגיעו הבדיקות באתר","",drh(S,/לפי מקור/)+'<p class="k-gn">באפליקציה אין מקור לכל פתיחה, ולכן היא לא מתחלקת כאן.</p>'):"";
 return h+fresh(["גוגל אנליטיקס, 7 ימים עד אתמול","נמשך "+asOf(C),"אחראי: "+thr("מדידה")])+"</div></section>"}
function stInst(C){const r=M(C,"installs"),a=w5(C,"inst"),G=qgoal(r),c=chgW(a),gv=r.tg||(G&&G.gv)||null,IN=M(C,"installedNow"),A28=M(C,"active28");
 let h=headS("inst",r.big,"התקנות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"inst")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם"+(G?", "+gof(G):"")+".":"השבוע."),"השבוע: "+wkS(C)+". התקנה היא פתיחה ראשונה של האפליקציה בישראל."+(G?"":" בלי יעד שבועי: ההתקנות אינן תנאי ב-31.3, ושבוע של כמה עשרות התקנות זז גם בלי סיבה."));
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים",gv?"מול היעד של השבוע":"",wkbars(a,gv,null,{al:"התקנות חדשות בשבועות האחרונים"})):"")+card("o3","מאיפה הגיעו ההתקנות","",drh(r,/מאיפה הגיעו/)+drAll(r,/מאיפה הגיעו/)+det("מה סופרים, ואיך",evid(C,"installs")))+"</div>";
 h+='<div class="d-col">'+card("o2","כמה משתמשים יש","",(IN?mrow(C,"installedNow",{sub:"הערכה, כולל הטלפונים שלך ושל הבודקים",vsub:esc(IN.unit||""),ev:IN.lines[0]?"<b>החשבון:</b> "+IN.lines[0]:""}):"")+(A28?mrow(C,"active28",{nm:"משתמשים פעילים ב-28 ימים",sub:"",vsub:"מכשירים",ev:A28.lines[0]||""}):""));
 return h+fresh(["גוגל אנליטיקס ו-Google Play","נמשך "+asOf(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
// "does a saved car bring people back": one question, the three windows side by side, and the two rules that are in force, each by its own name (strategy, 1.12)
function oqReturn(C){const R=C.W&&C.W.retWin,r7=M(C,"return7");if(!R)return "";
 const row=d=>{const o=R[d],nm=d===7?"7 ימים":d+" יום";if(!o||!o.s||!o.s.n||!o.ns||!o.ns.n)return "<tr><td>"+nm+'</td><td class="r" colspan="3">עוד אין התקנות שעבר עליהן החלון</td></tr>';const x=o.ns.back>0?(o.s.back/o.s.n)/(o.ns.back/o.ns.n):null;
  return "<tr><td>"+nm+'</td><td class="r">'+n(o.s.back)+" מתוך "+n(o.s.n)+'</td><td class="r">'+n(o.ns.back)+" מתוך "+n(o.ns.n)+'</td><td class="r"><b>'+(x!=null?"פי "+n1(x):"-")+"</b>"+(o.s.n<40?' <span class="early">מדגם קטן</span>':"")+"</td></tr>"};
 return '<div class="oq o2"><span class="q">שאלה פתוחה · אחראי: '+thr("אסטרטגיה")+'</span><h4>רכב שמור מחזיר אנשים?</h4><table class="tb"><tr><th>חלון</th><th class="r">שמרו, וחזרו</th><th class="r">לא שמרו, וחזרו</th><th class="r">יחס</th></tr>'+[7,30,60].map(row).join("")+'</table><p class="k-gn">מי ששמר רכב ביום ההתקנה מול מכשיר חדש שבדק ולא שמר, בכל שבועות ההתקנה מ-21.10 שהחלון כבר עבר עליהם.</p>'
  +"<p><b>קו תיק הרכב (בתוקף):</b> מי ששמר חוזר בתוך 7 ימים לפחות פי 1.5. חלון של 30 יום הוא רק הצעה, והיא תוכרע בכרטיס האסטרטגיה ב-6.12.</p><p><b>כלל האייפון:</b> פי 3 בתוך 7 ימים, וגם שליש מהבדיקות מאייפון. נבדק שוב ב-6.12.</p>"+drAll(r7)+"</div>"}
function stRet(C){const r=M(C,"d1"),G=qgoal(r),s1=M(C,"save1"),sv=M(C,"saves"),sd=M(C,"saveDoor"),al=M(C,"alerts"),cur=r.lines.find(l=>/^הנוכחי: /.test(l));
 let h=headS("ret",r.big,"מהמשתמשים החדשים",G?gbar(G):"","מתוך מי שהתקין בשבוע "+(r.watch?"שנמדד":"שנשפט")+", <b>"+r.big+"</b> חזרו למחרת."+(G?" היעד "+G.txt+".":r.err90?" טווח הטעות"+(r.pooled?", על 4 שבועות יחד":"")+": "+r.err90[0]+" עד "+r.err90[1]+".":""),(r.win?'<span class="ptag">'+(r.watch?"השבוע שנמדד: ":"השבוע שנשפט: ")+esc(r.win)+"</span> ":"")+"חזרה למחרת נמדדת שבוע אחרי, כשהנתון שלם."+(r.watch?" בלי יעד שבועי: מכמה עשרות התקנות טווח הטעות רחב, והמספר זז רק כשהאפליקציה משתנה, ולכן הוא נשפט בכל גרסה חדשה. לשם השוואה, באפליקציות אנדרואיד חוזרים למחרת 20% עד 25%.":"")+(cur?" השבוע הנוכחי, עוד לא שלם: "+cur.replace(/^הנוכחי: /,"")+".":""));
 let rows=(s1?mrow(C,"save1",{sub:s1.tt?esc(s1.tt):""}):"")+(sv?mrow(C,"saves",{sub:[sv.lines[0],sv.gl?esc(sv.gl):""].filter(Boolean).join(" · "),ev:sd&&sd.lines.length?"<b>לפי כפתור:</b> "+sd.lines.join(". "):""}):"");
 if(al&&al.sent!=null)rows+=irow("התראות על רכב שמור",al.sent?n(al.sent)+" נשלחו ב-4 שבועות: "+al.kinds.map(k=>esc(k[0])+" "+n(k[1])).join(", "):"עוד לא נשלחו התראות",al.sent?n(al.opened)+" נפתחו":"-",al.sent?"מתוך "+n(al.sent):"",al.sent&&al.sent<30?'<span class="tg"><span class="early">מעט מדי כדי לשפוט: בלי אחוז ובלי צבע עד 30 התראות</span></span>':"",evid(C,"alerts"));
 h+='<section class="d-dr"><div class="d-col">'+card("o1","מה מזיז את החזרה","",rows)+"</div><div class=\"d-col\">"+oqReturn(C);
 return h+fresh(["גוגל אנליטיקס, עד אתמול","חזרה לפי קבוצות התקנה, מחושב פעם ביום","אחראי: "+thr("מוצר")])+"</div></section>"}
function stShare(C){const r=M(C,"shares"),a=w5(C,"share"),G=qgoal(r),c=chgW(a),so=M(C,"shareOpen"),dep=/תלוי בשינוי במוצר/.test(r.tt||"");
 let h=headS("share",r.big,r.v==null?r.unit||"":"ל-100 בדיקות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"share")+"</span>",r.lines.filter(l=>/^(השבוע:|נכנסו מקישור|גוגל אנליטיקס לא ענה)/.test(l)).concat(r.v==null&&r.s==="early"?["עוד מעט מדי בדיקות כדי לחשב כמה שיתופים יש לכל 100"]:[]).join(". ")+".","השבוע: "+wkS(C)+"."+(G?(dep?" היעד תלוי בשינוי במוצר.":""):" בלי יעד: בשבוע יש שיתופים בודדים, והמספר לא צפוי לזוז בלי שינוי בדרך לשתף."));
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים","שיתופים לכל 100 בדיקות",wkbars(a,G&&G.gv,f1,{al:"שיתופים לכל 100 בדיקות בשבועות האחרונים"})):"")+card("o3","קישורים ששותפו והביאו אנשים","",drh(r,/קישורים ששותפו/)+det("מה סופרים, ואיך",evid(C,"shares")))+"</div>";
 h+='<div class="d-col">'+(so&&so.s!=="nodata"?'<div class="oq o2"><span class="q">שאלה פתוחה · אחראי: '+thr("מוצר")+"</span><h4>איפה נשבר השיתוף?</h4><p><b>"+so.big+"</b> "+esc(so.unit||"")+". "+(so.lines[0]||"")+".</p>"+(so.read?"<p>"+so.read+"</p>":"")+drh(so,/שלבי/)+det("מה סופרים, ואיך",evid(C,"shareOpen"))+"</div>":"");
 return h+fresh(["גוגל אנליטיקס, 7 ימים עד אתמול","נמשך "+asOf(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
// why checks failed this week: real failures apart from a number that is in no register (not a failure) and a phone without a network
function failsCard(C){const fk=C.W&&C.W.fails?C.W.fails[0]:null;if(!fk)return "";const T=["source_down","offline","net_err","js_err"].filter(k=>fk[k]),O=Object.keys(fk).filter(k=>T.indexOf(k)<0&&fk[k]&&k!=="not_found"&&k!=="devoff");
 return card("o3","למה נכשלו בדיקות השבוע","",T.map(k=>irow(esc(KIND[k]||k),"נחשב כשל",n(fk[k]))).join("")+(fk.not_found?irow("מספר שלא נמצא במאגר","טעות הקלדה, רכב חדש שעוד לא נכנס, או רכב שלא מתפרסם. לא נחשב כשל.",n(fk.not_found)):"")+(fk.devoff?irow("הטלפון היה בלי רשת","לא נחשב כשל, ולא נספר ביעד",n(fk.devoff)):"")+O.map(k=>irow(esc(KIND[k]||k),"",n(fk[k]))).join("")||'<p class="d-none">אף בדיקה לא נכשלה השבוע.</p>')}
function stHealth(C){const hl=M(C,"health"),q=qsc(hl.s),ra=M(C,"rating"),st=M(C,"store"),au=M(C,"auto"),bo=M(C,"bots"),a24=M(C,"alerts24"),LH=C.LG&&C.LG.items?C.LG.items.filter(i=>i.t==="health"&&i.v!=null&&!HREG[i.k]):[];
 const left=ra&&ra.lines.find(l=>/חסרים עוד/.test(l)),lm=left&&/חסרים עוד\D*([\d,]+)/.exec(left.replace(/<[^>]+>/g,"")),last=ra&&ra.lines.find(l=>/^נתון אחרון/.test(l));
 let h=headS("health",hl.big,hl.unit||"",TAGS[q]?'<span class="tag '+q+' t0">'+TAGS[q][1]+"</span>":"",[hl.lines[0],hl.gl?esc(hl.gl):""].filter(Boolean).join(". ")+".","השבוע: "+wkS(C)+". מספר שלא נמצא במאגר לא נחשב כשל.");
 h+='<section class="d-dr"><div class="d-col">'+card("o1","השירות למשתמשים","",mrow(C,"health",{nm:"בדיקות שקיבלו תשובה",sub:hl.tt?esc(hl.tt):""})+mrow(C,"slow",{nm:"בדיקות איטיות",sub:"יותר מ-5 שניות"+(M(C,"slow")&&M(C,"slow").tt?" · "+esc(M(C,"slow").tt):"")})+mrow(C,"crashes",{nm:"קריסות של האפליקציה"})
   +(st?mrow(C,"store",{nm:"האפליקציה בחנות",sub:st.lines.join(" · "),vsub:esc(st.w||st.unit||"")}):"")+(ra?mrow(C,"rating",{nm:"דירוג בחנות",sub:[ra.lines[0],"התנאי ל-31.3: 4.5 ומעלה מ-60 דירוגים"].filter(Boolean).join(" · "),vsub:lm?"חסרים "+lm[1]:ra.s==="ok"?"עומד בתנאי":ra.s==="warn"||ra.s==="bad"?"לא עומד בתנאי":"",extra:last?'<span class="tg"><span class="ptag">'+last+"</span></span>":""}):"")
   +(LH.length?det("עוד מדדי בריאות",'<div class="qsubs"><div class="sb">'+LH.map(i=>lgRow(C,i)).join("")+"</div></div>"):""))+"</div>";
 h+='<div class="d-col">'+card("o2","מאחורי הקלעים","רק מה שחורג",alertsRow(C)+botsRow(C)+(au&&au.s!=="nodata"?sr("nt","אוטופיילוט: "+au.big+" "+esc(au.unit||""),au.lines[1]||""):"")+drAll(a24)+drAll(bo)+drAll(au))+failsCard(C);
 return h+fresh(["גוגל אנליטיקס, 7 ימים עד אתמול","לוח הבוטים: כל חצי שעה","אחראים: "+thr("נתונים")+", "+thr("תפעול")])+"</div></section>"}
// the road to 31.3: the three conditions with their evidence, the weeks against the two lines, the open experiment, and what else is counted on the way to income
function stMoney(C){const D=gateD(C),g=D.g,ra=D.ra,R=D.R,p=g&&D.cur!=null?D.cur/g.go*100:null,a=w5(C,"check"),fd=C.fdOn?M(C,"inspectDoor"):null,fc=C.LG&&C.LG.fc&&C.LG.fc.checks,ld=M(C,"leads"),sb=M(C,"subs");
 const cond=(st,t,sub,val,vsub,pb,tag)=>'<div class="irow"><span class="nm cn"><span class="sd '+SD[st][0]+'" aria-hidden="true">'+SD[st][1]+"</span><span>"+t+"<small>"+sub+'</small></span></span><span class="vl">'+val+(vsub?"<small>"+vsub+"</small>":"")+"</span>"+(pb?'<span class="tg">'+pb+"</span>":"")+(tag?'<span class="tg k-gn">'+tag+"</span>":"")+"</div>";
 let h=headS("money",D.days!=null?n(Math.max(0,D.days)):"—","ימים עד ההכרעה","","ב-"+D.dt+" מחליטים אם ממשיכים או משנים כיוון, לפי שלושה תנאים.","התנאים נקבעו ב-19.11 וב-20.11. המסך הזה לא משתנה לפי היום, השבוע או החודש.");
 h+='<section class="d-dr"><div class="d-col">'+card("o1","שלושת התנאים","",
   (g?cond(p>=100?"ok":"nt",n(g.go)+" בדיקות רכב בשבוע","ממשיכים מ-"+n(g.go)+". מתחת ל-"+n(g.turn)+" משנים כיוון, ובאמצע בוחנים מחדש",D.cur!=null?n(D.cur):"-",p!=null?"השבוע, "+n(p)+"% מהדרך":"",pbar(p,p>=100)):"")
   +cond(R&&R.ils>0?(R.y&&R.ils>=R.y?"ok":"nt"):"bad","קו הכנסה פעיל אחד",(R&&R.y?"כ-"+n(R.y)+" ₪ בחודש":"הסכום החודשי שקבעת")+", מתשלומי סוחרים או מעמלות שותפים. פרסום לא נספר",R&&R.ils>0?n(R.ils)+" ₪":"0 ₪",R&&R.ils>0?"בחודש":"עוד לא התחיל",R&&R.ils>0&&R.y?pbar(R.ils/R.y*100,R.ils>=R.y):"",[R&&R.keys!=null?"קודי עסק שנשלחו: "+n(R.keys):"",R&&R.active!=null?"סוחרים פעילים השבוע: "+n(R.active):"","משלמים: "+n(R?R.paying:0)].filter(Boolean).join(", ")+(R&&R.note?"<br>"+esc(R.note):""))
   +cond(ra&&ra.avg>=4.5&&ra.n>=60?"ok":"nt","דירוג 4.5 ומעלה, מ-60 דירוגים",ra?(ra.avg>=4.5?"הדירוג עומד בתנאי":"הדירוג מתחת ל-4.5")+(ra.n<60?". חסרים "+n(60-ra.n)+" דירוגים":""):"עוד אין דירוגים בדוחות של Google Play",ra?n1(ra.avg):"-",ra?n(ra.n)+" דירוגים":"",ra?pbar(ra.n/60*100,ra.n>=60&&ra.avg>=4.5):""));
 if(a&&g)h+=card("o3","בדיקות רכב בשבוע, מול שני הקווים","",wkbars(a,g.go,null,{gl:"ממשיכים",g2:g.turn,g2l:"משנים כיוון",gut:132,al:"בדיקות רכב בשבועות האחרונים"})+(needT({road:(M(C,"checks")||{}).road})?'<p class="k-gn">'+needT({road:(M(C,"checks")||{}).road})+"; 5% עד 7% בשבוע נחשב קצב טוב לחברה צעירה, ו-10% יוצא דופן.</p>":"")+(fc?'<p class="k-gn">אם הקצב של 4 השבועות האחרונים יימשך (<bdi dir="ltr">'+(fc.pace>0?"+":fc.pace<0?"−":"")+n1(Math.abs(fc.pace))+"%</bdi> בשבוע), ב-"+D.dt+" יהיו כ-"+n(fc.x)+" בדיקות בשבוע: "+(fc.x>=g.go?"מעל הקו של «ממשיכים»":fc.x<g.turn?"מתחת לקו של «משנים כיוון»":"בין שני הקווים")+". זו הארכה של הקצב הנוכחי, לא תחזית.</p>":'<p class="k-gn">התחזית ל-'+D.dt+" תופיע אחרי 4 שבועות שלמים.</p>"));
 h+='</div><div class="d-col">'+(fd&&fd.s!=="nodata"?'<div class="oq o2"><span class="q">ניסוי פתוח · אחראי: '+esc(thr(fd.m.owner))+"</span><h4>"+esc(fd.name)+"</h4><p><b>"+fd.big+" "+esc(fd.unit||"")+"</b>. "+fd.lines.join(". ")+".</p>"+(fd.read?"<p>"+fd.read+"</p>":"")+drAll(fd)+"</div>":"");
 h+=card("o4","מה עוד נספר בדרך להכנסה","",(ld?mrow(C,"leads",{sub:[ld.lines[0],esc(ld.win||"")].filter(Boolean).join(" · "),vsub:""}):"")+(sb?mrow(C,"subs",{sub:[sb.gl?esc(sb.gl):"",esc(sb.win||"")].filter(Boolean).join(" · "),vsub:""}):""));
 return h+fresh(["התנאים: החלטות 19.11 ו-20.11","אחראי: "+thr("אסטרטגיה")])+"</div></section>"}
// a station today: only what is really counted today, against yesterday at the same hour
function stToday(C,g){const s=QS[g],tm=asOf(C),o=C.d.online,wk='<a class="more" href="'+href({w:"week"})+'" data-w="week">לראות את השבוע עד אתמול ‹</a>';
 if(g==="health"){const hl=M(C,"health"),cr=M(C,"crashes"),f=hl&&hl.today?num0(hl.today.big):null,c=cr&&cr.today?num0(cr.today.big):null;
  return headS(g,f!=null?n(f):"—",f===1?"בדיקה לא הצליחה היום":"בדיקות לא הצליחו היום","","מכל הסיבות, גם מספר שלא נמצא במאגר."+(c!=null?" קריסות היום: <b>"+n(c)+"</b>.":""),"היום, עד "+tm+". היום עוד לא נגמר, ולכן אין צבע ואין השוואה ליעד: השירות נשפט לפי שבוע שלם.")
   +'<section class="d-dr"><div class="d-col">'+card("o1","עכשיו","",irow("ב-30 הדקות האחרונות","בדיקות שלא הצליחו",n(C.rt("lookup_failed")))+irow("קריסות ב-30 הדקות האחרונות","",n(C.rt("app_exception")))+storeRow(C))+'</div><div class="d-col">'+card("o2","מאחורי הקלעים","רק מה שחורג",alertsRow(C)+botsRow(C))+card("o3","מה עוד לא ידוע על היום","",'<p class="d-none">הסיבה של כל כשל ואחוז הבדיקות שקיבלו תשובה מחושבים על שבוע שלם.</p>'+wk)+"</div></section>"}
 if(!s.ser)return headS(g,"—","","","את «"+esc(s.name)+"» סופרים רק לשבוע שלם.","היום, עד "+tm)+'<section class="d-dr"><div class="d-col">'+card("o1","למה אין כאן מספר להיום","",'<p class="d-none">חזרה למחרת נמדדת על קבוצת התקנות שלמה, ונשפטת שבוע אחרי שהיא נסגרת.</p>'+wk)+"</div></section>";
 const tN=tnow(C,s.ser),Y=yst(C,s.ser),yf=C.yfull(s.ser),ch=cumH(C,s.ser,tN,"big-cum"),un=g==="visit"?"כניסות":g==="check"?"בדיקות":g==="inst"?"התקנות":"שיתופים",R30={visit:["web_visit","כניסות לאתר"],check:["car_lookup","בדיקות רכב"],inst:["first_open","התקנות חדשות"],share:["share","שיתופים"]}[g];
 let h=headS(g,tN!=null?(g==="inst"&&C.instTodayMin?"לפחות ":"")+n(tN):"—",un,Y&&tN!=null?'<span class="cmp"><span class="chip nt">'+sgn(tN-Y.same)+"</span></span>":"",Y?"מול אתמול באותה שעה: <b>"+n(Y.same)+"</b>. אתמול, יום שלם: <b>"+n(Y.full)+"</b>.":yf!=null?"אתמול, יום שלם: <b>"+n(yf)+"</b>.":"עוד אין נתון להיום.","היום, עד "+tm+". היום עוד לא נגמר, ולכן אין צבע ואין השוואה ליעד.");
 h+='<section class="d-dr"><div class="d-col">'+(ch?card("o1","היום מול אתמול, שעה אחר שעה","סך מצטבר",ch):"")+"</div>";
 h+='<div class="d-col">'+card("o2","עכשיו","",irow("ב-30 הדקות האחרונות","",n(C.rt(R30[0])),R30[1])+(o?irow("מחוברים עכשיו",n(o.app||0)+" באפליקציה, "+n(o.web||0)+" באתר",n((o.app||0)+(o.web||0))):""))
  +card("o3","מה עוד לא ידוע על היום","",'<p class="d-none">'+(g==="check"?"החלוקה לאפליקציה ולאתר, והמקור של כל בדיקה, מגיעים מגוגל אנליטיקס רק מחר.":g==="visit"?"המקור של כל כניסה מגיע מגוגל אנליטיקס רק מחר.":g==="inst"?"המקור של כל התקנה מגיע רק מחר, והמספר של Google Play באיחור של כמה ימים.":"השיתופים לכל 100 בדיקות נשפטים על שבוע שלם.")+" במסך של היום מוצג רק מה שנספר באמת היום.</p>"+wk);
 return h+fresh(["ספירה חיה: כל 10 דקות","אתמול לפי שעה: גוגל אנליטיקס","אחראי: "+thr("מדידה")])+"</div></section>"}
// a station over 28 days: its number, the four weeks inside the month, and its parts (a part counted only by the week says so)
function stMonth(C,g){const s=QS[g],t=tmo(C,s.key),a=t?w4(C,g):null,wk='<a class="more" href="'+href({w:"week"})+'" data-w="week">לראות את השבוע ‹</a>';
 const row=id=>{const r=M(C,id);if(!r)return "";const m=tmo(C,id),un=(m||r).unit||"";return irow(esc(ROWN[id]||r.name),m?esc(m.lines[0]||""):'<span class="ptag">נספר לשבוע'+(r.win&&/\d+\.\d+ עד \d/.test(r.win)?": "+esc(r.win):"")+"</span>",(m||r).big,esc(un),"",evid(C,id))};
 let h=headS(g,t?t.big:"—",t?t.unit||s.u||"":"","",t?t.lines.map(l=>esc(l)).join(". ")+".":"את «"+esc(s.name)+"» סופרים רק לשבוע שלם.","28 ימים, "+mwin(C)+". בחודש אין יעד ואין צבע.");
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","ארבעת השבועות שבתוך החודש","",wkbars(a,null,s.per?f1:n,{al:esc(s.name)+" בארבעת השבועות"})):card("o1","אין כאן מספר לחודש","",'<p class="d-none">המדד הזה נשפט שבוע אחרי שבוע.</p>'+wk))+"</div>";
 return h+'<div class="d-col">'+card("o2","עוד בתחנה","",sIds(C,g).map(row).join("")+det("מה סופרים, ואיך",evid(C,s.key)))+fresh(["גוגל אנליטיקס, 28 ימים עד אתמול","נמשך "+asOf(C)])+"</div></section>"}
const STW={visit:stVisit,check:stCheck,inst:stInst,ret:stRet,share:stShare,health:stHealth,money:stMoney};
function renderStation(C,g){const s=QS[g],r=M(C,s.key);if(!r)return '<div class="d-home d-st">'+crumb(s.name)+'<p class="qnote">אין נתון.</p></div>';
 return '<div class="d-home d-st">'+crumb(s.name)+(g==="money"?stMoney(C):TD()?stToday(C,g):MO()?stMonth(C,g):STW[g](C))+"</div>"}
// ---- who is online now: the number, the app and the site apart, the last 30 minutes minute by minute, what was done in them, and today so far
const EV5={car_lookup:"בדיקות רכב",web_visit:"כניסות לאתר",first_open:"התקנות חדשות",share:"שיתופים",car_save:"שמירות רכב",link_landing:"הגיעו מקישור שלנו",lookup_failed:"בדיקות שלא הצליחו"};
function renderLive(C){const d=C.d,o=d.online,k=o?(o.app||0)+(o.web||0):null,tm=asOf(C),ev=(d.events||[]).filter(e=>e[1]>0&&!AUTO[e[0]]).slice(0,9),td=[["car_lookup","בדיקות רכב"],["web_visit","כניסות לאתר"],["first_open","התקנות חדשות"],["share","שיתופים"]],mh=minsH(C,"b");
 let h='<div class="d-home d-st">'+crumb("מחוברים עכשיו")+'<section class="lv-grid"><div class="d-stack"><div class="d-card lv-big"><h3 class="d-h"><span class="lvh"><i class="pulse"></i>מחוברים עכשיו</span></h3><span class="n" data-onl="k">'+(o?n(k):"—")+"</span>"
  +(o?'<div class="split" data-onl-split="1"><i style="width:'+(k?o.app/k*100:50).toFixed(1)+'%;background:var(--link)"></i><i style="width:'+(k?o.web/k*100:50).toFixed(1)+'%;background:var(--bm)"></i></div><div class="split-l"><span><b data-onl="app">'+n(o.app||0)+'</b> באפליקציה</span><span><b data-onl="web">'+n(o.web||0)+"</b> באתר</span></div>":"")
  +'<p class="d-fresh">מי שהיה פעיל ב-5 הדקות האחרונות, לפי גוגל אנליטיקס. מתעדכן כל חצי דקה. בלי צבע ובלי אחוז שינוי: המספר קטן וקופץ.</p></div>';
 h+='<div class="d-card d-lc"><h3 class="d-h">היום עד עכשיו <small>עד '+tm+'</small></h3><div class="ev5">'+td.map(x=>{const v=tnow(C,x[0]);return "<span>"+x[1]+"</span><b>"+(v==null?"—":(x[0]==="first_open"&&C.instTodayMin?"לפחות ":"")+n(v))+"</b>"}).join("")+'</div><a class="more" href="?v=home&amp;w=today" data-go="home||today">למסך של היום ‹</a></div></div>';
 h+='<div class="d-stack"><div class="d-card d-lc"><h3 class="d-h">30 הדקות האחרונות, דקה אחר דקה</h3>'+(mh?mh+'<div class="lg5 sq"><span><i></i>אפליקציה</span><span><i class="w"></i>אתר</span></div>':'<p class="d-none">הפירוט לפי דקה עוד לא הגיע.</p>')+"</div>";
 h+='<div class="d-card d-lc"><h3 class="d-h">מה עשו ב-30 הדקות האחרונות</h3>'+(ev.length?'<div class="ev5">'+ev.map(e=>"<span>"+(EV5[e[0]]||N[e[0]]||esc(e[0]))+"</span><b>"+n(e[1])+"</b>").join("")+"</div>":'<p class="d-none">'+(d.events?"לא נרשמה פעולה ב-30 הדקות האחרונות.":"הנתון עוד לא הגיע.")+"</p>")+"</div></div></section>";
 return h+"</div>"}
// ---- what waits for Dudu: now, soon, and what was closed lately (so that what he did shows as recorded)
function renderTasks(C){const Cl=C.d.cal,td=C.td,sy=Cl&&Cl.sync?hm(Cl.sync):"",days=x=>between(td,x);
 const gcal=o=>{const st=o.d.replace(/-/g,"")+(o.t?"T"+o.t.replace(":","")+"00":""),en=o.t?(()=>{const m=+o.t.slice(0,2)*60+ +o.t.slice(3)+30;return o.d.replace(/-/g,"")+"T"+String(Math.floor(m/60)%24).padStart(2,"0")+String(m%60).padStart(2,"0")+"00"})():addD(o.d,1).replace(/-/g,"");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("לוחית: "+o.what)+"&dates="+st+"/"+en+"&ctz=Asia/Jerusalem&details="+encodeURIComponent((o.ask?o.ask+" ":"")+"https://luchit.app/live")};
 const all=Cl?[...(Cl.open||[]),...(Cl.items||[]).filter(o=>o.d>=td)]:[],mine=all.filter(o=>o.me&&o.id&&!C.done[o.id]&&!C.acts[o.id]).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1),fin=all.filter(o=>o.me&&o.id&&(C.done[o.id]||C.acts[o.id]));
 const gps=C.LG&&C.LG.props?C.LG.props.map(p=>{const i=lgItem(C,p.k);return {id:p.id,gp:1,owner:i?i.owner:"",what:"להוריד את היעד של «"+p.name+"» מ-"+gF(p.u,i&&i.now!=null?i.now:p.from)+" ל-"+gF(p.u,i&&i.now!=null&&p.from?i.now*p.to/p.from:p.to)+"?",ask:p.why+". «מאשר» מוריד אותו, «להשאיר» משאיר כמו שהוא. כל תשובה נרשמת ביומן היעדים.",opts:["מאשר","להשאיר"]}}):[];
 const now=gps.filter(o=>!C.acts[o.id]).concat(mine.filter(o=>!o.d)),soon=mine.filter(o=>o.d),gfin=gps.filter(o=>C.acts[o.id]),wait=o=>/^wait-/.test(o.id||"");
 const okD=x=>{const t=Date.parse(x+"T12:00:00Z");return isFinite(t)&&new Date(t).toISOString().slice(0,10)===x};
 const since=o=>{if(o.d)return "";const sv=typeof o.since==="string"?o.since:"";
  if(/T/.test(sv)&&isFinite(Date.parse(sv))){const t=hm(sv),p=t.split(" ");return "מחכה מ"+(p.length>1?"-"+p[0]:"היום, "+t)}
  const m=/-(\d\d)(\d\d)$/.exec(o.id||""),y=+td.slice(0,4),day=/^\d{4}-\d\d-\d\d$/.test(sv)&&okD(sv)?sv:m&&wait(o)?[y,y-1].map(k=>k+"-"+m[2]+"-"+m[1]).find(x=>okD(x)&&x<=td)||"":"";
  return !day||day>td?"":"מחכה מ"+(day===td?"היום":"-"+dm(day))};
 const lbl=o=>{if(!o.d)return "עכשיו";const x=new Date(o.d+"T12:00:00Z"),k=days(o.d);return (k===0?"היום":k===1?"מחר":"יום "+DAYN[x.getUTCDay()]+" "+dm(o.d))+(o.t?" "+o.t:"")};
 const btns=o=>{const opts=Array.isArray(o.opts)?o.opts:[],dec=o.gp||opts.length>0;
  return (dec?(opts.map((x,i)=>'<button type="button" class="btn'+(i?" sec":"")+'" data-act="'+o.id+'" data-c="'+esc(x)+'">'+esc(x)+"</button>").join("")+(o.gp?"":'<button type="button" class="btn sec" data-done="'+o.id+'">✓ בוצע</button>')):'<button type="button" class="btn" data-done="'+o.id+'">✓ בוצע</button>')
   +(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")};
 const tk=o=>'<div class="tk"><span class="dt'+(o.d?"":" now")+'">'+lbl(o)+'</span><span class="w"><b>'+esc(o.what)+"</b><small>"+[o.owner?"בשרשור «"+esc(thr(o.owner))+"»":"",since(o)].filter(Boolean).join(" · ")+"</small>"+(o.ask?'<small class="ask">'+esc(o.ask)+"</small>":"")+'</span><span class="bt">'+btns(o)+"</span></div>";
 let h='<div class="d-home d-tasks">'+crumb("מחכה לך")+'<section class="d-card d-lc"><h2>מחכה לך עכשיו'+(now.length?" <small>"+(now.length===1?"דבר אחד":n(now.length)+" דברים")+"</small>":"")+"</h2>"+(!Cl?'<p class="d-none">היומן עוד לא זמין.</p>':now.length?now.map(tk).join(""):'<p class="d-none">שום דבר לא מחכה לך עכשיו.</p>')
  +'<p class="d-fresh">מסונכרן עם השרשורים: מה שביקשו ממך שם מופיע כאן, ומה שענית עליו שם יורד מכאן.'+(sy?" עודכן "+sy+".":"")+"</p></section>";
 h+='<section class="d-card d-lc"><h3 class="d-h">בקרוב <small>'+(soon.length?(soon.length===1?"דבר אחד עם תאריך":n(soon.length)+" דברים עם תאריך"):"")+"</small></h3>"+(soon.length?soon.slice(0,5).map(tk).join("")+(soon.length>5?det("עוד "+n(soon.length-5),soon.slice(5).map(tk).join("")):""):'<p class="d-none">אין דבר עם תאריך שמחכה לך.</p>')+"</section>";
 const ar=Cl&&Cl.arch||[];
 if(fin.length||gfin.length||ar.length)h+='<section class="d-card d-lc"><h3 class="d-h">נסגר לאחרונה <small>כדי לראות שמה שעשית נרשם</small></h3>'+gfin.concat(fin).map(o=>{const a=C.acts[o.id];return '<div class="tk done"><span class="w"><b>'+esc(o.what)+"</b><small>"+(a?"ענית: "+esc(a.c)+" · נרשם "+hm(a.at):"סימנת שבוצע")+'</small></span><span class="bt"><button type="button" class="btn sec" '+(a?"data-unact":"data-undo")+'="'+o.id+'">ביטול</button></span></div>'}).join("")
  +ar.map(a=>'<div class="tk done"><span class="w"><b>'+esc(a.what)+"</b>"+(a.why?"<small>"+esc(a.why)+"</small>":"")+'</span><span class="dn">✓ '+(a.at?dm(ild(a.at)):"")+"</span></div>").join("")+"</section>";
 const it=Cl?(Cl.items||[]).filter(o=>!o.me&&o.d>=td&&o.d<=addD(td,14)&&!C.done[o.id]).sort((x,y)=>(x.d+(x.t||"99"))<(y.d+(y.t||"99"))?-1:1):[],wk=(Cl&&Cl.weekly)||[];
 if(it.length||wk.length)h+='<section class="d-card d-lc"><h3 class="d-h">מה נעשה בלי לערב אותך</h3>'+(it.length?det("בשבועיים הקרובים ("+n(it.length)+")",'<ul class="kv">'+it.map(o=>"<li><span>"+esc(o.what)+"<small>"+esc(o.owner||"")+'</small></span><b class="rt">'+whenL(C,o)+"</b></li>").join("")+"</ul>"):"")
  +(wk.length?det("קבוע, כל שבוע ("+n(wk.length)+")",'<ul class="kv">'+wk.map(o=>"<li><span>"+esc(o.what)+"<small>"+esc(o.owner||"")+'</small></span><b class="rt">'+esc(o.when)+"</b></li>").join("")+"</ul>"):"")+"</section>";
 return h+pubCard(C)+"</div>"}
// the state in the address: v = the lens (ceo, a division or a department), w = the window, m = an open metric
const S={v:NEW?"home":"ceo",w:"week",m:null,g:null};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
// ---- a period of Dudu's choosing (21.12.2026: "תאריכים מותאמים אישית וגם מתחילת הזמן"): two dates, or a ready period. ?w=rng&f=&t= keeps it in the address.
// The numbers come from /live/range (GA4, whole days to yesterday), each against the same number of days just before it.
const RG={key:"",busy:false,d:null,err:""};
const yday=()=>addD(today(),-1),dmy=s=>dm(s)+"."+String(s).slice(0,4),okD=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||"");
function rgFix(){const y=yday();if(!okD(S.f))S.f=SITE_FROM;if(!okD(S.t))S.t=y;if(S.f<SITE_FROM)S.f=SITE_FROM;if(S.t>y)S.t=y;if(S.f>S.t){const x=S.f;S.f=S.t;S.t=x}}
function rgPre(){const y=yday(),m1=y.slice(0,8)+"01",pe=addD(m1,-1),cl=a=>a<SITE_FROM?SITE_FROM:a;
 return [["מתחילת הזמן",SITE_FROM,y],["החודש הזה",m1,y],["החודש הקודם",pe.slice(0,8)+"01",pe],["30 ימים",addD(y,-29),y],["90 ימים",addD(y,-89),y]].map(p=>[p[0],cl(p[1]),p[2]]).filter((p,i,a)=>p[1]<=p[2]&&a.findIndex(q=>q[1]===p[1]&&q[2]===p[2])===i)}
async function loadRange(){const k=S.f+"|"+S.t;if(RG.busy)return;RG.busy=true;RG.key=k;RG.d=null;RG.err="";
 try{const r=await fetch("/live/range?f="+S.f+"&t="+S.t,{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(45e3):undefined});const j=await r.json().catch(()=>null);if(!r.ok||!j||j.error)throw (j&&j.error)||r.status;RG.d=j}
 catch(e){RG.err=String(e&&e.message||e)}
 RG.busy=false;if(S.w==="rng")render()}
// buckets for the chart: a day each up to 60 days, then weeks that end on the last day, then months
function rgBuckets(d){const ds=[];for(let x=d.f;x<=d.t;x=addD(x,1))ds.push(x);const v=x=>d.daily[x]||[0,0,0,0];
 if(ds.length<=60)return {u:"day",b:ds.map(x=>({l:dm(x),k:[x],o:v(x)}))};
 const sum=k=>k.reduce((a,x)=>{const o=v(x);return a.map((y,i)=>y+o[i])},[0,0,0,0]);
 if(ds.length<=200){const b=[];for(let e=ds.length;e>0;e-=7){const k=ds.slice(Math.max(0,e-7),e);b.unshift({l:dm(k[0])+(k.length<7?"*":""),k,o:sum(k)})}return {u:"week",b}}
 const by={};ds.forEach(x=>(by[x.slice(0,7)]||=[]).push(x));return {u:"month",b:Object.keys(by).sort().map(m=>({l:mname(m+"-01").slice(0,3)+"׳ "+m.slice(2,4),k:by[m],o:sum(by[m])}))}}
function rgChart(B,pick,site){const cols=B.b.map(x=>({l:x.l,v:pick(x.o),s:site?x.o[1]:0}));
 if(B.u==="day"&&cols.length>14)return spark(cols.map(c=>c.v),B.b.map(x=>dm(x.k[0])));
 return bars(cols,{sm:true})}
function renderRange(C){rgFix();const k=S.f+"|"+S.t,y=yday(),d=RG.key===k?RG.d:null;
 if(!d&&!(RG.key===k&&RG.err)&&!RG.busy)setTimeout(loadRange,0);
 const pre=rgPre();
 let h='<div class="d-home rg">'+(S.v==="st"&&S.g&&QS[S.g]?crumb(QS[S.g].name):"")+'<section class="d-card d-lc"><h3 class="d-h">טווח תאריכים <small>ימים שלמים עד אתמול</small></h3>'
  +'<div class="rg-pre" role="group" aria-label="תקופות מוכנות">'+pre.map(p=>'<button type="button" data-rgp="'+p[1]+"|"+p[2]+'"'+(p[1]===S.f&&p[2]===S.t?' aria-current="true"':"")+">"+p[0]+"</button>").join("")+"</div>"
  +'<form class="rg-in" data-rg><label>מתאריך<input type="date" name="f" required min="'+SITE_FROM+'" max="'+y+'" value="'+S.f+'"></label><label>עד תאריך<input type="date" name="t" required min="'+SITE_FROM+'" max="'+y+'" value="'+S.t+'"></label><button type="submit">הצג</button></form>'
  +note("הנתונים מתחילים ב-"+dmy(SITE_FROM)+", היום הראשון שבו נספרו גם האתר וגם האפליקציה. כל מספר מושווה לאותו מספר ימים שלפני התקופה.")+"</section>";
 if(!d){h+='<section class="d-card d-lc">'+(RG.key===k&&RG.err?'<p class="rg-err">גוגל אנליטיקס לא ענה הפעם. <button type="button" data-rgr>לנסות שוב</button></p>':'<p class="rg-err">קוראת את '+esc(dmy(S.f))+" עד "+esc(dmy(S.t))+" מגוגל אנליטיקס…</p>")+"</section></div>";return h}
 const E=i=>d.ev[i]||{},g=(i,e,p)=>{const x=E(i)[e];return x?(p==null?x[0]+x[1]:x[p]):0},hasP=!!d.P,days=d.days;
 const chk=i=>g(i,"car_lookup"),per=(a,b)=>b?a/b*100:null,ap=i=>d.app&&d.app[i];
 const fp=i=>{const o=d.fails&&d.fails[i];if(!o)return null;let f=0,a=0;for(const x in o){a+=o[x];if(x!=="not_found"&&x!=="devoff")f+=o[x]}return per(f,chk(i)+a)};
 const sp=i=>{const o=d.durs&&d.durs[i];if(!o)return null;const k=(o.lt2||0)+(o["2to5"]||0)+(o["5to10"]||0)+(o.gt10||0);return k?((o["5to10"]||0)+(o.gt10||0))/k*100:null};
 const cnt=(l,f,sub)=>{const a=f(0),b=hasP?f(1):null;return [l+(sub?"<small>"+sub+"</small>":""),n(a),a==null?"-":n1(a/days),hasP?n(b):"-",hasP?pcd(a,b):"-"]};
 const rate=(l,f,sub,lower)=>{const a=f(0),b=hasP?f(1):null,df=a==null||b==null?"-":Math.abs(a-b)<.05?'<span class="flat">כמו קודם</span>':'<span class="'+((a>b)!==!!lower?"up":"down")+'">'+(a>b?"▲ ":"▼ ")+n1(Math.abs(a-b))+"</span> נקודות";return [l+(sub?"<small>"+sub+"</small>":""),pc(a),"-",hasP?pc(b):"-",df]};
 const rows=[cnt("בדיקות רכב",i=>chk(i),"באפליקציה ובאתר"),cnt("בדיקות באפליקציה",i=>g(i,"car_lookup",0)),cnt("בדיקות באתר",i=>g(i,"car_lookup",1)),cnt("כניסות לאתר",i=>g(i,"web_visit",1),"לעמוד הראשי, פעם אחת לביקור"),
  cnt("התקנות חדשות",i=>ap(i)?ap(i).installs:null,"מכשירים בישראל"),
  ["מכשירים פעילים באפליקציה<small>בישראל, כל מכשיר פעם אחת בתקופה</small>",n(ap(0)&&ap(0).active),"-",hasP?n(ap(1)&&ap(1).active):"-",hasP&&ap(0)&&ap(1)?pcd(ap(0).active,ap(1).active):"-"],
  rate("שמירות ל-100 בדיקות",i=>per(g(i,"car_save"),chk(i))),rate("שיתופים ל-100 בדיקות",i=>per(g(i,"share"),chk(i))),
  rate("בדיקות שנכשלו",fp,"בלי מספר שלא נמצא ובלי טלפון בלי רשת",true),rate("בדיקות איטיות",sp,"יותר מ-5 שניות",true)];
 const T=chk(0);
 h+='<section class="rg-big">'+[["בדיקות רכב",T],["כניסות לאתר",g(0,"web_visit",1)],["התקנות חדשות",ap(0)?ap(0).installs:null]].map(x=>'<div class="d-card"><span>'+x[0]+"</span><b>"+n(x[1])+"</b><small>"+n1(x[1]==null?null:x[1]/days)+" ביום בממוצע</small></div>").join("")+"</section>";
 h+='<section class="d-card d-lc"><h3 class="d-h">'+esc(dmy(d.f))+" עד "+esc(dmy(d.t))+" <small>"+n(days)+" ימים</small></h3>"
  +tbl(hasP?["",'בתקופה','ממוצע ליום',"ב-"+n(days)+" הימים שלפני","שינוי"]:["","בתקופה","ממוצע ליום"],hasP?rows:rows.map(r=>r.slice(0,3)),"rg-t")
  +note(hasP?"התקופה הקודמת: "+esc(dmy(d.P[0]))+" עד "+esc(dmy(d.P[1]))+".":"אין תקופה קודמת להשוואה: לפני "+esc(dmy(d.from))+" הנתונים לא נספרו במלואם.")+"</section>";
 const B=rgBuckets(d),un=B.u==="day"?"ביום":B.u==="week"?"בשבוע":"בחודש";
 h+='<section class="d-low k2"><div class="d-card d-lc"><h3 class="d-h">בדיקות רכב '+un+" <small>החלק העליון: באתר</small></h3>"+rgChart(B,o=>o[0]+o[1],true)+"</div>"
  +'<div class="d-card d-lc"><h3 class="d-h">כניסות לאתר '+un+"</h3>"+rgChart(B,o=>o[2])+'<h3 class="d-h">התקנות חדשות '+un+"</h3>"+rgChart(B,o=>o[3])+"</div></section>"
  +(B.u==="week"&&B.b[0]&&B.b[0].k.length<7?note("* השבוע הראשון חלקי: "+B.b[0].k.length+" ימים."):"");
 const bs=d.bs||[{},{}],ks=Object.keys(bs[0]).filter(x=>(bs[0][x]||[0,0])[0]||(bs[0][x]||[0,0])[1]).sort((a,b)=>(a==="app"?-1:b==="app"?1:0)||((bs[0][b]||[0,0])[1]-(bs[0][a]||[0,0])[1]));
 h+='<section class="d-card d-lc"><h3 class="d-h">מאיפה הגיעו <small>כניסות ובדיקות לפי מקור</small></h3>'+tbl(["מקור","כניסות לאתר","בדיקות"].concat(hasP?["בדיקות בתקופה הקודמת"]:[]),ks.map(x=>[esc(SL[x]||x),x==="app"?"-":n((bs[0][x]||[0,0])[0]),n((bs[0][x]||[0,0])[1])].concat(hasP?[n((bs[1][x]||[0,0])[1])]:[])))+"</section>";
 const er=Object.keys(d.errors||{});if(er.length)h+='<section class="d-card d-lc"><p class="rg-err">חלק מהנתונים לא הגיעו מגוגל ('+er.length+' מתוך 7 קריאות), ומה שחסר מוצג כ-0 או כמקף. <button type="button" data-rgr>לנסות שוב</button></p></section>';
 return h+"</div>"}
document.addEventListener("click",e=>{const t=e.target;
 const p=t.closest&&t.closest("[data-rgp]");if(p){e.preventDefault();const x=p.getAttribute("data-rgp").split("|");S.f=x[0];S.t=x[1];sync();render();return}
 if(t.closest&&t.closest("[data-rgr]")){e.preventDefault();RG.key="";RG.err="";render()}});
document.addEventListener("submit",e=>{const f=e.target;if(!f.matches||!f.matches("form[data-rg]"))return;e.preventDefault();const a=f.elements.f.value,b=f.elements.t.value;if(!okD(a)||!okD(b))return;
 if(document.activeElement)document.activeElement.blur();S.f=a;S.t=b;rgFix();sync();render()});
function readURL(){const q=new URLSearchParams(location.search),v=q.get("v")||"",w=q.get("w")||"",m=q.get("m")||"",g=q.get("g")||"";
 if(NEW){S.g=v==="st"&&own(QS,g)?g:own(G2,v)?G2[v]:null;S.v=S.g?"st":v==="tasks"||v==="live"?v:"home";S.w=w==="today"||w==="m28"||w==="rng"?w:"week";S.f=q.get("f")||"";S.t=q.get("t")||"";if(S.w==="rng")rgFix();S.m=own(REG,m)?m:null;return}
 S.v=v==="ceo"||v==="all"||own(DIVS,v)||own(DEPTS,v)?v:"ceo";S.w=own(WIN,w)?w:"week";S.m=own(REG,m)?m:null}
function href(o){const v=o.v||S.v,w=o.w||S.w,m=o.m!==undefined?o.m:S.m,g=NEW&&v==="st"?(o.g!==undefined?o.g:S.g):null;return NEW?"?v="+v+(g?"&g="+g:"")+(w!=="week"?"&w="+w:"")+(w==="rng"&&S.f&&S.t?"&f="+S.f+"&t="+S.t:"")+(m?"&m="+m:""):"?v="+v+"&w="+w+(m?"&m="+m:"")}
function sync(){try{history.replaceState(null,"",location.pathname+href({}))}catch(e){}}
function push(){try{history.pushState(null,"",location.pathname+href({}))}catch(e){}}   // a new screen: the phone's back button returns to the one before
const rs=w=>{const a=dm(w[0]),b=dm(w[1]),pa=a.split("."),pb=b.split(".");return pa[1]===pb[1]?pa[0]+"–"+b:a+"–"+b};
function renderNav(C){if(NEW){$("btm").hidden=true;$("win").hidden=true;return}
 const dv=DEPTS[S.v]?DEPTS[S.v].div:S.v==="all"?"ceo":S.v,W=C&&C.W;
 $("btm").innerHTML=[["ceo","מנכ״ל"],["growth","צמיחה"],["product","מוצר"],["business","עסקים"]].map(x=>'<a href="'+href({v:x[0],m:null})+'" data-v="'+x[0]+'"'+(dv===x[0]?' class="on" aria-current="page"':"")+">"+x[1]+"</a>").join("");
 $("win").innerHTML=[["week","שבוע"+(W&&W.W?" "+rs(W.W):"")],["m28","28 ימים"],["today","היום"]].map(x=>'<option value="'+x[0]+'"'+(S.w===x[0]?" selected":"")+">"+x[1]+"</option>").join("")}
let pendScroll=true;
function render(){const d=window.LVD;if(!d)return;if(NEW&&S.w==="rng"&&document.activeElement&&document.activeElement.closest&&document.activeElement.closest("form[data-rg]"))return;GKN={};const C=ctx(d);window.LVC=C;renderNav(C);$("per").innerHTML=NEW&&S.v!=="tasks"&&S.v!=="live"&&!(S.v==="st"&&S.g==="money")?qseg():"";if(NEW)$("onl").hidden=!window.lastOnl||S.v==="home"||S.v==="live";
 let h;try{h=NEW&&S.w==="rng"&&(S.v==="home"||(S.v==="st"&&S.g!=="money"))?renderRange(C):NEW?(S.v==="st"?renderStation(C,S.g):S.v==="tasks"?renderTasks(C):S.v==="live"?renderLive(C):renderHome(C)):S.v==="ceo"?renderCeo(C):S.v==="all"?renderAll(C):renderDiv(C,DIVS[S.v]?S.v:DEPTS[S.v].div)}catch(e){h='<section class="card"><p>המסך לא הצליח להיבנות: '+esc(e&&e.message||e)+"</p></section>"}
 const L=C.LG;$("main").className=NEW?"narrow qm":S.v==="ceo"||S.v==="all"?"narrow":"";
 $("main").innerHTML=h+'<footer class="foot"><span>גרסה '+esc(d.build||"")+'</span><span>'+(d.at?"הנתונים מ-"+hm(d.at):"")+'</span><span>כל השעות בשעון ישראל. השבוע: 7 ימים עד אתמול. יעד שבועי יש רק לבדיקות רכב, לפי הקו ל-31.3.</span>'+(NEW?'<a href="/live/v2" rel="nofollow">המסך הקודם</a>':'<a href="/live/v1" rel="nofollow">המסך הקודם</a>')+'</footer>';
 if(pendScroll){pendScroll=false;const el=!NEW&&DEPTS[S.v]?$("d-"+S.v):null;if(el)el.scrollIntoView({block:"start"})}
 if(S.m)openDrill(C,S.m)}
async function go(){const meta=$("meta");try{const r=await fetch("/live/data",{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(35e3):undefined});if(!r.ok)throw r.status;const d=await r.json();window.LVD=d;render();
 const tz={timeZone:"Asia/Jerusalem"},tm=(new Date(d.at).toLocaleDateString("en-CA",tz)!==new Date().toLocaleDateString("en-CA",tz)?new Date(d.at).toLocaleDateString("he-IL",{...tz,day:"numeric",month:"numeric"})+" ":"")+new Date(d.at).toLocaleTimeString("he-IL",{...tz,hour:"2-digit",minute:"2-digit"});onl(d.online,d.stale,d.at);
 meta.className="meta"+(d.stale||d.late?" stale":"");meta.innerHTML='<span class="dot"></span>'+(d.late?"נתונים מ-"+tm+": השרת לא ענה בזמן, ננסה שוב בעוד דקה":d.stale?"נתונים ישנים מ-"+tm+", גוגל הגביל זמנית את מספר הבקשות":'<span class="mw">עודכן </span>'+tm)}
 catch(e){meta.className="meta stale";meta.innerHTML='<span class="dot"></span>'+(e===504?"השרת לא ענה בזמן, ננסה שוב בעוד דקה":"אין חיבור")+(window.LVD?". מוצגים הנתונים האחרונים":"");if(!window.LVD)$("main").innerHTML='<section class="card"><p>הנתונים לא הגיעו. המסך ינסה שוב בעוד דקה.</p></section>'}}
function onl(o,stale,at){const e=$("onl");if(!o)return;const k=(o.app||0)+(o.web||0);
 if(NEW){window.lastOnl=o;if(window.LVD)window.LVD.online=o;const tm=at?new Date(at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"}):"";
  e.className="onl lchip";e.href="?v=live";e.setAttribute("data-v","live");e.hidden=S.v==="home"||S.v==="live";e.title=n(o.app)+" באפליקציה, "+n(o.web)+" באתר, ב-5 הדקות האחרונות"+(stale?", נתון אחרון שנשמר":"")+(tm?" · "+tm:"");e.innerHTML='<i class="pulse"></i><span><b>'+n(k)+"</b> מחוברים עכשיו</span>";
  document.querySelectorAll("[data-onl]").forEach(x=>{const f=x.getAttribute("data-onl");x.textContent=n(f==="k"?k:o[f]||0)});
  const sp=document.querySelector("[data-onl-split]");if(sp&&sp.children.length===2){sp.children[0].style.width=(k?(o.app||0)/k*100:50).toFixed(1)+"%";sp.children[1].style.width=(k?(o.web||0)/k*100:50).toFixed(1)+"%"}
  return}
 e.hidden=!(k>0);if(!k)return;const tm=at?new Date(at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"}):"";
 e.title=n(o.app)+" באפליקציה, "+n(o.web)+" באתר, ב-5 הדקות האחרונות"+(stale?", נתון אחרון שנשמר":"")+(tm?" · "+tm:"");e.innerHTML='<i class="pd"></i><span><b>'+n(k)+"</b> מחוברים</span>"}
async function now(){try{const r=await fetch("/live/now",{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(15e3):undefined});if(!r.ok)return;const j=await r.json();onl(j.online,j.stale,j.at)}catch(e){}}
// a press on "בוצע" or on a decision reaches the project at once (the same KV the bots read), and the screen shows it before the server's copy catches up
async function post(url,body){const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});if(!r.ok)throw r.status;return r.json()}
document.addEventListener("click",async e=>{const t=e.target;
 const m=t.closest("[data-m]");if(m){e.preventDefault();if(window.LVC)openDrill(window.LVC,m.getAttribute("data-m"));return}
 if(t.closest("[data-close]")||t===$("shade")){closeDrill();return}
 const gg=NEW&&t.closest("[data-go]");if(gg){e.preventDefault();const p=gg.getAttribute("data-go").split("|");S.g=own(QS,p[1]||"")?p[1]:null;S.v=S.g?"st":p[0]==="tasks"||p[0]==="live"?p[0]:"home";S.w=p[2]==="today"||p[2]==="m28"||p[2]==="rng"?p[2]:"week";S.m=null;push();render();window.scrollTo(0,0);return}
 const sw=NEW&&t.closest("[data-w]");if(sw){e.preventDefault();const x=sw.getAttribute("data-w");S.w=x==="today"||x==="m28"||x==="rng"?x:"week";if(S.w==="rng")rgFix();sync();render();return}
 const sl=NEW&&t.closest("[data-st]");if(sl){e.preventDefault();S.v="st";S.g=sl.getAttribute("data-st");S.m=null;push();render();window.scrollTo(0,0);return}
 const v=t.closest("[data-v]");if(v&&NEW){e.preventDefault();if(!$("panel").hidden){$("panel").hidden=true;$("shade").hidden=true;document.body.style.overflow=""}const x=v.getAttribute("data-v");S.g=G2[x]||null;S.v=S.g?"st":x==="tasks"||x==="live"?x:"home";S.m=null;push();render();window.scrollTo(0,0);return}
 if(v){e.preventDefault();S.v=v.getAttribute("data-v");S.m=null;sync();pendScroll=!!DEPTS[S.v];render();if(!DEPTS[S.v])window.scrollTo(0,0);return}
 const w=t.closest("[data-w]");if(w){S.w=w.getAttribute("data-w");sync();render();return}
 const pc=t.closest("[data-pubc]");if(pc){pubC=!pubC;try{localStorage.setItem("lv-pubs-c",pubC?"1":"0")}catch(err){}render();const P=$("pubs");if(P)P.scrollIntoView({block:"nearest"});return}
 const b=t.closest("[data-done],[data-undo],[data-act],[data-unact]");if(!b)return;b.disabled=true;
 try{if(b.hasAttribute("data-done")||b.hasAttribute("data-undo")){const id=b.getAttribute("data-done")||b.getAttribute("data-undo"),on=b.hasAttribute("data-done");const j=await post("/live/cal",{id,done:on});calLocal[id]=on?(j.done&&j.done[id])||new Date().toISOString():0;if(window.LVD)window.LVD.calDone=j.done||window.LVD.calDone}
  else{const id=b.getAttribute("data-act")||b.getAttribute("data-unact"),on=b.hasAttribute("data-act");const j=await post("/live/act",on?{id,c:b.getAttribute("data-c")}:{id,undo:true});actLocal[id]=on?(j.acts&&j.acts[id])||{c:b.getAttribute("data-c"),at:new Date().toISOString()}:0;if(window.LVD)window.LVD.acts=j.acts||window.LVD.acts}
  render()}
 catch(err){b.disabled=false;b.textContent="לא נשמר, נסו שוב";b.classList.add("sec")}});
document.addEventListener("toggle",e=>{const d=e.target;if(d&&d.matches&&d.matches("details[data-gk]")){const k=d.getAttribute("data-gk");if(d.open)GOPEN.add(k);else{GOPEN.delete(k);}}},true);
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("panel").hidden)closeDrill()});
document.addEventListener("change",e=>{if(e.target&&e.target.id==="win"){S.w=WIN[e.target.value]?e.target.value:"week";sync();render()}});
let lastGo=Date.now();const tick=()=>{if(document.hidden)return;if(Date.now()-lastGo>=59e3){lastGo=Date.now();go()}else now()};
readURL();go();setInterval(tick,30000);document.addEventListener("visibilitychange",()=>{if(!document.hidden){lastGo=Date.now();go()}});
window.addEventListener("popstate",()=>{readURL();if(!S.m&&!$("panel").hidden)closeDrill();render()});
</script></body></html>
`;
// Dudu 30.11 12:47 UTC (card): a check that failed while the phone had no network is not our failure; it is shown apart (devoff) and left out of the failures goal.
// The site sends why = reason|register|online|attempts since 29.11, the app from 1.40.0; events without why stay in the goal.
const failKind = (kind, why) => kind === "offline" && String(why || "").split("|")[2] === "0" ? "devoff" : kind;
// A period of Dudu's choosing (21.12.2026: "תאריכים מותאמים אישית וגם מתחילת הזמן"): ?f=YYYY-MM-DD&t=YYYY-MM-DD, any whole days from RANGE_FROM
// (the first day the site's checks and visits are counted) to yesterday, and the same number of days just before it for the comparison. Seven GA4
// reports, kept for an hour per period in this Worker (a past period does not change, except for GA4's late processing of the last day or two).
const RANGE_FROM = "2026-10-15", rngMem = new Map();
async function rangeData(env, url) {
  const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(Date.parse(s)), last = addDays(ilDay(Date.now()), -1);
  let f = url.searchParams.get("f"), t = url.searchParams.get("t");
  if (!ok(f) || !ok(t)) return json({ error: "dates" }, 400);
  if (f < RANGE_FROM) f = RANGE_FROM;
  if (t > last) t = last;
  if (f > t) return json({ error: "order" }, 400);
  const key = f + "|" + t, hit = rngMem.get(key);
  if (hit && Date.now() - hit.t < 3600e3) return json({ ...hit.d, cached: true });
  const days = Math.round((Date.parse(t) - Date.parse(f)) / 864e5) + 1, P = [addDays(f, -days), addDays(f, -1)], hasP = P[0] >= RANGE_FROM;
  const dr = w => ({ startDate: w[0], endDate: w[1] }), R = [f, t], DRS = hasP ? [dr(R), dr(P)] : [dr(R)];
  const any = vs => ({ filter: { fieldName: "eventName", inListFilter: { values: vs } } }), only = v => ({ filter: { fieldName: "eventName", stringFilter: { value: v } } });
  const ri = r => { const v = r.dimensionValues[r.dimensionValues.length - 1].value; return /^date_range_\d$/.test(v) ? Number(v.slice(-1)) : 0; };
  const errors = {}, safe = (pr, k) => pr.catch(e => { errors[k] = String(e.message || e).slice(0, 200); return null; });
  const [evs, app, inst, byDay, bySrc, fails, durs] = await Promise.all([
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["car_lookup", "web_visit", "car_save", "share", "lookup_failed"])), limit: 100 }), "events"),
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "countryId" }], metrics: [{ name: "newUsers" }, { name: "activeUsers" }], dimensionFilter: APP, limit: 300 }), "app"),
    safe(report(env, { dateRanges: [dr(R)], dimensions: [{ name: "date" }, { name: "countryId" }], metrics: [{ name: "newUsers" }], dimensionFilter: APP, limit: 10000 }), "installs"),
    safe(report(env, { dateRanges: [dr(R)], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["car_lookup", "web_visit"])), limit: 5000 }), "days"),
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "platform" }, { name: "customEvent:src" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["web_visit", "car_lookup"])), limit: 5000 }), "sources"),
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "customEvent:kind" }, { name: "customEvent:why" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("lookup_failed")), limit: 200 }), "failures"),
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "customEvent:dur" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("car_lookup")), limit: 20 }), "durations")]);
  const nv = r => Number(r.metricValues[0].value);
  // ev[i] = { event: [app, site] }; with a single date range GA4 adds no date_range column, so ri() reads 0
  const ev = [{}, {}];
  for (const r of evs || []) { const [pf, nm] = r.dimensionValues.map(x => x.value); (ev[ri(r)][nm] ||= [0, 0])[pf === "web" ? 1 : 0] += nv(r); }
  const ap = [null, null];
  // installs as the weekly number counts them: new app devices in Israel (newUsers, countryId IL); devices abroad apart
  for (const r of app || []) { const o = (ap[ri(r)] ||= { installs: 0, active: 0, abroad: 0 }), il = r.dimensionValues[0].value === "IL"; if (il) { o.installs += nv(r); o.active += Number(r.metricValues[1].value); } else o.abroad += nv(r); }
  // daily[date] = [app checks, site checks, site visits, installs in Israel]
  const daily = {};
  for (const r of byDay || []) { const [d, pf, nm] = r.dimensionValues.map(x => x.value), k = d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6), o = (daily[k] ||= [0, 0, 0, 0]);
    if (nm === "car_lookup") o[pf === "web" ? 1 : 0] += nv(r); else if (nm === "web_visit" && pf === "web") o[2] += nv(r); }
  for (const r of inst || []) { const [d, c] = r.dimensionValues.map(x => x.value); if (c !== "IL") continue; const k = d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6); (daily[k] ||= [0, 0, 0, 0])[3] += nv(r); }
  const bs = [{}, {}];
  for (const r of bySrc || []) { const [pf, so, nm] = r.dimensionValues.map(x => x.value), k = srcBucket(pf, so); (bs[ri(r)][k] ||= [0, 0])[nm === "car_lookup" ? 1 : 0] += nv(r); }
  const fk = [{}, {}];
  for (const r of fails || []) { const k = failKind(r.dimensionValues[0].value, r.dimensionValues[1].value), o = fk[ri(r)]; o[k] = (o[k] || 0) + nv(r); }
  const du = [{}, {}];
  for (const r of durs || []) { const o = du[ri(r)], k = r.dimensionValues[0].value; o[k] = (o[k] || 0) + nv(r); }
  const d = { f, t, days, P: hasP ? P : null, from: RANGE_FROM, ev, app: ap, daily, bs, fails: fk, durs: du, errors, at: new Date().toISOString() };
  if (!Object.keys(errors).length) { rngMem.set(key, { t: Date.now(), d }); if (rngMem.size > 40) rngMem.delete(rngMem.keys().next().value); }
  return json(d);
}
export default {
  // every 10 minutes, whether or not anyone has the screen open: keep the realtime tally going (realtime covers only 30 minutes). Until
  // live-31 the tally saw only the minutes /live was open: on 20.10 it held about two thirds of the day's first opens. Just after midnight the run
  // also keeps yesterday's last minutes.
  async scheduled(ev, env, ctx) {
    const now = Date.now(), today = ilDay(now), before = ilDay(now - 30 * 6e4);
    await rtToday(env, today).catch(() => {});
    if (before !== today) await rtToday(env, before).catch(() => {});
    await goalsTick(env, { week: true }).catch(() => {});   // live goals: once a week after Sunday 09:00 Israel, else nothing
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!(await verifyAccess(req, env).catch(() => false))) return new Response("forbidden", { status: 403, headers: HEAD });
    if (url.pathname === "/live/cal" && req.method === "POST") return calMark(req, env);
    if (url.pathname === "/live/act" && req.method === "POST") return actMark(req, env);
    if (url.pathname === "/live/data") return liveData(env, ctx);
    if (url.pathname === "/live/range") return rangeData(env, url).catch(e => json({ error: String(e.message || e).slice(0, 160) }, 502));
    if (url.pathname === "/live/now") {
      try { return json({ online: await onlineNow(env), at: new Date(onlAt).toISOString() }); }
      catch (e) { if (/ 429/.test(String(e.message))) backoffUntil = Date.now() + 300e3; return onl ? json({ online: onl, at: new Date(onlAt).toISOString(), stale: true }) : json({ error: "unavailable" }, 502); }
    }
    if (url.pathname === "/live/v1" || url.pathname === "/live/v1/") return new Response(PAGE, { headers: { ...HEAD, "content-type": "text/html; charset=utf-8" } });   // the screen before 3.11.2026, kept for a while
    if (url.pathname === "/live" || url.pathname === "/live/" || url.pathname === "/live/v2" || url.pathname === "/live/v2/") return new Response(PAGE2, { headers: { ...HEAD, "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404, headers: HEAD });
  }
};
